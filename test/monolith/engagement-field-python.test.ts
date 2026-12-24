import { expect, test } from "bun:test";
import { MonolithStore } from "../../src/monolith/index.ts";
import { authorizeAssessmentAction } from "../../src/chandra/assessment-policy.ts";
import { parseAssessmentAction } from "../../src/contracts/assessment-action.ts";
import { parseScriptRevision } from "../../src/contracts/assessment-workspace.ts";
import { deriveStableId, sha256Digest } from "../../src/contracts/index.ts";
import { FIELD_WEB_EVIDENCE_MAX_BYTES } from "../../src/contracts/field-web.ts";
import type { AuditRecord, EvidenceRecord } from "../../src/contracts/types.ts";
import { FIELD_NOW, FIELD_UNTIL, fieldAcquisition, fieldAction, fieldEvidence, setupFieldEngagement } from "../helpers/field-engagement.ts";

const TOKEN = "field-lease";
const WORKER = sha256Digest("field-worker");
const SOURCE = "import json, sys\nprint(json.dumps({'read': len(json.load(sys.stdin))}))\n";
const PINNED = "Field script inputs must be acquisitions committed by this run.";
const MISMATCH = "Field Python result does not match the authorized reservation.";

type Setup = ReturnType<typeof setupFieldEngagement>;
const persist = (store: MonolithStore) => (record: EvidenceRecord) => store.ingestEvidence("m", "r", record).record;

/** A field engagement that pins isolated Python after one observed acquisition. */
function ready(store: MonolithStore) {
  const setup = setupFieldEngagement(store, { python: WORKER });
  store.engagements.approvePlan("m", "e", setup.plan.digest, "operator", FIELD_NOW, FIELD_UNTIL);
  store.engagements.acquireLease("m", "e", "r", setup.plan.digest, TOKEN, FIELD_NOW, 180000);
  const root = fieldAction(setup, { actionId: "root" });
  store.engagements.approveAction("m", "e", root, "operator", FIELD_NOW, FIELD_UNTIL);
  store.engagements.reserveAction("m", "e", root, gate(setup, root), FIELD_WEB_EVIDENCE_MAX_BYTES, FIELD_NOW, TOKEN);  const acquisition = fieldAcquisition();
  store.engagements.commitFieldWebEvidence("m", "e", "root", fieldEvidence(setup, root, acquisition), FIELD_NOW, persist(store), TOKEN);
  return { ...setup, acquisition };
}

function gate(t: Setup, action: ReturnType<typeof parseAssessmentAction>) {
  return authorizeAssessmentAction({ supervisor: t.supervisor, engagement: t.engagement, plan: t.plan,
    action, actor: { role: "hal", id: "hal-a" }, now: FIELD_NOW });
}

/** A model-authored revision over the given pins, with the workspace authorization the ledger requires. */
function script(t: Setup, inputs: readonly { evidenceId: string; runId: string; contentHash: string }[], scriptId = "response-analysis") {
  const revision = parseScriptRevision({ missionId: "m", engagementId: "e", runId: "r", engagementDigest: t.engagement.digest, planDigest: t.plan.digest,
    phaseId: "surface", scriptId, revision: 1, previousDigest: null, authorRole: "hal", authorId: "hal-a", purpose: "Count the committed acquisitions",
    source: SOURCE, inputs, recordedAt: FIELD_NOW });
  const audit: AuditRecord = { auditId: deriveStableId("aud", ["script", revision.digest]), missionId: "m", runId: "r", category: "capability",
    action: "assessment:script.create", decision: "allow", reasonCode: "script-saved", reason: "Saved inside the approved phase.", decidedAt: FIELD_NOW,
    metadata: { scriptDigest: revision.digest, engagementDigest: t.engagement.digest, planDigest: t.plan.digest } };
  return { revision, audit };
}

test("a field script may pin only intact acquisitions committed by this run", () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const t = ready(store);
    const raw = JSON.stringify(t.acquisition);
    expect(store.engagements.fieldInputs("m", "e", "r")).toEqual([{ evidenceId: "ev-root", contentHash: sha256Digest(raw),
      byteLength: new TextEncoder().encode(raw).length }]);
    const pin = { evidenceId: "ev-root", runId: "r", contentHash: sha256Digest(raw) };
    // Unknown evidence, another run and a stale digest are refused.
    for (const inputs of [[{ ...pin, evidenceId: "ev-elsewhere" }], [{ ...pin, runId: "other-run" }], [{ ...pin, contentHash: sha256Digest("stale") }]]) {
      const refused = script(t, inputs);
      expect(() => store.engagements.appendScriptRevision(refused.revision, refused.audit, TOKEN)).toThrow(PINNED);
    }
    // The authorization record must name the exact revision.
    const accepted = script(t, [pin]);
    expect(() => store.engagements.appendScriptRevision(accepted.revision, { ...accepted.audit, metadata: { ...accepted.audit.metadata,
      scriptDigest: sha256Digest("another revision") } }, TOKEN)).toThrow("Matching workspace authorization required.");
    expect(store.engagements.appendScriptRevision(accepted.revision, accepted.audit, TOKEN)).toEqual(accepted.revision);
    expect(store.engagements.listScriptRevisions("m", "e", "response-analysis")).toEqual([accepted.revision]);
  } finally { store.close(); }
});

test("a field Python result is stored as derived non-synthetic data only when it matches the authorized reservation", () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const t = ready(store);
    const [committed] = store.engagements.fieldInputs("m", "e", "r");
    const pin = { evidenceId: committed!.evidenceId, runId: "r", contentHash: committed!.contentHash };
    const { revision, audit } = script(t, [pin]);
    store.engagements.appendScriptRevision(revision, audit, TOKEN);
    const draft = { missionId: "m", runId: "r", engagementDigest: t.engagement.digest, planDigest: t.plan.digest,
      phaseId: "surface", actorRole: "hal" as const, actorId: "hal-a", capabilityId: "python.run" as const, capabilityVersion: "1",
      rationale: "Count the committed acquisitions" };
    const action = parseAssessmentAction({ ...draft, actionId: "run-1",
      parameters: { scriptId: revision.scriptId, scriptDigest: revision.digest, environmentDigest: WORKER } });
    const decision = gate(t, action);
    expect(decision.allowed).toBe(true);
    store.engagements.approveAction("m", "e", action, "operator", FIELD_NOW, FIELD_UNTIL);
    const receipt = store.engagements.reserveAction("m", "e", action, decision, 8192 * 6 + 4096, FIELD_NOW, TOKEN);
    // CHANDRA denies another worker environment at the gate, and the ledger never reserves on a foreign decision.
    const drifted = parseAssessmentAction({ ...draft, actionId: "run-2", parameters: { ...action.parameters, environmentDigest: sha256Digest("other worker") } });
    const driftedDecision = gate(t, drifted);
    expect(driftedDecision.allowed).toBe(false);
    expect(driftedDecision.reasonCode).toBe("assessment-worker-pin-mismatch");
    expect(() => store.engagements.reserveAction("m", "e", drifted, decision, 8192 * 6 + 4096, FIELD_NOW, TOKEN)).toThrow("Current matching CHANDRA decision required.");

    const payload = (patch: Record<string, unknown> = {}) => JSON.stringify({ status: "succeeded", exitCode: 0, stdout: '{"read":1}', stderr: "",
      durationMs: 1, cleanupVerified: true, scriptDigest: revision.digest, sourceDigest: revision.sourceDigest, environmentDigest: WORKER, inputs: revision.inputs, ...patch });
    const record = (rawContent: string, synthetic: boolean): EvidenceRecord => ({ missionId: "m", runId: "r", evidenceId: "ev-python", artifactKind: "python-result",
      mediaType: "application/json", basis: "observed", synthetic, trustClass: "untrusted-artifact", byteLength: new TextEncoder().encode(rawContent).length, rawContent,
      contentHash: sha256Digest(rawContent), provenance: { sourceId: revision.scriptId, sourceRevision: receipt.actionDigest, sourcePath: null,
        acquisitionMethod: "isolated-python-execution", capturedAt: null, ingestedAt: FIELD_NOW, derivationLinks: revision.inputs.map(input => input.evidenceId), relationships: [] } } as EvidenceRecord);
    // Synthetic labelling is refused by the reservation integrity rule ...
    expect(() => store.engagements.commitPythonEvidence("m", "e", "run-1", record(payload(), true), FIELD_NOW, persist(store), true, TOKEN)).toThrow("Action result does not match the reservation.");
    // ... and an unverified cleanup, a foreign script, a failed exit reported as success or a clean run reported as failed by the result integrity rule.
    for (const [rawContent, success] of [
      [payload({ cleanupVerified: false }), true], [payload({ scriptDigest: sha256Digest("foreign script") }), true],
      [payload({ exitCode: 1 }), true], [payload(), false],
    ] as const) {
      expect(() => store.engagements.commitPythonEvidence("m", "e", "run-1", record(rawContent, false), FIELD_NOW, persist(store), success, TOKEN)).toThrow(MISMATCH);
    }
    expect(store.listEvidence("m", "r").some(item => item.artifactKind === "python-result")).toBe(false);
    const delivered = store.engagements.commitPythonEvidence("m", "e", "run-1", record(payload(), false), FIELD_NOW, persist(store), true, TOKEN);
    expect(delivered.status).toBe("succeeded");
    const stored = store.listEvidence("m", "r").find(item => item.evidenceId === "ev-python");
    expect(stored?.synthetic).toBe(false);
    expect(stored?.trustClass).toBe("untrusted-artifact");
    expect(stored?.provenance).toMatchObject({ sourceId: "response-analysis", acquisitionMethod: "isolated-python-execution", derivationLinks: ["ev-root"] });
    // A Python result is interpretation, not an acquisition: it never becomes script input.
    expect(store.engagements.fieldInputs("m", "e", "r").map(item => item.evidenceId)).toEqual(["ev-root"]);
    const derived = script(t, [{ evidenceId: "ev-python", runId: "r", contentHash: stored!.contentHash }], "second");
    expect(() => store.engagements.appendScriptRevision(derived.revision, derived.audit, TOKEN)).toThrow(PINNED);
    // In a started survey the same source runs at most twice over the same evidence, whatever the action ID (ADR 0091); a third attempt is refused.
    const rerun = parseAssessmentAction({ ...draft, actionId: "run-3", parameters: action.parameters });
    expect(gate(t, rerun).allowed).toBe(true);
    store.engagements.approveAction("m", "e", rerun, "operator", FIELD_NOW, FIELD_UNTIL);
    store.engagements.reserveAction("m", "e", rerun, gate(t, rerun), 8192 * 6 + 4096, FIELD_NOW, TOKEN);
    const third = parseAssessmentAction({ ...draft, actionId: "run-4", parameters: action.parameters });
    store.engagements.approveAction("m", "e", third, "operator", FIELD_NOW, FIELD_UNTIL);
    expect(() => store.engagements.reserveAction("m", "e", third, gate(t, third), 8192 * 6 + 4096, FIELD_NOW, TOKEN)).toThrow("already been attempted");
  } finally { store.close(); }
});
