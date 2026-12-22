import { renderSalReviews } from "/workstation.js";
// Cognition workspace: inspection of reasoning mathematics, heuristics and records, an experimental laboratory and
// the persistent knowledge ledger.
//
// Laboratory calculations are ephemeral. Learning recomputes mission statistics on read.
// Recording knowledge, reviewing a comparison and sending a worksheet are separate explicit actions.

import { fmtNum, makePill, makeRow } from "/inspector.js";
import { makeBtn, makeViewHeader } from "/views.js";
import { renderLaboratory } from "/laboratory.js";
import { renderHypotheses, renderLearning } from "/hypotheses.js";
import { renderConnectivity } from "/connectivity.js";
import { renderExtensions } from "/extensions.js";
import { renderEvaluation } from "/evaluation.js";

export const COGNITION_VIEWS = [
  { id: "overview", label: "Overview" },
  { id: "mathematics", label: "Mathematics" },
  { id: "laboratory", label: "Laboratory" },
  { id: "heuristics", label: "Heuristics" },
  { id: "evidence", label: "Evidence" },
  { id: "hypotheses", label: "Hypotheses" },
  { id: "sal", label: "SAL Review" },
  { id: "learning", label: "Learning" },
  { id: "evaluation", label: "Evaluation" },
  { id: "connectivity", label: "Connectivity" },
  { id: "extensions", label: "Extensions" },
];

const STATE_LABELS = {
  implemented: "Implemented",
  available: "Available",
  unavailable: "Unavailable",
  planned: "Planned — not implemented",
};

const STATE_TONES = {
  implemented: "healthy",
  available: "neutral",
  unavailable: "warning",
  planned: "muted",
};

const EVIDENCE_STATE_TEXT = {
  unknown: "Neither supporting nor contradicting observations were recorded for the proposition.",
  supported: "Supporting observations and no contradicting ones were recorded.",
  contradicted: "Contradicting observations and no supporting ones were recorded.",
  conflict: "Both supporting and contradicting observations were recorded.",
};

const SEMANTICS_TEXT = {
  "observation-aggregation":
    "The evidence state aggregates the supporting and contradicting observations about the proposition. It is a four-valued state, not a probability.",
  "four-valued-logical-composition":
    "The evidence state is a four-valued logical composition of the component evidence states. It is not a probability and not a tally of observations.",
  unknown: "The heuristic that produced this record is not registered, so its evidence semantics cannot be stated.",
};

const NODE_KINDS = [
  "evidence",
  "observation",
  "feature",
  "heuristic-evaluation",
  "reasoning-result",
  "hypothesis",
  "assessment-revision",
];

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function countText(count) {
  return fmtNum(count);
}

function measurementText(measurement) {
  if (!measurement || typeof measurement.value !== "number") return "N/A";
  return `${measurement.value} ${measurement.unit}`;
}

function panel(title) {
  const box = el("section", "panel-box");
  if (title) box.appendChild(el("h3", null, title));
  return box;
}

function emptyBox(title, text) {
  const box = el("div", "panel-box empty-box");
  box.append(el("h3", null, title), el("p", "muted-note", text));
  return box;
}

function metricCard(labelText, valueText, noteText) {
  const card = el("div", "metric-card");
  card.append(el("div", "metric-label", labelText), el("div", "metric-value mono", valueText));
  if (noteText) card.appendChild(el("div", "metric-label", noteText));
  return card;
}

function statePill(state) {
  return makePill(STATE_LABELS[state] ?? state, STATE_TONES[state] ?? "muted");
}

function statusTone(status) {
  return status === "computed" ? "healthy" : "warning";
}

function scopeNote(focusMissionId, missionCount) {
  return focusMissionId
    ? `Scope: mission ${focusMissionId}.`
    : `Scope: every mission in this store (${countText(missionCount)} inspected).`;
}

// A titled list; an empty list says so instead of rendering nothing.
function labeledList(title, items, emptyText) {
  const block = el("div");
  block.appendChild(el("h4", "inspector-subhead", title));
  if (!items || items.length === 0) {
    block.appendChild(el("p", "muted-note", emptyText));
    return block;
  }
  const list = el("ul", "gap-list");
  for (const item of items) list.appendChild(el("li", null, item));
  block.appendChild(list);
  return block;
}

function buildTabs(activeViewId, onSelectView) {
  const tabs = el("div", "cognition-tabs");
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label","Cognition panels");
  tabs.onkeydown=e=>{
    const all=[...tabs.children],i=all.indexOf(e.target);
    if(i<0) return;
    const dest={Home:0,End:all.length-1,ArrowRight:(i+1)%all.length,ArrowLeft:(i+all.length-1)%all.length}[e.key];
    if(typeof dest==="number"){e.preventDefault();all[dest].click();}
  };
  for (const view of COGNITION_VIEWS) {
    const active = view.id === activeViewId;
    const btn = el("button", active ? "cognition-tab active" : "cognition-tab");
    btn.type = "button";
    btn.setAttribute("role", "tab");
    btn.tabIndex=active?0:-1;
    btn.setAttribute("aria-selected", active ? "true" : "false");
    btn.appendChild(el("span", null, view.label));
    btn.addEventListener("click", () => onSelectView(view.id));
    tabs.appendChild(btn);
  }
  return tabs;
}

function buildMissionScopeSelect(ctx) {
  const select = el("select", "select-control");
  select.setAttribute("aria-label", "Cognition mission scope");
  select.appendChild(new Option("All missions", ""));
  const known = new Set();
  for (const mission of ctx.missions ?? []) {
    if (!mission || !mission.missionId) continue;
    known.add(mission.missionId);
    select.appendChild(new Option(mission.title ?? mission.missionId, mission.missionId));
  }
  if (ctx.focusMissionId && !known.has(ctx.focusMissionId)) {
    select.appendChild(new Option(ctx.focusMissionId, ctx.focusMissionId));
  }
  select.value = ctx.focusMissionId ?? "";
  select.addEventListener("change", () => ctx.onFilterMission(select.value || null));
  return select;
}

// Counts per computation status. Only statuses that actually occur are listed; nothing is zero-filled.
function statusRows(byStatus, emptyText) {
  const grid = el("div", "kv-grid");
  if (!byStatus || byStatus.length === 0) {
    grid.appendChild(el("p", "muted-note", emptyText));
    return grid;
  }
  for (const row of byStatus) grid.appendChild(makeRow(row.value, countText(row.count)));
  return grid;
}

function subsystemItem(subsystem) {
  const item = el("div", "compact-event");
  const head = el("div", "compact-event-head");
  head.append(el("span", null, subsystem.label), statePill(subsystem.state));
  const msg = el("p", "compact-event-msg");
  msg.textContent = subsystem.inMissionWorkflow
    ? `${subsystem.note} It takes part in mission runs only in the scope the note names.`
    : `${subsystem.note} It does not take part in mission workflows.`;
  item.append(head, msg);
  return item;
}

function renderOverview(container, data) {
  const { overview, mathematics, heuristics } = data;

  container.appendChild(el("p", "muted-note", scopeNote(overview.focusMissionId, overview.missionScope.length)));

  const strip = el("div", "metric-strip");
  strip.append(
    metricCard(
      "Mathematical algorithms",
      mathematics.registry === "available" ? countText(mathematics.algorithmCount) : "Unavailable",
      "Registered implementations, all versions",
    ),
    metricCard(
      "Heuristic definitions",
      heuristics.registry === "available" ? countText(heuristics.definitions.length) : "Unavailable",
      "Registered definitions, all versions",
    ),
    metricCard("Evaluation records", countText(overview.evaluationRecords.total), "Stored heuristic evaluations in scope"),
    metricCard("Math result records", countText(overview.mathResultRecords.total), "Stored mathematical results in scope"),
  );
  container.appendChild(strip);
  container.appendChild(el("p", "muted-note", "Counts describe records that exist in this store. Nothing on this view is measured, sampled or estimated."));

  const computation = panel("Computation status");
  const computationBadges = el("div", "badge-group");
  computationBadges.appendChild(
    makePill(overview.computation.active ? "Computation running" : "No computation running", overview.computation.active ? "healthy" : "muted"),
  );
  computation.append(computationBadges, el("p", "muted-note", overview.computation.note));
  container.appendChild(computation);

  const records = panel("Stored reasoning records by computation status");
  records.appendChild(el("h4", "inspector-subhead", "Heuristic evaluations"));
  records.appendChild(
    statusRows(overview.evaluationRecords.byStatus, "No evaluation record exists in scope. This is an absence of records, not a negative result."),
  );
  records.appendChild(el("h4", "inspector-subhead", "Mathematical results"));
  records.appendChild(
    statusRows(overview.mathResultRecords.byStatus, "No mathematical result record exists in scope. This is an absence of records, not a negative result."),
  );
  container.appendChild(records);

  const producers = panel("Reasoning producers integrated with mission runs");
  const producerList = overview.producers ?? [];
  if (producerList.length === 0) {
    producers.appendChild(
      el("p", "muted-note", "No domain in this server declares an integrated reasoning producer. Mission runs then record no reasoning records."),
    );
  }
  for (const producer of producerList) {
    const item = el("div", "compact-event");
    const head = el("div", "compact-event-head");
    head.append(el("span", null, `Domain ${producer.domainId} @ ${producer.domainRevision}`), makePill("mission producer", "healthy"));
    const details = el("div", "kv-grid");
    details.append(
      makeRow("Producer", producer.producerId, true),
      makeRow("Applies to", producer.applicableMissionFamilies.join(", ")),
      makeRow(
        "Unspecified-family missions",
        producer.unspecifiedMissionFamily === "evaluate"
          ? "Evaluated (compatibility: the mission itself stays unspecified)"
          : "Not evaluated",
      ),
      makeRow(
        "Evaluated heuristics",
        producer.heuristics.map((heuristic) => `${heuristic.heuristicId}@${heuristic.version}`).join(", "),
        true,
      ),
    );
    item.append(
      head,
      details,
      el(
        "p",
        "muted-note",
        "Runs of this domain evaluate the listed heuristics through the reasoning runtime before any model or critic reads the evidence. No other domain does.",
      ),
    );
    producers.appendChild(item);
  }
  container.appendChild(producers);

  const present = overview.subsystems.filter((subsystem) => subsystem.state !== "planned");
  const missionsPanel = panel("Missions in scope");
  const missions = (data.overview && data.overview.missions) || [];
  if (missions.length === 0) {
    missionsPanel.append(el("p", "muted-note", "No mission is in scope."));
  }
  for (const mission of missions) {
    missionsPanel.append(
      makeRow(mission.missionId, mission.missionFamily === null ? "Mission family unspecified" : `Mission family: ${mission.missionFamily}`),
    );
  }
  missionsPanel.append(
    el("p", "muted-note", "The mission family is a property of the mission and is never inferred. The research domain belongs to each run."),
  );
  container.append(missionsPanel);

  const subsystems = panel("Reasoning subsystems");
  subsystems.appendChild(el("p", "muted-note", "A subsystem may exist as a library without taking part in mission workflows; each entry says which is the case."));
  for (const subsystem of present) subsystems.appendChild(subsystemItem(subsystem));
  container.appendChild(subsystems);

  const limitations = panel("Current implementation limitations");
  limitations.appendChild(labeledList("Limitations", overview.limitations, "No limitations are recorded."));
  container.appendChild(limitations);
}

function demonstrationBlock(demonstration) {
  const block = el("div", "formula-block");
  const head = el("div", "panel-row");
  head.append(
    el("span", "metric-label", "Synthetic demonstration"),
    makePill("computed on request, never persisted", "muted"),
  );
  const rows = el("div", "kv-grid");
  rows.appendChild(makeRow("Demonstration input", demonstration.note ?? "No demonstration input is defined for this algorithm."));
  const envelope = demonstration.envelope;
  if (envelope && envelope.status === "computed" && envelope.measurement) {
    rows.appendChild(makeRow("Result", measurementText(envelope.measurement), true));
    const normalization = envelope.mathematical ? envelope.mathematical.normalization : [];
    rows.appendChild(makeRow("Normalization", normalization.length > 0 ? normalization.join("; ") : "none"));
    rows.appendChild(makeRow("Interpretation", envelope.interpretation));
  } else if (envelope) {
    rows.appendChild(makeRow("Result", `No value was produced: status ${envelope.status}.`));
  } else {
    rows.appendChild(makeRow("Result", "No demonstration result is available for this algorithm."));
  }
  block.append(head, rows);
  return block;
}

function mathEntry(entry, groupLabel) {
  const item = el("details", "expand-item");
  const summary = el("summary", "expand-summary");
  const left = el("div", "expand-left");
  left.append(
    el("span", "expand-title mono", entry.algorithmId),
    el("span", "record-meta mono", `version ${entry.version} · output unit: ${entry.output.unit}`),
  );
  const badges = el("div", "badge-group");
  badges.append(makePill(`v${entry.version}`, "neutral"), makePill(groupLabel, "muted"));
  summary.append(left, badges);

  const body = el("div", "expand-body");
  const facts = el("div", "kv-grid");
  facts.append(
    makeRow("Algorithm ID", entry.algorithmId, true),
    makeRow("Version", entry.version, true),
    makeRow("Group", groupLabel),
    makeRow("Mathematical purpose", entry.purpose ?? "Not described."),
    makeRow("Formula", entry.formula),
    makeRow(
      "Input conventions",
      entry.input ? `${entry.input.label} — ${entry.input.conventions ?? "no convention recorded"}` : "Not described.",
    ),
    makeRow("Output unit", entry.output.unit, true),
    makeRow("Output scale", entry.output.scaleDescription),
  );
  body.appendChild(facts);
  body.appendChild(labeledList("Computational limits", entry.limits.map((limit) => `${limit.name}: ${countText(limit.value)}`), "No limit declared."));
  body.appendChild(labeledList("Assumptions", entry.assumptions, "None declared."));
  body.appendChild(labeledList("Applicability conditions", entry.applicabilityConditions, "None declared."));
  body.appendChild(labeledList("Known limitations", entry.limitations, "None declared."));
  body.appendChild(demonstrationBlock(entry.demonstration));
  item.append(summary, body);
  return item;
}

function statisticalEntry(entry, familyLabel, onSelectView) {
  const item = el("details", "expand-item");
  const summary = el("summary", "expand-summary");
  const left = el("div", "expand-left");
  left.append(
    el("span", "expand-title mono", entry.operationId),
    el("span", "record-meta mono", `version ${entry.version} · output unit: ${entry.output.unit}`),
  );
  const badges = el("div", "badge-group");
  badges.append(makePill(`v${entry.version}`, "neutral"), makePill(familyLabel, "muted"), makePill("experimental", "warning"));
  summary.append(left, badges);

  const body = el("div", "expand-body");
  const facts = el("div", "kv-grid");
  facts.append(
    makeRow("Operation ID", entry.operationId, true),
    makeRow("Version", entry.version, true),
    makeRow("Family", familyLabel),
    makeRow("Mathematical purpose", entry.purpose),
    makeRow("Formula", entry.formula),
    makeRow("Input", entry.inputLabel),
    makeRow("Output unit", entry.output.unit, true),
    makeRow("Output scale", entry.output.scaleDescription),
    makeRow("Algorithm category", "probabilistic"),
    makeRow("Evaluation mode", "experimental-probabilistic"),
  );
  body.appendChild(facts);
  for (const field of entry.fields) {
    body.appendChild(
      el("p", "muted-note", `Input ${field.name} (${field.label}, ${field.kind}): ${field.description} Example: ${field.example}.`),
    );
  }
  body.appendChild(labeledList("Numerical boundaries", entry.numericalBoundaries, "None declared."));
  body.appendChild(labeledList("Assumptions", entry.assumptions, "None declared."));
  body.appendChild(labeledList("Applicability conditions", entry.applicabilityConditions, "None declared."));
  body.appendChild(labeledList("Known limitations", entry.limitations, "None declared."));
  const open = makeBtn("Open in Laboratory", "ghost", null, () => onSelectView("laboratory", { operation: entry.operationId }));
  body.appendChild(open);
  item.append(summary, body);
  return item;
}

/** Declarative catalogue of the experimental statistical operations; no value is computed in this view. */
function statisticalPanel(catalogue, onSelectView) {
  const section = panel(`Experimental statistical mathematics (${countText(catalogue.operationCount)})`);
  section.appendChild(
    el(
      "p",
      "muted-note",
      "Registered experimental operations in five families: probability, odds and log-odds; Bayesian updates; sensitivity ranges; " +
        "prediction loss; Beta-Bernoulli parameter estimation. They are evaluated only in the Laboratory from explicitly supplied or " +
        "synthetic parameters; no mission assessment, evidence state or stored record receives a probability.",
    ),
  );
  for (const family of catalogue.families) {
    const entries = catalogue.entries.filter((entry) => entry.family === family.id);
    if (entries.length === 0) continue;
    section.appendChild(el("h4", "inspector-subhead", `${family.label} (${countText(entries.length)})`));
    for (const entry of entries) section.appendChild(statisticalEntry(entry, family.label, onSelectView));
  }
  if (catalogue.limits.length > 0) {
    section.appendChild(
      labeledList("Computational limits", catalogue.limits.map((limit) => `${limit.name}: ${countText(limit.value)}`), "No limit declared."),
    );
  }
  section.appendChild(el("p", "muted-note", catalogue.statusConvention));
  return section;
}

function storedResultsPanel(stored) {
  const section = panel("Stored mathematical results");
  section.appendChild(
    el(
      "p",
      "muted-note",
      stored.total === 0
        ? "No stored mathematical result record exists in scope. This is an absence of records, not a negative result."
        : `${countText(stored.total)} stored record(s) in scope across ${countText(stored.missions.length)} mission(s).`,
    ),
  );
  if (stored.truncatedMissions.length > 0) {
    section.appendChild(el("p", "muted-note", `Listing truncated for missions: ${stored.truncatedMissions.join(", ")}`));
  }
  for (const result of stored.results) {
    const item = el("div", "compact-event");
    const head = el("div", "compact-event-head");
    head.append(el("span", "mono", result.resultId), makePill(result.status, statusTone(result.status)));
    const msg = el("p", "compact-event-msg mono");
    msg.textContent = `${result.algorithm.algorithmId}@${result.algorithm.version} · mission ${result.missionId} · run ${result.runId} · ${
      result.measurement ? measurementText(result.measurement) : "no measurement"
    } · recorded ${result.recordedAt}`;
    item.append(head, msg);
    section.appendChild(item);
  }
  return section;
}

function renderMathematics(container, data, onSelectView) {
  const catalogue = data.mathematics;
  if (catalogue.registry !== "available") {
    container.appendChild(
      emptyBox(
        "Mathematical registry unavailable",
        "No heuristic registry with mathematical primitives is configured for this server, so no algorithm can be inspected.",
      ),
    );
    return;
  }

  container.appendChild(
    el(
      "p",
      "muted-note",
      `${countText(catalogue.algorithmCount)} registered algorithm(s), each identified by algorithm id and version. ` +
        "Explanations come from the registered definitions and need no model request.",
    ),
  );
  for (const group of catalogue.groups) {
    const section = panel(`${group.label} (${countText(group.algorithms)})`);
    const entries = catalogue.entries.filter((entry) => entry.group === group.id);
    if (entries.length === 0) {
      section.appendChild(el("p", "muted-note", "No registered algorithm in this group."));
    }
    for (const entry of entries) section.appendChild(mathEntry(entry, group.label));
    container.appendChild(section);
  }
  container.appendChild(storedResultsPanel(catalogue.storedResults));
  if (catalogue.statistical.registry === "available") {
    container.appendChild(statisticalPanel(catalogue.statistical, onSelectView));
  }
}

function dependencyText(dependency) {
  return dependency.kind === "math-primitive"
    ? `math primitive ${dependency.algorithmId}@${dependency.version}`
    : `heuristic ${dependency.heuristicId}@${dependency.version}`;
}

function gapText(gap) {
  return `${gap.code}: ${gap.description}`;
}

function evidenceStateText(state) {
  if (!state) return "None. No proposition verdict was produced, so there is no evidence state.";
  const description = EVIDENCE_STATE_TEXT[state.state] ?? "";
  return `${state.state} (support ${state.hasSupport}, contradiction ${state.hasContradiction}). ${description} An evidence state is not a probability.`;
}

function integrationPill(integration) {
  if (integration.state === "mission-producer") return makePill("mission producer", "healthy");
  if (integration.state === "demonstration-only") return makePill("demonstration only", "muted");
  return makePill("no mission producer", "neutral");
}

function maturityText(knowledge) {
  if (!knowledge) return "Not reported";
  const maturity = knowledge.maturity;
  return `${maturity.status}. ${maturity.basis}. Empirical evaluation: ${maturity.empiricalEvaluation}. Statistical calibration: ${maturity.statisticalCalibration}.`;
}

function integrationText(integration) {
  if (integration.state === "mission-producer") {
    return `Evaluated in mission runs by producer ${integration.producerId} (domain ${integration.domainId} @ ${integration.domainRevision}; applies to ${integration.applicableMissionFamilies.join(", ")}).`;
  }
  if (integration.state === "demonstration-only") {
    return "Offline demonstration definition. No mission run evaluates it.";
  }
  return "Registered in this process; no mission producer evaluates it.";
}

function heuristicDefinitionItem(definition) {
  const item = el("details", "expand-item");
  const summary = el("summary", "expand-summary");
  const left = el("div", "expand-left");
  left.append(
    el("span", "expand-title", definition.name),
    el("span", "record-meta mono", `${definition.heuristicId}@${definition.version}`),
  );
  const badges = el("div", "badge-group");
  badges.append(makePill(definition.kind, "neutral"), makePill(definition.evaluationMode, "muted"), integrationPill(definition.integration));
  badges.appendChild(
    definition.evaluation.state === "not-evaluated"
      ? makePill("no records in scope", "muted")
      : makePill(`${countText(definition.evaluation.recordCount)} record(s)`, "neutral"),
  );
  summary.append(left, badges);

  const evaluation = definition.evaluation;
  const body = el("div", "expand-body");
  const facts = el("div", "kv-grid");
  facts.append(
    makeRow("Heuristic ID", definition.heuristicId, true),
    makeRow("Version", definition.version, true),
    makeRow("Description", definition.description),
    makeRow("Domain", definition.domainId, true),
    makeRow("Mission families", definition.missionFamilies.join(", ")),
    makeRow(
      "Applicable domains",
      definition.applicableDomainIds === null ? "Any domain" : definition.applicableDomainIds.join(", "),
    ),
    makeRow("Evaluation mode", definition.evaluationMode, true),
    makeRow("Evidence semantics", SEMANTICS_TEXT[definition.evidenceSemantics]),
    makeRow("Integration", integrationText(definition.integration)),
    makeRow("Evaluation maturity", maturityText(definition.knowledge)),
    makeRow("Required evidence", definition.knowledge ? definition.knowledge.requiredEvidence.join(", ") || "None declared" : "Not reported"),
    makeRow("Evidence provenance", definition.knowledge ? definition.knowledge.provenance : "Not reported"),
    makeRow("Output semantics", definition.outputSemantics),
    makeRow("Descriptor digest", definition.descriptorDigest, true),
  );
  body.appendChild(facts);
  body.appendChild(
    labeledList(
      "Declared inputs",
      definition.inputs.map(
        (input) => `${input.featureName} · ${input.schemaVersion} · ${input.valueKind}${input.multiple ? " · multiple values" : ""}`,
      ),
      "None declared.",
    ),
  );
  body.appendChild(
    labeledList("Mathematical and heuristic dependencies", definition.dependencies.map(dependencyText), "None declared."),
  );
  body.appendChild(
    labeledList(
      "Propositions",
      definition.propositions.map((proposition) => `${proposition.propositionKey}: ${proposition.description}`),
      "None declared.",
    ),
  );
  if (definition.composition) {
    body.appendChild(
      labeledList(
        `Composition: ${definition.composition.operator.toUpperCase()} over component evidence states`,
        definition.composition.components.map((component) => `heuristic ${component.heuristicId}@${component.version}`),
        "No components.",
      ),
    );
  }
  const declaredLimits = Object.entries(definition.limits ?? {}).filter(([, value]) => typeof value === "number");
  body.appendChild(
    labeledList("Declared limits", declaredLimits.map(([name, value]) => `${name}: ${countText(value)}`), "Default evaluation limits apply."),
  );
  body.appendChild(labeledList("Assumptions", definition.assumptions, "None declared."));
  body.appendChild(labeledList("Applicability conditions", definition.applicabilityConditions, "None declared."));
  body.appendChild(labeledList("Limitations", definition.limitations, "None declared."));
  body.appendChild(
    el(
      "p",
      "muted-note",
      evaluation.state === "not-evaluated"
        ? "No evaluation record for this heuristic version exists in scope. This is an absence of records, not a negative result."
        : `Stored evaluations in scope: ${evaluation.byStatus.map((row) => `${row.value} ${countText(row.count)}`).join(", ")}. Latest recorded ${evaluation.latestRecordedAt}.`,
    ),
  );
  item.append(summary, body);
  return item;
}

function featureText(feature) {
  if (feature.value === null) return `no value (${feature.status})`;
  return `${String(feature.value)}${feature.unit ? ` ${feature.unit}` : ""} (${feature.status})`;
}

function evaluationItem(evaluation) {
  const record = evaluation.record;
  const item = el("div", "compact-event");
  const head = el("div", "compact-event-head");
  head.append(el("span", "mono", `${record.heuristicId}@${record.heuristicVersion}`), makePill(record.status, statusTone(record.status)));
  if (evaluation.unregistered) head.appendChild(makePill("heuristic not registered", "error"));
  const meta = el("p", "compact-event-msg mono");
  meta.textContent = `${record.evaluationId} · mission ${record.missionId} · run ${record.runId} · recorded ${record.recordedAt}`;

  const measurement = record.measurement
    ? measurementText(record.measurement)
    : evaluation.outcome === "computed"
      ? "None. This evaluation carries a proposition verdict rather than a numerical measurement."
      : `None. Status ${record.status} produced no value; a missing result is not a negative result.`;
  const rows = el("div", "kv-grid");
  rows.append(
    makeRow(
      "Outcome",
      evaluation.outcome === "computed" ? "Computed: a value or verdict was produced." : `Not computed: status ${record.status}.`,
    ),
    makeRow("Numerical measurement", measurement, Boolean(record.measurement)),
    makeRow("Evidence state", evidenceStateText(record.evidenceState)),
    makeRow("Evidence semantics", SEMANTICS_TEXT[evaluation.evidenceSemantics]),
    makeRow("Evaluation mode", record.evaluationMode, true),
    makeRow("Evidence references", `${countText(record.evidenceRefs.length)} reference(s)`),
    makeRow("Interpretation", record.interpretation),
  );
  if (record.gaps.length > 0) rows.appendChild(makeRow("Gaps", record.gaps.map(gapText).join("; ")));
  const computation = record.computationalMetadata;
  if (computation) {
    rows.append(
      makeRow("Computation", computation.deterministic ? "Deterministic" : "Not deterministic"),
      makeRow("Model calls used", countText(computation.llmCallsUsed)),
      makeRow(
        "Computation time",
        typeof computation.durationMs === "number" ? `${countText(computation.durationMs)} ms` : "Not recorded",
      ),
      makeRow("Input digest", computation.inputDigest, true),
    );
  }
  item.append(head, meta, rows);
  item.appendChild(
    labeledList(
      "Evidence references",
      record.evidenceRefs.map((ref) => `${ref.evidenceId} · ${ref.locator}`),
      "No evidence reference.",
    ),
  );
  item.appendChild(
    labeledList(
      "Input features",
      (evaluation.inputFeatures ?? []).map((feature) => `${feature.featureId} · ${feature.featureName} = ${featureText(feature)}`),
      "No input feature record is stored for this evaluation.",
    ),
  );
  return item;
}

function renderHeuristics(container, data) {
  const inspection = data.heuristics;
  const scope = inspection.focusMissionId ? `Scope: mission ${inspection.focusMissionId}.` : "Scope: every mission in this store.";
  container.appendChild(
    el(
      "p",
      "muted-note",
      `${scope} A numerical measurement is a value with a unit; a proposition verdict is a four-valued evidence state; neither is a statistical probability.`,
    ),
  );

  const definitions = panel("Registered heuristic definitions");
  if (inspection.registry !== "available") {
    definitions.appendChild(el("p", "muted-note", "No heuristic registry is configured for this server, so no definition can be inspected."));
  } else if (inspection.definitions.length === 0) {
    definitions.appendChild(el("p", "muted-note", "The registry holds no heuristic definition."));
  }
  for (const definition of inspection.definitions) definitions.appendChild(heuristicDefinitionItem(definition));
  container.appendChild(definitions);

  const evaluations = panel("Stored heuristic evaluations");
  if (inspection.unregisteredEvaluationCount > 0) {
    evaluations.appendChild(
      el("p", "muted-note", `${countText(inspection.unregisteredEvaluationCount)} record(s) cite a heuristic version that is no longer registered.`),
    );
  }
  if (inspection.truncatedMissions.length > 0) {
    evaluations.appendChild(el("p", "muted-note", `Listing truncated for missions: ${inspection.truncatedMissions.join(", ")}`));
  }
  if (inspection.evaluations.length === 0) {
    evaluations.appendChild(
      el("p", "muted-note", "No heuristic evaluation record exists in scope. This is an absence of records, not a negative result."),
    );
  }
  for (const evaluation of inspection.evaluations) evaluations.appendChild(evaluationItem(evaluation));
  container.appendChild(evaluations);
}

function lineageNodeRow(node, links) {
  const row = el("div", "lineage-row");
  const top = el("div", "record-item-top");
  top.append(el("span", "record-title mono", node.nodeId), makePill(node.nodeKind, "neutral"));
  if (node.status) top.appendChild(makePill(node.status, statusTone(node.status)));
  const meta = el("div", "record-meta mono");
  meta.textContent = `run ${node.runId} · ${node.summary}`;
  row.appendChild(top);
  row.appendChild(meta);
  if (node.evidence) {
    const detail = el("div", "record-sub mono");
    detail.textContent = `${node.evidence.artifactKind} (${node.evidence.mediaType}) · ${node.evidence.contentHash} · ${countText(
      node.evidence.byteLength,
    )} bytes · ${node.evidence.basis}${node.evidence.synthetic ? " (synthetic)" : ""} · ${node.evidence.trustClass}`;
    row.appendChild(detail);
  }
  if (links.length > 0) {
    const linkList = el("ul", "gap-list");
    for (const link of links) {
      const item = el(
        "li",
        link.resolved ? null : "tone-text-error",
        `${link.relation} → ${link.to.nodeKind} ${link.to.nodeId}${link.resolved ? "" : " (unresolved: the target is not stored)"}`,
      );
      linkList.appendChild(item);
    }
    row.appendChild(linkList);
  }
  return row;
}

const DEPENDENCY_LABELS = {
  declared: "Declared derivation",
  "identical-mathematical-input": "Identical mathematical input",
  "identical-observation": "Identical canonical observation",
  "shared-derivation-ancestor": "Shared derivation ancestor",
  "shared-originating-evidence": "Shared originating evidence",
  "identical-algorithm": "Identical algorithm and version",
};

function evidenceDependencyText(dependency) {
  const shared = dependency.shared.length > 0 ? ` · shared: ${dependency.shared.join(", ")}` : "";
  return `${dependency.left.nodeId} ↔ ${dependency.right.nodeId}${shared}. ${dependency.basis}`;
}

function missionLineagePanel(mission) {
  const section = panel(`Mission ${mission.missionId}`);
  const presentKinds = NODE_KINDS.filter((kind) => (mission.counts[kind] ?? 0) > 0);
  if (presentKinds.length === 0) {
    section.appendChild(el("p", "muted-note", "No evidence or reasoning record is stored for this mission."));
    return section;
  }

  const counts = el("div", "kv-grid");
  for (const kind of presentKinds) counts.appendChild(makeRow(`${kind} records`, countText(mission.counts[kind])));
  section.appendChild(counts);
  if (mission.truncated) {
    section.appendChild(el("p", "muted-note", "Listing truncated: the mission holds more records than the read model lists."));
  }

  const integrity = el("div", "kv-grid");
  integrity.append(
    makeRow("Evidence references checked", countText(mission.integrity.referencesChecked)),
    makeRow("References intact", countText(mission.integrity.referencesIntact)),
  );
  section.appendChild(integrity);
  if (mission.integrity.issues.length > 0) {
    section.appendChild(
      labeledList(
        "Integrity issues",
        mission.integrity.issues.map((issue) => `${issue.nodeId}: ${issue.code} — ${issue.message}`),
        "No integrity issue.",
      ),
    );
  }

  const dependencies = mission.dependencies;
  if (dependencies) {
    section.appendChild(el("h4", "inspector-subhead", "Derived evidence dependencies"));
    const totals = el("div", "kv-grid");
    totals.append(
      makeRow("Records compared", countText(dependencies.recordsConsidered)),
      makeRow("Pairs compared", countText(dependencies.pairsConsidered)),
      makeRow("Related pairs", countText(dependencies.matchedPairs)),
      makeRow("Relationships listed", countText(dependencies.dependencies.length)),
    );
    section.appendChild(totals);
    if (dependencies.truncated) {
      section.appendChild(el("p", "muted-note", "Listing truncated: more relationships exist than the read model lists."));
    }
    section.appendChild(el("p", "muted-note", dependencies.note));
    const byKind = new Map();
    for (const dependency of dependencies.dependencies) {
      const list = byKind.get(dependency.kind);
      if (list === undefined) byKind.set(dependency.kind, [dependency]);
      else list.push(dependency);
    }
    for (const [kind, list] of byKind) {
      section.appendChild(
        labeledList(`${DEPENDENCY_LABELS[kind] ?? kind} (${list.length})`, list.map(evidenceDependencyText), "None."),
      );
    }
  }

  const rows = el("div", "record-list");
  for (const node of mission.nodes) {
    const links = mission.links.filter((link) => link.from.nodeKind === node.nodeKind && link.from.nodeId === node.nodeId);
    rows.appendChild(lineageNodeRow(node, links));
  }
  section.appendChild(rows);
  return section;
}

function renderEvidence(container, data) {
  const inspection = data.evidence;
  container.appendChild(
    el(
      "p",
      "muted-note",
      `${scopeNote(inspection.focusMissionId, inspection.missions.length)} Each entry lists the references it recorded: evidence → observations → features → mathematical results and evaluations. ` +
        "This is a linear listing of stored provenance, not a graph reasoning engine. Raw evidence content is never shown here.",
    ),
  );
  if (inspection.missions.length === 0) {
    container.appendChild(emptyBox("No records in scope", "No mission with evidence or reasoning records exists in this scope."));
    return;
  }
  for (const mission of inspection.missions) container.appendChild(missionLineagePanel(mission));
}

/**
 * Render the Cognition workspace.
 *
 * ctx: { view, data, error, missions, focusMissionId, onSelectView(viewId, options?), onFilterMission(missionId), onRefresh(), onCalculate(request), onRecord(request),
 *        connectivity, connectivityError, connectivityFilters, missionRuns, onFilterConnectivity(filters), extensions, onExtensionAction(action, params), onMcp(action, params),
 *        evaluation, evaluationError }
 * `data` is null until the read model has been loaded; `error` is a message when loading failed.
 * `options.operation` opens the Laboratory with a specific operation; `onCalculate` is used by the Laboratory only.
 * `onRecord` submits one knowledge action through the authorized workflow and is used by Hypotheses and Learning only.
 * Connectivity, Extensions and Evaluation are loaded independently of the other read models, so one failing never hides the other.
 */
export function renderCognitionView(container, ctx) {
  const restore=!!container.querySelector(".cognition-tab:focus");
  container.replaceChildren();
  const view = COGNITION_VIEWS.find((candidate) => candidate.id === ctx.view) ?? COGNITION_VIEWS[0];

  const actions = el("div", "view-actions");
  // Evaluation reports and the extension catalogue are not mission-scoped, so they offer no mission selector.
  if (view.id !== "extensions" && view.id !== "evaluation") actions.appendChild(buildMissionScopeSelect(ctx));
  actions.appendChild(makeBtn("Refresh", "ghost", "refresh", () => ctx.onRefresh()));
  container.appendChild(
    makeViewHeader(
      "Cognition",
      "Inspect saved reasoning records. Laboratory calculations stay temporary. Changes require an explicit action.",
      [actions],
    ),
  );
  container.appendChild(buildTabs(view.id, ctx.onSelectView));
  if(restore) container.querySelector(".cognition-tab.active")?.focus({preventScroll:true});

  if (view.id === "connectivity") {
    if (!ctx.connectivity) {
      container.appendChild(emptyBox("Connectivity read model unavailable", ctx.connectivityError ?? "The connectivity read model has not been loaded yet."));
      return;
    }
    renderConnectivity(container, {
      report: ctx.connectivity,
      filters: ctx.connectivityFilters,
      missions: ctx.missions,
      runs: ctx.missionRuns,
      focusMissionId: ctx.focusMissionId,
      onFilterMission: ctx.onFilterMission,
      onFilterConnectivity: ctx.onFilterConnectivity,
      onRefresh: ctx.onRefresh,
    });
    return;
  }
  if (view.id === "evaluation") {
    renderEvaluation(container, { data: ctx.evaluation, error: ctx.evaluationError });
    return;
  }
  if (view.id === "extensions") {
    renderExtensions(container, {
      data: { extensions: ctx.extensions },
      missions: ctx.missions,
      onExtensionAction: ctx.onExtensionAction,
      onMcp: ctx.onMcp,
    });
    return;
  }

  if (ctx.error) {
    container.appendChild(emptyBox("Cognition read model unavailable", ctx.error));
    return;
  }
  if (!ctx.data) {
    container.appendChild(emptyBox("Loading Cognition read model", "The reasoning read model has not been loaded yet."));
    return;
  }

  if (view.id === "sal") {
    if (ctx.data.reviewError) container.appendChild(emptyBox("Review unavailable", ctx.data.reviewError));
    else renderSalReviews(container, ctx.data.workspace);
  } else if (view.id === "overview") {
    renderOverview(container, ctx.data);
  } else if (view.id === "mathematics") {
    renderMathematics(container, ctx.data, ctx.onSelectView);
  } else if (view.id === "laboratory") {
    renderLaboratory(container, ctx);
  } else if (view.id === "heuristics") {
    renderHeuristics(container, ctx.data);
  } else if (view.id === "hypotheses") {
    renderHypotheses(container, ctx);
  } else if (view.id === "learning") {
    renderLearning(container, ctx);
  } else {
    renderEvidence(container, ctx.data);
  }
}
