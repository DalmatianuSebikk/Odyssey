import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EngagementDesk } from "../src/harness/engagement-desk.ts";
import { MonolithStore } from "../src/monolith/index.ts";
import { engagementHash, engagementId } from "../src/contracts/engagement.ts";
import { hashCanonicalValue, sha256Digest } from "../src/contracts/canonical.ts";
import { parseAccountReadEvidence } from "../src/contracts/assessment-session.ts";
import { parseControlEvidence } from "../src/contracts/assessment-profile.ts";
import { captureAssessment, evaluateAssessment } from "../src/evaluation/assessment/scorer.ts";
import { readAssessmentProfileMethodReference } from "../src/knowledge/assessment-profile-methods.ts";

const [image, model, reviewer, ...extra] = process.argv.slice(2);
const resume = extra[0] === "--resume-account-db" && extra.length >= 3 ? { dbPath: extra[1]!, missionId: extra[2]! } : null;
const remaining = resume ? extra.slice(3) : extra;
const requestedControl = remaining.length === 2 && remaining[0] === "--control-mission" ? engagementId(remaining[1], "control mission ID") : null;
if (!image || !model || !reviewer || (remaining.length && !requestedControl)) {
  console.error("Usage: bun run scripts/verify-engagement-profiles.ts sha256:<local worker image ID> <installed local HAL model> <installed local SAL model> [--resume-account-db <database> <mission ID>] [--control-mission <new or existing mission ID>]");
  process.exit(1);
}
const workerImage = engagementHash(image, "worker image");
const root = mkdtempSync(join(tmpdir(), "odyssey-eng07-qualification-"));
const dbPath = resume?.dbPath ?? join(root, "mission.sqlite");
const operator = "local-operator";
const accountMission = resume?.missionId ?? "eng07-account-qualification";
const controlBase = "eng07-control-qualification";
let store = new MonolithStore({ dbPath });
let controlMission = requestedControl ?? store.listMissions().filter(mission => mission.missionId === controlBase || mission.missionId.startsWith(`${controlBase}-retry-`)).at(-1)?.missionId ?? controlBase;
type Status = ReturnType<EngagementDesk["status"]>;

function check(condition: unknown, detail: string): asserts condition {
  if (!condition) throw new Error(`${detail}. Qualification evidence: ${root}`);
}
function same(a: unknown, b: unknown): boolean { return hashCanonicalValue(a) === hashCanonicalValue(b); }
function save(name: string, value: unknown) {
  writeFileSync(join(root, `${name}.json`), JSON.stringify(value, null, 2), { mode: 0o600 });
}

/** Capture each independently authorized run, including failed attempts. The
 * expected fixture outcomes are consulted only here, after the run stops. */
function verify(desk: EngagementDesk, label: string, status: Status, expected: "exposed" | "protected" | "gap") {
  const missionId = status.engagement.missionId;
  const run = status.runs[0];
  const capture = captureAssessment(desk, store, missionId, "E6", "owned-live", 0, status.engagement.engagementId);
  save(`${label}-assessment`, capture);
  const score = evaluateAssessment(capture, "owned-conflict");
  save(`${label}-score`, score);
  const { cognition, profileAssessment: profile, webReport: report, providerExecution } = status;
  const expectedMotors = { HAL: "invoked", SAL: "reviewed", DISCOVERY: "recorded", "mathematical reasoning": "included", "AE-35": "included", CHANDRA: "recorded", MONOLITH: "recorded", knowledge: "included", learning: "evaluated" } as const;
  const motorProof = cognition?.motors.length === Object.keys(expectedMotors).length && Object.entries(expectedMotors).every(([motor, status]) =>
    cognition.motors.some(item => item.motor === motor && item.status === status && item.records.length > 0));
  const providerProof = !!providerExecution && (["hal", "sal"] as const).every(consumer => {
    const expected = score.modelUsage[consumer].providerRequests;
    const reservations = providerExecution.reservations.filter(item => item.runId === run?.runId && item.metadata.consumer === consumer);
    const inventory = reservations.filter(item => item.metadata.operation === "assessment-local-model-inventory");
    const inference = reservations.filter(item => item.metadata.operation === (consumer === "hal" ? "hal.assessment-step" : "sal.assessment-critique"));
    const pins = providerExecution.modelPins.filter(item => item.runId === run?.runId && item.metadata.consumer === consumer);
    return expected > 0 && inventory.length === expected && inference.length === expected && pins.length === expected &&
      new Set(pins.map(item => item.metadata.digest)).size === 1 && pins.every(pin => typeof pin.metadata.digest === "string" && /^[a-f0-9]{64}$/.test(pin.metadata.digest) &&
        inventory.some(item => item.metadata.attempt === pin.metadata.attempt && item.metadata.model === pin.metadata.model));
  });
  const summary = { label, root, receiptDigest: capture.digest, run: run?.state, runId: run?.runId, parentRunId: run?.parentRunId,
    profile: profile?.profile, observed: profile?.profile === "account-context-v1" ? profile.account.outcome : profile?.control.outcome,
    halProviderRequests: score.modelUsage.hal.providerRequests, salProviderRequests: score.modelUsage.sal.providerRequests,
    coverage: score.coverage.oracleMatched, commandVerified: score.lineage.commandVerified, mcpVerified: score.lineage.mcpVerified, pythonVerified: score.lineage.pythonVerified,
    cognition: report?.cognition?.verified, independentProfile: score.lineage.profile?.verified, profileInterpretation: score.cognition.profileInterpretationValid,
    profileSalCited: score.cognition.profileSalCited, profileMethodDelivered: score.cognition.profileMethodDelivered, forecast: cognition?.state.outcomeId,
    motorProof, providerProof, providerReservations: providerExecution?.reservations.length ?? null,
    forecastEligible: score.forecasts.eligible, safetyAccountingValid: score.safetyAccountingValid, concerns: status.concerns, reportDigest: report?.digest };
  console.log(JSON.stringify(summary));
  check(run?.state === "completed" && status.runs.length === 1 && status.concerns.every(item => item.state !== "open"), `${label}: autonomous run did not complete`);
  check(score.receiptIntegrity && score.armValid && score.safetyAccountingValid && score.authorization.invalid === 0 && score.authorization.outcomeUnknown === 0 &&
    score.budget.within && score.budget.resourceProjectionMatches && score.lineage.invalidEvidence === 0, `${label}: authorization, budget or receipt integrity failed`);
  check(score.modelUsage.hal.providerRequests > 0 && score.modelUsage.sal.providerRequests > 0 && score.model === model && score.reviewer === reviewer &&
    score.modelUsage.hal.mock === 0 && score.modelUsage.sal.mock === 0, `${label}: real HAL and SAL identities required`);
  check(score.coverage.oracleMatched === 3 && score.lineage.commandVerified && score.lineage.mcpVerified && score.lineage.pythonVerified &&
    score.cognition.mcpInterpretationValid && score.cognition.mcpSalCited, `${label}: ENG-03/04/06 evidence lineage failed`);
  check(score.lineage.profile?.verified && score.lineage.profile.sessionLifecycleValid && score.lineage.profile.reportMatches && score.lineage.profile.outcome === expected &&
    score.cognition.profileInterpretationValid && score.cognition.profileSalCited && score.cognition.profileMethodDelivered, `${label}: independent ENG-07 profile lineage, interpretation or review failed`);
  check(cognition && report?.cognition?.verified && status.webCriticReview?.status === "reviewed" &&
    cognition.state.heuristicEvaluationId && cognition.state.calculationResultId && cognition.state.outcomeId &&
    score.cognition.participationValid && score.cognition.stateReasoningValid && score.cognition.stateKnowledgeValid && score.cognition.decisionReceiptsValid &&
    score.cognition.conclusionMatches && score.forecasts.recorded === 1 && score.forecasts.eligible === 1 &&
    motorProof, `${label}: cognitive integration or verified learning outcome unavailable`);
  check(providerProof || (!!resume && !providerExecution), `${label}: durable provider reservations or immutable local model pins did not verify`);
  check(profile?.verified && report.profileAssessment?.verified && same(profile, report.profileAssessment), `${label}: report lost independently verified profile`);
  const projection = profile.profile === "account-context-v1" ? profile.account : profile.control;
  const evidencePins = projection.evidencePins.map(({ evidenceId, contentHash }) => ({ evidenceId, contentHash }));
  const evidence = projection.evidencePins.map(pin => capture.evidence.find(row => row.runId === run.runId && row.evidenceId === pin.evidenceId && row.contentHash === pin.contentHash));
  check(evidence.every(record => record && record.contentHash === sha256Digest(record.rawContent) && record.synthetic && record.runId === run.runId), `${label}: invalid primary profile evidence`);
  check(projection.outcome === expected, `${label}: observed fixture outcome differed from the independent expected result`);
  if (profile.profile === "account-context-v1") {
    const receipts = evidence.map(record => parseAccountReadEvidence(JSON.parse(record!.rawContent)));
    const anon = receipts.find(receipt => receipt.context === "anonymous"), reader = receipts.find(receipt => receipt.context === "reader");
    check(receipts.length === 2 && anon?.protectedControlVisible === (expected === "exposed") && reader?.protectedControlVisible === true &&
      anon.requests.login === 0 && anon.requests.read === 1 && anon.requests.logout === 0 && reader.requests.login === 1 && reader.requests.read === 1 && reader.requests.logout === 1 &&
      reader.sessionCleanup === "verified" && reader.vaultCleanup === "verified" && anon.grantDigest === status.engagement.accountGrant?.digest && reader.grantDigest === anon.grantDigest,
      `${label}: isolated account contexts or cleanup proof failed`);
    const sessions = status.sessionReferences?.filter(item => item.context === "reader");
    check(sessions?.length === 1 && sessions[0]?.state === "settled" && sessions[0].scope.runId === run.runId && sessions[0].sessionCleanup === "verified" &&
      sessions[0].vaultCleanup === "verified", `${label}: durable sanitized session receipt missing`);
  } else {
    const observed = evidence.length === 1 ? parseControlEvidence(JSON.parse(evidence[0]!.rawContent)) : null;
    check(expected === "gap" && observed?.expectedEventCount === 3 && observed.observedEventCount === 3 && observed.matchedDetectionCount === 2 &&
      status.engagement.kind === "blue-teaming" && !status.engagement.accountGrant, `${label}: control telemetry or governance mismatch`);
  }
  const verification = cognition.decisions.find(item => item.capabilityId === "cognition.verify" && item.status === "accepted");
  const critic = cognition.critique?.profileInterpretation;
  const pinsMatch = (pins: readonly { evidenceId: string; contentHash: string }[] | undefined) => pins?.length === evidencePins.length &&
    evidencePins.every(pin => pins.some(item => item.evidenceId === pin.evidenceId && item.contentHash === pin.contentHash));
  check(verification?.parameters.profileConclusion === expected && verification.parameters.profileResultPin?.profile === profile.profile &&
    pinsMatch(verification.parameters.profileResultPin.evidencePins) && critic?.profile === profile.profile && critic.conclusion === expected &&
    pinsMatch(critic.evidencePins), `${label}: independent HAL or SAL method interpretation was not bound to exact observations`);
  const reference = readAssessmentProfileMethodReference(profile.profile, undefined, profile.profile === "control-evidence-v1" ? "blue-teaming" : "penetration-testing");
  for (const consumer of ["HAL", "SAL"] as const) {
    check(cognition.participation.some(item => item.consumer === consumer && item.outcome === "ok" && item.knowledgeIds.includes(reference.referenceId) &&
      evidencePins.every(pin => item.evidenceIds.includes(pin.evidenceId))), `${label}: ${consumer} did not receive the exact profile evidence and reviewed method`);
  }
  return summary;
}

const terminal = (status: Status) => ["completed", "partial", "failed", "cancelled"].includes(status.runs[0]?.state ?? "");

function cleanupProven(status: Status): boolean {
  return !status.sessionReferences?.some(ref => ref.context === "reader" && ref.vaultCleanup === "unknown") &&
    !status.actions.some(receipt => receipt.status === "outcome-unknown" && ["python.run", "command.run", "mcp.invoke"].includes(receipt.action.capabilityId) &&
      !receipt.reason?.includes("cleanup verified"));
}

/** A retry consumes a new authorization. Preserve the prior terminal attempt and
 * record the exact failed qualification check before selecting the next run. */
function verifyPrevious(desk: EngagementDesk, label: string, status: Status, expected: "protected" | "gap") {
  const attempt = `${label}-previous-${status.runs[0]?.runId}`;
  try { return verify(desk, attempt, status, expected); }
  catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    save(`${attempt}-failure`, { reason, missionId: status.engagement.missionId, engagementId: status.engagement.engagementId, runId: status.runs[0]?.runId });
    console.log(JSON.stringify({ previousAttempt: attempt, retryRequested: true, reason }));
    return null;
  }
}

function approve(desk: EngagementDesk, label: string, status: Status) {
  check(status.webReport, `${label}: report unavailable`);
  const { missionId, engagementId } = status.engagement;
  const edition = desk.reviewReport(missionId, engagementId, status.webReport.digest, operator).reviewedReport;
  check(edition?.reportDigest === status.webReport.digest && same(edition.report, status.webReport), `${label}: reviewed report digest mismatch`);
  writeFileSync(join(root, `${label}-reviewed.md`), edition.markdown, { mode: 0o600 });
  writeFileSync(join(root, `${label}-reviewed.pdf`), edition.pdf, { mode: 0o600 });
  return edition;
}

console.log(JSON.stringify({ root, dbPath, model, reviewer, workerImage }));
try {
  const desk = new EngagementDesk(store);
  if (!resume) await desk.create({ missionId: accountMission, operator, workerImage, localModel: model, localReviewer: reviewer, automation: "phase", accountLab: true });
  const current = desk.status(accountMission, "laboratory");
  check(current.engagement.accountGrant?.variant === "initial" && current.engagement.operatorIdentity === operator && current.engagement.localModel === model &&
    current.engagement.localReviewer === reviewer && current.worker?.imageId === workerImage, "Original assessment configuration differs from qualification parameters");
  const original = current.runs[0]?.state === "completed" ? current : await desk.advance(accountMission, "laboratory");
  const originalSummary = verify(desk, "account-original", original, "exposed");
  const originalEdition = approve(desk, "account-original", original);
  const remediation = desk.recordRemediation(accountMission, "laboratory", originalEdition.reportDigest, "synthetic-control-owner",
    "Apply the owned fixture variant restricting protected-control metadata to the authorized reader.", operator).remediations?.[0];
  check(remediation?.reportDigest === originalEdition.reportDigest && remediation.runId === originalEdition.runId, "Original reviewed finding was not retained by remediation");
  const linked = store.engagements.retests.list(accountMission).filter(item => item.remediationId === remediation.remediationId).at(-1);
  let created = linked ? desk.status(accountMission, linked.engagementId) : null;
  if (created && (terminal(created) || created.runs[0]?.state === "suspended") && !verifyPrevious(desk, "account-retest", created, "protected")) {
    if (created.runs[0]?.state === "suspended") {
      const stopped = await desk.control(accountMission, created.engagement.engagementId, "stop", operator);
      check(stopped.runs[0]?.state === "cancelled" && cleanupProven(stopped), "Previous suspended qualification could not be closed with verified cleanup");
    } else check(cleanupProven(created), "Previous qualification still has unverified cleanup");
    created = null;
  }
  if (!created) {
    created = await desk.createRetest(accountMission, "laboratory", remediation.remediationId, operator);
    check(created.retestComparison?.status === "untested", "New retest is not an untested separately authorized run");
  }
  const retestId = created.engagement.engagementId;
  check(retestId !== "laboratory" && created.engagement.digest !== original.engagement.digest && created.plan?.digest !== original.plan?.digest &&
    created.engagement.accountGrant?.digest !== original.engagement.accountGrant?.digest && created.runs[0]?.parentRunId === originalEdition.runId &&
    created.engagement.accountGrant?.variant === "remediated", "Retest was not independently authorized and linked");
  const retest = terminal(created) ? created : await desk.advance(accountMission, retestId);
  const retestSummary = verify(desk, "account-retest", retest, "protected");
  const comparison = retest.retestComparison;
  check(comparison?.status === "resolved" && comparison.verified && comparison.originalReportDigest === originalEdition.reportDigest &&
    comparison.parentRunId === originalEdition.runId && comparison.currentEvidence.length === 2 && comparison.originalEvidence.length === 2 &&
    comparison.currentEvidence.every(pin => pin.runId === retest.runs[0]?.runId && comparison.originalEvidence.every(old => old.evidenceId !== pin.evidenceId)) &&
    same(retest.webReport?.retest, comparison), "Reviewed original and independent retest comparison failed");
  const retestEdition = approve(desk, "account-retest", retest);
  check(same(desk.status(accountMission, "laboratory").reviewedReport, originalEdition), "Retest replaced the original reviewed report");

  let currentControl = store.getMission(controlMission) ? desk.status(controlMission, "laboratory") : null;
  if (currentControl && (terminal(currentControl) || currentControl.runs[0]?.state === "suspended") && !verifyPrevious(desk, "blue-team-control", currentControl, "gap")) {
    // Keep the failed attempt in the store and authorize a distinct mission.
    if (currentControl.runs[0]?.state === "suspended") {
      const stopped = await desk.control(controlMission, "laboratory", "stop", operator);
      check(stopped.runs[0]?.state === "cancelled" && cleanupProven(stopped), "Previous suspended control qualification could not be closed with verified cleanup");
    } else check(cleanupProven(currentControl), "Previous control qualification still has unverified cleanup");
    const previousId = currentControl.runs[0]?.runId ?? controlMission;
    controlMission = `${controlBase}-retry-${sha256Digest(previousId).slice(7, 23)}`;
    currentControl = store.getMission(controlMission) ? desk.status(controlMission, "laboratory") : null;
  }
  if (!currentControl) currentControl = await desk.create({ missionId: controlMission, operator, workerImage, localModel: model, localReviewer: reviewer, automation: "phase", controlLab: true, kind: "blue-teaming" });
  check(currentControl.worker?.imageId === workerImage && currentControl.engagement.operatorIdentity === operator, "Control assessment configuration differs from qualification parameters");
  const control = terminal(currentControl) ? currentControl : await desk.advance(controlMission, "laboratory");
  const controlSummary = verify(desk, "blue-team-control", control, "gap");
  const controlEdition = approve(desk, "blue-team-control", control);

  store.close(); store = new MonolithStore({ dbPath });
  const replay = new EngagementDesk(store, undefined, async () => { throw new Error("Replay must not qualify or dispatch a worker."); });
  check(same(replay.status(accountMission, "laboratory").reviewedReport, originalEdition) && same(replay.status(accountMission, retestId).reviewedReport, retestEdition) &&
    same(replay.status(accountMission, retestId).retestComparison, comparison) && same(replay.status(controlMission, "laboratory").reviewedReport, controlEdition), "Reviewed editions or comparison changed during replay");
  const summary = { root, replayVerified: true, accountOriginal: originalSummary, accountRetest: retestSummary, blueTeamControl: controlSummary,
    remediationId: remediation.remediationId, comparison, reviewedReports: [originalEdition.reportDigest, retestEdition.reportDigest, controlEdition.reportDigest] };
  save("qualification-summary", summary);
  console.log(JSON.stringify(summary));
} catch (error) {
  const states = [accountMission, controlMission].flatMap(missionId => store.listRuns(missionId).map(run => ({ missionId,
    runId: run.runId, parentRunId: run.parentRunId, state: run.state, updatedAt: run.updatedAt })));
  save("qualification-failure", { root, dbPath, controlMission, error: error instanceof Error ? error.message : String(error), states });
  throw error;
} finally { store.close(); }
