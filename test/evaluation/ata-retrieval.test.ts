import { expect, test } from "bun:test";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sha256Digest } from "../../src/contracts/index.ts";
import { model } from "../../scripts/hotpot-reader.ts";
import { assess, select, stripKnowledge, shortlist } from "../../scripts/ata-reader.ts";
import { buildRanker, indexHash, indexFile } from "../../scripts/ata-retrieval.ts";

const directory = readFileSync("evaluation/cticonnect/knowledge/enterprise-labels/titles.tsv", "utf8");

test("fresh reports exclude all timing and pilot sources, including other questions from the same source", () => {
  const rows = Array.from({length: 160}, (_,n) => ({ id: String(n), question: "q" + n, source: { source_id: String(n%80) } }));
  const schedule = select(rows, 65);
  expect(schedule.slice(0,35)).toEqual(select(rows));
  expect(new Set(schedule.map(r=>r.source.source_id)).size).toBe(65);
  expect(select(rows.reverse(),65)).toEqual(schedule);
});

test("ATA ranker requires the pinned index and title directory, retains only distinct title rows", () => {
  const data = readFileSync(indexFile, "utf8");
  expect(sha256Digest(data)).toBe(indexHash);
  expect(() => buildRanker(data+" ")).toThrow();
  const rank = buildRanker(data);
  expect(() => rank("tampered", "example")).toThrow();
  expect(rank(directory,'Report "zzz98765"')).toBe("No matching titles.");
  const text = rank(directory, 'Report "user activity and network logs"');
  const hits = text.split("\n");
  expect(hits.length).toBeGreaterThan(1);
  expect(hits.length).toBeLessThanOrEqual(24);
  expect(new Set(hits).size).toBe(hits.length);
  expect(hits.every(line=>directory.split("\n").includes(line))).toBe(true);
  expect(text).toBe(rank(directory, 'Report "user activity and network logs"'));
});

test("HAL projects only verified titles and the same report across all three conditions", async () => {
  const root = mkdtempSync(join(tmpdir(),"ata-three-"));
  const rank = buildRanker(readFileSync(indexFile, "utf8"));
  const packet = { question: 'Report "user activity and network logs"', answer: "HIDDEN_KEY" };
  const sent: string[] = [];
  try {
    for (const mode of ["off","titles","ranked"]) {
      const row = await assess(root, packet, 0, model, mode !== "off", async req => {
        sent.push(req.body!);
        return {ok:true,latencyMs:1,response:{status:200,headers:{},body:null,textBody:JSON.stringify({model,
          choices:[{finish_reason:"stop", message:{role:"assistant",content:'{"labels":["T0001"]}'}}]})}};
      }, mode === "ranked" ? rank : shortlist);
      expect(row.salReviews).toBe(0);
      expect(row.references.length).toBe(mode==="off"?0:1);
      expect(row.calls).toBe(1);
    }
    expect(sent.length).toBe(3);
    expect(sent.join("")).not.toContain("HIDDEN_KEY");
    expect(sent[1]).not.toBe(sent[2]);
    for (const body of sent) expect(stripKnowledge(body)).toBe(sent[0]!);
    const final = JSON.parse(JSON.parse(sent[2]!).messages[1].content);
    expect(final).toEqual({knowledge:[rank(directory,packet.question)],question:packet.question});
  } finally { rmSync(root,{recursive:true,force:true}); }
});

test("ATA diagnosis distinguishes missing, zero-overlap and cutoff cases", async () => {
  const { reasonFor } = await import("../../scripts/diagnose-ata.ts");
  const directory = new Set(["a", "b", "c"]);
  expect(reasonFor(directory, ["a", "b"], "d", 1)).toBe("absent");
  expect(reasonFor(directory, ["a", "b"], "c", 1)).toBe("noOverlap");
  expect(reasonFor(directory, ["a", "b"], "b", 1)).toBe("belowCut");
  expect(reasonFor(directory, ["a", "b"], "a", 1)).toBe("retrieved");
});

test("ATA evaluation rejects an arbitrary projection before inference", async () => {
  const root = mkdtempSync(join(tmpdir(),"ata-invalid-"));
  let calls = 0;
  try {
    try {
      await assess(root, {question:'Report "user activity"'}, 0, model, true, async () => {
        calls++;
        throw Error("Unexpected inference");
      }, () => "unverified");
    } catch (e) { expect(String(e)).toContain("Unverified reference projection"); }
    expect(calls).toBe(0);
  } finally { rmSync(root,{recursive:true,force:true}); }
});
