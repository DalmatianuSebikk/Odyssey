import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { hashCanonicalValue, sha256Digest } from "../contracts/canonical.ts";
import { OFFLINE_CONTROL_TELEMETRY_BYTES, parseOfflineControlTelemetry, summarizeOfflineControlTelemetry } from "../contracts/offline-control-evidence.ts";
import type { Sha256Digest } from "../contracts/types.ts";
import { strictJson } from "../extensions/defensive-import.ts";

/** The file path is supplied by the local operator, never by model output or
 * by the scope document. Exact descriptor identity, size and digest are checked. */
export function readExactOfflineFile(path: string, digest: Sha256Digest, maximum: number, expectedBytes?: number): Uint8Array {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const metadata = fstatSync(fd);
    if (!metadata.isFile() || metadata.size < 1 || metadata.size > maximum || (expectedBytes !== undefined && metadata.size !== expectedBytes)) {
      throw new Error("Evidence file type or length is outside the reviewed pin.");
    }
    const bytes = new Uint8Array(metadata.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, null);
      if (!count) break;
      offset += count;
    }
    if (offset !== metadata.size) throw new Error("Evidence file changed during the bounded read.");
    const exact = bytes.subarray(0, offset);
    if (sha256Digest(exact) !== digest) throw new Error("Evidence content digest mismatch.");
    return exact;
  } finally { closeSync(fd); }
}

export function readOfflineControlEvidence(path: string, pin: { artifactId: string; assetId: string; contentHash: Sha256Digest; byteLength: number }, now: string) {
  const bytes = readExactOfflineFile(path, pin.contentHash, OFFLINE_CONTROL_TELEMETRY_BYTES, pin.byteLength);
  return readOfflineControlBytes(bytes, pin, now);
}

export function readOfflineControlBytes(bytes: Uint8Array, pin: { artifactId: string; assetId: string; contentHash: Sha256Digest; byteLength: number }, now: string) {
  if (bytes.length !== pin.byteLength || bytes.length > OFFLINE_CONTROL_TELEMETRY_BYTES || sha256Digest(bytes) !== pin.contentHash) throw new Error("Evidence bytes are outside the approved pin.");
  const telemetry = parseOfflineControlTelemetry(strictJson(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  if (telemetry.artifactId !== pin.artifactId || telemetry.assetId !== pin.assetId || telemetry.capturedAt > now) throw new Error("Evidence identity or capture time is outside the approved pin.");
  // Export only the minimized counts and digests. The event identities and
  // exact raw artifact bytes do not enter MONOLITH or any model context.
  return { capturedAt: telemetry.capturedAt, issuedSetDigest: hashCanonicalValue([...telemetry.issuedEvents].sort()), summary: summarizeOfflineControlTelemetry(telemetry) };
}
