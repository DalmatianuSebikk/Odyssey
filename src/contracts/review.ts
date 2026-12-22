import type { DraftClaim, EvidenceCitation } from "./types.ts";

export interface MissionLinks {
  readonly selected: readonly { readonly slot: number; readonly hypothesisId?: string; readonly resultId?: string }[];
  readonly omitted: readonly { readonly hypothesisId?: string; readonly resultId?: string; readonly reason: string }[];
}

export type Priority = "modifier" | "required" | "contrary" | "requested" | "relevant" | "background";
export interface ContextUtility {
  readonly method: "ae35-utility-v1";
  readonly layers: Readonly<Record<"working" | "mission" | "evidence" | "knowledge" | "measurements" | "dependencies", number>>;
  readonly evidence: readonly {
    readonly id: string;
    readonly priority: Priority;
    readonly sameContent: readonly string[];
    readonly included: boolean;
    readonly exclusion: string | null;
  }[];
}

export type ReviewDraft = Pick<DraftClaim, "statement" | "domainLabel" | "certainty" | "missingPrerequisites"
  | "supportingCitations" | "contradictoryCitations" | "limitations"> & { readonly triggers: readonly string[] };

export interface PostReview {
  readonly status: "skipped" | "blocked" | "denied" | "failed" | "invalid" | "reviewed" | "unavailable";
  readonly triggers: readonly string[];
  readonly original: string;
  readonly finalWording: string;
  readonly disposition: "retain" | "retain-with-review" | "rejected";
  readonly objections: readonly string[];
  readonly citations: readonly EvidenceCitation[];
  readonly contrary: readonly EvidenceCitation[];
  readonly proposal: { readonly statement: string; readonly label: string; readonly supported: boolean } | null;
  readonly reason: string | null;
  readonly requestHash: string | null;
  readonly independentReviewId: string | null;
  readonly snapshotId: string | null;
  readonly usageId: string | null;
  readonly estimatedInputUnits: number | null;
}
