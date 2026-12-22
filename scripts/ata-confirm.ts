/** Frozen confirmation on the 30 remaining eligible public report sources. */
import { sha256Digest } from "../src/contracts/index.ts";
import { ensure } from "./hotpot-common.ts";

export const priorIds = "sha256:0e4560d49a4c425772d975d7f8d1c2b3cceeef3699ea4e758b2d3b38ba1b3841";
export const confirmIds = "sha256:dbad61709d89372481dab78e1fd4a311193cdfc57bc45a60d07e1c00c0c2c2e5";

export function holdout<T extends { id: string }>(schedule: T[]) {
  const digest = (rows: T[]) => sha256Digest(rows.map(r=>r.id).join("\n"));
  ensure(schedule.length === 95 && digest(schedule.slice(0,65)) === priorIds &&
    digest(schedule.slice(65)) === confirmIds, "Unexpected ATA source split");
  return schedule.slice(65);
}

export const confirmOrder = (index: number) => index % 2 ? ["top24","top10"] : ["top10","top24"];

export function confirmPasses<T>(schedule: T[]) {
  ensure(schedule.length === 60, "Expected 30 pairs");
  return [0,1].flatMap(pass=>schedule.filter((_,i)=>i%2 === pass));
}

export function verifyConfirmation(schedule: {arm: string; index: number; check: {
  selectedIds: string[]; evidenceHash: string; pairedHash: string;
}}[]) {
  ensure(schedule.length === 60, "Expected 30 pairs");
  for (let i=0; i<30; i++) {
    const block=schedule.slice(i*2,i*2+2);
    const order=confirmOrder(i);
    ensure(block.every((r,j)=>r.index===i && r.arm==="q27_"+order[j]), "Wrong model, condition or order");
    const large=block[order.indexOf("top24")]!.check;
    const small=block[order.indexOf("top10")]!.check;
    ensure(large.pairedHash===small.pairedHash && large.evidenceHash===small.evidenceHash &&
      large.selectedIds.length===24 && new Set(large.selectedIds).size===24 &&
      JSON.stringify(large.selectedIds.slice(0,10))===JSON.stringify(small.selectedIds), "Unpaired confirmation");
  }
}
