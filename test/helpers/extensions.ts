// TEST SCAFFOLDING ONLY (M3.2B-2). Builds synthetic extension directories with a
// valid manifest and a freshly computed file inventory, so tests can mutate one
// aspect (content, manifest, dependency, runtime) at a time.
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  sha256Digest,
  type ExtensionFileInventoryEntry,
  type ExtensionManifest,
  type Sha256Digest,
} from "../../src/contracts/index.ts";
import { canonicalManifestHash } from "../../src/extensions/manifest.ts";

export interface ExtensionFile {
  readonly path: string;
  readonly content: string;
}

export interface BuildExtensionInput {
  readonly extensionId: string;
  readonly type: ExtensionManifest["type"];
  readonly version?: string;
  readonly files: readonly ExtensionFile[];
  readonly manifest?: Partial<ExtensionManifest> & Record<string, unknown>;
  /** When set, the manifest is written as-is after applying overrides (use for invalid manifests). */
  readonly rawManifest?: unknown;
  /** Inventory entry overrides applied after hashing: path -> partial entry. */
  readonly inventoryOverrides?: Readonly<Record<string, { sha256?: string; bytes?: number }>>;
}

export interface BuiltExtension {
  readonly root: string;
  readonly manifest: ExtensionManifest;
  readonly manifestHash: string;
  writeManifest(manifest: unknown): void;
}

function deepMerge<T>(base: T, overrides: unknown): T {
  if (overrides === null || typeof overrides !== "object" || Array.isArray(overrides)) return (overrides as T) ?? base;
  if (base === null || typeof base !== "object" || Array.isArray(base)) return overrides as T;
  const output: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [key, value] of Object.entries(overrides as Record<string, unknown>)) {
    output[key] = key in output ? deepMerge(output[key], value) : value;
  }
  return output as T;
}

export function createTempRoot(label: string): string {
  // Unique per call: several tests in one file run sequentially but share the temp directory.
  return mkdtempSync(join(tmpdir(), `odyssey-ext-${label}-`));
}

/**
 * Source descriptor for synthetic test content. The default models a REVIEWED
 * repository import (`external-repository`): its shipped review counts. Tests that
 * need operator-supplied content — whose manifest is a claim that an operator must
 * approve (M3.2B-3) — pass `kind: "operator"` explicitly.
 */
export function syntheticSource(overrides: Partial<ExtensionManifest["source"]> = {}): ExtensionManifest["source"] {
  return {
    kind: "external-repository",
    repository: "example/synthetic",
    url: null,
    revision: "0".repeat(40),
    licence: { spdx: "MIT", noticeFile: null, attribution: "Synthetic test extension" },
    ...overrides,
  };
}

export function removeTempRoot(root: string): void {
  rmSync(root, { recursive: true, force: true });
}

/** Writes the extension into `<root>/<dirName>/` and returns its manifest (with inventory) and hash. */
export function buildExtension(root: string, dirName: string, input: BuildExtensionInput): BuiltExtension {
  const directory = join(root, dirName);
  mkdirSync(directory, { recursive: true });
  for (const file of input.files) {
    const target = join(directory, file.path);
    mkdirSync(join(target, ".."), { recursive: true });
    writeFileSync(target, file.content);
  }
  const inventory: ExtensionFileInventoryEntry[] = input.files.map((file) => {
    const bytes = statSync(join(directory, file.path)).size;
    const override = input.inventoryOverrides?.[file.path];
    return {
      path: file.path,
      sha256: (override?.sha256 ?? sha256Digest(file.content)) as Sha256Digest,
      bytes: override?.bytes ?? bytes,
    };
  });
  const references =
    input.type === "skill" || input.type === "knowledge-pack"
      ? input.files
          .filter((file) => file.path.endsWith(".md"))
          .map((file, index) => ({
            referenceId: `${input.extensionId}#${file.path}`,
            path: file.path,
            title: `Reference ${index + 1}`,
            priority: 10 + index,
            categories: ["test"],
            technologies: [],
            limitations: ["synthetic test reference"],
          }))
      : [];
  const base: ExtensionManifest = {
    extensionId: input.extensionId,
    type: input.type,
    version: input.version ?? "1.0.0",
    requiredInterfaceVersion: "1.0.0",
    runtime: { platforms: [], minBunVersion: null },
    dependencies: [],
    capabilities: [],
    source: syntheticSource({ repository: "example/synthetic", revision: "0".repeat(40) }),
    files: inventory,
    references,
    review: {
      status: "approved",
      reviewedAt: "2026-12-15",
      reviewer: "test",
      summary: "Synthetic extension approved for tests",
      limitations: [],
    },
    applicability: { domains: [], missionFamilies: "all", categories: ["test"], technologies: [] },
    execution: input.type === "plugin" ? "bounded-interface" : "none",
    boundedInterface: input.type === "plugin" ? "test-interface@1" : null,
  };
  const manifest = deepMerge(base, input.manifest ?? {}) as ExtensionManifest;
  const writeManifest = (value: unknown) => writeFileSync(join(directory, "manifest.json"), `${JSON.stringify(value, null, 2)}\n`);
  writeManifest(input.rawManifest ?? manifest);
  const written = JSON.parse(JSON.stringify(input.rawManifest ?? manifest)) as ExtensionManifest;
  return { root: directory, manifest: written, manifestHash: canonicalManifestHash(written), writeManifest };
}

/** Lists every regular file below `directory` as forward-slash relative paths. */
export function listFilesRecursive(directory: string): string[] {
  const out: string[] = [];
  const walk = (current: string, prefix: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) walk(join(current, entry.name), relative);
      else out.push(relative);
    }
  };
  walk(directory, "");
  return out.sort();
}

export function defaultReferenceFiles(prefix = "ref"): readonly ExtensionFile[] {
  return [
    { path: `${prefix}-a.md`, content: `# ${prefix} A\n\nSynthetic reference A.\n` },
    { path: `${prefix}-b.md`, content: `# ${prefix} B\n\nSynthetic reference B.\n` },
  ];
}
