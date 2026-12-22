// TEST SCAFFOLDING ONLY (M3.2B-3). Builds a synthetic upstream informational package
// on disk and derives the exact operator pin (inventory with SHA-256 and sizes) plus
// an in-memory file map, so remote synchronization tests can mutate one aspect
// (content, manifest, revision, inventory) at a time without touching the network.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { sha256Digest } from "../../src/contracts/index.ts";
import type { RemotePin } from "../../src/extensions/index.ts";
import { buildExtension, listFilesRecursive } from "./extensions.ts";

export const REMOTE_HOST = "packages.example";
export const REMOTE_REVISION_A = "a".repeat(40);
export const REMOTE_REVISION_B = "b".repeat(40);
export const REMOTE_GUIDE_A = "# Remote review notes\n\nRead the evidence before concluding.\n\n## Finding support\n\nEvery finding cites the artifact and locator it rests on.\n";
export const REMOTE_GUIDE_B = "# Remote review notes\n\nRead the evidence before concluding.\n\n## Finding support\n\nEvery finding cites the artifact, the locator and the exact line range it rests on.\n";
export const REMOTE_LICENCE = "MIT License\n\nCopyright (c) 2026 Synthetic Example\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software.\n";

export interface UpstreamPackage {
  readonly pin: RemotePin;
  readonly files: ReadonlyMap<string, Uint8Array>;
}

export interface UpstreamOptions {
  readonly extensionId?: string;
  readonly type?: "skill" | "knowledge-pack" | "plugin";
  readonly version?: string;
  readonly revision?: string;
  readonly content?: string;
  readonly licence?: string;
  readonly manifest?: Record<string, unknown>;
  /** Builds a pin that omits these paths (they stay in the upstream manifest inventory). */
  readonly omitFromPin?: readonly string[];
}

let counter = 0;

export function upstreamPackage(root: string, options: UpstreamOptions = {}): UpstreamPackage {
  const revision = options.revision ?? REMOTE_REVISION_A;
  const extensionId = options.extensionId ?? "skill.remote-notes";
  counter += 1;
  const built = buildExtension(root, `upstream-${counter}`, {
    extensionId,
    type: options.type ?? "skill",
    ...(options.version === undefined ? {} : { version: options.version }),
    files: [
      { path: "GUIDE.md", content: options.content ?? REMOTE_GUIDE_A },
      { path: "LICENSE", content: options.licence ?? REMOTE_LICENCE },
    ],
    ...(options.manifest === undefined ? {} : { manifest: options.manifest }),
  });
  const files = new Map<string, Uint8Array>();
  for (const path of listFilesRecursive(built.root)) {
    files.set(path, new Uint8Array(readFileSync(join(built.root, path))));
  }
  const omitted = new Set(options.omitFromPin ?? []);
  return {
    files,
    pin: {
      extensionId: built.manifest.extensionId,
      baseUrl: `https://${REMOTE_HOST}/${built.manifest.extensionId}/${revision}`,
      revision,
      licence: "MIT",
      files: [...files.keys()]
        .filter((path) => !omitted.has(path))
        .map((path) => {
          const body = files.get(path);
          if (body === undefined) throw new Error(`missing synthetic file ${path}`);
          return { path, sha256: sha256Digest(body).replace(/^sha256:/, ""), bytes: body.byteLength };
        }),
    },
  };
}

/** Returns a copy of the file map whose `path` keeps its byte length but not its content. */
export function tamperedFiles(package_: UpstreamPackage, path: string): Map<string, Uint8Array> {
  const copy = new Map(package_.files);
  const body = copy.get(path);
  if (body === undefined) throw new Error(`no such synthetic file ${path}`);
  const text = new TextDecoder().decode(body);
  const index = text.indexOf("n");
  if (index < 0) throw new Error(`cannot tamper ${path}`);
  copy.set(path, new TextEncoder().encode(`${text.slice(0, index)}m${text.slice(index + 1)}`));
  return copy;
}
