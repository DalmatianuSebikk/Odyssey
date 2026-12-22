import { sha256Digest } from "../src/contracts/canonical.ts";
import { summarizeOfflineControlTelemetry } from "../src/contracts/offline-control-evidence.ts";
import { strictJson } from "../src/extensions/defensive-import.ts";
import { acquireOfflineControlLab, prepareOfflineControlLab, type OfflineControlLabSpec } from "../src/execution/offline-control-lab.ts";

// Explicit local-only qualification run. No external network or user evidence.
const capture = new Date().toISOString();
const base = { artifactId: "owned-lab-export", assetId: "owned-lab-asset", capturedAt: capture };
const cases: readonly { scenario: OfflineControlLabSpec["scenario"]; outcome: string; expected: number; observed: number; detected: number }[] = [
  { scenario: "baseline-v1", outcome: "covered", expected: 3, observed: 3, detected: 3 },
  { scenario: "detector-limited-v1", outcome: "gap", expected: 3, observed: 3, detected: 2 },
  { scenario: "observer-limited-v1", outcome: "inconclusive", expected: 3, observed: 2, detected: 2 },
];
const results = [];
for (const item of cases) {
  const plan = prepareOfflineControlLab({ ...base, scenario: item.scenario });
  const result = await acquireOfflineControlLab(plan.spec, plan.pin, () => true);
  const receipt = result.receipt;
  if (!result.bytes || receipt.outcome !== "observed" || receipt.classification !== "controlled-synthetic" || receipt.cleanupVerified !== true ||
      receipt.requestCount !== 1 || receipt.targetRequestCount !== 1 || receipt.targetAcceptedCount !== 1 || receipt.httpStatus !== 200 ||
      receipt.contentHash !== plan.pin.contentHash || sha256Digest(result.bytes) !== plan.pin.contentHash || result.bytes.length !== plan.pin.byteLength ||
      receipt.byteLength !== plan.pin.byteLength || receipt.mediaType !== "application/json") {
    throw new Error("Actual controlled laboratory observation or cleanup could not be verified: " + JSON.stringify(receipt));
  }
  const summary = summarizeOfflineControlTelemetry(strictJson(new TextDecoder("utf-8", { fatal: true }).decode(result.bytes)));
  if (summary.outcome !== item.outcome || summary.expectedEventCount !== item.expected || summary.observedEventCount !== item.observed ||
      summary.matchedDetectionCount !== item.detected || JSON.stringify(receipt).includes("event-1")) throw new Error("Controlled laboratory event verification failed.");
  results.push({ scenario: item.scenario, summary, receipt });
}
const plan = prepareOfflineControlLab({ ...base, scenario: "baseline-v1" });
let checks = 0;
const denied = await acquireOfflineControlLab(plan.spec, plan.pin, () => ++checks < 3);
if (denied.bytes || denied.receipt.outcome !== "authorization-denied" || denied.receipt.requestCount !== 0 || denied.receipt.targetRequestCount !== 0 || denied.receipt.targetAcceptedCount !== 0 || !denied.receipt.cleanupVerified) {
  throw new Error("Interleaved scope denial before dispatch failed: " + JSON.stringify(denied.receipt));
}
checks = 0;
const revoked = await acquireOfflineControlLab(plan.spec, plan.pin, () => ++checks < 6);
if (revoked.bytes || revoked.receipt.outcome !== "authorization-denied" || revoked.receipt.requestCount !== 1 || revoked.receipt.targetRequestCount !== 1 || revoked.receipt.targetAcceptedCount !== 0 || !revoked.receipt.cleanupVerified) {
  throw new Error("Target-side scope denial failed: " + JSON.stringify(revoked.receipt));
}
console.log(JSON.stringify({ classification: "controlled-synthetic", results, denied: denied.receipt, revoked: revoked.receipt }, null, 2));
