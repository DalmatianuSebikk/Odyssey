import {settingsShell,generationLabel} from "./settings.js";
import {findingRows,findingFilters,findingActions,inspectPassages} from "./findings.js";
import { createIcon } from "/icons.js";
import { createCopyButton } from "/markdown.js";
import { renderTokenChart, renderLatencyChart, renderEvidenceGraph } from "/charts.js";
import {
  COMPONENT_ORDER,
  STATUS_LABELS,
  statusTone,
  fmtNum,
  fmtMs,
  fmtPct,
  makePill,
  makeRow,
  componentSummaryLine,
} from "/inspector.js";

function fmtTime(iso) {
  if (!iso) return "N/A";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function makeViewHeader(title, subtitle, actions = []) {
  const head = document.createElement("header");
  head.className = "view-head";
  const left = document.createElement("div");
  const h1 = document.createElement("h1");
  h1.textContent = title;
  const sub = document.createElement("p");
  sub.className = "view-sub";
  sub.textContent = subtitle;
  left.append(h1, sub);
  head.appendChild(left);

  if (actions.length > 0) {
    const right = document.createElement("div");
    right.className = "view-actions";
    for (const action of actions) right.appendChild(action);
    head.appendChild(right);
  }
  return head;
}

export function makeBtn(label, variant = "ghost", iconName = null, onClick = null) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = `btn btn-${variant}`;
  if (iconName) btn.appendChild(createIcon(iconName, 14));
  const span = document.createElement("span");
  span.textContent = label;
  btn.appendChild(span);
  if (onClick) btn.addEventListener("click", onClick);
  return btn;
}

// Keep only a local filter while re-rendering the same, visible record list.
function filterList(parent,list,kind,scope,previous) {
  const input=document.createElement("input");
  input.type="search";
  input.className="record-search";
  input.placeholder="Search "+kind;
  input.setAttribute("aria-label",input.placeholder);
  const count=document.createElement("p");
  count.className="muted-note";
  count.setAttribute("role","status");
  const items=[...list.querySelectorAll(".record-item")];
  const apply=()=>{
    const query=input.value.toLowerCase().trim();
    let matches=0;
    for(const item of items){
      item.hidden=!item.textContent.toLowerCase().includes(query);
      if(!item.hidden) matches++;
    }
    count.textContent=matches+" of "+items.length+" "+kind;
  };
  if(previous?.dataset.scope===scope) input.value=previous.value;
  input.dataset.scope=scope;
  input.oninput=apply;
  apply();
  parent.insertBefore(input,list);
  parent.insertBefore(count,list);
}

export function renderMissionsView(container, ctx) {
  const previous=container.querySelector(".record-search");
  container.replaceChildren();
  const { missions, activeMissionId, missionDetail, onSelectMission, onCreateMission, onStartField, onOpenRunDialog, onRunAction, onNavigate } = ctx;

  const newRunBtn = makeBtn("Start analysis run", "primary", "play", () => onOpenRunDialog(activeMissionId));
  container.appendChild(makeViewHeader(
    "Missions",
    "Open a mission to see its scope, runs and evidence.",
    [newRunBtn],
  ));

  const grid = document.createElement("div");
  grid.className = "split-view";

  const leftCol = document.createElement("div");
  leftCol.className = "split-list-col";

  const createBox = document.createElement("details");
  createBox.className = "panel-box";
  const createSummary = document.createElement("summary");
  createSummary.className = "panel-summary";
  createSummary.textContent = "Create mission record";
  createBox.appendChild(createSummary);

  const form = document.createElement("form");
  form.className = "inline-form";
  const idInput = document.createElement("input");
  idInput.setAttribute("aria-label","Mission ID");
  idInput.name = "missionId";
  idInput.placeholder = "mission-id (e.g. cve-2026-audit)";
  idInput.required = true;
  idInput.pattern = "[A-Za-z0-9_.:-]{1,128}";
  const titleInput = document.createElement("input");
  titleInput.setAttribute("aria-label","Mission title");
  titleInput.name = "title";
  titleInput.placeholder = "Mission title";
  titleInput.required = true;
  const objInput = document.createElement("textarea");
  objInput.setAttribute("aria-label","Mission objective");
  objInput.name = "objective";
  objInput.rows = 2;
  objInput.placeholder = "Objective or scope notes";
  const formStatus = document.createElement("p");
  formStatus.className = "form-note";
  const submit = document.createElement("button");
  submit.type = "submit";
  submit.className = "btn btn-primary";
  submit.textContent = "Create mission";
  form.append(idInput, titleInput, objInput, submit, formStatus);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    formStatus.textContent = "";
    try {
      await onCreateMission({
        missionId: idInput.value.trim(),
        title: titleInput.value.trim(),
        objective: objInput.value.trim(),
      });
      idInput.value = "";
      titleInput.value = "";
      objInput.value = "";
      createBox.open = false;
    } catch (err) {
      formStatus.textContent = err instanceof Error ? err.message : "Unable to create mission.";
    }
  });
  createBox.appendChild(form);
  leftCol.appendChild(createBox);

  // Naming the origin is the authorization: one field, one depth, one button (ADR 0086).
  const surveyBox = document.createElement("details");
  surveyBox.className = "panel-box";
  const surveySummary = document.createElement("summary");
  surveySummary.className = "panel-summary";
  surveySummary.textContent = "Start field survey";
  surveyBox.appendChild(surveySummary);
  const surveyForm = document.createElement("form");
  surveyForm.className = "inline-form";
  const surveyOrigins = document.createElement("input");
  surveyOrigins.setAttribute("aria-label", "Target origins");
  surveyOrigins.name = "origins";
  surveyOrigins.placeholder = "http://127.0.0.1:3000";
  surveyOrigins.required = true;
  surveyOrigins.autocomplete = "off";
  const surveyDepth = document.createElement("select");
  surveyDepth.setAttribute("aria-label", "Survey depth");
  surveyDepth.name = "depth";
  for (const [value, label] of [["read-only", "Read-only (GET, HEAD, OPTIONS)"], ["active", "Active (also POST, PUT, PATCH)"], ["full", "Full (every method; default)"]]) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    surveyDepth.appendChild(option);
  }
  surveyDepth.value = "full";
  const surveyNote = document.createElement("p");
  surveyNote.className = "form-note";
  surveyNote.textContent = "Naming the origin authorizes a survey of exactly that origin. It runs on the configured model and appears below as its own mission. Read-only never changes the target; active also submits forms; full (the default) sends every method.";
  const surveyStatus = document.createElement("p");
  surveyStatus.className = "form-note";
  surveyStatus.setAttribute("role", "status");
  const surveySubmit = document.createElement("button");
  surveySubmit.type = "submit";
  surveySubmit.className = "btn btn-primary";
  surveySubmit.textContent = "Start survey";
  surveyForm.append(surveyOrigins, surveyDepth, surveySubmit, surveyNote, surveyStatus);
  surveyForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    surveyStatus.textContent = "";
    surveySubmit.disabled = true;
    const origins = surveyOrigins.value.trim();
    const depth = surveyDepth.value;
    surveyStatus.textContent = `Starting the survey of ${origins} (${depth})…`;
    try {
      await onStartField({ origins, depth });
      surveyOrigins.value = "";
      surveyBox.open = false;
    } catch (err) {
      surveyStatus.textContent = err instanceof Error ? err.message : "Unable to start the survey.";
    } finally {
      surveySubmit.disabled = false;
    }
  });
  surveyBox.appendChild(surveyForm);
  leftCol.appendChild(surveyBox);

  const list = document.createElement("div");
  list.className = "record-list";
  if (!missions || missions.length === 0) {
    const empty = document.createElement("p");
    empty.className = "muted-note";
    empty.textContent = "No missions persisted in MONOLITH yet. Create one above or start an analysis run.";
    list.appendChild(empty);
  } else {
    for (const mission of missions) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = mission.missionId === activeMissionId ? "record-item active" : "record-item";
      const top = document.createElement("div");
      top.className = "record-item-top";
      const title = document.createElement("span");
      title.className = "record-title";
      title.textContent = mission.title || mission.missionId;
      const stateTone = mission.latestState === "completed" ? "healthy"
        : mission.latestState === "failed" ? "error"
        : mission.latestState === "running" ? "warning"
        : "muted";
      top.append(title, makePill(mission.latestState ?? "idle", stateTone));

      const idLine = document.createElement("div");
      idLine.className = "record-meta mono";
      idLine.textContent = `${mission.missionId} · ${mission.runCount} run(s) · ${mission.evidenceCount} evidence · ${mission.conversationCount} chat(s)`;

      const obj = document.createElement("p");
      obj.className = "record-sub";
      obj.textContent = mission.objective || "No objective specified.";

      btn.append(top, idLine, obj);
      btn.addEventListener("click", () => onSelectMission(mission.missionId));
      list.appendChild(btn);
    }
  }
  leftCol.appendChild(list);
  if(missions?.length) filterList(leftCol,list,"missions","all",previous);

  const rightCol = document.createElement("div");
  rightCol.className = "split-detail-col";

  if (!activeMissionId || !missionDetail) {
    const empty = document.createElement("div");
    empty.className = "panel-box empty-box";
    const h = document.createElement("h3");
    h.textContent = "Select a mission";
    const p = document.createElement("p");
    p.className = "muted-note";
    p.textContent = "Choose a mission on the left to inspect its objective, CHANDRA run lifecycle, and linked evidence.";
    empty.append(h, p);
    rightCol.appendChild(empty);
  } else {
    const m = missionDetail.mission;
    const summaryPanel = document.createElement("section");
    summaryPanel.className = "panel-box";

    const head = document.createElement("div");
    head.className = "panel-row";
    const info = document.createElement("div");
    const h2 = document.createElement("h2");
    h2.textContent = m.title || m.missionId;
    const idTag = document.createElement("span");
    idTag.className = "mono muted-ts";
    idTag.textContent = `${m.missionId} · updated ${fmtTime(m.updatedAt)}`;
    info.append(h2, idTag);

    const actions = document.createElement("div");
    actions.className = "view-actions";
    actions.append(
      makeBtn("Open conversation", "ghost", "conversation", () => onNavigate("conversation", m.missionId)),
      makeBtn("Investigation", "ghost", "investigation", () => onNavigate("investigation", m.missionId)),
      makeBtn("Evidence", "ghost", "evidence", () => onNavigate("evidence", m.missionId)),
    );
    head.append(info, actions);

    const obj = document.createElement("p");
    obj.className = "mission-objective-text";
    obj.textContent = m.objective || "No mission objective recorded.";

    const note = document.createElement("p");
    note.className = "muted-note";
    note.textContent = "Mission archiving is planned and not yet exposed in the MONOLITH schema.";

    summaryPanel.append(head, obj, note);
    rightCol.appendChild(summaryPanel);

    const runsPanel = document.createElement("section");
    runsPanel.className = "panel-box";
    const runsHead = document.createElement("div");
    runsHead.className = "panel-row";
    const rh = document.createElement("h3");
    rh.textContent = `Analysis runs (${missionDetail.runs.length})`;
    runsHead.append(rh, makeBtn("New run", "ghost", "play", () => onOpenRunDialog(m.missionId)));
    runsPanel.appendChild(runsHead);

    if (missionDetail.runs.length === 0) {
      const noRuns = document.createElement("p");
      noRuns.className = "muted-note";
      noRuns.textContent = "No analysis runs recorded for this mission yet.";
      runsPanel.appendChild(noRuns);
    } else {
      for (const run of missionDetail.runs) {
        const card = document.createElement("div");
        card.className = "run-card";
        const top = document.createElement("div");
        top.className = "panel-row";
        const left = document.createElement("div");
        const title = document.createElement("span");
        title.className = "mono";
        title.textContent = `${run.runId} · ${run.domainId}`;
        const ts = document.createElement("div");
        ts.className = "muted-ts";
        ts.textContent = `${run.questionId}${run.isMock ? " · mock" : ""}`;
        left.append(title, ts);

        const right = document.createElement("div");
        right.className = "view-actions";
        const tone = run.state === "completed" ? "healthy" : run.state === "failed" ? "error" : "warning";
        right.appendChild(makePill(run.state, tone));
        if (run.domainId === "engagement-laboratory" || run.domainId === "web-engagement") {
          const hint = document.createElement("span");
          hint.className = "muted-note";
          hint.textContent = "Use engagement controls below";
          right.appendChild(hint);
        } else {
          if (run.state === "running" || run.state === "paused") {
            right.appendChild(makeBtn("Cancel", "ghost", null, () => onRunAction("cancel", m.missionId, run.runId)));
          }
          if (run.state === "paused" || run.state === "failed" || run.state === "cancelled") {
            right.appendChild(makeBtn("Resume", "ghost", null, () => onRunAction("resume", m.missionId, run.runId)));
          }
        }
        top.append(left, right);
        card.appendChild(top);
        if (run.label) {
          const sum = document.createElement("p");
          sum.className = "run-summary-line";
          sum.textContent = `Assessment label: ${run.label}`;
          card.appendChild(sum);
        }
        runsPanel.appendChild(card);
      }
    }
    rightCol.appendChild(runsPanel);
  }

  grid.append(leftCol, rightCol);
  container.appendChild(grid);
}

export function renderInvestigationView(container, ctx) {
  container.replaceChildren();
  const { missions, activeMissionId, investigation, onSelectMission, onOpenEvidence } = ctx;

  const picker = document.createElement("select");
  picker.className = "select-control";
  picker.setAttribute("aria-label", "Select mission for investigation");
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = missions.length > 0 ? "Select a mission…" : "No missions available";
  picker.appendChild(placeholder);
  for (const m of missions) {
    const opt = document.createElement("option");
    opt.value = m.missionId;
    opt.textContent = `${m.title || m.missionId} (${m.missionId})`;
    if (m.missionId === activeMissionId) opt.selected = true;
    picker.appendChild(opt);
  }
  picker.addEventListener("change", () => {
    if (picker.value) onSelectMission(picker.value);
  });

  container.appendChild(makeViewHeader(
    "Investigation",
    "Compare findings, evidence and independent reviews.",
    [picker],
  ));

  if (!activeMissionId || !investigation) {
    const box = document.createElement("div");
    box.className = "panel-box empty-box";
    const h = document.createElement("h3");
    h.textContent = "No mission selected";
    const p = document.createElement("p");
    p.className = "muted-note";
    p.textContent = "Select a mission above to inspect validated observations, accepted findings, rejected outputs, SAL challenges, and unresolved questions.";
    box.append(h, p);
    container.appendChild(box);
    return;
  }

  const summaryBar = document.createElement("div");
  summaryBar.className = "metric-strip";
  const metrics = [
    ["Accepted findings", fmtNum(investigation.findings?.length ?? 0)],
    ["Observations", fmtNum(investigation.observations?.length ?? 0)],
    ["Rejected / withheld", fmtNum(investigation.rejectedOutputs?.length ?? 0)],
    ["SAL reviews", fmtNum(investigation.salReviews?.length ?? 0)],
    ["Unresolved questions", fmtNum(investigation.unresolvedQuestions?.length ?? 0)],
    ["Annotations", investigation.capabilities?.operatorAnnotations?.supported ? "Enabled" : "Planned"],
  ];
  const destinations=[];
  for (const [index,[label, val]] of metrics.entries()) {
    const linked=index<5 && val!=="0";
    const cell=document.createElement(linked?"button":"div");
    if(linked) {
      cell.type="button";
      cell.title="Jump to "+label;
      cell.onclick=()=>{
        const heading=destinations[index]?.querySelector("h3");
        if(heading){
          heading.tabIndex=-1;
          heading.focus({preventScroll:true});
          heading.scrollIntoView({block:"start"});
        }
      };
    }
    cell.className = "metric-card";
    const k = document.createElement("span");
    k.className = "metric-label";
    k.textContent = label;
    const v = document.createElement("span");
    v.className = "metric-value mono";
    v.textContent = val;
    cell.append(k, v);
    summaryBar.appendChild(cell);
  }
  container.appendChild(summaryBar);

  const objPanel = document.createElement("section");
  objPanel.className = "panel-box";
  const objHead = document.createElement("h3");
  objHead.textContent = "Validated assessments & findings";
  objPanel.appendChild(objHead);
  if(ctx.artifacts){
    const row=document.createElement("div");
    row.className="panel-row";
    row.append(objHead,makeBtn("Artifacts & changes","ghost","artifacts",()=>ctx.artifacts(null)));
    objPanel.append(row);
  }

  if (!investigation.findings || investigation.findings.length === 0) {
    const empty = document.createElement("p");
    empty.className = "muted-note";
    empty.textContent = "No accepted findings or assessments recorded for this mission yet.";
    objPanel.appendChild(empty);
  } else {
    const rows=findingRows(investigation.findings,ctx.registry);
    const apply=findingFilters(objPanel,rows);
    for(const item of rows) {
      const {obj}=item;
      const det = document.createElement("details");
      item.element=det;
      det.className = "expand-item";
      det.name="selected-finding";
      const sum = document.createElement("summary");
      sum.className = "expand-summary";

      const left = document.createElement("div");
      left.className = "expand-left";
      const title = document.createElement("span");
      title.className = "expand-title";
      title.textContent = `${obj.label} — ${obj.statement.slice(0, 96)}${obj.statement.length > 96 ? "…" : ""}`;
      const meta = document.createElement("span");
      meta.className = "mono muted-ts";
      meta.textContent = `${obj.domainId} · ${obj.runId} · ${obj.syntheticMock ? "mock" : (obj.modelIdentity ?? "provider")}`;
      left.append(title, meta);
      if(item.row) meta.append(" · "+(item.row.caseId??"No case")+" · "+(item.status??"Unknown")+" · "+(item.owner??"Unassigned"));

      const badges = document.createElement("div");
      badges.className = "badge-group";
      badges.append(
        makePill(obj.objectType, obj.objectType === "confirmed-finding" ? "healthy" : "warning"),
        makePill(`certainty: ${obj.certainty}`, "neutral"),
        makePill(`severity: ${obj.severity ?? "N/A"}`, "neutral"),
        makePill(`exploitability: ${obj.exploitability ?? "N/A"}`, "neutral"),
      );
      sum.append(left, badges);
      det.appendChild(sum);

      const body = document.createElement("div");
      body.className = "expand-body";
      const text = document.createElement("p");
      text.textContent = obj.statement;
      body.appendChild(text);

      const kv = document.createElement("div");
      kv.className = "kv-grid";
      kv.append(
        makeRow("Basis", obj.basis, true),
        makeRow("Domain support", obj.domainSupportStatus === null ? "N/A" : String(obj.domainSupportStatus), true),
        makeRow("Recorded", fmtTime(obj.recordedAt), true),
      );
      body.appendChild(kv);
      findingActions(body,item,ctx);

      // Group by role first. One document can both support and challenge a
      // conclusion, and separate passages can have different locators.
      for (const [label, citations] of [
        ["Supporting evidence", obj.supportingCitations ?? []],
        ["Contradictory evidence", obj.contradictoryCitations ?? []],
      ]) {
        const group = document.createElement("section");
        group.setAttribute("role", "group");
        group.setAttribute("aria-label", label);
        const heading = document.createElement("strong");
        heading.textContent = label;
        group.appendChild(heading);
        if (!citations.length) group.append(" · None cited");
        const sources = new Map();
        for (const { evidenceId, locator } of citations) {
          if (!sources.has(evidenceId)) sources.set(evidenceId, new Set());
          sources.get(evidenceId).add(locator);
        }
        for (const [evId, locators] of sources) {
          const refRow = document.createElement("div");
          refRow.className = "ref-row";
          const button = makeBtn(`Inspect ${evId}`, "ghost", "evidence", () => ctx.api ?
            inspectPassages(ctx.api,activeMissionId,evId,label,citations.filter(c=>c.evidenceId===evId),button) :
            onOpenEvidence(activeMissionId, evId));
          button.setAttribute("aria-label", `Inspect ${evId} · ${label}`);
          refRow.appendChild(button);
          for (const locator of locators) {
            const place = document.createElement("code");
            place.textContent = locator === "" ? "Whole record" : locator;
            refRow.appendChild(place);
          }
          group.appendChild(refRow);
        }
        body.appendChild(group);
      }

      if (obj.missingPrerequisites && obj.missingPrerequisites.length > 0) {
        const ul = document.createElement("ul");
        ul.className = "gap-list";
        for (const gap of obj.missingPrerequisites) {
          const li = document.createElement("li");
          li.textContent = `Missing prerequisite [${gap.code}]: ${gap.description}`;
          ul.appendChild(li);
        }
        body.appendChild(ul);
      }

      det.appendChild(body);
      objPanel.appendChild(det);
    }
    apply();
  }
  destinations[0]=objPanel;
  container.appendChild(objPanel);

  if (investigation.observations && investigation.observations.length > 0) {
    const obsPanel = document.createElement("section");
    obsPanel.className = "panel-box";
    const h = document.createElement("h3");
    h.textContent = `Evidence-backed observations (${investigation.observations.length})`;
    obsPanel.appendChild(h);
    for (const obs of investigation.observations) {
      const row = document.createElement("div");
      row.className = "compact-event";
      const head = document.createElement("div");
      head.className = "compact-event-head";
      const lbl = document.createElement("span");
      lbl.className = "mono";
      lbl.textContent = `${obs.sourceId} (${obs.artifactKind})`;
      head.append(lbl, makeBtn("Inspect evidence", "ghost", "evidence", () => onOpenEvidence(activeMissionId, obs.evidenceId)));
      const sub = document.createElement("p");
      sub.className = "compact-event-msg mono";
      sub.textContent = `${obs.evidenceId} · ${obs.mediaType} · ${obs.basis}${obs.synthetic ? " · synthetic" : ""}`;
      row.append(head, sub);
      obsPanel.appendChild(row);
    }
    destinations[1]=obsPanel;
    container.appendChild(obsPanel);
  }

  if (investigation.rejectedOutputs && investigation.rejectedOutputs.length > 0) {
    const rejPanel = document.createElement("section");
    rejPanel.className = "panel-box";
    const h = document.createElement("h3");
    h.textContent = `Rejected / withheld outputs (${investigation.rejectedOutputs.length})`;
    rejPanel.appendChild(h);
    for (const rej of investigation.rejectedOutputs) {
      const det = document.createElement("details");
      det.className = "expand-item";
      const sum = document.createElement("summary");
      sum.className = "expand-summary";
      const lbl = document.createElement("span");
      lbl.className = "mono";
      lbl.textContent = `${rej.resultId} · ${rej.runId}`;
      sum.append(lbl, makePill("rejected", "error"));
      det.appendChild(sum);
      const body = document.createElement("div");
      body.className = "expand-body";
      const reasons = [
        ...(rej.structuralIssues ?? []).map((i) => i.message ?? String(i)),
        ...(rej.domainSupportIssues ?? []).map((i) => i.message ?? String(i)),
      ];
      const reason = document.createElement("p");
      reason.textContent = reasons.join(" | ") || "Output failed validation.";
      body.appendChild(reason);
      det.appendChild(body);
      rejPanel.appendChild(det);
    }
    destinations[2]=rejPanel;
    container.appendChild(rejPanel);
  }

  if (investigation.contextReports?.length) {
    const panel = document.createElement("section");
    panel.className = "panel-box";
    const title = document.createElement("h3");
    title.textContent = "Context, usage and draft reviews";
    panel.appendChild(title);
    for (const { runId, postReview: review, contexts, operations } of investigation.contextReports) {
      const details = document.createElement("details");
      details.className = "expand-item";
      const head = document.createElement("summary");
      head.className = "expand-summary";
      head.textContent = runId + (review ? " · " + review.status + " · " + review.disposition : "");
      const body = document.createElement("div");
      body.className = "expand-body";
      const row = (label, value) => body.appendChild(makeRow(label, String(value)));
      if (review) {
        row("Original draft", review.original);
        row("Review", review.reason || review.triggers.join(", "));
        if (review.proposal) row(review.proposal.supported ? "Critic assessment" : "Unsupported critic assessment", review.proposal.statement);
        for (const objection of review.objections) row("Objection", objection);
        for (const citation of review.citations) row("Support", citation.evidenceId + " " + JSON.stringify(citation.locator));
        for (const citation of review.contrary) row("Contrary", citation.evidenceId + " " + JSON.stringify(citation.locator));
        row("Final wording", review.finalWording);
      }
      const fields = obj => Object.entries(obj).map(([key, n]) => key + " " + (n ?? "unavailable")).join(", ") || "none";
      for (const c of contexts) {
        row(c.consumer.toUpperCase() + " estimated units", fields(c.layers));
        for (const item of c.evidence) row(item.priority, [item.source, item.id, item.hash, item.exclusion].filter(Boolean).join(" · "));
        for (const entry of c.history) row("Mission memory", entry.recordId + " · " + (entry.runId ?? "mission"));
        for (const ref of c.references) row("Reference", ref.sourceId + (ref.lineStart ? " lines " + ref.lineStart + "-" + ref.lineEnd : "") + " · " + ref.contentHash);
        if (c.excludedOutcomes) row("Outcomes withheld", c.excludedOutcomes);
        for (const exclusion of c.exclusions) row("Excluded", exclusion.reason);
      }
      for (const op of operations) {
        row(op.operation + " exact tokens", fields(op.exact));
        if (Object.keys(op.partial).length) row("Partial tokens", fields(op.partial));
        row("Unavailable", op.unavailable.join(", ") || "none");
        row("Estimated units", fields(op.estimated));
      }
      details.append(head, body);
      panel.appendChild(details);
    }
    container.appendChild(panel);
  }

  if (investigation.salReviews && investigation.salReviews.length > 0) {
    const salPanel = document.createElement("section");
    salPanel.className = "panel-box";
    const h = document.createElement("h3");
    h.textContent = `SAL independent reviews (${investigation.salReviews.length})`;
    salPanel.appendChild(h);
    for (const rev of investigation.salReviews) {
      const det = document.createElement("details");
      det.className = "expand-item";
      const sum = document.createElement("summary");
      sum.className = "expand-summary";
      const lbl = document.createElement("span");
      lbl.textContent = `${rev.runId} — ${rev.assessment?.label ?? rev.status}`;
      sum.append(lbl, makePill(rev.agreement ?? rev.status, rev.agreement === "agrees" ? "healthy" : "warning"));
      det.appendChild(sum);
      const body = document.createElement("div");
      body.className = "expand-body";
      body.appendChild(makeRow("Review ID", rev.reviewId, true));
      body.appendChild(makeRow("Model", rev.modelIdentity ?? "N/A", true));
      body.appendChild(makeRow("Compared label", rev.comparedLabel ?? "N/A", true));
      if (rev.reason) body.appendChild(makeRow("Reason", rev.reason));
      if (rev.notes && rev.notes.length > 0) {
        const ul = document.createElement("ul");
        ul.className = "gap-list";
        for (const note of rev.notes) {
          const li = document.createElement("li");
          li.textContent = note;
          ul.appendChild(li);
        }
        body.appendChild(ul);
      }
      det.appendChild(body);
      salPanel.appendChild(det);
    }
    destinations[3]=salPanel;
    container.appendChild(salPanel);
  }

  if (investigation.unresolvedQuestions && investigation.unresolvedQuestions.length > 0) {
    const qPanel = document.createElement("section");
    qPanel.className = "panel-box";
    const h = document.createElement("h3");
    h.textContent = "Unresolved questions & evidence gaps";
    qPanel.appendChild(h);
    const ul = document.createElement("ul");
    ul.className = "gap-list";
    for (const q of investigation.unresolvedQuestions) {
      const li = document.createElement("li");
      li.textContent = `[${q.source}] ${q.description}`;
      ul.appendChild(li);
    }
    qPanel.appendChild(ul);
    destinations[4]=qPanel;
    container.appendChild(qPanel);
  }

  if (investigation.graph && investigation.graph.nodes.length > 0) {
    const graphPanel = document.createElement("section");
    graphPanel.className = "panel-box";
    const h = document.createElement("h3");
    h.textContent = "Recorded relationship graph";
    const detail = document.createElement("p");
    detail.className = "muted-note";
    detail.textContent = "Select a node to inspect its recorded label and provenance.";
    const graphEl = renderEvidenceGraph(investigation.graph, (node) => {
      detail.textContent = `[${node.type}] ${node.label}${node.detail ? ` — ${node.detail}` : ""}`;
    });
    graphPanel.append(h, graphEl, detail);
    container.appendChild(graphPanel);
  }
}

export function renderEvidenceView(container, ctx) {
  const previous=container.querySelector(".record-search");
  container.replaceChildren();
  const { missions, filterMissionId, records, selectedEvidence, onFilterMission, onSelectEvidence } = ctx;

  const filter = document.createElement("select");
  filter.className = "select-control";
  filter.setAttribute("aria-label", "Filter evidence by mission");
  const allOpt = document.createElement("option");
  allOpt.value = "";
  allOpt.textContent = "All missions";
  filter.appendChild(allOpt);
  for (const m of missions) {
    const opt = document.createElement("option");
    opt.value = m.missionId;
    opt.textContent = `${m.title || m.missionId} (${m.missionId})`;
    if (m.missionId === filterMissionId) opt.selected = true;
    filter.appendChild(opt);
  }
  filter.addEventListener("change", () => onFilterMission(filter.value || null));

  container.appendChild(makeViewHeader(
    "Evidence",
    "Check original records, provenance and linked claims.",
    [filter],
  ));

  const grid = document.createElement("div");
  grid.className = "split-view";

  const listCol = document.createElement("div");
  listCol.className = "split-list-col";
  const list = document.createElement("div");
  list.className = "record-list";

  if (!records || records.length === 0) {
    const empty = document.createElement("p");
    empty.className = "muted-note";
    empty.textContent = "No evidence records stored in MONOLITH for this scope.";
    list.appendChild(empty);
  } else {
    for (const rec of records) {
      const btn = document.createElement("button");
      btn.type = "button";
      const isSelected = selectedEvidence
        && selectedEvidence.evidenceId === rec.evidenceId
        && selectedEvidence.missionId === rec.missionId;
      btn.className = isSelected ? "record-item active" : "record-item";

      const top = document.createElement("div");
      top.className = "record-item-top";
      const src = document.createElement("span");
      src.className = "record-title mono";
      src.textContent = rec.provenance?.sourceId ?? rec.evidenceId;
      const cited = (rec.linkedClaimIds?.length ?? 0) > 0;
      top.append(src, makePill(cited ? "cited" : "stored", cited ? "healthy" : "neutral"));

      const meta = document.createElement("div");
      meta.className = "record-meta mono";
      meta.textContent = `${rec.evidenceId} · ${rec.missionId} · ${rec.artifactKind} (${rec.mediaType})`;

      const hash = document.createElement("div");
      hash.className = "record-sub mono";
      hash.textContent = `${(rec.contentHash ?? "").slice(0, 24)}… · ${fmtTime(rec.provenance?.ingestedAt)}`;

      btn.append(top, meta, hash);
      btn.addEventListener("click", () => onSelectEvidence(rec.missionId, rec.evidenceId));
      list.appendChild(btn);
    }
  }
  listCol.appendChild(list);
  if(records?.length) filterList(listCol,list,"evidence records",JSON.stringify(filterMissionId??null),previous);

  const detailCol = document.createElement("div");
  detailCol.className = "split-detail-col";

  if (!selectedEvidence) {
    const empty = document.createElement("div");
    empty.className = "panel-box empty-box";
    const h = document.createElement("h3");
    h.textContent = "Inspect raw evidence";
    const p = document.createElement("p");
    p.className = "muted-note";
    p.textContent = "Select an evidence record to verify integrity hash, provenance, linked findings, and raw source content.";
    empty.append(h, p);
    detailCol.appendChild(empty);
  } else {
    const panel = document.createElement("section");
    panel.className = "panel-box";
    const head = document.createElement("div");
    head.className = "panel-row";
    const title = document.createElement("h2");
    title.className = "mono";
    title.textContent = selectedEvidence.provenance?.sourceId ?? selectedEvidence.evidenceId;
    head.append(title, createCopyButton(() => selectedEvidence.rawContent ?? "", "Copy raw"));
    panel.appendChild(head);

    const metaGrid = document.createElement("div");
    metaGrid.className = "kv-grid";
    metaGrid.append(
      makeRow("Evidence ID", selectedEvidence.evidenceId, true),
      makeRow("Mission", selectedEvidence.missionId, true),
      makeRow("Artifact kind", selectedEvidence.artifactKind, true),
      makeRow("Media type", selectedEvidence.mediaType, true),
      makeRow("Ingested at", fmtTime(selectedEvidence.provenance?.ingestedAt), true),
      makeRow("Integrity hash", selectedEvidence.contentHash, true),
      makeRow("Trust class", selectedEvidence.trustClass, true),
      makeRow("Basis", `${selectedEvidence.basis}${selectedEvidence.synthetic ? " (synthetic)" : ""}`, true),
    );
    panel.appendChild(metaGrid);

    const rawHead = document.createElement("h4");
    rawHead.className = "inspector-subhead";
    rawHead.textContent = "Original untrusted artifact content (read-only data)";
    const pre = document.createElement("pre");
    pre.className = "raw-evidence";
    pre.textContent = selectedEvidence.rawContent ?? "";
    panel.append(rawHead, pre);
    detailCol.appendChild(panel);
  }

  grid.append(listCol, detailCol);
  container.appendChild(grid);
}

export function renderSystemsView(container, ctx) {
  container.replaceChildren();
  const { system, onSelectInspectorComponent, onRefresh } = ctx;

  container.appendChild(makeViewHeader(
    "Systems",
    "Live status of the six ODYSSEY internal subsystems. Unimplemented extensions are explicitly marked.",
    [makeBtn("Refresh", "ghost", "refresh", onRefresh)],
  ));

  if (!system) {
    const p = document.createElement("p");
    p.className = "muted-note";
    p.textContent = "Loading system state…";
    container.appendChild(p);
    return;
  }

  const grid = document.createElement("div");
  grid.className = "systems-grid";

  for (const meta of COMPONENT_ORDER) {
    const comp = system.components?.[meta.key];
    if (!comp) continue;
    const card = document.createElement("section");
    card.className = "panel-box system-card";

    const head = document.createElement("div");
    head.className = "panel-row";
    const left = document.createElement("div");
    const name = document.createElement("h3");
    name.textContent = meta.id;
    const role = document.createElement("span");
    role.className = "muted-ts";
    role.textContent = comp.role ?? meta.role;
    left.append(name, role);
    head.append(left, makePill(STATUS_LABELS[comp.status] ?? comp.status, statusTone(comp.status)));

    const sum = document.createElement("p");
    sum.className = "system-card-summary";
    sum.textContent = componentSummaryLine(meta.key, comp);

    const btn = makeBtn("Inspect in panel", "ghost", "inspector", () => onSelectInspectorComponent(meta.id));
    card.append(head, sum, btn);
    grid.appendChild(card);
  }
  container.appendChild(grid);

  const ext = document.createElement("section");
  ext.className = "panel-box";
  const h = document.createElement("h3");
  h.textContent = "Registered domains & capability boundaries";
  ext.appendChild(h);

  const domList = document.createElement("div");
  domList.className = "kv-grid";
  for (const dom of system.components?.discovery?.domains ?? []) {
    domList.appendChild(makeRow(dom.id, `${dom.revision} (${dom.questions.length} question(s))`, false));
  }
  domList.appendChild(makeRow("Skills system", STATUS_LABELS[system.components?.discovery?.skills?.status] ?? "Not implemented", true));
  const mcp = system.components?.discovery?.mcp;
  domList.appendChild(makeRow("MCP inventory", mcp ? mcp.servers.length + " installed · " + STATUS_LABELS[mcp.status] : "Unavailable", true));
  if (mcp?.note) domList.appendChild(makeRow("MCP details", mcp.note, false));
  ext.appendChild(domList);
  container.appendChild(ext);
}

export function renderTelemetryView(container, ctx) {
  container.replaceChildren();
  const { telemetry, onRefresh } = ctx;

  container.appendChild(makeViewHeader(
    "Telemetry",
    "Recorded inference and context metrics. Unreported provider fields show N/A; local estimates are labeled separately. Quality takes precedence over token count.",
    [makeBtn("Refresh", "ghost", "refresh", onRefresh)],
  ));

  if (!telemetry) {
    const p = document.createElement("p");
    p.className = "muted-note";
    p.textContent = "Loading telemetry…";
    container.appendChild(p);
    return;
  }

  const pr = telemetry.providerReported ?? {};
  const le = telemetry.localEstimates ?? {};
  const perf = telemetry.performance ?? {};
  const cw = telemetry.contextWindow ?? {};
  const cards = [
    ["Active model", `${telemetry.model ?? "N/A"} (${telemetry.mode ?? "mock"})`],
    ["Context utilization", fmtPct(cw.utilizationPct)],
    ["Provider input tokens", fmtNum(pr.inputTokens)],
    ["Provider output tokens", fmtNum(pr.outputTokens)],
    ["Cached read tokens", fmtNum(pr.cachedReadTokens)],
    ["Reasoning tokens", fmtNum(pr.reasoningTokens)],
    ["Local AE-35 est. input", fmtNum(le.inputUnits)],
    ["Local AE-35 est. output", fmtNum(le.outputUnits)],
    ["Avg duration", fmtMs(perf.avgLatencyMs)],
    ["Last duration", fmtMs(perf.lastLatencyMs)],
    ["Last TTFT", fmtMs(perf.lastTtftMs)],
    ["Tokens / second", perf.tokensPerSecond !== null && perf.tokensPerSecond !== undefined ? `${perf.tokensPerSecond} tok/s` : "N/A"],
    ["Usage records", fmtNum(perf.totalRecords)],
    ["Retry attempts", fmtNum(perf.retryCount)],
    ["Reported cost", pr.costUsd !== null && pr.costUsd !== undefined ? `$${pr.costUsd}` : "N/A"],
  ];

  const grid = document.createElement("div");
  grid.className = "telemetry-grid";
  for (const [label, value] of cards) {
    const card = document.createElement("div");
    card.className = "metric-card";
    const k = document.createElement("span");
    k.className = "metric-label";
    k.textContent = label;
    const v = document.createElement("span");
    v.className = "metric-value mono";
    v.textContent = value;
    card.append(k, v);
    grid.appendChild(card);
  }
  container.appendChild(grid);

  const charts = document.createElement("div");
  charts.className = "charts-grid";

  const tokBox = document.createElement("section");
  tokBox.className = "panel-box";
  const th = document.createElement("h3");
  th.textContent = "Tokens per request (input vs output)";
  tokBox.append(th, renderTokenChart(telemetry.series ?? []));

  const latBox = document.createElement("section");
  latBox.className = "panel-box";
  const lh = document.createElement("h3");
  lh.textContent = "Request duration trend";
  latBox.append(lh, renderLatencyChart(telemetry.series ?? []));

  charts.append(tokBox, latBox);
  container.appendChild(charts);

  const note = document.createElement("p");
  note.className = "muted-note";
  note.textContent = `${le.note ?? ""} ${pr.costNote ?? ""}`.trim();
  container.appendChild(note);
}

export function renderLogsView(container, ctx) {
  container.replaceChildren();
  const { logs, componentFilter, severityFilter, onFilterChange, onRefresh } = ctx;

  const compSelect = document.createElement("select");
  compSelect.className = "select-control";
  compSelect.setAttribute("aria-label", "Filter logs by component");
  for (const optVal of ["ALL", "HAL", "SAL", "AE-35", "MONOLITH", "CHANDRA", "DISCOVERY"]) {
    const opt = document.createElement("option");
    opt.value = optVal;
    opt.textContent = optVal === "ALL" ? "All components" : optVal;
    if (optVal === componentFilter) opt.selected = true;
    compSelect.appendChild(opt);
  }
  compSelect.addEventListener("change", () => onFilterChange(compSelect.value, severityFilter));

  const sevSelect = document.createElement("select");
  sevSelect.className = "select-control";
  sevSelect.setAttribute("aria-label", "Filter logs by severity");
  for (const [optVal, optLabel] of [["all", "All severities"], ["info", "Info"], ["warn", "Warning"], ["error", "Error"]]) {
    const opt = document.createElement("option");
    opt.value = optVal;
    opt.textContent = optLabel;
    if (optVal === severityFilter) opt.selected = true;
    sevSelect.appendChild(opt);
  }
  sevSelect.addEventListener("change", () => onFilterChange(componentFilter, sevSelect.value));

  container.appendChild(makeViewHeader(
    "Logs & diagnostics",
    "Sanitized operational events from MONOLITH, CHANDRA, HAL, and AE-35. Credentials and sensitive headers are excluded.",
    [compSelect, sevSelect, makeBtn("Refresh", "ghost", "refresh", onRefresh)],
  ));

  const panel = document.createElement("section");
  panel.className = "panel-box logs-panel";

  if (!logs || logs.length === 0) {
    const p = document.createElement("p");
    p.className = "muted-note";
    p.textContent = "No operational events match the current filter.";
    panel.appendChild(p);
    container.appendChild(panel);
    return;
  }

  for (const entry of logs) {
    const det = document.createElement("details");
    det.className = "log-row";
    const sum = document.createElement("summary");
    sum.className = "log-summary";

    const sevTone = entry.severity === "error" ? "error" : entry.severity === "warn" ? "warning" : "neutral";
    const sev = makePill(entry.severity, sevTone);
    const ts = document.createElement("span");
    ts.className = "mono muted-ts log-ts";
    ts.textContent = fmtTime(entry.timestamp);
    const comp = document.createElement("span");
    comp.className = "mono log-comp";
    comp.textContent = entry.component;
    const msg = document.createElement("span");
    msg.className = "log-msg";
    msg.textContent = entry.message;

    sum.append(sev, ts, comp, msg);
    det.appendChild(sum);

    const detail = document.createElement("pre");
    detail.className = "log-detail mono";
    detail.textContent = JSON.stringify({
      id: entry.id,
      eventType: entry.eventType,
      missionId: entry.missionId,
      runId: entry.runId,
      ...entry.details,
    }, null, 2);
    det.appendChild(detail);
    panel.appendChild(det);
  }

  container.appendChild(panel);
}

const CONTEXT_PROFILE_OPTIONS = [
  ["legacy", "Legacy limits (no profile)"],
  ["economy", "Economy — small assessments (4,000 knowledge)"],
  ["balanced", "Balanced — general assessment (16,000 knowledge)"],
  ["research", "Research — knowledge-rich review (32,000 knowledge; recommended when it fits the provider window)"],
  ["deep-review", "Deep review — extensive review (48,000 knowledge)"],
  ["custom", "Custom allocations"],
];

const CONTEXT_ALLOCATION_FIELDS = [
  ["knowledge", "Reviewed knowledge"],
  ["mathematical", "Mathematical results"],
  ["informational", "Informational MCP responses"],
  ["historical", "Historical context"],
  ["dependencies", "Evidence dependency summary"],
  ["softBudget", "Soft budget"],
  ["hardLimit", "Hard limit"],
  ["contextCapacity", "Requested context capacity"],
];

const CONTEXT_WINDOW_OPTIONS = [
  ["profile", "Use the provider profile declaration (fallback when undeclared)"],
  ["declared", "Declare a window for this consumer"],
  ["unknown", "Declare the window as unknown"],
];

function contextNum(value) {
  return typeof value === "number" && Number.isFinite(value) ? value.toLocaleString("en-US") : "—";
}

function contextAllocationText(value) {
  if (!value) return "—";
  return CONTEXT_ALLOCATION_FIELDS.slice(0, 5)
    .map(([key, label]) => `${label} ${contextNum(value[key])}`)
    .join(" · ");
}

/**
 * Context budget controls (M3.2B-3): independent HAL and SAL profiles, custom
 * allocations, output reservation and operator-declared provider windows, plus
 * the server-computed requested versus effective budgets and what recent runs
 * actually consumed. All text is rendered with textContent.
 */
function buildContextBudgetControls({ settings, providers, contextBudget, onSave }) {
  const panel = document.createElement("section");
  panel.className = "panel-box ctx-panel";
  const heading = document.createElement("h3");
  heading.textContent = "Memory & context";
  const sub = document.createElement("p");
  sub.className = "muted-note";
  sub.textContent = "HAL and SAL plan their input independently using estimated units (UTF-8 bytes ÷ 4). Leave generation blank for automatic replies. Reasoning and visible text can both consume output tokens.";
  const controls = document.createElement("div");
  controls.className = "ctx-controls";


  const consumerState = {};

  const makeNumberInput = (name, value, placeholder) => {
    const input = document.createElement("input");
    input.type = "number";
    input.min = "1";
    input.name = name;
    input.placeholder = placeholder;
    if (typeof value === "number") input.value = String(value);
    return input;
  };

  const makeLabeled = (labelText, control, note) => {
    const wrap = document.createElement("label");
    wrap.className = "field-label";
    const span = document.createElement("span");
    span.textContent = labelText;
    wrap.append(span, control);
    if (note) {
      const hint = document.createElement("small");
      hint.className = "field-hint";
      hint.textContent = note;
      wrap.appendChild(hint);
    }
    return wrap;
  };

  for (const consumer of ["hal", "sal"]) {
    const activeWindow = (consumer==="sal"?providers?.active?.salContextWindowTokens:providers?.active?.contextWindowTokens)??null;
    const configured = settings?.contextConfiguration?.[consumer];
    const declaredWindow = settings?.providerContextWindowTokens?.[consumer];
    const box = document.createElement("div");
    box.className = "ctx-consumer";
    const boxTitle = document.createElement("h4");
    boxTitle.className = "inspector-subhead";
    boxTitle.textContent = consumer === "hal" ? "HAL (assessment)" : "SAL (independent review)";
    box.appendChild(boxTitle);

    const profileSelect = document.createElement("select");
    profileSelect.name = `${consumer}-context-profile`;
    for (const [value, label] of CONTEXT_PROFILE_OPTIONS) profileSelect.appendChild(new Option(label, value));
    profileSelect.value = configured?.profile==="automatic"?"legacy":configured?.profile ?? "legacy";

    const customWrap = document.createElement("div");
    customWrap.className = "ctx-custom";
    const customInputs = {};
    const balanced = contextBudget?.profiles?.balanced ?? {};
    for (const [key, label] of CONTEXT_ALLOCATION_FIELDS) {
      const base = key === "knowledge" || key === "mathematical" || key === "informational" || key === "historical" || key === "dependencies"
        ? balanced.allocations?.[key]
        : balanced[key];
      const input = makeNumberInput(`${consumer}-custom-${key}`, configured?.custom?.[key], `Balanced: ${contextNum(base)}`);
      customInputs[key] = input;
      customWrap.appendChild(makeLabeled(label, input));
    }
    customWrap.hidden = profileSelect.value !== "custom";
    profileSelect.addEventListener("change", () => {
      customWrap.hidden = profileSelect.value !== "custom";
      updateHint();
    });

    const reservationInput = makeNumberInput(`${consumer}-output-reservation`, configured?.outputReservation, "Default 4,096");
    const generationInput = makeNumberInput(consumer+"-generation-limit",configured?.generationLimit,"Automatic");
    generationInput.setAttribute("aria-label",consumer.toUpperCase()+" generation limit");
    const windowSelect = document.createElement("select");
    windowSelect.name = `${consumer}-provider-window`;
    for (const [value, label] of CONTEXT_WINDOW_OPTIONS) windowSelect.appendChild(new Option(label, value));
    windowSelect.value = declaredWindow === undefined ? "profile" : (declaredWindow === null ? "unknown" : "declared");
    const windowInput = makeNumberInput(`${consumer}-provider-window-tokens`, typeof declaredWindow === "number" ? declaredWindow : undefined, "Whole tokens");
    windowInput.hidden = windowSelect.value !== "declared";
    windowSelect.addEventListener("change", () => {
      windowInput.hidden = windowSelect.value !== "declared";
    });

    const hint = document.createElement("p");
    hint.className = "form-note";
    const updateHint = () => {
      reservationInput.disabled=profileSelect.value==="legacy";
      const recommendation = contextBudget?.consumers?.[consumer]?.recommendation;
      const notes = [];
      if (profileSelect.value === "legacy") notes.push(consumer==="hal"?
        "Automatic input sizing leaves 4,096 units of headroom. Generation can continue beyond that. Choose a profile to customize headroom.":
        "Legacy review limits apply.");
      if (recommendation) notes.push(`Recommended: ${recommendation.profile}${recommendation.reason ? ` — ${recommendation.reason}` : ""}`);
      if (windowSelect.value === "profile") {
        notes.push(
          activeWindow !== null
            ? `Active provider profile declares ${contextNum(activeWindow)} tokens (operator-declared, not verified here).`
            : "Provider window undeclared: the conservative fallback capacity applies until a window is declared. The fallback is not a verified limit of any model.",
        );
      }
      hint.textContent = notes.join(" ");
    };
    updateHint();

    box.append(
      makeLabeled("Context profile", profileSelect),
      customWrap,
      makeLabeled("Input planning headroom", reservationInput, "Space to leave for output when packing input into a declared window. This does not cap generation."),
      makeLabeled("Generation limit (optional)",generationInput,"Blank uses provider defaults. Messages APIs that require a maximum use estimated room in the declared window or a 16,000-token fallback. Set a supported maximum if needed. Provider settings and spending controls still apply."),
      makeLabeled("Provider context window", windowSelect),
      windowInput,
      hint,
    );
    consumerState[consumer] = { profileSelect, customInputs, reservationInput, generationInput, windowSelect, windowInput };
    controls.appendChild(box);
  }

  const actions = document.createElement("div");
  actions.className = "view-actions";
  if (onSave) {
    actions.appendChild(makeBtn("Save budgets with preferences", "primary", null, onSave));
    controls.appendChild(actions);
  }

  const readConfiguration = () => {
    const configuration = {};
    const windows = {};
    for (const consumer of ["hal", "sal"]) {
      const state = consumerState[consumer];
      const name = consumer.toUpperCase();
      if (state.profileSelect.value !== "legacy") {
        const entry = { profile: state.profileSelect.value };
        if (entry.profile === "custom") {
          const custom = {};
          for (const [key, input] of Object.entries(state.customInputs)) {
            const raw = input.value.trim();
            if (raw === "") continue;
            const parsed = Number(raw);
            if (!Number.isInteger(parsed) || parsed <= 0) {
              throw new Error(`${name}: "${key}" must be a positive whole number.`);
            }
            custom[key] = parsed;
          }
          if (Object.keys(custom).length === 0) {
            throw new Error(`${name}: a custom profile needs at least one allocation.`);
          }
          entry.custom = custom;
        }
        const reservation = state.reservationInput.value.trim();
        if (reservation !== "") {
          const parsed = Number(reservation);
          if (!Number.isInteger(parsed) || parsed <= 0) throw new Error(`${name}: output reservation must be a positive whole number.`);
          entry.outputReservation = parsed;
        }
        configuration[consumer] = entry;
      }
      const generation=state.generationInput.value.trim();
      if(state.generationInput.validity.badInput || (generation!=="" && (!Number.isSafeInteger(Number(generation)) || Number(generation)<=0))){
        throw new Error(name+" generation limit must be a positive whole number or blank.");
      }
      if(generation!==""){
        configuration[consumer] ??= {profile:"automatic"};
        configuration[consumer].generationLimit=Number(generation);
      }
      if (state.windowSelect.value === "unknown") windows[consumer] = null;
      if (state.windowSelect.value === "declared") {
        const raw = state.windowInput.value.trim();
        const parsed = Number(raw);
        if (raw === "" || !Number.isInteger(parsed) || parsed <= 0) {
          throw new Error(`${name}: declare the provider context window as a positive whole number of tokens, or choose another option.`);
        }
        windows[consumer] = parsed;
      }
    }
    return {
      contextConfiguration: Object.keys(configuration).length > 0 ? configuration : null,
      providerContextWindowTokens: Object.keys(windows).length > 0 ? windows : null,
    };
  };

  const effective = document.createElement("div");
  effective.className = "ctx-effective";
  const effectiveTitle = document.createElement("h4");
  effectiveTitle.className = "inspector-subhead";
  effectiveTitle.textContent = "Effective budgets and observed consumption";
  effective.appendChild(effectiveTitle);
  const report = contextBudget ?? null;
  if (report === null) {
    const unavailable = document.createElement("p");
    unavailable.className = "muted-note";
    unavailable.textContent = "Effective budgets are unavailable right now (the context-budget report could not be loaded). Requested settings are still editable.";
    effective.appendChild(unavailable);
  } else {
    const recommendation = report.recommended ?? report.consumers?.hal?.recommendation ?? null;
    if (recommendation) {
      const unknown = /unknown/i.test(recommendation.reason);
      effective.appendChild(makeRow(
        "Recommended profile",
        `${unknown ? "Undetermined — " : ""}${recommendation.profile}${recommendation.reason ? ` — ${recommendation.reason}` : ""}${/fallback/i.test(recommendation.reason) ? " The fallback capacity is a conservative default, not a verified limit of any model." : ""}`,
      ));
    } else {
      effective.appendChild(makeRow("Recommended profile", "Undetermined: the provider context window is not declared."));
    }
    for (const consumer of ["hal", "sal"]) {
      const view = report.consumers?.[consumer];
      if (!view) continue;
      const rows = document.createElement("div");
      rows.className = "kv-grid";
      const title = `${consumer.toUpperCase()} — ${view.mode === "profile" ? `${view.profile} profile` : "legacy limits"}`;
      rows.append(
        makeRow(title, view.configured ? "configured" : "not configured", true),
        makeRow("Requested allocations", contextAllocationText(view.requested)),
        makeRow("Effective allocations", view.requested && view.effective && JSON.stringify(view.requested) !== JSON.stringify(view.effective)
          ? `${contextAllocationText(view.effective)} (clamped)`
          : contextAllocationText(view.effective)),
        ...(view.chatLimits?[makeRow("Chat input", "Target "+contextNum(view.chatLimits.softBudget)+" · Maximum "+contextNum(view.chatLimits.hardLimit)+" estimated tokens",true)]:[]),
        makeRow("Run limits", `soft ${contextNum(view.limits?.softBudget)} · hard ${contextNum(view.limits?.hardLimit)} · capacity ${contextNum(view.limits?.modelContextCapacity)}`, true),
        makeRow(
          "Provider window",
          view.providerContextWindowTokens === null
            ? "unknown — fallback capacity applied (conservative default, not a verified model limit)"
            : `${contextNum(view.providerContextWindowTokens)} (${view.providerWindowSource})`,
          true,
        ),
        makeRow("Input planning headroom",view.mode==="profile"?contextNum(view.outputReservation):"Default",true),
        makeRow("Generation",generationLabel(view),true),
        makeRow("Fallback applied", view.fallbackApplied ? "yes" : "no", true),
      );
      for (const note of view.notes ?? []) rows.appendChild(makeRow("Note", note));
      effective.appendChild(rows);
    }
    const observations = report.observations ?? [];
    const obsTitle = document.createElement("h4");
    obsTitle.className = "inspector-subhead";
    obsTitle.textContent = `Observed context consumption (${observations.length} snapshot${observations.length === 1 ? "" : "s"})`;
    effective.appendChild(obsTitle);
    if (observations.length === 0) {
      const none = document.createElement("p");
      none.className = "muted-note";
      none.textContent = "No context snapshots recorded yet; nothing has been consumed.";
      effective.appendChild(none);
    }
    for (const observation of observations) {
      const item = document.createElement("div");
      item.className = "compact-event";
      const top = document.createElement("div");
      top.className = "compact-event-head";
      const label = document.createElement("span");
      label.className = "mono";
      label.textContent = `${observation.consumer.toUpperCase()} · run ${observation.runId} · ${observation.profile} profile`;
      const usage = observation.usage;
      top.append(
        label,
        makePill(
          usage === "provider-reported" ? "provider tokens reported" : usage === "synthetic-mock" ? "synthetic mock — no provider tokens" : "estimated only",
          usage === "provider-reported" ? "healthy" : "muted",
        ),
      );
      const detail = document.createElement("p");
      detail.className = "compact-event-msg";
      const units = observation.estimatedUnits ?? {};
      const knowledge = observation.knowledge;
      const reported = observation.providerReported;
      const parts = [
        `Estimated ${contextNum(units.total)} units (instructions ${contextNum(units.instructions)}, evidence ${contextNum(units.evidence)}, measurements ${contextNum(units.reasoning)}, knowledge ${contextNum(units.knowledge)}, historical ${contextNum(units.historical)}, dependencies ${contextNum(units.dependencies)})`,
      ];
      if (knowledge) {
        const reasons = Object.entries(knowledge.omissionReasons ?? {})
          .map(([reason, count]) => `${count} × ${reason}`)
          .join(", ");
        parts.push(`Knowledge: ${contextNum(knowledge.includedUnits)} units (${knowledge.wholeDocuments} whole, ${knowledge.sections} sections), ${knowledge.omitted} omitted${reasons ? ` (${reasons})` : ""}`);
      }
      parts.push(
        reported
          ? `Provider reported: input ${contextNum(reported.input)} (uncached ${contextNum(reported.uncachedInput)}, cache read ${contextNum(reported.cacheRead)}), output ${contextNum(reported.output)}, reasoning ${contextNum(reported.reasoning)} [${reported.operation}]`
          : `Provider tokens: ${usage === "synthetic-mock" ? "none — synthetic mock run" : usage === "provider-called-without-token-counts" ? "the provider returned no token counts" : "not reported (no model call recorded for this consumer)"}`,
      );
      detail.textContent = parts.join(". ");
      const limitation = document.createElement("p");
      limitation.className = "muted-note";
      limitation.textContent = observation.limitation;
      item.append(top, detail, limitation);
      effective.appendChild(item);
    }
  }
  panel.append(heading, sub, controls, effective);
  return { panel, readConfiguration };
}

export function renderConfigurationView(container, ctx) {
  container.replaceChildren();
  const { settings, providers, system, contextBudget, enterToSend, onToggleEnterToSend, onSaveSettings, onResetSettings } = ctx;

  container.appendChild(makeViewHeader(
    "Settings",
    "Manage models, connections and workspace preferences.",
  ));



  const resourcePanel = document.createElement("section");
  resourcePanel.className = "panel-box";
  const rh = document.createElement("h3");
  rh.textContent = "Review & token limits";
  const rsub = document.createElement("p");
  rsub.className = "muted-note";
  rsub.textContent = "Validated by the local ODYSSEY backend before saving.";

  const form = document.createElement("form");
  form.className = "config-form";

  const makeField = (label, name, value, placeholder) => {
    const wrap = document.createElement("label");
    wrap.className = "field-label";
    const span = document.createElement("span");
    span.textContent = label;
    const input = document.createElement("input");
    input.type = "number";
    input.min = "1";
    input.name = name;
    input.placeholder = placeholder;
    if (typeof value === "number") input.value = String(value);
    wrap.append(span, input);
    return { wrap, input };
  };

  const soft = makeField("Soft input budget", "softBudget", settings?.limits?.softBudget, "Leave blank for default");
  const hard = makeField("Hard input limit", "hardLimit", settings?.limits?.hardLimit, "Leave blank for default");
  const cap = makeField("Model context capacity", "modelContextCapacity", settings?.limits?.modelContextCapacity, "Leave blank for default");

  const salWrap = document.createElement("label");
  salWrap.className = "check-field";
  const salCheck = document.createElement("input");
  salCheck.type = "checkbox";
  salCheck.checked = Boolean(settings?.defaultSal);
  const salLabel = document.createElement("span");
  salLabel.textContent = "Request SAL independent critic review by default on new runs";
  salWrap.append(salCheck, salLabel);

  const feedback = document.createElement("p");
  feedback.className = "form-note settings-message";
  feedback.setAttribute("role","alert");
  container.append(feedback);

  const btnRow = document.createElement("div");
  btnRow.className = "view-actions";
  const saveBtn = document.createElement("button");
  saveBtn.type = "submit";
  saveBtn.className = "btn btn-primary";
  saveBtn.textContent = "Save preferences";
  const resetBtn = makeBtn("Reset review and context", "ghost", null, async () => {
    if(!confirm("Restore review preferences and both context budgets to their defaults?"))return;
    feedback.textContent = "";
    try {
      await onResetSettings();
      feedback.textContent = "Preferences reset to defaults.";
    } catch (err) {
      feedback.textContent = err instanceof Error ? err.message : "Reset failed.";
    }
  });
  btnRow.append(saveBtn, resetBtn);

  form.append(soft.wrap, hard.wrap, cap.wrap, salWrap, btnRow);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    feedback.textContent = "";
    const vals = [soft.input.value.trim(), hard.input.value.trim(), cap.input.value.trim()];
    let limits = null;
    if (vals.some((v) => v !== "")) {
      if (vals.some((v) => v === "")) {
        feedback.textContent = "Fill all three token limit fields or leave all blank for defaults.";
        return;
      }
      limits = {
        softBudget: Number(vals[0]),
        hardLimit: Number(vals[1]),
        modelContextCapacity: Number(vals[2]),
      };
    }
    try {
      await onSaveSettings({
        limits,
        defaultSal: salCheck.checked,
        ...contextPanel.readConfiguration(),
      });
      feedback.textContent = "Saved.";
    } catch (err) {
      feedback.textContent = err instanceof Error ? err.message : "Save failed.";
    }
  });

  resourcePanel.append(rh, rsub, form);


  const contextPanel = buildContextBudgetControls({
    settings,
    providers,
    contextBudget,
    onSave: () => form.requestSubmit(),
  });


  const providerPanel = document.createElement("section");
  providerPanel.className = "panel-box";
  const ph = document.createElement("h3");
  ph.textContent = "Model providers & server-side credentials";
  const psub = document.createElement("p");
  psub.className = "muted-note";
  psub.textContent = "Manage models and keys in AI models and Connections. Custom endpoints come from server profiles.";
  providerPanel.append(ph, psub);

  if (providers?.active) {
    const activeRows = document.createElement("div");
    activeRows.className = "kv-grid";
    activeRows.append(
      makeRow("Active mode", providers.active.mode, true),
      makeRow("Active provider", providers.active.provider, true),
      makeRow("Active model", providers.active.model, true),
      makeRow("Endpoint host", providers.active.endpointHost ?? "N/A", true),
      makeRow("Credential env var", providers.active.credentialEnvVar ?? "N/A", true),
      makeRow("Credential present", providers.active.credentialConfigured === null ? "N/A" : (providers.active.credentialConfigured ? "Configured on server" : "Missing on server"), true),
    );
    providerPanel.appendChild(activeRows);
  }

  if (providers?.profiles && providers.profiles.length > 0) {
    const listTitle = document.createElement("h4");
    listTitle.className = "inspector-subhead";
    listTitle.textContent = "Known non-secret profiles";
    providerPanel.appendChild(listTitle);
    for (const prof of providers.profiles) {
      const item = document.createElement("div");
      item.className = "compact-event";
      const top = document.createElement("div");
      top.className = "compact-event-head";
      const name = document.createElement("span");
      name.className = "mono";
      name.textContent = `${prof.name} (${prof.model})`;
      top.append(name, makePill(prof.credentialConfigured ? "env ready" : "env unset", prof.credentialConfigured ? "healthy" : "muted"));
      const sub = document.createElement("p");
      sub.className = "compact-event-msg mono";
      sub.textContent = `${prof.protocol} · ${prof.baseUrlHost} · ${prof.credentialEnvVar ?? "none"}`;
      item.append(top, sub);
      providerPanel.appendChild(item);
    }
  }


  const convPanel = document.createElement("section");
  convPanel.className = "panel-box";
  const ch = document.createElement("h3");
  ch.textContent = "Conversation & workspace behavior";
  const enterLabel = document.createElement("label");
  enterLabel.className = "check-field";
  const enterBox = document.createElement("input");
  enterBox.type = "checkbox";
  enterBox.checked = enterToSend;
  enterBox.addEventListener("change", () => onToggleEnterToSend(enterBox.checked));
  const enterSpan = document.createElement("span");
  enterSpan.textContent = "Press Enter to send messages (Shift+Enter inserts a newline)";
  enterLabel.append(enterBox, enterSpan);

  const storageInfo = document.createElement("div");
  storageInfo.className = "kv-grid";
  storageInfo.append(
    makeRow("MONOLITH storage", system?.components?.monolith?.persistenceMode ?? "local-sqlite", true),
    makeRow("Browser storage", "Disabled (session stays in memory & server SQLite)", true),
    makeRow("Theme", "ODYSSEY Dark Workstation (fixed)", true),
  );
  convPanel.append(ch, enterLabel);
  const privacy=document.createElement("section");
  privacy.className="panel-box";
  privacy.append(storageInfo);
  const policy=document.createElement("p");
  policy.className="muted-note";
  policy.textContent="Keys stay in your system vault or server environment. Messages, selected context and history may be sent to a configured provider. Connection names, presets and usage counters stay in a local settings database.";
  privacy.append(policy);
  settingsShell(container,ctx,{general:convPanel,review:resourcePanel,context:contextPanel.panel,privacy,advanced:providerPanel});
}
