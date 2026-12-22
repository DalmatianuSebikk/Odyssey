import { hashCanonicalValue, sha256Digest } from "./canonical.ts";
import { engagementHash, engagementId, engagementInteger, engagementText, engagementTime, strictRecord } from "./engagement.ts";
import type { IsoTimestamp, Sha256Digest } from "./types.ts";

export interface ScriptInputPin {
  readonly evidenceId: string;
  readonly runId: string;
  readonly contentHash: Sha256Digest;
}

export interface ScriptRevision {
  readonly missionId: string;
  readonly engagementId: string;
  readonly runId: string;
  readonly engagementDigest: Sha256Digest;
  readonly planDigest: Sha256Digest;
  readonly phaseId: string;
  readonly scriptId: string;
  readonly revision: number;
  readonly previousDigest: Sha256Digest | null;
  readonly authorRole: "hal" | "operator";
  readonly authorId: string;
  readonly purpose: string;
  readonly source: string;
  readonly sourceDigest: Sha256Digest;
  readonly byteLength: number;
  readonly inputs: readonly ScriptInputPin[];
  readonly recordedAt: IsoTimestamp;
  readonly digest: Sha256Digest;
}

/** Source code is an inert, untrusted artifact. This parser does not grant execution. */
export function parseScriptRevision(input: unknown): ScriptRevision {
  const r = strictRecord(input, ["missionId", "engagementId", "runId", "engagementDigest", "planDigest", "phaseId",
    "scriptId", "revision", "previousDigest", "authorRole", "authorId", "purpose", "source", "sourceDigest",
    "byteLength", "inputs", "recordedAt", "digest"], "script revision");
  if (r.authorRole !== "hal" && r.authorRole !== "operator") throw new Error("Unsupported script author role.");
  const source = engagementText(r.source, "Python source", 64 * 1024);
  if (new TextDecoder().decode(new TextEncoder().encode(source)) !== source) throw new Error("Invalid UTF-8 script source.");
  const sourceDigest = sha256Digest(source);
  const byteLength = new TextEncoder().encode(source).length;
  if ((r.sourceDigest !== undefined && r.sourceDigest !== sourceDigest) || (r.byteLength !== undefined && r.byteLength !== byteLength)) {
    throw new Error("Script source pin mismatch.");
  }
  const revision = engagementInteger(r.revision, Number.MAX_SAFE_INTEGER, "script revision");
  if (revision === 1 && r.previousDigest !== null) throw new Error("Initial script requires null predecessor.");
  if (!Array.isArray(r.inputs) || r.inputs.length > 64) throw new Error("Invalid script input pins.");
  const inputs = r.inputs.map(value => {
    const pin = strictRecord(value, ["evidenceId", "runId", "contentHash"], "script input pin");
    return { evidenceId: engagementId(pin.evidenceId, "evidence ID"), runId: engagementId(pin.runId, "acquisition run"),
      contentHash: engagementHash(pin.contentHash, "evidence digest") };
  });
  if (new Set(inputs.map(pin => pin.evidenceId + ":" + pin.runId)).size !== inputs.length) throw new Error("Duplicate script input.");
  const body = {
    missionId: engagementId(r.missionId, "mission ID"), engagementId: engagementId(r.engagementId, "engagement ID"),
    runId: engagementId(r.runId, "run ID"), engagementDigest: engagementHash(r.engagementDigest, "engagement digest"),
    planDigest: engagementHash(r.planDigest, "plan digest"), phaseId: engagementId(r.phaseId, "phase ID"),
    scriptId: engagementId(r.scriptId, "script ID"), revision,
    previousDigest: revision === 1 ? null : engagementHash(r.previousDigest, "previous script digest"),
    authorRole: r.authorRole, authorId: engagementText(r.authorId, "author identity", 256),
    purpose: engagementText(r.purpose, "script purpose"), source, sourceDigest, byteLength, inputs,
    recordedAt: engagementTime(r.recordedAt, "script creation"),
  } satisfies Omit<ScriptRevision, "digest">;
  const digest = hashCanonicalValue(body);
  if (r.digest !== undefined && r.digest !== digest) throw new Error("Script revision digest mismatch.");
  return { ...body, digest };
}
