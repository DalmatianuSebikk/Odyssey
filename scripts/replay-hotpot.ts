/** Score a saved four-condition audit again, without any model calls. */
import { readFileSync, writeFileSync } from "node:fs";
import { hashCanonicalValue, sha256Digest } from "../src/contracts/index.ts";
import { hotpotPacket } from "../src/evaluation/hotpot.ts";
import { ensure, expectedRefs, loadDevelopment, type Scores, type Submission } from "./hotpot-common.ts";
import { pairChanges, scoreItems, verifyMeans } from "./hotpot-pairs.ts";
import { decoding, endpoint, largeModel, model, pins, selectRows } from "./hotpot-reader.ts";

function main(args: string[]) {
  const [dev, file, auditFlag, path, out, dest] = args;
  ensure(args.length === 6 && dev === "--dev" && file && auditFlag === "--audit" && path && out === "--out" && dest,
    "Usage: bun run replay:hotpot --dev <pinned-file> --audit <comparison.json> --out <new-file>");
  const { rows, checksum } = loadDevelopment(file);
  const gold = selectRows(rows);
  const raw = readFileSync(path, "utf8");
  const { plan, attempts, calls, salReviews, scorer } = JSON.parse(raw);
  const same = (a: unknown, b: unknown) => hashCanonicalValue(a) === hashCanonicalValue(b);
  ensure(plan.checksum === checksum && same(plan.ids, gold.map(row => row._id)) && plan.salEnabled === false &&
    plan.endpoint === endpoint && same(plan.pins, pins) && same(plan.models, { q27: largeModel, q7: model }) &&
    same(plan.decoding, decoding) && plan.largeModelReasoningEffort === "none" && plan.maxRetries === 0 &&
    attempts.length === 120 && calls === 120 && salReviews === 0, "Incompatible comparison plan or call counts");
  const submissions: Record<string, Submission> = {};
  const aggregates: Record<string, Scores> = {};
  const seen = new Set<string>();
  for (const label of ["q7", "q27"]) {
    for (const mode of ["hal", "direct"]) {
      const arm = label + "_" + mode;
      submissions[arm] = { answer: {}, sp: {} };
      aggregates[arm] = scorer.results[arm].metrics;
    }
  }
  for (const a of attempts) {
    const row = gold[a.index];
    const key = a.arm + "/" + a.id;
    const sub = submissions[a.arm];
    ensure(Object.hasOwn(submissions, a.arm) && sub && row && a.id === row._id && !seen.has(key) &&
      a.evidenceHash === sha256Digest(JSON.stringify(hotpotPacket(row))) && a.calls === 1 && a.salReviews === 0 &&
      a.httpStatus === 200 && a.synthetic === false, "Invalid, duplicate or unpaired attempt");
    seen.add(key);
    const hal = a.arm.endsWith("_hal");
    ensure(same([...a.operations].sort(), hal ? ["context.compile", "hal.domain-reasoning"] : ["direct"]) &&
      same(a.references.map((r: { id: string }) => r.id).sort(), hal ? [...expectedRefs].sort() : []),
      "Unexpected execution path");
    if (a.prediction === null) {
      ensure(a.status === "failed" || a.status === "rejected", "Missing accepted response");
      continue;
    }
    const { answer, sp } = a.prediction;
    ensure(a.status === "accepted" && a.finishReason === "stop" && typeof answer === "string" && answer.trim() &&
      Array.isArray(sp) && sp.length && sp.every((pair: unknown) =>
        Array.isArray(pair) && pair.length === 2 && Number.isSafeInteger(pair[1]) && pair[1] >= 0 &&
        row.context.some(([title, sentences]) => title === pair[0] && pair[1] < sentences.length)),
      "Invalid saved prediction");
    sub.answer[a.id] = answer;
    sub.sp[a.id] = sp;
  }
  const items = scoreItems(gold, submissions);
  verifyMeans(items, aggregates);
  const paired = Object.fromEntries((["q7", "q27"] as const).map(label => [label,
    Object.fromEntries((["em", "sp_em", "joint_em"] as const).map(key => [key, pairChanges(items, label, key)]))]));
  writeFileSync(dest, JSON.stringify({ auditHash: sha256Digest(raw), checksum, items, paired }, null, 2) + "\n",
    { flag: "wx" });
  console.log("Verified 30 paired IDs and 48 aggregate metrics with the official scorer. Zero model calls.");
}

try { main(process.argv.slice(2)); }
catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
