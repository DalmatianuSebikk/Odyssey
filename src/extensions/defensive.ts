import { Buffer } from "node:buffer";
import { createPublicKey, verify } from "node:crypto";
import { compareSemver } from "./verify.ts";
import { readFileSync } from "node:fs";
import { canonicalJson, hashCanonicalValue, sha256Digest, ODYSSEY_EXTENSION_INTERFACE_VERSION,
  type KnowledgeReferenceSource } from "../contracts/index.ts";
import { check, record, field, strictJson, mapImport, isPrivateEvidenceFormat, MAX_ENVELOPE, MAX_FINDING_DATA, PackageError } from "./defensive-import.ts";
export { PackageError, mapImport };

export type TrustKey = { missionId: string; signer: string; publicKey: string };
export function loadTrust(path?: string): TrustKey[] {
  if (!path) return [];
  const keys = strictJson(readFileSync(path, "utf8"));
  check(Array.isArray(keys) && keys.length <= 128, "Expected a local signer list.");
  return keys.map(k => {
    const row = record(k);
    return { missionId: field(row.missionId,128), signer: name(row.signer), publicKey: field(row.publicKey,128) };
  });
}
function name(value: unknown) {
  const s = field(value,64);
  check(/^[a-z][a-z0-9.-]*$/.test(s), "Expected a lowercase identifier.");
  return s;
}
function version(value: unknown) {
  const s = field(value,32);
  check(/^(?:0|[1-9]\d{0,7})(?:\.(?:0|[1-9]\d{0,7})){2}$/.test(s), "An exact major.minor.patch version is required.");
  return s;
}
export function verifyPackage(text: string, missionId: string, trust: readonly TrustKey[]) {
  const envelope = record(strictJson(text, MAX_ENVELOPE));
  const m = record(envelope.manifest);
  check(Object.keys(envelope).length === 2 && Object.keys(m).length === 9 &&
    m.missionId === missionId && missionId !== "general", "Invalid envelope or mission.");
  const signer = name(m.signer), id = name(m.id), domain = name(m.domain), v = version(m.version);
  check(m.interfaceVersion === ODYSSEY_EXTENSION_INTERFACE_VERSION, "Incompatible extension interface.");
  const signature = field(envelope.signature, 88);
  const keys = trust.filter(k => k.signer === signer && k.missionId === missionId);
  let valid = false;
  try {
    if (keys.length === 1 && /^[A-Za-z0-9+/]{86}==$/.test(signature)) {
      const key = createPublicKey({ format: "der", type: "spki", key: Buffer.from(keys[0]!.publicKey, "base64") });
      valid = key.asymmetricKeyType === "ed25519" && verify(null, Buffer.from(canonicalJson(m)), key, Buffer.from(signature, "base64"));
    }
  } catch { /* Invalid key material fails closed. */ }
  check(valid, "Missing trusted signer or invalid Ed25519 signature.");
  check(Array.isArray(m.dependencies) && m.dependencies.length <= 12, "Invalid dependencies.");
  const seen = new Set([id]);
  const dependencies = m.dependencies.map(value => {
    const dep = record(value);
    const child = name(dep.id), digest = field(dep.digest,71);
    check(Object.keys(dep).length === 3 && !seen.has(child) && /^sha256:[a-f0-9]{64}$/.test(digest), "Invalid dependency pin.");
    seen.add(child);
    return { id: child, version: version(dep.version), digest };
  });
  const format = field(m.format, 8);
  return { id, version: v, domain, signer, digest: hashCanonicalValue(m), dependencies, format,
    ...mapImport(format, field(m.data,isPrivateEvidenceFormat(format) ? MAX_FINDING_DATA : 65536)) };
}
type Pack = ReturnType<typeof verifyPackage>;
export type PackageEvent = {
  action: "import" | "approve" | "reject" | "pin" | "revoke" | "rollback";
  digest: string; reviewer: string; reason: string; at: string; envelope?: string;
  id: string; version: string; missionId: string;
};

export function resolvePackages(mission: string, events: readonly PackageEvent[], trust: readonly TrustKey[]) {
  const verified = new Map<string, Pack>(), pins = new Map<string,string>();
  const reviews = new Map<string,string>(), used = new Set<string>(), revoked = new Set<string>();
  const history = events.map(({ envelope, ...e }) => {
    check(e.missionId === mission, "Package scope mismatch.");
    if (e.action === "import" && envelope) {
      try {
        const pack = verifyPackage(envelope, mission, trust);
        if (pack.digest === e.digest && pack.id === e.id && pack.version === e.version) verified.set(e.digest, pack);
      } catch { /* Preserve the history while excluding untrusted bytes from inference. */ }
    }
    if (e.action === "approve" || e.action === "reject") reviews.set(e.digest, e.action);
    if (e.action === "reject" && pins.get(e.id) === e.digest) pins.delete(e.id);
    if (e.action === "revoke") revoked.add(e.digest);
    if (e.action === "pin" || e.action === "rollback") {
      used.add(e.digest);
      pins.set(e.id, e.digest);
    }
    return e;
  });
  // Only dependencies already proven active can satisfy another pin. Cycles never enter the set.
  const active: Pack[] = [];
  const ready = new Set<string>();
  const satisfied = (p: Pack) => p.dependencies.every(d => {
    const dep = verified.get(d.digest);
    return dep && dep.id === d.id && dep.domain === p.domain && dep.version === d.version && ready.has(d.digest);
  });
  for (let n = 0; n < pins.size; n++) {
    const before = ready.size;
    for (const digest of pins.values()) {
      const pack = verified.get(digest);
      if (pack && !ready.has(digest) && !revoked.has(digest) && reviews.get(digest) === "approve" && satisfied(pack)) {
        active.push(pack);
        ready.add(digest);
      }
    }
    if (ready.size === before) break;
  }
  const packages = history.filter(e => e.action === "import").map(({ id, version, digest }) => {
    const p = verified.get(digest);
    return { id, version, digest, verified: !!p, pinned: pins.get(id) === digest, previouslyPinned: used.has(digest),
      active: ready.has(digest), revoked: revoked.has(digest), review: reviews.get(digest) ?? "pending",
      compatible: !!p && satisfied(p), domain: p?.domain, format: p?.format, signer: p?.signer,
      dependencies: p?.dependencies ?? [], losses: p?.losses ?? [], rows: p?.rows ?? [] };
  });
  return { history, packages, active };
}

export function nextAction(mission: string, events: readonly PackageEvent[], trust: readonly TrustKey[],
  input: Record<string, unknown>, at: string): PackageEvent {
  const { action } = input;
  const reviewer = field(input.reviewer,128), reason = field(input.reason,512);
  const state = resolvePackages(mission, events, trust);
  if (action === "import") {
    const envelope = field(input.envelope, MAX_ENVELOPE);
    // Bound fully materialized private history while retaining all existing legacy package capacity.
    const usedBytes = events.reduce((n,e) => n + (e.envelope ? Buffer.byteLength(e.envelope) : 0),0);
    check(usedBytes + Buffer.byteLength(envelope) <= 8 * MAX_ENVELOPE, "Mission package byte capacity reached.");
    const { id, version, digest } = verifyPackage(envelope, mission, trust);
    check(state.packages.length < 64, "Mission package capacity reached.");
    check(!state.packages.some(p => p.id === id && p.version === version), "Version already recorded.");
    return { missionId: mission, id, version, digest, action, at, reviewer, reason, envelope };
  }
  const p = state.packages.find(p => p.digest === input.digest);
  check(p && !p.revoked, "Missing or revoked package.");
  check(action === "approve" || action === "reject" || action === "pin" || action === "rollback" || action === "revoke",
    "Unknown package action.");
  if (action === "approve") check(p.verified && p.compatible, "Untrusted package or unavailable dependencies.");
  if (action === "pin" || action === "rollback") {
    check(p.review === "approve" && p.verified && p.compatible && !p.pinned, "Requires approval and active dependencies.");
    const current = state.history.filter(e => e.id === p.id && (e.action === "pin" || e.action === "rollback")).at(-1);
    const older = current && compareSemver(p.version, current.version) < 0;
    check(action === "rollback" ? older && p.previouslyPinned : !older, "Use rollback only for an earlier verified pin.");
  }
  return { missionId: mission, id: p.id, version: p.version, digest: p.digest, action, at, reviewer, reason };
}

export function packageReferences(active: readonly Pack[], domain: string): KnowledgeReferenceSource[] {
  // Finding evidence is local. Only reviewed case state may influence mission recall.
  return active.filter(p => p.domain === domain && !isPrivateEvidenceFormat(p.format)).map(p => {
    const content = canonicalJson(p.rows);
    return { referenceId: "mission." + p.id, extensionId: "knowledge-pack.mission." + p.id, extensionType: "knowledge-pack",
      extensionVersion: p.version, title: "Reviewed defensive reference " + p.id, sourceId: "mission-package:" + p.id,
      sourceRevision: p.digest, licence: "NOASSERTION", contentHash: sha256Digest(content), content,
      domains: [domain], limitations: p.losses };
  });
}
