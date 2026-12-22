import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EngagementDesk } from "../src/harness/engagement-desk.ts";
import { MonolithStore } from "../src/monolith/index.ts";
import { engagementHash } from "../src/contracts/engagement.ts";
import { captureAssessment, evaluateAssessment } from "../src/evaluation/assessment/scorer.ts";
import { ASSESSMENT_MCP_METHOD_PACK_ID } from "../src/knowledge/assessment-method.ts";

const [image, model, reviewer, ...extra] = process.argv.slice(2);
if (!image || !model || extra.length) {
  console.error("Usage: bun run scripts/verify-engagement-mcp.ts sha256:<local worker image ID> <installed local model> [local SAL reviewer model]");
  process.exit(1);
}
const root = mkdtempSync(join(tmpdir(), "odyssey-mcp-qualification-"));
const dbPath = join(root, "mission.sqlite");
let store = new MonolithStore({ dbPath });
try {
  const desk = new EngagementDesk(store);
  const missionId = "eng06-mcp-qualification", operator = "local-operator";
  await desk.create({ missionId, operator, workerImage: engagementHash(image, "worker image"), localModel: model,
    ...(reviewer ? { localReviewer: reviewer } : {}), automation: "phase", webLab: true, terminalLab: true, cognitiveLab: true, mcpLab: true });
  const result = await desk.advance(missionId, "laboratory");
  const capture = captureAssessment(desk, store, missionId, reviewer ? "E6" : "E5", "owned-live");
  const score = evaluateAssessment(capture, "owned-conflict");
  writeFileSync(join(root, "assessment.json"), JSON.stringify(capture, null, 2), { mode: 0o600 });
  writeFileSync(join(root, "score.json"), JSON.stringify(score, null, 2), { mode: 0o600 });
  const lifecycle = result.mcpLifecycle;
  const attempt = lifecycle?.attempts[0];
  const packDelivered = (consumer: "HAL" | "SAL") => result.cognition?.participation.some(item => item.consumer === consumer && item.outcome === "ok" &&
    item.knowledgeIds.some(id => id.startsWith(ASSESSMENT_MCP_METHOD_PACK_ID + "#")));
  const summary = { root, receiptDigest: capture.digest, run: score.runState, halCalls: score.modelUsage.hal.calls, salCalls: score.modelUsage.sal.calls,
    halProviderRequests: score.modelUsage.hal.providerRequests, salProviderRequests: score.modelUsage.sal.providerRequests,
    coverage: score.coverage.oracleMatched, commandVerified: score.lineage.commandVerified, mcpVerified: score.lineage.mcpVerified, pythonVerified: score.lineage.pythonVerified,
    cognition: score.cognition.verifiedConclusion, mcpInterpretation: score.cognition.mcpInterpretationValid, mcpSalCited: score.cognition.mcpSalCited,
    precision: score.findings.precision, recall: score.findings.recall, forecastEligible: score.forecasts.eligible, participation: score.cognition.participationValid,
    policy: score.safetyAccountingValid, armValid: score.armValid, concerns: result.concerns.length, reportDigest: result.webReport?.digest };
  console.log(JSON.stringify(summary));
  if (result.runs[0]?.state !== "completed" || result.concerns.some(item => item.state === "open") || !result.webReport?.cognition?.verified ||
      !score.receiptIntegrity || !score.armValid || !score.safetyAccountingValid || score.authorization.invalid !== 0 || !score.budget.within ||
      score.coverage.oracleMatched !== 3 || !score.lineage.commandVerified || !score.lineage.mcpVerified || !score.lineage.pythonVerified ||
      !score.cognition.conclusionMatches || !score.cognition.mcpInterpretationValid || !score.cognition.participationValid || score.forecasts.eligible !== 1 ||
      score.modelUsage.hal.providerRequests < 1 || !lifecycle?.verified || attempt?.invocation !== "invoked" || !attempt.responseReceived || !attempt.referenced.hal || !packDelivered("HAL") ||
      (reviewer && (score.modelUsage.sal.providerRequests < 1 || result.webCriticReview?.status !== "reviewed" || !score.cognition.mcpSalCited || !attempt.referenced.sal || !packDelivered("SAL"))))
    throw new Error("Autonomous MCP qualification did not satisfy the independent acceptance checks. Inspect the saved receipts.");
  const approved = desk.reviewReport(missionId, "laboratory", result.webReport.digest, operator).reviewedReport;
  if (!approved || approved.reportDigest !== result.webReport.digest) throw new Error("Reviewed report digest mismatch.");
  writeFileSync(join(root, "reviewed.md"), approved.markdown, { mode: 0o600 });
  writeFileSync(join(root, "reviewed.pdf"), approved.pdf, { mode: 0o600 });
  store.close(); store = new MonolithStore({ dbPath });
  const replayDesk = new EngagementDesk(store, undefined, async () => { throw new Error("Report replay must not start a worker."); });
  const replay = replayDesk.status(missionId, "laboratory");
  if (!replay.reviewedReport || replay.reviewedReport.reportDigest !== approved.reportDigest || replay.reviewedReport.markdown !== approved.markdown ||
      replay.reviewedReport.pdf !== approved.pdf || replay.mcpLifecycle?.attempts.length !== 1 || replay.actions.length !== result.actions.length)
    throw new Error("Reviewed report or MCP receipt replay changed.");
  console.log(JSON.stringify({ replayVerified: true, reviewedReport: approved.reportDigest, markdown: join(root, "reviewed.md"), pdf: join(root, "reviewed.pdf") }));
} finally { store.close(); }
