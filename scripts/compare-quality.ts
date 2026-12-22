import { readFileSync } from "node:fs";
import { compareMatchedReports } from "../src/evaluation/route-quality.ts";

const [baseline, candidate] = process.argv.slice(2);
if (!baseline || !candidate || process.argv.length !== 4) {
  console.error("Usage: bun run compare:quality baseline.json candidate.json");
  process.exitCode = 2;
} else {
  try {
    const result = compareMatchedReports(JSON.parse(readFileSync(baseline, "utf8")), JSON.parse(readFileSync(candidate, "utf8")));
    console.log(JSON.stringify(result, null, 2));
    if (!result.eligible) process.exitCode = 1;
  } catch {
    console.error("Unable to read the paired report JSON files.");
    process.exitCode = 2;
  }
}
