import { canonicalJson, sha256Digest } from "./canonical.ts";
import { strictRecord } from "./engagement.ts";
import type { MissionFamily } from "./reasoning.ts";
import type { Sha256Digest } from "./types.ts";

/** Qualified additional methods are explicit additions to the owned laboratory. */
export const ASSESSMENT_PROFILES = ["account-context-v1", "control-evidence-v1"] as const;
export type AssessmentProfile = typeof ASSESSMENT_PROFILES[number];

export function isAssessmentProfile(value: unknown): value is AssessmentProfile {
  return ASSESSMENT_PROFILES.some(profile => profile === value);
}

export type ProfileGovernanceKind = "penetration-testing" | "bug-bounty" | "red-teaming" | "blue-teaming" | "purple-teaming";

/** Governance labels describe scope and oversight, never standalone execution authority. */
export function profileGovernance(profile: AssessmentProfile) {
  const account = profile === "account-context-v1";
  if (!isAssessmentProfile(profile)) throw new Error("Unqualified assessment profile.");
  const acceptedKinds: readonly ProfileGovernanceKind[] = account
    ? ["penetration-testing", "bug-bounty", "red-teaming"] : ["penetration-testing", "blue-teaming", "purple-teaming"];
  const missionFamilies: readonly MissionFamily[] = account ? ["penetration-testing", "red-teaming"] : ["penetration-testing", "blue-teaming", "purple-teaming"];
  return {
    profile, acceptedKinds, missionFamilies,
    capabilityIds: account ? ["account.read"] as const : ["control.inspect"] as const,
    qualification: account ? "owned-synthetic-account-read" : "supplied-synthetic-control-telemetry",
    unavailable: ["external-targets", "live-scanning", "exploitation", "credential-collection", "arbitrary-shell", "persistence", "evasion", "lateral-movement", "target-modification", "unreviewed-mcp"] as const,
  };
}

export function profileMissionFamily(profile: AssessmentProfile, kind: ProfileGovernanceKind): MissionFamily {
  if (!profileGovernance(profile).acceptedKinds.includes(kind)) throw new Error("Assessment governance does not qualify this profile.");
  return kind === "bug-bounty" ? "penetration-testing" : kind;
}

export const CONTROL_EVIDENCE_ARTIFACT_ID = "synthetic-control-telemetry-v1" as const;
export const CONTROL_EVIDENCE_METHOD = "control-coverage-v1" as const;
export const CONTROL_EVIDENCE_DIGEST = "sha256:1080e15bfc27df0663bb186269b7e0edc2b4f13e0840b21f1eb3b6d5041bb284" as const;
export const CONTROL_EVIDENCE_MAX_BYTES = 4096;

export interface ControlInspectParameters {
  readonly artifactId: typeof CONTROL_EVIDENCE_ARTIFACT_ID;
  readonly contentHash: Sha256Digest;
  readonly method: typeof CONTROL_EVIDENCE_METHOD;
}

export function parseControlInspectParameters(value: unknown): ControlInspectParameters {
  const r = strictRecord(value, ["artifactId", "contentHash", "method"], "control inspect parameters");
  if (r.artifactId !== CONTROL_EVIDENCE_ARTIFACT_ID || r.method !== CONTROL_EVIDENCE_METHOD || r.contentHash !== CONTROL_EVIDENCE_DIGEST) {
    throw new Error("Unreviewed control evidence, method or content pin.");
  }
  return { artifactId: CONTROL_EVIDENCE_ARTIFACT_ID, method: CONTROL_EVIDENCE_METHOD, contentHash: CONTROL_EVIDENCE_DIGEST };
}

interface ControlTelemetry {
  readonly schemaVersion: "control-telemetry-v1";
  readonly artifactId: typeof CONTROL_EVIDENCE_ARTIFACT_ID;
  readonly issuedEvents: readonly string[];
  readonly observedEvents: readonly string[];
  readonly detections: readonly string[];
}

export interface ControlEvidence extends ControlInspectParameters {
  readonly schemaVersion: "assessment-control-evidence-v1";
  readonly status: "observed";
  readonly expectedEventCount: number;
  readonly observedEventCount: number;
  readonly matchedDetectionCount: number;
  /** Original supplied synthetic event IDs are retained for independent replay. */
  readonly telemetry: ControlTelemetry;
}

/** Validate the closed data model, exact immutable original and cross-record membership. */
export function parseControlTelemetry(value: unknown): ControlTelemetry {
  const r = strictRecord(value, ["schemaVersion", "artifactId", "issuedEvents", "observedEvents", "detections"], "control telemetry");
  const events = (items: unknown): readonly string[] => {
    if (!Array.isArray(items) || items.length > 16 || items.some(item => typeof item !== "string" || !/^test-event-[1-9][0-9]?$/.test(item)) || new Set(items).size !== items.length) {
      throw new Error("Invalid synthetic event identities.");
    }
    return [...items] as string[];
  };
  if (r.schemaVersion !== "control-telemetry-v1" || r.artifactId !== CONTROL_EVIDENCE_ARTIFACT_ID) throw new Error("Unreviewed control telemetry.");
  const issuedEvents = events(r.issuedEvents), observedEvents = events(r.observedEvents), detections = events(r.detections);
  if (!issuedEvents.length || observedEvents.some(id => !issuedEvents.includes(id)) || detections.some(id => !observedEvents.includes(id))) {
    throw new Error("Control telemetry contains an unbound observation or detection.");
  }
  const telemetry: ControlTelemetry = { schemaVersion: "control-telemetry-v1", artifactId: CONTROL_EVIDENCE_ARTIFACT_ID, issuedEvents, observedEvents, detections };
  if (sha256Digest(canonicalJson(telemetry) + "\n") !== CONTROL_EVIDENCE_DIGEST) throw new Error("Supplied telemetry differs from the reviewed content pin.");
  return telemetry;
}

export function parseControlEvidence(value: unknown): ControlEvidence {
  const r = strictRecord(value, ["schemaVersion", "status", "artifactId", "method", "contentHash", "expectedEventCount", "observedEventCount", "matchedDetectionCount", "telemetry"], "control evidence");
  if (r.schemaVersion !== "assessment-control-evidence-v1" || r.status !== "observed") throw new Error("Unverified control evidence.");
  const parameters = parseControlInspectParameters({ artifactId: r.artifactId, method: r.method, contentHash: r.contentHash });
  const telemetry = parseControlTelemetry(r.telemetry);
  if (r.expectedEventCount !== telemetry.issuedEvents.length || r.observedEventCount !== telemetry.observedEvents.length || r.matchedDetectionCount !== telemetry.detections.length) {
    throw new Error("Control evidence counts do not match exact supplied telemetry.");
  }
  return { ...parameters, schemaVersion: "assessment-control-evidence-v1", status: "observed", expectedEventCount: telemetry.issuedEvents.length,
    observedEventCount: telemetry.observedEvents.length, matchedDetectionCount: telemetry.detections.length, telemetry };
}
