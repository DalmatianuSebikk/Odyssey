import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { basename, join } from "node:path";
import { CONTROL_EVIDENCE_DIGEST, CONTROL_EVIDENCE_MAX_BYTES, parseControlEvidence, parseControlInspectParameters, parseControlTelemetry, type ControlEvidence } from "../contracts/assessment-profile.ts";
import { sha256Digest } from "../contracts/canonical.ts";

function suppliedArtifactPath(): string {
  const { dir, path } = import.meta as { dir: string; path: string };
  const root = basename(path) === "control-evidence.ts" ? join(dir, "../..") : dir;
  return join(root, "fixtures", "engagement", "control-evidence", "synthetic-control-telemetry-v1.json");
}

/** Read exactly one bounded regular shipped artifact with no model-provided path. */
export function executeControlEvidence(input: unknown): ControlEvidence {
  const parameters = parseControlInspectParameters(input);
  // Refuse a leaf symlink and verify the same opened descriptor for type, length, and content.
  const fd = openSync(suppliedArtifactPath(), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let raw: Uint8Array;
  try {
    const metadata = fstatSync(fd);
    if (!metadata.isFile() || metadata.size < 1 || metadata.size > CONTROL_EVIDENCE_MAX_BYTES) throw new Error("Control evidence unavailable or oversized.");
    const bytes = new Uint8Array(CONTROL_EVIDENCE_MAX_BYTES + 1);
    let offset = 0;
    while (offset < bytes.byteLength) {
      const count = readSync(fd, bytes, offset, bytes.byteLength - offset, null);
      if (!count) break;
      offset += count;
    }
    if (offset > CONTROL_EVIDENCE_MAX_BYTES || offset !== metadata.size) throw new Error("Control evidence changed or oversized.");
    raw = bytes.subarray(0, offset);
  } finally { closeSync(fd); }
  if (sha256Digest(raw) !== CONTROL_EVIDENCE_DIGEST) throw new Error("Reviewed control evidence content changed.");
  const telemetry = parseControlTelemetry(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw)));
  return parseControlEvidence({ ...parameters, schemaVersion: "assessment-control-evidence-v1", status: "observed", expectedEventCount: telemetry.issuedEvents.length,
    observedEventCount: telemetry.observedEvents.length, matchedDetectionCount: telemetry.detections.length, telemetry });
}
