import { expect, test } from "bun:test";

function python(script:string) {
  const r=Bun.spawnSync({cmd:["python3","-I","-S","-B","-c",script],stderr:"pipe",stdout:"pipe"});
  expect(r.stderr.toString()).toBe("");
  expect(r.exitCode).toBe(0);
}

test("Report ablation removes only the text and excludes metadata and keys",()=>{
  python(`
import runpy,tempfile
from pathlib import Path
src=runpy.run_path("scripts/cybersoc-pairs.py")
bench,_=src["bridge"]["official"]()
with tempfile.TemporaryDirectory() as root:
    text=Path(root)/"fiction.txt"
    text.write_text("Complete redacted example.")
    item=dict(report_id="fiction",question_text="Which fruit?",options=["A) Apple","B) Cherry"],
              correct_answer=["SECRETKEY"],source="METADATA",url_source="HIDDEN")
    yes,no=src["pair"](bench,Path(root),0,item)
    assert yes.replace(text.read_text(),"")==no and yes.count(text.read_text())==1
    assert "Which fruit?" in no and "B) Cherry" in no
    assert all(v not in yes for v in ("SECRETKEY","METADATA","HIDDEN"))
`);
});

test("Report comparison refuses inference unless explicitly requested",()=>{
  const r=Bun.spawnSync({cmd:["bun","run","compare:reports"],stdout:"pipe",stderr:"pipe"});
  expect(r.exitCode).toBe(1);
  expect(r.stderr.toString()).toContain("Usage: bun run compare:reports");
});

test("Matched report inference keeps dependent questions together with unequal group sizes", () => {
  python(`
import runpy
src=runpy.run_path("scripts/report-dependence.py")
rows=[dict(report=g,full=dict(exact=x,jaccard=x),control=dict(exact=y,jaccard=y))
      for g,x,y in [('one',1,0),('one',1,0),('two',0,1)]]
m=src["uncertainty"](rows,500)["exact"]
assert abs(m["delta"]-1/3)<1e-8 and m["low"]==-1 and m["high"]==1
assert m["omit"]=={"one":-1,"two":1} and m["signFlip"]==1
assert src["uncertainty"](rows[:2]+[dict(rows[0],report="two")],500)["exact"]["signFlip"]==0.5
`);
});

test("Reading diagnostics use only visible choices and do not rewrite predictions", () => {
  python(`
import runpy
src=runpy.run_path("scripts/report-dependence.py")
flags=src["review"]
letters=["C","A"]
assert flags(letters,4,3)==["count"]
assert flags(letters,4,None)==[] and letters==["C","A"]
assert flags(["B","B"],4,2)==["duplicate"]
assert flags(["E"],4,None)==["unavailable"]
assert flags(["A","B","C","D"],4,None)==["all"]
assert flags([],4,None)==["empty"]
`);
});

test("A replay refuses shifted pairs, hidden retries, false labels and report substitutions", () => {
  python(`
import runpy
src=runpy.run_path("scripts/report-dependence.py")
row=dict(id="t",index=0,report="one",arm="control",promptHash="h",wireHash="w")
a=dict(row, response='{"correct_answers":["C"]}',letters=["C"],accepted=True,failure=None,
       finishReason="stop",issues=[],calls=1,httpStatus=200,operations=["context.compile","hal.domain-reasoning"],
       salReviews=0,references=[],durationMs=100,inputTokens=20,outputTokens=12)
src["verify"](row,a)
for mutation in (dict(arm="full"),dict(calls=2),dict(salReviews=1),dict(promptHash="x"),dict(report="two"),
                 dict(letters=["B"]),dict(inputTokens=8190),dict(wireHash="new"),dict(references=["extra"])):
    try:src["verify"](row,dict(a,**mutation))
    except ValueError:pass
    else:raise AssertionError(mutation)
`);
});

test("Wrong-count replies keep native credit but earn zero under the common contract",()=>{
  python(`
import runpy
src=runpy.run_path("scripts/report-dependence.py")
_,judge=src["bridge"]["official"]()
item=dict(report_id="fiction",source="x",url_source="",question_text="Pick 2",options=["A) Apple","B) Berry","C) Cherry"],correct_answer=["A","C"])
a=dict(letters=["A","B","C"],accepted=True,response='{"correct_answers":["A","B","C"]}',durationMs=1200,inputTokens=10,outputTokens=5)
native,row=src["grade"](judge,0,item,a,2)
assert native["score"]==2/3 and row["jaccard"]==row["exact"]==0 and not row["valid"]
assert row["correct"]==2 and row["extra"]==1 and row["missing"]==0
pooled=src["summarize"]([dict(control=row,full=row,outcome="neither",same=False,repeated=False)])["full"]
assert pooled["correct"]==pooled["extra"]==0 and pooled["missing"]==2 and pooled["precision"] is None
assert row["flags"]==["count","all"]
native,row=src["grade"](judge,0,item,dict(a,accepted=False,response="malformed",letters=[]),2)
assert native["answered_correctly"]=="parsing error" and row["jaccard"]==0 and not row["valid"]
assert src["outcome"](0,1)=="gained" and src["outcome"](1,0)=="lost"
assert src["outcome"](1,1)=="both" and src["outcome"](0,0)=="neither"
`);
});

test("The paired summary distinguishes newly correct and newly incorrect items, including total time",()=>{
  python(`
import runpy
src=runpy.run_path("scripts/report-dependence.py")
def answer(x,t):
    return dict(valid=True,exact=x,jaccard=x,flags=[],correct=x,extra=1-x,missing=1-x,seconds=t,input=50,output=5)
rows=[dict(control=answer(c,1),full=answer(f,4),outcome=src["outcome"](c,f),same=c==f,repeated=True)
      for c,f in [(1,0),(0,1),(0,1),(0,0)]]
s=src["summarize"](rows)
assert s["outcomes"]=={"gained":2,"lost":1,"neither":1}
assert s["control"]["exact"]==0.25 and s["full"]["exact"]==0.5
assert s["full"]["seconds"]==16 and s["full"]["precision"]==s["full"]["recall"]==0.5
`);
});

test("Jaccard change counts use partial credit and precision has no question-level swaps",()=>{
  python(`
import runpy
lib=runpy.run_path("scripts/report-dependence.py")
assert "metric_swaps" in lib
rows=[dict(a=dict(exact=0,jaccard=x),b=dict(exact=0,jaccard=y))
      for x,y in [(0.5,0.2),(0.5,0),(0.3,0.4),(0.5,0.5)]]
swaps=lib["metric_swaps"]
assert swaps(rows,"a","b","exact")==dict(gains=0,losses=0)
assert swaps(rows,"a","b","jaccard")==dict(gains=2,losses=1)
assert swaps(rows,"a","b","precision")==dict(gains=None,losses=None)
`);
});

test("paired diagnostics compare raw selections even when both failed validation", () => {
  python(`
import runpy
src=runpy.run_path("scripts/report-dependence.py")
assert "same_selection" in src, "raw equality must be independent of acceptance"
same=src["same_selection"]
a=dict(valid=False,letters="A B D")
assert same(a,dict(valid=False,letters="D A B"))
assert not same(a,dict(valid=True,letters="A B"))
assert not same(dict(letters=""),dict(letters=""))
`);
});

test("only frozen historical replay accepts the original supervisor digest", () => {
  python(`
import runpy
lib = runpy.run_path("scripts/report-dependence.py")
verify = lib["verify_plan_file"]
original = "sha256:0f33eee8e14625eb807caaa5b5d8b947fca30f52f11e5a46cf502bccbb75366a"
path = "src/chandra/supervisor.ts"
verify(path, original, True)
for digest, historical in [(original,False),("changed",True)]:
    try:
        verify(path, digest, historical)
    except ValueError:
        pass
    else:
        raise AssertionError("incorrect replay pin accepted")
`);
});
