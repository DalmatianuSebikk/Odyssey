import { test, expect } from "bun:test";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { sha256Digest } from "../../src/contracts/index.ts";
import { model, largeModel } from "../../scripts/hotpot-reader.ts";
import * as ata from "../../scripts/ata-reader.ts";

test("ATA pack is installed and approved only in the enabled evaluation arm", async () => {
  expect(typeof ata.assess).toBe("function");
  const root = mkdtempSync(join(tmpdir(), "ata-test-"));
  try {
    const packet = { question: 'A report described a "fictional account discovery observation"', answer: "PRIVATE_GOLD",
      source: { construction_file: "PRIVATE_FILENAME" }, id: "PRIVATE_ID" };
    for (const name of [model, largeModel] as const) {
      const bodies: string[] = [];
      for (const on of [false, true]) {
        const a = await ata.assess(root, packet, 0, name, on, async req => {
          bodies.push(req.body!);
          return { ok: true, latencyMs: 1, response: { status: 200, headers: {}, body: null,
            textBody: JSON.stringify({ model: name, choices: [{ finish_reason: "stop", message: { role: "assistant",
              content: '{"labels":["T0001","T0002.003"]}' } }], usage: { prompt_tokens: 111, completion_tokens: 9 } }) } };
        });
        expect(a.calls).toBe(1);
        expect(a.operations).toEqual(["context.compile", "hal.domain-reasoning"]);
        expect(a.salReviews).toBe(0);
        expect(a.prediction).toBe("T0001 T0002.003");
        expect(a.references.length).toBe(on ? 1 : 0);
        expect(a.inputTokens).toBe(111);
        expect(a.failure).toBeNull();
      }
      expect(bodies.length).toBe(2);
      expect(bodies.join("")).not.toContain("PRIVATE_");
      expect(ata.stripKnowledge(bodies[1]!)).toBe(bodies[0]!);
      expect(bodies[1]!.length > bodies[0]!.length).toBe(true);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("ATA malformed output, empty predictions and token cutoffs stay distinct", () => {
  expect(typeof ata.parseLabels).toBe("function");
  expect(ata.parseLabels("oops","stop").failure).toBe("invalid-json");
  expect(ata.parseLabels('{"labels":[]}',"stop").failure).toBe("empty-labels");
  expect(ata.parseLabels('{"labels":["invalid"]}',"stop").failure).toBe("invalid-label");
  expect(ata.parseLabels('{"labels":["T0001"]}',"length").failure).toBe("cutoff");
  expect(ata.parseLabels('{"labels":["T0001","T0001"]}',"stop").prediction).toBe("T0001");
});

test("ATA selection drops duplicate texts and keeps independent sources across timing and pilot", () => {
  expect(typeof ata.select).toBe("function");
  const rows = Array.from({length: 100}, (_,i) => ({ id: String(i), question: "q"+(i < 2 ? 0 : i),
    source: { source_id: String(i%40) } }));
  const cases = ata.select(rows);
  expect(cases.length).toBe(35);
  expect(new Set(cases.map(r=>r.source.source_id)).size).toBe(35);
  expect(cases.some(r=>r.question==="q0")).toBe(false);
  expect(ata.select(rows.reverse())).toEqual(cases);
  expect(() => ata.select(rows.slice(0,20))).toThrow();
});

test("ATA requires local opt-in and checksum validation before inference", () => {
  for (const [args,expected] of [[[], "Usage:"],[["--data","package.json","--out","unused","--confirm-local-inference"],"checksum"]] as const) {
    const r = Bun.spawnSync({cmd:["bun","run","compare:ata",...args],stdout:"pipe",stderr:"pipe",env:{PATH:process.env.PATH??""}});
    expect(r.exitCode).toBe(1);
    expect(r.stderr.toString()).toContain(expected);
  }
});

test("ATA uses the pinned official scorer on perfect, partial, missing and empty controls", () => {
  const r = Bun.spawnSync({cmd:["python3","-I","-S","-B","scripts/ata-scorer.py","--check"],stdout:"pipe",stderr:"pipe",env:{PATH:process.env.PATH??""}});
  expect(r.exitCode).toBe(0);
  expect(JSON.parse(r.stdout.toString()).sha256).toBe(sha256Digest(readFileSync("evaluation/vendor/cticonnect/metrics.py")));
});

test("ATA replay refuses other corpora before reading an audit or contacting a model", () => {
  const r = Bun.spawnSync({cmd:["python3","-I","-S","-B","scripts/replay-ata.py","package.json","unused"],
    stdout:"pipe", stderr:"pipe", env:{PATH:process.env.PATH??""}});
  expect(r.exitCode).toBe(1);
  expect(r.stderr.toString()).toContain("Unexpected ATA checksum");
});

test("ATA pack rejects unverified text and returns no invented match", () => {
  expect(() => ata.shortlist("unverified","anything")).toThrow();
  const data = readFileSync("evaluation/cticonnect/knowledge/enterprise-labels/titles.tsv","utf8");
  expect(ata.shortlist(data,'Report "zzz98765"')).toBe("No matching titles.");
  expect(data.trim().split("\n").length).toBe(706);
});
