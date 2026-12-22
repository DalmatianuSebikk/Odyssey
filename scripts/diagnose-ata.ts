/** Offline analysis only. Recreate both selectors before comparing to public labels. */
import { readFileSync } from "node:fs";
import { sha256Digest } from "../src/contracts/index.ts";
import { buildRanker, indexFile, indexHash } from "./ata-retrieval.ts";
import { directoryHash, label, selection, select, titleRanking } from "./ata-reader.ts";
import { ensure } from "./hotpot-common.ts";

export function reasonFor(directory: Set<string>, ranked: string[], id: string, limit: number) {
  if (!directory.has(id)) return "absent";
  const i = ranked.indexOf(id);
  return i < 0 ? "noOverlap" : i >= limit ? "belowCut" : "retrieved";
}

type Row = { id: string; question: string; source: { source_id: string }; ground_truth: {target_ids: string[]} };
type Entry = { arm: string; id: string; selectedIds: string[]; prediction: string | null };
const checksum = "sha256:73e263e82144d097bd16896dbfe6324e1e275d9831adfae5fa53189ae51872bc";
const idOf = (line: string) => line.split("\t")[0]!;

function analyze(file: string, auditFile: string) {
  const data = readFileSync(file, "utf8");
  ensure(sha256Digest(data) === checksum, "Unexpected ATA checksum");
  const rows: Row[] = data.trimEnd().split("\n").map(line => JSON.parse(line));
  const {plan, attempts} = JSON.parse(readFileSync(auditFile, "utf8"));
  const fresh = plan.phase === "fresh";
  ensure(plan.live && (fresh || plan.phase === "pilot") && plan.selection === selection &&
    plan.checksum === checksum && plan.directoryHash === directoryHash && !plan.sal &&
    (!fresh || plan.files[indexFile] === indexHash), "Unexpected evaluation");
  const sample = fresh ? select(rows,65).slice(35) : select(rows).slice(5);
  ensure(JSON.stringify(plan.ids) === JSON.stringify(sample.map(r=>r.id)), "Unexpected source split");
  const content = readFileSync("evaluation/cticonnect/knowledge/enterprise-labels/titles.tsv", "utf8");
  const directory = new Set(content.trimEnd().split("\n").map(idOf));
  const rank = buildRanker(readFileSync(indexFile, "utf8"));
  const entries = new Map<string,Entry>();
  for (const a of attempts as Entry[]) entries.set(a.arm + "/" + a.id, a);
  ensure(entries.size === attempts.length && entries.size === (fresh ? 180 : 120), "Incomplete audit");
  const reasons = { absent: [0,0], belowCut: [0,0], noOverlap: [0,0], retrieved: [0,0] };
  const ranks = {on: [] as number[], ranked: [] as number[]};
  const outcomes: Record<string,{hits: number; inList: number; exact: number; guesses: number}> = {};
  const projections = sample.map(({question}) => ({
    old: titleRanking(content, question).map(idOf),
    revised: rank(content,question).split("\n").map(idOf).filter(id=>label.test(id)),
  }));
  for (const [i,row] of sample.entries()) {
    const {old,revised} = projections[i]!;
    const target = row.ground_truth.target_ids[0]!;
    ensure(row.ground_truth.target_ids.length === 1 && label.test(target), "Expected one key");
    const counts = reasons[reasonFor(directory,old,target,24)];
    counts[0] = counts[0]! + 1;
    counts[1] = counts[1]! + Number(revised.includes(target));
    ranks.on.push(old.slice(0,24).indexOf(target)+1);
    ranks.ranked.push(revised.indexOf(target)+1);
    for (const model of ["q7","q27"]) {
      for (const mode of fresh ? ["off","on","ranked"] : ["off","on"]) {
        const arm = model + "_" + mode, a = entries.get(arm + "/" + row.id);
        const expected = mode === "off" ? [] : mode === "on" ? old.slice(0,24) : revised;
        ensure(a && JSON.stringify(a.selectedIds) === JSON.stringify(expected), "Shortlist does not match replay");
        const guesses = a.prediction?.split(" ") ?? [];
        const stats = outcomes[arm] ??= {hits:0,inList:0,exact:0,guesses:0};
        const hit = guesses.includes(target);
        stats.hits += Number(hit);
        stats.inList += Number(hit && expected.includes(target));
        stats.exact += Number(hit && guesses.length === 1);
        stats.guesses += guesses.length;
      }
    }
  }
  const at = [1,3,5,10,16,24];
  const hits = (ranks: number[]) => at.map(k=>ranks.filter(n=>n>0 && n<=k).length);
  return {phase:plan.phase, reasons, at, original:hits(ranks.on), revised:hits(ranks.ranked), outcomes};
}

if ((import.meta as ImportMeta & { main?: boolean }).main) {
  const [file,audit] = process.argv.slice(2);
  ensure(file && audit, "Usage: bun run scripts/diagnose-ata.ts ATA.jsonl audit.json");
  console.log(JSON.stringify(analyze(file,audit),null,2));
}
