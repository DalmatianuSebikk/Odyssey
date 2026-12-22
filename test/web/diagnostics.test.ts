import {test,expect} from "bun:test";
import {diagnosticHint,suggestion,validPreferences,defaults} from "../../src/contracts/diagnostics.ts";
import {reconcileUsage,selfTestReport} from "../../src/views/diagnostics.ts";
import {createUsageRecord,OPENAI_OVERLAP_SEMANTICS} from "../../src/ae35/usage.ts";
import {reviewOutput} from "../../src/mcp/caveman.ts";

test("HAL diagnostic framing is selective and proposals never include maintenance",()=>{
  expect(diagnosticHint("Why is Odyssey consuming so much context?")).toContain("[inspect:ID]");
  expect(diagnosticHint("Can you check my Odyssey configuration?")).toContain("providers");
  expect(diagnosticHint("Please summarize these notes")).toBe("");
  expect(diagnosticHint("How many tokens are in a sentence?")).toBe("");
  expect(suggestion("Review these figures. [inspect:usage]")).toBe("usage");
  for(const key of ["refresh","forget","cleanup","constructor","usage arg","unknown"])
    expect(suggestion("[inspect:"+key+"]")).toBeNull();
  expect(validPreferences({...defaults,days:-1})).toBe(false);
  expect(validPreferences({...defaults,extra:true})).toBe(false);
});

test("reconciliation separates partial observations, duplicate IDs and invalid overlaps",()=>{
  const sample=createUsageRecord({missionId:"a",runId:null,adapterId:"example",modelIdentity:null,
    operation:"hal.conversation",rawSource:"fixture",syntheticMock:false,recordedAt:"2026-01-01T00:00:00.000Z",
    estimatedInputUnits:99,estimatedOutputUnits:20,providerUsage:{input:120,cacheRead:30,uncachedInput:90,output:25,
    reasoning:15,overlapSemantics:OPENAI_OVERLAP_SEMANTICS}});
  const report=reconcileUsage([sample,sample]);
  expect(report).toMatchObject({input:120,output:25,reasoning:15,cacheRead:30,duplicates:1,difference:21,inconsistent:0});
  expect(reconcileUsage([{...sample,providerTokens:{...sample.providerTokens,output:null,cacheRead:140}}]))
    .toMatchObject({output:null,partial:1,inconsistent:1});
  expect(reconcileUsage([{...sample,providerTokens:{...sample.providerTokens,reasoning:26}}]).inconsistent).toBe(1);
  expect(reconcileUsage([]).input).toBeNull();
});

test("self-test retains original unknown lines and informative failures",()=>{
  const raw=selfTestReport(),review=reviewOutput(raw,null,raw,"fixture");
  expect(review.after).toBeLessThan(review.before);
  for(const word of ["Ω","example.ts:4","Expected 3","WARN","unknown row"])expect(review.text).toContain(word);
});
