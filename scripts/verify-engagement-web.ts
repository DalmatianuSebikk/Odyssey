import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EngagementDesk } from "../src/harness/engagement-desk.ts";
import { MonolithStore } from "../src/monolith/index.ts";
import { engagementHash } from "../src/contracts/engagement.ts";

const [image, model, reviewer] = process.argv.slice(2);
if (!image || !model || process.argv.length > 5) {
  console.error("Usage: bun run scripts/verify-engagement-web.ts sha256:<local worker image ID> <installed local Ollama model> [local SAL reviewer model]");
  process.exit(1);
}
const root = mkdtempSync(join(tmpdir(), "odyssey-web-qualification-"));
const dbPath = join(root, "mission.sqlite");
const store = new MonolithStore({ dbPath });
try {
  const desk = new EngagementDesk(store);
  const missionId = "eng03-web-qualification", operator = "local-operator";
  await desk.create({ missionId, operator, workerImage: engagementHash(image, "worker image"), localModel: model, ...(reviewer ? { localReviewer: reviewer } : {}), automation: "phase", webLab: true });
  const result = await desk.advance(missionId, "laboratory");
  writeFileSync(join(root, "assessment.json"), JSON.stringify(result, null, 2));
  const report = result.webReport;
  const steps = result.usage.filter(usage => usage.operation === "hal.assessment-step");
  console.log(JSON.stringify({ root, run: result.runs[0]?.state, model, modelCalls: steps.length, concerns: result.concerns.length,
    actions: result.actions.map(action => [action.action.capabilityId, action.status]), pythonVerified: result.coverage.pythonVerified,
    physicalRequests: report?.coverage.physicalRequests.observed, exclusions: report?.coverage.excluded.discovered.length, critic: result.webCriticReview?.status ?? "not-configured", reportDigest: report?.digest }));
  if (result.runs[0]?.state !== "completed" || result.concerns.length || !report || !result.coverage.pythonVerified ||
      report.coverage.counts.observed !== 3 || report.coverage.physicalRequests.observed !== 3 || report.coverage.physicalRequests.unknown !== 0 ||
      report.coverage.excluded.discovered.length !== 2 || report.python.verification !== "verified" || !steps.length || steps.some(usage => usage.syntheticMock) ||
      !report.findings.some(f => f.resourceId === "web-conflict" && f.state === "ambiguous") || result.scripts.some(script => script.authorRole !== "hal") || (reviewer && (result.webCriticReview?.status !== "reviewed" || !result.usage.some(usage => usage.operation === "sal.review" && !usage.syntheticMock)))) {
    throw new Error("Synthetic autonomous web qualification did not establish all required results. Inspect the saved receipts.");
  }
  const reviewed = desk.reviewReport(missionId, "laboratory", report.digest, operator);
  if (!reviewed.reviewedReport || reviewed.reviewedReport.reportDigest !== report.digest) throw new Error("Reviewed report was not committed.");
  writeFileSync(join(root, "reviewed.md"), reviewed.reviewedReport.markdown);
  writeFileSync(join(root, "reviewed.pdf"), reviewed.reviewedReport.pdf);
  console.log(JSON.stringify({ reviewedReport: reviewed.reviewedReport.reportDigest, markdown: join(root, "reviewed.md"), pdf: join(root, "reviewed.pdf") }));
} finally { store.close(); }
