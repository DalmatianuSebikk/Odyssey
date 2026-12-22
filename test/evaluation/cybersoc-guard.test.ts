import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assessReport } from "../../scripts/cybersoc-reader.ts";
import { largeModel } from "../../scripts/hotpot-reader.ts";
import { sha256Digest } from "../../src/contracts/index.ts";

const options=["A) Apple","B) Berry","C) Cherry","D) Plum"];
function fixture(question:string){
  return {question, options, prompt:question+" "+options.join(" ")};
}
async function run(question:string, letters:string[], packet=fixture(question), raw?:string){
  const root=mkdtempSync(join(tmpdir(),"report-guard-"));
  let schema:any;
  try {
    const result=await assessReport(root,packet,1,async req=>{
      const body=JSON.parse(req.body!);
      expect(body.messages[1].content).toBe(packet.prompt);
      schema=body.response_format.json_schema.schema.properties.correct_answers;
      return {ok:true,latencyMs:1,response:{status:200,headers:{},body:null,
        textBody:JSON.stringify({model:largeModel,choices:[{finish_reason:"stop",message:{role:"assistant",
          content:raw??JSON.stringify({correct_answers:letters})}}]})}};
    },true);
    return {result,schema};
  } finally { rmSync(root,{recursive:true,force:true}); }
}

test("Report reader refuses unavailable letters even if decoding ignores the schema",async()=>{
  const {result}=await run("Choose fruit",["E"]);
  expect(result.accepted).toBe(false);
  expect(result.failure).toBe("unavailable-option");
  expect(result.response).toBe('{"correct_answers":["E"]}');
  expect(result.calls).toBe(1);
});

test("An explicit count is enforced once without rewriting answers",async()=>{
  for(const letters of [["B"],["A","B","D"]]){
    const {result}=await run("Pick 2.",letters);
    expect(result.accepted).toBe(false);
    expect(result.failure).toBe("count-mismatch");
    expect(result.letters).toEqual([]);
    expect(result.response).toBe(JSON.stringify({correct_answers:letters}));
  }
});

test("The model schema follows only the visible options and explicit count",async()=>{
  const {schema,result}=await run("Select 2",["D","B"]);
  expect(schema.items.enum).toEqual(["A","B","C","D"]);
  expect([schema.minItems,schema.maxItems,schema.uniqueItems]).toEqual([2,2,true]);
  expect(result.accepted).toBe(true);
});

test("All choices trigger review and remain legal when a count is omitted",async()=>{
  const {result,schema}=await run("Which fruit?",["A","B","C","D"]);
  expect(result.accepted).toBe(true);
  expect(result.review).toEqual(["all-options"]);
  expect([schema.minItems,schema.maxItems]).toEqual([1,4]);
  expect(result.salReviews).toBe(0);
});

test("A duplicate JSON field cannot override the submitted answer",async()=>{
  const {result}=await run("Which fruit?",[],undefined,'{"correct_answers":["A"],"correct_answers":["B"]}');
  expect(result.accepted).toBe(false);
});

test("A question-only submission cites each visible choice without claiming report support",async()=>{
  const {result}=await run("Which fruit?",["B","D"]);
  expect(result.certainty).toBe("unknown");
  expect(result.locators).toEqual(["/options/1","/options/3"]);
  expect(result.traces.map(t=>t.status)).toEqual(["no-report","no-report"]);
});

function fullPacket(){
  const pages=["","A colorful picnic 🍓.\nApple and Cherry are in the basket.\n","There are no other fruits."];
  const text=pages.join("");
  const q=fixture("Pick 2 from the basket.");
  return {...q,prompt:"\n            "+text+"\n            "+q.prompt,
    reportSource:{report:"example",textHash:sha256Digest(text),pages:pages.map(p=>({length:p.length,hash:sha256Digest(p)}))}};
}
test("Each letter gets a verifiable, page-specific candidate or a recorded gap",async()=>{
  const packet=fullPacket();
  const {result}=await run(packet.question,["A","D"],packet);
  expect(result.accepted).toBe(true);
  expect(result.traces?.length).toBe(2);
  const a=result.traces[0]!, d=result.traces[1]!;
  expect(a.status).toBe("candidate");
  expect(a.span?.page).toBe(2);
  expect(a.span?.hash).toBe(sha256Digest("Apple and Cherry are in the basket."));
  expect(a.optionHash).toBe(sha256Digest("A) Apple"));
  expect(a.questionHash).toBe(sha256Digest(packet.question));
  expect(d.status).toBe("no-match");
  expect(d.span).toBeNull();
  expect(result.certainty).toBe("unknown");
  expect(result.inputQuality?.blankPages).toEqual([1]);
});
test("A mismatched report is refused before transport",async()=>{
  const packet=fullPacket();
  packet.prompt=packet.prompt.replace("basket.","shelf.");
  await expect(run(packet.question,["A","C"],packet)).rejects.toThrow("report");
});
test("Visible constraints cannot come from report prose, metadata or answer keys",async()=>{
  const q=fixture("Which fruits?");
  const packet={...q,prompt:"Pick 1. "+q.prompt,correct_answer:["B"],requested:1};
  const {result,schema}=await run(q.question,["C","A"],packet);
  expect(result.accepted).toBe(true);
  expect(schema.maxItems).toBe(4);
  expect(result.traces.every(t=>t.status==="no-report")).toBe(true);
});
test("Ambiguous counts, invalid option labels and options absent from the prompt fail closed",async()=>{
  for (const packet of [fixture("Choose 1. Select 2."),fixture("Pick 7."),{...fixture("Fruit?"),options:["A) Apple","A) Berry"]},
    {...fixture("Fruit?"),options:["A) Apple","B) Orange"]}])
    await expect(run(packet.question,["A"],packet)).rejects.toThrow();
});

test("Trace replay rejects missing, relocated, forged or swapped candidates",async()=>{
  const {verifyTraces}=await import("../../src/evaluation/report-reading.ts");
  const packet=fullPacket();
  const {result}=await run(packet.question,["A","C"],packet);
  const [a,c]=result.traces;
  expect(verifyTraces(packet,["A","C"],result.traces)).toBe(true);
  for (const bad of [[],[c!,a!],[a!,a!],[{...a!,span:null},c!],
    [{...a!,optionHash:"bad"},c!],[{...a!,report:"wrong"},c!],
    [{...a!,span:{...a!.span!,start:5}},c!],[{...a!,span:{...a!.span!,page:1}},c!],
    [{...a!,span:{...a!.span!,hash:"bad"}},c!]]) {
    expect(()=>verifyTraces(packet,["A","C"],bad)).toThrow("trace");
  }
  expect(()=>verifyTraces({...packet,prompt:packet.prompt+" changed"},["A","C"],result.traces)).toThrow();
});

test("The saved-response verifier rejects an unpinned audit before any model can run",()=>{
  const r=Bun.spawnSync({cmd:["bun","run","verify:reading","missing.json","missing","package.json","unused"],
    stdout:"pipe",stderr:"pipe"});
  expect(r.exitCode).toBe(1);
  expect(r.stderr.toString()).toContain("Unexpected paired audit");
});

test("Passage matching joins PDF line wraps but never crosses a page boundary",async()=>{
  const question="Which colors are listed?";
  const options=["A) Blue yellow orange green","B) Green red violet white"];
  const pages=["Blue\nyellow\norange\ngreen","red\nviolet\nwhite"];
  const text=pages.join("");
  const q={question,options,prompt:"\n            "+text+"\n            "+question+" "+options.join(" "),
    reportSource:{report:"sample",textHash:sha256Digest(text),pages:pages.map(v=>({length:v.length,hash:sha256Digest(v)}))}};
  const {result}=await run(question,["A","B"],q);
  const a=result.traces[0]!, b=result.traces[1]!;
  expect(a.status).toBe("candidate");
  expect(a.span?.start).toBe(0);
  expect(a.span?.end).toBe(pages[0]!.length);
  expect(b.span?.page).toBe(2);
  expect(b.span!.start).toBeGreaterThanOrEqual(pages[0]!.length);
});

test("Fragmented extraction is flagged and the original source offsets survive whitespace splits",async()=>{
  const question="Which fruit?", options=["A) Strawberry raspberry","B) Blueberry grapefruit"];
  const text="St ra wb er ry ra sp be rr y.";
  const packet={question,options,prompt:"\n            "+text+"\n            "+question+" "+options.join(" "),
    reportSource:{report:"sample",textHash:sha256Digest(text),pages:[{length:text.length,hash:sha256Digest(text)}]}};
  const {result}=await run(question,["A"],packet);
  expect(result.inputQuality?.fragmented).toBe(true);
  expect(result.traces[0]?.span?.hash).toBe(sha256Digest(text));
  expect(result.traces[0]?.semanticSupport).toBe("unchecked");
});

test("A reviewer can bind an unresolved letter to a specific original page without altering its score",async()=>{
  const {verifyReview}=await import("../../src/evaluation/report-reading.ts");
  const packet=fullPacket();
  const {result}=await run(packet.question,["A","D"],packet);
  const t=result.traces[1]!, start=packet.reportSource.pages[1]!.length;
  const text="There are no other fruits.";
  const entry={letter:"D",report:"example",promptHash:t.promptHash,optionHash:t.optionHash,
    span:{page:3,start,end:start+text.length,hash:sha256Digest(text)},decision:"ambiguous"};
  const verified=verifyReview(packet,result.submitted,entry);
  expect(verified.decision).toBe("ambiguous");
  expect(verified.origin).toBe("reviewer");
  expect(t.status).toBe("no-match");
  expect(result.letters).toEqual(["A","D"]);
  for(const bad of [{...entry,letter:"B"},{...entry,promptHash:"bad"},{...entry,report:"other"},
    {...entry,decision:"auto-approved"},{...entry,span:{...entry.span,start:-1}},
    {...entry,span:{...entry.span,page:2}},{...entry,span:{...entry.span,hash:"fake"}}])
    expect(()=>verifyReview(packet,result.submitted,bad)).toThrow();
});
test("Question qualifiers are bound to the visible question only",async()=>{
  const {result}=await run("Which fruit is NOT listed? Choose 2",["B","D"]);
  expect(result.qualifiers).toEqual(["negative","explicit-count"]);
});

test("Timings keep reported input separate from evaluation work and reject shifted server records",()=>{
  const script=`
import runpy
parse=runpy.run_path("scripts/reading-timing.py")["align"]
raw="""slot print_timing: id 0 | task 91 | prompt eval time = 170.10 ms / 20 tokens
slot print_timing: id 0 | task 91 |        eval time = 35.40 ms / 3 tokens
[GIN] x | 200 | 206ms | 127.0.0.1 | POST     "/v1/chat/completions"
"""
rows=[dict(index=0,id="test",arm="full",report="a",inputTokens=120,outputTokens=3,durationMs=206)]
x=parse(raw,rows)[0]
assert x["evaluated"]==20 and x["reported"]==120 and x["first"]
for log in (raw+raw, raw.replace("3 tokens","4 tokens"),raw.replace("91","92",1),raw.replace("200","500"),raw.replace("20 tokens","220 tokens")):
    try:parse(log,rows)
    except ValueError:pass
    else:raise AssertionError
`;
  const r=Bun.spawnSync({cmd:["python3","-I","-S","-B","-c",script],stdout:"pipe",stderr:"pipe"});
  expect(r.stderr.toString()).toBe("");
  expect(r.exitCode).toBe(0);
});

test("Regrading a count failure preserves raw overlap, selected letters and the reason for rejection",()=>{
  const script=`
import runpy
b=runpy.run_path("scripts/report-dependence.py")
_,judge=b["bridge"]["official"]()
r=dict(report_id="fiction",source="x",url_source="",question_text="Pick 2",options=["A) Apple","B) Berry","C) Plum"],correct_answer=["A","C"])
a=dict(letters=[],submitted=["A"],accepted=False,failure="count-mismatch",response='{"correct_answers":["A"]}',durationMs=1200,inputTokens=10,outputTokens=5)
native,row=b["grade"](judge,0,r,a,2)
assert native['score']==0.5 and row["flags"]==["count"] and row["letters"]=="A" and row["missing"]==1
assert not row["valid"] and row["jaccard"]==0
`;
  const r=Bun.spawnSync({cmd:["python3","-I","-S","-B","-c",script],stdout:"pipe",stderr:"pipe"});
  expect(r.stderr.toString()).toBe("");
  expect(r.exitCode).toBe(0);
});
