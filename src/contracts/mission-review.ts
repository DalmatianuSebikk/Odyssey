import type { EvidenceStateLabel, ObservationAttribution } from "./reasoning.ts";
import type { Sha256Digest, ClaimAttribution } from "./types.ts";

export interface MissionDecision {
  readonly decisionId: string;
  readonly missionId: string;
  readonly snapshotId: Sha256Digest;
  readonly previousDecisionId: string | null;
  readonly resultId: string | null;
  readonly hypothesisId: string | null;
  readonly revisionId: string | null;
  readonly previousRevisionId: string | null;
  readonly original: EvidenceStateLabel;
  readonly proposed: EvidenceStateLabel;
  readonly proposedBy: ObservationAttribution | ClaimAttribution;
  readonly disposition: "approve" | "reject" | "reopen";
  readonly reason: string;
  readonly operatorId: string;
  readonly recordedAt: string;
  /** A target explicitly declared to resolve this proposition, positive means supported. */
  readonly targetId: string | null;
  readonly maxAgeDays: number | null;
}

export interface MissionHandoff {
  readonly digest: string;
  readonly approved: true;
}

export function validHandoff(value: unknown): value is MissionHandoff {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return item.approved === true && typeof item.digest === "string" && /^sha256:[0-9a-f]{64}$/.test(item.digest)
    && Object.keys(item).length === 2;
}
