import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createDefaultDomainRegistry } from "../../src/discovery/index.ts";

function verify(...args: string[]) {
  return Bun.spawnSync({ cmd: ["bun", "run", "verify:hotpot", ...args], stdout: "pipe", stderr: "pipe",
    env: { PATH: process.env.PATH ?? "", HOME: tmpdir() } });
}

test("official HotpotQA metrics come from accepted HAL statements and sentence pointers, including misses", () => {
  const dir = mkdtempSync(join(tmpdir(), "hotpot-test-"));
  try {
    const path = join(dir, "audit.json");
    const result = verify("--out", path);
    expect(result.stderr.toString()).not.toContain("Script not found");
    expect(result.exitCode).toBe(0);
    const audit = JSON.parse(readFileSync(path, "utf8"));
    expect(audit).toMatchObject({ ok: true, synthetic: true, scheduled: 7, accepted: 5, rejected: 1, failed: 1,
      noKnowledgeControls: 7, changedGoldControls: 7, replayMatches: 7 });
    expect(audit.attempts).toHaveLength(7);
    for (const row of audit.attempts) {
      expect(row.references).toHaveLength(2);
      expect(row.wireHashes.openai).toContain("sha256:");
      expect(row.wireHashes.anthropic).toContain("sha256:");
      expect(row.evidenceVerified).toBe(true);
    }
    expect(Object.keys(audit.predictions.answer)).toHaveLength(5);
    expect(Object.keys(audit.predictions.sp)).toHaveLength(5);
    expect(audit.predictions.sp["fixture-1"]).toEqual([["Bay Museum", 1], ["Harbor Clock", 0]]);
    expect(audit.predictions.answer["fixture-1"]).toBe("The North, Bay!");
    expect(audit.metrics.em).toBe(2 / 7);
    expect(audit.metrics.sp_em).toBe(2 / 7);
    expect(audit.metrics.joint_em).toBe(1 / 7);
    expect(Math.abs(audit.metrics.joint_f1 - 47 / 147)).toBeLessThan(1e-12);
    expect(Object.keys(audit.metrics)).toHaveLength(12);
    expect(audit.scorer.sha256).toBe("d35fc91a6db21d791dbdda11daf3856e9359f5701d54e3eefba20d88fecc02c0");
    expect(audit.scorer.controls).toEqual(["perfect", "empty", "answersOnly", "factsOnly"]);
    expect(createDefaultDomainRegistry().get("hotpotqa")).toBeNull();
    expect(verify("--out", path).exitCode).not.toBe(0);
    expect(readFileSync(path, "utf8")).toContain(audit.scorer.sha256);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("Hotpot verification refuses provider flags and alternate executable paths", () => {
  for (const args of [["--hal-profile", "openai"], ["--confirm-provider-calls"], ["--scorer", "other.py"]]) {
    const result = verify(...args);
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr.toString()).toContain("Only --out");
  }
});

test("private answers, metadata, IDs and extra fields cannot enter a Hotpot reader packet", async () => {
  const api = await import("../../src/evaluation/index.ts");
  expect(typeof api.hotpotPacket).toBe("function");
  const context = Array.from({ length: 10 }, (_, i) => ["Story " + i, ["One.", "Two."]]);
  const item = { _id: "private", question: "Which story?", context, answer: "secret", type: "bridge",
    level: "hard", supporting_facts: [["Story 0", 0]], note: "do not forward" };
  expect(api.hotpotPacket(item)).toEqual({ question: item.question, context });
  for (let count = 2; count <= 10; count++) {
    expect(api.hotpotPacket({ ...item, context: context.slice(0, count) }).context).toHaveLength(count);
  }
  for (const bad of [context.slice(0, 1), [...context, ["extra", ["more"]]], [...context.slice(1), context[1]], [...context.slice(1), ["Title", [42]]]]) {
    expect(() => api.hotpotPacket({ ...item, context: bad })).toThrow();
  }
});

test("development format check refuses unpinned corpus bytes", () => {
  const result = verify("--dev-check", "evaluation/hotpotqa/fixtures.json");
  expect(result.exitCode).not.toBe(0);
  expect(result.stderr.toString()).toContain("Development checksum mismatch");
});

test("sentence export preserves Unicode, rejects title or reference pointers, mismatched source and sentence 902", async () => {
  const { hotpotPrediction } = await import("../../src/evaluation/hotpot.ts");
  const { sha256Digest } = await import("../../src/contracts/index.ts");
  const rawContent = JSON.stringify({ question: "Where?", context: [
    ["Björk / 石", ["One.", "Two.", "Three.", "Four.", "Five."]], ["Other", ["Text."]],
  ] });
  const source = { rawContent, contentHash: sha256Digest(rawContent), evidenceId: "id", artifactKind: "passages" };
  const citation = { contentHash: source.contentHash, evidenceId: "id", role: "passages", locator: "/context/0/1/4" as const };
  const draft = { domainLabel: "response", statement: "Dawn", supportingCitations: [citation],
    contradictoryCitations: [], missingPrerequisites: [] };
  expect(hotpotPrediction(draft, source).sp).toEqual([["Björk / 石", 4]]);
  for (const locator of ["/context/0/1/902", "/context/0/0", "/context/0/1/04", "/question"] as const) {
    expect(() => hotpotPrediction({ ...draft, supportingCitations: [{ ...citation, locator }] }, source)).toThrow();
  }
  expect(() => hotpotPrediction(draft, { ...source, evidenceId: "other" })).toThrow();
});
