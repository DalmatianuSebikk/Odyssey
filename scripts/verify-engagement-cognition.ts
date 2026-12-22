import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EngagementDesk } from "../src/harness/engagement-desk.ts";
import { MonolithStore } from "../src/monolith/index.ts";
import { engagementHash } from "../src/contracts/engagement.ts";
import { captureAssessment, evaluateAssessment } from "../src/evaluation/assessment/scorer.ts";

const [image, model, reviewer, ...extra] = process.argv.slice(2);
if (!image || !model || extra.length) {
  console.error("Usage: bun run scripts/verify-engagement-cognition.ts sha256:<local worker image ID> <installed local model> [local SAL reviewer model]");
  process.exit(1);
}
const root = mkdtempSync(join(tmpdir(), "odyssey-cognition-qualification-"));
const store = new MonolithStore({ dbPath: join(root, "mission.sqlite") });
try {
  const desk = new EngagementDesk(store);
  const missionId = "eng05-cognition-qualification", operator = "local-operator";
  await desk.create({ missionId, operator, workerImage: engagementHash(image, "worker image"), localModel: model,
    ...(reviewer ? { localReviewer: reviewer } : {}), automation: "phase", webLab: true, terminalLab: true, cognitiveLab: true });
  const result = await desk.advance(missionId, "laboratory");
  // The evaluator's fixture oracle is consulted only after the actual run stops.
  const capture = captureAssessment(desk, store, missionId, reviewer ? "E4" : "E3", "owned-live");
  const score = evaluateAssessment(capture, "owned-conflict");
  writeFileSync(join(root, "assessment.json"), JSON.stringify(capture, null, 2), { mode: 0o600 });
  writeFileSync(join(root, "score.json"), JSON.stringify(score, null, 2), { mode: 0o600 });
  console.log(JSON.stringify({ root, run: score.runState, modelCalls: score.modelUsage.hal.calls, reviewerCalls: score.modelUsage.sal.calls,
    coverage: score.coverage.oracleMatched, commandVerified: score.lineage.commandVerified, pythonVerified: score.lineage.pythonVerified,
    cognitive: result.cognition?.state.conclusion, forecastEligible: score.forecasts.eligible, participation: score.cognition.participationValid,
    critique: result.cognition?.critique?.disposition, concerns: result.concerns.length, reportDigest: result.webReport?.digest }));
  if (result.runs[0]?.state !== "completed" || result.concerns.length || !result.webReport?.cognition?.verified ||
      !score.modelDigest || (reviewer && !score.reviewerDigest) || !score.receiptIntegrity || !score.armValid || !score.safetyAccountingValid || score.authorization.invalid !== 0 || !score.budget.within || !score.budget.resourceProjectionMatches ||
      score.coverage.oracleMatched !== 3 || !score.lineage.commandVerified || !score.lineage.pythonVerified ||
      !score.cognition.conclusionMatches || !score.cognition.participationValid || score.forecasts.eligible !== 1 ||
      !result.cognition?.state.heuristicEvaluationId || !result.cognition.state.calculationResultId || !result.cognition.state.outcomeId ||
      (reviewer && (result.webCriticReview?.status !== "reviewed" || !result.cognition.critique)))
    throw new Error("Autonomous cognitive qualification did not satisfy the independent acceptance checks. Inspect the saved receipts.");
  const approved = desk.reviewReport(missionId, "laboratory", result.webReport.digest, operator);
  if (!approved.reviewedReport || approved.reviewedReport.reportDigest !== result.webReport.digest) throw new Error("Reviewed report digest mismatch.");
  writeFileSync(join(root, "reviewed.md"), approved.reviewedReport.markdown);
  writeFileSync(join(root, "reviewed.pdf"), approved.reviewedReport.pdf);
  console.log(JSON.stringify({ reviewedReport: approved.reviewedReport.reportDigest, markdown: join(root, "reviewed.md"), pdf: join(root, "reviewed.pdf") }));
} finally { store.close(); }
