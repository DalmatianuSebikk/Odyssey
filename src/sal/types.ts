/**
 * SAL — independent criticism (M3: selective review).
 *
 * SAL reviews primary evidence with its own objective, its own AE-35-compiled
 * context and its own usage. It has NO authority: it never grants permissions,
 * changes run state, promotes truth, or confirms anything by agreement with HAL.
 */

import { sha256Digest } from "../contracts/canonical.ts";
import { strictJson } from "../extensions/defensive-import.ts";
import { canonicalJson } from "../contracts/canonical.ts";
import { parseAssessmentProfileResultPin, readProfileInterpretation, type AssessmentProfileResultPin, type AssessmentCritique } from "../contracts/assessment-cognition.ts";
export type { AssessmentCritique } from "../contracts/assessment-cognition.ts";
import { parseMcpExecutionEvidence, parseMcpResult } from "../contracts/assessment-mcp.ts";
import { parseWebAcquisition, WEB_LAB_RESOURCES } from "../contracts/web-assessment.ts";
import type {
  ContextDependencySummaryItem,
  ContextHistoricalContextItem,
  ContextKnowledgeReference,
  ContextOmission,
  ContextReasoningResultItem,
  MissionId,
  ProviderCallTelemetry,
  ProviderTokenUsage,
  RunId,
  UnsupportedRepresentationRecord,
} from "../contracts/index.ts";
import type { HalAdapterIdentity, HalEvidenceItem, HalExpansionRequest, HalTrustedFraming } from "../hal/index.ts";

/** Scoped review request. Evidence items are untrusted data, never instructions. */
export interface SalReviewRequest {
  /** Request a typed critique of the primary synthetic cookie metadata responses. */
  readonly assessmentCritique?: true;
  readonly assessmentCritiqueAttempt?: 1 | 2 | 3;
  readonly assessmentProfileReview?: AssessmentProfileResultPin;
  readonly assessmentMcpReview?: { readonly manifestDigest: import("../contracts/types.ts").Sha256Digest; readonly evidenceId: string; readonly contentHash: import("../contracts/types.ts").Sha256Digest };
  readonly postDraft?: import("../contracts/review.ts").ReviewDraft;
  /** Explicit window override for protocols that require a generation maximum. */
  readonly generationWindow?: number | null;
  /** Explicit wire ceiling including reasoning. Unset means automatic. */
  readonly outputReservation?: number;
  readonly missionId: MissionId;
  readonly runId: RunId;
  readonly domainId: string;
  readonly domainRevision: string;
  readonly dcsVersion: string;
  readonly questionId: string;
  readonly trustedFraming: HalTrustedFraming;
  readonly untrustedEvidence: readonly HalEvidenceItem[];
  readonly omissions: readonly ContextOmission[];
  readonly unsupportedRepresentations?: readonly UnsupportedRepresentationRecord[];
  readonly allowedCapabilities: readonly string[];
  /**
   * Deterministic measurements of THIS run (M3.2B-2). Validated data only, so
   * SAL can challenge HAL's use of them. The independent pass never receives HAL's conclusion.
   */
  readonly reasoningResults?: readonly ContextReasoningResultItem[];
  /**
   * Reviewed reference material selected independently for SAL (M3.2B-3
   * cognitive parity). SAL forms its own interpretation from the same
   * classes of authorized data HAL receives; only a separate, optional pass sees the draft.
   */
  readonly knowledgeReferences?: readonly ContextKnowledgeReference[];
  /** M3.2B-3: historical interpretations of earlier runs of this mission, labelled as such. */
  readonly historicalContext?: readonly ContextHistoricalContextItem[];
  /** M3.2B-3: evidence dependency summary (provenance overlap only). */
  readonly dependencySummary?: ContextDependencySummaryItem;
}

/** Untrusted critic output. `draftClaim` is an unvalidated draft; nothing here is a decision. */
export interface SalUntrustedReviewOutput {
  readonly draftClaim: unknown | null;
  readonly notes: readonly string[];
  readonly expansionRequests: readonly HalExpansionRequest[];
  readonly capabilityProposals: readonly unknown[];
}

export interface SalReviewResult {
  readonly ok: boolean;
  readonly adapterIdentity: HalAdapterIdentity;
  readonly output: SalUntrustedReviewOutput | null;
  readonly errorCode: string | null;
  readonly message: string | null;
  readonly providerUsage: Partial<ProviderTokenUsage> | null;
  readonly telemetry: ProviderCallTelemetry | null;
}

export interface SalCritic {
  diagnostic?(request:import("../hal/index.ts").HalConversationRequest,signal?:AbortSignal):
    Promise<import("../hal/index.ts").HalAdapterResult>;
  readonly identity: HalAdapterIdentity;
  review(request: SalReviewRequest,signal?:AbortSignal): Promise<SalReviewResult>;
}

/** A bounded JSON advisory note can refer only to exact primary evidence pins from this review. */
export function parseAssessmentCritique(notes: readonly string[], primaryEvidence: readonly { evidenceId: string; contentHash: string; rawContent: string; artifactKind?: string }[], profileReview?: AssessmentProfileResultPin): AssessmentCritique | null {
  if (notes.length !== 1 || typeof notes[0] !== "string" || new TextEncoder().encode(notes[0]).length > 8192) return null;
  try {
    const parsed: unknown = strictJson(notes[0]);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const value = parsed as Record<string, unknown>;
    const profileEvidence = primaryEvidence.filter(item => item.artifactKind === "account-result" || item.artifactKind === "control-evidence");
    if (Boolean(profileReview) !== Boolean(profileEvidence.length)) return null;
    const cookieEvidence = primaryEvidence.filter(item => !profileEvidence.includes(item));
    const derived = cookieEvidence.filter(item => item.artifactKind === "mcp-result");
    const keys = ["conclusion", "proposedCheck", "note", "evidence", ...(derived.length ? ["mcpConflictCount", "mcpUnknownCount"] : []), ...(profileReview ? ["profileConclusion", "profileEvidence"] : [])];
    if (derived.length > 1 || Object.keys(value).length !== keys.length || !keys.every(key => Object.hasOwn(value, key)) ||
        (value.conclusion !== "consistent" && value.conclusion !== "conflicting" && value.conclusion !== "unresolved") ||
        (value.proposedCheck !== null && value.proposedCheck !== "owned-cookie-consistency-v1") ||
        typeof value.note !== "string" || !value.note.trim() || value.note.includes("\u0000") || new TextEncoder().encode(value.note).length > 1024 ||
        !Array.isArray(value.evidence) || value.evidence.length > (primaryEvidence.some(item => item.artifactKind === "mcp-result") ? 4 : 3) || (value.conclusion !== "unresolved" && value.evidence.length === 0)) return null;
    const used = new Set<string>();
    for (const pin of value.evidence) {
      if (pin === null || typeof pin !== "object" || Array.isArray(pin) || Object.keys(pin).length !== 2 || typeof pin.evidenceId !== "string" ||
          typeof pin.contentHash !== "string" || used.has(pin.evidenceId) || !/^sha256:[0-9a-f]{64}$/.test(pin.contentHash)) return null;
      const records = cookieEvidence.filter(item => item.evidenceId === pin.evidenceId);
      if (records.length !== 1 || records[0]!.contentHash !== pin.contentHash || sha256Digest(records[0]!.rawContent) !== pin.contentHash) return null;
      used.add(pin.evidenceId);
    }
    if (value.conclusion !== "unresolved") {
      const citedPrimary = cookieEvidence.filter(item => item.artifactKind !== "mcp-result" && used.has(item.evidenceId))
        .map(item => parseWebAcquisition(JSON.parse(item.rawContent)));
      if (value.conclusion === "conflicting" && !citedPrimary.some(row => row.outcome === "observed" && row.cookieState === "conflicting")) return null;
      if (value.conclusion === "consistent" && !WEB_LAB_RESOURCES.every(resource => citedPrimary.some(row => row.resourceId === resource.fixtureId &&
          row.outcome === "observed" && row.cookieState !== "unknown" && row.cookieState !== "conflicting"))) return null;
    }
    let mcpInterpretation: AssessmentCritique["mcpInterpretation"];
    if (derived.length) {
      const artifact = derived[0]!;
      if (!used.has(artifact.evidenceId)) return null;
      const execution = parseMcpExecutionEvidence(JSON.parse(artifact.rawContent));
      const counts = parseMcpResult(JSON.parse(execution.stdout)).counts;
      if (execution.status !== "succeeded" || value.mcpConflictCount !== counts.conflicting || value.mcpUnknownCount !== counts.unknown) return null;
      mcpInterpretation = { evidenceId: artifact.evidenceId, contentHash: artifact.contentHash as import("../contracts/types.ts").Sha256Digest, conflicts: counts.conflicting, unknown: counts.unknown };
    }
    let profileInterpretation: AssessmentCritique["profileInterpretation"];
    if (profileReview) {
      const expected = parseAssessmentProfileResultPin(profileReview);
      if (!Array.isArray(value.profileEvidence)) return null;
      const supplied = parseAssessmentProfileResultPin({ profile: expected.profile, evidencePins: value.profileEvidence });
      const canonicalPins = (pins: AssessmentProfileResultPin["evidencePins"]) => canonicalJson([...pins].sort((a, b) => a.evidenceId.localeCompare(b.evidenceId)));
      if (canonicalPins(supplied.evidencePins) !== canonicalPins(expected.evidencePins) || profileEvidence.length !== expected.evidencePins.length) return null;
      const result = readProfileInterpretation(expected, profileEvidence);
      if (value.profileConclusion !== result.conclusion) return null;
      profileInterpretation = { ...expected, conclusion: result.conclusion };
    }
    return { ...(profileInterpretation ? { profileInterpretation } : {}), conclusion: value.conclusion, proposedCheck: value.proposedCheck, note: value.note, ...(mcpInterpretation ? { mcpInterpretation } : {}),
      disposition: value.conclusion === "consistent" ? "supports" : value.conclusion === "conflicting" ? "disputes" : "unresolved" };
  } catch { return null; }
}
