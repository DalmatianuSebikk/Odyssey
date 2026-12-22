import { expect, test } from "bun:test";
import { assessmentActionDigest } from "../../src/contracts/assessment-action.ts";
import type { AssessmentPlanRevision, EngagementRevision, EvidenceRecord } from "../../src/contracts/index.ts";
import { FIELD_WEB_EVIDENCE_MAX_BYTES } from "../../src/contracts/field-web.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import type { AssessmentActionReceipt, AssessmentConcern, AssessmentStepRecord } from "../../src/monolith/engagement.ts";
import { FIELD_NOW, FIELD_ORIGIN, fieldAcquisition, fieldAction, fieldEvidence, setupFieldEngagement } from "../helpers/field-engagement.ts";
import { FIELD_WEB_REPORT_LIMITATIONS, projectFieldWebReport, renderFieldWebReport } from "../../src/views/field-web-report.ts";

function fieldSetup() {
  const store = new MonolithStore({ dbPath: ":memory:" });
  const value = setupFieldEngagement(store);
  store.close();
  return value;
}

const receipt = (action: AssessmentActionReceipt["action"], status: AssessmentActionReceipt["status"], evidenceId: string | null): AssessmentActionReceipt =>
  ({ action, actionDigest: assessmentActionDigest(action), approvalId: "approval", reservedBytes: FIELD_WEB_EVIDENCE_MAX_BYTES, reservedAt: FIELD_NOW,
    status, evidenceId, completedAt: FIELD_NOW, reason: null });

const concern = (planDigest: AssessmentPlanRevision["digest"], state: AssessmentConcern["state"]): AssessmentConcern =>
  ({ concernId: "concern-review", missionId: "m", engagementId: "e", runId: "r", step: 2, planDigest, kind: "review",
    message: "The login form posts without a visible CSRF token.", state, recordedAt: FIELD_NOW, resolvedAt: null, resolvedBy: null });

/** The step a review concern belongs to; only a `seek-review` step was raised by the model. */
const reviewStep = (intent: AssessmentStepRecord["intent"]): AssessmentStepRecord =>
  ({ missionId: "m", engagementId: "e", runId: "r", sequence: 2, phaseId: "surface", recordedAt: FIELD_NOW, status: "awaiting-approval", intent,
    rationale: "Review requested.", actorId: "hal-a", proposal: null, action: null, finishedAt: null, reason: null });

test("failed deterministic checks and model review requests become ranked findings; passed checks do not", () => {
  const setup = fieldSetup();
  const { engagement, plan } = setup;
  const root = fieldAction(setup, { actionId: "root" });
  const acquisition = fieldAcquisition({ checks: [
    { id: "hsts", status: "pass", detail: "HSTS is present." },
    { id: "x-content-type-options", status: "fail", detail: "X-Content-Type-Options is absent." },
    { id: "tls-trust", status: "fail", detail: "The certificate chain is not trusted." },
  ] });
  const evidence = fieldEvidence(setup, root, acquisition, { evidenceId: "ev-root" });
  const input = { engagement, plan, run: { runId: "r", state: "completed" }, actions: [receipt(root, "succeeded", "ev-root")], evidence: [evidence],
    concerns: [concern(plan.digest, "open")], steps: [reviewStep("seek-review")] };

  const report = projectFieldWebReport(input);
  // Unassessed review requests sit with the serious items: nothing has ruled them out yet.
  expect(report.findings.map(finding => finding.severity + " " + finding.title)).toEqual([
    "high TLS certificate is not trusted",
    "unassessed Model review request",
    "low X-Content-Type-Options is missing",
  ]);
  expect(report.findings.map(finding => finding.status)).toEqual(["observed", "raised", "observed"]);
  expect(report.findings[0]!.detail).toBe("The certificate chain is not trusted.");
  expect(report.findings[0]!.origin === FIELD_ORIGIN && report.findings[0]!.path === "/" && report.findings[2]!.evidenceId === "ev-root").toBe(true);
  expect(report.findings[1]!.origin).toBeNull();
  expect(report.reviewRequests).toEqual([{ concernId: "concern-review", step: 2, state: "open", message: "The login form posts without a visible CSRF token.", origin: "model" }]);
  expect(report.requests).toEqual({ attempted: 1, observed: 1, failed: 0, outcomeUnknown: 0, responseBytes: acquisition.bodyBytes, sensitiveExposures: 0 });
  expect(report.observations).toEqual([{ origin: FIELD_ORIGIN, path: "/", method: "GET", operation: "web.fetch", outcome: "observed", status: 200,
    title: "Target", failedChecks: ["tls-trust", "x-content-type-options"], evidenceId: "ev-root" }]);
  expect(report.scope).toEqual({ origins: [FIELD_ORIGIN], excludePaths: [], respectRobots: true });
  expect(report.limitations).toEqual(FIELD_WEB_REPORT_LIMITATIONS);
  expect(projectFieldWebReport(input).digest).toBe(report.digest);
  expect(projectFieldWebReport({ ...input, concerns: [] }).digest).not.toBe(report.digest);
  expect(projectFieldWebReport({ ...input, concerns: [concern(plan.digest, "resolved")] }).findings[1]!.status).toBe("reviewed");
  // The same concern on a step where the model did not ask for review was raised by Odyssey itself: listed, not repeated as a finding.
  const hostRaised = projectFieldWebReport({ ...input, steps: [reviewStep("continue")] });
  expect(hostRaised.reviewRequests.map(request => request.origin)).toEqual(["host"]);
  expect(hostRaised.findings.map(finding => finding.title)).toEqual(["TLS certificate is not trusted", "X-Content-Type-Options is missing"]);
});

test("the markdown report states scope, findings, observations and limitations without claiming confirmation", () => {
  const setup = fieldSetup();
  const { engagement, plan } = setup;
  const root = fieldAction(setup, { actionId: "root" });
  const evidence = fieldEvidence(setup, root, fieldAcquisition(), { evidenceId: "ev-root" });
  const report = projectFieldWebReport({ engagement, plan, run: { runId: "r", state: "suspended" }, actions: [receipt(root, "succeeded", "ev-root")],
    evidence: [evidence], concerns: [concern(plan.digest, "open")], steps: [reviewStep("seek-review")] });
  const text = renderFieldWebReport(report);
  expect(text).toContain("- Step 2 (raised by the model): The login form posts without a visible CSRF token.");
  expect(renderFieldWebReport(projectFieldWebReport({ engagement, plan, run: { runId: "r", state: "suspended" }, actions: [receipt(root, "succeeded", "ev-root")],
    evidence: [evidence], concerns: [concern(plan.digest, "open")], steps: [reviewStep("continue")] })))
    .toContain("- Step 2 (raised by Odyssey): The login form posts without a visible CSRF token.");
  expect(text).toContain("# Field web assessment report");
  expect(text).toContain(FIELD_ORIGIN);
  expect(text).toContain("(suspended)");
  expect(text).toContain("## Open review requests");
  expect(text).toContain("### Unassessed");
  expect(text).toContain("**Model review request** [raised]: The login form posts without a visible CSRF token.");
  expect(text).toContain("| `/` | GET | observed | 200 | — |");
  expect(text).toContain(FIELD_WEB_REPORT_LIMITATIONS[0]!);
  expect(text).toContain("Report digest: `" + report.digest + "`");
});

test("an origin that never answers after its retries is reported as information, with no response-derived finding", () => {
  const setup = fieldSetup();
  const { engagement, plan } = setup;
  const root = fieldAction(setup, { actionId: "root" });
  const report = projectFieldWebReport({ engagement, plan, run: { runId: "r", state: "partial" }, evidence: [], concerns: [], steps: [],
    actions: [receipt(root, "failed", null), receipt({ ...root, actionId: "root-retry" }, "failed", null), receipt({ ...root, actionId: "root-unknown" }, "outcome-unknown", null)] });
  expect(report.findings.map(finding => finding.severity + " " + finding.title + " " + finding.origin + finding.path)).toEqual(["info Target did not answer " + FIELD_ORIGIN + "/"]);
  expect(report.requests).toEqual({ attempted: 3, observed: 0, failed: 2, outcomeUnknown: 1, responseBytes: 0, sensitiveExposures: 0 });
  expect(report.observations).toEqual([]);
  expect(renderFieldWebReport(report)).toContain("Target did not answer");

  // One failed attempt alone is not reported, and evidence from another run of the mission is not part of this report.
  const evidence: EvidenceRecord = { ...fieldEvidence(setup, root, fieldAcquisition(), { evidenceId: "ev-late" }), runId: "other-run" };
  const single = projectFieldWebReport({ engagement, plan, run: { runId: "r", state: "running" }, evidence: [evidence], concerns: [], steps: [], actions: [receipt(root, "failed", null)] });
  expect(single.findings).toEqual([]);
  expect(single.observations).toEqual([]);
  expect(single.requests).toEqual({ attempted: 1, observed: 0, failed: 1, outcomeUnknown: 0, responseBytes: 0, sensitiveExposures: 0 });
});
