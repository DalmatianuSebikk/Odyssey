"""Two independent runs of the paired Qwen4 correction challenge. Local model only."""
import argparse
import json
import math
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

from matrix import ARMS, lane, pack, stage_arms
from study import HERE, digest, verify_model
from thinking import engine, LEVELS

EFFORTS=("high","xhigh")


def project(suites):
    return [dict(task=s["task"],turns=s["turns"]) for s in suites]


def stamp(folder,name,names):
    with (folder/name).open("x") as f:
        f.write(pack({n:digest(folder/n) for n in names}))


def prepare(folder,baseline):
    from challenge_cases import make
    stage_arms(folder,baseline)
    for name in ("challenge.py","challenge_cases.py","test_challenge.py"):
        shutil.copyfile(HERE/name,folder/name)
    stamp(folder,"freeze.json",[str(p.relative_to(folder)) for p in folder.rglob("*") if p.is_file()])
    suites=make()
    if len(suites)!=10 or any(len(s["turns"])!=10 for s in suites) or len({t for s in suites for t in s["turns"]})!=100:
        raise ValueError("Expected 100 distinct cases")
    (folder/"source.json").write_text(pack(suites))
    (folder/"inputs.json").write_text(pack(project(suites)))
    stamp(folder,"seal.json",["source.json","inputs.json","freeze.json"])


def measure(folder,local,bun,r,quiet=False):
    suites=json.loads((folder/"inputs.json").read_text())
    with (folder/f"round{r}.jsonl").open("x",buffering=1) as log:
        for i in range(10) if r==0 else reversed(range(10)):
            shift=i%3
            arms=ARMS[shift:]+ARMS[:shift]
            ordering=[(level,a) for level in EFFORTS[::1 if i%2==0 else -1] for a in arms]
            for level,arm in ordering[::1 if r==0 else -1]:
                lane(folder,local,bun,i,suites[i],level,arm,log,True)
                if not quiet:
                    print("Finished",r+1,i+1,level,arm,flush=True)


def check(folder,manifest,expected=None):
    files=json.loads((folder/manifest).read_text())
    if expected is not None and set(files)!=set(expected):
        raise ValueError("Unexpected manifest")
    for name,value in files.items():
        p=(folder/name).resolve(strict=True)
        if not p.is_relative_to(folder.resolve()) or digest(p)!=value:
            raise ValueError("Changed file "+name)


def seal(folder):
    stamp(folder,"complete.json",["round0.jsonl","round1.jsonl","seal.json"])


def component(text):
    # Secondary diagnostic only. Never search an explanation or incomplete answer.
    line=(text or "").strip().strip("*`").replace("−","-").strip()
    if not re.fullmatch(r"-?\d+(?:\s*\|\s*-?\d+){0,2}",line,re.ASCII):
        return []
    return [x.strip() for x in line.split("|")]


def verified_rows(folder,partial=False):
    from challenge_cases import answers
    if partial:
        if (folder/"complete.json").exists():
            raise ValueError("Use full scoring for a sealed study")
    else:
        check(folder,"complete.json",["round0.jsonl","round1.jsonl","seal.json"])
    check(folder,"seal.json",["source.json","inputs.json","freeze.json"])
    check(folder,"freeze.json")
    suites=json.loads((folder/"source.json").read_text())
    if project(suites)!=json.loads((folder/"inputs.json").read_text()):
        raise ValueError("Mismatched inputs")
    gold=[answers(s) for s in suites]
    pending={(r,i,j,l,a) for r in range(2) for i in range(10) for j in range(10) for l in EFFORTS for a in ARMS}
    rows={}
    for r in range(2):
        for line in (folder/f"round{r}.jsonl").read_text().splitlines():
            x=json.loads(line)
            idx=r,x["i"],x["j"],x["level"],x["arm"]
            if idx not in pending:
                raise ValueError("Unexpected or duplicate attempt")
            pending.remove(idx)
            valid=x["status"]=="ok"
            if (any(type(x[k])!=int or x[k]<0 for k in ("input","output","control","reasoning","visible"))
                or x["cached"]!=0 or x["cap"]!=LEVELS[x["level"]] or x["output"]>x["cap"]
                or x["reasoning"]+x["visible"]+x["control"]!=x["output"] or not math.isfinite(x["seconds"])
                or x["seconds"]<0 or x["seed"]!=5193+x["i"]*100+x["j"] or x["finish"] not in ("stop","length")
                or valid!=bool(x["text"]) or valid!=bool(x["answer"]) or (valid and x["finish"]!="stop")
                or (valid and x["text"].strip()!=x["answer"].strip())):
                raise ValueError("Invalid completion or accounting")
            answer=(x["answer"] or "").strip()
            key=gold[x["i"]][x["j"]]
            parts=key.split("|")
            parsed=component(answer)
            x.update(r=r,correct=answer==key,change=len(parts)==3,normalized=parts==parsed,
                pair=len(parsed)==3 and parsed[:2]==parts[:2],result=parsed[-1:]==parts[-1:],
                same=len(parts)==3 and parts[0]==parts[1])
            rows[idx]=x
    if pending and (not partial or any(idx[0]==0 for idx in pending)):
        raise ValueError("Missing attempts")
    return rows


def stopped(folder):
    """Report a complete first round. Partial repeats never enter its scores."""
    names=("round0.jsonl","round1.jsonl","seal.json")
    hashes={n:digest(folder/n) for n in names}
    rows=verified_rows(folder,partial=True)
    if any(digest(folder/n)!=h for n,h in hashes.items()):
        raise ValueError("Journal changed during scoring")
    pairs=[(rows[(0,*idx[1:])],x) for idx,x in rows.items() if idx[0]==1]
    if len(pairs)==600:
        raise ValueError("Both rounds are present. Verify completion separately.")
    first={idx:x for idx,x in rows.items() if idx[0]==0}
    return dict(status="stopped",journalHashes=hashes,roundOne=aggregate(first,one_round=True),
        repeatAttempts=len(pairs),sameTextAndFinish=sum((a["text"],a["finish"])==(b["text"],b["finish"]) for a,b in pairs),
        samePrompt=sum(a["hash"]==b["hash"] for a,b in pairs),
        equalDelivered=sum(a["answer"] is not None and a["answer"]==b["answer"] for a,b in pairs),
        repeatedTokens=sum(x["input"]+x["output"] for _,x in pairs))


def report(folder):
    return aggregate(verified_rows(folder))


def aggregate(rows,one_round=False):
    data=[]
    for level in EFFORTS:
        for arm in ARMS:
            v=[x for x in rows.values() if x["arm"]==arm and x["level"]==level]
            d={k:round(sum(x[k] for x in v),3) for k in ("correct","normalized","pair","result","input","output","control","reasoning","visible","seconds")}
            first=[x for x in v if x["r"]==0]
            paired=[] if one_round else [(x,rows[1,x["i"],x["j"],level,arm]) for x in first]
            d.update(arm=arm,level=level,n=len(v),tokens=d["input"]+d["output"],
                rounds=[sum(x["correct"] for x in v if x["r"]==r) for r in range(2)],
                repeat=sum(x["answer"] is not None and x["answer"]==y["answer"] for x,y in paired),
                samePrompt=sum(x["hash"]==y["hash"] for x,y in paired),
                stableCorrect=sum(x["correct"] and y["correct"] for x,y in paired),
                corrections=sum(x["correct"] for x in v if x["change"]),
                reaffirmed=sum(x["correct"] for x in v if x["same"]),
                following=sum(x["correct"] for x in v if x["j"] in (2,4,7,9)),
                cutoffs=sum(x["finish"]=="length" for x in v),
                invalid=sum(x["status"]!="ok" for x in v),
                byFamily=[sum(x["correct"] for x in v if x["i"]%5==k) for k in range(5)])
            d["tokensPerCorrect"]=round(d["tokens"]/d["correct"],2) if d["correct"] else None
            if one_round:
                for k in ("repeat","samePrompt","stableCorrect","rounds"):
                    del d[k]
            d["gainsLosses"]={}
            for other in ARMS:
                matches=[(x["correct"],rows[x["r"],x["i"],x["j"],level,other]["correct"]) for x in v]
                d["gainsLosses"][other]=[matches.count((True,False)),matches.count((False,True))]
            data.append(d)
    return data


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--out",type=Path,required=True)
    parser.add_argument("--model-lab",type=Path)
    parser.add_argument("--baseline-src",type=Path)
    scoring=parser.add_mutually_exclusive_group()
    scoring.add_argument("--score",action="store_true")
    scoring.add_argument("--score-stopped",action="store_true",help="Report round one separately from a stopped repeat")
    parser.add_argument("--worker",type=int,choices=(0,1),help=argparse.SUPPRESS)
    args=parser.parse_args()
    folder=args.out.resolve()
    if args.score or args.score_stopped:
        print(json.dumps(stopped(folder) if args.score_stopped else report(folder),indent=2))
        return
    lab=args.model_lab.resolve(strict=True)
    bun=shutil.which("bun")
    if args.worker is not None:
        local=engine(lab/"model")
        local([dict(role="user",content="Say ready.")],"off",5193)
        measure(folder,local,bun,args.worker)
        return
    model=verify_model(lab)
    folder.mkdir(exist_ok=False)
    (folder/"model.json").write_text(pack(model))
    prepare(folder,args.baseline_src.resolve(strict=True))
    for r in range(2):
        with tempfile.TemporaryDirectory(dir=folder) as home:
            env=dict(HOME=home,TMPDIR=home+"/",PATH=os.path.dirname(bun)+":/bin:/usr/bin",
                HF_HUB_OFFLINE="1",TRANSFORMERS_OFFLINE="1",HF_HUB_DISABLE_TELEMETRY="1",
                TOKENIZERS_PARALLELISM="false",PYTHONHASHSEED="0",PYTHONDONTWRITEBYTECODE="1")
            subprocess.run([sys.executable,"-B","-u","challenge.py","--worker",str(r),"--model-lab",str(lab),
                            "--out",str(folder)],cwd=folder,env=env,check=True)
        check(folder,"seal.json",["source.json","inputs.json","freeze.json"])
        check(folder,"freeze.json")
        if len((folder/f"round{r}.jsonl").read_text().splitlines())!=600:
            raise ValueError("Incomplete round")
    seal(folder)
    (folder/"summary.json").write_text(json.dumps(report(folder),indent=2)+"\n")


if __name__=="__main__":
    main()
