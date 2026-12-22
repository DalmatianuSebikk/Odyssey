import { isPrivateEvidenceFormat } from "../extensions/defensive-import.ts";
import type { MonolithStore } from "../monolith/index.ts";
import { ASSESSMENT_METHOD_REFERENCE, ASSESSMENT_MCP_METHOD_PACK_ID, ASSESSMENT_MCP_METHOD_MANIFEST_DIGEST, readAssessmentMcpMethodReference } from "../knowledge/assessment-method.ts";
import { ASSESSMENT_PROFILES } from "../contracts/assessment-profile.ts";
import { ASSESSMENT_PROFILE_METHOD_PACK_ID, ASSESSMENT_PROFILE_METHOD_MANIFEST_DIGEST, readAssessmentProfileMethodReference } from "../knowledge/assessment-profile-methods.ts";
import { sourceCatalogue } from "../knowledge/source-catalogue.ts";

type Mission = NonNullable<ReturnType<MonolithStore["getWorkstationSource"]>>;

// Compiled units establish inclusion only. They do not prove the model used a source.
export function participation(data: Mission) {
  const catalogue = sourceCatalogue(data.extensions);
  const counters = () => ({hal:0,sal:0,chat:0,successfulRequestUnits:0,omitted:0,units:0,reads:0,failed:0,unmatched:0});
  type Component = {id:string;type:string;status:string;manifestHash:string|null;version:string|null;
    resources:readonly string[]} & ReturnType<typeof counters>;
  const rows = new Map<string,Component>(catalogue.components.map(c=>[c.id,{...c,...counters()}]));
  for (const p of data.snapshot.packages.packages) {
    if (p.format && isPrivateEvidenceFormat(p.format)) {
      rows.set("local-evidence."+p.digest,{id:"local-evidence."+p.digest,type:p.format === "event-v1" ? "timeline-evidence" : "finding-evidence",
        status:p.active?"local-only":"inactive",manifestHash:p.digest,version:p.version,resources:[],...counters()});
      continue;
    }
    const id = "knowledge-pack.mission." + p.id;
    if (!rows.has(id) || p.active) rows.set(id,{id,type:"knowledge-pack",status:p.active?"enabled":"inactive",
      manifestHash:p.digest,version:p.version,resources:[],...counters()});
  }
  function row(id:string) {
    if (!rows.has(id)) rows.set(id,{id,type:"unknown",status:"historical",manifestHash:null,version:null,
      resources:[],...counters()});
    return rows.get(id)!;
  }
  const answered = new Set(data.requests.filter(r=>r.decision==="allow" && r.metadata.providerOutcome==="ok")
    .map(r=>JSON.stringify([r.runId,r.metadata.consumer,r.metadata.snapshotId])));
  const matched = new Set<string>();
  const issues: {runId:string; consumer:string; reason:string}[] = [];
  const key = (run:string|null,ref:string,hash:string)=>JSON.stringify([run,ref,hash]);
  let omittedUnits=0, measurements=0, histories=0, reviews=0, contexts=0;
  for (const view of data.views) {
    if (view.review) reviews++;
    for (const c of view.contexts) {
      contexts++;
      const consumer = c.consumer === "sal" ? "sal" : "hal";
      const s=c.knowledgeSelection;
      measurements += c.reasoningSelection?.included.length ?? 0;
      histories += c.historicalSelection?.included.length ?? 0;
      for (const r of s?.included ?? []) {
        if (r.extensionId === ASSESSMENT_METHOD_REFERENCE.extensionId && r.referenceId === ASSESSMENT_METHOD_REFERENCE.referenceId &&
            r.contentHash === ASSESSMENT_METHOD_REFERENCE.contentHash && !rows.has(r.extensionId)) {
          rows.set(r.extensionId, { id: r.extensionId, type: "knowledge-pack", status: "native-reviewed", manifestHash: null,
            version: ASSESSMENT_METHOD_REFERENCE.extensionVersion, resources: [], ...counters() });
        }
        if (r.extensionId === ASSESSMENT_MCP_METHOD_PACK_ID && !rows.has(r.extensionId)) {
          try {
            const reference = readAssessmentMcpMethodReference();
            if (r.referenceId === reference.referenceId && r.contentHash === reference.contentHash) rows.set(r.extensionId, { id: r.extensionId,
              type: "knowledge-pack", status: "native-reviewed", manifestHash: ASSESSMENT_MCP_METHOD_MANIFEST_DIGEST,
              version: reference.extensionVersion, resources: [], ...counters() });
          } catch { /* historical source; the current local pack is missing or drifted */ }
        }
        if (r.extensionId === ASSESSMENT_PROFILE_METHOD_PACK_ID && !rows.has(r.extensionId)) {
          try {
            const reference = ASSESSMENT_PROFILES.map(profile => readAssessmentProfileMethodReference(profile)).find(reference =>
              r.referenceId === reference.referenceId && r.contentHash === reference.contentHash);
            if (reference) rows.set(r.extensionId, { id: r.extensionId, type: "knowledge-pack", status: "native-reviewed",
              manifestHash: ASSESSMENT_PROFILE_METHOD_MANIFEST_DIGEST, version: reference.extensionVersion, resources: [], ...counters() });
          } catch { /* The historical receipt remains visible when the local pack is missing or drifted. */ }
        }
        const item=row(r.extensionId);
        item[consumer]++;
        if (answered.has(JSON.stringify([c.runId,consumer,c.snapshotId]))) item.successfulRequestUnits++;
        item.units+=r.estimatedUnits;
        matched.add(key(c.runId,r.referenceId,r.contentHash));
      }
      for (const r of s?.omitted ?? []) {
        row(r.extensionId).omitted++;
        omittedUnits+=r.estimatedUnits;
      }
      for (const reason of s?.limitations ?? []) issues.push({runId:c.runId,consumer,reason});
    }
  }
  for(const u of data.usage) {
    const trace=u.conversationLayers?.sources;
    if(!trace) continue;
    for(const r of trace.included) {
      row(r.extensionId).chat++;
      row(r.extensionId).units+=r.units;
      matched.add(key(trace.runId,r.referenceId,r.hash));
    }
    for(const r of trace.omitted) { row(r.extensionId).omitted++; omittedUnits+=r.units; }
    for(const reason of trace.notes) issues.push({runId:trace.runId,consumer:"chat",reason});
  }
  let unknownReads=0;
  for(const audit of data.reads) {
    const id=String(audit.metadata.server);
    const item=row(id);
    if(audit.decision !== "allow") { item.failed++; continue; }
    item.reads++;
    if(typeof audit.metadata.contentHash !== "string") unknownReads++;
    else if(!matched.has(key(audit.runId,id+"#"+String(audit.metadata.uri),audit.metadata.contentHash))) item.unmatched++;
  }
  return {digest:catalogue.digest,components:[...rows.values()],issues,contexts,measurements,histories,reviews,
    omittedUnits,unknownReads,contribution:null};
}

import type { AssessmentCognitiveDecision, AssessmentCognitiveParticipation, AssessmentCognitiveState } from "../contracts/assessment-cognition.ts";
import { resolveEvaluationEligibility, type KnowledgeLedgerRecord, type UsageRecord } from "../contracts/index.ts";

export function projectAssessmentParticipation(state: AssessmentCognitiveState, decisions: readonly AssessmentCognitiveDecision[],
  deliveries: readonly AssessmentCognitiveParticipation[], knowledge: readonly KnowledgeLedgerRecord[], usage: readonly UsageRecord[]) {
  const answered = deliveries.filter(item => item.outcome === "ok");
  const delivered = new Set(answered.flatMap(item => item.reasoningIds));
  const outcomes = knowledge.filter(item => item.kind === "verified-outcome");
  const predictions = knowledge.filter(item => item.kind === "prediction-record");
  const eligible = predictions.filter(prediction => prediction.modelVersion?.modelId !== "synthetic-mock" && resolveEvaluationEligibility({ prediction,
    outcomes: outcomes.filter(outcome => outcome.targetId === prediction.targetId) }).prospectiveEvaluation === "eligible");
  const hal = usage.filter(item => item.operation === "hal.assessment-step");
  const sal = usage.filter(item => item.operation === "sal.review");
  return [
    { motor: "HAL", status: hal.length ? "invoked" : "pending", calls: hal.length, realCalls: hal.filter(item => !item.syntheticMock).length,
      records: decisions.map(item => String(item.sequence)) },
    { motor: "SAL", status: answered.some(item => item.consumer === "SAL") ? "reviewed" : sal.length ? "unavailable" : "pending",
      calls: sal.length, realCalls: sal.filter(item => !item.syntheticMock).length, records: deliveries.filter(item => item.consumer === "SAL").map(item => item.contextSnapshotId) },
    { motor: "DISCOVERY", status: state.heuristicEvaluationId ? "recorded" : "pending", records: state.heuristicEvaluationId ? [state.heuristicEvaluationId] : [] },
    { motor: "mathematical reasoning", status: state.calculationResultId ? delivered.has(state.calculationResultId) ? "included" : "recorded" : "pending",
      records: state.calculationResultId ? [state.calculationResultId] : [] },
    { motor: "AE-35", status: answered.length ? "included" : "pending", records: answered.map(item => item.contextSnapshotId) },
    { motor: "CHANDRA", status: decisions.length ? "recorded" : "pending", records: decisions.map(item => String(item.sequence)) },
    { motor: "MONOLITH", status: state.reasoningIds.length ? "recorded" : "pending", records: [...state.reasoningIds, ...state.knowledgeIds] },
    { motor: "knowledge", status: answered.some(item => item.knowledgeIds.length) ? "included" : "pending", records: [...new Set(answered.flatMap(item => item.knowledgeIds))] },
    { motor: "learning", status: eligible.length ? "evaluated" : predictions.length ? "prospective" : "pending",
      records: eligible.map(item => item.predictionId) },
  ];
}

import type { AssessmentPlanRevision, EngagementRevision } from "../contracts/engagement.ts";
import type { EvidenceRecord, RunRecord, AuditRecord } from "../contracts/types.ts";
import type { AssessmentMcpReview, AssessmentActionReceipt, AssessmentStepRecord, WebCriticReview, AssessmentSessionReference } from "../monolith/engagement.ts";
import { MCP_SERVER_ID, MCP_TOOL_ID, MCP_TOOL_VERSION, parseMcpExecutionEvidence, parseMcpManifest, parseMcpResult } from "../contracts/assessment-mcp.ts";
import { hashCanonicalValue } from "../contracts/canonical.ts";
import { assessMcpResult } from "../discovery/assessment-mcp.ts";
import { linkedAssessmentEvidence } from "../knowledge/assessment-coverage.ts";
import { profileConclusion, profileEvidencePins, projectAssessmentProfile } from "../discovery/assessment-profile-bridge.ts";

/** A lifecycle stage is derived from its own persisted receipt. Unknown dispatch outcomes stay unknown. */
export function projectAssessmentMcpParticipation(input: {
  engagement: EngagementRevision; run: RunRecord; review: AssessmentMcpReview | null;
  actions: readonly AssessmentActionReceipt[]; steps: readonly AssessmentStepRecord[];
  evidence: readonly EvidenceRecord[]; critic: WebCriticReview | null; audits?: readonly AuditRecord[];
}) {
  const { engagement, run, review, actions, steps, evidence, critic } = input;
  const planDigest = steps[0]?.action?.planDigest ?? actions[0]?.action.planDigest;
  const validReview = review?.engagementDigest === engagement.digest && review.manifest.digest === engagement.mcpManifestDigest &&
    parseMcpManifest(review.manifest).digest === review.manifest.digest ? review : null;
  const deliveries = [...steps.flatMap(step => step.cognitionParticipation ? [step.cognitionParticipation] : []),
    ...(critic?.cognitionParticipation ? [critic.cognitionParticipation] : [])];
  const scoped = { engagement, run, evidence, actions, pythonVerified: false };
  const attempts = actions.flatMap(receipt => {
    const action = receipt.action;
    if (action.capabilityId !== "mcp.invoke" || action.runId !== run.runId || action.actorRole !== "hal" || action.missionId !== engagement.missionId ||
        action.engagementDigest !== engagement.digest || action.parameters.manifestDigest !== engagement.mcpManifestDigest ||
        action.parameters.environmentDigest !== engagement.workerEnvironmentDigest || action.planDigest !== planDigest ||
        hashCanonicalValue(action) !== receipt.actionDigest) return [];
    const artifact = linkedAssessmentEvidence(scoped, receipt, action.parameters.toolId, "mcp-result", "isolated-mcp-execution");
    const result = artifact ? parseMcpExecutionEvidence(JSON.parse(artifact.rawContent)) : null;
    const originals = action.parameters.inputs.flatMap(pin => evidence.filter(item => item.evidenceId === pin.evidenceId && item.contentHash === pin.contentHash && item.runId === run.runId));
    const verified = !!result && receipt.status === "succeeded" && result.manifestDigest === action.parameters.manifestDigest &&
      result.environmentDigest === action.parameters.environmentDigest && hashCanonicalValue(result.inputs) === hashCanonicalValue(action.parameters.inputs) &&
      !!artifact && assessMcpResult(artifact, originals);
    const counts = verified && result ? parseMcpResult(JSON.parse(result.stdout)).counts : null;
    const received = verified;
    const used = artifact && result ? deliveries.filter(item => item.evidenceIds.includes(artifact.evidenceId)) : [];
    // HAL's accepted verification choice binds the cognitive snapshot containing the exact derived evidence.
    const halReferenced = verified && steps.some(step => step.cognitionDecision?.status === "accepted" && step.cognitionDecision.capabilityId === "cognition.verify" &&
      step.cognitionParticipation?.outcome === "ok" && step.cognitionParticipation.evidenceIds.includes(artifact.evidenceId) &&
      step.cognitionParticipation.snapshotDigest === step.cognitionDecision.parameters.snapshotDigest &&
      step.cognitionDecision.parameters.mcpResultPin?.evidenceId === artifact.evidenceId && step.cognitionDecision.parameters.mcpResultPin.contentHash === artifact.contentHash &&
      step.cognitionDecision.parameters.mcpConflictCount === counts?.conflicting && step.cognitionDecision.parameters.mcpUnknownCount === counts?.unknown);
    const salReferenced = verified && critic?.status === "reviewed" && critic.critique?.mcpInterpretation?.evidenceId === artifact.evidenceId &&
      critic.critique.mcpInterpretation.contentHash === artifact.contentHash && critic.critique.mcpInterpretation.conflicts === counts?.conflicting &&
      critic.critique.mcpInterpretation.unknown === counts?.unknown && critic.notes.some(note => {
      try { return (JSON.parse(note).evidence as { evidenceId: string; contentHash: string }[]).some(pin => pin.evidenceId === artifact.evidenceId && pin.contentHash === artifact.contentHash); }
      catch { return false; }
    });
    return [{ actionId: action.actionId, actionDigest: receipt.actionDigest, receiptStatus: receipt.status, approvalId: receipt.approvalId,
      inputs: action.parameters.inputs, reservedBytes: receipt.reservedBytes, invocation: result?.exitCode === 77 || receipt.reason?.startsWith("MCP pre-invocation denied:") ? "pre-invocation-denied" as const : verified ? "invoked" as const : "unknown" as const,
      responseReceived: received, workerReceiptReceived: !!artifact && !!result, resultStatus: result?.status ?? null, verified,
      evidence: artifact ? { evidenceId: artifact.evidenceId, contentHash: artifact.contentHash, actionDigest: receipt.actionDigest } : null,
      contextIncluded: used.map(item => ({ consumer: item.consumer, contextSnapshotId: item.contextSnapshotId, outcome: item.outcome })),
      referenced: { hal: halReferenced, halBasis: halReferenced ? "accepted-verification-snapshot" as const : null, sal: !!salReferenced, salBasis: salReferenced ? "explicit-evidence-citation" as const : null }, reason: receipt.reason }];
  });
  return { serverId: MCP_SERVER_ID, toolId: MCP_TOOL_ID, version: MCP_TOOL_VERSION, manifestDigest: engagement.mcpManifestDigest ?? null,
    advertised: !!validReview, review: validReview ? validReview.status : "unavailable" as const,
    grants: engagement.mcpRoleGrants ?? null, authorized: validReview?.status === "approved" && engagement.mcpRoleGrants?.hal === "invoke-and-read",
    verified: validReview?.status === "approved" && attempts.length === 1 && attempts[0]!.verified,
    proposed: steps.filter(step => step.action?.capabilityId === "mcp.invoke").map(step => ({ sequence: step.sequence, actionId: step.action!.actionId, status: step.status })),
    denials: (input.audits ?? []).filter(audit => audit.decision === "deny" && audit.action === "assessment:mcp.invoke").map(audit => ({ reasonCode: audit.reasonCode, reason: audit.reason, auditId: audit.auditId })), attempts };
}

/** Separate read-only profile proof. Evidence delivery and interpretation require
 * their own successful records, even when the underlying assessment completed. */
export function projectAssessmentProfileParticipation(input: {
  engagement: EngagementRevision; plan: AssessmentPlanRevision; run: RunRecord;
  actions: readonly AssessmentActionReceipt[]; steps: readonly AssessmentStepRecord[];
  evidence: readonly EvidenceRecord[]; critic: WebCriticReview | null; sessions: readonly AssessmentSessionReference[];
}) {
  const { engagement, plan, run, actions, steps, evidence, critic } = input;
  const projection = projectAssessmentProfile(engagement, plan, run, actions, evidence);
  if (!projection) return null;
  const pins = profileEvidencePins(projection).map(({ evidenceId, contentHash }) => ({ evidenceId, contentHash }));
  const expected = { profile: projection.profile, evidencePins: pins };
  const exact = (value: unknown) => hashCanonicalValue(value) === hashCanonicalValue(expected);
  const conclusion = profileConclusion(projection);
  const sessions = input.sessions.filter(item => item.scope.runId === run.runId);
  const sessionLifecycleVerified = projection.profile === "account-context-v1" ? sessions.length === 2 && projection.account.attempts.every(attempt =>
    sessions.some(session => session.scope.actionId === attempt.actionId && session.context === attempt.context && session.state === "settled" &&
      session.sessionCleanup === attempt.sessionCleanup && session.vaultCleanup === attempt.vaultCleanup &&
      hashCanonicalValue(session.requests) === hashCanonicalValue(attempt.requests))) : sessions.length === 0;
  const verified = projection.verified && sessionLifecycleVerified;
  const delivered = (item: AssessmentCognitiveParticipation | undefined) => item?.outcome === "ok" && pins.every(pin => item.evidenceIds.includes(pin.evidenceId));
  const deliveries = [...steps.flatMap(step => step.cognitionParticipation ? [step.cognitionParticipation] : []), ...(critic?.cognitionParticipation ? [critic.cognitionParticipation] : [])];
  const halReferenced = verified && steps.some(step => {
    const decision = step.cognitionDecision;
    return decision?.capabilityId === "cognition.verify" && decision.status === "accepted" && delivered(step.cognitionParticipation) &&
      step.cognitionParticipation?.snapshotDigest === decision.parameters.snapshotDigest && !!decision.parameters.profileResultPin && exact(decision.parameters.profileResultPin) && decision.parameters.profileConclusion === conclusion;
  });
  const interpretation = critic?.critique?.profileInterpretation;
  const salReferenced = verified && critic?.status === "reviewed" && delivered(critic.cognitionParticipation) && !!interpretation &&
    exact({ profile: interpretation.profile, evidencePins: interpretation.evidencePins }) && interpretation.conclusion === conclusion && critic.notes.some(note => {
      try {
        const parsed = JSON.parse(note);
        const cited = parsed.profileEvidence as readonly { evidenceId: string; contentHash: string }[];
        return parsed.profileConclusion === conclusion && cited.length === pins.length && pins.every(pin => cited.some(item => item.evidenceId === pin.evidenceId && item.contentHash === pin.contentHash));
      } catch { return false; }
    });
  return { profile: projection.profile, verified, conclusion: verified ? conclusion : "inconclusive" as const, grants: engagement.profileRoleGrants ?? null,
    evidencePins: pins, contextIncluded: verified ? deliveries.filter(delivered).map(item => ({ consumer: item.consumer, contextSnapshotId: item.contextSnapshotId })) : [],
    referenced: { hal: halReferenced, halBasis: halReferenced ? "accepted-verification-snapshot" as const : null,
      sal: !!salReferenced, salBasis: salReferenced ? "explicit-evidence-citation" as const : null },
    sessions: sessions.map(item => ({ actionId: item.scope.actionId, context: item.context, state: item.state,
      sessionCleanup: item.sessionCleanup, vaultCleanup: item.vaultCleanup, requests: item.requests })) };
}
