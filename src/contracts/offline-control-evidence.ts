import { hashCanonicalValue } from "./canonical.ts";
import { engagementId, engagementTime, strictRecord } from "./engagement.ts";
import type { IsoTimestamp, Sha256Digest } from "./types.ts";

export const OFFLINE_CONTROL_TELEMETRY_BYTES = 128 * 1024;
export const OFFLINE_CONTROL_MAX_EVENTS = 4096;
export type OfflineControlOutcome = "covered" | "gap" | "inconclusive";

/** Operator-minimized only. No raw log messages, URLs, credentials, addresses,
 * arbitrary fields or executable payloads are part of this evidence contract. */
export interface OfflineControlTelemetry {
  readonly schemaVersion: "offline-control-telemetry-v1";
  readonly artifactId: string;
  readonly assetId: string;
  readonly capturedAt: IsoTimestamp;
  readonly issuedEvents: readonly string[];
  readonly observedEvents: readonly string[];
  readonly detections: readonly string[];
}

export interface OfflineControlSummary {
  readonly outcome: OfflineControlOutcome;
  readonly expectedEventCount: number;
  readonly observedEventCount: number;
  readonly matchedDetectionCount: number;
  readonly evidenceDigest: Sha256Digest;
}

function events(value: unknown, required: boolean): string[] {
  if (!Array.isArray(value) || value.length > OFFLINE_CONTROL_MAX_EVENTS || (required && !value.length) ||
      value.some(id => typeof id !== "string" || !/^event-[1-9][0-9]{0,7}$/.test(id)) || new Set(value).size !== value.length) {
    throw new Error("Control event identities must be bounded, unique opaque event IDs.");
  }
  return [...value] as string[];
}

export function parseOfflineControlTelemetry(value: unknown): OfflineControlTelemetry {
  const r = strictRecord(value, ["schemaVersion", "artifactId", "assetId", "capturedAt", "issuedEvents", "observedEvents", "detections"], "offline control telemetry");
  if (r.schemaVersion !== "offline-control-telemetry-v1") throw new Error("Unsupported control evidence schema.");
  const issuedEvents = events(r.issuedEvents, true), observedEvents = events(r.observedEvents, false), detections = events(r.detections, false);
  const issued = new Set(issuedEvents), observed = new Set(observedEvents);
  if (observedEvents.some(id => !issued.has(id)) || detections.some(id => !observed.has(id))) throw new Error("Observation or detection is outside its issued/observed event scope.");
  return { schemaVersion: "offline-control-telemetry-v1", artifactId: engagementId(r.artifactId, "artifact ID"), assetId: engagementId(r.assetId, "asset ID"),
    capturedAt: engagementTime(r.capturedAt, "capture time"), issuedEvents, observedEvents, detections };
}

export function summarizeOfflineControlTelemetry(input: unknown): OfflineControlSummary {
  const data = parseOfflineControlTelemetry(input);
  const expectedEventCount = data.issuedEvents.length, observedEventCount = data.observedEvents.length, matchedDetectionCount = data.detections.length;
  const outcome = controlCoverageOutcome(expectedEventCount, observedEventCount, matchedDetectionCount);
  return { outcome, expectedEventCount, observedEventCount, matchedDetectionCount, evidenceDigest: hashCanonicalValue(data) };
}

export function controlCoverageOutcome(expected: number, observed: number, detections: number): OfflineControlOutcome {
  if (![expected, observed, detections].every(value => Number.isSafeInteger(value) && value >= 0) || detections > observed || observed > expected) {
    throw new Error("Control coverage counts are invalid.");
  }
  return expected === 0 || observed < expected ? "inconclusive" : detections < observed ? "gap" : "covered";
}

/** Pin the actual installed deterministic parser and producer, plus the
 * evidence schema and limits. Source and bundled runtimes requalify separately. */
export const OFFLINE_CONTROL_EVIDENCE_CONTRACT_DIGEST = hashCanonicalValue({ schemaVersion: "offline-control-telemetry-v1", maximumBytes: OFFLINE_CONTROL_TELEMETRY_BYTES,
  maximumEvents: OFFLINE_CONTROL_MAX_EVENTS, eventToken: "event-positive-decimal", parser: parseOfflineControlTelemetry.toString(), events: events.toString() });
export const OFFLINE_CONTROL_PRODUCER_DIGEST = hashCanonicalValue({ evidenceContractDigest: OFFLINE_CONTROL_EVIDENCE_CONTRACT_DIGEST,
  summarize: summarizeOfflineControlTelemetry.toString(), outcome: controlCoverageOutcome.toString() });
