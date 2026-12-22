import type { MonolithStore } from "../monolith/index.ts";
import { projectMission } from "../knowledge/mission-state.ts";
import { previewMission } from "../ae35/mission.ts";

/** Page each collection independently using a shared, snapshot-bound offset. */
export function buildMissionBrief(store: MonolithStore, missionId: string, offset = 0, limit = 25) {
  const snapshot = store.getMissionBriefSource(missionId);
  if (!snapshot) return null;
  const state = projectMission(snapshot, Date.now());
  const preview = previewMission(state);
  const page = <T>(items: readonly T[]) => items.slice(offset, offset + limit);
  const revisions = state.assessments.flatMap(a => a.history.map(h => ({ ...h, hypothesisId: a.hypothesisId })));
  const totals = {
    assessments: state.assessments.length, observations: state.observations.length, results: state.results.length,
    checkpoints: state.checkpoints.length, decisions: state.decisions.length, targets: state.targets.length,
    revisions: revisions.length, omitted: preview.omitted.length, attribution: state.metrics.attribution.length,
  };
  return {
    ...state,
    observations: page(state.observations), targets: page(state.targets), results: page(state.results),
    decisions: page(state.decisions), checkpoints: page(state.checkpoints), revisions: page(revisions),
    assessments: page(state.assessments).map(a => ({ ...a, history: a.history.slice(-limit), historyCount: a.history.length })),
    preview: { ...preview, omitted: page(preview.omitted), omittedCount: totals.omitted },
    metrics: { ...state.metrics, attribution: page(state.metrics.attribution) },
    page: { offset, limit, totals, next: Math.max(...Object.values(totals)) > offset + limit ? offset + limit : null },
  };
}

export type MissionBrief = NonNullable<ReturnType<typeof buildMissionBrief>>;
