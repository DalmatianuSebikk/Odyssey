import { OFFLINE_CONTROL_PRODUCER_DIGEST, summarizeOfflineControlTelemetry } from "../src/contracts/offline-control-evidence.ts";
import { replayOfflineControlBenchmark, runOfflineControlBenchmark } from "../src/evaluation/assessment/offline-control-benchmark.ts";

const report = await runOfflineControlBenchmark(summarizeOfflineControlTelemetry, "candidate-producer", OFFLINE_CONTROL_PRODUCER_DIGEST);
const replay = replayOfflineControlBenchmark(report);
if (replay.digest !== report.digest || !report.controlledTargetsMet) throw new Error("Actual producer failed the preregistered controlled evaluation.");
console.log(JSON.stringify({ replayVerified: true, report }, null, 2));
