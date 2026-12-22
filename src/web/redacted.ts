import type { buildWorkstation } from "./workstation.ts";

// Closed allowlist. No report text, user-supplied strings, hashes or identifiers are interpolated.
export function redactedSummary(w: NonNullable<ReturnType<typeof buildWorkstation>>) {
  const count = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? String(n) : "unknown";
  const contexts = w.runs.flatMap(r => r.contexts);
  const fields = (pairs: [string, unknown][]) => pairs.map(([label, value]) => "- " + label + " " + count(value));
  return [
    "# Mission review", "", "Redacted aggregate report. Free text and identifiers excluded.", "",
    "## Recorded work",
    ...fields([["Runs", w.runs.length],["Incomplete runs",w.runs.filter(r=>r.partialReport).length],
      ["Incomplete conversation attempts",w.incompleteTurns.length], ["Synthetic answers", w.runs.filter(r => r.answer?.synthetic).length],
      ["Visible accepted answers", w.runs.filter(r => r.answer).length], ["Withheld answers", w.runs.filter(r => r.withheld).length],
      ["Evidence acquisitions", w.evidence.length], ["Hypotheses", w.assessments.length],
      ["Independent reviews completed", w.runs.filter(r => r.review?.status === "reviewed").length],
      ["Post-draft reviews completed", w.runs.filter(r => r.postReview?.status === "reviewed").length]]),
    "", "## Review and provenance",
    ...fields([["Unresolved evidence checks",w.investigation.pending],["Case records", w.caseSummary.total], ["Closed handoffs", w.caseSummary.closed],
      ["Reopened cases", w.caseSummary.reopened], ["Operator decisions", w.decisions.length], ["Recorded corrections", w.corrections.length],
      ["Evidence omissions across contexts", contexts.reduce((n,c) => n + c.omissions.length, 0)],
      ["Other selection exclusions", contexts.reduce((n,c) => n + c.exclusions.length, 0)],
      ["Excluded historical outcomes", contexts.reduce((n,c) => n + c.excludedOutcomes, 0)],
      ["Active packages", w.packages.filter(p => p.active).length], ["Revoked packages", w.packages.filter(p => p.revoked).length],
      ["Packages with mapping losses", w.packages.filter(p => p.losses.length).length]]),
    "", "## Provider accounting",
    ...fields([["Provider requests", w.resources.requests], ["Input tokens", w.resources.input], ["Output tokens", w.resources.output],
      ["Reasoning tokens", w.resources.reasoning], ["Mock operations", w.resources.mockCount]]),
    "", "Incomplete totals and prices are unknown. Token categories may overlap.",
    "Aggregate counts may still identify small cohorts. Review before sharing.", "",
  ].join("\n");
}

export { summaryPdf } from "../views/summary-pdf.ts";
