/**
 * Operator review lifecycle for installed extensions (M3.2B-3).
 *
 * M3.2B-2 read the review status only from the manifest, so an operator-supplied
 * package could declare itself approved. This module owns the effective review
 * status of an installed entry and the lifecycle state the catalogue reports:
 *
 *   - A repository-shipped manifest (native or external-repository content) carries
 *     the review the Odyssey maintainers recorded when it was vendored.
 *   - An operator-supplied manifest (`source.kind === "operator"`) is a CLAIM: it is
 *     pending until an attributable operator decision approves it. It can never
 *     approve itself. A declared "excluded" is honoured as a refusal.
 *   - An operator decision is bound to the exact manifest hash it reviewed. Any
 *     change to the manifest (a new source revision, an edited reference, a changed
 *     limitation) leaves the new manifest unreviewed, which is pending again.
 *   - A decision grants nothing but the right to be enabled. Capabilities are still
 *     authorized by CHANDRA at the access boundary.
 */
import type {
  ExtensionLifecycleState,
  ExtensionLockEntry,
  ExtensionManifest,
  ExtensionReviewDecision,
  ExtensionReviewRecord,
  ExtensionReviewStatus,
} from "../contracts/index.ts";

export const MAX_REVIEWER_LENGTH = 120;
export const MAX_REVIEW_SUMMARY_LENGTH = 2000;
export const MAX_REVIEW_LIMITATION_LENGTH = 500;
export const MAX_REVIEW_LIMITATIONS = 24;

export type EffectiveReviewStatus = ExtensionReviewStatus | "rejected";

export interface EffectiveReview {
  readonly status: EffectiveReviewStatus;
  /** Where the status comes from, so an inspection can tell a claim from a decision. */
  readonly origin: "manifest-declared" | "operator-decision" | "operator-declared-pending";
  readonly decision: ExtensionReviewRecord | null;
  /** True when an earlier decision exists but was given for a different manifest. */
  readonly invalidatedByManifestChange: boolean;
  readonly note: string;
}

export interface ReviewInput {
  readonly decision: ExtensionReviewDecision;
  readonly reviewer: string;
  readonly summary: string;
  readonly limitations?: readonly string[];
}

export class ReviewInputError extends Error {
  readonly code = "invalid-review-input" as const;
  constructor(message: string) {
    super(message);
    this.name = "ReviewInputError";
  }
}

/** Validates an operator review decision before anything is recorded. */
export function parseReviewInput(value: unknown): ReviewInput {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ReviewInputError("A review must be an object with decision, reviewer and summary.");
  }
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!["decision", "reviewer", "summary", "limitations"].includes(key)) {
      throw new ReviewInputError(`Unknown review field "${key}". Only decision, reviewer, summary and limitations are accepted.`);
    }
  }
  const decision = record["decision"];
  if (decision !== "approved" && decision !== "rejected") {
    throw new ReviewInputError('decision must be "approved" or "rejected".');
  }
  const reviewer = record["reviewer"];
  if (typeof reviewer !== "string" || reviewer.trim().length === 0 || reviewer.length > MAX_REVIEWER_LENGTH) {
    throw new ReviewInputError(`reviewer must be a non-empty identity of at most ${MAX_REVIEWER_LENGTH} characters.`);
  }
  const summary = record["summary"];
  if (typeof summary !== "string" || summary.trim().length === 0 || summary.length > MAX_REVIEW_SUMMARY_LENGTH) {
    throw new ReviewInputError(`summary must be a non-empty justification of at most ${MAX_REVIEW_SUMMARY_LENGTH} characters.`);
  }
  const rawLimitations = record["limitations"];
  if (rawLimitations === undefined) {
    return { decision, reviewer: reviewer.trim(), summary: summary.trim() };
  }
  if (!Array.isArray(rawLimitations) || rawLimitations.length > MAX_REVIEW_LIMITATIONS) {
    throw new ReviewInputError(`limitations must be an array of at most ${MAX_REVIEW_LIMITATIONS} strings.`);
  }
  const limitations: string[] = [];
  for (const entry of rawLimitations) {
    if (typeof entry !== "string" || entry.trim().length === 0 || entry.length > MAX_REVIEW_LIMITATION_LENGTH) {
      throw new ReviewInputError(`each limitation must be a non-empty string of at most ${MAX_REVIEW_LIMITATION_LENGTH} characters.`);
    }
    limitations.push(entry.trim());
  }
  return { decision, reviewer: reviewer.trim(), summary: summary.trim(), limitations };
}

/**
 * Resolves the effective review of a manifest against the recorded operator decisions.
 * Pure: the caller supplies the canonical hash of the manifest and the latest decision
 * recorded for the identity.
 */
export function resolveEffectiveReview(
  manifest: ExtensionManifest,
  manifestHash: string,
  latestDecision: ExtensionReviewRecord | null,
): EffectiveReview {
  const forThisManifest = latestDecision !== null && latestDecision.manifestHash === manifestHash ? latestDecision : null;
  const staleDecision = latestDecision !== null && forThisManifest === null ? latestDecision : null;

  if (manifest.review.status === "excluded") {
    return {
      status: "excluded",
      origin: "manifest-declared",
      decision: null,
      invalidatedByManifestChange: false,
      note: "The manifest declares the content excluded; an operator decision does not override a refusal that ships with the content.",
    };
  }
  if (forThisManifest !== null) {
    return forThisManifest.decision === "approved"
      ? {
          status: "approved",
          origin: "operator-decision",
          decision: forThisManifest,
          invalidatedByManifestChange: false,
          note: `Approved by ${forThisManifest.reviewer} for manifest ${shortHash(manifestHash)}; the approval applies to this exact content only.`,
        }
      : {
          status: "rejected",
          origin: "operator-decision",
          decision: forThisManifest,
          invalidatedByManifestChange: false,
          note: `Rejected by ${forThisManifest.reviewer}: ${forThisManifest.summary}`,
        };
  }
  if (manifest.source.kind === "operator") {
    return {
      status: "pending",
      origin: "operator-declared-pending",
      decision: null,
      invalidatedByManifestChange: staleDecision !== null,
      note:
        staleDecision !== null
          ? `Operator-supplied content. An earlier decision by ${staleDecision.reviewer} (${staleDecision.decision}) applied to manifest ${shortHash(staleDecision.manifestHash)} and does not carry over to the current manifest ${shortHash(manifestHash)}; the content is pending review again.`
          : "Operator-supplied content is pending until an attributable operator review approves it; its own manifest cannot approve it.",
    };
  }
  return {
    status: manifest.review.status,
    origin: "manifest-declared",
    decision: null,
    invalidatedByManifestChange: false,
    note:
      manifest.review.status === "approved"
        ? `Approved in the shipped manifest by ${manifest.review.reviewer} on ${manifest.review.reviewedAt}.`
        : "The shipped manifest declares pending review.",
  };
}

/**
 * Lifecycle state as the catalogue reports it; the separate facts stay inspectable.
 * Review comes before compatibility because an unreviewed entry is also reported
 * incompatible by the compatibility evaluation (it cannot be activated), and
 * "pending" is the more specific, actionable fact.
 */
export function lifecycleState(input: {
  readonly installed: boolean;
  readonly activation: ExtensionLockEntry["activation"] | null;
  readonly compatibility: ExtensionLockEntry["compatibility"]["status"] | null;
  readonly review: EffectiveReviewStatus;
  readonly integrityFailed: boolean;
}): ExtensionLifecycleState {
  if (!input.installed) return "pending";
  if (input.integrityFailed) return "integrity-failed";
  if (input.review === "rejected" || input.review === "excluded") return "rejected";
  if (input.review === "pending") return "pending";
  if (input.compatibility === "incompatible") return "incompatible";
  if (input.activation === "enabled") return "enabled";
  return input.activation === "disabled" ? "disabled" : "installed";
}

function shortHash(hash: string): string {
  return hash.replace(/^sha256:/, "").slice(0, 12);
}
