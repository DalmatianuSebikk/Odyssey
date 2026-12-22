import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { hashCanonicalValue } from "../src/contracts/canonical.ts";
import { strictJson } from "../src/extensions/defensive-import.ts";
import { loadOfflineControlCorpus, replayOfflineControlBenchmark, runOfflineControlBenchmark } from "../src/evaluation/assessment/offline-control-benchmark.ts";

function readReport(path: string): unknown {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd), maximum = 128 * 1024;
    if (!stat.isFile() || stat.size <= 0 || stat.size > maximum) throw new Error("Expected a bounded regular benchmark report file.");
    const bytes = new Uint8Array(maximum + 1);
    let offset = 0;
    while (offset < bytes.byteLength) {
      const count = readSync(fd, bytes, offset, bytes.byteLength - offset, null);
      if (!count) break;
      offset += count;
    }
    if (offset > maximum || offset !== stat.size) throw new Error("Benchmark report size drift.");
    return strictJson(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, offset)));
  } finally { closeSync(fd); }
}

const args = process.argv.slice(2);
try {
  if (args.length === 2 && args[0] === "--replay") {
    const report = replayOfflineControlBenchmark(readReport(args[1]!));
    console.log(JSON.stringify({ replayed: true, report }, null, 2));
  } else if (args.length === 1 && args[0] === "--mechanics") {
    // The test double retrieves the preregistered answers. It exercises only the scoring machinery and never receives real evidence.
    const answerByInput = new Map(loadOfflineControlCorpus().cases.map(item => [hashCanonicalValue(item.input), item.expected]));
    const report = await runOfflineControlBenchmark(input => {
      const expected = answerByInput.get(hashCanonicalValue(input));
      if (!expected || expected.kind !== "assessed") throw new Error("Mechanics fixture rejected.");
      const { kind: _, ...result } = expected;
      return result;
    }, "mechanics-only");
    console.log(JSON.stringify(report, null, 2));
  } else throw new Error("Usage: bun run scripts/verify-offline-control-benchmark.ts --mechanics | --replay <report.json>");
} catch (error) {
  console.error(error instanceof Error ? error.message : "Offline control benchmark failed.");
  process.exitCode = 1;
}
