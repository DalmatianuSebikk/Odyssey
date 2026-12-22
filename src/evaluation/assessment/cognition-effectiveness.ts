import { hashCanonicalValue } from "../../contracts/canonical.ts";
import { controlCoverageOutcome, type OfflineControlOutcome } from "../../contracts/offline-control-evidence.ts";
import { OFFLINE_CONTROL_COGNITION_PROTOCOL_DIGEST, replayOfflineControlParticipant, type OfflineControlModelAttempt,
  type OfflineControlModelIdentity, type OfflineControlParticipantResult } from "../../harness/offline-control-cognition.ts";
import { controlledPlan, caseIds, repeatedIds } from "./control-plan.ts";

type Vote = OfflineControlOutcome | null;
type Choice = {vote:Vote; attempts:readonly OfflineControlModelAttempt[]};
type RecordRow = {id:string; trial:number; expected:OfflineControlOutcome; choices:Record<string,Choice>};
type Run = ReturnType<typeof controlledPlan>[number] & {participants:{role:string;receipt:OfflineControlParticipantResult}[]};
type Report = {root?:string;digest:string;cases:Run[];model:OfflineControlModelIdentity;schemaVersion:string;protocolDigest:string;
  classification:string;primaryCaseIds:string[];repeatedCaseIds:string[];inadmissibleZeroExpectedExperimentIncluded:boolean};

function score(rows:RecordRow[], key:string, reference:string) {
  let correct=0, abstained=0, helpful=0, harmful=0, changed=0, gaps=0, proposed=0, found=0;
  const calls:OfflineControlModelAttempt[]=[];
  for (const {expected,choices} of rows) {
    const {vote,attempts} = choices[key]!;
    const prior = choices[reference]!.vote;
    calls.push(...attempts);
    if (vote === expected) correct++;
    if (vote === null) abstained++;
    if (prior !== vote) {
      changed++;
      if (vote === expected) helpful++;
      if (prior === expected) harmful++;
    }
    if (expected === "gap") gaps++;
    if (vote === "gap") proposed++;
    if (vote === "gap" && expected === "gap") found++;
  }
  function sum(pick:(a:OfflineControlModelAttempt)=>number|null|undefined) {
    let n=0;
    for (const call of calls) {
      const value=pick(call);
      if (value == null) return null;
      n+=value;
    }
    return n;
  }
  const answered=rows.length-abstained;
  return {key, trials:rows.length,correct,abstained,incorrect:answered-correct,coverage:answered/rows.length,
    selectiveRisk:answered ? 1-correct/answered : null,gapRecall:gaps ? found/gaps : null,gapPrecision:proposed ? found/proposed : null,
    reference,changed,helpful,harmful,rejected: calls.filter(a=>a.status==="rejected").length,
    classificationMismatches:calls.filter(a=>a.issueCodes.includes("classification-mismatch")).length,
    requests:sum(a=>a.telemetry?.requestCount),latencyMs:sum(a=>a.telemetry?.latencyMs),
    input:sum(a=>a.providerUsage?.input),uncachedInput:sum(a=>a.providerUsage?.uncachedInput),cacheRead:sum(a=>a.providerUsage?.cacheRead),
    cacheWrite:sum(a=>a.providerUsage?.cacheWrite),output:sum(a=>a.providerUsage?.output),reasoning:sum(a=>a.providerUsage?.reasoning)};
}

/** Replay fixed synthetic observations only. Integrity checks do not authenticate the producer. */
export function cognitionEffectiveness(input:unknown) {
  const {root: _root,digest,...report} = input as Report;
  const same=(a:unknown,b:unknown)=>hashCanonicalValue(a)===hashCanonicalValue(b);
  const plan=controlledPlan().filter(p=>p.projection.expectedEventCount>0);
  if (digest !== hashCanonicalValue(report) || report.schemaVersion !== "offline-control-model-controlled-v1" ||
      report.protocolDigest !== OFFLINE_CONTROL_COGNITION_PROTOCOL_DIGEST || report.classification !== "controlled-synthetic-only" ||
      report.inadmissibleZeroExpectedExperimentIncluded !== false || !same(caseIds,report.primaryCaseIds) ||
      !same(repeatedIds,report.repeatedCaseIds) || report.cases.length !== plan.length) throw new Error("Controlled cohort or digest mismatch.");
  const contexts=new Set<string>();
  const rows:RecordRow[]=plan.map((item,i)=>{
    const {participants,...supplied}=report.cases[i]!;
    if (!same(item,supplied) || participants.length!==2) throw new Error("Controlled trial mismatch.");
    const {expectedEventCount,observedEventCount,matchedDetectionCount,missingArtifactCount}=item.projection;
    const deterministic=missingArtifactCount ? "inconclusive" : controlCoverageOutcome(expectedEventCount,observedEventCount,matchedDetectionCount);
    function participant(role:"hal"|"sal") {
      const p=participants.find(entry=>entry.role===role);
      if (!p) throw new Error("Missing role.");
      if (contexts.has(p.receipt.contextDigest)) throw new Error("Repeated participant context.");
      contexts.add(p.receipt.contextDigest);
      return replayOfflineControlParticipant(p.receipt,{role,projection:item.projection,sourceDigest:item.sourceDigest,
        model:report.model,contextDigest:p.receipt.contextDigest});
    }
    const hal=participant("hal"),sal=participant("sal");
    const a=hal.interpretation?.conclusion ?? null,b=sal.interpretation?.conclusion ?? null;
    return {id:item.caseId,trial:item.trial,expected:item.expected,choices:{
      deterministic:{vote:deterministic,attempts:[]},
      firstHal:{vote:hal.attempts[0]?.interpretation?.conclusion ?? null,attempts:hal.attempts.slice(0,1)},
      hal:{vote:a,attempts:hal.attempts},sal:{vote:b,attempts:sal.attempts},
      agreement:{vote:a===b ? a : null,attempts:[...hal.attempts,...sal.attempts]}}};
  });
  const primary=rows.filter(r=>r.trial===1 && caseIds.some(id=>id===r.id));
  const repeats=rows.filter(r=>r.trial===2);
  const modes=[["deterministic","deterministic"],["firstHal","deterministic"],["hal","firstHal"],["sal","hal"],["agreement","hal"]] as const;
  const summarize=(group:RecordRow[])=>modes.map(([key,reference])=>score(group,key,reference));
  return {schemaVersion:"control-effectiveness-v1",source:digest,voteBasis:"validated-only",model:report.model,primary:summarize(primary),all:summarize(rows),
    repeated:modes.map(([key])=>({key,trials:repeats.length,changed:repeats.filter(r=>
      primary.find(p=>p.id===r.id)!.choices[key]!.vote!==r.choices[key]!.vote).length})),
    decisions:rows.map(r=>({id:r.id,trial:r.trial,expected:r.expected,votes:Object.fromEntries(modes.map(([k])=>[k,r.choices[k]!.vote]))}))};
}
