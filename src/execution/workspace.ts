import { parseScriptRevision, type ScriptRevision } from "../contracts/assessment-workspace.ts";
import { engagementHash, engagementId as parseId, strictRecord } from "../contracts/engagement.ts";
import { hashCanonicalValue, sha256Digest } from "../contracts/canonical.ts";
import type { HalCapabilityProposal } from "../hal/types.ts";
import type { AssessmentStepRecord } from "../monolith/engagement.ts";
import type { IsoTimestamp } from "../contracts/types.ts";
import type { ChandraSupervisor } from "../chandra/index.ts";
import type { MonolithStore } from "../monolith/index.ts";

/** Versioned source custody. The worker execution boundary is a separate capability. */
export class EngagementWorkspace {
  constructor(private readonly store: MonolithStore, private readonly supervisor: ChandraSupervisor) {}

  project(step: AssessmentStepRecord, proposal: HalCapabilityProposal, now: IsoTimestamp, token: string): void {
    const { missionId, engagementId, runId } = step;
    const operation = proposal.capabilityId;
    if ((operation !== "workspace.list" && operation !== "workspace.read") || proposal.missionId !== missionId || proposal.runId !== runId ||
        !step.proposal || hashCanonicalValue(step.proposal) !== hashCanonicalValue(proposal)) {
      throw new Error("Workspace proposal scope mismatch.");
    }
    const engagement = this.store.engagements.currentEngagement(missionId, engagementId);
    const plan = this.store.engagements.currentPlan(missionId, engagementId);
    const phase = plan?.phases.find(item => item.phaseId === step.phaseId);
    const gate = this.supervisor.authorizeCapability({ missionId, runId, capability: "persistence.local", now });
    if (!gate.allowed || this.supervisor.getPolicy().forbiddenCapabilities.includes(operation) || !engagement || !plan ||
        plan.engagementDigest !== engagement.digest || !phase?.capabilities.includes(operation)) {
      this.store.recordAudit({ ...gate.audit, action: "assessment:" + operation, decision: "deny", reasonCode: "assessment-workspace-denied", reason: "Workspace projection is not authorized." });
      throw new Error("Workspace projection is not authorized.");
    }
    this.store.engagements.requireApprovedPlan(missionId, engagementId, plan.digest, now);
    const scripts = this.store.engagements.listScripts(missionId, engagementId).filter(s => s.runId === runId && s.planDigest === plan.digest && s.phaseId === step.phaseId);
    const latest = [...new Map(scripts.map(s => [s.scriptId, s])).values()];
    const actionEvidence = new Set(this.store.engagements.listActions(missionId, engagementId).filter(a => a.action.runId === runId && a.action.phaseId === phase.phaseId && a.evidenceId).map(a => a.evidenceId));
    const evidence = this.store.listEvidence(missionId, runId).filter(e => e.synthetic && actionEvidence.has(e.evidenceId) &&
      (e.artifactKind === "response" || e.artifactKind === "python-result" || e.artifactKind === "command-result"));
    const entries = [
      ...latest.map(s => ({ kind: "script", id: s.scriptId, digest: s.digest, sourceDigest: s.sourceDigest, text: s.source })),
      ...evidence.map(e => ({ kind: "evidence", id: e.evidenceId, digest: e.contentHash, sourceDigest: e.contentHash, text: e.rawContent })),
    ];
    let content: string;
    if (operation === "workspace.list") {
      strictRecord(proposal.parameters, [], "workspace list");
      content = JSON.stringify({ entries: entries.slice(-32).map(({ text, ...entry }) => ({ ...entry, byteLength: new TextEncoder().encode(text).length })), omitted: Math.max(0, entries.length - 32) });
    } else {
      const p = strictRecord(proposal.parameters, ["kind", "id", "digest", "start", "length"], "workspace read");
      const id = parseId(p.id, "artifact ID");
      const digest = engagementHash(p.digest, "artifact digest");
      const match = entries.find(entry => entry.kind === p.kind && entry.id === id && entry.digest === digest);
      if (!match || sha256Digest(match.text) !== match.sourceDigest || typeof p.start !== "number" || !Number.isSafeInteger(p.start) || p.start < 0 ||
          typeof p.length !== "number" || !Number.isSafeInteger(p.length) || p.length < 1 || p.length > 4096) throw new Error("Workspace artifact or read range is invalid.");
      const bytes = new TextEncoder().encode(match.text);
      if (p.start >= bytes.length) throw new Error("Workspace read starts outside the artifact.");
      const end = Math.min(bytes.length, p.start + p.length);
      const rawContent = new TextDecoder("utf-8", { fatal: true }).decode(bytes.slice(p.start, end));
      content = JSON.stringify({ kind: match.kind, id, digest, start: p.start, end, byteLength: bytes.length, rawContent });
    }
    this.store.engagements.commitWorkspaceProjection(missionId, runId, step.sequence, token, now, content, {
      ...gate.audit, action: "assessment:" + operation, metadata: { planDigest: plan.digest, engagementDigest: engagement.digest, projectionDigest: sha256Digest(content) },
    });
  }

  save(input: unknown, author: { readonly role: ScriptRevision["authorRole"]; readonly id: string }, now: IsoTimestamp, leaseToken?: string): ScriptRevision {
    const revision = parseScriptRevision(input);
    if (revision.authorRole !== author.role || revision.authorId !== author.id || revision.recordedAt !== now) {
      throw new Error("Script author attribution does not match the host invocation.");
    }
    const gate = this.supervisor.authorizeCapability({
      missionId: revision.missionId, runId: revision.runId, capability: "persistence.local", now,
    });
    const operation = revision.revision === 1 ? "script.create" : "script.revise";
    if (!gate.allowed || this.supervisor.getPolicy().forbiddenCapabilities.includes(operation)) {
      this.store.recordAudit({ ...gate.audit, action: "assessment:" + operation, decision: "deny",
        reasonCode: "assessment-workspace-denied", reason: "Workspace operation is not authorized." });
      throw new Error("Workspace operation is not authorized.");
    }
    return this.store.engagements.appendScriptRevision(revision, {
      ...gate.audit, action: "assessment:" + operation,
      metadata: { scriptDigest: revision.digest, engagementDigest: revision.engagementDigest, planDigest: revision.planDigest },
    }, leaseToken);
  }
}
