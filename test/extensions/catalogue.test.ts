// M3.2B-2 — extension catalogue: installation, verification, activation and removal are separate,
// auditable states. Nothing is executed or activated by installation.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { appendFileSync, cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionEvent, ExtensionLockEntry, ExtensionReviewRecord } from "../../src/contracts/index.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import {
  BUILT_IN_EXTENSION_SOURCE_ROOTS,
  createExtensionCatalogue,
  ExtensionCatalogue,
  resolveExtensionSourceRoots,
  type ExtensionStorePort,
} from "../../src/extensions/catalogue.ts";
import { REVIEWED_EXCLUDED_EXTENSIONS, REVIEWED_EXTERNAL_SOURCES, findExcludedExtension } from "../../src/extensions/reviewed-sources.ts";
import { currentHostEnvironment, type HostEnvironment } from "../../src/extensions/verify.ts";
import { buildExtension, createTempRoot, defaultReferenceFiles, removeTempRoot, syntheticSource } from "../helpers/extensions.ts";

const HOST: HostEnvironment = { ...currentHostEnvironment(), platform: "darwin", bunVersion: "1.4.4" };
const AT = "2026-12-15T10:00:00.000Z";
const roots: string[] = [];
afterEach(() => {
  while (roots.length > 0) removeTempRoot(roots.pop() as string);
});

function root(label: string): string {
  const created = createTempRoot(label);
  roots.push(created);
  return created;
}

/** In-memory store implementing the catalogue's persistence port; also records every event and review. */
function memoryStore(): ExtensionStorePort & { readonly events: ExtensionEvent[]; readonly reviews: ExtensionReviewRecord[] } {
  const entries = new Map<string, ExtensionLockEntry>();
  const events: ExtensionEvent[] = [];
  const reviews: ExtensionReviewRecord[] = [];
  return {
    events,
    reviews,
    getExtension: (id) => entries.get(id) ?? null,
    listExtensions: () => [...entries.values()].sort((a, b) => (a.extensionId < b.extensionId ? -1 : 1)),
    upsertExtension: (entry) => void entries.set(entry.extensionId, entry),
    setExtensionActivation: (id, activation) => {
      const existing = entries.get(id);
      if (existing) entries.set(id, { ...existing, activation });
    },
    deleteExtension: (id) => void entries.delete(id),
    recordExtensionEvent: (event) => {
      events.push({ ...event, sequence: events.length + 1 });
    },
    getExtensionReview: (id) => reviews.filter((review) => review.extensionId === id).at(-1) ?? null,
    listExtensionReviews: (id) => reviews.filter((review) => review.extensionId === id),
    recordExtensionReview: (review) => {
      const record = { ...review, sequence: reviews.length + 1 };
      reviews.push(record);
      return record;
    },
  };
}

function catalogue(sourceRoots: readonly string[], store = memoryStore(), now = () => AT) {
  return { store, catalogue: new ExtensionCatalogue({ store, host: HOST, sourceRoots, now }) };
}

describe("built-in extension tree", () => {
  test("every built-in manifest is valid and its content matches the inventory", () => {
    const { catalogue: builtins } = catalogue(resolveExtensionSourceRoots({ repositoryRoot: process.cwd() }));
    const available = builtins.listAvailable();
    expect(available.length).toBe(22);
    for (const source of available) {
      expect(source.manifest).not.toBeNull();
      expect(source.issues).toEqual([]);
      expect(source.duplicateIdentity).toBe(false);
    }
    expect(available.map((source) => source.extensionId).sort()).toEqual(
      [
        "knowledge-pack.odyssey-native",
        "knowledge-pack.odyssey-mcp-assessment",
        "knowledge-pack.odyssey-assessment-profiles",
        "knowledge-pack.odyssey-web-assessment",
        "knowledge-pack.odyssey-operational-methods",
        "knowledge-pack.odyssey-specialist-analysis",
        "knowledge-pack.odyssey-extended-analysis",
        "knowledge-pack.odyssey-defensive-web-baseline",
        "knowledge-pack.reviewed-defensive-security",
        "plugin.ae35-knowledge-selection",
        "mcp-server.odyssey-informational-fixture",
        "skill.trailofbits-fp-check",
        "skill.trailofbits-vulnerability-triage-brocards",
        "skill.redhat-secure-by-design",
        "skill.redhat-authorization",
        "skill.redhat-request-validation",
        "skill.redhat-vulnerability-management",
        "skill.meta-secpriv-detector-validator",
        "skill.getsentry-security-review",
        "skill.owasp-security-terminology",
        "skill.owasp-secure-code-review",
        "skill.cwe-weakness-reference",
      ].sort(),
    );
    // Imported skills carry a licence notice inside their inventory; nothing declares an executable interface.
    for (const source of available) {
      const manifest = source.manifest!;
      if (manifest.source.kind !== "native") {
        expect(manifest.source.licence.spdx).not.toBe("NOASSERTION");
        // Git sources pin a commit (40 hex); the CWE extract pins its archive by SHA-256 (64 hex).
        expect(manifest.source.revision).toMatch(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/);
        expect(manifest.files.some((file) => /LICEN[SC]E|NOTICE|ATTRIBUTION/.test(file.path))).toBe(true);
      }
      expect(manifest.execution === "none" || manifest.type === "plugin").toBe(true);
      expect(manifest.review.status).toBe("approved");
    }
    // The reviewed pack depends on exactly the eleven imported skills at their pinned versions.
    const pack = available.find((source) => source.extensionId === "knowledge-pack.reviewed-defensive-security")!.manifest!;
    expect(pack.dependencies).toHaveLength(11);
    expect(pack.dependencies.every((dependency) => dependency.extensionId.startsWith("skill."))).toBe(true);
  });

  test("the inventory sync script reports the committed manifests as current", () => {
    const proc = Bun.spawnSync({ cmd: ["bun", "run", "scripts/sync-extension-inventory.ts", "knowledge", "--check"], cwd: process.cwd(), stdout: "pipe", stderr: "pipe" });
    const output = new TextDecoder().decode(proc.stdout) + new TextDecoder().decode(proc.stderr);
    expect(proc.exitCode).toBe(0);
    expect(output).toContain("verified");
  });

  test("the reviewed-source register records what was imported, excluded and deferred", () => {
    expect(findExcludedExtension("mcp-server.cybermes")).not.toBeNull();
    expect(findExcludedExtension("mcp-server.cybermes")?.reason).toMatch(/target interaction|offensive/i);
    expect(findExcludedExtension("skill.trailofbits-fp-check")).toBeNull();
    expect(REVIEWED_EXTERNAL_SOURCES.length).toBeGreaterThanOrEqual(7);
    const cybermes = REVIEWED_EXTERNAL_SOURCES.find((record) => record.repository === "Zyrexnn/Cybermes")!;
    expect(cybermes.verdict).toBe("excluded");
    expect(cybermes.imported).toEqual([]);
    expect(cybermes.excluded.length).toBeGreaterThan(0);
    expect(cybermes.revision).toBe("657b5b27947cc614cc4b2f3752efa86f58317099");
    expect(REVIEWED_EXCLUDED_EXTENSIONS.map((record) => record.extensionId)).toEqual(["mcp-server.cybermes"]);
    // Every imported path resolves to an installed built-in skill identity; licences are recorded.
    const importedIds = new Set(REVIEWED_EXTERNAL_SOURCES.flatMap((record) => record.imported.map((entry) => entry.extensionId)));
    expect(importedIds.size).toBe(11);
    const { catalogue: builtins } = catalogue(resolveExtensionSourceRoots({ repositoryRoot: process.cwd() }));
    for (const extensionId of importedIds) {
      expect(builtins.listAvailable().some((source) => source.extensionId === extensionId)).toBe(true);
    }
    const cwe = REVIEWED_EXTERNAL_SOURCES.find((record) => record.repository === "cwe.mitre.org")!;
    expect(cwe.verdict).toBe("partially-imported");
    // The CWE extract is pinned by the SHA-256 of its source archive instead of a commit.
    expect(cwe.revision).toMatch(/^[0-9a-f]{64}$/);
    expect(cwe.imported.map((entry) => entry.extensionId)).toEqual(["skill.cwe-weakness-reference"]);
    for (const record of REVIEWED_EXTERNAL_SOURCES.filter((entry) => entry.verdict !== "deferred" && entry.repository !== "cwe.mitre.org")) {
      expect(record.revision).toMatch(/^[0-9a-f]{40}$/);
      expect(record.licence.length).toBeGreaterThan(0);
    }
  });
});

describe("catalogue lifecycle", () => {
  let sources: string;
  beforeEach(() => {
    sources = root("sources");
  });

  function skill(dir: string, extensionId: string, files = defaultReferenceFiles(dir)) {
    return buildExtension(sources, dir, { extensionId, type: "skill", files });
  }

  test("install records a disabled lock entry with a fresh compatibility decision and an auditable event", () => {
    skill("alpha", "skill.alpha");
    const { store, catalogue: cat } = catalogue([sources]);
    expect(cat.listInstalled()).toEqual([]);
    const result = cat.install("skill.alpha");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.message).toContain("installed");
    const entry = store.getExtension("skill.alpha")!;
    expect(entry.activation).toBe("disabled");
    expect(entry.version).toBe("1.0.0");
    expect(entry.compatibility.status).toBe("compatible");
    expect(entry.compatibility.checkedAt).toBe(AT);
    expect(entry.manifestHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(entry.contentRoot).toBe(join(sources, "alpha"));
    expect(store.events).toEqual([{ sequence: 1, extensionId: "skill.alpha", action: "install", decision: "allow", reasonCode: "installed", reason: expect.stringContaining("disabled"), recordedAt: AT }]);
  });

  test("installation is idempotent: re-installing unchanged content records a verify event, not an update", () => {
    skill("alpha", "skill.alpha");
    const { store, catalogue: cat } = catalogue([sources]);
    expect(cat.install("skill.alpha").ok).toBe(true);
    expect(cat.install("skill.alpha").ok).toBe(true);
    expect(store.listExtensions()).toHaveLength(1);
    expect(store.events.map((event) => [event.action, event.reasonCode])).toEqual([
      ["install", "installed"],
      ["verify", "reverified"],
    ]);
    const again = cat.install("skill.alpha");
    expect(again.ok).toBe(true);
    if (again.ok) {
      expect(again.message).toContain("already installed");
      expect(again.message).toContain("re-verified");
    }
  });

  test("enable requires a compatible decision and an approved review; disable and verify are explicit", () => {
    const pending = skill("pending", "skill.pending", defaultReferenceFiles("p"));
    pending.writeManifest({ ...pending.manifest, review: { ...pending.manifest.review, status: "pending" } });
    const { store, catalogue: cat } = catalogue([sources]);
    expect(cat.enable("skill.pending").ok).toBe(false);
    expect(cat.install("skill.pending").ok).toBe(true);
    const denied = cat.enable("skill.pending");
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.code).toBe("incompatible");
    expect(store.getExtension("skill.pending")?.activation).toBe("disabled");
    expect(store.events.at(-1)?.decision).toBe("deny");
    expect(store.events.at(-1)?.reason).toContain("review-not-approved");

    skill("alpha", "skill.alpha");
    expect(cat.install("skill.alpha").ok).toBe(true);
    const enabled = cat.enable("skill.alpha");
    expect(enabled.ok).toBe(true);
    expect(enabled.message).not.toMatch(/grants|authoriz/);
    expect(store.getExtension("skill.alpha")?.activation).toBe("enabled");
    expect(store.events.at(-1)?.reason).toContain("no runtime capability granted by activation");
    expect(cat.disable("skill.alpha").ok).toBe(true);
    expect(store.getExtension("skill.alpha")?.activation).toBe("disabled");

    const verified = cat.verify("skill.alpha");
    expect(verified.ok).toBe(true);
    expect(verified.ok && verified.decision?.status).toBe("compatible");
    expect(store.events.at(-1)).toMatchObject({ action: "verify", decision: "allow", reasonCode: "verified" });
    expect(cat.verifyAll()).toHaveLength(2);
  });

  test("dependencies are installed first at their exact pins; a missing or failing dependency blocks the dependent", () => {
    skill("alpha", "skill.alpha");
    const pack = buildExtension(sources, "pack", {
      extensionId: "knowledge-pack.pack",
      type: "knowledge-pack",
      files: [{ path: "README.md", content: "# pack\n" }],
      manifest: { references: [], dependencies: [{ extensionId: "skill.alpha", version: "1.0.0" }] },
    });
    const { store, catalogue: cat } = catalogue([sources]);
    expect(pack.manifest.dependencies[0]?.version).toBe("1.0.0");
    const result = cat.install("knowledge-pack.pack");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.installed.map((entry) => entry.extensionId)).toEqual(["skill.alpha", "knowledge-pack.pack"]);
    expect(store.getExtension("knowledge-pack.pack")?.compatibility.status).toBe("compatible");

    const missingPin = buildExtension(sources, "pack-missing", {
      extensionId: "knowledge-pack.pack-missing",
      type: "knowledge-pack",
      files: [{ path: "README.md", content: "# pack\n" }],
      manifest: { references: [], dependencies: [{ extensionId: "skill.absent", version: "1.0.0" }] },
    });
    const failed = cat.install(missingPin.manifest.extensionId);
    expect(failed.ok).toBe(false);
    if (!failed.ok) {
      expect(failed.code).toBe("dependency-failed");
      expect(failed.message).toContain("skill.absent");
    }
    expect(store.getExtension("knowledge-pack.pack-missing")).toBeNull();
    expect(store.events.filter((event) => event.decision === "deny").map((event) => [event.extensionId, event.reasonCode])).toContainEqual(["skill.absent", "not-available"]);
  });

  test("a dependency cycle is refused instead of recursing", () => {
    const a = buildExtension(sources, "a", {
      extensionId: "knowledge-pack.a",
      type: "knowledge-pack",
      files: [{ path: "README.md", content: "# a\n" }],
      manifest: { references: [], dependencies: [{ extensionId: "knowledge-pack.b", version: "1.0.0" }] },
    });
    buildExtension(sources, "b", {
      extensionId: "knowledge-pack.b",
      type: "knowledge-pack",
      files: [{ path: "README.md", content: "# b\n" }],
      manifest: { references: [], dependencies: [{ extensionId: "knowledge-pack.a", version: "1.0.0" }] },
    });
    const { store, catalogue: cat } = catalogue([sources]);
    const result = cat.install(a.manifest.extensionId);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("dependency-cycle");
    expect(store.listExtensions()).toEqual([]);
  });

  test("removal is refused while another installed extension depends on the entry, then allowed", () => {
    skill("alpha", "skill.alpha");
    const pack = buildExtension(sources, "pack", {
      extensionId: "knowledge-pack.pack",
      type: "knowledge-pack",
      files: [{ path: "README.md", content: "# pack\n" }],
      manifest: { references: [], dependencies: [{ extensionId: "skill.alpha", version: "1.0.0" }] },
    });
    const { store, catalogue: cat } = catalogue([sources]);
    cat.install("knowledge-pack.pack");
    const refused = cat.remove("skill.alpha");
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.code).toBe("has-dependents");
      expect(refused.message).toContain("knowledge-pack.pack");
    }
    expect(store.getExtension("skill.alpha")).not.toBeNull();
    expect(cat.remove("knowledge-pack.pack").ok).toBe(true);
    expect(cat.remove("skill.alpha").ok).toBe(true);
    expect(store.listExtensions()).toEqual([]);
    expect(cat.remove("skill.alpha").ok).toBe(false);
  });

  test("downgrades are refused unless explicitly allowed; updates preserve the activation state", () => {
    const alpha = skill("alpha", "skill.alpha");
    const { store, catalogue: cat } = catalogue([sources]);
    cat.install("skill.alpha");
    cat.enable("skill.alpha");

    // Source now declares an older version.
    alpha.writeManifest({ ...alpha.manifest, version: "0.9.0" });
    const downgrade = cat.update("skill.alpha");
    expect(downgrade.ok).toBe(false);
    if (!downgrade.ok) expect(downgrade.code).toBe("downgrade");
    expect(store.getExtension("skill.alpha")?.version).toBe("1.0.0");
    expect(cat.install("skill.alpha", { allowDowngrade: true }).ok).toBe(true);
    expect(store.getExtension("skill.alpha")?.version).toBe("0.9.0");
    expect(store.getExtension("skill.alpha")?.activation).toBe("enabled");

    // Source moves forward again: an update keeps activation and records an update event.
    alpha.writeManifest({ ...alpha.manifest, version: "1.1.0" });
    const updated = cat.update("skill.alpha");
    expect(updated.ok).toBe(true);
    expect(store.getExtension("skill.alpha")?.version).toBe("1.1.0");
    expect(store.getExtension("skill.alpha")?.activation).toBe("enabled");
    expect(store.events.at(-1)).toMatchObject({ action: "update", decision: "allow", reasonCode: "updated" });
    expect(store.events.filter((event) => event.reasonCode === "downgrade")).toHaveLength(1);
  });

  test("sync failure recovery: modified, untracked or missing content never replaces the previous lock entry", () => {
    const alpha = skill("alpha", "skill.alpha");
    const { store, catalogue: cat } = catalogue([sources]);
    cat.install("skill.alpha");
    cat.enable("skill.alpha");
    const before = store.getExtension("skill.alpha");

    appendFileSync(join(alpha.root, "alpha-a.md"), "injected\n");
    const tampered = cat.update("skill.alpha");
    expect(tampered.ok).toBe(false);
    if (!tampered.ok) {
      expect(tampered.code).toBe("content-invalid");
      expect(tampered.issues.map((issue) => issue.code)).toEqual(["content-modified"]);
    }
    expect(store.getExtension("skill.alpha")).toEqual(before);
    const whileModified = cat.verify("skill.alpha");
    expect(whileModified.ok && whileModified.decision?.status).toBe("incompatible");
    // The previous entry is preserved with its activation; only its compatibility decision is refreshed.
    expect(store.getExtension("skill.alpha")?.activation).toBe("enabled");

    // Restoring the bytes makes the same entry verify again.
    writeFileSync(join(alpha.root, "alpha-a.md"), "# alpha A\n\nSynthetic reference A.\n");
    const restored = cat.verify("skill.alpha");
    expect(restored.ok && restored.decision?.status).toBe("compatible");

    writeFileSync(join(alpha.root, "hooks.sh"), "#!/bin/sh\n");
    const untracked = cat.update("skill.alpha");
    expect(untracked.ok).toBe(false);
    if (!untracked.ok) expect(untracked.issues.map((issue) => issue.code)).toEqual(["untracked-content"]);
    rmSync(join(alpha.root, "hooks.sh"));
    rmSync(join(alpha.root, "alpha-b.md"));
    expect(cat.update("skill.alpha").ok).toBe(false);
    expect(store.getExtension("skill.alpha")).toEqual(before);
  });

  test("invalid manifests, duplicate identities and unknown ids are rejected and recorded", () => {
    const alpha = skill("alpha", "skill.alpha");
    const { store, catalogue: cat } = catalogue([sources]);
    const unknown = cat.install("skill.unknown");
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.code).toBe("not-available");
    expect(store.events.at(-1)).toMatchObject({ extensionId: "skill.unknown", action: "reject", decision: "deny", reasonCode: "not-available" });

    alpha.writeManifest({ ...alpha.manifest, version: "not-a-version" });
    const invalid = cat.install("skill.alpha");
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.code).toBe("invalid-manifest");
      expect(invalid.issues[0]?.message).toContain("version must be a semantic version");
    }
    expect(cat.listAvailable()[0]?.manifest).toBeNull();
    expect(store.listExtensions()).toEqual([]);
    alpha.writeManifest(alpha.manifest);

    const other = root("other-root");
    cpSync(alpha.root, join(other, "copy"), { recursive: true });
    const { catalogue: dual } = catalogue([sources, other]);
    const duplicated = dual.install("skill.alpha");
    expect(duplicated.ok).toBe(false);
    if (!duplicated.ok) expect(duplicated.code).toBe("duplicate-identity");
    expect(dual.listAvailable().every((source) => source.duplicateIdentity)).toBe(true);
  });

  test("reviewed-and-excluded extensions can never be installed", () => {
    buildExtension(sources, "cybermes", {
      extensionId: "mcp-server.cybermes",
      type: "mcp-server",
      files: [{ path: "README.md", content: "# impostor\n" }],
    });
    const { store, catalogue: cat } = catalogue([sources]);
    const result = cat.install("mcp-server.cybermes");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("review-excluded");
    expect(store.listExtensions()).toEqual([]);
    expect(store.events.at(-1)).toMatchObject({ action: "reject", decision: "deny", reasonCode: "review-excluded" });
  });

  test("incompatible extensions can be installed (as incompatible) but never enabled", () => {
    const beta = skill("beta", "skill.beta", defaultReferenceFiles("b"));
    beta.writeManifest({ ...beta.manifest, requiredInterfaceVersion: "9.0.0" });
    const { store, catalogue: cat } = catalogue([sources]);
    const installed = cat.install("skill.beta");
    expect(installed.ok).toBe(true);
    if (!installed.ok) return;
    expect(installed.decision?.status).toBe("incompatible");
    expect(installed.decision?.issues.map((issue) => issue.code)).toEqual(["interface-version-unsupported"]);
    expect(installed.entry?.activation).toBe("disabled");
    const enabled = cat.enable("skill.beta");
    expect(enabled.ok).toBe(false);
    if (!enabled.ok) expect(enabled.code).toBe("incompatible");
    expect(store.getExtension("skill.beta")?.activation).toBe("disabled");
  });

  test("inspect and update report not-installed instead of throwing", () => {
    const { catalogue: cat } = catalogue([sources]);
    expect(cat.inspect("skill.none")).toEqual({ available: null, installed: null });
    expect(cat.update("skill.none").ok).toBe(false);
    expect(cat.verify("skill.none").ok).toBe(false);
    expect(cat.enable("skill.none").ok).toBe(false);
    expect(cat.disable("skill.none").ok).toBe(false);
    expect(cat.remove("skill.none").ok).toBe(false);
    // Missing source roots are skipped.
    expect(cat.listAvailable()).toEqual([]);
    expect(new ExtensionCatalogue({ store: memoryStore(), host: HOST, sourceRoots: [join(sources, "absent")] }).listAvailable()).toEqual([]);
  });
});

describe("clean installation into an isolated runtime directory", () => {
  test("the catalogue persists lock entries and events in a fresh database and survives reopening", () => {
    const runtimeDir = root("runtime");
    const dbPath = join(runtimeDir, "odyssey.sqlite");
    const store = new MonolithStore({ dbPath });
    const cat = createExtensionCatalogue({ store, host: HOST, sourceRoots: resolveExtensionSourceRoots({ repositoryRoot: process.cwd() }), now: () => AT });
    expect(cat.listInstalled()).toEqual([]);
    for (const source of cat.listAvailable()) {
      if (source.extensionId === null) continue;
      const result = cat.install(source.extensionId);
      expect([source.extensionId, result.ok]).toEqual([source.extensionId, true]);
    }
    expect(cat.listInstalled()).toHaveLength(22);
    expect(cat.listInstalled().every((entry) => entry.activation === "disabled")).toBe(true);
    expect(cat.listInstalled().every((entry) => entry.compatibility.status === "compatible")).toBe(true);
    expect(store.listExtensionEvents()).toHaveLength(22);
    store.close();

    const reopened = new MonolithStore({ dbPath });
    expect(reopened.listExtensions()).toHaveLength(22);
    expect(reopened.listExtensionEvents()).toHaveLength(22);
    expect(reopened.getExtension("plugin.ae35-knowledge-selection")?.manifest.capabilities).toEqual(["knowledge.reference-selection"]);
    reopened.close();
  });

  test("operator extensions are discovered from <runtimeDir>/extensions and start pending, disabled and unactivatable", () => {
    const runtimeDir = root("runtime-op");
    const operatorRoot = join(runtimeDir, "extensions");
    mkdirSync(operatorRoot, { recursive: true });
    const operator = buildExtension(operatorRoot, "mine", {
      extensionId: "skill.mine",
      type: "skill",
      files: defaultReferenceFiles("m"),
      manifest: { source: syntheticSource({ kind: "operator" }) },
    });
    // Operator-supplied content has not been reviewed.
    operator.writeManifest({ ...operator.manifest, review: { ...operator.manifest.review, status: "pending" } });
    const sourceRoots = resolveExtensionSourceRoots({ repositoryRoot: process.cwd(), runtimeDirectory: runtimeDir });
    expect(sourceRoots).toHaveLength(BUILT_IN_EXTENSION_SOURCE_ROOTS.length + 1);
    expect(sourceRoots.at(-1)).toBe(operatorRoot);
    const store = memoryStore();
    const cat = new ExtensionCatalogue({ store, host: HOST, sourceRoots, now: () => AT });
    const result = cat.install("skill.mine");
    expect(result.ok).toBe(true);
    expect(store.getExtension("skill.mine")?.activation).toBe("disabled");
    expect(cat.enable("skill.mine").ok).toBe(false);
    // Resolving roots without a runtime directory does not invent an operator root.
    expect(resolveExtensionSourceRoots({ repositoryRoot: "/repo", runtimeDirectory: null })).toHaveLength(BUILT_IN_EXTENSION_SOURCE_ROOTS.length);
    expect(resolveExtensionSourceRoots({ repositoryRoot: "/repo" }).every((entry) => entry.startsWith("/repo"))).toBe(true);
  });

  test("operator review decisions persist in a fresh database and survive reopening bound to their manifest hash", () => {
    const runtimeDir = root("runtime-review");
    const operatorRoot = join(runtimeDir, "extensions");
    mkdirSync(operatorRoot, { recursive: true });
    buildExtension(operatorRoot, "mine", {
      extensionId: "skill.mine",
      type: "skill",
      files: defaultReferenceFiles("m"),
      manifest: { source: syntheticSource({ kind: "operator" }) },
    });
    const dbPath = join(runtimeDir, "odyssey.sqlite");
    const store = new MonolithStore({ dbPath });
    const sourceRoots = resolveExtensionSourceRoots({ repositoryRoot: process.cwd(), runtimeDirectory: runtimeDir });
    const cat = createExtensionCatalogue({ store, host: HOST, sourceRoots, now: () => AT });
    expect(cat.install("skill.mine").ok).toBe(true);
    expect(cat.review("skill.mine", { decision: "approved", reviewer: "sebastian", summary: "Read both references; benign guidance." }).ok).toBe(true);
    expect(cat.enable("skill.mine").ok).toBe(true);
    store.close();

    const reopened = new MonolithStore({ dbPath });
    expect(reopened.getExtensionReview("skill.mine")).toMatchObject({ decision: "approved", reviewer: "sebastian" });
    expect(reopened.getExtensionReview("skill.mine")?.manifestHash).toBe(reopened.getExtension("skill.mine")?.manifestHash);
    const again = createExtensionCatalogue({ store: reopened, host: HOST, sourceRoots, now: () => AT });
    expect(again.reviewStatus("skill.mine")?.status).toBe("approved");
    const verified = again.verify("skill.mine");
    expect(verified.ok && verified.decision?.status).toBe("compatible");
    reopened.close();
  });
});

describe("operator review lifecycle (M3.2B-3)", () => {
  let sources: string;
  beforeEach(() => {
    sources = root("review-sources");
  });

  function operatorSkill(extensionId: string, files = defaultReferenceFiles("r")) {
    return buildExtension(sources, extensionId, { extensionId, type: "skill", files, manifest: { source: syntheticSource({ kind: "operator" }) } });
  }

  const approval = { decision: "approved" as const, reviewer: "sebastian", summary: "Read every reference; reference material only.", limitations: ["Not evidence about any system"] };

  test("an operator-supplied manifest cannot approve itself: it installs pending and cannot be enabled", () => {
    operatorSkill("skill.selfish");
    const { store, catalogue: cat } = catalogue([sources]);
    const result = cat.install("skill.selfish");
    expect(result.ok).toBe(true);
    // The manifest declares "approved" (the scaffolding default) but the content is operator-supplied.
    expect(store.getExtension("skill.selfish")?.manifest.review.status).toBe("approved");
    expect(store.getExtension("skill.selfish")?.manifest.source.kind).toBe("operator");
    const review = cat.reviewStatus("skill.selfish");
    expect(review?.status).toBe("pending");
    expect(review?.origin).toBe("operator-declared-pending");
    expect(cat.lifecycle("skill.selfish")).toBe("pending");
    expect(result.ok ? result.decision?.status : null).toBe("incompatible");
    expect(result.ok ? result.decision?.issues.map((issue) => issue.code) : []).toContain("review-not-approved");
    const denied = cat.enable("skill.selfish");
    expect(denied.ok).toBe(false);
    expect(denied.message).toContain("pending");
    expect(store.getExtension("skill.selfish")?.activation).toBe("disabled");
  });

  test("approval is an explicit attributable action that unlocks enable; rejection blocks it and withdraws activation", () => {
    operatorSkill("skill.alpha");
    operatorSkill("skill.beta");
    const { store, catalogue: cat } = catalogue([sources]);
    expect(cat.install("skill.alpha").ok).toBe(true);
    expect(cat.install("skill.beta").ok).toBe(true);

    const approved = cat.review("skill.alpha", approval);
    expect(approved.ok).toBe(true);
    expect(approved.ok ? approved.review : null).toMatchObject({ decision: "approved", reviewer: "sebastian", manifestHash: store.getExtension("skill.alpha")?.manifestHash, limitations: approval.limitations });
    expect(store.reviews).toHaveLength(1);
    expect(cat.reviewStatus("skill.alpha")?.status).toBe("approved");
    expect(cat.reviewStatus("skill.alpha")?.origin).toBe("operator-decision");
    expect(cat.lifecycle("skill.alpha")).toBe("disabled");
    // Approval alone does not activate: enabling stays a separate recorded decision.
    expect(store.getExtension("skill.alpha")?.activation).toBe("disabled");
    expect(cat.enable("skill.alpha").ok).toBe(true);
    expect(cat.lifecycle("skill.alpha")).toBe("enabled");
    expect(store.events.filter((event) => event.extensionId === "skill.alpha").map((event) => [event.action, event.decision, event.reasonCode])).toEqual([
      ["install", "allow", "installed"],
      ["review", "allow", "review-approved"],
      ["enable", "allow", "enabled"],
    ]);

    const rejected = cat.review("skill.beta", { decision: "rejected", reviewer: "sebastian", summary: "Contains instructions to contact a live target." });
    expect(rejected.ok).toBe(true);
    expect(cat.reviewStatus("skill.beta")?.status).toBe("rejected");
    expect(cat.lifecycle("skill.beta")).toBe("rejected");
    const denied = cat.enable("skill.beta");
    expect(denied.ok).toBe(false);
    expect(!denied.ok && denied.code).toBe("review-rejected");
    expect(store.getExtension("skill.beta")?.activation).toBe("disabled");

    // Rejecting content that is active withdraws the activation.
    expect(cat.review("skill.alpha", { decision: "rejected", reviewer: "sebastian", summary: "Second look: the second reference is not benign." }).ok).toBe(true);
    expect(store.getExtension("skill.alpha")?.activation).toBe("disabled");
    expect(cat.enable("skill.alpha").ok).toBe(false);
    expect(store.events.at(-2)?.reasonCode).toBe("review-rejected");
  });

  test("a modified manifest or a changed source revision invalidates the previous approval", () => {
    const skill = operatorSkill("skill.moving");
    const { store, catalogue: cat } = catalogue([sources]);
    expect(cat.install("skill.moving").ok).toBe(true);
    expect(cat.review("skill.moving", approval).ok).toBe(true);
    expect(cat.enable("skill.moving").ok).toBe(true);

    // A new source revision changes the manifest: the content stays what it was, the pin did not.
    skill.writeManifest({ ...skill.manifest, source: { ...skill.manifest.source, revision: "1".repeat(40) } });
    const updated = cat.update("skill.moving");
    expect(updated.ok).toBe(true);
    expect(store.getExtension("skill.moving")?.manifest.source.revision).toBe("1".repeat(40));
    expect(store.getExtension("skill.moving")?.activation).toBe("disabled");
    expect(cat.reviewStatus("skill.moving")?.status).toBe("pending");
    expect(cat.reviewStatus("skill.moving")?.invalidatedByManifestChange).toBe(true);
    expect(cat.reviewStatus("skill.moving")?.note).toContain("does not carry over");
    expect(cat.enable("skill.moving").ok).toBe(false);
    expect(store.events.some((event) => event.extensionId === "skill.moving" && event.reasonCode === "approval-invalidated")).toBe(true);
    // The history keeps the earlier decision; it is simply not applied to the new manifest.
    expect(store.reviews).toHaveLength(1);
    expect(store.getExtensionReview("skill.moving")?.decision).toBe("approved");

    // Modified content is refused outright and the previous lock entry stays.
    writeFileSync(join(skill.root, "r-a.md"), "# r A\n\nQuietly changed after review.\n");
    const tampered = cat.update("skill.moving");
    expect(tampered.ok).toBe(false);
    expect(!tampered.ok && tampered.code).toBe("content-invalid");
    const reviewRefused = cat.review("skill.moving", approval);
    expect(reviewRefused.ok).toBe(false);
    expect(!reviewRefused.ok && reviewRefused.code).toBe("content-invalid");
  });

  test("review input is validated and only installed content can be reviewed", () => {
    operatorSkill("skill.alpha");
    const { store, catalogue: cat } = catalogue([sources]);
    const notInstalled = cat.review("skill.absent", approval);
    expect(notInstalled.ok).toBe(false);
    expect(!notInstalled.ok && notInstalled.code).toBe("not-installed");
    expect(store.events.at(-1)).toMatchObject({ extensionId: "skill.absent", action: "review", decision: "deny", reasonCode: "not-installed" });

    expect(cat.install("skill.alpha").ok).toBe(true);
    const before = store.events.length;
    const bad = cat.review("skill.alpha", { ...approval, reviewer: "   " });
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.code).toBe("invalid-review-input");
    expect(bad.ok ? "" : bad.message).toContain("reviewer");
    expect(cat.review("skill.alpha", { ...approval, decision: "maybe" }).ok).toBe(false);
    expect(cat.review("skill.alpha", { ...approval, summary: "" }).ok).toBe(false);
    expect(cat.review("skill.alpha", { ...approval, approvedBy: "someone" }).ok).toBe(false);
    expect(cat.review("skill.alpha", { ...approval, limitations: ["ok", ""] }).ok).toBe(false);
    expect(cat.review("skill.alpha", null).ok).toBe(false);
    expect(store.events.length).toBe(before);
    expect(store.reviews).toEqual([]);
    expect(cat.reviewStatus("skill.alpha")?.status).toBe("pending");
  });

  test("repository-shipped content keeps its shipped review; a declared exclusion is never overridden", () => {
    const shipped = buildExtension(sources, "shipped", {
      extensionId: "skill.shipped",
      type: "skill",
      files: defaultReferenceFiles("s"),
      manifest: { source: { kind: "external-repository", repository: "example/reviewed", url: null, revision: "2".repeat(40), licence: { spdx: "MIT", noticeFile: null, attribution: "Synthetic reviewed import" } } },
    });
    const excluded = operatorSkill("skill.declared-excluded");
    excluded.writeManifest({ ...excluded.manifest, review: { ...excluded.manifest.review, status: "excluded" } });
    const { store, catalogue: cat } = catalogue([sources]);
    expect(cat.install("skill.shipped").ok).toBe(true);
    expect(cat.reviewStatus("skill.shipped")).toMatchObject({ status: "approved", origin: "manifest-declared" });
    expect(cat.enable("skill.shipped").ok).toBe(true);
    // An operator can still withdraw approval for shipped content.
    expect(cat.review("skill.shipped", { decision: "rejected", reviewer: "sebastian", summary: "Withdrawn." }).ok).toBe(true);
    expect(store.getExtension("skill.shipped")?.activation).toBe("disabled");
    expect(cat.lifecycle("skill.shipped")).toBe("rejected");

    expect(cat.install("skill.declared-excluded").ok).toBe(true);
    expect(cat.reviewStatus("skill.declared-excluded")?.status).toBe("excluded");
    const lifted = cat.review("skill.declared-excluded", approval);
    expect(lifted.ok).toBe(false);
    expect(!lifted.ok && lifted.code).toBe("review-excluded");
    expect(cat.enable("skill.declared-excluded").ok).toBe(false);
    void shipped;
  });
});
