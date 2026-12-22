/** Opt-in local reader pilot. No downloads, provider secrets, remote URLs, retries or SAL. */
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sha256Digest } from "../src/contracts/index.ts";
import { hotpotPacket } from "../src/evaluation/hotpot.ts";
import { ODYSSEY_VERSION } from "../src/extensions/index.ts";
import { createFetchHalTransport } from "../src/hal/index.ts";
import { ensure, loadDevelopment, officialScores, type Submission } from "./hotpot-common.ts";
import { checkLocalModel, pins, decoding, endpoint, model, runReader, selection, selectRows } from "./hotpot-reader.ts";

const digest = pins[model];

async function main(args: string[]) {
  const [dev, file, out, path, confirm] = args;
  ensure(args.length === 5 && dev === "--dev" && file && out === "--out" && path &&
    confirm === "--confirm-local-inference",
    "Usage: bun run pilot:hotpot --dev <pinned-file> --out <new-file> --confirm-local-inference");
  const { rows, checksum } = loadDevelopment(file);
  const gold = selectRows(rows);
  const packets = gold.map(hotpotPacket);
  const ids = gold.map(row => row._id);
  const journal = path + ".jsonl";
  ensure(!existsSync(path) && !existsSync(journal), "Output exists");
  const sources = Object.fromEntries(["scripts/pilot-hotpot.ts", "scripts/hotpot-common.ts",
    "scripts/hotpot-reader.ts", "scripts/hotpot-scorer.py", "src/evaluation/hotpot.ts",
    "src/harness/runner.ts", "src/chandra/supervisor.ts"].map(f => [f, sha256Digest(readFileSync(f, "utf8"))]));
  const plan = { version: ODYSSEY_VERSION, dataset: "HotpotQA distractor dev", checksum, selection, ids,
    scheduled: 30, model, digest, endpoint, decoding, profile: "balanced", maxRetries: 0, providerCapUSD: 0,
    salEnabled: false, sources, startedAt: new Date().toISOString() };
  ensure(ids.length === plan.scheduled && new Set(ids).size === plan.scheduled, "Unexpected sample");
  await checkLocalModel(model);
  writeFileSync(journal, JSON.stringify(plan) + "\n", { flag: "wx" });
  let calls = 0;
  // Additional run-wide ceiling after CHANDRA authorizes each individual request.
  const transport = createFetchHalTransport({ authorizeEgress: req => {
    const allowed = req.url === endpoint && req.metadata.model === model && req.method === "POST" &&
      req.metadata.dataClass === "public-benchmark-local" && calls < plan.scheduled;
    if (allowed) calls++;
    return { allowed, canonicalEndpoint: allowed ? endpoint : null, reasonCode: "local-reader",
      reason: "Only the pinned local reader within the pilot limit" };
  } });
  const root = mkdtempSync(join(tmpdir(), "odyssey-reader-"));
  try {
    const attempts: (Awaited<ReturnType<typeof runReader>> & { id: string })[] = [];
    const primary: Submission = { answer: {}, sp: {} };
    for (const [index, packet] of packets.entries()) {
      const id = ids[index]!;
      const attempt = { id, ...await runReader(root, packet, index, transport) };
      attempts.push(attempt);
      appendFileSync(journal, JSON.stringify(attempt) + "\n");
      console.log(index + 1, attempt.status, attempt.httpStatus, attempt.durationMs, attempt.failure);
      if (attempt.prediction) {
        primary.answer[id] = attempt.prediction.answer;
        primary.sp[id] = attempt.prediction.sp;
      }
      ensure(attempt.calls === 1 && attempt.httpStatus === 200 && attempt.finishReason,
        "Transport or configuration failure. See journal. No automatic retry.");
    }
    await checkLocalModel(model);
    const perfect = { answer: Object.fromEntries(gold.map(r => [r._id, r.answer])),
      sp: Object.fromEntries(gold.map(r => [r._id, r.supporting_facts])) };
    const scorer = officialScores(root, gold, { primary, perfect, empty: { answer: {}, sp: {} } });
    ensure(Object.values(scorer.results.perfect!.metrics).every(n => n === 1) &&
      Object.values(scorer.results.empty!.metrics).every(n => n === 0), "Official controls failed");
    const durations = attempts.map(a => a.durationMs).sort((a, b) => a - b);
    const total = (key: "inputTokens" | "outputTokens") => attempts.every(a => a[key] !== null)
      ? attempts.reduce((sum, a) => sum + a[key]!, 0) : null;
    const summary = { calls, salReviews: attempts.reduce((s, a) => s + a.salReviews, 0), providerSpendUSD: 0,
      accepted: attempts.filter(a => a.prediction).length, rejected: attempts.filter(a => a.status === "rejected").length,
      failed: attempts.filter(a => a.status === "failed").length, inputTokens: total("inputTokens"),
      outputTokens: total("outputTokens"), cacheRead: null, cacheWrite: null, uncachedInput: null, reasoning: null,
      elapsedMs: durations.reduce((a, b) => a + b, 0), medianMs: (durations[14]! + durations[15]!) / 2,
      p95Ms: durations[28]!, maxMs: durations[29]! };
    ensure(calls === plan.scheduled && summary.salReviews === 0, "Invalid run counts");
    writeFileSync(path, JSON.stringify({ plan, attempts, summary, scorer, finishedAt: new Date().toISOString() },
      null, 2) + "\n", { flag: "wx" });
    console.log(JSON.stringify({ summary, metrics: scorer.results.primary!.metrics }));
  } finally { rmSync(root, { recursive: true, force: true }); }
}

await main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
