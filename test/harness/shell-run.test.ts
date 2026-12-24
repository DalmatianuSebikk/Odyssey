import { expect, test } from "bun:test";
import { sha256Digest, type Sha256Digest } from "../../src/contracts/index.ts";
import { FIELD_WEB_JOB_OUTPUT_BYTES, FIELD_WEB_JOB_RESERVATION_BYTES, FIELD_WEB_WORKER_RATE_PER_MINUTE_PER_ORIGIN } from "../../src/contracts/field-web.ts";
import { createDefaultDomainRegistry } from "../../src/discovery/index.ts";
import type { PythonWorker, PythonWorkerJob } from "../../src/execution/python-worker.ts";
import { REVIEWED_TOOL_WORKER_CHECKS } from "../../src/execution/tool-registry.ts";
import { EngagementDesk } from "../../src/harness/engagement-desk.ts";
import type { HalDomainReasoningRequest } from "../../src/hal/index.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { FIELD_ORIGIN } from "../helpers/field-engagement.ts";
import { FIELD_SCRIPT_SOURCE, fieldChoice, fieldCommand, fieldDone, fieldFactory, fieldMenuChoice, recordingOriginalStore, fakeFieldWebTransport, scriptedFieldModel, type FieldMenu, type FieldScript } from "../helpers/field-rig.ts";
import type { HalAssessmentChoice } from "../../src/hal/types.ts";

const WORKER = sha256Digest("field-worker");
const LINE = `curl -s -o /dev/null -w '%{http_code}' ${FIELD_ORIGIN}/`;
const INPUT = { missionId: "field-shell", operator: "Operator", objective: "Survey the origin.", fieldWeb: [FIELD_ORIGIN],
  authorization: "Operator started this field mission.", localModel: "test-model" } as const;
/** The root of the origin, read by Odyssey's own fetch. */
const ROOT = (menu: FieldMenu): HalAssessmentChoice => menu.choices.find(choice => choice.capabilityId === "web.inspect")!;
/** How a survey finishes after its commands: one page, one isolated analysis of it, then done. */
const FINISH = [fieldMenuChoice(ROOT, { reason: "Read the origin." }),
  fieldMenuChoice(fieldChoice("create"), { source: FIELD_SCRIPT_SOURCE, reason: "Count the observed status." }),
  fieldMenuChoice(fieldChoice("run-1"), { reason: "Analyse the committed acquisitions." }), fieldDone] as const;

/** A reviewed worker; `checks` may add the egress qualification. */
function workerWith(execute: PythonWorker["execute"], checks: Record<string, boolean> = {}): PythonWorker {
  return { qualification: { schemaVersion: "python-worker-v1", imageId: WORKER, runtimeDigest: WORKER, environmentDigest: WORKER,
    qualifiedAt: "2026-12-23T10:00:00.000Z", pythonVersion: "3.12.0", checks: { ...Object.fromEntries(REVIEWED_TOOL_WORKER_CHECKS.map(key => [key, true])), ...checks } }, execute };
}

/** A survey on a scripted model, with a fake target and a recording worker. */
function rig(scripts: readonly FieldScript[], worker: PythonWorker) {
  const store = new MonolithStore({ dbPath: ":memory:" });
  const { transport, fetches } = fakeFieldWebTransport();
  const { store: originalStore } = recordingOriginalStore();
  const seen: HalDomainReasoningRequest[] = [];
  const jobs: PythonWorkerJob[] = [];
  const desk = new EngagementDesk(store, createDefaultDomainRegistry(), undefined, undefined, undefined, undefined, () => scriptedFieldModel(scripts, seen).hal,
    undefined, undefined, undefined, undefined, { originalStore, acquirer: fieldFactory(transport), worker: { ...worker,
      async execute(job, signal, authorized) { jobs.push(job); return worker.execute(job, signal, authorized); } } });
  return { store, desk, fetches, seen, jobs };
}

const SUCCEEDED = (stdout: string): ReturnType<PythonWorker["execute"]> =>
  Promise.resolve({ status: "succeeded", stdout, stderr: "", exitCode: 0, durationMs: 1, cleanupVerified: true });
const commands = (jobs: readonly PythonWorkerJob[]) => jobs.filter(job => job.command !== undefined);
const stateOf = (request: HalDomainReasoningRequest) => JSON.parse(request.assessmentStep!.state) as { python?: { commands?: { last: Record<string, unknown> | null } } };

test("a survey runs the model's shell line inside the pinned worker and shows the result to the next step and the report", async () => {
  const { store, desk, fetches, seen, jobs } = rig([fieldCommand(LINE), ...FINISH], workerWith(() => SUCCEEDED("200\n")));
  try {
    await desk.createField(INPUT);
    const status = await desk.advance(INPUT.missionId, "field");
    const runId = status.runs.at(-1)!.runId;
    expect(status.runs.at(-1)?.state).toBe("completed");
    // The command choice stands first in the menu.
    expect(seen[0]!.assessmentStep!.menu!.choices[0]).toMatchObject({ id: "command", capabilityId: "shell.run", parameters: { command: "", environmentDigest: WORKER } });
    expect(seen[0]!.allowedCapabilities).toContain("shell.run");

    // One command job, then the analysis that finishes the survey.
    expect(commands(jobs)).toHaveLength(1);
    const job = commands(jobs)[0]!;
    expect(job.command).toBe(LINE);
    expect(job.source).toBe("");
    expect(job.scriptDigest).toBe(sha256Digest(LINE));
    expect(job.sourceDigest).toBe(sha256Digest(""));
    expect(job.inputs).toEqual([]);
    expect(job.maxOutputBytes).toBe(FIELD_WEB_JOB_OUTPUT_BYTES);
    expect(job.timeoutMs).toBeGreaterThan(60000);
    // This worker is not qualified for egress, so the job gets no network at all.
    expect(job.egress).toBeUndefined();
    // The line needed no request of Odyssey's own; the one fetch belongs to the analysis that follows it.
    expect(fetches).toEqual([FIELD_ORIGIN + "/"]);

    const evidence = store.listEvidence(INPUT.missionId, runId).filter(item => item.artifactKind === "field-command-result");
    expect(evidence).toHaveLength(1);
    expect(evidence[0]!.provenance.acquisitionMethod).toBe("field-command-execution");
    expect(JSON.parse(evidence[0]!.rawContent)).toMatchObject({ command: LINE, status: "succeeded", exitCode: 0, stdout: "200\n", environmentDigest: WORKER, cleanupVerified: true });
    const audits = store.listAudit(INPUT.missionId).filter(row => row.action === "assessment:shell.run");
    expect(audits.map(row => row.decision)).toEqual(["allow"]);
    expect(store.engagements.listActions(INPUT.missionId, "field")[0]!.reservedBytes).toBe(FIELD_WEB_JOB_RESERVATION_BYTES);

    // The next step sees what ran.
    expect(stateOf(seen[1]!).python!.commands!.last).toMatchObject({ command: LINE, status: "succeeded", exitCode: 0, stdout: "200\n" });
    // And so does the report.
    expect(status.fieldReport?.commands).toMatchObject([{ command: LINE, status: "succeeded", exitCode: 0, output: "200" }]);
    expect(status.fieldReportPreview).toContain("## Commands");
  } finally { store.close(); }
});

test("a survey qualified for egress runs its commands through the allowlist proxy with the scope's rules", async () => {
  const { store, desk, jobs } = rig([fieldCommand(LINE), ...FINISH], workerWith(() => SUCCEEDED("200\n"), { egressProxy: true }));
  try {
    await desk.createField(INPUT);
    const status = await desk.advance(INPUT.missionId, "field");
    expect(status.runs.at(-1)?.state).toBe("completed");
    expect(commands(jobs)[0]!.egress).toEqual({ origins: [FIELD_ORIGIN], methods: ["*"], excludePaths: [], requestsPerMinutePerOrigin: FIELD_WEB_WORKER_RATE_PER_MINUTE_PER_ORIGIN, packageSources: true });
    expect(store.listAudit(INPUT.missionId).filter(row => row.action === "egress:worker.http")).toHaveLength(0); // the recording worker reports no proxied requests
  } finally { store.close(); }
});

test("the same line runs twice at most in one survey and a refused third run never reaches the worker", async () => {
  const { store, desk, jobs } = rig([fieldCommand(LINE), fieldCommand(LINE), fieldCommand(LINE), ...FINISH], workerWith(() => SUCCEEDED("200\n")));
  try {
    await desk.createField(INPUT);
    const status = await desk.advance(INPUT.missionId, "field");
    expect(commands(jobs)).toHaveLength(2);
    expect(status.runs.at(-1)?.state).toBe("completed");
    const steps = store.engagements.listSteps(INPUT.missionId, status.runs.at(-1)!.runId);
    expect(steps.map(step => step.status)).toEqual(["completed", "completed", "failed", "completed", "completed", "completed", "completed"]);
    expect(steps[2]!.reason).toContain("already been attempted 2 times");
    expect(store.listAudit(INPUT.missionId).filter(row => row.reasonCode === "field-shell-reservation-denied")).toHaveLength(1);
  } finally { store.close(); }
});

test("a line proposed against another worker is refused before any job runs", async () => {
  const foreign: FieldScript = request => {
    const choice = request.assessmentStep!.menu!.choices.find(item => item.id === "command")!;
    return { ...fieldDone(request, "x"), assessmentIntent: "continue", assessmentRationale: "Run a tool.",
      capabilityProposals: [{ proposalId: "proposal-1", capabilityId: "shell.run", missionId: request.missionId, runId: request.runId, rationale: "Run a tool.",
        parameters: { ...choice.parameters, environmentDigest: sha256Digest("another-worker") as Sha256Digest, command: LINE } }] };
  };
  const { store, desk, jobs } = rig([foreign, ...FINISH], workerWith(() => SUCCEEDED("200\n")));
  try {
    await desk.createField(INPUT);
    const status = await desk.advance(INPUT.missionId, "field");
    expect(commands(jobs)).toHaveLength(0);
    const steps = store.engagements.listSteps(INPUT.missionId, status.runs.at(-1)!.runId);
    expect(steps[0]!.status).toBe("failed");
    expect(steps[0]!.reason).toContain("pinned qualified worker");
  } finally { store.close(); }
});
