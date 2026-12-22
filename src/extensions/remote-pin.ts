/**
 * Version-pinned remote informational synchronization (M3.2B-3) — pin contract.
 *
 * A pin is the operator's complete, explicit approval of one remote informational
 * package: the exact host and directory, the exact immutable revision, the exact
 * licence and the complete file inventory with SHA-256 digests and sizes. Nothing
 * is tracked "upstream latest". The pin parser is pure and rejects anything that
 * could widen what was approved (unknown fields, non-HTTPS or credentialed URLs,
 * queries, traversal paths, ambiguous inventories, mutable revisions, oversized
 * packages, missing licence text).
 */
import { lstatSync, readFileSync } from "node:fs";

import { isValidExtensionPath } from "./manifest.ts";

/** A single remote file is never larger than this (bytes). */
export const MAX_REMOTE_FILE_BYTES = 1_048_576;
/** A remote package never holds more files than this. */
export const MAX_REMOTE_FILES = 64;
/** A pin file is never larger than this (bytes). */
export const MAX_PIN_FILE_BYTES = 65_536;
/** The licence text file is expected under one of these names. */
export const LICENCE_FILENAMES: readonly string[] = ["LICENSE", "LICENSE.md", "LICENSE.txt"];
/** Manifest file name inside a package directory. */
export const REMOTE_MANIFEST_FILENAME = "manifest.json";

export const REMOTE_SYNC_METHOD = "odyssey-remote-informational-sync-pinned-v1";

export interface RemotePinnedFile {
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
}

export interface RemotePin {
  readonly extensionId: string;
  readonly baseUrl: string;
  readonly revision: string;
  readonly licence: string;
  readonly files: readonly RemotePinnedFile[];
}

export class RemotePinError extends Error {
  readonly code = "invalid-pin" as const;
  constructor(message: string) {
    super(message);
    this.name = "RemotePinError";
  }
}

const PIN_KEYS: readonly string[] = ["extensionId", "baseUrl", "revision", "licence", "files"];
const FILE_KEYS: readonly string[] = ["path", "sha256", "bytes"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isLicenceFilename(path: string): boolean {
  return LICENCE_FILENAMES.includes(path);
}

/**
 * Parses and validates a pin. The base URL must be an exact `https://` directory
 * prefix without query, fragment or credentials; the revision must be a full
 * 40-hex commit digest; the file list must be the complete inventory of the
 * package directory including `manifest.json` and a licence text file.
 */
export function parseRemotePin(value: unknown): RemotePin {
  if (!isRecord(value)) throw new RemotePinError("pin must be a JSON object");
  for (const key of Object.keys(value)) {
    if (!PIN_KEYS.includes(key)) throw new RemotePinError(`unknown pin field "${key}"`);
  }
  const extensionId = value.extensionId;
  if (typeof extensionId !== "string" || !/^[a-z][a-z0-9-]*\.[a-z0-9][a-z0-9-]*$/.test(extensionId)) {
    throw new RemotePinError("extensionId must look like <type>.<name>");
  }
  const baseUrl = value.baseUrl;
  if (typeof baseUrl !== "string" || baseUrl === "") throw new RemotePinError("baseUrl must be a non-empty string");
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new RemotePinError("baseUrl must be an absolute URL");
  }
  if (url.protocol !== "https:") throw new RemotePinError("baseUrl must use https");
  if (url.username !== "" || url.password !== "") throw new RemotePinError("baseUrl must not embed credentials");
  if (url.search !== "" || url.hash !== "") throw new RemotePinError("baseUrl must not contain a query or fragment");
  const revision = value.revision;
  if (typeof revision !== "string" || !/^[0-9a-f]{40}$/.test(revision)) {
    throw new RemotePinError("revision must be a full 40-hex commit digest (branches and tags are not immutable)");
  }
  const licence = value.licence;
  if (typeof licence !== "string" || !/^[A-Za-z0-9][A-Za-z0-9.\-]*$/.test(licence)) {
    throw new RemotePinError("licence must be an SPDX identifier or a LicenseRef-… identifier");
  }
  const rawFiles = value.files;
  if (!Array.isArray(rawFiles) || rawFiles.length === 0) throw new RemotePinError("files must be a non-empty array");
  if (rawFiles.length > MAX_REMOTE_FILES) throw new RemotePinError(`files must not exceed ${MAX_REMOTE_FILES} entries`);
  const seen = new Set<string>();
  const files: RemotePinnedFile[] = rawFiles.map((entry, index) => {
    if (!isRecord(entry)) throw new RemotePinError(`files[${index}] must be an object`);
    for (const key of Object.keys(entry)) {
      if (!FILE_KEYS.includes(key)) throw new RemotePinError(`unknown file field "${key}" in files[${index}]`);
    }
    const path = entry.path;
    if (typeof path !== "string" || !isValidExtensionPath(path)) {
      throw new RemotePinError(`files[${index}].path is not a safe relative path`);
    }
    if (seen.has(path)) throw new RemotePinError(`files[${index}].path "${path}" is listed twice`);
    seen.add(path);
    const sha256 = entry.sha256;
    if (typeof sha256 !== "string" || !/^[0-9a-f]{64}$/.test(sha256)) {
      throw new RemotePinError(`files[${index}].sha256 must be 64 lowercase hex digits`);
    }
    const bytes = entry.bytes;
    if (typeof bytes !== "number" || !Number.isSafeInteger(bytes) || bytes < 0 || bytes > MAX_REMOTE_FILE_BYTES) {
      throw new RemotePinError(`files[${index}].bytes must be an integer between 0 and ${MAX_REMOTE_FILE_BYTES}`);
    }
    return { path, sha256, bytes };
  });
  if (!seen.has(REMOTE_MANIFEST_FILENAME)) throw new RemotePinError(`files must include ${REMOTE_MANIFEST_FILENAME}`);
  if (!files.some((file) => isLicenceFilename(file.path))) {
    throw new RemotePinError(`files must include a licence text (${LICENCE_FILENAMES.join(", ")})`);
  }
  return { extensionId, baseUrl, revision, licence, files };
}

/** Reads a pin from a JSON file (regular file, no symlink, at most 64 KiB). */
export function readRemotePinFile(path: string): RemotePin {
  const stats = lstatSync(path);
  if (stats.isSymbolicLink() || !stats.isFile()) throw new RemotePinError("pin file must be a regular file");
  if (stats.size > MAX_PIN_FILE_BYTES) throw new RemotePinError("pin file is larger than 64 KiB");
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new RemotePinError(`pin file is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  return parseRemotePin(parsed);
}

/** The URL of one pinned file: the base prefix plus the path, without reinterpretation. */
export function remoteFileUrl(pin: RemotePin, path: string): string {
  return `${pin.baseUrl.replace(/\/+$/, "")}/${path.split("/").map(encodeURIComponent).join("/")}`;
}
