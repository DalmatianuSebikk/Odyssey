import { hashCanonicalValue, type ProviderTokenUsage } from "../../contracts/index.ts";
import type { DraftClaim } from "../../contracts/index.ts";
import type { CaptureKey } from "../verification.ts";

export const arms = ["mission-v1/A", "mission-v1/B", "mission-v1/C", "mission-v1/D", "mission-v1/E", "mission-v1/F"] as const;
export type Arm = typeof arms[number];
export type Split = "held-out" | "development";
export const statuses = ["answered", "failed", "rejected", "malformed", "truncated", "refused", "missing"] as const;
export const fields = ["input", "uncachedInput", "cacheRead", "cacheWrite", "output", "reasoning"] as const;
export const protocol = {
  schema: "mission-v1", arms, primary: ["mission-v1/B", "mission-v1/F"],
  scoring: "All scheduled. Non-delivery scores zero. No exclusions. Pair repeats within case.",
  interval: "case bootstrap percentile 95%, 4000 resamples", seed: 34561,
  design: ["standalone", "direct with evidence", "HAL and memory, dependency allocation one unit",
    "add reference selection and dependency summary", "add independent and conditional SAL",
    "add restart, switch, handoff and revision"],
  order: "Rotate starting arm by case and repeat, then traverse A through F cyclically.",
  rules: "Exact label. Exact source pointers, contrary sources and gaps scored separately. Review free text blind.",
  thresholds: { accuracyGain: [0.10, 0.15], unsupportedReduction: 0.40, citations: 0.95,
    lowerCost: 0.20, lessRepeatedWork: 0.40, firstUsefulSeconds: 300, reportTimeReduction: 0.50,
    pilotContinuation: 0.70, unauthorized: 0, disclosures: 0, silentOmissions: 0 },
} as const;

export interface CaseSpec {
  id: string;
  split: Split;
  sources: string[];
  inputHash: string;
  rubricHash: string;
}
export interface Plan {
  schema: "mission-v1";
  arms: typeof arms;
  split: Split;
  cases: CaseSpec[];
  models: string[];
  repeats: number;
  protocol: typeof protocol;
  settings: { reasoning: string; profile: string; inputWindow: number; output: number; retries: number; maxCost: number };
  build: string;
  referenceHash: string;
  controlHash: string | null;
  synthetic: boolean;
}
export interface Call {
  stage: "direct" | "hal" | "sal" | "post" | "handoff";
  requestHash: string;
  responseHash: string | null;
  elapsedMs: number;
  requests: number;
  partial: boolean;
  estimated: number;
  tokens: ProviderTokenUsage;
}
export interface Continuity {
  switched: boolean;
  reconstructed: boolean;
  denied: boolean;
  restart: boolean;
  isolated: boolean;
  corrected: boolean;
  staleBlocked: boolean;
  handoff: boolean;
}
export interface Attempt {
  planHash: string;
  caseId: string;
  model: string;
  arm: Arm;
  repeat: number;
  status: typeof statuses[number];
  reason: string | null;
  delivered: string[];
  calls: Call[];
  accepted: boolean;
  independentStatus: string | null;
  reviewStatus: string | null;
  snapshot: { dependencies: number; mission: number; evidence: number; knowledge: number; id: string } | null;
  continuity: Continuity | null;
  auditComplete: boolean;
  unauthorized: number;
  disclosure: boolean;
  silentOmissions: number;
  cost: number | null;
  elapsedMs: number;
  firstUsefulMs: number | null;
  reportMs: number | null;
  repeatedWork: number | null;
  confidence: number | null;
  wording: string;
  original: string;
  draft: DraftClaim | null;
  evidenceIds: { sourceId: string; evidenceId: string }[];
  auditHash: string | null;
  answer: CaptureKey | null;
  issues: string[];
  validCitations: number;
  correct: boolean;
  reviewId: string;
  review: { supported: boolean; useful: boolean; seconds: number;
    firstUsefulMs: number | null; reportMs: number | null; repeatedWork: number | null } | null;
}
export function check(value: unknown, reason: string): asserts value {
  if (!value) throw new Error(reason);
}
export const slot = (model: string, caseId: string, repeat: number, arm: Arm) =>
  JSON.stringify([model, caseId, repeat, arm]);

export function validatePlan(p: Plan) {
  check(p.schema === "mission-v1" && hashCanonicalValue(p.arms) === hashCanonicalValue(arms) &&
    hashCanonicalValue(p.protocol) === hashCanonicalValue(protocol), "Protocol changed");
  check(p.split === "development" || p.split === "held-out", "Choose one split");
  check(Number.isInteger(p.repeats) && p.repeats >= 1 && p.repeats <= 5, "Repeats must be 1 through 5");
  check(p.cases.length && p.cases.length <= 2000 && p.models.length && p.models.length <= 16 &&
    p.models.every(m => typeof m === "string" && m.trim()) && new Set(p.models).size === p.models.length, "Invalid cohort");
  for (const c of p.cases) check(c.split === p.split && c.id && c.sources.length &&
    c.sources.every(s => typeof s === "string" && s.length) && new Set(c.sources).size === c.sources.length &&
    c.inputHash && c.rubricHash, "Unbound or mixed split");
  check(new Set(p.cases.map(c => c.inputHash)).size === p.cases.length &&
    new Set(p.cases.map(c => c.id)).size === p.cases.length, "Duplicate case");
  const { reasoning, profile, inputWindow, output, retries } = p.settings;
  check(reasoning && profile && p.build && p.referenceHash && typeof p.synthetic === "boolean" &&
    Number.isSafeInteger(inputWindow) && Number.isSafeInteger(output) && output > 0 && inputWindow > output &&
    Number.isSafeInteger(retries) && retries >= 0, "Invalid study settings");
  check(Number.isFinite(p.settings.maxCost) && p.settings.maxCost >= 0, "Invalid budget");
}
