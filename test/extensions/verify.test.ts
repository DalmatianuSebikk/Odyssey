// M3.2B-2 — content integrity verification and host/dependency/review compatibility decisions.
import { afterEach, describe, expect, test } from "bun:test";
import { appendFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionLockEntry, ExtensionManifest } from "../../src/contracts/index.ts";
import { canonicalManifestHash } from "../../src/extensions/manifest.ts";
import {
  compareSemver,
  currentHostEnvironment,
  evaluateExtensionCompatibility,
  isInterfaceCompatible,
  ODYSSEY_VERSION,
  parseSemver,
  verifyExtensionIntegrity,
  type HostEnvironment,
} from "../../src/extensions/verify.ts";
import { buildExtension, createTempRoot, defaultReferenceFiles, removeTempRoot } from "../helpers/extensions.ts";

const roots: string[] = [];
afterEach(() => {
  while (roots.length > 0) removeTempRoot(roots.pop() as string);
});

function root(label: string): string {
  const created = createTempRoot(label);
  roots.push(created);
  return created;
}

const HOST: HostEnvironment = { odysseyVersion: ODYSSEY_VERSION, interfaceVersion: "1.0.0", platform: "darwin", bunVersion: "1.4.4" };
const AT = "2026-12-15T00:00:00.000Z";

function lockEntry(manifest: ExtensionManifest, overrides: Partial<ExtensionLockEntry> = {}): ExtensionLockEntry {
  return {
    extensionId: manifest.extensionId,
    type: manifest.type,
    version: manifest.version,
    manifest,
    manifestHash: canonicalManifestHash(manifest),
    contentRoot: "/synthetic",
    installedAt: AT,
    activation: "disabled",
    compatibility: { status: "compatible", checkedAt: AT, issues: [] },
    ...overrides,
  };
}

function withManifest(manifest: ExtensionManifest, patch: Partial<ExtensionManifest>): ExtensionManifest {
  return { ...manifest, ...patch };
}

describe("semver and interface compatibility", () => {
  test("parses and orders semantic versions, pre-releases included", () => {
    expect(parseSemver("1.2.3-rc.1")).toEqual({ major: 1, minor: 2, patch: 3, prerelease: ["rc", "1"] });
    expect(parseSemver("1.2")).toBeNull();
    expect(compareSemver("1.0.0", "1.0.1")).toBeLessThan(0);
    expect(compareSemver("1.10.0", "1.9.0")).toBeGreaterThan(0);
    expect(compareSemver("2.0.0", "2.0.0")).toBe(0);
    expect(compareSemver("1.0.0", "1.0.0-rc.1")).toBeGreaterThan(0);
    expect(compareSemver("1.0.0-rc.1", "1.0.0-rc.2")).toBeLessThan(0);
    expect(() => compareSemver("1.0", "1.0.0")).toThrow();
  });

  test("an extension interface requirement is met by the same major at an equal or higher version", () => {
    expect(isInterfaceCompatible("1.0.0", "1.0.0")).toBe(true);
    expect(isInterfaceCompatible("1.2.0", "1.0.0")).toBe(true);
    expect(isInterfaceCompatible("1.0.0", "1.2.0")).toBe(false);
    expect(isInterfaceCompatible("2.0.0", "1.9.0")).toBe(false);
    expect(isInterfaceCompatible("0.0.9", "1.0.0")).toBe(false);
  });

  test("the current host reports the Odyssey version and interface", () => {
    const host = currentHostEnvironment();
    expect(host.odysseyVersion).toBe(ODYSSEY_VERSION);
    expect(host.interfaceVersion).toBe("1.0.0");
    expect(["darwin", "linux", "win32"]).toContain(host.platform);
    expect(host.bunVersion).toMatch(/^\d+\.\d+\.\d+/);
    expect(isInterfaceCompatible(host.interfaceVersion, "1.0.0")).toBe(true);
  });
});

describe("integrity verification", () => {
  test("an untouched extension verifies every inventoried file", () => {
    const built = buildExtension(root("int-ok"), "a", { extensionId: "skill.int-ok", type: "skill", files: defaultReferenceFiles() });
    const report = verifyExtensionIntegrity(built.root, built.manifest);
    expect(report.issues).toEqual([]);
    expect(report.verifiedFiles).toBe(2);
    expect(report.untracked).toEqual([]);
    expect(report.symlinks).toEqual([]);
  });

  test("modified content, missing files, untracked files and symbolic links are each reported", () => {
    const modified = buildExtension(root("int-mod"), "a", { extensionId: "skill.int-mod", type: "skill", files: defaultReferenceFiles() });
    appendFileSync(join(modified.root, "ref-a.md"), "tampered\n");
    expect(verifyExtensionIntegrity(modified.root, modified.manifest).issues).toEqual([
      { code: "content-modified", message: "file ref-a.md does not match its manifest digest" },
    ]);

    const missing = buildExtension(root("int-missing"), "a", { extensionId: "skill.int-missing", type: "skill", files: defaultReferenceFiles() });
    rmSync(join(missing.root, "ref-b.md"));
    expect(verifyExtensionIntegrity(missing.root, missing.manifest).issues).toEqual([{ code: "content-missing", message: "inventoried file ref-b.md is missing" }]);

    const untracked = buildExtension(root("int-untracked"), "a", { extensionId: "skill.int-untracked", type: "skill", files: defaultReferenceFiles() });
    writeFileSync(join(untracked.root, "install.sh"), "#!/bin/sh\nexit 0\n");
    const untrackedReport = verifyExtensionIntegrity(untracked.root, untracked.manifest);
    expect(untrackedReport.issues).toEqual([{ code: "untracked-content", message: "file install.sh is present but not declared in the manifest" }]);
    expect(untrackedReport.untracked).toEqual(["install.sh"]);
    expect(untrackedReport.verifiedFiles).toBe(2);

    const linked = buildExtension(root("int-symlink"), "a", { extensionId: "skill.int-symlink", type: "skill", files: defaultReferenceFiles() });
    symlinkSync("/etc/hosts", join(linked.root, "hosts"));
    const linkedReport = verifyExtensionIntegrity(linked.root, linked.manifest);
    expect(linkedReport.issues.map((issue) => issue.code)).toEqual(["untracked-content"]);
    expect(linkedReport.symlinks).toEqual(["hosts"]);

    // A manifest whose digest does not match the file it describes is content-modified too.
    const misHashed = buildExtension(root("int-mishash"), "a", {
      extensionId: "skill.int-mishash",
      type: "skill",
      files: defaultReferenceFiles(),
      inventoryOverrides: { "ref-a.md": { sha256: `sha256:${"0".repeat(64)}` } },
    });
    expect(verifyExtensionIntegrity(misHashed.root, misHashed.manifest).issues.map((issue) => issue.code)).toEqual(["content-modified"]);
  });

  test("a missing extension directory is reported, not thrown", () => {
    const built = buildExtension(root("int-gone"), "a", { extensionId: "skill.int-gone", type: "skill", files: defaultReferenceFiles() });
    rmSync(built.root, { recursive: true, force: true });
    const report = verifyExtensionIntegrity(built.root, built.manifest);
    expect(report.issues.map((issue) => issue.code)).toEqual(["content-missing"]);
    expect(report.verifiedFiles).toBe(0);
  });
});

describe("compatibility decisions", () => {
  const base = buildExtension(root("compat"), "base", { extensionId: "skill.compat", type: "skill", files: defaultReferenceFiles() }).manifest;
  const codes = (manifest: ExtensionManifest, extra: Partial<Parameters<typeof evaluateExtensionCompatibility>[0]> = {}) =>
    evaluateExtensionCompatibility({ manifest, host: HOST, installed: [], checkedAt: AT, ...extra }).issues.map((issue) => issue.code);

  test("a valid, approved, licensed manifest is compatible", () => {
    const decision = evaluateExtensionCompatibility({ manifest: base, host: HOST, installed: [], checkedAt: AT });
    expect(decision).toEqual({ status: "compatible", checkedAt: AT, issues: [] });
  });

  test("an unsupported interface major, platform or Bun version is incompatible", () => {
    expect(codes(withManifest(base, { requiredInterfaceVersion: "2.0.0" }))).toEqual(["interface-version-unsupported"]);
    // The host (1.0.0) must meet the requirement: a minor requirement above the host is unsupported.
    expect(codes(withManifest(base, { requiredInterfaceVersion: "1.1.0" }))).toEqual(["interface-version-unsupported"]);
    expect(
      evaluateExtensionCompatibility({
        manifest: withManifest(base, { requiredInterfaceVersion: "1.1.0" }),
        host: { ...HOST, interfaceVersion: "1.2.0" },
        installed: [],
        checkedAt: AT,
      }).status,
    ).toBe("compatible");
    expect(codes(withManifest(base, { runtime: { platforms: ["linux"], minBunVersion: null } }))).toEqual(["runtime-platform-unsupported"]);
    expect(codes(withManifest(base, { runtime: { platforms: [], minBunVersion: "99.0.0" } }))).toEqual(["runtime-platform-unsupported"]);
    expect(codes(withManifest(base, { runtime: { platforms: ["darwin", "linux"], minBunVersion: "1.0.0" } }))).toEqual([]);
    expect(
      evaluateExtensionCompatibility({
        manifest: withManifest(base, { runtime: { platforms: [], minBunVersion: "1.0.0" } }),
        host: { ...HOST, bunVersion: null },
        installed: [],
        checkedAt: AT,
      }).issues[0]?.code,
    ).toBe("runtime-platform-unsupported");
  });

  test("missing, mis-versioned or incompatible dependencies are reported per dependency", () => {
    const depends = withManifest(base, { dependencies: [{ extensionId: "skill.dep", version: "1.0.0" }] });
    expect(codes(depends)).toEqual(["dependency-missing"]);
    const dep = buildExtension(root("dep"), "dep", { extensionId: "skill.dep", type: "skill", files: defaultReferenceFiles() }).manifest;
    expect(codes(depends, { installed: [lockEntry(dep)] })).toEqual([]);
    expect(codes(depends, { installed: [lockEntry(withManifest(dep, { version: "1.1.0" }))] })).toEqual(["dependency-incompatible"]);
    const incompatibleDep = lockEntry(dep, { compatibility: { status: "incompatible", checkedAt: AT, issues: [{ code: "content-modified", message: "x" }] } });
    expect(codes(depends, { installed: [incompatibleDep] })).toEqual(["dependency-incompatible"]);
    expect(
      evaluateExtensionCompatibility({ manifest: depends, host: HOST, installed: [lockEntry(dep, { version: "2.0.0" })], checkedAt: AT }).issues[0]?.message,
    ).toBe("dependency skill.dep is installed at 2.0.0; 1.0.0 is required");
  });

  test("excluded or pending reviews and missing import licences block approval; native content may be NOASSERTION", () => {
    expect(codes(withManifest(base, { review: { ...base.review, status: "excluded" } }))).toEqual(["review-not-approved"]);
    expect(codes(withManifest(base, { review: { ...base.review, status: "pending" } }))).toEqual(["review-not-approved"]);
    expect(
      codes(withManifest(base, { source: { ...base.source, licence: { ...base.source.licence, spdx: "NOASSERTION" } } })),
    ).toEqual(["licence-missing"]);
    const native = withManifest(base, {
      source: { ...base.source, kind: "native", repository: null, licence: { ...base.source.licence, spdx: "NOASSERTION" } },
    });
    expect(codes(native)).toEqual([]);
    expect(codes(withManifest(base, { source: { ...base.source, licence: { ...base.source.licence, noticeFile: "LICENSE.md" } } }))).toEqual([
      "licence-missing",
    ]);
  });

  test("integrity problems and duplicate identities flow into the decision", () => {
    const integrity = [{ code: "content-modified" as const, message: "modified" }];
    expect(codes(base, { integrityIssues: integrity })).toEqual(["content-modified"]);
    expect(codes(base, { duplicateIdentity: true })).toEqual(["duplicate-identity"]);
    const decision = evaluateExtensionCompatibility({ manifest: base, host: HOST, installed: [], integrityIssues: integrity, duplicateIdentity: true, checkedAt: AT });
    expect(decision.status).toBe("incompatible");
    expect(decision.issues).toHaveLength(2);
    expect(decision.checkedAt).toBe(AT);
  });
});
