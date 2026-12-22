import {expect, test} from "bun:test";
import {prepareMatchedReading} from "../../scripts/matched-reading.ts";

const fruit={id:"f",report:"Pears.",question:"Pick two.",options:["A) Pear","B) Plum","C) Apple"]};
const check=async(text:string,finish="stop",output:number|null=11)=>{
  const {inspectAnswer}=await import("../../src/evaluation/reading-answer.ts");
  return inspectAnswer(text,finish,{labels:["A","B","C"],requested:2},output,8192);
};

test("the strict contract names case, field and exact public count without an example answer",()=>{
  const text=prepareMatchedReading(fruit)[0]!.local.messages[0]!.content;
  for(const s of ['"correct_answers"',"uppercase","exactly 2","no other fields"]) expect(text).toContain(s);
});
test("ordinary phrases do not get interpreted as option formatting",()=>{
  expect(prepareMatchedReading({...fruit,question:"Look for a fruit."})).toHaveLength(6);
  expect(prepareMatchedReading({...fruit,question:"Which fruit has vitamin C and a sweet flavor?"})).toHaveLength(6);
  expect(()=>prepareMatchedReading({...fruit,question:"Select F or A"})).toThrow();
});
test("diagnostics are structural and never retain prose or unknown field names",async()=>{
  const answer=await check('{"correct_answers":["A","C"],"PRIVATE":"hidden: text"}');
  expect(answer.letters).toEqual([]);
  expect(answer.diagnostics).toMatchObject({reason:"extra-field",fields:2,submitted:2,expected:2});
  expect(JSON.stringify(answer)).not.toContain("PRIVATE");
  expect(JSON.stringify(answer)).not.toContain("hidden");
});
for(const [raw,reason] of [
  ['{','invalid-json'],['[]','not-object'],['{}','missing-field'],
  ['{"correct_answers":"A"}','not-array'],['{"correct_answers":[]}','empty'],
  ['{"correct_answers":["A","A"]}','duplicate-letter'],
  ['{"correct_answers":["a","B"]}','lowercase'],
  ['{"correct_answers":["B",2]}','not-letter'],
  ['{"correct_answers":["B","D"]}','unavailable-option'],
  ['{"correct_answers":["A"]}','count-mismatch'],
  ['{"correct_answers":["B"],"correct_\\u0061nswers":["B","C"]}','duplicate-field'],
  ['<json_object>{"correct_answers":["B","C"]}</json_object>','wrapper']
] as const) test("structural failure "+reason,async()=>{
  const r=await check(raw);
  expect(r.diagnostics.reason).toBe(reason);
  expect(r.letters).toEqual([]);
});
for(const [finish,tokens,cap,reason] of [
  ["length",8192,"reached","cutoff"],["length",1150,"below","cutoff"],["length",null,"unknown","cutoff"],
  ["stop",8192,"reached",null],["content_filter",8,"below","incomplete"],["other-private",42,"below","incomplete"],
] as const) test("termination and measured cap are separate "+finish+tokens,async()=>{
  const r=await check('{"correct_answers":["C","A"]}',finish,tokens);
  expect(r.diagnostics).toMatchObject({cap,reason});
  expect(JSON.stringify(r)).not.toContain("other-private");
  expect(r.letters.length).toBe(reason?0:2);
});
test("count parsing distinguishes units, alternatives and explicit answer counts",()=>{
  for(const question of ["Which one(s) of these?","Pick 2 at most.","Select from 1 to 3 fruits.","Select one, or two fruits.","Choose one fruit or two.","Choose one fruit or more."])
    expect(()=>prepareMatchedReading({...fruit,question})).toThrow(/count/);
  for(const question of ["Which 2 kg basket contains pears?","Which two-year fruit tree was sold?"])
    expect(prepareMatchedReading({...fruit,question})[0]!.local.messages[0]!.content).toContain("one or more");
  for(const question of ["Select all that apply (2 answers).","Select the correct two answers."])
    expect(prepareMatchedReading({...fruit,question})[0]!.local.messages[0]!.content).toContain("exactly 2");
});
test("singular suffix and parenthesized alternatives do not miscount",()=>{
  const question="Which fruit is sweet? (1 answer)";
  expect(prepareMatchedReading({...fruit,question})[0]!.local.messages[0]!.content).toContain("exactly 1 option.");
  for(const q of ["Select two (1 answer)","Select one (1) or two (2) fruits","Select one (2) fruits"])
    expect(()=>prepareMatchedReading({...fruit,question:q})).toThrow(/count/);
  for(const q of ["Which 2.5kg basket is heavy?","Which 2.5 kg basket is heavy?"])
    expect(prepareMatchedReading({...fruit,question:q})[0]!.local.messages[0]!.content).toContain("one or more");
});
