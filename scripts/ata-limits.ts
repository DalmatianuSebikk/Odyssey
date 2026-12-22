/** Fixed development comparison on the prior 30 public report packets. */
import { sha256Digest } from "../src/contracts/index.ts";
import { ensure } from "./hotpot-common.ts";

const orders = [
  ["top5","top10","top24"], ["top10","top24","top5"], ["top24","top5","top10"],
  ["top24","top10","top5"], ["top10","top5","top24"], ["top5","top24","top10"],
];
export const limitOrder = (index: number) => orders[index % orders.length]!;

export function prefixRanker(rank: (content: string, question: string) => string, mode: string) {
  ensure(["top5","top10","top24"].includes(mode), "Unknown ATA limit");
  const limit = Number(mode.slice(3));
  return (content: string, question: string) => {
    const rows = rank(content,question).split("\n");
    ensure(rows.length === 24, "Incomplete ATA shortlist");
    return rows.slice(0,limit).join("\n");
  };
}

export function interleave<T>(byReport: T[]): T[] {
  ensure(byReport.length === 90, "Expected 30 triples");
  return [0,1,2].flatMap(pass => byReport.filter((_,i) => i%3 === pass));
}

// SHA-256 over newline-joined wire hashes of M3.2B-12 q27_ranked requests in report order.
export const priorWireDigest = "sha256:78fc41a45f13cc0c72878b03ec4477186ede16250ee483496d265a05d470b9eb";
export function verifyLimits(schedule: {arm: string; index: number; check: {
  selectedIds: string[]; wireHash: string | null; evidenceHash: string; pairedHash: string;
}}[]) {
  ensure(schedule.length === 90, "Unexpected number of requests");
  const hashes = [];
  for (let i=0; i<30; i++) {
    const block = schedule.slice(3*i,3*i+3);
    const full = block.find(r=>r.arm==="q27_top24")?.check;
    ensure(full && full.selectedIds.length === 24, "Missing 27B baseline");
    hashes.push(full.wireHash);
    for (const [pos,row] of block.entries()) {
      const mode = limitOrder(i)[pos]!;
      const prefix = full.selectedIds.slice(0,Number(mode.slice(3)));
      ensure(row.index === i && row.arm === "q27_"+mode && row.check.evidenceHash === full.evidenceHash &&
        row.check.pairedHash === full.pairedHash && JSON.stringify(prefix) === JSON.stringify(row.check.selectedIds),
        "Unpaired 27B projection");
    }
  }
  ensure(sha256Digest(hashes.join("\n")) === priorWireDigest, "Prior 27B prompts changed");
}
