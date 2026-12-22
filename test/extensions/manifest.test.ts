// M3.2B-2 — extension manifest validation, identity and versioning rules, inventory and path safety.
import { afterEach, describe, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  isExtensionId,
  isSemver,
  ODYSSEY_EXTENSION_INTERFACE_VERSION,
  extensionIdType,
  EXTENSION_TYPES,
} from "../../src/contracts/index.ts";
import {
  canonicalManifestHash,
  hashExtensionFile,
  isValidExtensionPath,
  parseExtensionManifestText,
  readExtensionManifest,
  toExtensionPath,
  walkExtensionDirectory,
  type ManifestParseResult,
} from "../../src/extensions/manifest.ts";
import { buildExtension, createTempRoot, defaultReferenceFiles, removeTempRoot, type BuiltExtension } from "../helpers/extensions.ts";

const roots: string[] = [];
afterEach(() => {
  while (roots.length > 0) removeTempRoot(roots.pop() as string);
});

function messages(issues: readonly { message: string }[]): string[] {
  return issues.map((issue) => issue.message);
}

/** Issue messages of a parse result; empty when the manifest parsed. */
function issuesOf(result: ManifestParseResult): readonly { message: string }[] {
  return result.ok ? [] : result.issues;
}

function trackedRoot(label: string): string {
  const root = createTempRoot(label);
  roots.push(root);
  return root;
}

describe("extension identity and version helpers", () => {
  test("identity is <type>.<name> with a supported type prefix", () => {
    expect(isExtensionId("skill.fp-check")).toBe(true);
    expect(isExtensionId("knowledge-pack.reviewed-defensive-security")).toBe(true);
    expect(isExtensionId("mcp-server.odyssey-informational-fixture")).toBe(true);
    expect(isExtensionId("math-extension.bayes")).toBe(true);
    for (const bad of ["skill", "fp-check", "widget.fp-check", "skill.", "skill..x", "skill.Upper", "skill.a b", "plugin.x/y"]) {
      expect(isExtensionId(bad)).toBe(false);
    }
    expect(extensionIdType("skill.fp-check")).toBe("skill");
    expect(extensionIdType("plugin.ae35")).toBe("plugin");
    expect(extensionIdType("nonsense")).toBeNull();
    expect([...EXTENSION_TYPES].sort()).toEqual(["knowledge-pack", "math-extension", "mcp-server", "plugin", "skill"]);
  });

  test("versions are strict semantic versions", () => {
    expect(isSemver("1.0.0")).toBe(true);
    expect(isSemver("0.0.0-m3.2b-2")).toBe(true);
    expect(isSemver("1.2.3-rc.1")).toBe(true);
    for (const bad of ["1.0", "v1.0.0", "1.0.0.0", "latest", "*", "", "1.0.0+build"]) expect(isSemver(bad)).toBe(false);
    expect(isSemver(ODYSSEY_EXTENSION_INTERFACE_VERSION)).toBe(true);
  });

  test("file paths must be relative, normalised and free of traversal", () => {
    for (const good of ["SKILL.md", "docs/reference.md", "LICENSE.md", "a/b/c.txt"]) expect(isValidExtensionPath(good)).toBe(true);
    for (const bad of ["../x.md", "/etc/passwd", "a/../b.md", "a\\b.md", "C:\\x.md", "./x.md", "a//b.md", "", "a\0b"]) {
      expect(isValidExtensionPath(bad)).toBe(false);
    }
  });
});

describe("manifest validation", () => {
  test("a well-formed skill manifest parses with a sorted inventory and references", () => {
    const root = trackedRoot("manifest-ok");
    roots.push(root);
    const built = buildExtension(root, "skill-ok", { extensionId: "skill.ok", type: "skill", files: defaultReferenceFiles() });
    const parsed = parseExtensionManifestText(JSON.stringify(built.manifest));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.manifest.extensionId).toBe("skill.ok");
    expect(parsed.manifest.files.map((file) => file.path)).toEqual(["ref-a.md", "ref-b.md"]);
    expect(parsed.manifest.references.map((reference) => reference.referenceId)).toEqual(["skill.ok#ref-a.md", "skill.ok#ref-b.md"]);
    expect(parsed.manifest.execution).toBe("none");
    expect(parsed.manifest.boundedInterface).toBeNull();
    // The manifest hash is a function of the canonical manifest only.
    expect(canonicalManifestHash(parsed.manifest)).toBe(built.manifestHash);
    expect(canonicalManifestHash({ ...parsed.manifest, version: "1.0.1" })).not.toBe(built.manifestHash);
    // Reading from disk yields the same manifest.
    const fromDisk = readExtensionManifest(built.root);
    expect(fromDisk.ok).toBe(true);
  });

  test("invalid JSON, non-objects and a missing manifest are reported, never thrown", () => {
    expect(parseExtensionManifestText("{not json").ok).toBe(false);
    expect(messages(issuesOf(parseExtensionManifestText("[1,2]")))).toEqual(["manifest must be a JSON object"]);
    const emptyRoot = trackedRoot("missing");
    roots.push(emptyRoot);
    const missing = readExtensionManifest(join(emptyRoot, "nowhere"));
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.issues.map((issue) => issue.code)).toEqual(["content-missing"]);
  });

  test("identity, type and version mismatches are rejected with precise messages", () => {
    const base = JSON.parse(
      JSON.stringify(
        buildExtension(trackedRoot("base"), "x", { extensionId: "skill.base", type: "skill", files: defaultReferenceFiles() }).manifest,
      ),
    ) as Record<string, unknown>;
    const mutate = (patch: Record<string, unknown>) => parseExtensionManifestText(JSON.stringify({ ...base, ...patch }));
    expect(messages(issuesOf(mutate({ extensionId: "skill" })))).toContain("extensionId must look like <type>.<name> with a supported type");
    expect(messages(issuesOf(mutate({ type: "widget" })))).toContain("type must be one of " + EXTENSION_TYPES.join(", "));
    expect(messages(issuesOf(mutate({ type: "plugin" })))).toContain("extensionId prefix does not match the declared type");
    expect(messages(issuesOf(mutate({ version: "latest" })))).toContain("version must be a semantic version");
    expect(messages(issuesOf(mutate({ requiredInterfaceVersion: "1" })))).toContain("requiredInterfaceVersion must be a semantic version");
    expect(messages(issuesOf(mutate({ runtime: { platforms: "darwin", minBunVersion: null } })))).toContain("runtime.platforms must be an array of strings");
    expect(messages(issuesOf(mutate({ runtime: { platforms: [], minBunVersion: "one" } })))).toContain("runtime.minBunVersion must be null or a semantic version");
  });

  test("dependencies must be valid identities with exact pins and cannot include the extension itself", () => {
    const base = JSON.parse(
      JSON.stringify(
        buildExtension(trackedRoot("dep"), "x", { extensionId: "knowledge-pack.dep", type: "knowledge-pack", files: defaultReferenceFiles() }).manifest,
      ),
    ) as Record<string, unknown>;
    const mutate = (dependencies: unknown) => parseExtensionManifestText(JSON.stringify({ ...base, dependencies }));
    expect(mutate([{ extensionId: "skill.ok", version: "1.0.0" }]).ok).toBe(true);
    expect(messages(issuesOf(mutate("nope")))).toContain("dependencies must be an array");
    expect(messages(issuesOf(mutate([{ extensionId: "ok", version: "1.0.0" }])))).toContain("each dependency needs a valid extensionId");
    expect(messages(issuesOf(mutate([{ extensionId: "skill.ok", version: "^1" }])))).toContain("dependency skill.ok needs an exact semantic version");
    expect(messages(issuesOf(mutate([{ extensionId: "knowledge-pack.dep", version: "1.0.0" }])))).toContain("an extension cannot depend on itself");
    expect(
      messages(
        issuesOf(
          mutate([
            { extensionId: "skill.ok", version: "1.0.0" },
            { extensionId: "skill.ok", version: "1.0.0" },
          ]),
        ),
      ),
    ).toContain("dependency skill.ok is declared twice");
  });

  test("source, licence and review metadata are mandatory; imported content needs a repository", () => {
    const base = JSON.parse(
      JSON.stringify(
        buildExtension(trackedRoot("source"), "x", { extensionId: "skill.source", type: "skill", files: defaultReferenceFiles() }).manifest,
      ),
    ) as Record<string, unknown>;
    const mutate = (patch: Record<string, unknown>) => parseExtensionManifestText(JSON.stringify({ ...base, ...patch }));
    expect(messages(issuesOf(mutate({ source: { kind: "operator" } })))).toContain("source must declare kind and licence {spdx, noticeFile, attribution}");
    expect(
      messages(issuesOf(mutate({ source: { ...(base.source as object), repository: null } }))),
    ).toContain("non-native sources must name a repository");
    expect(
      messages(
        issuesOf(mutate({ source: { ...(base.source as object), licence: { spdx: "MIT", noticeFile: "../LICENSE", attribution: "x" } } })),
      ),
    ).toContain("source.licence.noticeFile must be a relative path inside the extension");
    expect(messages(issuesOf(mutate({ review: { status: "done" } })))).toContain("review must declare {status, reviewedAt, reviewer, summary, limitations}");
    expect(messages(issuesOf(mutate({ applicability: { domains: [], missionFamilies: "sometimes", categories: [], technologies: [] } })))).toContain(
      'applicability.missionFamilies must be "all" or a non-empty list of known mission families',
    );
  });

  test("inventory entries need path, digest and size; duplicates and manifest self-listing are rejected", () => {
    const root = trackedRoot("inventory");
    const built = buildExtension(root, "skill-inventory", { extensionId: "skill.inventory", type: "skill", files: defaultReferenceFiles() });
    const base = JSON.parse(JSON.stringify(built.manifest)) as { files: unknown };
    // The parser reports every problem it finds; the inventory fault is always reported first.
    const first = (files: unknown) => messages(issuesOf(parseExtensionManifestText(JSON.stringify({ ...built.manifest, files }))))[0];
    expect(first("x")).toBe("files must be an array");
    expect(first([{ path: "ref-a.md" }])).toBe("each file needs {path, sha256, bytes}");
    expect(first([{ path: "../ref-a.md", sha256: "0".repeat(64), bytes: 1 }])).toBe("file path ../ref-a.md must be relative and cannot be the manifest itself");
    expect(first([{ path: "ref-a.md", sha256: "abc", bytes: 1 }])).toBe("file ref-a.md needs a sha256:<64 hex> digest");
    expect(first([{ path: "ref-a.md", sha256: `sha256:${"a".repeat(64)}`, bytes: -1 }])).toBe("file ref-a.md needs a non-negative integer byte count");
    expect(first([{ path: "ref-a.md", sha256: `sha256:${"a".repeat(64)}`, bytes: 1.5 }])).toBe("file ref-a.md needs a non-negative integer byte count");
    expect(
      first([
        { path: "ref-a.md", sha256: `sha256:${"a".repeat(64)}`, bytes: 1 },
        { path: "ref-a.md", sha256: `sha256:${"b".repeat(64)}`, bytes: 2 },
      ]),
    ).toBe("file ref-a.md is listed twice");
    expect(
      first([
        { path: "manifest.json", sha256: `sha256:${"a".repeat(64)}`, bytes: 1 },
        ...(base.files as unknown[]),
      ]),
    ).toBe("file path manifest.json must be relative and cannot be the manifest itself");
  });

  test("references must point at inventoried files with <extensionId>#<path> identities", () => {
    const built = buildExtension(trackedRoot("refs"), "x", { extensionId: "skill.refs", type: "skill", files: defaultReferenceFiles() });
    const references = built.manifest.references;
    const first = (next: unknown) => messages(issuesOf(parseExtensionManifestText(JSON.stringify({ ...built.manifest, references: next }))))[0];
    expect(first([{ ...references[0], referenceId: "skill.other#ref-a.md" }])).toBe("reference skill.other#ref-a.md must be <extensionId>#<path>");
    expect(first([{ ...references[0], path: "missing.md", referenceId: "skill.refs#missing.md" }])).toBe("reference skill.refs#missing.md names a file that is not in the inventory");
    expect(first([references[0], references[0]])).toBe(`reference ${references[0]!.referenceId} is declared twice`);
    expect(first([{ ...references[0], priority: -1 }])).toBe("each reference needs {referenceId, path, title, priority, categories, technologies, limitations}");
    expect(first([{ ...references[0], title: "" }])).toBe("each reference needs {referenceId, path, title, priority, categories, technologies, limitations}");
    // Keeping both references while breaking only one is reported without hiding the valid one.
    const oneBroken = parseExtensionManifestText(JSON.stringify({ ...built.manifest, references: [references[0], { ...references[1]!, priority: -1 }] }));
    expect(oneBroken.ok).toBe(false);
    if (!oneBroken.ok) expect(oneBroken.issues).toHaveLength(1);
  });

  test("execution is bounded to plugins; skills, packs, servers and math extensions cannot declare interfaces", () => {
    const skill = buildExtension(trackedRoot("exec"), "x", { extensionId: "skill.exec", type: "skill", files: defaultReferenceFiles() });
    const mutateSkill = (patch: Record<string, unknown>) => parseExtensionManifestText(JSON.stringify({ ...skill.manifest, ...patch }));
    expect(messages(issuesOf(mutateSkill({ execution: "unrestricted" })))).toContain('execution must be "none" or "bounded-interface"');
    expect(messages(issuesOf(mutateSkill({ execution: "none", boundedInterface: "x@1" })))).toContain('execution "none" requires boundedInterface null');
    expect(messages(issuesOf(mutateSkill({ execution: "bounded-interface", boundedInterface: "x@1" })))).toContain("only plugins may declare a bounded interface");
    expect(messages(issuesOf(mutateSkill({ execution: "bounded-interface", boundedInterface: null })))).toContain('execution "bounded-interface" requires a boundedInterface name');

    const plugin = buildExtension(trackedRoot("plugin"), "p", { extensionId: "plugin.p", type: "plugin", files: [{ path: "README.md", content: "# p\n" }] });
    expect(parseExtensionManifestText(JSON.stringify(plugin.manifest)).ok).toBe(true);
    const withReference = parseExtensionManifestText(
      JSON.stringify({ ...plugin.manifest, references: [{ referenceId: "plugin.p#README.md", path: "README.md", title: "t", priority: 1, categories: [], technologies: [], limitations: [] }] }),
    );
    expect(messages(issuesOf(withReference))).toEqual(["plugin extensions do not carry reference content"]);

    const emptyPack = buildExtension(trackedRoot("pack"), "k", { extensionId: "knowledge-pack.empty", type: "knowledge-pack", files: [{ path: "README.md", content: "# k\n" }] });
    const parsedPack = parseExtensionManifestText(JSON.stringify({ ...emptyPack.manifest, references: [] }));
    expect(messages(issuesOf(parsedPack))).toEqual(["a knowledge pack must declare at least one reference or dependency"]);
    const packWithDependency = parseExtensionManifestText(JSON.stringify({ ...emptyPack.manifest, references: [], dependencies: [{ extensionId: "skill.exec", version: "1.0.0" }] }));
    expect(packWithDependency.ok).toBe(true);
  });
});

describe("content hashing and directory walking", () => {
  test("hashes file bytes, walks nested directories and never follows symbolic links", () => {
    const root = trackedRoot("walk");
    const built: BuiltExtension = buildExtension(root, "walk", { extensionId: "skill.walk", type: "skill", files: defaultReferenceFiles() });
    mkdirSync(join(built.root, "docs"));
    writeFileSync(join(built.root, "docs", "deep.md"), "# deep\n");
    symlinkSync(join(built.root, "ref-a.md"), join(built.root, "link.md"));
    const walked = walkExtensionDirectory(built.root);
    expect(walked.files).toEqual(["docs/deep.md", "manifest.json", "ref-a.md", "ref-b.md"]);
    expect(walked.symlinks).toEqual(["link.md"]);
    const hashed = hashExtensionFile(join(built.root, "ref-a.md"));
    expect(hashed).not.toBeNull();
    expect(hashed?.sha256).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(hashed?.bytes).toBe(new TextEncoder().encode("# ref A\n\nSynthetic reference A.\n").byteLength);
    expect(hashExtensionFile(join(built.root, "nope.md"))).toBeNull();
    expect(toExtensionPath("docs/deep.md")).toBe("docs/deep.md");
    // Backslashes are never normalised into separators: they are rejected outright.
    expect(isValidExtensionPath("docs\\deep.md")).toBe(false);
    // Appending changes the digest but the manifest does not know: integrity verification must catch it.
    appendFileSync(join(built.root, "ref-a.md"), "tampered\n");
    expect(hashExtensionFile(join(built.root, "ref-a.md"))?.sha256).not.toBe(built.manifest.files[0]?.sha256);
  });
});
