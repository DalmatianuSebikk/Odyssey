import { expect, test } from "bun:test";
import { confirmOrder, confirmPasses, verifyConfirmation } from "../../scripts/ata-confirm.ts";
import { select } from "../../scripts/ata-reader.ts";

function testPairs() {
  return Array.from({length:30},(_,index) => confirmOrder(index).map(mode => ({
    arm: "q27_" + mode, index, check: { evidenceHash: "report"+index, pairedHash: "prompt"+index,
      selectedIds: Array.from({length:mode==="top10"?10:24},(_,n)=>String(n)) },
  }))).flat();
}

test("confirmation extends the schedule without reusing previous reports or repeated texts", () => {
  const rows = Array.from({length: 205}, (_,i) => ({id:String(i),question:i<2?"duplicate":"q"+i,
    source:{source_id:String(i%99)}}));
  const all=select(rows,95);
  expect(all.slice(0,65)).toEqual(select(rows,65));
  expect(all.some(r=>r.question==="duplicate")).toBe(false);
  expect(new Set(all.map(r=>r.source.source_id)).size).toBe(95);
  expect(all.slice(65)).toHaveLength(30);
  expect(select(rows.reverse(),95)).toEqual(all);
});

test("confirmation has two balanced passes over identical sources and exact prefixes", () => {
  const pairs=testPairs();
  verifyConfirmation(pairs);
  const runs=confirmPasses(pairs);
  for (const pass of [runs.slice(0,30),runs.slice(30)]) {
    expect(pass.map(r=>r.index)).toEqual(Array.from({length:30},(_,i)=>i));
    expect(pass.filter(r=>r.arm==="q27_top10")).toHaveLength(15);
    expect(pass.filter(r=>r.arm==="q27_top24")).toHaveLength(15);
  }
  expect(runs.every((r,i)=>r.arm!==runs[(i+30)%60]!.arm)).toBe(true);
  for (const bad of [0,1,2,3,4]) {
    const invalid=testPairs();
    const r=invalid[0]!;
    if (bad===0) r.check.selectedIds.reverse();
    if (bad===1) r.arm="q7_top10";
    if (bad===2) r.check.evidenceHash="changed";
    if (bad===3) r.check.pairedHash="changed";
    if (bad===4) invalid.pop();
    expect(()=>verifyConfirmation(invalid)).toThrow();
  }
});
