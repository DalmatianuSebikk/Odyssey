// Cognition laboratory: experimental statistical mathematics (M3.2A).
//
// The laboratory is the one place in Cognition where an operator can run a calculation. Every request goes
// to the local laboratory route, which resolves the named operation through the trusted registry on the
// server; nothing is computed in the page. Results are experimental: they are returned to this workspace,
// never stored, and never attached to a mission, an evidence state or an assessment.
//
// Typed input and results live in memory for this page only. No storage API, no inline HTML, no external
// origin.

import { makePill, makeRow } from "/inspector.js";
import { makeBtn } from "/views.js";

const SOURCE_LABELS = {
  "synthetic-demonstration": "Synthetic demonstration input",
  "operator-supplied": "Operator-supplied experimental input",
};

// Accepted spellings of the two exact mathematical infinities (serializable extended-real kinds).
const INFINITY_TOKENS = {
  "+infinity": "positive-infinity",
  infinity: "positive-infinity",
  "-infinity": "negative-infinity",
};

const NUMBER_PATTERN = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

// Page-lifetime state. Every re-render of the workspace rebuilds the DOM from it.
const state = {
  operationId: null,
  drafts: new Map(),
  results: new Map(),
  busy: false,
};

/** Select the operation the laboratory opens with (used by "Open in Laboratory" links). */
export function selectLaboratoryOperation(operationId) {
  state.operationId = operationId;
}

// Small DOM helpers, kept local so that this module and cognition.js do not import each other.
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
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

function metricCard(labelText, valueText, noteText) {
  const card = el("div", "metric-card");
  card.append(el("div", "metric-label", labelText), el("div", "metric-value mono", valueText));
  if (noteText) card.appendChild(el("div", "metric-label", noteText));
  return card;
}

/** Full-precision decimal text for a finite number; never a rounded or locale-formatted value. */
function num(value) {
  return typeof value === "number" && Number.isFinite(value) ? String(value) : "N/A";
}

/** Text for a serializable extended real ({ kind: "finite" | "positive-infinity" | "negative-infinity" }); null when the value is not one. */
function extendedText(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  if (value.kind === "positive-infinity") return "+infinity";
  if (value.kind === "negative-infinity") return "-infinity";
  if (value.kind === "finite" && typeof value.value === "number") return num(value.value);
  return null;
}

function plainText(value) {
  if (typeof value === "number") return num(value);
  if (value === null || value === undefined) return "null";
  return typeof value === "string" ? value : JSON.stringify(value);
}

// --- input drafts ---------------------------------------------------------------------------------------------

function draftOf(operationId) {
  let draft = state.drafts.get(operationId);
  if (!draft) {
    draft = {};
    state.drafts.set(operationId, draft);
  }
  return draft;
}

/** Text for an input control given a demonstration input value. */
function draftTextFor(value) {
  if (value === undefined || value === null) return "";
  if (typeof value === "object" && !Array.isArray(value) && typeof value.kind === "string") {
    return value.kind === "positive-infinity" ? "+infinity" : value.kind === "negative-infinity" ? "-infinity" : "";
  }
  return typeof value === "object" ? JSON.stringify(value, null, 2) : String(value);
}

/**
 * Parse the typed draft into a request input.
 * Blank fields are omitted so the server reports them as missing observations: nothing is defaulted here.
 * Returns { ok: true, input } or { ok: false, errors: [{ field, message }] }.
 */
function parseDraft(entry, draft) {
  const input = {};
  const errors = [];
  for (const field of entry.fields) {
    const text = String(draft[field.name] ?? "").trim();
    if (text === "") continue;
    if (field.kind === "json") {
      try {
        input[field.name] = JSON.parse(text);
      } catch {
        errors.push({ field: field.name, message: "must be valid JSON." });
      }
      continue;
    }
    if (field.kind === "select" || field.kind === "text") {
      input[field.name] = text;
      continue;
    }
    const token = INFINITY_TOKENS[text.toLowerCase()];
    if (token !== undefined) {
      input[field.name] = { kind: token };
      continue;
    }
    if (!NUMBER_PATTERN.test(text)) {
      errors.push({ field: field.name, message: "must be a decimal number, or +infinity / -infinity." });
      continue;
    }
    const value = Number(text);
    if (field.kind === "integer" && !Number.isSafeInteger(value)) {
      errors.push({ field: field.name, message: "must be a safe integer." });
      continue;
    }
    input[field.name] = value;
  }
  return errors.length === 0 ? { ok: true, input } : { ok: false, errors };
}

function showErrors(list, errors) {
  list.replaceChildren();
  for (const error of errors) list.appendChild(el("li", null, `${error.field}: ${error.message}`));
}

function buildField(field, draft, onChange) {
  const wrap = el("label", "field-label");
  wrap.appendChild(el("span", null, `${field.label} (${field.name})`));
  let control;
  if (field.kind === "select") {
    control = el("select", "select-control");
    control.appendChild(new Option("not supplied", ""));
    for (const option of field.options ?? []) control.appendChild(new Option(option, option));
    control.value = draft[field.name] ?? "";
  } else if (field.kind === "json") {
    control = el("textarea", "lab-input lab-input-wide");
    control.rows = 5;
    control.value = draft[field.name] ?? "";
    control.placeholder = field.example;
  } else {
    control = el("input", "lab-input");
    control.type = "text";
    control.setAttribute("inputmode", field.kind === "integer" ? "numeric" : "decimal");
    control.value = draft[field.name] ?? "";
    control.placeholder = field.example;
  }
  control.setAttribute("aria-label", field.label);
  control.setAttribute("autocomplete", "off");
  control.setAttribute("spellcheck", "false");
  control.addEventListener("input", () => onChange(field.name, control.value));
  control.addEventListener("change", () => onChange(field.name, control.value));
  wrap.appendChild(control);
  wrap.appendChild(el("span", "form-note", `${field.description} Example: ${field.example}.`));
  return wrap;
}

// --- result rendering -----------------------------------------------------------------------------------------

/** Append one row per leaf of a result value; nested objects and arrays are flattened with dotted keys. */
function appendValue(grid, key, value) {
  const extended = extendedText(value);
  if (extended !== null) {
    grid.appendChild(makeRow(key, extended, true));
    return;
  }
  if (value === null || value === undefined) {
    grid.appendChild(makeRow(key, "null (see exact value notes)", true));
    return;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) {
      grid.appendChild(makeRow(key, "[]", true));
      return;
    }
    value.forEach((item, index) => appendValue(grid, `${key}[${index}]`, item));
    return;
  }
  if (typeof value === "object") {
    for (const subKey of Object.keys(value)) appendValue(grid, `${key}.${subKey}`, value[subKey]);
    return;
  }
  grid.appendChild(makeRow(key, plainText(value), typeof value === "number"));
}

function stepTrail(steps) {
  const block = el("div");
  block.appendChild(el("h4", "inspector-subhead", "Ordered contributions"));
  block.appendChild(
    el("p", "muted-note", "Each row is one numerical contribution under the stated dependency assumption. A contribution is not independently verified evidence."),
  );
  for (const step of steps) {
    const row = el("div", "lineage-row");
    const grid = el("div", "kv-grid");
    grid.append(
      makeRow(`Step ${step.index}`, step.observationKey ?? "no observation key", true),
      makeRow("Conditioning", step.conditioning ?? "not stated"),
      makeRow("Likelihood ratio", extendedText(step.likelihoodRatio) ?? "null", true),
      makeRow("Log-likelihood ratio", extendedText(step.logLikelihoodRatio) ?? "null", true),
      makeRow("Cumulative log-odds", extendedText(step.cumulativeLogOdds) ?? "null", true),
      makeRow("Posterior probability", num(step.posterior ? step.posterior.probability : null), true),
      makeRow("Posterior odds", extendedText(step.posterior ? step.posterior.odds : null) ?? "null", true),
    );
    row.appendChild(grid);
    block.appendChild(row);
  }
  return block;
}

function uncertaintyBlock(uncertainty) {
  const block = el("div");
  block.appendChild(el("h4", "inspector-subhead", "Uncertainty representation"));
  const grid = el("div", "kv-grid");
  if (uncertainty.mode === "unavailable") {
    grid.append(
      makeRow("Mode", "unavailable: no probability is assigned to this value"),
      makeRow("Reason code", uncertainty.reasonCode, true),
      makeRow("Reason", uncertainty.reason),
    );
    block.appendChild(grid);
  } else if (uncertainty.mode === "experimental") {
    grid.append(
      makeRow("Mode", "experimental: uncalibrated"),
      makeRow("Probability", num(uncertainty.probability), true),
      makeRow("Calibrated", String(uncertainty.calibrated)),
      makeRow(
        "Statistical model version",
        `${uncertainty.modelVersion.modelId}@${uncertainty.modelVersion.version} (${uncertainty.modelVersion.lifecycleState})`,
      ),
      makeRow("Parameter provenance", uncertainty.parameterProvenance),
    );
    const record = uncertainty.provenance;
    if (record) {
      grid.append(makeRow("Provenance kind", record.kind), makeRow("Provenance source", record.source ?? "none"));
      for (const parameter of record.parameters) {
        grid.appendChild(makeRow(`Parameter ${parameter.name}`, `${plainText(parameter.value)} (${parameter.origin})`, true));
      }
      grid.appendChild(
        makeRow(
          "Estimation",
          record.estimation
            ? `${record.estimation.method} (${record.estimation.algorithmVersion})`
            : "none: parameters were not estimated from data",
        ),
      );
    }
    block.appendChild(grid);
    block.appendChild(labeledList("Model assumptions", uncertainty.assumptions, "None declared."));
    block.appendChild(labeledList("Model limitations", uncertainty.limitations, "None declared."));
  } else {
    grid.appendChild(makeRow("Mode", String(uncertainty.mode)));
    block.appendChild(grid);
  }
  return block;
}

function buildResult(evaluation) {
  const envelope = evaluation.envelope;
  const metadata = envelope.computationalMetadata;
  const section = panel("Laboratory result");

  const head = el("div", "compact-event-head");
  head.append(
    el("span", null, `${evaluation.title} (${evaluation.operation})`),
    makePill(`v${evaluation.version}`, "neutral"),
    makePill(envelope.status, envelope.status === "computed" ? "healthy" : "warning"),
  );
  section.appendChild(head);

  const badges = el("div", "badge-group");
  badges.append(
    makePill("Experimental", "warning"),
    makePill("Not persisted", "muted"),
    makePill(SOURCE_LABELS[evaluation.source] ?? evaluation.source, "neutral"),
  );
  section.appendChild(badges);
  if (evaluation.demonstrationNote) {
    section.appendChild(el("p", "muted-note", `Synthetic demonstration: ${evaluation.demonstrationNote}`));
  }
  section.appendChild(
    el(
      "p",
      "muted-note",
      "Computed by the server from the registered operation under the synthetic demonstration identity. The result is not stored, " +
        "belongs to no mission, and is not an operational confidence score, finding or verdict.",
    ),
  );

  if (envelope.status !== "computed") {
    section.appendChild(el("p", "muted-note", envelope.interpretation));
  } else {
    const strip = el("div", "metric-strip");
    strip.appendChild(
      metricCard(
        "Headline value",
        envelope.measurement ? num(envelope.measurement.value) : "no finite value",
        envelope.measurement ? envelope.measurement.unit : "see the exact result below",
      ),
    );
    section.appendChild(strip);

    const result = envelope.mathematical.result;
    if (Array.isArray(result.steps)) section.appendChild(stepTrail(result.steps));
    const grid = el("div", "kv-grid");
    for (const key of Object.keys(result)) {
      if (key !== "steps") appendValue(grid, key, result[key]);
    }
    section.appendChild(grid);
    section.appendChild(labeledList("Exact value notes", envelope.mathematical.normalization, "none"));
    section.appendChild(el("p", "muted-note", envelope.interpretation));
  }

  section.appendChild(uncertaintyBlock(envelope.uncertainty));
  section.appendChild(labeledList("Assumptions", envelope.assumptions, "None declared."));
  section.appendChild(labeledList("Known limitations", envelope.limitations, "None declared."));

  const facts = el("div", "kv-grid");
  facts.append(
    makeRow("Result ID", envelope.resultId, true),
    makeRow("Algorithm", `${envelope.algorithm.algorithmId}@${envelope.algorithm.version} (${envelope.algorithm.category})`),
    makeRow("Evaluation mode", envelope.evaluationMode),
    makeRow("Deterministic", String(metadata.deterministic)),
    makeRow("Input digest", metadata.inputDigest, true),
    makeRow("Cache key", metadata.cacheKey ?? "none: outcome not determined by input", true),
    makeRow("Duration", metadata.durationMs === null ? "not measured" : `${metadata.durationMs} ms`),
    makeRow("Bound applied", String(metadata.boundedLimitApplied)),
    makeRow("Model calls", String(metadata.llmCallsUsed)),
    makeRow("Recorded at", envelope.recordedAt),
  );
  section.appendChild(facts);

  section.appendChild(el("h4", "inspector-subhead", "Input evaluated"));
  section.appendChild(el("div", "formula-block mono lab-io", JSON.stringify(evaluation.input, null, 2)));
  return section;
}

function errorBox(message) {
  const box = el("div", "panel-box empty-box");
  box.append(el("h3", null, "Laboratory request failed"), el("p", "muted-note", message));
  return box;
}

// --- requests --------------------------------------------------------------------------------------------------

async function run(ctx, root, request) {
  if (state.busy) return;
  state.busy = true;
  const host = root.querySelector(".lab-result-host");
  if (host) host.replaceChildren(el("p", "muted-note", "Calculating on the server…"));
  try {
    const evaluation = await ctx.onCalculate(request);
    state.results.set(request.operation, { evaluation });
    // A demonstration shows its input in the form, so the operator can modify it deliberately.
    if (request.demonstration && evaluation.input && typeof evaluation.input === "object") {
      state.drafts.set(request.operation, Object.fromEntries(Object.entries(evaluation.input).map(([k, v]) => [k, draftTextFor(v)])));
    }
  } catch (err) {
    state.results.set(request.operation, {
      error: err && err.message ? err.message : "The laboratory request failed.",
    });
  }
  state.busy = false;
  renderLaboratoryBody(root, ctx);
}

// --- view ------------------------------------------------------------------------------------------------------

/**
 * Render the laboratory below the Cognition header and tabs.
 *
 * The laboratory owns one root element. Every re-render it triggers itself (operation change, result
 * arrival, reset) rebuilds only that root, so the workspace header and tabs stay in place.
 *
 * ctx: { data, onCalculate(request) } where `data.mathematics.statistical` is the declarative catalogue.
 */
export function renderLaboratory(container, ctx) {
  const root = el("div", "cognition-lab");
  container.appendChild(root);
  renderLaboratoryBody(root, ctx);
}

function renderLaboratoryBody(root, ctx) {
  root.replaceChildren();

  const catalogue = ctx.data ? ctx.data.mathematics.statistical : null;
  if (!catalogue || catalogue.registry !== "available") {
    root.appendChild(
      emptyBox(
        "Statistical mathematics unavailable",
        "No heuristic registry with statistical operations is configured for this server, so the laboratory has nothing to evaluate.",
      ),
    );
    return;
  }
  const entries = catalogue.entries;
  if (entries.length === 0) {
    root.appendChild(emptyBox("No statistical operation registered", "The registry holds no experimental statistical operation."));
    return;
  }
  const selected = entries.find((entry) => entry.operationId === state.operationId) ?? entries[0];
  state.operationId = selected.operationId;
  const draft = draftOf(selected.operationId);

  root.appendChild(
    el(
      "p",
      "muted-note",
      "Experimental mathematics only. Every value comes from parameters supplied here or from a labelled synthetic demonstration. " +
        "The server computes the registered operation and returns the result to this workspace; nothing is stored, and no result becomes a " +
        "mission assessment, an evidence state or an operational confidence score.",
    ),
  );

  const familyLabel = (catalogue.families.find((family) => family.id === selected.family) ?? {}).label ?? selected.family;

  const operationPanel = panel("Operation");
  const select = el("select", "select-control");
  select.setAttribute("aria-label", "Laboratory operation");
  for (const family of catalogue.families) {
    const members = entries.filter((entry) => entry.family === family.id);
    if (members.length === 0) continue;
    const group = el("optgroup");
    group.label = family.label;
    for (const member of members) {
      group.appendChild(new Option(`${member.title} (${member.operationId})`, member.operationId));
    }
    select.appendChild(group);
  }
  select.value = selected.operationId;
  select.addEventListener("change", () => {
    state.operationId = select.value;
    renderLaboratoryBody(root, ctx);
  });
  operationPanel.appendChild(select);

  const facts = el("div", "kv-grid");
  facts.append(
    makeRow("Operation ID", selected.operationId, true),
    makeRow("Version", selected.version, true),
    makeRow("Family", familyLabel),
    makeRow("Mathematical purpose", selected.purpose),
    makeRow("Formula", selected.formula),
    makeRow("Input", selected.inputLabel),
    makeRow("Output unit", selected.output.unit, true),
    makeRow("Output scale", selected.output.scaleDescription),
    makeRow("Algorithm category", "probabilistic"),
    makeRow("Evaluation mode", "experimental-probabilistic"),
  );
  operationPanel.appendChild(facts);
  operationPanel.appendChild(labeledList("Numerical boundaries", selected.numericalBoundaries, "None declared."));
  operationPanel.appendChild(labeledList("Assumptions", selected.assumptions, "None declared."));
  operationPanel.appendChild(labeledList("Applicability conditions", selected.applicabilityConditions, "None declared."));
  operationPanel.appendChild(labeledList("Known limitations", selected.limitations, "None declared."));
  root.appendChild(operationPanel);

  const inputPanel = panel("Experimental input");
  const fields = el("div", "lab-fields");
  for (const field of selected.fields) {
    fields.appendChild(buildField(field, draft, (name, text) => {
      draft[name] = text;
    }));
  }
  inputPanel.appendChild(fields);
  const errorList = el("ul", "gap-list lab-error");
  errorList.setAttribute("aria-live", "polite");
  inputPanel.appendChild(errorList);

  const buttons = el("div", "view-actions");
  buttons.append(
    makeBtn("Run synthetic demonstration", "primary", null, () =>
      void run(ctx, root, { operation: selected.operationId, version: selected.version, demonstration: true }),
    ),
    makeBtn("Calculate supplied input", "primary", null, () => {
      const parsed = parseDraft(selected, draft);
      showErrors(errorList, parsed.ok ? [] : parsed.errors);
      if (parsed.ok) void run(ctx, root, { operation: selected.operationId, version: selected.version, input: parsed.input });
    }),
    makeBtn("Reset input", "ghost", null, () => {
      state.drafts.delete(selected.operationId);
      renderLaboratoryBody(root, ctx);
    }),
  );
  inputPanel.appendChild(buttons);
  inputPanel.appendChild(
    el("p", "form-note", "Blank fields are not sent: the server reports them as missing observations. Nothing is defaulted, clamped or substituted here."),
  );
  root.appendChild(inputPanel);

  const host = el("div", "lab-result-host");
  const held = state.results.get(selected.operationId);
  if (held) host.appendChild(held.error ? errorBox(held.error) : buildResult(held.evaluation));
  root.appendChild(host);
}
