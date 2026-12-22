import { expect, test } from "bun:test";
import { limitOrder, prefixRanker, interleave } from "../../scripts/ata-limits.ts";

test("each shortlist is an exact prefix without reranking or padding", () => {
  const rows = Array.from({length:24}, (_,i) => "row " + i);
  for (const limit of ["top5","top10","top24"]) {
    const rank = prefixRanker(() => rows.join("\n"), limit);
    expect(rank("","")).toBe(rows.slice(0,Number(limit.slice(3))).join("\n"));
  }
  expect(() => prefixRanker(() => "short", "top5")("","")).toThrow();
  expect(() => prefixRanker(() => "other", "top7")).toThrow();
});

test("27B schedule balances all orders and separates repeated reports", () => {
  const groups = Array.from({length:30},(_,index) => limitOrder(index));
  const orders = groups.map(g=>g.join());
  expect(new Set(orders).size).toBe(6);
  for (const order of new Set(orders)) expect(orders.filter(o=>o===order)).toHaveLength(5);
  const schedule = interleave(groups.flatMap((modes,index)=>modes.map(mode=>({mode,index}))));
  expect(schedule).toHaveLength(90);
  for (let pass=0; pass<3; pass++) {
    const block=schedule.slice(pass*30,pass*30+30);
    expect(block.every((r,i)=>r.index===i)).toBe(true);
    for (const k of ["top5","top10","top24"]) expect(block.filter(r=>r.mode===k)).toHaveLength(10);
  }
  expect(()=>interleave([1,2,3])).toThrow();
});
