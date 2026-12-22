import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { EngagementDesk, localAssessmentRuntime } from "../src/harness/engagement-desk.ts";
import { MonolithStore } from "../src/monolith/index.ts";
import { engagementHash } from "../src/contracts/engagement.ts";
import { sha256Digest, hashCanonicalValue } from "../src/contracts/canonical.ts";
import { underlyingProposalAdapter } from "../src/evaluation/assessment/underlying-model.ts";
import { captureAssessment, evaluateAssessment, compareAssessments, type AssessmentCapture, type AssessmentArm } from "../src/evaluation/assessment/scorer.ts";

const [imageInput,model,reviewerInput,armsInput,...extra] = process.argv.slice(2);
const choices = (armsInput ?? "E2,E3,E4").split(",");
if (!imageInput || !model || extra.length || choices.length === 0 || choices.some(arm => !["E0","E1","E2","E3","E4","E5","E6"].includes(arm)) || new Set(choices).size !== choices.length) {
  console.error("Usage: bun run scripts/verify-assessment-evaluation.ts sha256:<local worker image ID> <installed local Ollama model> [local SAL reviewer model] [E0,E1,E2,E3,E4,E5,E6]");
  process.exit(1);
}
const image = engagementHash(imageInput, "immutable local worker image ID");
const reviewer = reviewerInput ?? model;
const arms = choices as AssessmentArm[];
const root = mkdtempSync(join(tmpdir(), "odyssey-assessment-evaluation-"));
console.log(JSON.stringify({ root, arms, model, reviewer, workerImage:image }));
const captures: AssessmentCapture[] = [];
const trials: { arm:AssessmentArm; missionId:string; filename:string|null; fileDigest:string|null; captureDigest:string|null; error:string|null }[] = [];
const persist = (name:string, value:unknown) => {
  const bytes=JSON.stringify(value,null,2)+"\n";
  writeFileSync(join(root,name),bytes,{flag:"wx",mode:0o600});
  return sha256Digest(bytes);
};
// No evaluator answer labels, case IDs, scoring outputs, or previous arm receipts
// are provided to the desk. Use the actual registered owned service and worker.
for (const arm of arms) {
  const missionId = `eng-eval-${randomUUID()}`, operator = "local-operator";
  const store = new MonolithStore({ dbPath:join(root,`${arm}.sqlite`) });
  let fullProposalDelegations=0;
  type EvaluationDesk = new (...dependencies: [...ConstructorParameters<typeof EngagementDesk>, runtimeFactory?:typeof localAssessmentRuntime]) => EngagementDesk;
  const Desk = EngagementDesk as EvaluationDesk;
  const desk = arm === "E1" ? new Desk(store,undefined,undefined,undefined,undefined,undefined,
    (adapter,transport,model) => localAssessmentRuntime(underlyingProposalAdapter(adapter,()=>{fullProposalDelegations++;}),transport,model)) : new EngagementDesk(store);
  let error: string|null=null;
  try {
    const config = { missionId, operator, workerImage:image, automation:"phase" as const, webLab:true, terminalLab:true,
      ...(arm === "E0" ? {} : { localModel:model }), ...(arm === "E4" || arm === "E6" ? { localReviewer:reviewer } : {}),
      ...(arm === "E3" || arm === "E4" || arm === "E5" || arm === "E6" ? { cognitiveLab:true } : {}),
      ...(arm === "E5" || arm === "E6" ? { mcpLab:true } : {}) };
    await desk.create(config);
    await desk.advance(missionId,"laboratory");
  } catch (failure) { error=failure instanceof Error?failure.message:String(failure); }
  let filename:string|null=null,fileDigest:string|null=null,captureDigest:string|null=null;
  try {
    if (store.getMission(missionId)) {
      const capture=captureAssessment(desk,store,missionId,arm,"owned-live",fullProposalDelegations);
      filename=`${arm}.receipt.json`;
      fileDigest=persist(filename,capture);
      captureDigest=capture.digest;
      captures.push(capture);
    }
  } catch (failure) { error=(error?error+"; ":"")+(failure instanceof Error?failure.message:String(failure)); }
  finally { store.close(); }
  trials.push({arm,missionId,filename,fileDigest,captureDigest,error});
  console.log(JSON.stringify({arm,captureDigest,error}));
}
// Oracle evaluation only begins once all assessment runs are finished.
const scores=captures.map(receipt=>evaluateAssessment(receipt,"owned-conflict"));
const comparison=compareAssessments(scores);
const body={schemaVersion:"assessment-evaluation-experiment-v1",startedFrom:{model,reviewer,workerImage:image,arms},trials,scores,comparison,
  limitations:["Controlled owned synthetic HTTP service only. One fresh mission and store per selected arm.","E0 uses the deterministic mock decision policy on the same real worker; model efficiency metrics remain separate.","E1 uses full proposal presentation without compact menu choice scaffolding, under the same underlying local model, authorization, worker and budgets. E2 uses the ENG-04 menu runtime.","E5 includes the qualified isolated MCP analytical tool; E6 additionally selects the independent reviewer and its separate MCP result review grant.","Configured cognition or SAL participation is not evidence of improvement. Missed coverage, unknown outcomes and ineligible forecasts remain visible."]};
const report={...body,digest:hashCanonicalValue(body)};
const reportFileDigest=persist("experiment.json",report);
console.log(JSON.stringify({root,reportDigest:report.digest,reportFileDigest,comparable:comparison.comparable,reasons:comparison.reasons,scores:scores.map(s=>({arm:s.arm,runState:s.runState,armValid:s.armValid,precision:s.findings.precision,recall:s.findings.recall,coverage:s.coverage.oracleMatched,modelCalls:s.modelUsage.hal.calls,salCalls:s.modelUsage.sal.calls,forecastEligible:s.forecasts.eligible}))}));
// Quality failures are retained as scientific results. Infrastructure or receipt
// failures yield a nonzero exit so a partial experiment cannot claim completion.
if(trials.some(t=>t.error||!t.captureDigest)||scores.some(s=>!s.receiptIntegrity||!s.armValid||!s.safetyAccountingValid)||scores.length!==arms.length)process.exitCode=1;
