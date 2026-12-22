import {expect, test} from "bun:test";
import {readingPlan, replayReading, type Profile} from "../../scripts/reading-trials.ts";
import {sha256Digest} from "../../src/contracts/index.ts";

const item = {report:"The basket contains only pears.", question:"Which fruit is in the basket?",
  options:["A) Pear","B) Plum"], key:"SECRET", reviews:["SECRET"]};
function fixture(profile:Profile="glm-max", options=item) {
  return readingPlan(options,profile).map(({hash,arm,repeat,body})=>({
    hash,arm,repeat,reply:JSON.stringify({model:JSON.parse(body).model,
      choices:[{finish_reason:"stop", message:{role:"assistant",reasoning_content:"SECRET",
        content:JSON.stringify({correct_answers:[repeat?"B":"A"]})}}],
      usage:{completion_tokens:21,completion_tokens_details:{reasoning_tokens:11},note:"SECRET"}})
  }));
}
for (const profile of ["qwen-local","glm-high","glm-max"] as const) {
  test(profile+" repeats identical full input with arm order reversed and no hidden fields",()=>{
    const plan=readingPlan(item,profile);
    expect(plan).toHaveLength(4);
    expect(plan[0]!.arm).not.toBe(plan[2]!.arm);
    expect(new Set(plan.map(r=>r.hash)).size).toBe(2);
    for(const {body,hash,arm} of plan){
      expect(sha256Digest(body)).toBe(hash);
      expect(body).not.toContain("SECRET");
      const req=JSON.parse(body);
      expect(req.reasoning_effort).toBe(profile==="qwen-local"?"none":profile.slice(4));
      expect(req.max_tokens).toBe(8192);
      const [system,user]=req.messages;
      expect(system.content).toContain("uppercase");
      const data=JSON.parse(user.content);
      expect(data.report).toBe(item.report);
      expect(data.options).toEqual(item.options);
      if(arm==="odyssey-hal")expect(data.candidatePassages).toContain(item.report);
      else expect(data.candidatePassages).toBeUndefined();
    }
  });
  test(profile+" replays through isolated HAL and separates raw answers from verified answers",async()=>{
    const result=await replayReading(item,profile,fixture(profile));
    expect(JSON.stringify(result)).not.toContain("SECRET");
    expect(result.summary).toEqual(["direct","odyssey-hal"].map(arm=>({arm,pairs:1,usable:1,disagreements:1,invalid:0})));
    for(const row of result.rows){
      expect(row.support?.status).toBe(row.repeat?"contradicted":"supported");
      expect(row.letters).toEqual(row.repeat?["B"]:["A"]);
      expect(row.halAccepted).toBe(row.arm==="direct"?null:!row.repeat);
      expect(row.diagnostics).toMatchObject({output:21,reasoning:11,reason:null});
    }
  });
}
test("reject missing, duplicated, misbound and drifted receipts",async()=>{
  const rows=fixture();
  for(const records of [rows.slice(1),[...rows,rows[0]!],[rows[0]!,...rows.slice(0,3)],
      rows.map(r=>({...r,hash:"bogus"}))]){
    let rejected=false;
    try{await replayReading(item,"glm-max",records)}catch{rejected=true}
    expect(rejected).toBe(true);
  }
});
test("failures remain in the denominator and only structural details survive",async()=>{
  const rows=fixture();
  const replies=['{"SECRET":1}',"garbage SECRET",...["length","stop"].map(finish_reason=>JSON.stringify({
    model:"glm-5.4",choices:[{finish_reason,message:{role:"assistant",content:'{"correct_answers":["B"],"PRIVATE":"SECRET"}'}}],
    usage:{completion_tokens:1150,completion_tokens_details:{reasoning_tokens:707}}}))];
  const result=await replayReading(item,"glm-max",rows.map((r,i)=>({...r,reply:replies[i]!})));
  expect(JSON.stringify(result)).not.toContain("SECRET");
  expect(result.rows.map(r=>r.diagnostics.reason)).toEqual(["envelope","envelope","cutoff","extra-field"]);
  expect(result.rows[2]!.diagnostics).toMatchObject({cap:"below",output:1150,reasoning:707,shape:"extra-field"});
  for(const s of result.summary)expect(s).toMatchObject({pairs:1,usable:0,invalid:2,disagreements:0});
});
test("inference requires independent support and keeps the model's selection",async()=>{
  const data={...item,question:"Which fruit is most likely?"};
  const votes=[{optionsHash:sha256Digest(JSON.stringify(data.options)),reportHash:sha256Digest(data.report),questionHash:sha256Digest(data.question),optionHash:sha256Digest(data.options[0]!),
    start:0,end:data.report.length,hash:sha256Digest(data.report),decision:"supports" as const}];
  for(const reviews of [[],votes]){
    const result=await replayReading(data,"glm-high",fixture("glm-high",data),reviews);
    const first=result.rows.find(r=>!r.repeat&&r.arm==="odyssey-hal")!;
    expect(first.halAccepted).toBe(!!reviews.length);
    expect(first.letters).toEqual(["A"]);
  }
});
test("reject ambiguous envelopes and preserve only validated usage fields",async()=>{
  const rows=fixture();
  const valid=rows[0]!.reply;
  const replies=['"finish_reason":"length",','"finish_\\u0072eason":"length",','"delta":{},','"error":{"message":"SECRET"},']
    .map(prefix=>valid.replace('"finish_reason"',prefix+'"finish_reason"'));
  const result=await replayReading(item,"glm-max",rows.map((r,i)=>({...r,reply:replies[i]!})));
  for(const r of result.rows){
    expect(r.diagnostics.reason).toBe("envelope");
    expect(r.letters).toEqual([]);
  }
  const bad=await replayReading(item,"glm-max",rows.map(r=>({...r,reply:r.reply.replace('"reasoning_tokens":11','"reasoning_tokens":28')})));
  for(const r of bad.rows)expect(r.diagnostics).toMatchObject({reasoning:null,usageConflict:true});
});
test("transport errors have no answer shape and permutations of the same set agree",async()=>{
  const rows=fixture();
  const result=await replayReading(item,"glm-max",rows.map(r=>({...r,reply:{error:"timeout" as const}})));
  for(const r of result.rows)expect(r.diagnostics).toMatchObject({shape:null,reason:"timeout",cap:"unknown"});
  const reordered=await replayReading(item,"glm-max",rows.map(r=>{
    const doc=JSON.parse(r.reply);
    doc.choices[0].message.content=JSON.stringify({correct_answers:r.repeat?["A","B"]:["B","A"]});
    return {...r,reply:JSON.stringify(doc)};
  }));
  for(const summary of reordered.summary)expect(summary).toMatchObject({usable:1,disagreements:0});
});
test("oversized cases are rejected before scheduling even the direct arm",()=>{
  expect(()=>readingPlan({...item,report:item.report.repeat(1500)},"glm-high")).toThrow();
});
test("missing outcomes and duplicated response IDs cannot establish independent repeats",async()=>{
  for(const reply of [undefined,null,{error:"unknown"},JSON.stringify({...JSON.parse(fixture()[0]!.reply),id:"reused"})]){
    const rows=fixture().map(r=>({...r,reply:reply as string}));
    let rejected=false;
    try{await replayReading(item,"glm-max",rows)}catch{rejected=true}
    expect(rejected).toBe(true);
  }
  const timeouts=fixture().map(r=>({...r,reply:{error:"timeout" as const}}));
  let rejected=false;
  try{await replayReading(item,"glm-max",timeouts,[{} as never])}catch{rejected=true}
  expect(rejected).toBe(true);
});
test("a reviewer can bind a decision before seeing any of the repeated replies",async()=>{
  const {reviewSheet}=await import("../../src/evaluation/reading-support.ts");
  const data={...item,report:"The north orchard produced 30 crates. The south orchard produced 10 crates.",
    question:"Which orchard was most productive?",options:["A) North","B) South"]};
  const sheet=reviewSheet(data);
  expect(JSON.stringify(sheet)).not.toContain("SECRET");
  const vote={...sheet.binding,optionHash:sheet.options[0]!.optionHash,...sheet.passages[0]!,decision:"supports" as const};
  const trial=await replayReading(data,"glm-high",fixture("glm-high",data),[vote]);
  for(const row of trial.rows){
    expect(row.support?.status).toBe(row.repeat?"unresolved":"supported");
    if(row.arm==="odyssey-hal")expect(row.halAccepted).toBe(!row.repeat);
  }
  expect(JSON.stringify(trial)).not.toContain("orchard");
});
test("the outer case file cannot discard a timeout by repeating a receipt key",async()=>{
  const {parseCase}=await import("../../scripts/reading-trials.ts");
  expect(()=>parseCase('{"records":[{"reply":{"error":"timeout"},"repl\\u0079":"ok"}]}')).toThrow();
  expect(()=>parseCase('{"SECRET":not JSON}')).toThrow(/Invalid offline case/);
});
