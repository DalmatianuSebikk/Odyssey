"""Offline local 3x4 experiment. No external API or persisted reasoning transcript."""
import argparse
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

from study import HERE, digest, stage, verify_model
from thinking import LEVELS, engine, match

ARMS=("bare","ctx06","current")
TURNS=10


def pack(x):
    return json.dumps(x,separators=(",",":"))


def stage_arms(folder,baseline):
    stage(folder,baseline)
    for name in ("matrix.py","thinking.py","test_thinking.py"):
        shutil.copyfile(HERE/name,folder/name)
    # The long-horizon control requests experimental isolation. Use actual chat
    # defaults for this comparison and report split usage to both harnesses.
    setting='reuse:data.mode,...(data.mode==="off"?{}:{independent:true}),'
    for name in ("cold.ts","bridge.ts"):
        file=folder/name
        text=file.read_text()
        if text.count(setting)!=1 or text.count('usage:{prompt_tokens_details:')!=1:
            raise ValueError("Bridge has changed. Check model and default settings.")
        file.write_text(text.replace(setting,"").replace('usage:{prompt_tokens_details:',
            'usage:{completion_tokens_details:{reasoning_tokens:r.reasoning},prompt_tokens_details:'))


def prepare(folder,baseline):
    from generate import make
    stage_arms(folder,baseline)
    hashes={str(p.relative_to(folder)):digest(p) for p in folder.rglob("*") if p.is_file()}
    (folder/"freeze.json").write_text(pack(hashes))
    make(folder)
    source=json.loads((folder/"source.json").read_text())
    for suite in source["suites"]:
        suite["cases"]=suite["cases"][:TURNS]
    projection=[dict(task=s["task"],turns=[c["question"] for c in s["cases"]]) for s in source["suites"]]
    (folder/"source.json").write_text(pack(source))
    (folder/"inputs.json").write_text(pack(projection))
    (folder/"seal.json").write_text(pack({p:digest(folder/p) for p in ["source.json","inputs.json","freeze.json"]}))


def bare_prompt(task,history,question):
    return [{"role":"system","content":json.dumps(task,ensure_ascii=False)},*history,
            {"role":"user","content":question}]


def exchange(proc,packet):
    proc.stdin.write(pack(packet)+"\n")
    proc.stdin.flush()
    line=proc.stdout.readline()
    if not line:
        raise RuntimeError("Harness bridge closed before replying")
    return json.loads(line)


def lane(folder,local,bun,i,suite,level,arm,log,quiet):
    history=[]
    proc=None
    with tempfile.TemporaryDirectory() as home:
        if arm!="bare":
            proc=subprocess.Popen([bun,"--no-env-file","cold.ts" if arm=="ctx06" else "bridge.ts",
                "study-"+str(i),str(Path(home)/"turns.db")],cwd=folder,
                stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
        try:
            for j,question in enumerate(suite["turns"]):
                task=suite["task"]
                if proc:
                    packet=exchange(proc,dict(fresh=j==0,task=task,question=question))
                    if "messages" not in packet or packet.get("scope"):
                        raise ValueError(("Unexpected harness request",i,j,arm,packet.get("error")))
                    messages=packet["messages"]
                else:
                    messages=bare_prompt(task,history,question)
                if task["objective"] not in str(messages) or question not in str(messages):
                    raise ValueError("Missing task or question")
                row=local(messages,level,5193+100*i+j)
                valid=row["status"]=="ok"
                answer=row["text"] if valid else None
                if proc:
                    reply=exchange(proc,row)
                    answer=reply.get("answer")
                    if valid!=(answer is not None):
                        raise ValueError(("Unexpected commit status",arm,i,j,reply.get("error")))
                    if valid:
                        context=reply["context"]
                        usage=context["provider"]
                        if context["task"]!=task or any(usage[k]!=row[k] for k in ["input","output","reasoning"]):
                            raise ValueError("Task or accounting drift")
                        if arm=="current" and context["profile"]["reuse"]["mode"]!="local":
                            raise ValueError("Expected default local reuse")
                elif valid:
                    history.extend([messages[-1],{"role":"assistant","content":answer}])
                log.write(pack(dict(arm=arm,level=level,i=i,j=j,answer=answer,**row))+"\n")
                if not quiet:
                    print("Recorded",level,arm,i+1,j+1,row["status"],row["output"],flush=True)
        finally:
            if proc:
                proc.stdin.close()
                proc.stdout.close()
                if proc.wait(timeout=15):
                    raise RuntimeError("Harness exited unsuccessfully")


def measure(folder,local,bun,quiet=False):
    suites=json.loads((folder/"inputs.json").read_text())
    with (folder/"attempts.jsonl").open("x",buffering=1) as log:
        for i,suite in enumerate(suites):
            for n,level in enumerate(list(LEVELS)[::1 if i==0 else -1]):
                shift=(i+n)%3
                for arm in ARMS[shift:]+ARMS[:shift]:
                    lane(folder,local,bun,i,suite,level,arm,log,quiet)
    (folder/"complete.json").write_text(pack({p:digest(folder/p) for p in ["attempts.jsonl","seal.json"]}))


def summarize(folder):
    from oracle import labels
    for manifest in ("complete.json","seal.json","freeze.json"):
        for name,value in json.loads((folder/manifest).read_text()).items():
            file=(folder/name).resolve(strict=True)
            if not file.is_relative_to(folder.resolve()) or digest(file)!=value:
                raise ValueError("Changed benchmark file")
    suites=json.loads((folder/"source.json").read_text())["suites"]
    projection=[dict(task=s["task"],turns=[c["question"] for c in s["cases"]]) for s in suites]
    if json.loads((folder/"inputs.json").read_text())!=projection:
        raise ValueError("Different tasks scored and supplied")
    key=[labels(s,i) for i,s in enumerate(suites)]
    pending={(a,l,i,j) for a in ARMS for l in LEVELS for i in range(2) for j in range(TURNS)}
    records=[]
    for line in (folder/"attempts.jsonl").read_text().splitlines():
        x=json.loads(line)
        idx=(x["arm"],x["level"],x["i"],x["j"])
        if idx not in pending:
            raise ValueError("Unexpected or duplicate cell")
        pending.remove(idx)
        if (any(type(x[k])!=int or x[k]<0 for k in ("input","output","control","reasoning","visible"))
            or x["cached"]!=0 or x["cap"]!=LEVELS[x["level"]] or x["output"]>x["cap"]
            or x["reasoning"]+x["visible"]+x["control"]!=x["output"] or not math.isfinite(x["seconds"])
            or x["seconds"]<0 or (x["level"]=="off" and x["reasoning"])):
            raise ValueError("Invalid token or timing counters")
        ok=x["status"]=="ok"
        if ok!=(x["answer"] is not None) or ok!=bool(x["text"]) or (ok and x["finish"]!="stop"):
            raise ValueError("Incomplete answer cannot receive credit")
        kind,expected=key[x["i"]][x["j"]]
        x.update(kind=kind,correct=match(x["answer"],expected),raw=match(x["text"],expected),
                 wrapped=match(x["answer"],expected,True))
        records.append(x)
    if pending:
        raise ValueError("Missing attempts")
    data=[]
    for level in LEVELS:
        for arm in ARMS:
            v=[x for x in records if x["arm"]==arm and x["level"]==level]
            d={k:round(sum(x[k] for x in v),3) for k in ("correct","raw","wrapped","input","output","reasoning","visible","control","seconds")}
            d.update(arm=arm,level=level,n=len(v),tokens=d["input"]+d["output"],
                     ordinary=sum(x["correct"] for x in v if x["kind"] not in ("check","update")),
                     updates=sum(x["correct"] for x in v if x["kind"]=="update"),
                     checks=sum(x["correct"] for x in v if x["kind"]=="check"),
                     routing=sum(x["correct"] for x in v if x["i"]==0),
                     storage=sum(x["correct"] for x in v if x["i"]==1),
                     cutoffs=sum(x["finish"]=="length" for x in v),
                     failed=sum(x["status"]!="ok" for x in v))
            data.append(d)
    return data


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--out",type=Path,required=True)
    parser.add_argument("--model-lab",type=Path)
    parser.add_argument("--baseline-src",type=Path)
    parser.add_argument("--score",action="store_true")
    parser.add_argument("--worker",action="store_true",help=argparse.SUPPRESS)
    args=parser.parse_args()
    folder=args.out.resolve()
    if args.score:
        print(json.dumps(summarize(folder),indent=2))
        return
    lab=args.model_lab.resolve(strict=True)
    bun=shutil.which("bun")
    if args.worker:
        local=engine(lab/"model")
        local([dict(role="user",content="Say ready.")],"off",5193)
        measure(folder,local,bun)
        return
    model=verify_model(lab)
    folder.mkdir(exist_ok=False)
    (folder/"model.json").write_text(pack(model))
    prepare(folder,args.baseline_src.resolve(strict=True))
    with tempfile.TemporaryDirectory(dir=folder) as home:
        env=dict(HOME=home,TMPDIR=home+"/",PATH=os.path.dirname(bun)+":/bin:/usr/bin",
            HF_HUB_OFFLINE="1",TRANSFORMERS_OFFLINE="1",HF_HUB_DISABLE_TELEMETRY="1",
            TOKENIZERS_PARALLELISM="false",PYTHONHASHSEED="0",PYTHONDONTWRITEBYTECODE="1")
        subprocess.run([sys.executable,"-B","-u","matrix.py","--worker","--model-lab",str(lab),
                        "--out",str(folder)],cwd=folder,env=env,check=True)
    (folder/"summary.json").write_text(json.dumps(summarize(folder),indent=2)+"\n")


if __name__=="__main__":
    main()
