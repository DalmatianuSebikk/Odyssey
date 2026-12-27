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

function slugifyMissionName(raw) {
  const slug = String(raw ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return slug || `mission-${Date.now().toString(36)}`;
}

function humanizeArtifactKind(kind) {
  switch (kind) {
    case "chat-command-output": return "Shell";
    case "chat-python-output": return "Python";
    case "chat-mcp-output": return "MCP";
    case "chat-conversation-history": return "Chat";
    case "field-web-acquisition": return "HTTP";
    case "field-command-result": return "Worker";
    default: return kind ? kind.replace(/[-_]+/g, " ") : "Record";
  }
}

function formatEvidenceHeadline(sourceId, artifactKind, fallbackId) {
  const raw = String(sourceId ?? "").trim();
  if (!raw) return `${humanizeArtifactKind(artifactKind)} · ${fallbackId ?? "evidence"}`;
  if (raw.startsWith("cmd:") || raw.startsWith("mcp-cmd:")) {
    const cmd = raw.replace(/^(?:mcp-)?cmd:/, "").trim();
    return cmd.length > 90 ? `${cmd.slice(0, 89)}…` : cmd;
  }
  if (raw.startsWith("python:") || raw.startsWith("py:") || raw.startsWith("mcp-py:")) {
    const body = raw.replace(/^(?:python|mcp-py|py):/, "").trim();
    const urlPathMatch = body.match(/\/\/[^/\s'"]+(\/[A-Za-z0-9._/-]+)/) ?? body.match(/(?:^|[\s'"=(])(\/[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)+)/);
    if (urlPathMatch && urlPathMatch[1]) {
      return `Python probe · ${urlPathMatch[1].slice(0, 72)}`;
    }
    const meaningful = body
      .split(/[\n;]+/)
      .map((line) => line.trim())
      .find((line) => line && !/^(?:import|from)\s+/i.test(line));
    if (meaningful) {
      const clean = meaningful.replace(/^#\s*/, "");
      return `Python · ${clean.length > 72 ? `${clean.slice(0, 71)}…` : clean}`;
    }
    return `Python script · ${(fallbackId ?? "").slice(-8) || "run"}`;
  }
  if (raw.startsWith("mcp:")) {
    return raw.slice(4).trim();
  }
  return raw.length > 92 ? `${raw.slice(0, 91)}…` : raw;
}

function prettyOutputText(text) {
  const parsed = tryParseJson(text);
  if (parsed !== null) {
    return { text: JSON.stringify(parsed, null, 2), lang: "json" };
  }
  return { text, lang: "stdout" };
}

function tryParseJson(text) {
  if (typeof text !== "string") return null;
  const trimmed = text.trim();
  if (!trimmed || (trimmed[0] !== "{" && trimmed[0] !== "[")) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

function makeCodeBlock(label, text, lang = "") {
  const wrap = document.createElement("div");
  wrap.className = "ev-block";
  const bar = document.createElement("div");
  bar.className = "ev-block-bar";
  const titleWrap = document.createElement("div");
  titleWrap.className = "ev-block-title";
  const lbl = document.createElement("span");
  lbl.textContent = label;
  titleWrap.appendChild(lbl);
  if (lang) {
    const tag = document.createElement("span");
    tag.className = "ev-lang-tag mono";
    tag.textContent = lang;
    titleWrap.appendChild(tag);
  }
  bar.append(titleWrap, createCopyButton(() => text, "Copy"));
  const pre = document.createElement("pre");
  pre.className = "ev-code mono";
  pre.textContent = text;
  wrap.append(bar, pre);
  return wrap;
}

function renderFormattedEvidence(host, rec) {
  const raw = rec.rawContent ?? "";
  const parsed = tryParseJson(raw);

  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    const isToolPayload =
      typeof parsed.tool === "string" ||
      typeof parsed.command === "string" ||
      typeof parsed.stdout === "string" ||
      typeof parsed.output === "string";
    if (isToolPayload) {
      const strip = document.createElement("div");
      strip.className = "ev-pill-strip";
      const kindLabel =
        parsed.tool === "odyssey_python" || parsed.tool === "odyssey_worker_python" || rec.artifactKind === "chat-python-output"
          ? "Python script"
          : parsed.tool === "odyssey_command" || parsed.tool === "odyssey_worker_command" || rec.artifactKind === "chat-command-output"
            ? "Shell command"
            : parsed.tool === "odyssey_mcp_call" || rec.artifactKind === "chat-mcp-output"
              ? `MCP · ${parsed.server ?? "tool"}${parsed.mcpTool ? `/${parsed.mcpTool}` : ""}`
              : (parsed.tool ?? humanizeArtifactKind(rec.artifactKind));
      strip.appendChild(makePill(kindLabel, "neutral"));
      if (typeof parsed.exitCode === "number") {
        strip.appendChild(makePill(`Exit ${parsed.exitCode}`, parsed.exitCode === 0 ? "healthy" : "error"));
      }
      if (typeof parsed.durationMs === "number") {
        strip.appendChild(makePill(fmtMs(parsed.durationMs), "muted"));
      }
      host.appendChild(strip);

      if (typeof parsed.command === "string" && parsed.command.trim()) {
        host.appendChild(makeCodeBlock("Command", parsed.command.trim(), "sh"));
      }
      if (typeof parsed.source === "string" && parsed.source.trim()) {
        host.appendChild(makeCodeBlock("Python source", parsed.source.trim(), "py"));
      }
      if (parsed.arguments && typeof parsed.arguments === "object") {
        host.appendChild(makeCodeBlock("Arguments", JSON.stringify(parsed.arguments, null, 2), "json"));
      }
      const stdout = typeof parsed.stdout === "string" ? parsed.stdout : typeof parsed.output === "string" ? parsed.output : "";
      const content = typeof parsed.content === "string" ? parsed.content : "";
      if (stdout.trim()) {
        const formatted = prettyOutputText(stdout);
        host.appendChild(makeCodeBlock("Output", formatted.text, formatted.lang));
      } else if (content.trim()) {
        const formatted = prettyOutputText(content);
        host.appendChild(makeCodeBlock(typeof parsed.title === "string" ? parsed.title : "Recorded content", formatted.text, formatted.lang === "json" ? "json" : "text"));
      }
      if (typeof parsed.stderr === "string" && parsed.stderr.trim()) {
        host.appendChild(makeCodeBlock("Standard error", parsed.stderr, "stderr"));
      }
      if (!stdout.trim() && !content.trim() && !(typeof parsed.stderr === "string" && parsed.stderr.trim())) {
        const emptyNote = document.createElement("p");
        emptyNote.className = "muted-note";
        emptyNote.textContent = "Command completed with no console output.";
        host.appendChild(emptyNote);
      }
      return;
    }

    if (Array.isArray(parsed.messages)) {
      const list = document.createElement("div");
      list.className = "ev-chat-list";
      for (const m of parsed.messages) {
        if (!m || typeof m !== "object") continue;
        const card = document.createElement("div");
        card.className = m.role === "operator" ? "ev-chat-msg is-operator" : "ev-chat-msg";
        const role = document.createElement("span");
        role.className = "ev-chat-role mono";
        role.textContent = m.role === "operator" ? "Operator" : "HAL";
        const body = document.createElement("pre");
        body.className = "ev-chat-text";
        body.textContent = String(m.content ?? "");
        card.append(role, body);
        list.appendChild(card);
      }
      host.appendChild(list);
      return;
    }

    if (typeof parsed.url === "string" || typeof parsed.status === "number" || typeof parsed.statusCode === "number") {
      const strip = document.createElement("div");
      strip.className = "ev-pill-strip";
      const code = typeof parsed.status === "number" ? parsed.status : parsed.statusCode;
      if (typeof parsed.method === "string") strip.appendChild(makePill(parsed.method.toUpperCase(), "neutral"));
      if (typeof code === "number") strip.appendChild(makePill(`HTTP ${code}`, code >= 200 && code < 400 ? "healthy" : "warning"));
      if (typeof parsed.url === "string") {
        const u = document.createElement("code");
        u.className = "mono ev-url-chip";
        u.textContent = parsed.url;
        strip.appendChild(u);
      }
      host.appendChild(strip);
      host.appendChild(makeCodeBlock("Structured HTTP capture", JSON.stringify(parsed, null, 2), "json"));
      return;
    }

    host.appendChild(makeCodeBlock("Structured JSON", JSON.stringify(parsed, null, 2), "json"));
    return;
  }

  host.appendChild(makeCodeBlock("Artifact content", raw || "(empty)", rec.mediaType || "text"));
}

export function renderMissionsView(container, ctx) {
  const previous=container.querySelector(".record-search");
  container.replaceChildren();
  const { missions, activeMissionId, missionDetail, conversations, onSelectMission, onOpenConversation, onCreateMission, onStartField, onOpenRunDialog, onRunAction, onNavigate } = ctx;

  const startChatBtn = makeBtn("New chat", "ghost", "conversation", () => onNavigate("conversation", activeMissionId || "general"));
  container.appendChild(makeViewHeader(
    "Missions",
    "Organize targets, chats, autonomous web surveys, and saved evidence.",
    [startChatBtn],
  ));

  // Compact single-row Web Survey launcher (ADR 0086) above the split view so the mission list stays immediately visible.
  const surveyBar = document.createElement("section");
  surveyBar.className = "panel-box survey-bar";
  const surveyForm = document.createElement("form");
  surveyForm.className = "survey-bar-form";
  const surveyBadge = makePill("Web Survey", "neutral");
  const surveyOrigins = document.createElement("input");
  surveyOrigins.setAttribute("aria-label", "Target origins");
  surveyOrigins.className = "survey-bar-input";
  surveyOrigins.name = "origins";
  surveyOrigins.placeholder = "Target URL for autonomous survey (e.g. http://127.0.0.1:3000)";
  surveyOrigins.required = true;
  surveyOrigins.autocomplete = "off";
  const surveyDepth = document.createElement("select");
  surveyDepth.setAttribute("aria-label", "Survey depth");
  surveyDepth.className = "select-control";
  surveyDepth.name = "depth";
  for (const [value, label] of [
    ["read-only", "Read-only"],
    ["active", "Active"],
    ["full", "Full depth"],
  ]) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    surveyDepth.appendChild(option);
  }
  surveyDepth.value = "full";
  const surveySubmit = document.createElement("button");
  surveySubmit.type = "submit";
  surveySubmit.className = "btn btn-primary";
  surveySubmit.textContent = "Start survey";
  const surveyStatus = document.createElement("p");
  surveyStatus.className = "form-note survey-bar-status";
  surveyStatus.setAttribute("role", "status");
  surveyForm.append(surveyBadge, surveyOrigins, surveyDepth, surveySubmit);
  surveyForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    surveyStatus.textContent = "";
    surveySubmit.disabled = true;
    const origins = surveyOrigins.value.trim();
    const depth = surveyDepth.value;
    surveyStatus.textContent = `Starting ${depth} survey of ${origins}…`;
    try {
      await onStartField({ origins, depth });
      surveyOrigins.value = "";
      surveyStatus.textContent = "";
    } catch (err) {
      surveyStatus.textContent = err instanceof Error ? err.message : "Unable to start the survey.";
    } finally {
      surveySubmit.disabled = false;
    }
  });
  surveyBar.append(surveyForm, surveyStatus);
  container.appendChild(surveyBar);

  const grid = document.createElement("div");
  grid.className = "split-view";

  const leftCol = document.createElement("div");
  leftCol.className = "split-list-col";

  // Simple project/mission creation: only a friendly Name + optional Target/Scope.
  const createBox = document.createElement("details");
  createBox.className = "panel-box";
  const createSummary = document.createElement("summary");
  createSummary.className = "panel-summary";
  createSummary.textContent = "New mission workspace";
  createBox.appendChild(createSummary);

  const form = document.createElement("form");
  form.className = "inline-form";
  const titleInput = document.createElement("input");
  titleInput.setAttribute("aria-label", "Mission name");
  titleInput.name = "title";
  titleInput.placeholder = "Mission name (e.g. Juice Shop Pentest)";
  titleInput.required = true;
  const objInput = document.createElement("textarea");
  objInput.setAttribute("aria-label", "Target or scope");
  objInput.name = "objective";
  objInput.rows = 2;
  objInput.placeholder = "Target URL, scope notes, or exclusions (optional)";

  const advancedId = document.createElement("details");
  advancedId.className = "inline-advanced";
  const advSum = document.createElement("summary");
  advSum.textContent = "Custom ID (optional)";
  const idInput = document.createElement("input");
  idInput.setAttribute("aria-label", "Mission ID");
  idInput.name = "missionId";
  idInput.placeholder = "Auto-generated from name";
  idInput.pattern = "[A-Za-z0-9_.:-]{1,128}";
  advancedId.append(advSum, idInput);

  const formStatus = document.createElement("p");
  formStatus.className = "form-note";
  const submit = document.createElement("button");
  submit.type = "submit";
  submit.className = "btn btn-primary";
  submit.textContent = "Create mission";
  form.append(titleInput, objInput, advancedId, submit, formStatus);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    formStatus.textContent = "";
    const title = titleInput.value.trim();
    const missionId = idInput.value.trim() || slugifyMissionName(title);
    try {
      await onCreateMission({
        missionId,
        title,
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

  const list = document.createElement("div");
  list.className = "record-list";
  if (!missions || missions.length === 0) {
    const empty = document.createElement("p");
    empty.className = "muted-note";
    empty.textContent = "No missions yet. Start a Web Survey above, create a mission workspace, or describe a target in Chat.";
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
      top.append(title, makePill(mission.latestState ?? "active", stateTone));

      const statsLine = document.createElement("div");
      statsLine.className = "record-meta";
      statsLine.textContent = `${mission.conversationCount} chat${mission.conversationCount === 1 ? "" : "s"} · ${mission.evidenceCount} evidence${mission.runCount ? ` · ${mission.runCount} run${mission.runCount === 1 ? "" : "s"}` : ""}`;

      const obj = document.createElement("p");
      obj.className = "record-sub";
      obj.textContent = mission.objective || "No target notes yet.";

      btn.title = `ID: ${mission.missionId}`;
      btn.append(top, statsLine, obj);
      btn.addEventListener("click", () => onSelectMission(mission.missionId));
      list.appendChild(btn);
    }
  }
  leftCol.appendChild(list);
  if (missions?.length) filterList(leftCol, list, "missions", "all", previous);

  const rightCol = document.createElement("div");
  rightCol.className = "split-detail-col";

  if (!activeMissionId || !missionDetail) {
    const empty = document.createElement("div");
    empty.className = "panel-box empty-box";
    const h = document.createElement("h3");
    h.textContent = "Select a mission";
    const p = document.createElement("p");
    p.className = "muted-note";
    p.textContent = "Pick a mission on the left to open its chats, view web survey progress, or inspect saved evidence.";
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
    const idRow = document.createElement("div");
    idRow.className = "mission-submeta";
    const updatedTag = document.createElement("span");
    updatedTag.className = "muted-ts";
    updatedTag.textContent = `Updated ${fmtTime(m.updatedAt)}`;
    const copyIdBtn = createCopyButton(() => m.missionId, "Copy ID");
    copyIdBtn.title = m.missionId;
    idRow.append(updatedTag, copyIdBtn);
    info.append(h2, idRow);

    const actions = document.createElement("div");
    actions.className = "view-actions";
    actions.append(
      makeBtn("Open chat", "ghost", "conversation", () => onNavigate("conversation", m.missionId)),
      makeBtn("Investigation", "ghost", "investigation", () => onNavigate("investigation", m.missionId)),
      makeBtn("Evidence", "ghost", "evidence", () => onNavigate("evidence", m.missionId)),
    );
    head.append(info, actions);

    const obj = document.createElement("p");
    obj.className = "mission-objective-text";
    obj.textContent = m.objective || "No target or scope notes recorded yet.";

    summaryPanel.append(head, obj);
    rightCol.appendChild(summaryPanel);

    const missionChats = (conversations ?? []).filter((c) => c.missionId === m.missionId);
    const chatsPanel = document.createElement("section");
    chatsPanel.className = "panel-box";
    const chatsHead = document.createElement("div");
    chatsHead.className = "panel-row";
    const ch = document.createElement("h3");
    ch.textContent = `Chats (${missionChats.length})`;
    chatsHead.append(ch, makeBtn("New chat in mission", "ghost", "plus", () => onNavigate("conversation", m.missionId)));
    chatsPanel.appendChild(chatsHead);

    if (missionChats.length === 0) {
      const noChats = document.createElement("p");
      noChats.className = "muted-note";
      noChats.textContent = "No chats in this mission yet. Click 'Open chat' to start probing or analyzing.";
      chatsPanel.appendChild(noChats);
    } else {
      const chatList = document.createElement("div");
      chatList.className = "mission-chat-list";
      for (const conv of missionChats) {
        const row = document.createElement("button");
        row.type = "button";
        row.className = "mission-chat-row";
        const cTitle = document.createElement("span");
        cTitle.className = "mission-chat-title";
        cTitle.textContent = conv.title || "Untitled chat";
        const cTime = document.createElement("span");
        cTime.className = "muted-ts mono";
        cTime.textContent = fmtTime(conv.updatedAt);
        row.append(cTitle, cTime);
        row.addEventListener("click", () => {
          if (onOpenConversation) onOpenConversation(conv);
          else onNavigate("conversation", m.missionId);
        });
        chatList.appendChild(row);
      }
      chatsPanel.appendChild(chatList);
    }
    rightCol.appendChild(chatsPanel);

    const fieldSlot = document.createElement("div");
    fieldSlot.className = "mission-field-slot";
    rightCol.appendChild(fieldSlot);

    const advDetails = document.createElement("details");
    advDetails.className = "panel-box advanced-lab-box";
    const advSummary = document.createElement("summary");
    advSummary.className = "panel-summary";
    advSummary.textContent = `Advanced & Lab tools · ${missionDetail.runs.length} analysis run${missionDetail.runs.length === 1 ? "" : "s"}`;
    advDetails.appendChild(advSummary);

    const advBody = document.createElement("div");
    advBody.className = "advanced-lab-body";

    const runsHead = document.createElement("div");
    runsHead.className = "panel-row";
    const rh = document.createElement("h4");
    rh.className = "inspector-subhead";
    rh.textContent = `Offline fixture & domain runs (${missionDetail.runs.length})`;
    runsHead.append(rh, makeBtn("Start fixture run", "ghost", "play", () => onOpenRunDialog(m.missionId)));
    advBody.appendChild(runsHead);

    if (missionDetail.runs.length === 0) {
      const noRuns = document.createElement("p");
      noRuns.className = "muted-note";
      noRuns.textContent = "No offline analysis runs recorded. Chat sessions and web surveys run automatically without needing fixture runs.";
      advBody.appendChild(noRuns);
    } else {
      for (const run of missionDetail.runs) {
        const card = document.createElement("div");
        card.className = "run-card";
        const top = document.createElement("div");
        top.className = "panel-row";
        const left = document.createElement("div");
        const title = document.createElement("span");
        title.className = "mono";
        title.textContent = `${run.domainId} · ${run.questionId}`;
        const ts = document.createElement("div");
        ts.className = "muted-ts mono";
        ts.textContent = `${run.runId}${run.isMock ? " · mock" : ""}`;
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
        advBody.appendChild(card);
      }
    }

    const labSlot = document.createElement("div");
    labSlot.className = "advanced-lab-slot";
    advBody.appendChild(labSlot);
    advDetails.appendChild(advBody);
    rightCol.appendChild(advDetails);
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
    opt.textContent = m.title || m.missionId;
    if (m.missionId === activeMissionId) opt.selected = true;
    picker.appendChild(opt);
  }
  picker.addEventListener("change", () => {
    if (picker.value) onSelectMission(picker.value);
  });

  container.appendChild(makeViewHeader(
    "Investigation",
    "Review findings, captured tool activity, and independent SAL checks.",
    [picker],
  ));

  if (!activeMissionId || !investigation) {
    const box = document.createElement("div");
    box.className = "panel-box empty-box";
    const h = document.createElement("h3");
    h.textContent = "No mission selected";
    const p = document.createElement("p");
    p.className = "muted-note";
    p.textContent = "Select a mission above to review findings, captured evidence, and SAL checks.";
    box.append(h, p);
    container.appendChild(box);
    return;
  }

  const findingsCount = investigation.findings?.length ?? 0;
  const obsCount = investigation.observations?.length ?? 0;
  const salCount = investigation.salReviews?.length ?? 0;
  const rejectedCount = investigation.rejectedOutputs?.length ?? 0;
  const unresolvedCount = investigation.unresolvedQuestions?.length ?? 0;
  const reviewsCount = salCount + rejectedCount + unresolvedCount + (investigation.contextReports?.length ?? 0);

  let activeTab = findingsCount > 0 ? "findings" : obsCount > 0 ? "activity" : "findings";
  const tabPanels = {};
  const tabButtons = {};

  const tabBar = document.createElement("div");
  tabBar.className = "inv-tabs";
  tabBar.setAttribute("role", "tablist");

  function setTab(id) {
    activeTab = id;
    for (const [key, panel] of Object.entries(tabPanels)) {
      panel.hidden = key !== id;
    }
    for (const [key, btn] of Object.entries(tabButtons)) {
      const selected = key === id;
      btn.className = selected ? "inv-tab active" : "inv-tab";
      btn.setAttribute("aria-selected", String(selected));
    }
  }

  for (const [id, label, count] of [
    ["findings", "Findings", findingsCount],
    ["activity", "Activity & Evidence", obsCount],
    ["reviews", "Reviews & Graph", reviewsCount],
  ]) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute("role", "tab");
    btn.className = id === activeTab ? "inv-tab active" : "inv-tab";
    btn.setAttribute("aria-selected", String(id === activeTab));
    const lbl = document.createElement("span");
    lbl.textContent = label;
    const badge = document.createElement("span");
    badge.className = "inv-tab-count mono";
    badge.textContent = fmtNum(count);
    btn.append(lbl, badge);
    btn.addEventListener("click", () => setTab(id));
    tabButtons[id] = btn;
    tabBar.appendChild(btn);
  }

  container.append(tabBar);

  const findingsPane = document.createElement("div");
  findingsPane.className = "inv-pane";
  tabPanels.findings = findingsPane;

  const activityPane = document.createElement("div");
  activityPane.className = "inv-pane";
  tabPanels.activity = activityPane;

  const reviewsPane = document.createElement("div");
  reviewsPane.className = "inv-pane";
  tabPanels.reviews = reviewsPane;

  const objPanel = document.createElement("section");
  objPanel.className = "panel-box";
  const objHead = document.createElement("h3");
  objHead.textContent = "Validated assessments & findings";
  objPanel.appendChild(objHead);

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
  findingsPane.appendChild(objPanel);

  const obsPanel = document.createElement("section");
  obsPanel.className = "panel-box";
  const obsTitle = document.createElement("h3");
  obsTitle.textContent = `Captured activity & evidence (${obsCount})`;
  obsPanel.appendChild(obsTitle);
  if (obsCount === 0) {
    const empty = document.createElement("p");
    empty.className = "muted-note";
    empty.textContent = "No captured evidence yet. Tool runs, scripts, and web survey observations appear here automatically.";
    obsPanel.appendChild(empty);
  } else {
    for (const obs of investigation.observations) {
      const row = document.createElement("div");
      row.className = "compact-event";
      const head = document.createElement("div");
      head.className = "compact-event-head";
      const left = document.createElement("div");
      left.className = "obs-title-row";
      const kindPill = makePill(humanizeArtifactKind(obs.artifactKind), "neutral");
      const lbl = document.createElement("span");
      lbl.className = "obs-headline";
      lbl.textContent = formatEvidenceHeadline(obs.sourceId, obs.artifactKind, obs.evidenceId);
      left.append(kindPill, lbl);
      head.append(left, makeBtn("Open viewer", "ghost", "evidence", () => onOpenEvidence(activeMissionId, obs.evidenceId)));
      const sub = document.createElement("p");
      sub.className = "compact-event-msg muted-ts";
      sub.textContent = `${obs.basis}${obs.synthetic ? " · synthetic" : ""} · ${obs.mediaType}`;
      row.append(head, sub);
      obsPanel.appendChild(row);
    }
  }
  activityPane.appendChild(obsPanel);

  let hasReviewPanels = false;
  if (investigation.rejectedOutputs && investigation.rejectedOutputs.length > 0) {
    hasReviewPanels = true;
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
    reviewsPane.appendChild(rejPanel);
  }

  if (investigation.contextReports?.length) {
    hasReviewPanels = true;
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
    reviewsPane.appendChild(panel);
  }

  if (investigation.salReviews && investigation.salReviews.length > 0) {
    hasReviewPanels = true;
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
    reviewsPane.appendChild(salPanel);
  }

  if (investigation.unresolvedQuestions && investigation.unresolvedQuestions.length > 0) {
    hasReviewPanels = true;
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
    reviewsPane.appendChild(qPanel);
  }

  if (investigation.graph && investigation.graph.nodes.length > 0) {
    hasReviewPanels = true;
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
    reviewsPane.appendChild(graphPanel);
  }

  if (!hasReviewPanels) {
    const empty = document.createElement("div");
    empty.className = "panel-box empty-box";
    const p = document.createElement("p");
    p.className = "muted-note";
    p.textContent = "No SAL reviews, rejected outputs, or relationship graph entries recorded for this mission yet.";
    empty.appendChild(p);
    reviewsPane.appendChild(empty);
  }

  container.append(findingsPane, activityPane, reviewsPane);
  setTab(activeTab);
}

export function renderEvidenceView(container, ctx) {
  const previous=container.querySelector(".record-search");
  container.replaceChildren();
  const { missions, filterMissionId, records, selectedEvidence, onFilterMission, onSelectEvidence } = ctx;
  const missionTitles = new Map((missions ?? []).map((m) => [m.missionId, m.title || m.missionId]));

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
    opt.textContent = m.title || m.missionId;
    if (m.missionId === filterMissionId) opt.selected = true;
    filter.appendChild(opt);
  }
  filter.addEventListener("change", () => onFilterMission(filter.value || null));

  container.appendChild(makeViewHeader(
    "Evidence",
    "Inspect formatted tool runs, scripts, HTTP captures, and original read-only artifacts.",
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
    empty.textContent = "No evidence stored yet for this scope.";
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
      src.className = "record-title";
      src.textContent = formatEvidenceHeadline(rec.provenance?.sourceId, rec.artifactKind, rec.evidenceId);
      const cited = (rec.linkedClaimIds?.length ?? 0) > 0;
      top.append(src, makePill(humanizeArtifactKind(rec.artifactKind), cited ? "healthy" : "neutral"));

      const meta = document.createElement("div");
      meta.className = "record-meta";
      meta.textContent = `${missionTitles.get(rec.missionId) ?? rec.missionId} · ${fmtTime(rec.provenance?.ingestedAt)}`;

      btn.title = `${rec.evidenceId} · ${rec.contentHash ?? ""}`;
      btn.append(top, meta);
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
    h.textContent = "Inspect evidence";
    const p = document.createElement("p");
    p.className = "muted-note";
    p.textContent = "Select an item on the left to view formatted commands, scripts, outputs, or verify its raw integrity hash.";
    empty.append(h, p);
    detailCol.appendChild(empty);
  } else {
    const panel = document.createElement("section");
    panel.className = "panel-box";
    const head = document.createElement("div");
    head.className = "panel-row";
    const titleWrap = document.createElement("div");
    const title = document.createElement("h2");
    title.textContent = formatEvidenceHeadline(selectedEvidence.provenance?.sourceId, selectedEvidence.artifactKind, selectedEvidence.evidenceId);
    const subtitle = document.createElement("span");
    subtitle.className = "muted-ts";
    subtitle.textContent = `${missionTitles.get(selectedEvidence.missionId) ?? selectedEvidence.missionId} · ${fmtTime(selectedEvidence.provenance?.ingestedAt)}`;
    titleWrap.append(title, subtitle);

    const viewActions = document.createElement("div");
    viewActions.className = "view-actions";
    const toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "btn btn-ghost";
    toggleBtn.textContent = "Raw JSON";
    viewActions.append(toggleBtn, createCopyButton(() => selectedEvidence.rawContent ?? "", "Copy raw"));
    head.append(titleWrap, viewActions);
    panel.appendChild(head);

    const formattedHost = document.createElement("div");
    formattedHost.className = "ev-formatted";
    renderFormattedEvidence(formattedHost, selectedEvidence);

    const rawHost = document.createElement("div");
    rawHost.hidden = true;
    const rawPre = document.createElement("pre");
    rawPre.className = "raw-evidence";
    rawPre.textContent = selectedEvidence.rawContent ?? "";
    rawHost.appendChild(rawPre);

    let showingRaw = false;
    toggleBtn.addEventListener("click", () => {
      showingRaw = !showingRaw;
      formattedHost.hidden = showingRaw;
      rawHost.hidden = !showingRaw;
      toggleBtn.textContent = showingRaw ? "Formatted view" : "Raw JSON";
    });

    panel.append(formattedHost, rawHost);

    const metaDetails = document.createElement("details");
    metaDetails.className = "ev-meta-details";
    const metaSum = document.createElement("summary");
    metaSum.textContent = `Provenance & integrity · ${(selectedEvidence.contentHash ?? "").slice(0, 20)}…`;
    const metaGrid = document.createElement("div");
    metaGrid.className = "kv-grid";
    metaGrid.append(
      makeRow("Evidence ID", selectedEvidence.evidenceId, true),
      makeRow("Mission ID", selectedEvidence.missionId, true),
      makeRow("Artifact kind", selectedEvidence.artifactKind, true),
      makeRow("Media type", selectedEvidence.mediaType, true),
      makeRow("Integrity hash", selectedEvidence.contentHash, true),
      makeRow("Trust class", selectedEvidence.trustClass, true),
      makeRow("Basis", `${selectedEvidence.basis}${selectedEvidence.synthetic ? " (synthetic)" : ""}`, true),
    );
    metaDetails.append(metaSum, metaGrid);
    panel.appendChild(metaDetails);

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

  const primaryCards = [
    ["Active model", telemetry.model ?? "N/A", `${telemetry.model ?? "N/A"} (${telemetry.mode ?? "mock"})`],
    ["Context used", fmtPct(cw.utilizationPct), null],
    ["Input tokens", fmtNum(pr.inputTokens), null],
    ["Output tokens", fmtNum(pr.outputTokens), null],
    ["Cached reads", fmtNum(pr.cachedReadTokens), null],
    ["Avg duration", fmtMs(perf.avgLatencyMs), null],
    ["Last duration", fmtMs(perf.lastLatencyMs), null],
    ["Throughput", perf.tokensPerSecond !== null && perf.tokensPerSecond !== undefined ? `${perf.tokensPerSecond} tok/s` : "N/A", null],
  ];

  const extraCards = [
    ["Reasoning tokens", fmtNum(pr.reasoningTokens)],
    ["AE-35 est. input", fmtNum(le.inputUnits)],
    ["AE-35 est. output", fmtNum(le.outputUnits)],
    ["Last TTFT", fmtMs(perf.lastTtftMs)],
    ["Usage records", fmtNum(perf.totalRecords)],
    ["Retry attempts", fmtNum(perf.retryCount)],
    ["Reported cost", pr.costUsd !== null && pr.costUsd !== undefined ? `$${pr.costUsd}` : "N/A"],
    ["Mode", telemetry.mode ?? "mock"],
  ];

  const buildMetricGrid = (rows) => {
    const g = document.createElement("div");
    g.className = "telemetry-grid telemetry-grid-4";
    for (const [label, value, tooltip] of rows) {
      const card = document.createElement("div");
      card.className = "metric-card";
      const k = document.createElement("span");
      k.className = "metric-label";
      k.textContent = label;
      const v = document.createElement("span");
      v.className = "metric-value mono";
      v.textContent = value;
      if (tooltip) v.title = tooltip;
      card.append(k, v);
      g.appendChild(card);
    }
    return g;
  };

  container.appendChild(buildMetricGrid(primaryCards));

  const charts = document.createElement("div");
  charts.className = "charts-grid";

  const tokBox = document.createElement("section");
  tokBox.className = "panel-box";
  const tokHead = document.createElement("div");
  tokHead.className = "panel-row";
  const th = document.createElement("h3");
  th.textContent = "Tokens per request";
  const legend = document.createElement("div");
  legend.className = "chart-legend";
  for (const [lbl, cls] of [["Input", "legend-in"], ["Output", "legend-out"]]) {
    const item = document.createElement("span");
    item.className = "legend-item";
    const sw = document.createElement("span");
    sw.className = `legend-swatch ${cls}`;
    item.append(sw, lbl);
    legend.appendChild(item);
  }
  tokHead.append(th, legend);
  tokBox.append(tokHead, renderTokenChart(telemetry.series ?? []));

  const latBox = document.createElement("section");
  latBox.className = "panel-box";
  const lh = document.createElement("h3");
  lh.textContent = "Request duration trend";
  latBox.append(lh, renderLatencyChart(telemetry.series ?? []));

  charts.append(tokBox, latBox);
  container.appendChild(charts);

  const moreMetrics = document.createElement("details");
  moreMetrics.className = "panel-box advanced-lab-box";
  const moreSum = document.createElement("summary");
  moreSum.className = "panel-summary";
  moreSum.textContent = "Detailed counters & local AE-35 estimates";
  moreMetrics.append(moreSum, buildMetricGrid(extraCards));
  container.appendChild(moreMetrics);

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

  const copyAllBtn = createCopyButton(() => {
    const payload = (logs ?? []).map((entry) => ({
      timestamp: entry.timestamp,
      severity: entry.severity,
      component: entry.component,
      eventType: entry.eventType,
      missionId: entry.missionId,
      runId: entry.runId,
      message: entry.message,
      details: entry.details,
    }));
    return JSON.stringify(payload, null, 2);
  }, "Copy logs");

  container.appendChild(makeViewHeader(
    "Logs & diagnostics",
    "Sanitized operational events from MONOLITH, CHANDRA, HAL, and AE-35. Credentials and sensitive headers are excluded.",
    [compSelect, sevSelect, copyAllBtn, makeBtn("Refresh", "ghost", "refresh", onRefresh)],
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

  // Group consecutive identical events so repetitive polls don't flood the log feed.
  const grouped = [];
  for (const entry of logs) {
    const prev = grouped[grouped.length - 1];
    if (
      prev &&
      prev.entry.component === entry.component &&
      prev.entry.severity === entry.severity &&
      prev.entry.message === entry.message
    ) {
      prev.count += 1;
      prev.oldestTimestamp = entry.timestamp;
    } else {
      grouped.push({ entry, count: 1, oldestTimestamp: entry.timestamp });
    }
  }

  for (const group of grouped) {
    const { entry, count, oldestTimestamp } = group;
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
    const msgWrap = document.createElement("span");
    msgWrap.className = "log-msg-wrap";
    const msg = document.createElement("span");
    msg.className = "log-msg";
    msg.textContent = entry.message;
    msgWrap.appendChild(msg);
    if (count > 1) {
      const countPill = document.createElement("span");
      countPill.className = "log-count-pill mono";
      countPill.textContent = `×${count}`;
      countPill.title = `${count} identical events (${fmtTime(oldestTimestamp)} – ${fmtTime(entry.timestamp)})`;
      msgWrap.appendChild(countPill);
    }

    sum.append(sev, ts, comp, msgWrap);
    det.appendChild(sum);

    const detailText = JSON.stringify({
      id: entry.id,
      eventType: entry.eventType,
      missionId: entry.missionId,
      runId: entry.runId,
      ...(count > 1 ? { groupedOccurrences: count, range: { from: oldestTimestamp, to: entry.timestamp } } : {}),
      ...entry.details,
    }, null, 2);
    const detailBar = document.createElement("div");
    detailBar.className = "log-detail-bar";
    detailBar.appendChild(createCopyButton(() => detailText, "Copy entry"));
    const detail = document.createElement("pre");
    detail.className = "log-detail mono";
    detail.textContent = detailText;
    det.append(detailBar, detail);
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
