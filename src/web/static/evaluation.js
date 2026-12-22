// Evaluation workspace (M3.2B-3): read-only summaries of offline evaluation reports.
//
// The tab renders only report summaries that `odyssey evaluate run` wrote beside the mission database. It
// computes nothing, starts no model call and invents no number: a ratio that is not defined (no positive decision,
// no cited evidence, a single repeat) renders as undefined with its reason, never as zero or 100 %. With no
// report on disk the view says so. A synthetic mock run is labelled as a mechanics check, and every comparison
// is presented as an experimental condition, not a ranking.

import { fmtNum, makePill, makeRow } from "/inspector.js";

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function panel(title, text) {
  const box = el("section", "panel-box");
  if (title) box.appendChild(el("h3", null, title));
  if (text) box.appendChild(el("p", "muted-note", text));
  return box;
}

function emptyBox(title, text) {
  const box = el("div", "panel-box empty-box");
  box.append(el("h3", null, title), el("p", "muted-note", text));
  return box;
}

// Rates are fractions in the report; null means the metric's denominator was zero.
function rate(value, undefinedReason) {
  return value === null ? `not defined (${undefinedReason})` : `${(value * 100).toFixed(1)}%`;
}

function ratio(value, undefinedReason) {
  return value === null ? `not defined (${undefinedReason})` : fmtNum(value);
}

function tokenCount(value) {
  return typeof value === "number" ? fmtNum(value) : "not reported";
}

function tokensText(tokens) {
  if (tokens.source === "provider-reported") {
    return `provider-reported — input ${tokenCount(tokens.input)}, output ${tokenCount(tokens.output)}, reasoning ${tokenCount(tokens.reasoning)}`;
  }
  if (tokens.source === "partially-reported") {
    return `partially reported — input ${tokenCount(tokens.input)}, output ${tokenCount(tokens.output)}, reasoning ${tokenCount(tokens.reasoning)} (reported cases only)`;
  }
  if (tokens.source === "synthetic-mock") return "synthetic mock — no provider tokens were consumed or reported";
  return "not reported by the provider";
}

const TOKEN_TONES = { "provider-reported": "healthy", "partially-reported": "warning", "synthetic-mock": "muted", "not-reported": "warning" };

function salText(reviews) {
  if (reviews === null) return "not run";
  return Object.entries(reviews)
    .map(([status, count]) => `${status} ${count}`)
    .join(", ");
}

function durationText(mean, total) {
  return `mean ${mean === null ? "not defined (no case completed)" : `${fmtNum(mean)} ms`} · total ${fmtNum(total)} ms`;
}

// A key/value row whose value holds pills instead of text.
function pillRow(label, pills) {
  const row = makeRow(label, " ");
  const value = row.lastElementChild;
  value.textContent = "";
  for (const pill of pills) {
    if (value.childElementCount > 0) value.appendChild(document.createTextNode(" "));
    value.appendChild(pill);
  }
  return row;
}

function conditionBlock(condition) {
  const box = el("div", "compact-event eval-condition");
  const head = el("div", "compact-event-head");
  head.appendChild(el("span", null, condition.label));
  head.appendChild(makePill(`answered ${condition.answered}/${condition.cases}`, condition.answered === condition.cases ? "healthy" : "warning"));
  box.appendChild(head);

  const metrics = el("div", "kv-grid");
  metrics.appendChild(makeRow("Completion", rate(condition.completionRate, "no cases"), false));
  metrics.appendChild(
    makeRow(
      "Outcomes",
      `TP ${condition.confusion.truePositive} · FP ${condition.confusion.falsePositive} · TN ${condition.confusion.trueNegative} · FN ${condition.confusion.falseNegative}` +
        ` · undetermined ${condition.confusion.undeterminedAnswers} · not applicable ${Math.max(0, condition.cases - condition.confusion.applicablePositives - condition.confusion.applicableNegatives)}`,
    ),
  );
  metrics.appendChild(makeRow("Rejected / failed / unparseable", `${condition.rejected} / ${condition.failed} / ${condition.unparseable}`));
  metrics.appendChild(makeRow("Precision", rate(condition.precision, "no positive decision")));
  metrics.appendChild(makeRow("Recall", rate(condition.recall, "no applicable positive case")));
  metrics.appendChild(makeRow("F1", rate(condition.f1, "precision or recall is not defined")));
  metrics.appendChild(makeRow("Specificity", rate(condition.specificity, "no applicable negative case")));
  metrics.appendChild(makeRow("Label accuracy", rate(condition.labelAccuracy, "nothing answered")));
  metrics.appendChild(
    makeRow("Evidence attribution", `${condition.validEvidence} valid of ${condition.citedEvidence} cited · ${rate(condition.evidenceAttributionRate, "no evidence cited")}`),
  );
  metrics.appendChild(
    makeRow(
      "Unsupported conclusions",
      `${condition.unsupportedConclusions} of ${condition.determinateDecisions} determinate decision(s) · ${rate(condition.unsupportedConclusionRate, "no determinate decision")}`,
    ),
  );
  metrics.appendChild(makeRow("SAL review", salText(condition.salReviews)));
  metrics.appendChild(pillRow("Tokens", [el("span", null, tokensText(condition.tokens)), makePill(condition.tokens.source, TOKEN_TONES[condition.tokens.source] ?? "neutral")]));
  metrics.appendChild(makeRow("Execution time", durationText(condition.durationMsMean, condition.durationMsTotal)));
  box.appendChild(metrics);
  return box;
}

function reportPanel(report) {
  const box = panel(`Evaluation ${report.evaluationId}`);
  const head = el("div", "compact-event-head");
  head.appendChild(el("span", null, report.createdAt));
  head.appendChild(makePill(report.synthetic ? "synthetic mock run" : "provider-reported run", report.synthetic ? "warning" : "healthy"));
  box.appendChild(head);
  if (report.synthetic) {
    box.appendChild(
      el(
        "p",
        "form-note",
        "Every answer in this run came from the deterministic mock adapter. Its results show that the evaluation pipeline works; they are not a measurement of any model.",
      ),
    );
  }
  const facts = el("div", "kv-grid");
  const datasetName = !report.datasetTitle || report.datasetTitle === report.datasetId ? "" : `${report.datasetTitle} — `;
  facts.appendChild(makeRow("Dataset", `${datasetName}${report.datasetId} ${report.datasetVersion} · ${report.datasetCaseCount} case(s)`));
  facts.appendChild(makeRow("Model", report.modelIdentity === null ? "not recorded" : report.modelIdentity));
  facts.appendChild(makeRow("Split / repeats", `${report.split} · ${report.repeats} repeat(s)`));
  facts.appendChild(makeRow("Context profiles", `HAL ${report.contextProfiles.hal} · SAL ${report.contextProfiles.sal}`));
  facts.appendChild(makeRow("Knowledge packs", report.knowledge.length === 0 ? "none enabled" : report.knowledge.map((entry) => `${entry.extensionId}@${entry.version}`).join(", ")));
  facts.appendChild(
    pillRow(report.participation ? "Captured requests" : "Configured components (legacy report)", [
      ...(report.participation ? [makePill(`MCP: ${report.participation.informational}`, report.participation.informational ? "healthy" : "muted")] : []),
      makePill(`reviewed knowledge: ${report.components.reviewedKnowledge ? "yes" : "no"}`, report.components.reviewedKnowledge ? "healthy" : "muted"),
      makePill(`deterministic calculations: ${report.components.deterministicCalculations ? "yes" : "no"}`, report.components.deterministicCalculations ? "healthy" : "muted"),
      makePill(`SAL review: ${report.components.salReview ? "yes" : "no"}`, report.components.salReview ? "healthy" : "muted"),
    ]),
  );
  facts.appendChild(makeRow("Odyssey version", `${report.odysseyVersion} · report file ${report.file}`));
  box.appendChild(facts);
  box.appendChild(el("h4", null, "Conditions (experimental comparisons, not rankings)"));
  for (const condition of report.conditions) box.appendChild(conditionBlock(condition));
  box.appendChild(el("h4", null, "Notes recorded by the run"));
  for (const note of report.notes) box.appendChild(el("p", "muted-note", note));
  return box;
}

/**
 * ctx: { data, error } — `data` is the `evaluation` payload of /api/evaluation
 * (`{ present, reports, errors, limitations, note }`), null until loaded; `error` is a message when loading failed.
 */
export function renderEvaluation(container, ctx) {
  if (ctx.error) {
    container.appendChild(emptyBox("Evaluation reports unavailable", ctx.error));
    return;
  }
  const data = ctx.data;
  if (!data) {
    container.appendChild(emptyBox("Loading evaluation reports", "The evaluation report summaries have not been loaded yet."));
    return;
  }
  const listing = data;
  const head = panel("Evaluation reports (offline, file-based)", listing.note);
  if (!listing.present || listing.reports.length === 0) {
    head.appendChild(
      el(
        "p",
        "muted-note",
        "No evaluation has been completed. Metrics appear here only after `odyssey evaluate run` writes a report beside this database; this view never shows example performance as live data.",
      ),
    );
  }
  container.appendChild(head);
  for (const message of listing.errors) container.appendChild(el("p", "form-note", `Unreadable report file: ${message}`));
  for (const report of listing.reports) container.appendChild(reportPanel(report));
  const limits = panel("Limitations of every evaluation report");
  for (const limitation of listing.limitations) limits.appendChild(el("p", "muted-note", limitation));
  container.appendChild(limits);
}
