import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EngagementDesk } from "../src/harness/engagement-desk.ts";
import { MonolithStore } from "../src/monolith/index.ts";
import { engagementHash } from "../src/contracts/engagement.ts";

const [image, model, reviewer] = process.argv.slice(2);
if (!image || !model || process.argv.length > 5) {
  console.error("Usage: bun run scripts/verify-engagement-terminal.ts sha256:<local worker image ID> <installed local Ollama model> [local SAL reviewer model]");
  process.exit(1);
}
const root = mkdtempSync(join(tmpdir(), "odyssey-terminal-qualification-"));
const store = new MonolithStore({ dbPath: join(root, "mission.sqlite") });
try {
  const desk = new EngagementDesk(store);
  const missionId = "eng04-terminal-qualification", operator = "local-operator";
  await desk.create({ missionId, operator, workerImage: engagementHash(image, "worker image"), localModel: model,
    ...(reviewer ? { localReviewer: reviewer } : {}), automation: "phase", webLab: true, terminalLab: true });
  const result = await desk.advance(missionId, "laboratory");
  writeFileSync(join(root, "assessment.json"), JSON.stringify(result, null, 2));
  const report = result.webReport;
  const calls = result.usage.filter(usage => usage.operation === "hal.assessment-step");
  const command = result.commandResults[0];
  console.log(JSON.stringify({ root, run: result.runs[0]?.state, model, modelCalls: calls.length, concerns: result.concerns.length,
    actions: result.actions.map(action => [action.action.capabilityId, action.status]), manifestDigest: result.commandTool?.manifest.digest,
    commandVerified: command?.verifiedAgainstInputs, pythonVerified: result.coverage.pythonVerified,
    critic: result.webCriticReview?.status, reportDigest: report?.digest }));
  if (result.runs[0]?.state !== "completed" || result.concerns.length || !report || !result.coverage.pythonVerified ||
      result.commandTool?.status !== "approved" || result.commandResults.length !== 1 || !command?.verifiedAgainstInputs ||
      command.observed.cleanupVerified !== true || command.observed.exitCode !== 0 || result.commandPreviews.length !== 1 ||
      report.coverage.counts.observed !== 3 || report.coverage.physicalRequests.observed !== 3 ||
      report.command?.verification !== "verified" || report.python.verification !== "verified" ||
      !calls.length || calls.some(usage => usage.syntheticMock || usage.modelIdentity !== model) ||
      !result.scripts.length || result.scripts.some(script => script.authorRole !== "hal" ||
        script.inputs.length !== 1 || script.inputs[0]?.evidenceId !== command.evidenceId || script.inputs[0]?.contentHash !== command.contentHash) ||
      (reviewer && (result.webCriticReview?.status !== "reviewed" || !result.usage.some(usage => usage.operation === "sal.review" && !usage.syntheticMock))))
    throw new Error("Real autonomous terminal qualification failed. Inspect the saved receipts.");
  const reviewed = desk.reviewReport(missionId, "laboratory", report.digest, operator);
  if (!reviewed.reviewedReport || reviewed.reviewedReport.reportDigest !== report.digest) throw new Error("Reviewed report was not committed.");
  writeFileSync(join(root, "reviewed.md"), reviewed.reviewedReport.markdown);
  writeFileSync(join(root, "reviewed.pdf"), reviewed.reviewedReport.pdf);
  console.log(JSON.stringify({ reviewedReport: reviewed.reviewedReport.reportDigest, markdown: join(root, "reviewed.md"), pdf: join(root, "reviewed.pdf") }));
} finally { store.close(); }
