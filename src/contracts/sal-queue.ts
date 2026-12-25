/**
 * Asynchronous SAL Verification Queue contracts.
 *
 * Allows Odyssey's deterministic Tier-1 Finding Triage Gate to enqueue
 * unverified findings, borderline Medium+ claims, and unconfirmed hypotheses
 * into MONOLITH so SAL can independently review them in the background
 * (parallel on a separate SAL model, or idle-window when shared with HAL)
 * without slowing HAL down.
 *
 * Security invariant: SAL never gains execution, scope, or policy authority;
 * it reads only committed MONOLITH evidence and records advisory verdicts.
 */

import type { IsoTimestamp, MissionId } from "./types.ts";

export type SalQueueItemKind = "finding" | "hypothesis" | "business-context";
export type SalQueueStatus = "queued" | "running" | "completed" | "failed" | "cancelled";
export type SalQueueVerdict =
  | "corroborated"
  | "false-positive"
  | "downgraded"
  | "needs-specific-check";

export interface SalQueueItemInput {
  readonly itemKey: string;
  readonly kind: SalQueueItemKind;
  readonly title: string;
  readonly claimedSeverity: string | null;
  readonly evidenceSummary: string;
  readonly evidenceIds: readonly string[];
  readonly triageReason: string;
  readonly triagePosterior: number | null;
  readonly cvssVector: string | null;
  readonly cvssScore: number | null;
}

export interface SalQueueItemRecord {
  readonly queueId: string;
  readonly missionId: MissionId;
  readonly itemKey: string;
  readonly kind: SalQueueItemKind;
  readonly title: string;
  readonly claimedSeverity: string | null;
  readonly evidenceSummary: string;
  readonly evidenceIds: readonly string[];
  readonly triageReason: string;
  readonly triagePosterior: number | null;
  readonly cvssVector: string | null;
  readonly cvssScore: number | null;
  readonly status: SalQueueStatus;
  readonly verdict: SalQueueVerdict | null;
  readonly recommendedSeverity: string | null;
  readonly salCvssVector: string | null;
  readonly salCvssScore: number | null;
  readonly salRationale: string | null;
  readonly suggestedCheck: string | null;
  readonly createdAt: IsoTimestamp;
  readonly updatedAt: IsoTimestamp;
  readonly completedAt: IsoTimestamp | null;
}

export interface SalQueueCompletionInput {
  readonly verdict: SalQueueVerdict;
  readonly recommendedSeverity: string | null;
  readonly salCvssVector: string | null;
  readonly salCvssScore: number | null;
  readonly salRationale: string;
  readonly suggestedCheck: string | null;
}

export interface SalQueueSummary {
  readonly missionId: string;
  readonly pending: number;
  readonly running: number;
  readonly completed: number;
  readonly failed: number;
  readonly recentCompleted: readonly {
    readonly queueId: string;
    readonly title: string;
    readonly kind: SalQueueItemKind;
    readonly verdict: SalQueueVerdict | null;
    readonly recommendedSeverity: string | null;
    readonly salCvssScore: number | null;
    readonly suggestedCheck: string | null;
    readonly salRationale: string | null;
  }[];
  readonly promptSummary: string;
}

export const SAL_QUEUE_MAX_PENDING_PER_MISSION = 12;

export function summarizeSalQueueItems(
  missionId: string,
  items: readonly SalQueueItemRecord[],
): SalQueueSummary {
  let pending = 0;
  let running = 0;
  let completed = 0;
  let failed = 0;
  const done: SalQueueItemRecord[] = [];
  for (const item of items) {
    if (item.status === "queued") pending++;
    else if (item.status === "running") running++;
    else if (item.status === "completed") {
      completed++;
      done.push(item);
    } else if (item.status === "failed") failed++;
  }
  const recentCompleted = done
    .slice(-5)
    .reverse()
    .map((item) => ({
      queueId: item.queueId,
      title: item.title,
      kind: item.kind,
      verdict: item.verdict,
      recommendedSeverity: item.recommendedSeverity,
      salCvssScore: item.salCvssScore,
      suggestedCheck: item.suggestedCheck,
      salRationale: item.salRationale,
    }));

  const verdictLine =
    recentCompleted.length > 0
      ? " Recent SAL verdicts: " +
        recentCompleted
          .slice(0, 4)
          .map((item) => {
            const sev = item.recommendedSeverity ? ` (${item.recommendedSeverity}${item.salCvssScore !== null ? ` · CVSS ${item.salCvssScore.toFixed(1)}` : ""})` : "";
            const check = item.suggestedCheck ? ` -> next check: ${item.suggestedCheck.slice(0, 90)}` : "";
            return `[${item.title.slice(0, 48)}: ${item.verdict ?? "reviewed"}${sev}${check}]`;
          })
          .join("; ") +
        "."
      : "";

  const promptSummary =
    `SAL async queue: ${pending} queued, ${running} running, ${completed} reviewed.` + verdictLine;

  return {
    missionId,
    pending,
    running,
    completed,
    failed,
    recentCompleted,
    promptSummary,
  };
}
