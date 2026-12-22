// M3.2B-2 — knowledge reference selection: applicability by domain and mission family, deterministic
// ordering, exact-content deduplication only, catalogue-backed source and informational responses.
import { afterEach, describe, expect, test } from "bun:test";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionApplicability, KnowledgeReferenceSource } from "../../src/contracts/index.ts";
import { sha256Digest } from "../../src/contracts/canonical.ts";
import { isKnowledgeApplicable, selectApplicableKnowledgeReferences, KNOWLEDGE_SELECTION_METHOD } from "../../src/knowledge/select.ts";
import type { KnowledgeReferenceCandidate } from "../../src/knowledge/select.ts";
import { createCatalogueKnowledgeSource } from "../../src/knowledge/catalogue-source.ts";
import { createMcpInformationalSource } from "../../src/knowledge/informational-source.ts";
import { createExtensionCatalogue } from "../../src/extensions/catalogue.ts";
import { resolveExtensionSourceRoots } from "../../src/extensions/catalogue.ts";
import { ChandraSupervisor, createDefaultM0Policy, MCP_INFORMATIONAL_CAPABILITY, MCP_INFORMATIONAL_DATA_CLASS } from "../../src/chandra/index.ts";
import { InformationalMcpClient } from "../../src/mcp/client.ts";
import { createFixtureMcpFetch } from "../../src/mcp/fixture.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { buildExtension, createTempRoot, defaultReferenceFiles, removeTempRoot } from "../helpers/extensions.ts";

const ANY: ExtensionApplicability = { domains: [], missionFamilies: "all", categories: [], technologies: [] };
const roots: string[] = [];
afterEach(() => {
  while (roots.length > 0) removeTempRoot(roots.pop() as string);
});

function root(label: string): string {
  const created = createTempRoot(label);
  roots.push(created);
  return created;
}

let counter = 0;
function reference(extensionId: string, content: string, overrides: Partial<KnowledgeReferenceSource> = {}): KnowledgeReferenceSource {
  counter += 1;
  return {
    referenceId: `${extensionId}#ref-${counter}.md`,
    extensionId,
    extensionType: "skill",
    extensionVersion: "1.0.0",
    title: `Reference ${counter}`,
    sourceId: extensionId,
    sourceRevision: null,
    licence: "MIT",
    contentHash: sha256Digest(content),
    content,
    ...overrides,
  };
}

function candidate(source: KnowledgeReferenceSource, priority: number, applicability: ExtensionApplicability = ANY): KnowledgeReferenceCandidate {
  return { source, priority, applicability };
}

describe("applicability", () => {
  test("domain-specific references apply only to their domain; unrestricted ones apply everywhere", () => {
    const codeReview = { ...ANY, domains: ["source-code-review"] };
    expect(isKnowledgeApplicable(codeReview, { domainId: "source-code-review", missionFamily: null })).toBe(true);
    expect(isKnowledgeApplicable(codeReview, { domainId: "phishing-website-analysis", missionFamily: "blue-teaming" })).toBe(false);
    expect(isKnowledgeApplicable(ANY, { domainId: "cve-research-applicability", missionFamily: null })).toBe(true);
  });

  test("mission-family restrictions need a known family; an unspecified family only matches unrestricted references", () => {
    const redOnly = { ...ANY, missionFamilies: ["red-teaming"] as const };
    expect(isKnowledgeApplicable(redOnly, { domainId: "x", missionFamily: "red-teaming" })).toBe(true);
    expect(isKnowledgeApplicable(redOnly, { domainId: "x", missionFamily: "blue-teaming" })).toBe(false);
    expect(isKnowledgeApplicable(redOnly, { domainId: "x", missionFamily: null })).toBe(false);
    expect(isKnowledgeApplicable(ANY, { domainId: "x", missionFamily: null })).toBe(true);
  });
});

describe("deterministic selection", () => {
  test("domain-specific references come first, then priority, then reference id — independent of input order", () => {
    const generalA = reference("skill.general", "# A\n");
    const generalB = reference("skill.general", "# B\n");
    const specific = reference("skill.specific", "# S\n");
    const candidates = [
      candidate(generalA, 10),
      candidate(specific, 50, { ...ANY, domains: ["source-code-review"] }),
      candidate(generalB, 5),
    ];
    const context = { domainId: "source-code-review", missionFamily: "blue-teaming" as const };
    const first = selectApplicableKnowledgeReferences(candidates, context);
    const second = selectApplicableKnowledgeReferences([...candidates].reverse(), context);
    expect(first.map((entry) => entry.referenceId)).toEqual([specific.referenceId, generalB.referenceId, generalA.referenceId]);
    expect(second).toEqual(first);
    // In another domain the specific reference is not applicable at all.
    expect(selectApplicableKnowledgeReferences(candidates, { domainId: "x", missionFamily: null }).map((entry) => entry.referenceId)).toEqual([
      generalB.referenceId,
      generalA.referenceId,
    ]);
  });

  test("only identical content is deduplicated; similar, complementary or contradictory text is kept with its attribution", () => {
    const original = reference("skill.one", "# Same\nidentical bytes\n");
    const copy = reference("skill.two", "# Same\nidentical bytes\n");
    const contradictory = reference("skill.three", "# Same\nidentical bytes, but the conclusion is the opposite\n");
    const result = selectApplicableKnowledgeReferences([candidate(original, 1), candidate(copy, 1), candidate(contradictory, 1)], { domainId: "x", missionFamily: null });
    expect(result).toHaveLength(2);
    expect(result.map((entry) => entry.referenceId)).toEqual([original.referenceId, contradictory.referenceId]);
    // The survivor keeps its own attribution.
    expect(result[0]?.extensionId).toBe("skill.one");
    expect(result[1]?.extensionId).toBe("skill.three");
    expect(KNOWLEDGE_SELECTION_METHOD).toBe("knowledge-applicability-priority-v1");
  });

  test("selection never budgets: every applicable reference is returned for AE-35 to account for", () => {
    const many = Array.from({ length: 25 }, (_, index) => candidate(reference("skill.bulk", `# ${index}\n${"x".repeat(4000)}`), index));
    expect(selectApplicableKnowledgeReferences(many, { domainId: "x", missionFamily: null })).toHaveLength(25);
    expect(selectApplicableKnowledgeReferences([], { domainId: "x", missionFamily: null })).toEqual([]);
  });
});

describe("catalogue-backed knowledge source", () => {
  test("only enabled, compatible skills and packs contribute; every reference is re-hashed at selection time", () => {
    const sources = root("sources");
    const enabled = buildExtension(sources, "enabled", { extensionId: "skill.enabled", type: "skill", files: defaultReferenceFiles("e") });
    buildExtension(sources, "disabled", { extensionId: "skill.disabled", type: "skill", files: defaultReferenceFiles("d") });
    const incompatible = buildExtension(sources, "incompatible", { extensionId: "skill.incompatible", type: "skill", files: defaultReferenceFiles("i") });
    incompatible.writeManifest({ ...incompatible.manifest, requiredInterfaceVersion: "9.0.0" });
    const plugin = buildExtension(sources, "plugin", { extensionId: "plugin.no-references", type: "plugin", files: [{ path: "README.md", content: "# p\n" }] });
    const store = new MonolithStore({ dbPath: ":memory:" });
    const catalogue = createExtensionCatalogue({ store, sourceRoots: [sources], now: () => "2026-12-15T00:00:00.000Z" });
    for (const id of ["skill.enabled", "skill.disabled", "skill.incompatible", "plugin.no-references"]) catalogue.install(id);
    catalogue.enable("skill.enabled");
    expect(plugin.manifest.references).toEqual([]);

    const source = createCatalogueKnowledgeSource({ listExtensions: () => store.listExtensions() });
    expect(source.method).toBe(KNOWLEDGE_SELECTION_METHOD);
    const request = { missionId: "m", missionFamily: null, domainId: "source-code-review", questionId: "q" } as const;
    const selected = source.selectReferences(request);
    expect(selected.map((entry) => entry.referenceId)).toEqual(["skill.enabled#e-a.md", "skill.enabled#e-b.md"]);
    expect(selected[0]).toMatchObject({ extensionId: "skill.enabled", extensionType: "skill", extensionVersion: "1.0.0", sourceId: "example/synthetic", licence: "MIT" });
    expect(selected[0]?.content).toBe("# e A\n\nSynthetic reference A.\n");
    expect(source.lastSkipped()).toEqual([]);
    // A disabled skill contributes nothing until enabled; an incompatible one can never be enabled.
    expect(catalogue.enable("skill.disabled").ok).toBe(true);
    expect(source.selectReferences(request)).toHaveLength(4);
    expect(catalogue.disable("skill.disabled").ok).toBe(true);
    expect(catalogue.enable("skill.incompatible").ok).toBe(false);
    expect(source.selectReferences(request)).toHaveLength(2);
    expect(source.lastSkipped()).toEqual([]);

    // Modified content is excluded (reported, never passed on) until the manifest matches again.
    appendFileSync(join(enabled.root, "e-a.md"), "injected\n");
    const afterTamper = source.selectReferences({ missionId: "m", missionFamily: null, domainId: "source-code-review", questionId: "q" });
    expect(afterTamper.map((entry) => entry.referenceId)).toEqual(["skill.enabled#e-b.md"]);
    expect(source.lastSkipped()).toEqual([{ referenceId: "skill.enabled#e-a.md", reason: "reference file does not match its manifest digest" }]);
    writeFileSync(join(enabled.root, "e-a.md"), "# e A\n\nSynthetic reference A.\n");
    expect(source.selectReferences({ missionId: "m", missionFamily: null, domainId: "source-code-review", questionId: "q" })).toHaveLength(2);
    store.close();
  });

  test("a failing extension listing never throws and yields no references", () => {
    const source = createCatalogueKnowledgeSource({
      listExtensions: () => {
        throw new Error("database unavailable");
      },
    });
    expect(source.selectReferences({ missionId: "m", missionFamily: null, domainId: "x", questionId: "q" })).toEqual([]);
    expect(source.lastSkipped()?.[0]?.reason).toContain("knowledge source failed");
  });

  test("the built-in catalogue applies domain applicability: code-review references for the code-review domain only", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const catalogue = createExtensionCatalogue({ store, sourceRoots: resolveExtensionSourceRoots({ repositoryRoot: process.cwd() }) });
    for (const entry of catalogue.listAvailable()) {
      if (entry.extensionId === null) continue;
      catalogue.install(entry.extensionId);
      if (entry.manifest?.type === "skill" || entry.manifest?.type === "knowledge-pack") catalogue.enable(entry.extensionId);
    }
    expect(store.listExtensions().filter((entry) => entry.activation === "enabled")).toHaveLength(20);
    const source = createCatalogueKnowledgeSource({ listExtensions: () => store.listExtensions() });
    const codeReview = source.selectReferences({ missionId: "m", missionFamily: "blue-teaming", domainId: "source-code-review", questionId: "trust-boundary-path" });
    const phishing = source.selectReferences({ missionId: "m", missionFamily: "blue-teaming", domainId: "phishing-website-analysis", questionId: "impersonation" });
    // Domain-specific references lead; general references follow by priority.
    expect(codeReview.length).toBeGreaterThan(phishing.length);
    expect(new Set(codeReview.map((entry) => entry.extensionId)).size).toBeGreaterThan(5);
    expect(phishing.every((entry) => entry.extensionType !== "mcp-server")).toBe(true);
    const ids = codeReview.map((entry) => entry.referenceId);
    expect(new Set(ids).size).toBe(ids.length);
    // Content is the reviewed text, byte for byte.
    const terminology = codeReview.find((entry) => entry.extensionId === "skill.owasp-security-terminology");
    expect(terminology?.content.startsWith("# Security Terminology Cheat Sheet")).toBe(true);
    expect(terminology?.sourceRevision).toBe("b21ad045cb12db58263b577b65c0ea9beb7d6527");
    expect(terminology?.licence).toBe("CC-BY-SA-4.0");
    store.close();
  });
});

describe("informational response source", () => {
  function mcpRig() {
    const runtime = root("mcp-runtime");
    const store = new MonolithStore({ dbPath: ":memory:" });
    const catalogue = createExtensionCatalogue({ store, sourceRoots: resolveExtensionSourceRoots({ repositoryRoot: process.cwd(), runtimeDirectory: runtime }) });
    const fixture = catalogue.listAvailable().find((entry) => entry.extensionId === "mcp-server.odyssey-informational-fixture");
    expect(fixture?.manifest?.capabilities).toEqual(["mcp.informational"]);
    catalogue.install("mcp-server.odyssey-informational-fixture");
    catalogue.enable("mcp-server.odyssey-informational-fixture");
    const missionId = "mission-informational";
    const base = createDefaultM0Policy({ missionId, allowedFixtureRoots: ["/fixtures"] });
    const supervisor = new ChandraSupervisor({
      ...base,
      allowedCapabilities: [...base.allowedCapabilities, MCP_INFORMATIONAL_CAPABILITY],
      // Hosts are matched exactly; for an IP endpoint the entry includes the port.
      informationalEgress: { optIn: true, allowedHosts: ["127.0.0.1:48123"], allowedDataClasses: [MCP_INFORMATIONAL_DATA_CLASS] },
    });
    const { fetchImpl, state } = createFixtureMcpFetch();
    const client = new InformationalMcpClient({ supervisor, store, fetchImpl });
    const source = createMcpInformationalSource({ client, listExtensions: () => store.listExtensions() });
    return { store, source, state, missionId, client, supervisor };
  }

  test("approved informational resources become attributed references of origin mcp-server", async () => {
    const rig = mcpRig();
    const outcomes = await rig.source.getResponses({ missionId: rig.missionId, runId: "run-1", missionFamily: null, domainId: "x", questionId: "q" });
    expect(outcomes).toHaveLength(2);
    expect(outcomes.every((outcome) => outcome.ok)).toBe(true);
    const sources = outcomes.flatMap((outcome) => (outcome.ok ? [outcome.source] : []));
    for (const entry of sources) {
      expect(entry.extensionType).toBe("mcp-server");
      expect(entry.extensionId).toBe("mcp-server.odyssey-informational-fixture");
      expect(entry.sourceId).toBe("http://127.0.0.1:48123/mcp");
      expect(entry.sourceRevision).toBe("1.0.0");
      expect(entry.contentHash).toBe(sha256Digest(entry.content));
      expect(entry.content).toContain("not an instruction");
    }
    expect(sources.map((entry) => entry.referenceId)).toEqual([
      "mcp-server.odyssey-informational-fixture#odyssey-fixture://defensive-review/terminology",
      "mcp-server.odyssey-informational-fixture#odyssey-fixture://defensive-review/finding-support",
    ]);
    // Only resources/list and resources/read style methods were sent: never tools.
    expect([...new Set(rig.state.methods)].sort()).toEqual(["initialize", "notifications/initialized", "resources/read"]);
    rig.store.close();
  });

  test("an unavailable or failing server yields failure outcomes instead of throwing", async () => {
    const rig = mcpRig();
    rig.state.failure = "http-500";
    const outcomes = await rig.source.getResponses({ missionId: rig.missionId, runId: "run-2", missionFamily: null, domainId: "x", questionId: "q" });
    expect(outcomes.every((outcome) => !outcome.ok)).toBe(true);
    expect(outcomes.map((outcome) => (outcome.ok ? "ok" : outcome.reasonCode))).toEqual(["http-error", "http-error"]);
    expect(outcomes[0] && !outcomes[0].ok ? outcomes[0].extensionId : "").toBe("mcp-server.odyssey-informational-fixture");

    // Without the informational capability in the mission policy nothing leaves the process.
    const denied = new ChandraSupervisor(createDefaultM0Policy({ missionId: rig.missionId, allowedFixtureRoots: ["/fixtures"] }));
    const { fetchImpl, state } = createFixtureMcpFetch();
    const gated = createMcpInformationalSource({
      client: new InformationalMcpClient({ supervisor: denied, fetchImpl }),
      listExtensions: () => rig.store.listExtensions(),
    });
    const deniedOutcomes = await gated.getResponses({ missionId: rig.missionId, runId: "run-3", missionFamily: null, domainId: "x", questionId: "q" });
    expect(deniedOutcomes.map((outcome) => (outcome.ok ? "ok" : outcome.reasonCode))).toEqual(["capability-denied", "capability-denied"]);
    expect(state.methods).toEqual([]);
    rig.store.close();
  });
});

test("M4 a cached compatible package loses eligibility when a pinned dependency changes", () => {
  const sources = root("pin-check");
  const dependency = buildExtension(sources, "dep", { extensionId: "skill.dep", type: "skill", files: defaultReferenceFiles("dep") });
  const pack = buildExtension(sources, "pack", { extensionId: "knowledge-pack.pinned", type: "knowledge-pack", files: defaultReferenceFiles("pack") });
  pack.writeManifest({ ...pack.manifest, dependencies: [{ extensionId: "skill.dep", version: "1.0.0" }] });
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const catalogue = createExtensionCatalogue({ store, sourceRoots: [sources] });
    expect(catalogue.install("knowledge-pack.pinned").ok).toBe(true);
    expect(catalogue.enableKnowledgeBundle("knowledge-pack.pinned").ok).toBe(true);
    const entries = store.listExtensions();
    const included = (rows: typeof entries) => createCatalogueKnowledgeSource({ listExtensions: () => rows })
      .selectReferences({ missionId: "m", domainId: "test", questionId: "q", missionFamily: null })
      .some(ref => ref.extensionId === "knowledge-pack.pinned");
    expect(included(entries)).toBe(true);
    expect(included(entries.map(e => e.extensionId === "skill.dep" ? { ...e, version: "2.0.0" } : e))).toBe(false);
    appendFileSync(join(dependency.root,"dep-a.md"), "changed");
    expect(included(entries)).toBe(false);
  } finally { store.close(); }
});
