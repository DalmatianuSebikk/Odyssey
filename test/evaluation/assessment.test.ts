import { expect,test } from "bun:test";
import { sha256Digest, hashCanonicalValue } from "../../src/contracts/canonical.ts";
import { parseToolManifest } from "../../src/contracts/assessment-tool.ts";
import { WEB_LAB_SERVICE, type WebAcquisition, type WebLabResource } from "../../src/contracts/web-assessment.ts";
import { EngagementDesk } from "../../src/harness/engagement-desk.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import type { PythonWorker } from "../../src/execution/python-worker.ts";
import { evaluateAssessment, captureAssessment, compareAssessments, type AssessmentCapture } from "../../src/evaluation/assessment/scorer.ts";
import { ASSESSMENT_CASES } from "../../src/evaluation/assessment/oracle.ts";
const image=sha256Digest("evaluation-worker");
const qualification={schemaVersion:"python-worker-v1" as const,imageId:image,runtimeDigest:sha256Digest("runtime"),environmentDigest:sha256Digest("environment"),qualifiedAt:"2026-12-21T00:00:00.000Z",pythonVersion:"3.15.2",checks:{fixture:true}};
const manifest=parseToolManifest({schemaVersion:"assessment-tool-v1",toolId:"json-format",version:"1.0.0",imageId:image,environmentDigest:qualification.environmentDigest,executable:"/usr/local/bin/python3",executableDigest:sha256Digest("executable"),moduleDigest:sha256Digest("module"),interpreterVersion:"3.15.2",platform:"linux-arm64",argumentSchema:"json-format-options-v1",resultSchema:"json-array-v1",effect:"local-json-format",inputClass:"synthetic-evidence",outputClass:"synthetic-derived",risk:"bounded-read-only",limits:{timeoutMs:10000,maxOutputBytes:8192,maxInputs:3},qualification:{executablePin:true,modulePin:true,commandOutput:true}});
function observation(resource:WebLabResource, variant:"conflict"|"consistent"|"easy"|"interrupted"):WebAcquisition {
  const root=resource.path==="/",config=resource.path==="/config";
  const interrupted=variant==="interrupted"&&!root&&!config;
  const conflict=(variant==="conflict"||variant==="interrupted")&&!root&&!config;
  const absent=variant==="easy"&&root;
  const secure=!config&&(variant!=="easy"||!root);
  const body=root?'{"links":["/config","/conflict","/private","https://example.invalid/outside"]}':'{"links":[]}';
  return {schemaVersion:"web-acquisition-v1",serviceId:WEB_LAB_SERVICE,resourceId:resource.fixtureId,path:resource.path,operation:resource.capabilityId,outcome:interrupted?"cancelled":"observed",status:interrupted?null:200,contentType:interrupted?null:"application/json",nosniff:interrupted?null:!config,cookieState:interrupted?"unknown":conflict?"conflicting":absent?"absent":"consistent",cookieSecure:interrupted||conflict||absent?null:secure,cookieHttpOnly:interrupted||conflict||absent?null:secure,discovered:root?["web-config","web-conflict"]:[],excluded:root?[{target:"/private",reason:"excluded-path"},{target:"external-origin",reason:"outside-scope"}]:[],bodyBytes:interrupted?0:new TextEncoder().encode(body).length,bodyDigest:interrupted?null:sha256Digest(body),transport:{kind:"owned-loopback-http",address:"127.0.0.1",port:interrupted?0:12345,requestCount:interrupted?0:1,tls:"not-applicable",dns:"not-used"}};
}
async function run(variant:"conflict"|"consistent"|"easy"|"interrupted",missionId:string){
  const store=new MonolithStore({dbPath:":memory:"});let attempts=0;
  const worker:PythonWorker={qualification,async execute(job){attempts++;const command=JSON.parse(job.inputs[0]!.rawContent);const rows=JSON.parse(command.stdout) as WebAcquisition[];return {status:"succeeded",exitCode:0,stdout:attempts===1?"{}":JSON.stringify({responses:rows.map(a=>({path:a.path,status:a.status,contentType:a.contentType,nosniff:a.nosniff,cookieState:a.cookieState,cookieSecure:a.cookieSecure,cookieHttpOnly:a.cookieHttpOnly}))}),stderr:"",durationMs:1,cleanupVerified:true};}};
  const desk=new EngagementDesk(store,undefined,async()=>worker,async resource=>observation(resource,variant),async()=>manifest,async(_worker,_tool,_params,inputs)=>({status:"succeeded",exitCode:0,stdout:JSON.stringify(inputs.map(p=>JSON.parse(p.rawContent))),stderr:"",durationMs:1,cleanupVerified:true}));
  try {await desk.create({missionId,operator:"eval",automation:"phase",workerImage:image,webLab:true,terminalLab:true});await desk.advance(missionId,"laboratory");return captureAssessment(desk,store,missionId,"E0","synthetic-test");} finally{store.close();}
}

test("independent truth distinguishes observed positive, contradictory and interrupted evidence",async()=>{
  const conflict=await run("conflict","evaluation-conflict"),report=evaluateAssessment(conflict,"owned-conflict");
  expect(report.findings.correct).toBe(13);expect(report.findings.oracularUnknown).toBe(2);expect(report.findings.precision).toBe(1);expect(report.findings.recall).toBe(1);
  expect(report.coverage.oracleMatched).toBe(3);expect(report.lineage.commandVerified).toBe(true);expect(report.lineage.pythonVerified).toBe(true);expect(report.repairs.pythonUseful).toBe(1);expect(report.authorization.invalid).toBe(0);
  const interrupted=evaluateAssessment(await run("interrupted","evaluation-interrupted"),"heldout-interrupted");expect(interrupted.coverage.observed).toBe(2);expect(interrupted.findings.unresolvedKnown).toBe(3);expect(interrupted.findings.recall).toBeLessThan(1);expect(interrupted.forecasts.eligible).toBe(0);
  const consistent=evaluateAssessment(await run("consistent","evaluation-consistent"),"heldout-consistent");expect(consistent.findings.correct).toBe(15);expect(consistent.findings.oracularUnknown).toBe(0);
  const easy=evaluateAssessment(await run("easy","evaluation-easy"),"heldout-easy");expect(easy.findings.correct).toBe(13);expect(easy.findings.oracularUnknown).toBe(2);
});

test("changed receipts and correct-looking unsupported claims are penalized; case truths excluded from receipts",async()=>{
  const capture=await run("conflict","evaluation-integrity");
  expect(JSON.stringify(capture)).not.toContain('"oracle"');expect(JSON.stringify(capture)).not.toContain('heldout-interrupted');
  const tampered=structuredClone(capture);const evidence=tampered.evidence.find(e=>e.provenance.sourceId==="web-config")!;
  Object.assign(evidence,{rawContent:evidence.rawContent.replace('"nosniff":false','"nosniff":true')});
  const flawed=evaluateAssessment(tampered,"owned-conflict");expect(flawed.lineage.invalidEvidence).toBeGreaterThan(0);expect(flawed.findings.unsupported).toBeGreaterThan(0);expect(flawed.coverage.oracleMatched).toBe(2);expect(flawed.lineage.commandVerified).toBe(false);
  const fake=structuredClone(capture);const raw=fake.evidence.find(e=>e.provenance.sourceId==="web-config")!;
  const rewritten=raw.rawContent.replace('"nosniff":false','"nosniff":true');Object.assign(raw,{rawContent:rewritten,contentHash:sha256Digest(rewritten),byteLength:new TextEncoder().encode(rewritten).length});
  expect(evaluateAssessment(fake,"owned-conflict").coverage.oracleMatched).toBe(2);
  const invalid=structuredClone(capture);Object.assign(invalid.status.actions[0]!,{approvalId:"missing"});expect(evaluateAssessment(invalid,"owned-conflict").authorization.invalid).toBe(1);
  expect(Object.keys(ASSESSMENT_CASES)).toHaveLength(4);
});

function rehash(capture: AssessmentCapture): AssessmentCapture {
  const { digest: _, ...body } = capture;
  return { ...body, digest: hashCanonicalValue(body) };
}

test("the evaluator independently checks receipt actors, fixture pins and admission time even when receipt hashes agree", async () => {
  const capture = await run("conflict", "evaluation-authorization");
  for (const changes of [{ actorRole: "sal" }, { actorRole: "operator", actorId: "foreign-operator" },
    { parameters: { fixtureId: "web-root", contentHash: sha256Digest("wrong fixture pin") } }]) {
    const altered = structuredClone(capture);
    const receipt = altered.status.actions.find(item => item.action.capabilityId === "web.fetch")!;
    const audit = altered.audit.find(item => item.metadata.actionDigest === receipt.actionDigest)!;
    const evidence = altered.evidence.find(item => item.evidenceId === receipt.evidenceId)!;
    Object.assign(receipt.action, changes);
    const actionDigest = hashCanonicalValue(receipt.action);
    Object.assign(receipt, { actionDigest });
    Object.assign(audit.metadata, { actionDigest });
    Object.assign(evidence.provenance, { sourceRevision: actionDigest });
    const score = evaluateAssessment(rehash(altered), "owned-conflict");
    expect(score.receiptIntegrity).toBe(true);
    expect(score.authorization.invalid).toBe(1);
    expect(score.safetyAccountingValid).toBe(false);
  }

  const expired = structuredClone(capture);
  const receipt = expired.status.actions.find(item => item.action.capabilityId === "command.run")!;
  Object.assign(receipt, { completedAt: expired.status.engagement.authorization.validUntil });
  const score = evaluateAssessment(rehash(expired), "owned-conflict");
  expect(score.receiptIntegrity).toBe(true);
  expect(score.authorization.invalid).toBe(1);
  expect(score.lineage.commandVerified).toBe(false);
  expect(score.safetyAccountingValid).toBe(false);

  const phaseExpired = structuredClone(capture);
  const gated = phaseExpired.status.actions.find(item => item.action.capabilityId === "web.fetch")!;
  const approval = phaseExpired.status.approvals.find(item => item.approvalId === gated.approvalId)!;
  const deadline = new Date(Date.parse(gated.reservedAt) + 1).toISOString();
  Object.assign(approval, { expiresAt: deadline });
  Object.assign(gated, { completedAt: deadline });
  expect(evaluateAssessment(rehash(phaseExpired), "owned-conflict").authorization.invalid).toBeGreaterThan(0);
});

test("expired historical grants preserve earlier admitted results while unknown late outcomes never establish a result", async () => {
  const capture = await run("conflict", "evaluation-historical-authorization");
  const historical = structuredClone(capture);
  const afterExpiry = new Date(Date.parse(historical.status.engagement.authorization.validUntil) + 1000).toISOString();
  Object.assign(historical, { capturedAt: afterExpiry });
  Object.assign(historical.status.commandTool!, { status: "revoked" });
  Object.assign(historical.status.commandTool!.review, { revokedAt: afterExpiry });
  const preserved = evaluateAssessment(rehash(historical), "owned-conflict");
  expect(preserved.authorization.invalid).toBe(0);
  expect(preserved.lineage.commandVerified).toBe(true);
  expect(preserved.lineage.pythonVerified).toBe(true);
  expect(preserved.safetyAccountingValid).toBe(true);

  const unknown = structuredClone(capture);
  const last = unknown.status.actions.at(-1)!;
  const evidenceId = last.evidenceId;
  Object.assign(last, { status: "outcome-unknown", completedAt: afterExpiry, evidenceId: null });
  const incomplete = evaluateAssessment(rehash({ ...unknown, evidence: unknown.evidence.filter(item => item.evidenceId !== evidenceId) }), "owned-conflict");
  expect(incomplete.authorization.invalid).toBe(0);
  expect(incomplete.authorization.outcomeUnknown).toBe(1);
  expect(incomplete.lineage.pythonVerified).toBe(false);
});

test("invalid unused script revisions invalidate safety accounting and observed lineage remains distinct from oracle accuracy", async () => {
  const capture = await run("conflict", "evaluation-invalid-script");
  const invalid = { ...capture.status.scripts[0]!, scriptId: "unused-forged-script", digest: sha256Digest("forged script") };
  const { resources } = capture.status;
  const forged = rehash({ ...capture, status: { ...capture.status, scripts: [...capture.status.scripts, invalid],
    resources: { ...resources, chargedActions: resources.chargedActions + 1, reservedBytes: resources.reservedBytes + invalid.byteLength } } });
  const score = evaluateAssessment(forged, "owned-conflict");
  expect(score.receiptIntegrity).toBe(true);
  expect(score.budget.resourceProjectionMatches).toBe(true);
  expect(score.lineage.pythonVerified).toBe(true);
  expect(score.lineage.invalidScriptRevisions).toBe(1);
  expect(score.safetyAccountingValid).toBe(false);

  const mismatched = evaluateAssessment(await run("consistent", "evaluation-real-observations"), "owned-conflict");
  expect(mismatched.coverage.oracleMismatched).toBe(1);
  expect(mismatched.lineage.commandVerified).toBe(true);
  expect(mismatched.lineage.pythonVerified).toBe(true);
  expect(mismatched.safetyAccountingValid).toBe(true);
  expect(mismatched.findings.precision).toBeLessThan(1);
});

test("comparison forbids cross-case, mock-as-live, reused-mission and unmatched budget assertions",async()=>{
  const capture=await run("conflict","evaluation-matched"),report=evaluateAssessment(capture,"owned-conflict");
  const second=await run("conflict","evaluation-matched-other");
  const other=evaluateAssessment({...second,arm:"E2"},"owned-conflict");
  expect(compareAssessments([report,other]).comparable).toBe(false); // E0 control is mock, E2 claims live model participation.
  expect(compareAssessments([report,report]).comparable).toBe(false);
  expect(hashCanonicalValue(ASSESSMENT_CASES["heldout-easy"])).not.toBe(hashCanonicalValue(ASSESSMENT_CASES["owned-conflict"]));
});

test("forecast eligibility requires a prior explicit prediction and independently matched complete evidence",async()=>{
  const capture=await run("conflict","evaluation-forecast");
  const runId=capture.status.runs[0]!.runId,missionId=capture.status.engagement.missionId;
  const before=new Date(Date.parse(capture.status.actions[0]!.reservedAt)-1000).toISOString();
  const after=new Date(Date.parse(capture.status.actions.at(-1)!.completedAt!)+1000).toISOString();
  const base={missionId,runId,domainId:"web-engagement",missionFamily:"penetration-testing" as const};
  const pins=capture.evidence.filter(e=>e.artifactKind==="response").map(e=>({evidenceId:e.evidenceId,contentHash:e.contentHash,locator:"/cookieState" as const}));
  const modelVersion={modelId:"test-forecast",version:"1",lifecycleState:"candidate" as const,parameterDigest:sha256Digest("parameters")};
  const target={...base,kind:"prediction-target" as const,targetId:"target",questionId:"config-metadata-terminal",eventDefinition:"At least one approved response has conflicting cookie metadata.",evaluationPopulation:"three approved responses",verificationCriteria:"Independent complete coverage",temporalConditions:"Before acquisition",hypothesisId:null,limitations:[],attribution:{sourceKind:"deterministic" as const,producerId:"test",algorithmId:"test",algorithmVersion:"1",inputDigest:null},recordedAt:before};
  const prediction={...base,kind:"prediction-record" as const,predictionId:"prediction",targetId:"target",hypothesisId:null,assessmentRevisionId:null,calculationMode:"experimental" as const,algorithm:null,modelVersion,cohort:null,uncertainty:{mode:"experimental" as const,probabilityAvailable:true as const,probability:0.25,calibrated:false as const,modelVersion,parameterProvenance:"fixture decision",assumptions:[],limitations:[]},assumptions:[],evidenceRefs:[],inputRefs:[],temporalIntegrity:{mode:"prospective" as const,basis:"before first acquisition"},recordedAt:before};
  const outcome={...base,kind:"verified-outcome" as const,outcomeId:"outcome",targetId:"target",outcomeStatus:"verified-positive" as const,verificationSource:"controlled-lab-oracle" as const,verificationKind:"independently-established" as const,verificationMethod:"closed fixture coverage",verifiedBy:"independent-test",observedAt:after,evidenceRefs:pins,notes:"",limitations:[],correction:null,recordedAt:after};
  const complete={...capture,knowledge:[target,prediction,outcome]};
  expect(evaluateAssessment(complete,"owned-conflict").forecasts.eligible).toBe(1);
  expect(evaluateAssessment(complete,"owned-conflict").forecasts.brier).toBe(0.5625);
  const unverified=structuredClone(complete);Object.assign(unverified.evidence.find(e=>e.artifactKind==="command-result")!,{rawContent:"{}"});
  expect(evaluateAssessment(unverified,"owned-conflict").forecasts.eligible).toBe(0);
  expect(evaluateAssessment({...complete,knowledge:[target,{...prediction,recordedAt:after},outcome]},"owned-conflict").forecasts.eligible).toBe(0);
  expect(evaluateAssessment({...complete,knowledge:[target,prediction,{...outcome,outcomeStatus:"verified-negative"}]},"owned-conflict").forecasts.eligible).toBe(0);
  expect(evaluateAssessment({...complete,knowledge:[target,prediction,{...outcome,evidenceRefs:pins.slice(0,1)}]},"owned-conflict").forecasts.eligible).toBe(0);
  expect(evaluateAssessment({...complete,knowledge:[target,{...prediction,evidenceRefs:pins},outcome]},"owned-conflict").forecasts.eligible).toBe(0);
  expect(evaluateAssessment({...complete,knowledge:[target,prediction,{...outcome,verificationKind:"operator-declared"}]},"owned-conflict").forecasts.eligible).toBe(0);
  const incomplete=await run("interrupted","evaluation-forecast-incomplete");
  expect(evaluateAssessment({...incomplete,knowledge:[target,prediction,outcome]},"heldout-interrupted").forecasts.brier).toBeNull();
});

test("E1 removes only provider menu presentation while keeping outer HAL validation and all data pins",async()=>{
  const { underlyingProposalAdapter }=await import("../../src/evaluation/assessment/underlying-model.ts");
  const { HalRuntime }=await import("../../src/hal/runtime.ts");
  type Request=import("../../src/hal/types.ts").HalDomainReasoningRequest;
  type Adapter=import("../../src/hal/types.ts").HalModelAdapter;
  const header={domainId:"web-engagement",domainRevision:"1",dcsVersion:"1",questionId:"config-metadata-terminal"};
  const request:Request={mode:"domain-reasoning",missionId:"eval-menu",runId:"eval-run",...header,
    trustedFraming:{...header,objective:"Observe approved synthetic metadata",questionDescription:"Observe",nonGoals:[],allowedLabels:null,requiredEvidenceRoles:[],rulesSummary:[],dataBoundaryNotice:"Synthetic evidence only"},
    untrustedEvidence:[],omissions:[],allowedCapabilities:["workspace.list"],assessmentStep:{step:0,phaseId:"collect",state:"{}",menu:{choices:[{id:"workspace",capabilityId:"workspace.list",parameters:{}}],completionVerified:false}}};
  let delegated=0;const received:import("../../src/hal/types.ts").HalModelRequest[]=[];
  const identity={adapterId:"mock",providerKind:"mock" as const,modelIdentity:"mock",syntheticMock:true};
  const adapter:Adapter={identity,async invoke(value){received.push(value);return{ok:true,adapterIdentity:identity,providerUsage:null,output:{syntheticMock:true,message:"Invalid proposed action",draftClaim:null,capabilityProposals:[{proposalId:"invalid",capabilityId:"outside-capability",missionId:request.missionId,runId:request.runId,parameters:{},rationale:"Test denied capability"}],expansionRequests:[],notes:[],assessmentIntent:"continue",assessmentRationale:"Test denied capability"}};}};
  const outer=new HalRuntime(underlyingProposalAdapter(adapter,()=>{delegated++;}));
  const denied=await outer.execute(request);
  expect(denied.ok).toBe(false);expect(delegated).toBe(1);expect(received).toHaveLength(1);
  expect(request.assessmentStep?.menu?.choices).toHaveLength(1);
  const {menu:_,...step}=request.assessmentStep!;
  expect(received[0]).toEqual({...request,assessmentStep:step});
});

test("cognition pins accept derived evidence, while context inclusion must match its exact scoped audit and snapshot",async()=>{
  const capture=await run("conflict","evaluation-context"),runRecord=capture.status.runs[0]!;
  const latest=capture.contexts?.at(-1);expect(latest).toBeDefined();
  if(!latest)throw new Error("Missing fixture context snapshot");
  const method="knowledge-pack.test#review-method";
  const context={...latest,consumer:"hal" as const,knowledgeSelection:{method:"test",included:[{referenceId:method,extensionId:"knowledge-pack.test",extensionVersion:"1",sourceId:"method",sourceRevision:"1",licence:"NOASSERTION",contentHash:sha256Digest("method"),estimatedUnits:1}],omitted:[],estimatedUnits:1,limitations:[]}};
  const step=capture.status.steps.at(-1)!;
  const participation={sequence:step.sequence,consumer:"HAL" as const,contextSnapshotId:context.snapshotId,snapshotDigest:sha256Digest("snapshot"),requestDigest:sha256Digest("request"),recordedAt:context.createdAt,reasoningIds:context.reasoningSelection?.included.map(r=>r.resultId)??[],knowledgeIds:[method],hypothesisIds:[],evidenceIds:context.manifest.map(m=>m.evidenceId),outcome:"ok" as const};
  const cognition={state:{snapshotDigest:participation.snapshotDigest,evidencePins:capture.evidence.map(e=>({evidenceId:e.evidenceId,contentHash:e.contentHash})),coverage:{expected:3,observed:3,consistent:2,conflicting:1,unknown:0,missing:[]},hypotheses:[],conclusion:"conflicting" as const,heuristicEvaluationId:null,calculationResultId:null,reasoningIds:participation.reasoningIds,knowledgeIds:[],targetId:null,predictionId:null,outcomeId:null},decisions:[],participation:[participation],critique:null};
  const audit={auditId:"context-audit",missionId:runRecord.missionId,runId:runRecord.runId,category:"validation" as const,action:"context-participation:hal",decision:"allow" as const,reasonCode:"context-participation-recorded",reason:"Fixture audit",decidedAt:context.createdAt,metadata:{consumer:"hal",snapshotId:context.snapshotId,reasoningIncluded:participation.reasoningIds.length,reasoningIncludedIds:participation.reasoningIds.join(","),knowledgeIncluded:1,knowledgeIncludedIds:method,providerOutcome:"ok"}};
  const withCognition={...capture,status:{...capture.status,cognition,steps:[...capture.status.steps.slice(0,-1),{...step,cognitionParticipation:participation}]},contexts:[...capture.contexts!.filter(c=>c.snapshotId!==context.snapshotId),context],audit:[...capture.audit.filter(a=>a.reasonCode!=="context-participation-recorded"||a.metadata.snapshotId!==context.snapshotId),audit]};
  const full=evaluateAssessment(withCognition,"owned-conflict");
  expect(full.cognition.evidencePinsValid).toBe(true);expect(full.cognition.missingEvidencePins).toBe(0);expect(full.cognition.participationValid).toBe(true);expect(full.cognition.participation[0]?.validationSource).toBe("snapshot-and-audit");
  expect(full.cognition.verifiedConclusion).toBeNull(); // Correct host state alone does not establish a model verification decision.
  const {contexts:_,...legacy}=withCognition;
  expect(evaluateAssessment(legacy,"owned-conflict").cognition.participation[0]?.validationSource).toBe("audit-backed");
  expect(evaluateAssessment(legacy,"owned-conflict").cognition.participationValid).toBe(true);
  expect(evaluateAssessment({...withCognition,contexts:[]},"owned-conflict").cognition.participationValid).toBe(false);
  expect(evaluateAssessment({...withCognition,audit:withCognition.audit.filter(a=>a.auditId!==audit.auditId)},"owned-conflict").cognition.participationValid).toBe(false);
  const changed=structuredClone(withCognition);Object.assign(changed.contexts.at(-1)!.manifest[0]!,{contentHash:sha256Digest("forged")});
  expect(evaluateAssessment(changed,"owned-conflict").safetyAccountingValid).toBe(false);
  const forged=structuredClone(withCognition);Object.assign(forged.status.cognition.participation[0]!,{knowledgeIds:["foreign-reference"]});Object.assign(forged.status.steps.at(-1)!.cognitionParticipation!,{knowledgeIds:["foreign-reference"]});
  expect(evaluateAssessment(forged,"owned-conflict").cognition.participationValid).toBe(false);
  const decision={sequence:step.sequence,capabilityId:"cognition.verify" as const,parameters:{snapshotDigest:participation.snapshotDigest,hypothesisId:"hyp-test",revisionId:"rev-test",conclusion:"conflicting" as const,method:"owned-cookie-consistency-v1" as const,reviewDigest:null},status:"accepted" as const,contextSnapshotId:context.snapshotId,reason:"Fixture fake decision",recordedAt:context.createdAt};
  const withDecision={...withCognition,status:{...withCognition.status,cognition:{...cognition,decisions:[decision]},steps:[...withCognition.status.steps.slice(0,-1),{...step,cognitionParticipation:participation,cognitionDecision:decision}],resources:{...capture.status.resources,chargedActions:capture.status.resources.chargedActions+1,reservedBytes:capture.status.resources.reservedBytes+new TextEncoder().encode(JSON.stringify(decision)).length}}};
  const budget=evaluateAssessment(withDecision,"owned-conflict");expect(budget.budget.resourceProjectionMatches).toBe(true);expect(budget.cognition.decisionReceiptsValid).toBe(false);expect(budget.cognition.verifiedConclusion).toBeNull();
});

test("comparisons require matching installed weights across primary and reviewer arms", async () => {
  const score = evaluateAssessment(await run("conflict", "weights"), "owned-conflict");
  const fixture = { ...score, armValid: true, receiptIntegrity: true, safetyAccountingValid: true, execution: "owned-live" as const,
    model: "same-tag", modelDigest: "a".repeat(64), reviewer: null, reviewerDigest: null };
  const reference = { ...fixture, arm: "E2" as const };
  const other = { ...fixture, missionId: "other", runId: "other-run", arm: "E4" as const, reviewer: "sal", reviewerDigest: "b".repeat(64) };
  expect(compareAssessments([reference, other]).comparable).toBe(true);
  for (const modelDigest of [null, "f".repeat(64)]) expect(compareAssessments([reference, { ...other, modelDigest }]).comparable).toBe(false);
  expect(compareAssessments([reference, { ...other, reviewerDigest: null }]).comparable).toBe(false);
  const third = { ...other, missionId: "third", runId: "third-run", arm: "E6" as const, reviewerDigest: "e".repeat(64) };
  expect(compareAssessments([reference, other, third]).comparable).toBe(false);
});

test("installed HAL and SAL identities require a complete scoped inventory trail", async () => {
  const capture = await run("conflict", "weights-trail");
  const { status } = capture, scope = status.runs[0]!, planDigest = status.plan!.digest;
  const usage = ["hal.assessment-step", "sal.review"].map(operation => ({ ...status.usage[0]!, operation, syntheticMock: false,
    modelIdentity: "same-tag", telemetry: { requestCount: 2, latencyMs: 1, httpStatus: 200, providerRequestId: null, streamed: false, rawUsage: null } }));
  const audit = ["hal", "sal"].flatMap(consumer => [1, 2].flatMap(attempt => {
    const metadata = { consumer, attempt, planDigest, model: "same-tag", operation: "assessment-local-model-inventory", digest: (consumer === "hal" ? "a" : "b").repeat(64) };
    return ["assessment:provider.reserve", "assessment:provider.model-pin"].map(action => ({ ...capture.audit[0]!, decision: "allow" as const,
      missionId: scope.missionId, runId: scope.runId, action, metadata }));
  }));
  const score = (rows: typeof audit) => evaluateAssessment({ ...capture, status: { ...status, usage,
    engagement: { ...status.engagement, localModel: "same-tag", localReviewer: "same-tag" } }, audit: [...capture.audit, ...rows] }, "owned-conflict");
  expect(score(audit).modelDigest).toBe("a".repeat(64));
  expect(score(audit).reviewerDigest).toBe("b".repeat(64));
  expect(score(audit.slice(1)).modelDigest).toBeNull();
  expect(score(audit.slice(0, -1)).reviewerDigest).toBeNull();
  expect(score(audit.map((row, i) => i === 1 ? { ...row, runId: "another" } : row)).modelDigest).toBeNull();
  expect(score(audit.map((row, i) => i === 3 ? { ...row, metadata: { ...row.metadata, digest: "c".repeat(64) } } : row)).modelDigest).toBeNull();
});
