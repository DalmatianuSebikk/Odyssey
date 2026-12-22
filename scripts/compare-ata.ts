/** Paired, single-turn evaluation of public incident-report classification. */
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sha256Digest } from "../src/contracts/index.ts";
import { createFetchHalTransport, type HalTransport } from "../src/hal/index.ts";
import { ensure } from "./hotpot-common.ts";
import { checkLocalModel, decoding, endpoint, largeModel, model, pins } from "./hotpot-reader.ts";
import { confirmOrder, confirmPasses, verifyConfirmation, holdout, priorIds, confirmIds } from "./ata-confirm.ts";
import { limitOrder, prefixRanker, verifyLimits, interleave, priorWireDigest } from "./ata-limits.ts";
import { buildRanker, indexFile, indexHash } from "./ata-retrieval.ts";
import { assess, select, selection, label, directoryHash, shortlist } from "./ata-reader.ts";

const checksum = "sha256:73e263e82144d097bd16896dbfe6324e1e275d9831adfae5fa53189ae51872bc";
type Row = { id: string; question: string; source: { source_id: string }; eval_type: string; task: string;
  ground_truth: { target_type: string; target_ids: string[] } };
type Attempt = Awaited<ReturnType<typeof assess>> & { arm: string; id: string; index: number };

function official(input: string) {
  const scorer = Bun.spawnSync({cmd: ["python3", "-I", "-S", "-B", "scripts/ata-scorer.py", input],
    stdout: "pipe", stderr: "pipe", env: { PATH: process.env.PATH ?? "" }});
  ensure(scorer.exitCode === 0, "Official scoring failed. " + scorer.stderr.toString().slice(-300));
  return JSON.parse(scorer.stdout.toString());
}

const orders = [
  ["off","on","ranked"], ["on","ranked","off"], ["ranked","off","on"],
  ["ranked","on","off"], ["on","off","ranked"], ["off","ranked","on"],
];

async function main() {
  const [key, file, out, path, mode, phase] = process.argv.slice(2);
  ensure(key === "--data" && file && out === "--out" && path && process.argv.length <= 8 &&
    (phase === undefined || phase === "--pilot" || phase === "--fresh" || phase === "--limits" || phase === "--confirm-ata") && (mode === "--dry-run" || mode === "--confirm-local-inference"),
    "Usage: bun run compare:ata --data ATA.jsonl --out audit.json (--dry-run | --confirm-local-inference) [--pilot | --fresh | --limits | --confirm-ata]");
  const live = mode === "--confirm-local-inference";
  const bytes = readFileSync(file, "utf8");
  ensure(sha256Digest(bytes) === checksum, "Unexpected ATA checksum");
  const rows: Row[] = bytes.trimEnd().split("\n").map(line => JSON.parse(line));
  ensure(rows.length === 160 && new Set(rows.map(r => r.id)).size === rows.length &&
    rows.every(r => r.id && r.source.source_id && r.question.trim() && r.task === "ata" &&
      r.eval_type === "id_set_match" && r.ground_truth.target_type === "mitre" &&
      r.ground_truth.target_ids.length && r.ground_truth.target_ids.every(id => label.test(id))), "Invalid release");
  const limits = phase === "--limits";
  const confirmation = phase === "--confirm-ata";
  const singleModel = limits || confirmation;
  const rankedSample = phase === "--fresh" || singleModel;
  const sample = confirmation ? holdout(select(rows,95)) : rankedSample ? select(rows, 65).slice(35) : select(rows).slice(phase ? 5 : 0, phase ? 35 : 5);
  const rank = rankedSample ? buildRanker(readFileSync(indexFile, "utf8")) : shortlist;
  const conditions = rankedSample && !confirmation ? 3 : 2;
  const packets = sample.map(({ question }) => ({ question }));
  const files = ["scripts/ata-reader.ts", "scripts/compare-ata.ts", "scripts/hotpot-reader.ts", "scripts/ata-scorer.py",
    "src/chandra/supervisor.ts", "evaluation/cticonnect/knowledge/enterprise-labels/manifest.json"];
  if (rankedSample) files.push("scripts/ata-retrieval.ts", indexFile);
  if (singleModel) files.push("scripts/ata-limits.ts");
  if (confirmation) files.push("scripts/ata-confirm.ts");
  const models = singleModel ? { q27: largeModel } as const :
    phase ? { q27: largeModel, q7: model } as const : { q7: model, q27: largeModel } as const;
  const arms = conditions * Object.keys(models).length;
  const modelPins = singleModel ? { [largeModel]: pins[largeModel] } : pins;
  const plan = { live, phase: confirmation ? "confirmation" : limits ? "limits" : rankedSample ? "fresh" : phase ? "pilot" : "timing", selection, checksum, directoryHash, pins: modelPins, endpoint, decoding,
    ...(confirmation ? { priorIds, confirmIds, limits: [10,24] } : {}),
    ...(limits ? { priorWireDigest, limits: [5,10,24] } : {}),
    reasoning27: "none", sal: false, retries: 0, scheduled: sample.length * arms, bun: Bun.version,
    ids: sample.map(r => r.id), files: Object.fromEntries(files.map(f => [f, sha256Digest(readFileSync(f,"utf8"))])),
    scorer: official("--check") };
  if (rankedSample) ensure(plan.files[indexFile] === indexHash, "Wrong retrieval index");
  const journal = path + ".jsonl";
  ensure(!existsSync(path) && !existsSync(journal), "Choose a fresh output path");
  const root = mkdtempSync(join(tmpdir(), "ata-"));
  const attempts: Attempt[] = [];
  let calls = 0;
  try {
    const schedule = [];
    for (const [key, name] of Object.entries(models)) {
      for (const [index, packet] of packets.entries()) {
        let baseline = "";
        // Each ordering occurs five times in the fresh block.
        const modes = confirmation ? confirmOrder(index) : limits ? limitOrder(index) : rankedSample ? orders[index % orders.length]! : index % 2 ? ["on", "off"] : ["off", "on"];
        for (const condition of modes) {
          const enabled = condition !== "off", project = singleModel ? prefixRanker(rank, condition) : condition === "ranked" ? rank : shortlist;
          const arm = key + "_" + condition;
          const fake: HalTransport = async () => ({ ok: true, latencyMs: 1, response: {
            status: 200, headers: {}, body: null, textBody: JSON.stringify({ model: name, choices: [
              { finish_reason: "stop", message: { role: "assistant", content: '{"labels":["T0001"]}' } }] }) } });
          const check = await assess(root, packet, index, name, enabled, fake, project);
          ensure(check.calls === 1 && check.prediction === "T0001" && check.wireHash &&
            (!baseline || check.pairedHash === baseline) && (enabled || check.pairedHash === check.wireHash) &&
            check.operations.join() === "context.compile,hal.domain-reasoning", "Unpaired prompt or failed preflight");
          baseline = check.pairedHash;
          schedule.push({ name, packet, index, enabled, arm, project, check });
        }
      }
    }
    if (confirmation) verifyConfirmation(schedule);
    else if (limits) verifyLimits(schedule);
    else for (const [i, first] of schedule.slice(0, schedule.length/2).entries()) {
      const second = schedule[i + schedule.length/2]!;
      ensure(first.check.evidenceHash === second.check.evidenceHash &&
        JSON.stringify(first.check.references) === JSON.stringify(second.check.references), "Different evidence or references");
    }
    const empty = schedule.filter(s => s.enabled && !s.check.selectedIds.length).length;
    console.log("Preflight passed", schedule.length, "requests. Empty shortlists:", empty);
    if (!live) {
      writeFileSync(path, JSON.stringify({ plan, empty, calls }), { flag: "wx" });
      return;
    }
    for (const name of Object.values(models)) await checkLocalModel(name);
    writeFileSync(journal, JSON.stringify(plan) + "\n", { flag: "wx" });
    const started = Date.now();
    const execution = confirmation ? confirmPasses(schedule) : limits ? interleave(schedule) : schedule;
    for (const { name, packet, index, enabled, arm, project, check } of execution) {
      let sent = false;
      const transport = createFetchHalTransport({ authorizeEgress: req => {
        const allowed = !sent && calls < plan.scheduled && req.url === endpoint && req.method === "POST" &&
          req.metadata.model === name && req.metadata.operation === "hal.domain-reasoning" &&
          req.metadata.dataClass === "public-benchmark-local" && !!req.body && sha256Digest(req.body) === check.wireHash;
        if (allowed) { sent = true; calls++; }
        return { allowed, canonicalEndpoint: allowed ? endpoint : null, reasonCode: "paired-ata",
          reason: "One verified public classification per local model, arm and question" };
      } });
      const result = await assess(root, packet, index, name, enabled, transport, project);
      const attempt = { arm, index, id: plan.ids[index]!, ...result };
      appendFileSync(journal, JSON.stringify(attempt) + "\n");
      console.log(calls, arm, index + 1, result.failure ?? "ok", result.durationMs, result.finishReason);
      ensure(sent && result.calls === 1 && result.httpStatus === 200 && result.finishReason &&
        result.evidenceHash === check.evidenceHash && result.wireHash === check.wireHash &&
        result.operations.join() === check.operations.join(), "Invalid attempt. See journal. No retry.");
      attempts.push(attempt);
      if (calls % (conditions * packets.length) === 0) await checkLocalModel(name);
    }
    ensure(calls === plan.scheduled, "Incomplete schedule");
    const durationMs = Date.now() - started;
    const predictions: Record<string, Record<string,string>> = {};
    for (const a of attempts) (predictions[a.arm] ??= {})[a.id] = a.prediction ?? "";
    ensure(Object.keys(predictions).length === arms, "Missing arm");
    const input = join(root, "grade.json");
    writeFileSync(input, JSON.stringify({ gold: sample.map(r => ({ id: r.id, ids: r.ground_truth.target_ids })), predictions }));
    const scores = official(input);
    writeFileSync(path, JSON.stringify({ plan, calls, started, durationMs, attempts, scores }, null, 2) + "\n", { flag: "wx" });
    console.log("Finished", calls, durationMs, "ms");
  } finally { rmSync(root, { recursive: true, force: true }); }
}

main().catch(error => { console.error(String(error)); process.exitCode = 1; });
