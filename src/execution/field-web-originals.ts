import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sha256Digest } from "../contracts/canonical.ts";
import type { FieldWebOriginal } from "./field-web-executor.ts";

/**
 * Keeps unmodified target responses on this machine, owner-only. Originals
 * never enter a model request or an export: only the derived, redacted
 * acquisition is evidence. The path is recorded in the audit trail so an
 * operator can compare a finding against the bytes the target actually sent.
 */
export type FieldWebOriginalStore = (
  missionId: string,
  original: FieldWebOriginal,
) => Promise<{ readonly path: string | null }>;

const MISSION_ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/;
const ABSOLUTE_DIRECTORY = /^(?:\/|[a-zA-Z]:[\\/])/;
const DIGEST_PREFIX = "sha256:";

interface FileStats {
  isFile(): boolean;
  mode?: number;
}

function sameContent(path: string, original: FieldWebOriginal): boolean {
  const existing = readFileSync(path);
  return existing.byteLength === original.bytes.byteLength && sha256Digest(existing) === original.digest;
}

/** File-backed store: `<directory>/<missionId>/<sha256 hex>.bin`, files 0600,
 * directories 0700, content addressed, never rewritten. */
export function fileFieldOriginalStore(directory: string): FieldWebOriginalStore {
  if (!directory || !ABSOLUTE_DIRECTORY.test(directory)) {
    throw new Error("Original storage requires an absolute directory.");
  }
  return async (missionId, original) => {
    if (!MISSION_ID.test(missionId)) throw new Error("Invalid mission id for original storage.");
    if (sha256Digest(original.bytes) !== original.digest) {
      throw new Error("Original content does not match its digest.");
    }
    const missionDirectory = join(directory, missionId);
    mkdirSync(missionDirectory, { recursive: true, mode: 0o700 });
    const path = join(missionDirectory, original.digest.slice(DIGEST_PREFIX.length) + ".bin");
    if (existsSync(path)) {
      if (!sameContent(path, original)) {
        throw new Error("Original storage already holds different content for this digest.");
      }
      return { path };
    }
    try {
      writeFileSync(path, original.bytes, { mode: 0o600, flag: "wx" });
    } catch (error) {
      // A concurrent writer created the file first: accept only identical bytes.
      if (existsSync(path) && sameContent(path, original)) return { path };
      throw error;
    }
    const written = statSync(path) as unknown as FileStats;
    if (!written.isFile() || (written.mode ?? 0o600) & 0o077) {
      throw new Error("Original storage did not apply owner-only permissions.");
    }
    return { path };
  };
}
