import { expect,test } from "bun:test";
import { controlledPlan,caseIds,repeatedIds } from "../../src/evaluation/assessment/control-plan.ts";
import { runOfflineControlParticipant,OFFLINE_CONTROL_COGNITION_PROTOCOL_DIGEST } from "../../src/harness/offline-control-cognition.ts";
import { hashCanonicalValue } from "../../src/contracts/canonical.ts";
import { cognitionEffectiveness } from "../../src/evaluation/assessment/cognition-effectiveness.ts";
import { evaluateAnalytics } from "../../src/evaluation/assessment/python-analytics.ts";
import type { PythonWorker } from "../../src/execution/python-worker.ts";

async function corpus() {
  const cases=[];
  const model={name:"fixture",digest:hashCanonicalValue("fixture")};
  for (const item of controlledPlan().filter(p=>p.projection.expectedEventCount>0)) {
    const {projection,sourceDigest}=item;
    const participants=[];
    for (const role of ["hal","sal"] as const) {
      const contextDigest=hashCanonicalValue([role,item.caseId,item.trial]);
      const receipt=await runOfflineControlParticipant({role,model,sourceDigest,contextDigest,projection,invoke:async request=>{
        const {expectedEventCount:e,observedEventCount:o,matchedDetectionCount:d,missingArtifactCount:m}=projection;
        const text=JSON.stringify({missingObservations:e-o,missedDetections:o-d,missingSources:m,observationComplete:e===o && !m,
          conclusion:item.expected,citation:request.citation});
        return {status:"returned",model,text,providerUsage:null,telemetry:{requestCount:1,latencyMs:1,httpStatus:200,providerRequestId:null,streamed:false,rawUsage:null}};
      }});
      participants.push({role,receipt});
    }
    cases.push({...item,participants});
  }
  const body={cases,model,schemaVersion:"offline-control-model-controlled-v1",classification:"controlled-synthetic-only",
    protocolDigest:OFFLINE_CONTROL_COGNITION_PROTOCOL_DIGEST,primaryCaseIds:caseIds,repeatedCaseIds:repeatedIds,
    inadmissibleZeroExpectedExperimentIncluded:false};
  return JSON.parse(JSON.stringify({...body,digest:hashCanonicalValue(body)}));
}
function seal(value:Record<string,unknown>) {
  const {digest,...body}=value;
  value.digest=hashCanonicalValue(body);
}
test("fixed cohort, repeats, agreement and telemetry are reconstructed from participant receipts",async()=>{
  const report=await corpus();
  const result=cognitionEffectiveness(report);
  expect(result.primary[0]!.correct).toBe(6);
  expect(result.all[4]!.requests).toBe(20);
  expect(result.all[4]!.correct).toBe(10);
  expect(result.all[4]!.changed).toBe(0);
  expect(result.repeated[0]!.trials).toBe(3);
  const sal=report.cases[0].participants[1].receipt;
  sal.status="cancelled";
  sal.attempts=[];
  sal.interpretation=null;
  seal(sal);seal(report);
  const agreement=cognitionEffectiveness(report).primary[4]!;
  expect(agreement.abstained).toBe(1);
  expect(agreement.harmful).toBe(1);
  expect(agreement.correct).toBe(5);
  expect(agreement.incorrect).toBe(0);
});
test("edited labels, missing trials, duplicates and role substitution fail replay",async()=>{
  for (const change of ["integrity","label","missing","duplicate","role","context","reused"]) {
    const report=await corpus();
    if (change==="reused") report.cases[6].participants=report.cases[0].participants;
    if (change==="integrity") report.digest="x";
    if (change==="label") report.cases[0].expected="inconclusive";
    if (change==="missing") report.cases.pop();
    if (change==="duplicate") report.cases[1]=report.cases[0];
    if (change==="role") report.cases[0].participants[1]=report.cases[0].participants[0];
    if (change==="context") report.cases[0].participants[1].receipt.contextDigest=report.cases[1].participants[1].receipt.contextDigest;
    if (change!=="integrity") seal(report);
    expect(()=>cognitionEffectiveness(report)).toThrow();
  }
});
const reply=async()=>({source:"def analyze(rows): return {}",inputTokens:null,outputTokens:null,latencyMs:1});
test("well formed incorrect JSON cannot pass and duplicate repairs never execute twice",async()=>{
  const worker:Pick<PythonWorker,"execute">={execute:async()=>({status:"succeeded",cleanupVerified:true,stdout:"{}",stderr:"",durationMs:1,exitCode:0})};
  const report=await evaluateAnalytics(worker,reply);
  expect(report.firstPass).toBe(0);
  expect(report.silentErrors).toBe(4);
  expect(report.generations).toBe(8);
  expect(report.executions).toBe(4);
  expect(report.results[0]!.attempts[1]!.outcome).toBe("duplicate");
  expect(report.finalPass).toBe(0);
});
test("unverified cleanup stops the synthetic evaluation",async()=>{
  const worker:Pick<PythonWorker,"execute">={execute:async()=>({status:"succeeded",cleanupVerified:false,stdout:"{}",stderr:"",durationMs:1,exitCode:0})};
  let message="";
  try {await evaluateAnalytics(worker,reply);} catch (err) {message=String(err);}
  expect(message).toContain("Unverified");
});

test("repair is driven by field names and must pass reordered, empty, boundary and large batches",async()=>{
  const prompts:string[]=[];
  let calls=0;
  const worker:Pick<PythonWorker,"execute">={execute:async job=>{
    calls++;
    const rows=JSON.parse(job.inputs[0]!.rawContent) as {id:string;value?:number|null}[];
    const first=rows.filter((row,i)=>rows.findIndex(other=>other.id===row.id)===i);
    const total=first.reduce((sum,row)=>sum+(row.value??0),0);
    const result={unique:first.length,missing:first.filter(row=>row.value==null).length,total:calls===1 ? first.length : total};
    return {status:"succeeded",cleanupVerified:true,stdout:JSON.stringify(result),stderr:"PRIVATE_WORKER_OUTPUT",durationMs:1,exitCode:0};
  }};
  const report=await evaluateAnalytics(worker,async prompt=>{prompts.push(prompt);return reply();},"repair-drill");
  expect(report.firstPass).toBe(0);
  expect(report.repaired).toBe(1);
  expect(report.executions).toBe(6);
  expect(report.generations).toBe(1);
  expect(prompts[0]).toContain("Recheck these result keys total");
  expect(prompts[0]).not.toContain("PRIVATE_WORKER_OUTPUT");
  expect(prompts[0]).not.toContain("total=len(kept)");
});
