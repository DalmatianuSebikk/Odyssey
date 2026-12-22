import {expect, test} from "bun:test";
import {sha256Digest} from "../../src/contracts/index.ts";

const packet={question:"Which fruit is in the basket?",options:["A) Pear","B) Plum"],
  report:"The basket contains only pears."};
for(const [question,mode] of [
  ["Which fruit is in the basket?", "fact"],["Which outcome would follow?", "inference"],
  ["Which is most likely?", "ranking"],["Which is the least supported conclusion?", "ranking"],
  ["Which fruit is NOT in the basket?", "fact"]
] as const) test("guidance follows public wording "+question,async()=>{
  const {prepareEvidence}=await import("../../src/evaluation/reading-support.ts");
  const e=prepareEvidence({...packet,question});
  expect(e.mode).toBe(mode);
  if(question.includes("NOT"))expect(e.guide).toContain("negation");
  if(mode==="inference")expect(e.guide).toContain("infer");
  if(mode==="ranking")expect(e.guide).toContain("Compare");
});
for(const [report,letter,expected] of [
  ["The basket contains only pears.","B","contradicted"],
  ["The basket contains only pears.","A","supported"],
  ["The basket contains pears.","B","unresolved"],
  ["The other basket contains plums.","B","unresolved"],
  ["The basket does not contain plums.","B","contradicted"],
  ["The basket might contain plums.","B","unresolved"],
  ["The basket contains plums. The basket does not contain plums.","B","conflicting"],
  ["The basket contains only pears and plums.","B","unresolved"],
  ["The basket contains only pears, according to a rumour.","A","unresolved"],
] as const) test("post-answer verification "+report+" "+letter,async()=>{
  const {verifySelection}=await import("../../src/evaluation/reading-support.ts");
  const v=verifySelection({...packet,report},[letter]);
  expect(v.status).toBe(expected);
  for(const s of v.choices[0]!.spans) expect(sha256Digest(report.slice(s.start,s.end))).toBe(s.hash);
});
test("feedback cannot omit the negative passage in favour of repeated positive mentions",async()=>{
  const {prepareEvidence}=await import("../../src/evaluation/reading-support.ts");
  const report="The basket contains plums. ".repeat(100)+"The basket does not contain plums.";
  const result=prepareEvidence({...packet,report});
  const excerpts=result.passages.map(p=>p.text);
  expect(excerpts).toContain("The basket contains plums.");
  expect(excerpts).toContain("The basket does not contain plums.");
  expect(excerpts.join("").length).toBeLessThanOrEqual(2400);
  expect(new Set(excerpts).size).toBe(excerpts.length);
  for(const p of result.passages)expect(report.slice(p.start,p.end)).toBe(p.text);
});
test("absence, ranking and negative wording cannot masquerade as positive proof",async()=>{
  const {verifySelection}=await import("../../src/evaluation/reading-support.ts");
  for(const question of ["Which fruit is NOT in the basket?", "What would be most likely?","Which fruit is best?"])
    expect(verifySelection({...packet,question},["A"]).status).toBe("unresolved");
  expect(verifySelection(packet,["A","B"]).status).toBe("contradicted");
});
test("independent adjudications bind to source, question, option and passage and cannot bury disagreement",async()=>{
  const {verifySelection}=await import("../../src/evaluation/reading-support.ts");
  const data={...packet,question:"Which fruit would be most likely?"};
  const vote={optionsHash:sha256Digest(JSON.stringify(data.options)),reportHash:sha256Digest(data.report),questionHash:sha256Digest(data.question),optionHash:sha256Digest(data.options[0]!),
    start:0,end:data.report.length,hash:sha256Digest(data.report),decision:"supports" as const};
  expect(verifySelection(data,["A"],[vote]).status).toBe("supported");
  for(const field of ["optionsHash","reportHash","questionHash","optionHash","start","end","hash","decision"])
    expect(()=>verifySelection(data,["A"],[{...vote,[field]:"changed"}])).toThrow();
  expect(verifySelection(data,["A"],[vote,{...vote,decision:"contradicts"}]).status).toBe("conflicting");
  expect(()=>verifySelection({...data,options:["A) Pear","B) Cherry"]},["A"],[vote])).toThrow();
  expect(verifySelection(data,["B"],[vote]).status).toBe("unresolved");
});
test("unknown scope, wrapped denial, and retractions cannot generate positive proof",async()=>{
  const {verifySelection}=await import("../../src/evaluation/reading-support.ts");
  for(const report of ["It is false that\nthe basket contains plums.","The basket contains plums. The basket contains no plums!",
     "The basket contains plums. The basket contains no  plums.","The basket contains plums. The basket does not contain any plums.",
     "The following description is false. The basket contains plums.","The basket contains plums. There are no plums in the basket."])
    expect(verifySelection({...packet,report},["B"]).status).not.toBe("supported");
});
test("reserve contrary evidence for each option before redundant positive mentions",async()=>{
  const {prepareEvidence}=await import("../../src/evaluation/reading-support.ts");
  const report="The basket contains no pears. The basket contains plums. "+
    ["red","yellow","blue","black","green","brown"].map(c=>"The basket has "+c+" plums. ").join("")+
    "The basket contains no plums. "+"Plums ".repeat(120)+".";
  const evidence=prepareEvidence({...packet,report});
  const excerpts=evidence.passages.map(p=>p.text);
  expect(excerpts).toContain("The basket contains no pears.");
  expect(excerpts).toContain("The basket contains plums.");
  expect(excerpts).toContain("The basket contains no plums.");
  expect(evidence.omitted).toBe(10-excerpts.length);
  expect(prepareEvidence({...packet,question:"Which listed fruit is heaviest?"}).mode).toBe("ranking");
});
test("irregular plurals are not evidence against the singular",async()=>{
  const {verifySelection}=await import("../../src/evaluation/reading-support.ts");
  const input={...packet,report:"The basket contains only cherries.",options:["A) Cherry","B) Plum"]};
  expect(verifySelection(input,["A"]).status).toBe("supported");
  expect(verifySelection({...input,options:["A) Food","B) Plum"]},["A"]).status).toBe("unresolved");
});
test("line wrapping cannot promote a denied fragment into a standalone hint",async()=>{
  const {prepareEvidence}=await import("../../src/evaluation/reading-support.ts");
  const report="It is false that\nthe basket contains plums.\nThe basket contains only pears.";
  const text=prepareEvidence({...packet,report}).passages.map(p=>p.text);
  expect(text).toContain("It is false that\nthe basket contains plums.");
  expect(text).not.toContain("the basket contains plums.");
});
test("an explicit contradiction stays visible even when the ordinary wording has no rule",async()=>{
  const {verifySelection}=await import("../../src/evaluation/reading-support.ts");
  const data={...packet,report:"The basket contains plums. The basket does not contain plums. The sky is blue."};
  expect(verifySelection(data,["B"]).status).toBe("conflicting");
});
test("candidate budget accounts for escapes and multibyte text on the wire",async()=>{
  const {prepareEvidence}=await import("../../src/evaluation/reading-support.ts");
  const report=Array.from({length:10},(_,i)=>"Plum "+i+" "+"🍐".repeat(155)+".").join(" ");
  const excerpts=prepareEvidence({...packet,report}).passages.map(p=>p.text);
  expect(excerpts.length).toBeGreaterThan(0);
  expect(new TextEncoder().encode(JSON.stringify(JSON.stringify(excerpts))).length).toBeLessThanOrEqual(1300);
});
test("out of vocabulary clauses make automatic support unsafe",async()=>{
  const {verifySelection}=await import("../../src/evaluation/reading-support.ts");
  for(const tail of ["The basket contains only grapes.","The basket contains no fruit."]){
    expect(verifySelection({...packet,report:"The basket contains plums. "+tail},["B"]).status).toBe("unresolved");
  }
});
