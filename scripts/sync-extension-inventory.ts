/**
 * Refresh (or check) the `files` inventory of every extension manifest below a root.
 *
 *   bun run scripts/sync-extension-inventory.ts knowledge           # rewrite inventories
 *   bun run scripts/sync-extension-inventory.ts knowledge --check   # verify only
 *
 * The inventory lists every file in an extension directory except `manifest.json` with
 * its SHA-256 digest and byte count. Rewriting an inventory after a content change is a
 * review-relevant act: the manifest pins the reviewed revision, so a content change that
 * is not reflected in the revision must fail review, not be blessed by this script.
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

import {
  EXTENSION_MANIFEST_FILENAME,
  parseExtensionManifestText,
  toExtensionPath,
  walkExtensionDirectory,
  hashExtensionFile,
} from "../src/extensions/manifest.ts";
import { verifyExtensionIntegrity } from "../src/extensions/verify.ts";

const [root, flag] = process.argv.slice(2);
if (root === undefined) {
  console.error("usage: bun run scripts/sync-extension-inventory.ts <root> [--check]");
  process.exitCode = 2;
}

function findManifestDirs(directory: string, depth: number, found: string[]): void {
  if (depth > 4) return;
  for (const name of readdirSync(directory).sort()) {
    const candidate = join(directory, name);
    if (!statSync(candidate).isDirectory()) continue;
    if (readdirSync(candidate).includes(EXTENSION_MANIFEST_FILENAME)) {
      found.push(candidate);
      continue;
    }
    findManifestDirs(candidate, depth + 1, found);
  }
  return found;
}

if (root !== undefined) {
  const check = flag === "--check";
  let failures = 0;
  for (const dir of findManifestDirs(root, 0, [])) {
    const manifestPath = join(dir, EXTENSION_MANIFEST_FILENAME);
    const raw = JSON.parse(readFileSync(manifestPath, "utf8")) as { files: unknown };
    const walked = walkExtensionDirectory(dir).files.filter((p) => p !== EXTENSION_MANIFEST_FILENAME);
    const files = walked.flatMap((p) => {
      const hashed = hashExtensionFile(join(dir, p));
      return hashed === null ? [] : [{ path: toExtensionPath(p), sha256: hashed.sha256, bytes: hashed.bytes }];
    });
    if (check) {
      const onDisk = parseExtensionManifestText(JSON.stringify(raw));
      if (!onDisk.ok) {
        failures += 1;
        console.error(`${relative(root, dir)}: invalid manifest: ${onDisk.issues.map((i) => i.message).join("; ")}`);
        continue;
      }
      const integrity = verifyExtensionIntegrity(dir, onDisk.manifest);
      if (integrity.issues.length > 0) {
        failures += 1;
        console.error(`${relative(root, dir)}: ${integrity.issues.map((i) => i.message).join("; ")}`);
      }
      continue;
    }
    const parsed = parseExtensionManifestText(JSON.stringify({ ...raw, files }));
    if (!parsed.ok) {
      failures += 1;
      console.error(`${relative(root, dir)}: invalid manifest: ${parsed.issues.map((i) => i.message).join("; ")}`);
      continue;
    }
    writeFileSync(manifestPath, JSON.stringify({ ...raw, files }, null, 2) + "\n");
    console.log(`${relative(root, dir)}: ${files.length} files inventoried`);
  }
  if (check) {
    console.log(failures === 0 ? "all extension manifests valid and content verified" : `${failures} extension(s) failed verification`);
  }
  process.exitCode = failures === 0 ? 0 : 1;
}
