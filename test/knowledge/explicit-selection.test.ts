import { expect, test } from "bun:test";
import { formatRunOutcome } from "../../src/cli/format.ts";
import { resolve } from "node:path";
import { ChandraSupervisor, createDefaultM0Policy, SAL_REVIEW_CAPABILITY } from "../../src/chandra/index.ts";
import { sha256Digest, type KnowledgeReferenceSource } from "../../src/contracts/index.ts";
import { createDefaultDomainRegistry, CVE_DCS_DECLARATION } from "../../src/discovery/index.ts";
import { createDefaultMockHalAdapter, OdysseyHarness } from "../../src/harness/index.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { createAdapterSalCritic } from "../../src/sal/index.ts";

const missionId = "reference-parity";
const root = resolve("fixtures/m0-cve");
const guides: KnowledgeReferenceSource[] = ["a", "b"].map((referenceId) => ({
  referenceId, extensionId: "skill.example", extensionType: "skill", extensionVersion: "1.0.0",
  title: "Guide " + referenceId, sourceId: "example", sourceRevision: null, licence: "MIT",
  contentHash: sha256Digest("Text " + referenceId), content: "Text " + referenceId,
}));

for (const mode of ["legacy", "equal", "constrained"]) {
  test(`both consumers prefer eligible explicit guides within their own allowance (${mode})`, async () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    try {
      const policy = createDefaultM0Policy({ missionId, allowedFixtureRoots: [root] });
      const registry = createDefaultDomainRegistry();
      const budget = (knowledge: number) => ({ profile: "custom" as const, custom: { knowledge } });
      const harness = new OdysseyHarness({
        store, registry,
        supervisor: new ChandraSupervisor({ ...policy, allowedCapabilities: [...policy.allowedCapabilities, SAL_REVIEW_CAPABILITY] }),
        salCritic: createAdapterSalCritic(createDefaultMockHalAdapter(registry)),
        knowledgeSource: { selectReferences: () => guides },
        explicitReferenceIds: ["b", "unavailable"],
        ...(mode === "legacy" ? {} : { contextConfiguration: { hal: budget(135), sal: budget(mode === "equal" ? 135 : 1) } }),
      });
      const { domainId, domainRevision, dcsVersion } = CVE_DCS_DECLARATION;
      const result = await harness.runAssessment({
        missionId, runId: "first", objective: "Review the available information.",
        domainId, domainRevision, dcsVersion, questionId: "applicability",
        artifacts: ["inventory", "advisory"].map((role) => ({
          sourceId: role + ".json", artifactKind: role, mediaType: "application/json",
          sourcePath: resolve(root, "case-02-unaffected", role + ".json"),
        })),
        ...(mode === "legacy" ? { limits: { softBudget: 1140, hardLimit: 8000, modelContextCapacity: 16000 } } : {}),
      });
      expect(result.ok).toBe(true);
      expect(formatRunOutcome(result).includes("unavailable")).toBe(true);
      const snapshots = store.listContextSnapshots(missionId, "first");
      const selection = (consumer: string) => snapshots.find((entry) => entry.consumer === consumer)?.knowledgeSelection;
      expect(selection("hal")?.included.map((item) => item.referenceId)).toEqual(["b"]);
      expect(selection("sal")?.included.map((item) => item.referenceId)).toEqual(mode === "constrained" ? [] : ["b"]);
      if (mode === "constrained") expect(selection("sal")?.omitted.some((item) => item.referenceId === "b")).toBe(true);
      for (const consumer of ["hal", "sal"]) {
        expect(selection(consumer)?.limitations.join(" ")).toContain("unavailable");
      }
    } finally {
      store.close();
    }
  });
}
