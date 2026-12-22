import {mountLearning} from "./learning.js";
// Cognition hypotheses and learning views: persistent investigative knowledge (M3.2B).
//
// These views render the authorized persisted records of the knowledge ledger — hypotheses, immutable
// assessment revisions, hypothesis relationships, prediction targets, immutable prediction records and
// operator-declared verified outcomes with their correction history — exactly as the read model reports
// them. An absent record renders as absent, an evidence state is never presented as a probability, a stored
// prediction is never presented as learned or calibrated, and the Learning dashboard projects a separate statistical comparison.
//
// The entry form is the authorized operator workflow: it sends one typed action per submission to the local
// knowledge route, where CHANDRA validates the built records and MONOLITH persists them atomically or
// nothing at all. Drafts and notices live in page memory only. No storage API, no inline HTML, no external
// origin, no route string (the application shell owns the route).

import { makePill, makeRow } from "/inspector.js";
import { makeBtn } from "/views.js";

const LIFECYCLE_TEXT = {
  proposed: "Proposed — stated, not yet assessed.",
  "under-assessment": "Under assessment — a revision has been recorded; review is open.",
  reviewed: "Reviewed — assessment is complete. This does not establish that the proposition is true.",
  retired: "Retired — no longer carried forward. This does not establish that the proposition is false.",
  superseded: "Superseded — replaced by a later proposition or revision.",
  "not-recorded": "No lifecycle recorded: the hypothesis has no assessment revision that states one.",
};

const LIFECYCLE_TONES = {
  proposed: "neutral",
  "under-assessment": "neutral",
  reviewed: "neutral",
  retired: "muted",
  superseded: "muted",
  "not-recorded": "muted",
};

const EVIDENCE_STATE_TEXT = {
  unknown: "Evidence state: unknown. Neither supporting nor contradicting observations were recorded; this is not evidence of absence.",
  supported: "Evidence state: supported. Supporting observations and no contradicting ones were recorded. Not a probability.",
  contradicted: "Evidence state: contradicted. Contradicting observations and no supporting ones were recorded. Not a probability.",
  conflict: "Evidence state: conflict. Both supporting and contradicting observations were recorded; both dimensions are preserved.",
};

const EVIDENCE_STATE_TONES = {
  unknown: "muted",
  supported: "neutral",
  contradicted: "neutral",
  conflict: "warning",
};

const RELATION_TEXT = {
  alternative: "alternative explanation",
  competing: "competing explanation",
  related: "related proposition",
  supersedes: "supersedes",
};

const RELATION_NOTE =
  "Relationships are explicit, directional and operator-recorded. Competing hypotheses are not assumed mutually exclusive, a set of hypotheses is not assumed exhaustive, and probabilities are never normalized across them.";

const OUTCOME_TEXT = {
  "verified-positive": "Verified positive",
  "verified-negative": "Verified negative",
  unresolved: "Unresolved — never a negative label",
  disputed: "Disputed — never a negative label",
  invalidated: "Invalidated — excluded from evaluation",
};

const OUTCOME_NOTE =
  "Outcomes are operator-declared in this build. Structural validation of an outcome record is not proof that the outcome is objectively correct. Unresolved and disputed outcomes are never converted into negative labels, and a correction never deletes the record it corrects.";

const TEMPORAL_TEXT = {
  prospective: "Prospective — recorded as preceding access to the verified outcome. A timestamp alone does not exclude data leakage.",
  retrospective: "Retrospective — recorded as an analytical prediction. Legitimate for research, excluded from prospective scoring.",
  unknown: "Unknown temporal integrity — excluded from prospective scoring.",
};

const EXCLUSION_TEXT = {
  "retrospective-prediction": "The prediction is retrospective.",
  "temporal-integrity-unknown": "Temporal integrity is unknown.",
  "outcome-not-recorded": "No outcome is recorded for the target.",
  "outcome-not-later-than-prediction": "The effective outcome is not recorded later than the prediction.",
  "outcome-correction-ambiguous": "The outcome correction chain is ambiguous.",
  "outcome-unresolved": "The effective outcome is unresolved.",
  "outcome-disputed": "The effective outcome is disputed.",
  "outcome-invalidated": "The effective outcome was invalidated.",
};

const ALL_RECORD_TYPES = ["hypothesis", "assessment", "relationship", "target", "prediction", "outcome"];
const LEARNING_RECORD_TYPES = ["target", "prediction", "outcome"];

const NUMBER_PATTERN = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

// Page-lifetime state. Every re-render rebuilds the DOM from it; nothing is written to browser storage.
const state = {
  draft: {},
  busy: false,
  notice: null,
  errors: null,
};

let currentEntry=null;
function rerender(){
  if(currentEntry?.host.isConnected)currentEntry.draw();
}
function resetEntry(missionId,entryType){
  state.draft={missionId,entryType};
  state.notice=null;
  state.errors=null;
}
function mountEntry(container,ctx,inspection,types){
  const host=el("div","knowledge-entry");
  const key=JSON.stringify([inspection.focusMissionId,types]);
  if(currentEntry?.key!==key)resetEntry(inspection.focusMissionId??"",types[0]);
  function draw(){
    const entry=entryPanel(ctx,inspection,types);
    entryStatus(entry);
    const actions=el("div","view-actions");
    const save=makeBtn(state.busy?"Recording…":"Record","primary",null,()=>void submit(ctx,inspection,types));
    save.disabled=state.busy||!inspection.missions.length;
    actions.appendChild(save);
    entry.appendChild(actions);
    host.replaceChildren(entry);
    for(const input of host.querySelectorAll("input,textarea,select"))input.disabled=state.busy;
  }
  currentEntry={host,key,draw};
  container.append(host);
  draw();
}

// --- small DOM helpers, kept local so that this module and cognition.js do not import each other ----------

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

function emptyBox(title, notes) {
  const box = el("div", "panel-box empty-box");
  box.appendChild(el("h3", null, title));
  for (const note of notes) box.appendChild(el("p", "muted-note", note));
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

function metricStrip(cards) {
  const strip = el("div", "metric-strip");
  for (const card of cards) {
    const node = el("div", "metric-card");
    node.append(el("div", "metric-label", card.label), el("div", "metric-value mono", card.value));
    if (card.note) node.appendChild(el("div", "metric-label", card.note));
    strip.appendChild(node);
  }
  return strip;
}

function compactEvent(headParts, lines) {
  const item = el("div", "compact-event");
  const head = el("div", "compact-event-head");
  for (const part of headParts) {
    if (typeof part === "string") head.appendChild(el("span", null, part));
    else head.appendChild(part);
  }
  item.appendChild(head);
  for (const line of lines) item.appendChild(el("p", "compact-event-msg", line));
  return item;
}

/** Full-precision decimal text for a finite number; never a rounded or locale-formatted value. */
function num(value) {
  return typeof value === "number" && Number.isFinite(value) ? String(value) : "N/A";
}

function countText(count) {
  if (Array.isArray(count)) return String(count.length);
  return typeof count === "number" && Number.isFinite(count) ? String(count) : "N/A";
}

function lines(text) {
  return String(text ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

function scopeText(inspection) {
  return inspection.focusMissionId
    ? `Scope: mission ${inspection.focusMissionId}.`
    : `Scope: every mission in this database (${countText(inspection.missions.length)} inspected).`;
}

function modelVersionText(modelVersion) {
  if (!modelVersion) return "N/A";
  return `${modelVersion.modelId} v${modelVersion.version} (${modelVersion.lifecycleState})`;
}

function algorithmText(algorithm) {
  if (!algorithm) return "N/A";
  return `${algorithm.algorithmId} v${algorithm.version} (${algorithm.category})`;
}

// --- drafts --------------------------------------------------------------------------------------------------------------

function draftText(key) {
  const value = state.draft[key];
  return value === undefined || value === null ? "" : String(value);
}

function draftList(key) {
  const value = state.draft[key];
  return Array.isArray(value) ? value : [];
}

function field(labelText, control, noteText, wide) {
  const label = el("label", wide ? "field-label knowledge-field-wide" : "field-label");
  label.appendChild(el("span", null, labelText));
  control.setAttribute("aria-label",labelText);
  label.appendChild(control);
  if (noteText) label.appendChild(el("span", "form-note", noteText));
  return label;
}

function textField(labelText, key, options) {
  const settings = options ?? {};
  const multiline = settings.multiline === true;
  const control = multiline ? el("textarea", "lab-input knowledge-field-wide") : el("input", "lab-input");
  if (!multiline) control.type = "text";
  control.value = draftText(key);
  control.setAttribute("autocomplete", "off");
  control.setAttribute("spellcheck", "false");
  if (settings.placeholder) control.placeholder = settings.placeholder;
  if (settings.required) control.setAttribute("aria-required", "true");
  control.addEventListener("input", () => {
    state.draft[key] = control.value;
  });
  return field(labelText, control, settings.note, multiline || settings.wide === true);
}

function selectField(labelText, key, options, options_) {
  const settings = options_ ?? {};
  const multiple = settings.multiple === true;
  const control = el("select", multiple ? "select-control knowledge-multi" : "select-control");
  if (multiple) control.multiple = true;
  if (settings.optional && !multiple) control.appendChild(new Option("(none)", ""));
  for (const option of options) control.appendChild(new Option(option.text, option.value));
  if (multiple) {
    const selected = draftList(key);
    for (const option of control.options) option.selected = selected.includes(option.value);
    control.addEventListener("change", () => {
      state.draft[key] = Array.from(control.selectedOptions).map((option) => option.value);
    });
  } else {
    const current = draftText(key);
    const known = Array.from(control.options).some((option) => option.value === current);
    control.value = known ? current : "";
    if (control.selectedIndex < 0) control.selectedIndex = 0;
    // The control visibly shows one option; what is shown is what will be submitted. Without this a
    // single-option list (one hypothesis, one target) could never be selected, because choosing the
    // already-selected option fires no change event.
    if (!known) state.draft[key] = control.value;
    control.addEventListener("change", () => {
      state.draft[key] = control.value;
    });
  }
  if (settings.required) control.setAttribute("aria-required", "true");
  const onSelect = settings.onSelect;
  if (onSelect) {
    control.addEventListener("change", () => {
      onSelect(multiple ? draftList(key) : control.value);
    });
  }
  return field(labelText, control, settings.note, settings.wide === true);
}

// --- entry form ----------------------------------------------------------------------------------------------------------

const EVIDENCE_SELECTION_NOTE =
  "Evidence is cited from the mission's stored evidence and linked to the knowledge session; each citation resolves to the whole artifact (json-pointer). Cited evidence must also be linked to the session, which the request does on your behalf.";

const ALGORITHM_CATEGORIES = ["measurement", "normalizer", "heuristic", "symbolic", "probabilistic", "calibration", "graph", "automata", "other"];

function missionOf(inspection, missionId) {
  return inspection.missions.find((mission) => mission.missionId === missionId) ?? null;
}

function hypothesisOptions(inspection) {
  return inspection.hypotheses.map((hypothesis) => ({ value: hypothesis.hypothesisId, text: hypothesis.statement }));
}

function targetOptions(inspection) {
  return inspection.targets.map((target) => ({ value: target.targetId, text: target.eventDefinition }));
}

function revisionOptions(inspection) {
  const options = [];
  for (const hypothesis of inspection.hypotheses) {
    for (const revision of hypothesis.revisions) {
      options.push({ value: revision.revisionId, text: `${hypothesis.statement} — revision ${revision.revisionNumber}` });
    }
  }
  return options;
}

function evidenceOptions(inspection, missionId) {
  const mission = missionOf(inspection, missionId);
  return (mission ? mission.evidence : []).map((record) => ({
    value: record.evidenceId,
    text: `${record.evidenceId} (${record.artifactKind}, ${countText(record.byteLength)} bytes)`,
  }));
}

function effectiveOutcomeOptions(inspection, targetId) {
  const target = inspection.targets.find((candidate) => candidate.targetId === targetId);
  if (!target || !target.outcome || target.outcomeAmbiguous) return [];
  const outcome = target.outcome;
  return [{ value: outcome.outcomeId, text: `${outcome.outcomeId} — ${OUTCOME_TEXT[outcome.outcomeStatus] ?? outcome.outcomeStatus}` }];
}

/**
 * Converts the typed draft into one knowledge request.
 * Returns { ok: true, request } or { ok: false, errors: [message] }. Nothing is defaulted silently: blank
 * optional fields are omitted so the server sees exactly what the operator typed.
 */
function buildRequest(inspection, allowedTypes) {
  const errors = [];
  const types = inspection.entry.recordTypes.filter((type) => allowedTypes.includes(type.id));
  const recordType = types.find((type) => type.id === draftText("entryType")) ?? types[0];
  if (!recordType) return { ok: false, errors: ["No record type can be entered in this view."] };

  const missionId = draftText("missionId").trim();
  const operatorId = draftText("operatorId").trim();
  const questionId = draftText("questionId").trim();
  if (missionId === "") errors.push("Choose a mission.");
  if (operatorId === "") errors.push("An operator id is required.");
  if (questionId === "") errors.push("A question id is required.");

  const family = draftText("missionFamily").trim();
  const mission = missionOf(inspection, missionId);
  if (recordType.requiresMissionFamily && family === "" && mission && !mission.missionFamily) {
    errors.push("Choose a mission family: the mission has none and this record type requires one.");
  }

  const text = (key, label, required) => {
    const value = draftText(key).trim();
    if (value === "" && required) errors.push(`${label} is required.`);
    return value;
  };
  const list = (key) => lines(draftText(key));
  const selection = (key, label, required) => {
    const value = draftText(key).trim();
    if (value === "" && required) errors.push(`${label} is required.`);
    return value;
  };
  const decimal = (key, label) => {
    const raw = draftText(key).trim();
    if (raw === "") {
      errors.push(`${label} is required.`);
      return null;
    }
    if (!NUMBER_PATTERN.test(raw)) {
      errors.push(`${label} must be a decimal number.`);
      return null;
    }
    return Number(raw);
  };
  const probability = (key, label) => {
    const value = decimal(key, label);
    if (value !== null && (value < 0 || value > 1)) {
      errors.push(`${label} must lie between 0 and 1.`);
      return null;
    }
    return value;
  };
  const optionalList = (action, key) => {
    const value = list(key);
    if (value.length > 0) action[key] = value;
  };

  const evidenceIds = new Set();
  const action = { type: recordType.id };

  switch (recordType.id) {
    case "hypothesis": {
      action.statement = text("statement", "A proposition statement", true);
      const domainLabel = text("domainLabel", "Domain label");
      if (domainLabel !== "") action.domainLabel = domainLabel;
      optionalList(action, "limitations");
      break;
    }
    case "assessment": {
      action.hypothesisId = selection("hypothesisId", "A hypothesis", true);
      action.lifecycle = selection("lifecycle", "A lifecycle", true);
      action.certainty = selection("certainty", "A certainty classification", true);
      action.rationale = text("rationale", "An assessment rationale", true);
      for (const key of ["supportingObservationIds", "contradictingObservationIds", "heuristicEvaluationIds", "missingPrerequisites"]) {
        optionalList(action, key);
      }
      for (const key of ["supportingEvidenceIds", "contradictingEvidenceIds"]) {
        const cited = draftList(key);
        if (cited.length > 0) {
          action[key] = cited;
          for (const id of cited) evidenceIds.add(id);
        }
      }
      optionalList(action, "limitations");
      const basis = text("probabilityBasis", "A probability basis");
      const probabilityText = draftText("probability").trim();
      if (probabilityText !== "" || basis !== "") {
        const value = probability("probability", "Probability");
        if (basis === "") errors.push("A probability needs its basis.");
        if (value !== null && basis !== "") action.probability = { value, basis };
      }
      break;
    }
    case "relationship": {
      action.fromHypothesisId = selection("fromHypothesisId", "A source hypothesis", true);
      action.relation = selection("relation", "A relation", true);
      action.toHypothesisId = selection("toHypothesisId", "A target hypothesis", true);
      action.rationale = text("rationale", "A rationale", true);
      if (action.fromHypothesisId !== "" && action.fromHypothesisId === action.toHypothesisId) {
        errors.push("A hypothesis cannot be related to itself.");
      }
      break;
    }
    case "target": {
      action.eventDefinition = text("eventDefinition", "An event definition", true);
      action.evaluationPopulation = text("evaluationPopulation", "An evaluation population", true);
      action.verificationCriteria = text("verificationCriteria", "Verification criteria", true);
      action.temporalConditions = text("temporalConditions", "Temporal conditions", true);
      const hypothesisId = selection("targetHypothesisId", "A hypothesis");
      if (hypothesisId !== "") action.hypothesisId = hypothesisId;
      optionalList(action, "limitations");
      break;
    }
    case "prediction": {
      action.targetId = selection("targetId", "A prediction target", true);
      action.probability = probability("probability", "Probability");
      action.probabilityBasis = text("probabilityBasis", "A probability basis", true);
      action.temporalMode = selection("temporalMode", "A temporal mode", true);
      action.temporalBasis = text("temporalBasis", "A temporal-integrity basis", true);
      optionalList(action, "assumptions");
      const cited = draftList("evidenceIds");
      if (cited.length > 0) {
        action.evidenceIds = cited;
        for (const id of cited) evidenceIds.add(id);
      }
      const hypothesisId = selection("predictionHypothesisId", "A hypothesis");
      if (hypothesisId !== "") action.hypothesisId = hypothesisId;
      const revisionId = selection("assessmentRevisionId", "An assessment revision");
      if (revisionId !== "") action.assessmentRevisionId = revisionId;
      const algorithmId = text("algorithmId", "An algorithm id");
      const algorithmVersion = text("algorithmVersion", "An algorithm version");
      const algorithmCategory = selection("algorithmCategory", "An algorithm category");
      if (algorithmId !== "" || algorithmVersion !== "" || algorithmCategory !== "") {
        if (algorithmId === "" || algorithmVersion === "" || algorithmCategory === "") {
          errors.push("A statistical algorithm needs its id, version and category together; leave all three blank for an operator judgment.");
        } else {
          action.algorithm = { algorithmId, version: algorithmVersion, category: algorithmCategory };
        }
      }
      break;
    }
    case "outcome": {
      action.targetId = selection("targetId", "A prediction target", true);
      action.outcomeStatus = selection("outcomeStatus", "An outcome status", true);
      action.verificationSource = selection("verificationSource", "A verification source", true);
      action.verificationMethod = text("verificationMethod", "A verification method", true);
      const verifiedBy = text("verifiedBy", "A verifier");
      if (verifiedBy !== "") action.verifiedBy = verifiedBy;
      const notes = text("notes", "Notes");
      if (notes !== "") action.notes = notes;
      const observedAt = text("observedAt", "Observed at");
      action.observedAt = observedAt === "" ? null : observedAt;
      optionalList(action, "limitations");
      const cited = draftList("evidenceIds");
      if (cited.length > 0) {
        action.evidenceIds = cited;
        for (const id of cited) evidenceIds.add(id);
      }
      const previousOutcomeId = selection("correctionPrevious", "The outcome to correct");
      if (previousOutcomeId !== "") {
        action.correction = { previousOutcomeId, reason: text("correctionReason", "A correction reason", true) };
      } else {
        action.correction = null;
      }
      break;
    }
    default:
      errors.push("Unknown record type.");
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    request: {
      missionId,
      operatorId,
      questionId,
      missionFamily: family === "" ? null : family,
      locatorSyntax: "json-pointer",
      evidence: Array.from(evidenceIds).map((evidenceId) => ({ evidenceId })),
      actions: [action],
    },
  };
}

function noticeText(result) {
  const reasoning = result && result.reasoning ? result.reasoning : { recorded: 0, alreadyRecorded: 0 };
  const knowledge = result && result.knowledge ? result.knowledge : { recorded: 0, alreadyRecorded: 0 };
  return (
    `Recorded in knowledge session ${result ? result.runId : "N/A"}: ${countText(reasoning.recorded)} hypothesis or revision record(s), ` +
    `${countText(knowledge.recorded)} ledger record(s). Identical resubmissions ignored: ${countText(reasoning.alreadyRecorded + knowledge.alreadyRecorded)}. ` +
    "Stored records are immutable; a changed assessment is a new revision."
  );
}

function errorTexts(err) {
  const texts = [];
  if (err && err.message) texts.push(err.message);
  const payload = err && err.payload && typeof err.payload === "object" ? err.payload : null;
  if (payload && Array.isArray(payload.issues)) {
    for (const issue of payload.issues) {
      if (issue && typeof issue === "object") texts.push(`${issue.code}: ${issue.message}`);
    }
  }
  if (payload && typeof payload.runId === "string") texts.push(`The rejected knowledge session ${payload.runId} stored no record and keeps the denied audit.`);
  if (texts.length === 0) texts.push("The knowledge request failed.");
  return texts;
}

async function submit(ctx, inspection, allowedTypes) {
  if(state.busy)return;
  const before=state.draft;
  const built = buildRequest(inspection, allowedTypes);
  if (!built.ok) {
    state.errors = built.errors;
    state.notice = null;
    rerender();
    return;
  }
  state.busy = true;
  state.errors = null;
  state.notice = null;
  rerender();
  try {
    const result = await ctx.onRecord(built.request);
    if(state.draft===before){
      resetEntry(before.missionId,before.entryType);
      state.notice=noticeText(result);
    }
  } catch (err) {
    if(state.draft===before)state.errors = errorTexts(err);
  }
  state.busy = false;
  ctx.onRefresh();
}

function entryPanel(ctx, inspection, allowedTypes) {
  const catalogue = inspection.entry;
  const types = catalogue.recordTypes.filter((type) => allowedTypes.includes(type.id));
  if (!types.some((type) => type.id === draftText("entryType"))) state.draft.entryType = types.length > 0 ? types[0].id : null;
  const recordType = types.find((type) => type.id === draftText("entryType")) ?? null;

  const box = panel("Record knowledge through the authorized workflow");
  box.appendChild(el("p", "muted-note", catalogue.note));
  box.appendChild(el("p", "muted-note", EVIDENCE_SELECTION_NOTE));
  if (inspection.missions.length === 0) {
    box.appendChild(el("p", "muted-note", "No mission exists in this scope, so no record can be entered. Create a mission first."));
    return box;
  }
  if (draftText("missionId") === "" || !missionOf(inspection, draftText("missionId"))) {
    resetEntry(inspection.focusMissionId ?? inspection.missions[0].missionId,recordType?.id);
  }
  const missionId = draftText("missionId");

  const grid = el("div", "lab-fields knowledge-form");
  grid.appendChild(
    selectField("Mission", "missionId", inspection.missions.map((mission) => ({ value: mission.missionId, text: mission.missionId })), {
      required: true,
      onSelect: mission=>{resetEntry(mission,draftText("entryType"));rerender();},
    }),
  );
  grid.appendChild(
    selectField(
      "Record type",
      "entryType",
      types.map((type) => ({ value: type.id, text: type.label })),
      { required: true, onSelect: type=>{resetEntry(missionId,type);rerender();} },
    ),
  );
  grid.appendChild(textField("Operator id", "operatorId", { required: true, placeholder: "who is recording this" }));
  grid.appendChild(textField("Question id", "questionId", { required: true, placeholder: "the investigative question" }));
  grid.appendChild(
    selectField(
      "Mission family",
      "missionFamily",
      catalogue.missionFamilies.map((family) => ({ value: family, text: family })),
      {
        optional: true,
        note:
          recordType !== null && recordType.requiresMissionFamily
            ? "Required for this record type when the mission itself has no family."
            : "Blank uses the mission's own family.",
      },
    ),
  );
  box.appendChild(grid);
  if (recordType === null) return box;

  const specific = el("div", "lab-fields knowledge-form");
  specific.appendChild(el("h4", "inspector-subhead knowledge-field-wide", recordType.label));
  inspection={...inspection,hypotheses:inspection.hypotheses.filter(h=>h.missionId===missionId),
    targets:inspection.targets.filter(t=>t.missionId===missionId)};
  const hypotheses = hypothesisOptions(inspection);
  const targets = targetOptions(inspection);
  const evidence = evidenceOptions(inspection, missionId);
  const noHypothesisNote = hypotheses.length === 0 ? "No hypothesis is persisted in this scope; record the hypothesis first." : null;
  const noTargetNote = targets.length === 0 ? "No prediction target is persisted in this scope; record the target first." : null;
  const noEvidenceNote = evidence.length === 0 ? "This mission has no stored evidence to cite." : null;

  switch (recordType.id) {
    case "hypothesis": {
      specific.appendChild(textField("Proposition", "statement", { multiline: true, required: true, note: "The proposition is fixed once recorded; a materially different proposition is a new hypothesis." }));
      specific.appendChild(textField("Domain label", "domainLabel", { note: "Optional." }));
      specific.appendChild(textField("Limitations", "limitations", { multiline: true, note: "One per line." }));
      break;
    }
    case "assessment": {
      specific.appendChild(selectField("Hypothesis", "hypothesisId", hypotheses, { required: true, note: noHypothesisNote }));
      specific.appendChild(
        selectField(
          "Lifecycle",
          "lifecycle",
          catalogue.lifecycles.map((lifecycle) => ({ value: lifecycle, text: lifecycle })),
          { required: true, note: "Lifecycle is not evidence state and not probability: reviewed does not mean true, retired does not mean false." },
        ),
      );
      specific.appendChild(
        selectField("Certainty", "certainty", catalogue.certainties.map((certainty) => ({ value: certainty, text: certainty })), { required: true }),
      );
      specific.appendChild(textField("Assessment rationale", "rationale", { multiline: true, required: true }));
      specific.appendChild(textField("Supporting observation ids", "supportingObservationIds", { multiline: true, note: "One id per line." }));
      specific.appendChild(textField("Contradicting observation ids", "contradictingObservationIds", { multiline: true, note: "One id per line. Support and contradiction are both preserved; conflict is never resolved by counting." }));
      specific.appendChild(textField("Heuristic evaluation ids", "heuristicEvaluationIds", { multiline: true, note: "One id per line." }));
      specific.appendChild(selectField("Supporting evidence", "supportingEvidenceIds", evidence, { multiple: true, wide: true, note: noEvidenceNote }));
      specific.appendChild(selectField("Contradicting evidence", "contradictingEvidenceIds", evidence, { multiple: true, wide: true, note: noEvidenceNote }));
      specific.appendChild(textField("Missing prerequisites", "missingPrerequisites", { multiline: true, note: "One per line." }));
      specific.appendChild(textField("Probability", "probability", { note: "Blank = qualitative assessment. A probability is an operator-supplied experimental judgment: uncalibrated." }));
      specific.appendChild(textField("Probability basis", "probabilityBasis", { wide: true, note: "Required when a probability is given." }));
      specific.appendChild(textField("Limitations", "limitations", { multiline: true, note: "One per line." }));
      break;
    }
    case "relationship": {
      specific.appendChild(selectField("From hypothesis", "fromHypothesisId", hypotheses, { required: true, note: noHypothesisNote }));
      specific.appendChild(
        selectField(
          "Relation",
          "relation",
          catalogue.relationKinds.map((relation) => ({ value: relation, text: RELATION_TEXT[relation] })),
          { required: true, note: RELATION_NOTE },
        ),
      );
      specific.appendChild(selectField("To hypothesis", "toHypothesisId", hypotheses, { required: true, note: noHypothesisNote }));
      specific.appendChild(textField("Rationale", "rationale", { multiline: true, required: true }));
      break;
    }
    case "target": {
      specific.appendChild(textField("Event or outcome definition", "eventDefinition", { multiline: true, required: true, note: "The outcome must be independently verifiable." }));
      specific.appendChild(textField("Evaluation population or scope", "evaluationPopulation", { multiline: true, required: true }));
      specific.appendChild(textField("Verification criteria", "verificationCriteria", { multiline: true, required: true }));
      specific.appendChild(textField("Temporal conditions", "temporalConditions", { required: true, wide: true }));
      specific.appendChild(selectField("Associated hypothesis", "targetHypothesisId", hypotheses, { optional: true }));
      specific.appendChild(textField("Limitations", "limitations", { multiline: true, note: "One per line." }));
      break;
    }
    case "prediction": {
      specific.appendChild(selectField("Prediction target", "targetId", targets, { required: true, note: noTargetNote }));
      specific.appendChild(textField("Probability", "probability", { required: true, note: "The original predicted probability; immutable once recorded." }));
      specific.appendChild(textField("Probability basis", "probabilityBasis", { required: true, wide: true, note: "Operator-supplied experimental input in this build; never calibrated." }));
      specific.appendChild(
        selectField(
          "Temporal mode",
          "temporalMode",
          catalogue.temporalModes.map((mode) => ({ value: mode, text: mode })),
          { required: true, note: `${TEMPORAL_TEXT.prospective} ${TEMPORAL_TEXT.retrospective} ${TEMPORAL_TEXT.unknown}` },
        ),
      );
      specific.appendChild(textField("Temporal-integrity basis", "temporalBasis", { required: true, wide: true, note: "A timestamp alone does not establish absence of data leakage." }));
      specific.appendChild(textField("Assumptions", "assumptions", { multiline: true, note: "One per line." }));
      specific.appendChild(selectField("Evidence available at prediction", "evidenceIds", evidence, { multiple: true, wide: true, note: noEvidenceNote }));
      specific.appendChild(selectField("Hypothesis", "predictionHypothesisId", hypotheses, { optional: true }));
      specific.appendChild(selectField("Assessment revision", "assessmentRevisionId", revisionOptions(inspection), { optional: true }));
      specific.appendChild(textField("Algorithm id", "algorithmId", { note: "Optional. Blank names an operator judgment." }));
      specific.appendChild(textField("Algorithm version", "algorithmVersion"));
      specific.appendChild(
        selectField(
          "Algorithm category",
          "algorithmCategory",
          ALGORITHM_CATEGORIES.map((category) => ({ value: category, text: category })),
          { optional: true },
        ),
      );
      break;
    }
    case "outcome": {
      specific.appendChild(
        selectField("Prediction target", "targetId", targets, {
          required: true,
          note: noTargetNote,
          // The correctable outcome belongs to the chosen target, so the list below follows this choice.
          onSelect: targetId=>{resetEntry(missionId,"outcome");state.draft.targetId=targetId;rerender();},
        }),
      );
      specific.appendChild(
        selectField(
          "Outcome status",
          "outcomeStatus",
          catalogue.outcomeStatuses.map((status) => ({ value: status, text: OUTCOME_TEXT[status] ?? status })),
          { required: true, note: OUTCOME_NOTE },
        ),
      );
      specific.appendChild(
        selectField(
          "Verification source",
          "verificationSource",
          catalogue.verificationSources.map((source) => ({ value: source, text: source })),
          { required: true },
        ),
      );
      specific.appendChild(textField("Verification method", "verificationMethod", { required: true, wide: true }));
      specific.appendChild(textField("Verified by", "verifiedBy", { note: "Blank uses the operator id." }));
      specific.appendChild(textField("Observed at", "observedAt", { note: "ISO 8601 timestamp or blank." }));
      specific.appendChild(
        selectField("Verification evidence", "evidenceIds", evidence, {
          multiple: true,
          wide: true,
          note: `Verified positive and negative outcomes need at least one verification evidence record.${noEvidenceNote ? ` ${noEvidenceNote}` : ""}`,
        }),
      );
      specific.appendChild(textField("Notes", "notes", { multiline: true }));
      specific.appendChild(textField("Limitations", "limitations", { multiline: true, note: "One per line." }));
      specific.appendChild(
        selectField("Corrects outcome", "correctionPrevious", effectiveOutcomeOptions(inspection, draftText("targetId")), {
          optional: true,
          wide: true,
          note: "Required when the target already has an outcome: a further outcome must correct the current effective one. A correction preserves the original record and names this one as its replacement; leave blank only for a target's first outcome.",
        }),
      );
      specific.appendChild(textField("Correction reason", "correctionReason", { wide: true, note: "Required when correcting an outcome." }));
      break;
    }
    default:
      break;
  }
  box.appendChild(specific);
  return box;
}

// --- rendering -----------------------------------------------------------------------------------------------------------

function probabilityBlock(probability) {
  const block = el("div");
  if (probability.available) {
    const grid = el("div", "kv-grid");
    grid.appendChild(makeRow("Probability", num(probability.value), true));
    grid.appendChild(makeRow("Mode", probability.mode));
    grid.appendChild(makeRow("Calibrated", probability.calibrated ? "yes" : "no — uncalibrated"));
    grid.appendChild(makeRow("Model version", modelVersionText(probability.modelVersion)));
    grid.appendChild(
      makeRow("Parameter provenance", probability.provenanceKind === null ? "not recorded" : `${probability.provenanceKind} (${probability.provenanceSource ?? "no source"})`),
    );
    grid.appendChild(makeRow("Parameter provenance record", probability.parameterProvenance, true));
    block.appendChild(grid);
    block.appendChild(el("p", "muted-note", probability.note));
  } else {
    const level = probability.qualitativeLevel ? `, ${probability.qualitativeLevel}` : "";
    block.appendChild(el("p", "muted-note", `No probability is available (${probability.mode}${level}). ${probability.note}`));
  }
  return block;
}

function observationItems(observations) {
  return observations.map((observation) => {
    const value =
      observation.observedValue === null || observation.observedValue === undefined
        ? ""
        : ` = ${typeof observation.observedValue === "number" ? num(observation.observedValue) : String(observation.observedValue)}${observation.unit ? ` ${observation.unit}` : ""}`;
    return `${observation.statement}${value} (${observation.observationId})`;
  });
}

function revisionHistory(revisions) {
  const block = el("div");
  block.appendChild(el("h4", "inspector-subhead", "Assessment revisions (immutable history)"));
  if (revisions.length === 0) {
    block.appendChild(el("p", "muted-note", "No assessment revision is recorded; the current assessment is the creation state."));
    return block;
  }
  for (const revision of revisions) {
    const head = [
      `Revision ${revision.revisionNumber}`,
      makePill(LIFECYCLE_TEXT[revision.lifecycle].split(" — ")[0], LIFECYCLE_TONES[revision.lifecycle]),
      makePill(revision.certainty, "neutral"),
      makePill(`evidence ${revision.evidenceState.state}`, EVIDENCE_STATE_TONES[revision.evidenceState.state] ?? "muted"),
    ];
    const detail = [
      `${revision.recordedAt} · run ${revision.runId}${revision.previousRevisionId ? ` · revises ${revision.previousRevisionId}` : " · first revision"}`,
      revision.rationale,
      `Supporting observations: ${revision.supportingObservationIds.length === 0 ? "none recorded" : revision.supportingObservationIds.join(", ")}`,
      `Contradicting observations: ${revision.contradictingObservationIds.length === 0 ? "none recorded" : revision.contradictingObservationIds.join(", ")}`,
    ];
    if (revision.supportingEvidenceIds.length > 0) detail.push(`Supporting evidence: ${revision.supportingEvidenceIds.join(", ")}`);
    if (revision.contradictingEvidenceIds.length > 0) detail.push(`Contradicting evidence: ${revision.contradictingEvidenceIds.join(", ")}`);
    if (revision.heuristicEvaluationIds.length > 0) detail.push(`Heuristic evaluations: ${revision.heuristicEvaluationIds.join(", ")}`);
    detail.push(revision.probability.available ? `Probability ${num(revision.probability.value)} (${revision.probability.mode}, uncalibrated).` : "No probability recorded.");
    if (revision.limitations.length > 0) detail.push(`Limitations: ${revision.limitations.join(" ")}`);
    block.appendChild(compactEvent(head, detail));
  }
  return block;
}

function hypothesisPanel(hypothesis) {
  const box = panel(hypothesis.statement);
  const pills = el("div", "badge-group");
  pills.append(
    makePill(LIFECYCLE_TEXT[hypothesis.lifecycle].split(" — ")[0], LIFECYCLE_TONES[hypothesis.lifecycle]),
    makePill(`evidence ${hypothesis.evidenceState.state}`, EVIDENCE_STATE_TONES[hypothesis.evidenceState.state] ?? "muted"),
    makePill(hypothesis.probability.available ? "probability recorded — uncalibrated" : "no probability", hypothesis.probability.available ? "warning" : "muted"),
  );
  box.appendChild(pills);
  const grid = el("div", "kv-grid");
  grid.appendChild(makeRow("Hypothesis", hypothesis.hypothesisId, true));
  grid.appendChild(makeRow("Mission", `${hypothesis.missionId} (${hypothesis.missionFamily ?? "no family"})`));
  grid.appendChild(makeRow("Domain", hypothesis.domainLabel ?? hypothesis.domainId));
  grid.appendChild(makeRow("Question", hypothesis.questionId, true));
  grid.appendChild(makeRow("Created", `${hypothesis.createdAt} · run ${hypothesis.createdRunId}`));
  grid.appendChild(
    makeRow("Lifecycle basis", hypothesis.lifecycleBasis === "latest-revision" ? "latest assessment revision" : "no assessment revision yet"),
  );
  grid.appendChild(makeRow("Current assessment", hypothesis.currentRevisionId, true));
  grid.appendChild(makeRow("Assessment revisions", countText(hypothesis.assessmentCount)));
  box.appendChild(grid);
  box.appendChild(el("p", "muted-note", `${LIFECYCLE_TEXT[hypothesis.lifecycle]} ${EVIDENCE_STATE_TEXT[hypothesis.evidenceState.state]}`));
  box.appendChild(probabilityBlock(hypothesis.probability));
  box.appendChild(labeledList("Supporting observations", observationItems(hypothesis.supporting), "None recorded."));
  box.appendChild(labeledList("Contradicting observations", observationItems(hypothesis.contradicting), "None recorded."));
  if (hypothesis.unresolvedObservationIds.length > 0) {
    box.appendChild(
      labeledList(
        "Cited observations not persisted in this scope",
        hypothesis.unresolvedObservationIds,
        "None.",
      ),
    );
  }
  const relationshipItems = hypothesis.relationships.map((relationship) => {
    const arrow = relationship.direction === "outgoing" ? `—${RELATION_TEXT[relationship.relation]}→` : `←${RELATION_TEXT[relationship.relation]}—`;
    const other = relationship.otherStatement ?? "statement not in scope";
    return `${arrow} ${other} (${relationship.otherHypothesisId}). ${relationship.rationale} [${relationship.recordedAt}]`;
  });
  const relationships = labeledList("Related hypotheses", relationshipItems, "No relationship recorded.");
  relationships.appendChild(el("p", "muted-note", RELATION_NOTE));
  box.appendChild(relationships);
  box.appendChild(labeledList("Limitations", hypothesis.limitations, "No limitation recorded."));
  box.appendChild(revisionHistory(hypothesis.revisions));
  return box;
}

function predictionEvent(prediction) {
  const eligibility = prediction.eligibility;
  const head = [
    `p = ${num(prediction.probability)}`,
    makePill(prediction.experimental ? "experimental" : prediction.calculationMode, prediction.experimental ? "warning" : "neutral"),
    makePill(prediction.calibrated ? "calibrated" : "uncalibrated", prediction.calibrated ? "healthy" : "muted"),
    makePill(`temporal ${prediction.temporalIntegrity.mode}`, prediction.temporalIntegrity.mode === "prospective" ? "neutral" : "warning"),
  ];
  const lines_ = [
    `${prediction.predictionId} · ${prediction.recordedAt} · run ${prediction.runId}`,
    `Algorithm ${algorithmText(prediction.algorithm)} · model ${modelVersionText(prediction.modelVersion)}`,
    `Parameter provenance: ${prediction.provenanceKind ?? "not recorded"}${prediction.provenanceSource ? ` (${prediction.provenanceSource})` : ""}`,
    `Temporal basis: ${prediction.temporalIntegrity.basis}`,
    `Evidence available at prediction: ${prediction.evidenceAvailableIds.length === 0 ? "none recorded" : prediction.evidenceAvailableIds.join(", ")}`,
  ];
  if (prediction.assumptions.length > 0) lines_.push(`Assumptions: ${prediction.assumptions.join(" ")}`);
  if (prediction.hypothesisId) lines_.push(`Hypothesis ${prediction.hypothesisId}`);
  if (prediction.assessmentRevisionId) lines_.push(`Assessment revision ${prediction.assessmentRevisionId}`);
  if (eligibility.prospectiveEvaluation === "eligible") {
    lines_.push(`Ledger eligibility before checking observation dates: eligible against outcome ${eligibility.effectiveOutcomeId}.`);
  } else {
    const reasons = eligibility.exclusionReasons.map((reason) => EXCLUSION_TEXT[reason] ?? reason);
    const reasonText = reasons.length > 0 ? reasons.join(" ") : "not eligible";
    lines_.push(`Prospective evaluation: excluded — ${reasonText.endsWith(".") ? reasonText : `${reasonText}.`}`);
  }
  lines_.push(
    eligibility.retrospectiveEvaluation === "eligible"
      ? `Retrospective analysis: eligible against outcome ${eligibility.effectiveOutcomeId}.`
      : "Retrospective analysis: excluded.",
  );
  return compactEvent(head, lines_);
}

function outcomeEvent(outcome) {
  const head = [
    OUTCOME_TEXT[outcome.outcomeStatus] ?? outcome.outcomeStatus,
    makePill(outcome.verificationKind === "operator-declared" ? "operator-declared" : outcome.verificationKind, "warning"),
    makePill(outcome.verificationSource, "neutral"),
  ];
  if (outcome.effective) head.push(makePill("effective", "healthy"));
  if (outcome.correctedBy) head.push(makePill("superseded by a correction", "muted"));
  const lines_ = [
    `${outcome.outcomeId} · target ${outcome.targetId} · ${outcome.recordedAt} · run ${outcome.runId}`,
    `${outcome.verificationMethod} — verified by ${outcome.verifiedBy}${outcome.observedAt ? ` · observed ${outcome.observedAt}` : ""}`,
    `Evidence: ${outcome.evidenceIds.length === 0 ? "none recorded" : outcome.evidenceIds.join(", ")}`,
  ];
  if (outcome.notes) lines_.push(outcome.notes);
  if (outcome.correction) lines_.push(`Corrects ${outcome.correction.previousOutcomeId}: ${outcome.correction.reason}`);
  if (outcome.correctedBy) lines_.push(`Corrected by ${outcome.correctedBy}; this record is preserved and stays attributable.`);
  if (outcome.limitations.length > 0) lines_.push(`Limitations: ${outcome.limitations.join(" ")}`);
  return compactEvent(head, lines_);
}

function targetPanel(inspection, target) {
  const box = panel(`Prediction target: ${target.eventDefinition}`);
  const grid = el("div", "kv-grid");
  grid.appendChild(makeRow("Target", target.targetId, true));
  grid.appendChild(makeRow("Mission", `${target.missionId} (${target.missionFamily})`));
  grid.appendChild(makeRow("Question", target.questionId, true));
  grid.appendChild(makeRow("Domain", target.domainId));
  grid.appendChild(makeRow("Evaluation population", target.evaluationPopulation));
  grid.appendChild(makeRow("Verification criteria", target.verificationCriteria));
  grid.appendChild(makeRow("Temporal conditions", target.temporalConditions));
  grid.appendChild(
    makeRow("Hypothesis", target.hypothesisId ? `${target.hypothesisStatement ?? "statement not in scope"} (${target.hypothesisId})` : "none"),
  );
  grid.appendChild(makeRow("Recorded", `${target.recordedAt} · run ${target.runId}`));
  box.appendChild(grid);
  box.appendChild(labeledList("Limitations", target.limitations, "No limitation recorded."));

  const predictions = inspection.predictions.filter((prediction) => prediction.targetId === target.targetId);
  const predictionBlock = el("div");
  predictionBlock.appendChild(el("h4", "inspector-subhead", `Predictions (${predictions.length}) — each immutable; none replaces another`));
  if (predictions.length === 0) predictionBlock.appendChild(el("p", "muted-note", "No prediction is recorded for this target."));
  for (const prediction of predictions) predictionBlock.appendChild(predictionEvent(prediction));
  predictionBlock.appendChild(el("p", "muted-note", TEMPORAL_TEXT.prospective));
  predictionBlock.appendChild(el("p", "muted-note", TEMPORAL_TEXT.retrospective));
  predictionBlock.appendChild(el("p", "muted-note", TEMPORAL_TEXT.unknown));
  box.appendChild(predictionBlock);

  const history = inspection.outcomes.filter((outcome) => outcome.targetId === target.targetId);
  const outcomeBlock = el("div");
  outcomeBlock.appendChild(el("h4", "inspector-subhead", "Outcome history (oldest first; corrections preserve every record)"));
  if (history.length === 0) outcomeBlock.appendChild(el("p", "muted-note", "No outcome is recorded for this target."));
  for (const outcome of history) outcomeBlock.appendChild(outcomeEvent(outcome));
  if (target.outcomeAmbiguous) {
    outcomeBlock.appendChild(el("p", "muted-note", "The correction chain is ambiguous: more than one record is not corrected by any other, so no effective outcome is resolved and evaluation is excluded."));
  } else if (target.outcome) {
    outcomeBlock.appendChild(el("p", "muted-note", `Effective outcome: ${target.outcome.outcomeId} (${OUTCOME_TEXT[target.outcome.outcomeStatus]}).`));
  }
  outcomeBlock.appendChild(el("p", "muted-note", OUTCOME_NOTE));
  box.appendChild(outcomeBlock);
  return box;
}

function entryStatus(box) {
  if (state.notice) box.appendChild(el("p", "muted-note knowledge-notice", state.notice));
  if (state.errors) {
    const list = el("ul", "gap-list lab-error");
    list.setAttribute("aria-live", "polite");
    for (const message of state.errors) list.appendChild(el("li", null, message));
    box.appendChild(list);
  }
}

export function renderHypotheses(container, ctx) {

  const inspection = ctx.data.hypotheses;
  container.appendChild(el("p", "muted-note", scopeText(inspection)));
  container.appendChild(
    metricStrip([
      { label: "Hypotheses", value: countText(inspection.counts.hypotheses) },
      { label: "Assessment revisions", value: countText(inspection.counts.revisions) },
      { label: "Relationships", value: countText(inspection.counts.relationships) },
      { label: "Prediction targets", value: countText(inspection.counts.targets) },
      { label: "Predictions", value: countText(inspection.counts.predictions) },
      { label: "Verified outcomes", value: countText(inspection.counts.outcomes) },
    ]),
  );
  if (inspection.emptyStateNotes.length > 0) container.appendChild(emptyBox("Nothing persisted in this scope", inspection.emptyStateNotes));
  for (const hypothesis of inspection.hypotheses) container.appendChild(hypothesisPanel(hypothesis));
  for (const target of inspection.targets) container.appendChild(targetPanel(inspection, target));
  const limitations = panel("Limitations of this view");
  for (const limitation of inspection.limitations) limitations.appendChild(el("p", "muted-note", limitation));
  container.appendChild(limitations);
  mountEntry(container,ctx,inspection,ALL_RECORD_TYPES);
}

export function renderLearning(container, ctx) {
  const inspection=ctx.data.hypotheses;
  mountLearning(container,ctx,inspection);
  const title=el("h2",null,"Forecast records");
  container.append(title,el("p","muted-note","Enter a target first, then its prediction. Enter the outcome after verification. The original prediction remains available after corrections."));
  mountEntry(container,ctx,inspection,LEARNING_RECORD_TYPES);
  const records=el("details","panel-box");
  records.append(el("summary",null,"Prediction and outcome history · "+inspection.predictions.length+" forecasts · "+inspection.outcomes.length+" outcomes"));
  const l=inspection.learning;
  records.append(el("p","muted-note",l.prospectiveEligiblePredictions+" pass the ledger’s prospective checks. Scoring also checks observation dates across corrections. "+l.retrospectivelyEligiblePredictions+" have a resolved outcome for historical analysis. Retrospective forecasts never enter the scores."));
  for(const prediction of inspection.predictions)records.append(predictionEvent(prediction));
  for(const outcome of inspection.outcomes)records.append(outcomeEvent(outcome));
  if(!inspection.predictions.length)records.append(el("p","muted-note","No forecasts recorded in this scope."));
  container.append(records);
}
