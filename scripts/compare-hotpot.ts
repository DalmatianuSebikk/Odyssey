/** Fixed, local-only HotpotQA comparison. Each condition sees the same 30 projected packets. */
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sha256Digest } from "../src/contracts/index.ts";
import { hotpotPacket } from "../src/evaluation/hotpot.ts";
import { ODYSSEY_VERSION } from "../src/extensions/index.ts";
import { createFetchHalTransport } from "../src/hal/index.ts";
import { ensure, loadDevelopment, officialScores, type Submission } from "./hotpot-common.ts";
import { checkLocalModel, decoding, endpoint, largeModel, model, pins, runDirect, runReader,
  selection, selectRows } from "./hotpot-reader.ts";

const models = { q27: largeModel, q7: model } as const;
const order = (i: number) => i % 2 === 0 ? ["direct", "hal"] as const : ["hal", "direct"] as const;
type Attempt = (Awaited<ReturnType<typeof runDirect>> | Awaited<ReturnType<typeof runReader>>) &
  { arm: string; id: string; index: number };

function summarize(rows: Attempt[]) {
  ensure(rows.length === 30 && new Set(rows.map(r => r.id)).size === 30, "Incomplete condition");
  const times = rows.map(r => r.durationMs).sort((a, b) => a - b);
  const total = (key: "inputTokens" | "outputTokens") => rows.every(a => a[key] !== null)
    ? rows.reduce((sum, a) => sum + a[key]!, 0) : null;
  return { calls: rows.length, accepted: rows.filter(a => a.prediction).length,
    missing: rows.filter(a => !a.prediction).length, inputTokens: total("inputTokens"),
    outputTokens: total("outputTokens"), cacheRead: null, cacheWrite: null, uncachedInput: null, reasoning: null,
    elapsedMs: times.reduce((a, b) => a + b, 0), medianMs: (times[14]! + times[15]!) / 2, p95Ms: times[28]! };
}

async function main(args: string[]) {
  const [dev, file, out, path, confirm] = args;
  ensure(args.length === 5 && dev === "--dev" && file && out === "--out" && path &&
    confirm === "--confirm-local-inference",
    "Usage: bun run compare:hotpot --dev <pinned-file> --out <new-file> --confirm-local-inference");
  const { rows, checksum } = loadDevelopment(file);
  const gold = selectRows(rows);
  const packets = gold.map(hotpotPacket);
  const ids = gold.map(row => row._id);
  const journal = path + ".jsonl";
  ensure(!existsSync(path) && !existsSync(journal), "Output exists");
  const sources = Object.fromEntries(["scripts/compare-hotpot.ts", "scripts/hotpot-common.ts",
    "scripts/hotpot-reader.ts", "scripts/hotpot-scorer.py", "src/evaluation/hotpot.ts", "src/hal/runtime.ts",
    "src/harness/runner.ts", "src/chandra/supervisor.ts", "src/hal/provider/transport.ts"]
    .map(f => [f, sha256Digest(readFileSync(f, "utf8"))]));
  const plan = { version: ODYSSEY_VERSION, dataset: "HotpotQA distractor dev", checksum, selection, ids,
    scheduled: 120, models, pins, endpoint, decoding, largeModelReasoningEffort: "none", profile: "balanced",
    order: ids.map((_, i) => order(i)), maxRetries: 0, providerCapUSD: 0, salEnabled: false, sources,
    startedAt: new Date().toISOString() };
  ensure(ids.length === 30 && new Set(ids).size === 30, "Unexpected sample");
  for (const name of Object.values(models)) await checkLocalModel(name);
  writeFileSync(journal, JSON.stringify(plan) + "\n", { flag: "wx" });
  const root = mkdtempSync(join(tmpdir(), "odyssey-compare-"));
  const attempts: Attempt[] = [];
  const submissions: Record<string, Submission> = {};
  let calls = 0;
  try {
    for (const [label, name] of Object.entries(models)) {
      for (const [index, packet] of packets.entries()) {
        const id = ids[index]!;
        const hash = sha256Digest(JSON.stringify(packet));
        let directHash = "";
        for (const mode of order(index)) {
          const arm = label + "_" + mode;
          let sent = false;
          const transport = createFetchHalTransport({ authorizeEgress: req => {
            const allowed = !sent && calls < plan.scheduled && req.url === endpoint && req.method === "POST" &&
              req.metadata.model === name && req.metadata.dataClass === "public-benchmark-local" &&
              req.metadata.operation === (mode === "hal" ? "hal.domain-reasoning" : "direct");
            if (allowed) {
              const body = JSON.parse(req.body!);
              const data = JSON.parse(body.messages[1].content);
              ensure(body.model === name && data.knowledge.length === (mode === "hal" ? 2 : 0), "Wrong model or arm");
              data.knowledge = [];
              body.messages[1].content = JSON.stringify(data);
              const stripped = sha256Digest(JSON.stringify(body));
              ensure(!directHash || directHash === stripped, "Unpaired task prompts");
              directHash = stripped;
              sent = true;
              calls++;
            }
            return { allowed, canonicalEndpoint: allowed ? endpoint : null, reasonCode: "paired-reader",
              reason: "One completion per local model, arm and question" };
          } });
          const result = mode === "direct" ? await runDirect(packet, index, transport, name)
            : await runReader(root, packet, index, transport, name);
          const attempt = { arm, id, index, ...result };
          attempts.push(attempt);
          appendFileSync(journal, JSON.stringify(attempt) + "\n");
          console.log(calls, arm, index + 1, result.status, result.durationMs, result.finishReason);
          ensure(sent && result.calls === 1 && result.httpStatus === 200 && result.finishReason &&
            result.salReviews === 0 && result.evidenceHash === hash && result.references.length === (mode === "hal" ? 2 : 0),
            "Transport or configuration failure. See journal. No automatic retry.");
          const sub = submissions[arm] ??= { answer: {}, sp: {} } as Submission;
          if (result.prediction) {
            sub.answer[id] = result.prediction.answer;
            sub.sp[id] = result.prediction.sp;
          }
        }
      }
      await checkLocalModel(name);
    }
    ensure(calls === plan.scheduled && attempts.length === calls, "Unexpected number of calls");
    const summary = Object.fromEntries(Object.keys(submissions).map(arm =>
      [arm, summarize(attempts.filter(a => a.arm === arm))]));
    const perfect = { answer: Object.fromEntries(gold.map(r => [r._id, r.answer])),
      sp: Object.fromEntries(gold.map(r => [r._id, r.supporting_facts])) };
    const scorer = officialScores(root, gold, { ...submissions, perfect, empty: { answer: {}, sp: {} } });
    ensure(Object.values(scorer.results.perfect!.metrics).every(n => n === 1) &&
      Object.values(scorer.results.empty!.metrics).every(n => n === 0), "Official controls failed");
    writeFileSync(path, JSON.stringify({ plan, attempts, calls, summary, scorer, providerSpendUSD: 0,
      salReviews: attempts.reduce((n, a) => n + a.salReviews, 0), finishedAt: new Date().toISOString() },
      null, 2) + "\n", { flag: "wx" });
    console.log("Complete", calls, "local requests");
  } finally { rmSync(root, { recursive: true, force: true }); }
}

await main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
