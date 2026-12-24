import { expect, test } from "bun:test";
import { MonolithStore } from "../../src/monolith/index.ts";
import { ChandraSupervisor } from "../../src/chandra/index.ts";
import { authorizeAssessmentAction } from "../../src/chandra/assessment-policy.ts";
import { assessmentActionDigest, parseAssessmentAction, parseShellParameters } from "../../src/contracts/assessment-action.ts";
import { sha256Digest } from "../../src/contracts/index.ts";
import { FIELD_WEB_JOB_OUTPUT_BYTES, FIELD_WEB_MAX_ATTEMPTS } from "../../src/contracts/field-web.ts";
import type { EvidenceRecord } from "../../src/contracts/types.ts";
import { FIELD_NOW, FIELD_ORIGIN, FIELD_UNTIL, setupFieldEngagement, shellAction } from "../helpers/field-engagement.ts";

const TOKEN = "shell-lease";
const WORKER = sha256Digest("field-worker");
const LINE = `curl -s -o /dev/null -w '%{http_code}' ${FIELD_ORIGIN}/`;
const RESERVATION = FIELD_WEB_JOB_OUTPUT_BYTES * 6 + 4096;

type Setup = ReturnType<typeof setupFieldEngagement>;
const persist = (store: MonolithStore) => (record: EvidenceRecord) => store.ingestEvidence("m", "r", record).record;

/** A started survey that pinned a worker: plan and its one phase are approved, the loop holds a lease. */
function ready(store: MonolithStore) {
  const setup = setupFieldEngagement(store, { shell: WORKER, automation: "phase" });
  store.engagements.approvePlan("m", "e", setup.plan.digest, "operator", FIELD_NOW, FIELD_UNTIL);
  store.engagements.approvePhase("m", "e", setup.plan.digest, "surface", "operator", FIELD_NOW, FIELD_UNTIL);
  store.engagements.acquireLease("m", "e", "r", setup.plan.digest, TOKEN, FIELD_NOW, 180000);
  return setup;
}

function gate(t: Setup, action: ReturnType<typeof parseAssessmentAction>, supervisor = t.supervisor, actor: { role: "hal" | "operator"; id: string } = { role: "hal", id: "hal-a" }) {
  return authorizeAssessmentAction({ supervisor, engagement: t.engagement, plan: t.plan, action, actor, now: FIELD_NOW });
}

/** A command result as the survey workflow persists it. */
function result(t: Setup, action: ReturnType<typeof parseAssessmentAction>, patch: { status?: string; exitCode?: number; command?: string } = {}) {
  const payload = { status: patch.status ?? "succeeded", exitCode: patch.exitCode ?? 0, stdout: "200\n", stderr: "", durationMs: 5, cleanupVerified: true,
    command: patch.command ?? (action.parameters as { command: string }).command, environmentDigest: t.engagement.workerEnvironmentDigest };
  const rawContent = JSON.stringify(payload);
  return { missionId: "m", runId: "r", evidenceId: `ev-${action.actionId}`, artifactKind: "field-command-result", mediaType: "application/json",
    basis: "observed", synthetic: false, trustClass: "untrusted-artifact", byteLength: new TextEncoder().encode(rawContent).length, rawContent,
    contentHash: sha256Digest(rawContent), provenance: { sourceId: "hal", sourceRevision: assessmentActionDigest(action), sourcePath: null,
      acquisitionMethod: "field-command-execution", capturedAt: null, ingestedAt: FIELD_NOW, derivationLinks: [], relationships: [] } } as EvidenceRecord;
}

test("a survey command needs a worker digest and a line without control characters", () => {
  expect(parseShellParameters({ command: "nmap -sV target.example", environmentDigest: WORKER })).toEqual({ command: "nmap -sV target.example", environmentDigest: WORKER });
  // Newlines and tabs stay allowed: a loop or a here-document is one line of input to the model.
  expect(parseShellParameters({ command: "for p in /a /b; do\n  curl -s $p\ndone", environmentDigest: WORKER }).command).toContain("curl -s $p");
  for (const command of ["", "   ", "a".repeat(16385), "curl x\u0000y", "curl x\u001b[31my"]) {
    expect(() => parseShellParameters({ command, environmentDigest: WORKER })).toThrow("A shell command is one to sixteen thousand characters");
  }
  expect(() => parseShellParameters({ command: "true", environmentDigest: "sha256:short" })).toThrow();
  expect(() => parseShellParameters({ command: "true", environmentDigest: WORKER, timeoutMs: 1000 })).toThrow();
});

test("a survey command is authorized only for the pinned worker of its phase and is reserved, run twice at most, and committed with a matching result", () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const t = ready(store);
    const command = shellAction(t, LINE, { actionId: "c1" });
    const decision = gate(t, command);
    expect(decision.allowed).toBe(true);
    expect(decision.audit.action).toBe("assessment:shell.run");
    expect(decision.audit.decision).toBe("allow");

    // Another worker's digest is refused by the capability gate; so is an operator proposing the line.
    const foreign = parseAssessmentAction({ ...command, actionId: "foreign", parameters: { command: LINE, environmentDigest: sha256Digest("other-worker") } });
    expect(gate(t, foreign).reasonCode).toBe("assessment-shell-pin-mismatch");
    // Only the survey's reasoner proposes a line; the operator actor is refused by the general actor rule.
    expect(gate(t, command, t.supervisor, { role: "operator", id: "operator" }).reasonCode).toBe("assessment-actor-denied");

    const receipt = store.engagements.reserveAction("m", "e", command, decision, RESERVATION, FIELD_NOW, TOKEN);
    expect(receipt.status).toBe("reserved");
    store.engagements.commitShellEvidence("m", "e", "c1", result(t, command), FIELD_NOW, persist(store), true, TOKEN);

    // The same line may run a second time in the same run: a later observation can deserve it.
    const again = shellAction(t, LINE, { actionId: "c2" });
    store.engagements.reserveAction("m", "e", again, gate(t, again), RESERVATION, FIELD_NOW, TOKEN);
    const failed = result(t, again, { status: "failed", exitCode: 7 });
    store.engagements.commitShellEvidence("m", "e", "c2", failed, FIELD_NOW, persist(store), false, TOKEN);
    const receipts = store.engagements.listActions("m", "e");
    expect(receipts.map(item => [item.action.actionId, item.status])).toEqual([["c1", "succeeded"], ["c2", "failed"]]);
    // The line itself is pinned in the receipt.
    expect((receipts[0]!.action.parameters as { command: string }).command).toBe(LINE);
    expect(receipts[1]!.reason).toBe("Shell command execution was unsuccessful.");

    const third = shellAction(t, LINE, { actionId: "c3" });
    expect(() => store.engagements.reserveAction("m", "e", third, gate(t, third), RESERVATION, FIELD_NOW, TOKEN)).toThrow(`already been attempted ${FIELD_WEB_MAX_ATTEMPTS} times`);
    // A different line is a different command.
    const other = shellAction(t, "curl -s " + FIELD_ORIGIN + "/robots.txt", { actionId: "c4" });
    expect(store.engagements.reserveAction("m", "e", other, gate(t, other), RESERVATION, FIELD_NOW, TOKEN).status).toBe("reserved");
    // A short reservation, or one without the loop lease, does not cover a command.
    const short = shellAction(t, "true", { actionId: "c5" });
    expect(() => store.engagements.reserveAction("m", "e", short, gate(t, short), 4095, FIELD_NOW, TOKEN)).toThrow("Shell reservation does not cover");
  } finally { store.close(); }
});

test("a command result that describes another line or worker, or an unclean exit, is refused", () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const t = ready(store);
    const command = shellAction(t, LINE);
    store.engagements.reserveAction("m", "e", command, gate(t, command), RESERVATION, FIELD_NOW, TOKEN);
    const persistEvidence = persist(store);
    expect(() => store.engagements.commitShellEvidence("m", "e", command.actionId, result(t, command, { command: "rm -rf /" }), FIELD_NOW, persistEvidence, true, TOKEN))
      .toThrow("Field command result does not match the authorized reservation.");
    expect(() => store.engagements.commitShellEvidence("m", "e", command.actionId, result(t, command, { exitCode: 3 }), FIELD_NOW, persistEvidence, true, TOKEN))
      .toThrow("Field command result does not match the authorized reservation.");
    // The reservation survives a refused result and still accepts the true one.
    store.engagements.commitShellEvidence("m", "e", command.actionId, result(t, command), FIELD_NOW, persistEvidence, true, TOKEN);
    expect(store.engagements.listActions("m", "e")[0]!.status).toBe("succeeded");
  } finally { store.close(); }
});

test("a policy that forbids what a command could do refuses the command as a whole", () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const t = ready(store);
    const base = t.supervisor.getPolicy();
    const strict = new ChandraSupervisor({ ...base, forbiddenCapabilities: [...base.forbiddenCapabilities, "exploit.exec"] });
    const command = shellAction(t, "nuclei -u " + FIELD_ORIGIN);
    const decision = gate(t, command, strict);
    expect(decision.allowed).toBe(false);
    expect(decision.reasonCode).toBe("assessment-shell-policy-denied");
    expect(decision.reason).toContain("exploit.exec");
    expect(() => store.engagements.reserveAction("m", "e", command, decision, RESERVATION, FIELD_NOW, TOKEN)).toThrow();
    // The survey's own policy admits the line: what a command implies is not forbidden there.
    expect(t.supervisor.getPolicy().forbiddenCapabilities).toEqual(["advisory.fetch", "inventory.live", "network.scan", "credential.collect"]);
    expect(gate(t, command).allowed).toBe(true);
  } finally { store.close(); }
});
