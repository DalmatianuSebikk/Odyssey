import { expect, test } from "bun:test";
import { buildManifest, inventory } from "../../scripts/audit-capabilities.ts";

test("the capability inventory is reproducible and ties six owners to code and offline checks", () => {
  const snapshot = buildManifest();
  expect(buildManifest()).toEqual(snapshot);
  expect([...new Set(snapshot.entries.map(item => item.owner))].sort())
    .toEqual(["AE-35", "CHANDRA", "DISCOVERY", "HAL", "MONOLITH", "SAL"]);
  expect(snapshot.entries.some(item => item.track === "experiment")).toBe(true);
  for (const item of snapshot.entries) {
    expect(item.stage).toBe("connected");
    expect(item.implementationDigest).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(item.testDigest).toMatch(/^sha256:[a-f0-9]{64}$/);
  }
});

test("duplicate capabilities and missing backing files fail the audit", () => {
  const entry = inventory[0]!;
  expect(() => buildManifest([entry, entry])).toThrow("Duplicate");
  expect(() => buildManifest([{ ...entry, check: "test/does-not-exist.test.ts" }])).toThrow();
  expect(() => buildManifest([])).toThrow("Empty");
  expect(buildManifest([entry]).digest).not.toBe(buildManifest().digest);
});

test("every source and experiment file has an owner and runtime evidence stays distinct", () => {
  const manifest = buildManifest();
  expect(manifest.coverage.length).toBeGreaterThan(150);
  expect(manifest.coverage.some(row => row.path === "src/web/static/mission.js")).toBe(true);
  expect(manifest.coverage.some(row => row.path === "src/ae35/compiler.ts" && row.owner === "AE-35")).toBe(true);
  expect(manifest.coverage.every(row => row.digest.startsWith("sha256:"))).toBe(true);
  expect(manifest.qualification.empirical).toBe(false);
  expect(manifest.qualification.production).toBe(false);
});

test("the release inventory reads all live domain, reasoning and policy registrations", () => {
  const { registry } = buildManifest();
  expect(registry.domains).toHaveLength(3);
  expect(registry.domains.every(d => d.questions.length > 0 && d.reasoningProducer)).toBe(true);
  expect(registry.heuristics).toHaveLength(7);
  expect(registry.primitives).toHaveLength(14);
  expect(registry.statistics).toHaveLength(13);
  expect(registry.policy.optIn).toContain("mission.recall");
});
