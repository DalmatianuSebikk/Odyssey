import { hashCanonicalValue } from "../../contracts/index.ts";
import { check, type Attempt } from "./design.ts";
import type { ScienceRun } from "./experiment.ts";
import { objective } from "./fixtures.ts";

export function blindItem(run: ScienceRun, r: Attempt) {
  const item = { objective, sources: run.sources[r.caseId]!.map(f => ({ source: f.sourceId, content: f.rawContent })),
    wording: r.wording, answer: r.answer };
  return { id: hashCanonicalValue([r.reviewId, item]), ...item };
}

export function blindQueue(run: ScienceRun) {
  return run.attempts.filter(r => r.status === "answered" && r.answer).map(r => blindItem(run, r))
    .sort((a,b) => a.id.localeCompare(b.id));
}

interface Vote {
  id: string;
  reviewerId: string;
  supported: boolean;
  useful: boolean;
  seconds: number;
  reason: string;
  resolution?: boolean;
  setupMs?: number;
  firstUsefulMs?: number;
  reportMs?: number;
  repeatedWork?: number;
}
type Queue = ReturnType<typeof blindQueue>;
export function adjudicate(queue: Queue, votes: Vote[]) {
  const groups = new Map<string, Vote[]>(queue.map(item => [item.id, [] as Vote[]]));
  check(groups.size === queue.length && Array.isArray(votes), "Duplicate blinded item or invalid vote file");
  for (const v of votes) {
    const group = groups.get(v.id);
    check(group && typeof v.reviewerId === "string" && /^[a-z0-9][a-z0-9._-]{0,63}$/.test(v.reviewerId) &&
      typeof v.supported === "boolean" && typeof v.useful === "boolean" && typeof v.reason === "string" && v.reason.trim() &&
      Number.isFinite(v.seconds) && v.seconds > 0 && (v.resolution === undefined || typeof v.resolution === "boolean") &&
      !group.some(prev => prev.reviewerId === v.reviewerId), "Unknown item, duplicate reviewer or invalid vote");
    for (const n of [v.setupMs, v.firstUsefulMs, v.reportMs, v.repeatedWork])
      check(n === undefined || (Number.isSafeInteger(n) && n >= 0), "Invalid productivity measurement");
    check(v.firstUsefulMs === undefined || (v.setupMs !== undefined && v.useful), "Time to useful output requires setup and utility");
    group.push(v);
  }
  const resolved: Record<string, NonNullable<Attempt["review"]>> = {};
  const pending: string[] = [], disputes: string[] = [];
  for (const [id, group] of groups) {
    const independent = group.filter(v => !v.resolution);
    const final = group.filter(v => v.resolution);
    check(independent.length <= 2 && final.length <= 1, "Unexpected extra vote");
    const [a,b] = independent;
    const disputed = a && b && (a.supported !== b.supported || a.useful !== b.useful);
    check(!final.length || disputed, "Resolution requires two conflicting reviews");
    if (!a || !b) { pending.push(id); continue; }
    const result = disputed ? final[0] : a;
    if (!result) { disputes.push(id); continue; }
    const mean = (x?: number, y?: number) => x === undefined || y === undefined ? null : (x + y) / 2;
    const first = (v: Vote) => v.firstUsefulMs === undefined ? undefined : v.setupMs! + v.firstUsefulMs;
    resolved[id] = { supported: result.supported, useful: result.useful, seconds: group.reduce((t,v) => t + v.seconds, 0),
      firstUsefulMs: mean(first(a), first(b)), reportMs: mean(a.reportMs, b.reportMs),
      repeatedWork: mean(a.repeatedWork, b.repeatedWork) };
  }
  return { resolved, pending, disputes };
}
