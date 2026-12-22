import { test, expect } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { HalTransport } from "../../src/hal/index.ts";
import * as reader from "../../scripts/hotpot-reader.ts";

const large = "CyberCrew/notmythos-8b:3.8-27b-uncensored";
const row = { _id: "PRIVATE_ID", answer: "PRIVATE_GOLD", question: "Which city?",
  context: [["A", ["A city."]], ["B", ["Oslo."]]] };

function canned(wires: string[], reply = '{"answer":"Oslo","sp":[[1,0]]}', finish = "stop"): HalTransport {
  return async request => {
    wires.push(request.body!);
    return { ok: true, latencyMs: 1, response: { status: 200, headers: {}, body: null,
      textBody: JSON.stringify({ model: request.metadata.model,
        choices: [{ message: { role: "assistant", content: reply }, finish_reason: finish }],
        usage: { prompt_tokens: 100, completion_tokens: 20 } }) } };
  };
}

test("27B HAL routes to its own model and carries only reviewed knowledge and public evidence", async () => {
  const root = mkdtempSync(join(tmpdir(), "compare-test-"));
  const wires: string[] = [];
  try {
    const report = await reader.runReader(root, row, 0, canned(wires), large);
    expect(JSON.parse(wires[0]!).model).toBe(large);
    expect(JSON.parse(wires[0]!).reasoning_effort).toBe("none");
    expect(report.references.length).toBe(2);
    expect(report.prediction?.answer).toBe("Oslo");
    expect(report.salReviews).toBe(0);
    expect(wires[0]).not.toContain("PRIVATE_");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("direct and HAL tasks differ only by knowledge content at the wire", async () => {
  expect(typeof reader.runDirect).toBe("function");
  const root = mkdtempSync(join(tmpdir(), "compare-test-"));
  try {
    for (const name of [reader.model, large] as const) {
      const wires: string[] = [];
      const direct = await reader.runDirect(row, 0, canned(wires), name);
      const hal = await reader.runReader(root, row, 0, canned(wires), name);
      expect(direct.operations).toEqual(["direct"]);
      expect(direct.references).toEqual([]);
      expect(direct.prediction).toEqual(hal.prediction);
      expect(direct.evidenceHash).toBe(hal.evidenceHash);
      expect(wires.length).toBe(2);
      expect(wires[0]).not.toContain("PRIVATE_");
      const body = JSON.parse(wires[1]!);
      const data = JSON.parse(body.messages[1].content);
      expect(data.knowledge.length).toBe(2);
      data.knowledge = [];
      body.messages[1].content = JSON.stringify(data);
      expect(JSON.stringify(body)).toBe(wires[0]);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("direct mode has no retries, citation repair or partial credit for incomplete output", async () => {
  expect(typeof reader.runDirect).toBe("function");
  const wires: string[] = [];
  for (const reply of ["malformed", '{"answer":"Oslo","sp":[]}', '{"answer":"Oslo","sp":[[0,88]]}']) {
    expect((await reader.runDirect(row, 0, canned(wires, reply), reader.model)).prediction).toBeNull();
  }
  expect((await reader.runDirect(row, 0, canned(wires, undefined, "length"), large)).prediction).toBeNull();
  expect(wires.length).toBe(4);
});

test("comparison command refuses unconfirmed runs and unpinned data", () => {
  for (const [args, expected] of [[[], "Usage:"],
    [["--dev", "package.json", "--out", "never-used", "--confirm-local-inference"], "checksum mismatch"]] as const) {
    const run = Bun.spawnSync({ cmd: ["bun", "run", "compare:hotpot", ...args],
      env: { PATH: process.env.PATH ?? "" }, stdout: "pipe", stderr: "pipe" });
    expect(run.exitCode).toBe(1);
    expect(run.stderr.toString()).toContain(expected);
  }
});

test("paired review distinguishes gains, losses and ties on the same IDs", async () => {
  const review = await import("../../scripts/hotpot-pairs.ts");
  const direct = [0, 1, 0, 1, 1];
  const hal = [1, 0, 0, 1, 0];
  const items = direct.map((value, i) => ({ id: String(i), scores: {
    q7_direct: { em: value }, q7_hal: { em: hal[i]! },
  } }));
  expect(review.pairChanges(items, "q7", "em")).toEqual({
    gained: ["0"], lost: ["1", "4"], both: ["3"], neither: ["2"],
  });
  expect(() => review.pairChanges([...items, items[0]!], "q7", "em")).toThrow();
  expect(() => review.pairChanges(items, "q27", "em")).toThrow();
});

test("replay uses the official scorer and refuses changed aggregate metrics", async () => {
  const review = await import("../../scripts/hotpot-pairs.ts");
  const one = { _id: "a", answer: "Oslo", supporting_facts: [["B", 0] as [string, number]],
    question: "Which city?", context: [["A", ["City"]], ["B", ["Oslo"]]] as [string, string[]][] };
  const submission = { answer: { a: "Oslo" }, sp: { a: one.supporting_facts } };
  const details = review.scoreItems([one], { example: submission });
  expect(details[0]?.scores.example?.joint_em).toBe(1);
  expect(() => review.verifyMeans(details, { example: { joint_em: 0 } })).toThrow();
  expect(() => review.verifyMeans(details, { example: { em: 1 } })).toThrow();
});

test("replay CLI needs pinned data and saved results, never an inference mode", () => {
  const run = Bun.spawnSync({ cmd: ["bun", "run", "replay:hotpot", "--confirm-local-inference"],
    env: { PATH: process.env.PATH ?? "" }, stdout: "pipe", stderr: "pipe" });
  expect(run.exitCode).toBe(1);
  expect(run.stderr.toString()).toContain("Usage: bun run replay:hotpot");
});
