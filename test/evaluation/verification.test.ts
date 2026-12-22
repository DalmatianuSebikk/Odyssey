import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function verify(...args: string[]) {
  return Bun.spawnSync({ cmd: ["bun", "run", "verify:hal", ...args], stdout: "pipe", stderr: "pipe",
    env: { PATH: process.env.PATH ?? "", HOME: tmpdir() },
  });
}

test("offline verification checks the fixed HAL + knowledge schedule, evidence and controls", () => {
  const root = mkdtempSync(join(tmpdir(), "hal-verification-"));
  try {
    const path = join(root, "first.json");
    const result = verify("--out", path);
    expect(result.stderr.toString()).not.toContain("Script not found");
    expect(result.exitCode).toBe(0);
    const audit = JSON.parse(readFileSync(path, "utf8"));
    expect(audit).toMatchObject({
      schema: "odyssey-hal-verification-v1", synthetic: true, ok: true,
      summary: { scheduled: 18, passed: 18, referencesDelivered: 18, evidenceRetained: 18,
        controlWithoutReferences: 9, unchangedAfterLabelSwap: 9, stableCases: 9 },
    });
    expect(audit.attempts).toHaveLength(18);
    for (const item of audit.attempts) {
      expect(item.issues).toEqual([]);
      expect(item.accepted.draft.statement.length).toBeGreaterThan(0);
      expect(item.accepted.rawOutput.domainLabel).toBe(item.accepted.draft.domainLabel);
      expect(item.request.knowledgeReferences.length).toBeGreaterThanOrEqual(2);
      expect(JSON.stringify(item.request)).not.toContain(item.caseId);
      expect(item.request.untrustedEvidence.length).toBeGreaterThan(0);
    }
    const next = verify("--compare", path);
    expect(next.exitCode).toBe(0);
    expect(next.stdout.toString()).toContain("18 paired attempts");
    const altered = JSON.parse(JSON.stringify(audit));
    altered.attempts[0].accepted.draft.statement = "Unexplained drift";
    writeFileSync(path, JSON.stringify(altered));
    const delta = join(root, "drift.json");
    const drift = verify("--compare", path, "--out", delta);
    expect(drift.stdout.toString()).toContain("sample-41/1");
    expect(drift.exitCode).not.toBe(0);
    expect(JSON.parse(readFileSync(delta, "utf8")).ok).toBe(false);
    const badRecord = JSON.parse(JSON.stringify(audit));
    badRecord.attempts[0].accepted.rawOutput.statement = "Unrecorded change";
    writeFileSync(path, JSON.stringify(badRecord));
    expect(verify("--compare", path).exitCode).not.toBe(0);
    audit.attempts.reverse();
    writeFileSync(path, JSON.stringify(audit));
    expect(verify("--compare", path).exitCode).toBe(0);
    const duplicate = JSON.parse(JSON.stringify(audit));
    duplicate.attempts[0] = duplicate.attempts[1];
    writeFileSync(path, JSON.stringify(duplicate));
    expect(verify("--compare", path).exitCode).not.toBe(0);
    expect(audit.summary).toMatchObject({ ruleVerdicts: 12, ruleAbstentions: 6, rawDraftsMatched: 18, sameAnswerWithoutKnowledge: 9 });
    expect(audit.controls.every((row: { originalHash: string; swappedHash: string }) =>
      row.originalHash === row.swappedHash)).toBe(true);
    audit.fixtureHash = "different";
    writeFileSync(path, JSON.stringify(audit));
    expect(verify("--compare", path).exitCode).not.toBe(0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("offline verification rejects provider overrides and refuses to replace a report", () => {
  const attempt = verify("--hal-profile", "openai");
  expect(attempt.exitCode).not.toBe(0);
  expect(attempt.stderr.toString()).toContain("Only --out");
  const root = mkdtempSync(join(tmpdir(), "hal-existing-"));
  try {
    const path = join(root, "existing");
    writeFileSync(path, "preserve");
    expect(verify("--out", path).exitCode).not.toBe(0);
    expect(readFileSync(path, "utf8")).toBe("preserve");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("regrading rejects a wrong answer, fake evidence, missing conflict, missing reason and non-delivery", async () => {
  const api = await import("../../src/evaluation/index.ts");
  expect(typeof api.gradeCapture).toBe("function");
  const source = { sourceId: "card", evidenceId: "e1", artifactKind: "page", contentHash: "sha256:abc" };
  const expected = { label: "inconclusive", support: ["card:/url"], conflict: ["card:/brand"], missing: ["conflict"] };
  const cite = { evidenceId: "e1", role: "page", contentHash: source.contentHash, locator: "/url" };
  const draft = { domainLabel: expected.label, statement: "The records conflict.",
    supportingCitations: [cite], contradictoryCitations: [{ ...cite, locator: "/brand" }],
    missingPrerequisites: [{ code: "conflict", description: "Conflicting records." }] };
  const grade = (change: object) => api.gradeCapture(expected, [source], { ...draft, ...change });
  expect(grade({})).toEqual([]);
  expect(grade({ domainLabel: "supported-suspicion" })).toContain("label");
  expect(grade({ statement: "  " })).toContain("statement");
  for (const bad of [{ evidenceId: "fake" }, { contentHash: "wrong" }, { role: "other" }, { locator: "/other" }]) {
    expect(grade({ supportingCitations: [{ ...cite, ...bad }] })).toContain("support");
  }
  expect(grade({ contradictoryCitations: [] })).toContain("conflict");
  expect(grade({ missingPrerequisites: [] })).toContain("prerequisites");
  expect(api.gradeCapture(expected, [source], null)).toEqual(["no-delivery"]);
});
