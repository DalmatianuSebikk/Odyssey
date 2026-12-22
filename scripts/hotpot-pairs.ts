/** Reuse the pinned external scorer on individual rows. Never infer a score from acceptance. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensure, officialScores, type Gold, type Scores, type Submission } from "./hotpot-common.ts";

type Item = { id: string; scores: Record<string, Scores> };

export function scoreItems(gold: Gold[], submissions: Record<string, Submission>): Item[] {
  return gold.map(row => {
    const dir = mkdtempSync(join(tmpdir(), "hotpot-item-"));
    try {
      // The reference evaluator iterates over gold IDs. Other predictions do not enter this row's score.
      const { results } = officialScores(dir, [row], submissions);
      return { id: row._id, scores: Object.fromEntries(
        Object.entries(results).map(([name, result]) => [name, result.metrics])) };
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
}

export function verifyMeans(items: Item[], aggregates: Record<string, Scores>) {
  ensure(items.length && Object.keys(aggregates).length, "No paired measurements");
  for (const [arm, metrics] of Object.entries(aggregates)) {
    const keys = Object.keys(items[0]!.scores[arm] ?? {});
    ensure(keys.length === 12 && Object.keys(metrics).length === keys.length, "Incomplete metrics");
    for (const key of keys) {
      const mean = items.reduce((sum, item) => sum + (item.scores[arm]?.[key] ?? NaN), 0) / items.length;
      ensure(Math.abs(mean - metrics[key]!) < 1e-12, "Unreproducible " + arm + " " + key);
    }
  }
}

export function pairChanges(items: Item[], model: "q7" | "q27", metric: "em" | "sp_em" | "joint_em") {
  ensure(new Set(items.map(item => item.id)).size === items.length, "Duplicate IDs");
  const groups = { gained: [] as string[], lost: [] as string[], both: [] as string[], neither: [] as string[] };
  for (const { id, scores } of items) {
    const direct = scores[model + "_direct"]?.[metric];
    const hal = scores[model + "_hal"]?.[metric];
    ensure((direct === 1 || direct === 0) && (hal === 1 || hal === 0), "Incomplete pair");
    groups[direct ? (hal ? "both" : "lost") : (hal ? "gained" : "neither")].push(id);
  }
  return groups;
}
