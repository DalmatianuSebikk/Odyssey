import { hashCanonicalValue, sha256Digest } from "../contracts/canonical.ts";
import type { EngagementRevision } from "../contracts/engagement.ts";
import type { EvidenceRecord, RunRecord, Sha256Digest } from "../contracts/types.ts";
import { isWebOperation, parseWebAcquisition, resolveWebResource, WEB_LAB_EXCLUSIONS, WEB_LAB_RESOURCES,
  type WebAcquisition, type WebLabResource, type WebOperation } from "../contracts/web-assessment.ts";
import type { AssessmentActionReceipt } from "../monolith/engagement.ts";

export interface WebCoverageInput {
  readonly engagement: EngagementRevision;
  readonly actions: readonly AssessmentActionReceipt[];
  readonly evidence: readonly EvidenceRecord[];
  readonly run: RunRecord;
  /** Independent host verification; never inferred from a model claim or the exit code alone. */
  readonly pythonVerified: boolean;
}

export type WebCoverageState = "observed" | "blocked" | "failed" | "incomplete" | "unresolved";
export interface WebEvidenceReference {
  readonly evidenceId: string;
  readonly contentHash: Sha256Digest;
  readonly actionDigest: Sha256Digest;
}
export interface WebPhysicalReceipt {
  readonly resourceId: string;
  readonly operation: WebOperation;
  readonly actionId: string;
  readonly actionDigest: Sha256Digest;
  readonly receiptStatus: AssessmentActionReceipt["status"];
  readonly outcome: WebAcquisition["outcome"] | null;
  /** Null means an attempt whose physical request count cannot be verified. */
  readonly requestCount: 0 | 1 | null;
  readonly transport: WebAcquisition["transport"] | null;
  readonly evidence: WebEvidenceReference | null;
}
export interface WebCoverageRow {
  readonly resourceId: string;
  readonly path: string;
  readonly operation: WebOperation;
  readonly authorized: boolean;
  readonly prerequisite: "met" | "not-required" | "missing";
  readonly state: WebCoverageState;
  readonly reason: "authorized-observation" | "scope-excluded" | "redirect-denied" | "unavailable" |
    "interrupted-or-limited" | "inconsistent-observations" | "unverified-attempt" | "missing-frontier" | "not-attempted";
  readonly evidence: readonly WebEvidenceReference[];
}
export interface WebCoverage {
  readonly schemaVersion: "web-coverage-v1";
  readonly missionId: string;
  readonly runId: string;
  readonly engagementDigest: Sha256Digest;
  readonly rows: readonly WebCoverageRow[];
  readonly counts: { readonly total: number; readonly authorized: number; readonly observed: number; readonly blocked: number;
    readonly failed: number; readonly incomplete: number; readonly unresolved: number; readonly unknown: number };
  readonly physicalRequests: { readonly observed: number; readonly zero: number; readonly unknown: number; readonly receipts: readonly WebPhysicalReceipt[] };
  readonly excluded: { readonly scopePaths: readonly string[];
    readonly discovered: readonly { readonly target: string; readonly reason: WebAcquisition["excluded"][number]["reason"];
      readonly evidence: readonly WebEvidenceReference[] }[] };
  readonly discoveredResources: readonly string[];
  readonly tls: "not-applicable";
  readonly dns: "not-used";
  readonly pythonVerified: boolean;
}

/** A verified normalized acquisition alongside the recorded physical attempt; no raw body is retained. */
export interface WebReceiptProjection {
  readonly receipt: WebPhysicalReceipt;
  readonly acquisition: WebAcquisition | null;
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
const digestPattern = /^sha256:[0-9a-f]{64}$/;
const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/;
export function isAssessmentDigest(value: unknown): value is Sha256Digest { return typeof value === "string" && digestPattern.test(value); }

/** Match a stored action to the run's immutable plan and engagement pins. */
export function scopedAssessmentAction(input: WebCoverageInput, receipt: AssessmentActionReceipt): Record<string, unknown> | null {
  const action = record(receipt.action);
  if (!action || input.run.missionId !== input.engagement.missionId || action.missionId !== input.engagement.missionId ||
      action.runId !== input.run.runId || action.engagementDigest !== input.engagement.digest ||
      !isAssessmentDigest(action.planDigest) || typeof action.actionId !== "string" || !idPattern.test(action.actionId) ||
      action.capabilityVersion !== "1" || typeof action.phaseId !== "string" || !idPattern.test(action.phaseId) ||
      !["hal", "sal", "operator"].includes(String(action.actorRole)) ||
      input.run.pinned.effectiveSettingsHash !== hashCanonicalValue({ engagement: input.engagement.digest, plan: action.planDigest })) return null;
  return action;
}

export function assessmentReceiptDigestMatches(receipt: AssessmentActionReceipt): boolean {
  try { return isAssessmentDigest(receipt.actionDigest) && hashCanonicalValue(receipt.action) === receipt.actionDigest; }
  catch { return false; }
}

/** Only consume the unique, content-checked evidence explicitly named by a committed receipt. */
export function linkedAssessmentEvidence(input: WebCoverageInput, receipt: AssessmentActionReceipt,
  sourceId: string, artifactKind: string, method: string): EvidenceRecord | null {
  if (!scopedAssessmentAction(input, receipt) || !assessmentReceiptDigestMatches(receipt) ||
      (receipt.status !== "succeeded" && receipt.status !== "failed") || !receipt.evidenceId ||
      !Number.isSafeInteger(receipt.reservedBytes) || receipt.reservedBytes < 0) return null;
  const matches = input.evidence.filter(item => item.evidenceId === receipt.evidenceId && item.missionId === input.engagement.missionId && item.runId === input.run.runId);
  if (matches.length !== 1) return null;
  const item = matches[0]!;
  if (!item.synthetic || item.artifactKind !== artifactKind || item.mediaType !== "application/json" || item.basis !== "observed" ||
      item.trustClass !== "untrusted-artifact" || item.provenance.sourceId !== sourceId || item.provenance.sourceRevision !== receipt.actionDigest ||
      String(item.provenance.acquisitionMethod) !== method || typeof item.rawContent !== "string" ||
      !isAssessmentDigest(item.contentHash) || item.byteLength !== new TextEncoder().encode(item.rawContent).length ||
      item.byteLength > receipt.reservedBytes || sha256Digest(item.rawContent) !== item.contentHash) return null;
  return item;
}

function authorized(engagement: EngagementRevision, resource: WebLabResource): boolean {
  return (engagement.allowedCapabilities as readonly string[]).includes(resource.capabilityId) &&
    engagement.fixtures.some(pin => pin.fixtureId === resource.fixtureId && pin.contentHash === resource.contentHash);
}

function evidenceRef(evidence: EvidenceRecord, receipt: AssessmentActionReceipt): WebEvidenceReference {
  return { evidenceId: evidence.evidenceId, contentHash: evidence.contentHash, actionDigest: receipt.actionDigest };
}
function sortedRefs(refs: readonly WebEvidenceReference[]): WebEvidenceReference[] {
  const unique = new Map(refs.map(ref => [ref.evidenceId + "|" + ref.actionDigest, ref]));
  return [...unique.values()].sort((a, b) => a.evidenceId.localeCompare(b.evidenceId) || a.actionDigest.localeCompare(b.actionDigest));
}

/** Preserve even an unverified physical attempt, while keeping foreign or unauthorized scopes out. */
export function projectWebReceipts(input: WebCoverageInput): readonly WebReceiptProjection[] {
  const candidates = input.actions.flatMap(receipt => {
    const action = scopedAssessmentAction(input, receipt);
    if (!action || !isWebOperation(action.capabilityId)) return [];
    const parameters = record(action.parameters);
    if (!parameters || Object.keys(parameters).length !== 2 || typeof parameters.fixtureId !== "string" || !isAssessmentDigest(parameters.contentHash)) return [];
    const resource = resolveWebResource(parameters.fixtureId, parameters.contentHash, action.capabilityId);
    if (!resource || !authorized(input.engagement, resource) || !isAssessmentDigest(receipt.actionDigest)) return [];
    return [{ receipt, actionId: action.actionId as string, resource }];
  }).sort((a, b) => a.actionId.localeCompare(b.actionId) || a.receipt.actionDigest.localeCompare(b.receipt.actionDigest));
  const groups = new Map<string, typeof candidates>();
  for (const candidate of candidates) groups.set(candidate.actionId, [...(groups.get(candidate.actionId) ?? []), candidate]);
  const projected: WebReceiptProjection[] = [];
  for (const group of groups.values()) {
    const { receipt, actionId, resource } = group[0]!;
    let evidence: EvidenceRecord | null = null;
    let acquisition: WebAcquisition | null = null;
    // Duplicate action identities are ambiguous and cannot establish physical request counts.
    if (group.length === 1) {
      evidence = linkedAssessmentEvidence(input, receipt, resource.fixtureId, "response", "owned-web-fixture-http");
      if (evidence) try {
        const parsed = parseWebAcquisition(JSON.parse(evidence.rawContent));
        if (parsed.resourceId === resource.fixtureId && parsed.path === resource.path && parsed.operation === resource.capabilityId &&
            (receipt.status === "succeeded") === (parsed.outcome === "observed")) acquisition = parsed;
      } catch { /* Invalid evidence leaves the physical attempt unknown. */ }
    }
    projected.push({ receipt: { resourceId: resource.fixtureId, operation: resource.capabilityId, actionId, actionDigest: receipt.actionDigest,
      receiptStatus: receipt.status, outcome: acquisition?.outcome ?? null, requestCount: acquisition?.transport.requestCount ?? null,
      transport: acquisition?.transport ?? null, evidence: acquisition && evidence ? evidenceRef(evidence, receipt) : null }, acquisition });
  }
  return projected;
}

function observationDigest(acquisition: WebAcquisition): Sha256Digest {
  const { transport: _transport, ...normalized } = acquisition;
  return hashCanonicalValue(normalized);
}

function resourceState(attempts: readonly WebReceiptProjection[]): Pick<WebCoverageRow, "state" | "reason"> {
  if (!attempts.length) return { state: "unresolved", reason: "not-attempted" };
  const known = attempts.flatMap(item => item.acquisition ? [item.acquisition] : []);
  const observed = known.filter(a => a.outcome === "observed");
  if (observed.length) {
    if (new Set(observed.map(observationDigest)).size > 1) return { state: "incomplete", reason: "inconsistent-observations" };
    return observed.length === attempts.length ? { state: "observed", reason: "authorized-observation" } :
      { state: "incomplete", reason: "interrupted-or-limited" };
  }
  if (attempts.some(item => item.receipt.receiptStatus === "reserved" || item.receipt.receiptStatus === "outcome-unknown") ||
      known.some(a => ["rate-limited", "output-limit", "cancelled", "unsupported"].includes(a.outcome))) {
    return { state: "incomplete", reason: "interrupted-or-limited" };
  }
  if (known.length !== attempts.length) return { state: "unresolved", reason: "unverified-attempt" };
  if (known.every(a => a.outcome === "redirect-denied")) return { state: "blocked", reason: "redirect-denied" };
  if (known.every(a => a.outcome === "unavailable")) return { state: "failed", reason: "unavailable" };
  return { state: "incomplete", reason: "interrupted-or-limited" };
}

export function projectWebCoverage(input: WebCoverageInput): WebCoverage {
  const { digest: engagementDigest, ...engagementBody } = input.engagement;
  if (input.run.missionId !== input.engagement.missionId || !isAssessmentDigest(engagementDigest) ||
      hashCanonicalValue(engagementBody) !== engagementDigest || !isAssessmentDigest(input.run.pinned.effectiveSettingsHash)) {
    throw new Error("Web coverage scope or immutable revision mismatch.");
  }
  const attempts = projectWebReceipts(input);
  const root = attempts.filter(item => item.receipt.resourceId === "web-root" && item.acquisition?.outcome === "observed");
  const rootConsistent = resourceState(attempts.filter(item => item.receipt.resourceId === "web-root")).state === "observed";
  const rows: WebCoverageRow[] = WEB_LAB_RESOURCES.map(resource => {
    const allowed = authorized(input.engagement, resource);
    const matches = attempts.filter(item => item.receipt.resourceId === resource.fixtureId);
    const prerequisite = resource.fixtureId === "web-root" ? "not-required" as const :
      rootConsistent && root.length > 0 && root.every(item => item.acquisition!.discovered.includes(resource.fixtureId)) ? "met" as const : "missing" as const;
    let status = allowed ? resourceState(matches) : { state: "blocked" as const, reason: "scope-excluded" as const };
    if (status.state === "observed" && prerequisite === "missing") status = { state: "incomplete", reason: "missing-frontier" };
    return { resourceId: resource.fixtureId, path: resource.path, operation: resource.capabilityId, authorized: allowed, prerequisite,
      ...status, evidence: sortedRefs(matches.flatMap(item => item.receipt.evidence ? [item.receipt.evidence] : [])) };
  });
  const discovered = new Set(root.flatMap(item => item.acquisition!.discovered));
  const excluded = new Map<string, { target: string; reason: WebAcquisition["excluded"][number]["reason"]; evidence: WebEvidenceReference[] }>();
  for (const item of root) for (const link of item.acquisition!.excluded) {
    const key = JSON.stringify([link.reason, link.target]);
    const existing = excluded.get(key) ?? { ...link, evidence: [] };
    if (item.receipt.evidence) existing.evidence.push(item.receipt.evidence);
    excluded.set(key, existing);
  }
  const count = (state: WebCoverageState) => rows.filter(row => row.state === state).length;
  const receipts = attempts.map(item => item.receipt);
  const observed = receipts.reduce((sum, receipt) => sum + (receipt.requestCount ?? 0), 0);
  return { schemaVersion: "web-coverage-v1", missionId: input.engagement.missionId, runId: input.run.runId, engagementDigest: input.engagement.digest, rows,
    counts: { total: rows.length, authorized: rows.filter(row => row.authorized).length, observed: count("observed"), blocked: count("blocked"),
      failed: count("failed"), incomplete: count("incomplete"), unresolved: count("unresolved"), unknown: count("incomplete") + count("unresolved") },
    physicalRequests: { observed, zero: receipts.filter(receipt => receipt.requestCount === 0).length,
      unknown: receipts.filter(receipt => receipt.requestCount === null).length, receipts },
    excluded: { scopePaths: [...WEB_LAB_EXCLUSIONS], discovered: [...excluded.values()].sort((a, b) => a.reason.localeCompare(b.reason) || a.target.localeCompare(b.target))
      .map(item => ({ ...item, evidence: sortedRefs(item.evidence) })) },
    discoveredResources: WEB_LAB_RESOURCES.filter(resource => discovered.has(resource.fixtureId)).map(resource => resource.fixtureId),
    tls: "not-applicable", dns: "not-used", pythonVerified: input.pythonVerified && rows.every(row => !row.authorized || row.state === "observed") &&
      rows.some(row => row.state === "observed") };
}
