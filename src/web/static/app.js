import { createEngagementPanel } from "/engagement.js";
import { createQualificationPanel } from "/assessment-qualification.js";
import {openDiagnostics,diagnosticSuggestion} from "./diagnostics.js";
import {previewLog,summary as outputSummary} from "./caveman.js";
import {artifactPane,artifactCard} from "./artifact-pane.js";
import {startTurnActivity} from "./turn-activity.js";
import {consumeChatStream, ChatStreamStalled} from "./chat-stream.js";
import {watchToolInbox} from "./tool-permissions.js";
import {watchWorkflowProposals} from "./workflow-proposals.js";
import {bindConversationActions,dismissConversationMenu} from "./chat-actions.js";
import {findSettings,switchModels,remainingContext,generationLabel,repeatingTail} from "/settings.js";
import {bindShell,chooseMission,quickNavigation,optics,openingDeck,viewMission} from "/navigation.js";
import {node,action} from "/cases.js";
import {focusChip} from "./findings.js";
import { openWorkstation, localCommand, searchPanels, takeSources } from "/workstation.js";
import { isMissionCommand, showMissionBrief, consumeHandoff, addMissionControls } from "/mission.js";
import { createIcon } from "/icons.js";
import { renderMarkdown, createCopyButton } from "/markdown.js";
import { renderSystemInspector } from "/inspector.js";
import { renderCognitionView, COGNITION_VIEWS } from "/cognition.js";
import { selectLaboratoryOperation } from "/laboratory.js";
import {
  renderMissionsView,
  renderInvestigationView,
  renderEvidenceView,
  renderSystemsView,
  renderTelemetryView,
  renderLogsView,
  renderConfigurationView,
} from "/views.js";

const PRIMARY_NAV = [
  { id: "conversation", label: "Chat", icon: "conversation" },
  { id: "missions", label: "Missions", icon: "missions" },
  { id: "investigation", label: "Investigation", icon: "investigation" },
  { id: "evidence", label: "Evidence", icon: "evidence" },
  { id: "telemetry", label: "Telemetry", icon: "telemetry" },
  { id: "logs", label: "Logs", icon: "logs" },
];

const ADVANCED_NAV = [
  { id: "systems", label: "Systems", icon: "systems" },
  { id: "cognition", label: "Cognition", icon: "cognition" },
];

const SECONDARY_NAV = [
  { id: "configuration", label: "Settings", icon: "configuration" },
];

const preferences={section:"models",recent:[]};
document.addEventListener("keydown",event=>{
  if(state.activeView==="configuration" && (event.ctrlKey||event.metaKey) && event.key.toLowerCase()==="f" && !document.querySelector("dialog[open]")){
    const search=els.views.configuration.querySelector("input[type=search]");
    if(search){event.preventDefault();search.focus();search.select();}
  }
});
const nextOpening = openingDeck();
const state = {
  opening: nextOpening(),
  sessionToken: null,
  connected: false,
  activeView: "conversation",
  sidebarCollapsed: false,
  inspectorCollapsed: true,
  lensPaused: false,
  selectedComponent: "HAL",
  enterToSend: true,

  hal: null,
  domains: [],
  settings: { limits: null, defaultSal: false },
  providers: null,
  system: null,
  telemetry: null,
  missions: [],
  activeMissionId: null,
  missionDetail: null,
  investigation: null,
  evidenceRecords: [],
  evidenceFilterMissionId: null,
  selectedEvidence: null,
  logs: [],
  logsComponent: "ALL",
  logsSeverity: "all",

  cognition: null,
  cognitionView: "overview",
  cognitionMissionId: null,
  cognitionError: null,
  // Connectivity (M3.2B-2) and the extension catalogue are loaded independently of the other read models.
  connectivity: null,
  connectivityError: null,
  connectivityFilters: { perspective: "architecture", runId: null, component: null, extensionType: null, state: null },
  missionRuns: [],
  extensions: null,
  // Evaluation report summaries (M3.2B-3) are read from files written by `odyssey evaluate run`; null until loaded.
  evaluation: null,
  evaluationError: null,
  contextBudget: null,

  conversations: [],
  activeConversationId: null,
  activeConversationMissionId: null,
  messages: [],
  failedAttempts: [],
  previewId:null,
  systemEvents: [],

  streaming: false,
  activeRequestId: null,
  streamAbort: null,
  streamingDraft: "",
  lastError: null,
};

const els = {
  shell: document.getElementById("odyssey-shell"),
  halLens: document.getElementById("hal-lens"),
  hdrState: document.getElementById("hdr-state"),
  hdrModel: document.getElementById("hdr-model"),
  hdrSession: document.getElementById("hdr-session"),
  hdrMission: document.getElementById("hdr-mission"),
  hdrOrigin: document.getElementById("hdr-origin-badge"),
  toggleSidebar: document.getElementById("toggle-sidebar"),
  toggleInspector: document.getElementById("toggle-inspector"),
  refreshInspector: document.getElementById("refresh-inspector"),
  navPrimary: document.getElementById("nav-primary"),
  navSecondary: document.getElementById("nav-secondary"),
  inspectorContent: document.getElementById("inspector-content"),
  views: {
    conversation: document.getElementById("view-conversation"),
    missions: document.getElementById("view-missions"),
    investigation: document.getElementById("view-investigation"),
    evidence: document.getElementById("view-evidence"),
    systems: document.getElementById("view-systems"),
    telemetry: document.getElementById("view-telemetry"),
    cognition: document.getElementById("view-cognition"),
    logs: document.getElementById("view-logs"),
    configuration: document.getElementById("view-configuration"),
  },
  runDialog: document.getElementById("run-dialog"),
  runForm: document.getElementById("run-form"),
  runMission: document.getElementById("run-mission"),
  runDomain: document.getElementById("run-domain"),
  runQuestion: document.getElementById("run-question"),
  runFixtures: document.getElementById("run-fixtures"),
  runTitle: document.getElementById("run-title"),
  runKnowledge: document.getElementById("run-knowledge"),
  runReferenceLabel: document.getElementById("run-reference-label"),
  runMcp: document.getElementById("run-mcp"),
  runOperation: document.getElementById("run-operation"),
  runCalculations: document.getElementById("run-calculations"),
  runSalPost: document.getElementById("run-sal-post"),
  runSal: document.getElementById("run-sal"),
  runCurrentLimits: document.getElementById("run-current-limits"),
  runError: document.getElementById("run-error"),
  runCancel: document.getElementById("run-cancel"),
};

function fmtClock(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}

function readSessionTokenFromLocation() {
  const hash = window.location.hash.replace(/^#/, "");
  if (!hash) return null;
  const params = new URLSearchParams(hash);
  const fromHash = params.get("token");
  return fromHash && fromHash.trim() ? fromHash.trim() : null;
}

async function apiFetch(path, options = {}) {
  const headers = new Headers(options.headers ?? {});
  if (state.sessionToken) {
    headers.set("x-odyssey-session", state.sessionToken);
  }
  if (options.body !== undefined && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  if(options.method==="POST" && state.providers?.desk) headers.set("x-odyssey-model-revision",state.providers.desk.revision);
  const response = await fetch(path, { ...options, headers });
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text };
    }
  }
  if (!response.ok) {
    if (response.status === 403 && data && data.code === "session-token-required") {
      state.sessionToken = null;
      state.connected = false;
      state.lastError = "Session token rejected or expired. Open ODYSSEY using the latest \"Open: http://127.0.0.1:<port>/#token=...\" URL printed by odyssey serve.";
      updateHeaderAndLens();
    }
    const message = data && typeof data.error === "string" ? data.error : `Request failed (${response.status})`;
    const err = new Error(message);
    err.status = response.status;
    err.code = data && typeof data.code === "string" ? data.code : null;
    err.payload = data;
    throw err;
  }
  return data;
}

function updateHeaderAndLens() {
  let lensState = "offline";
  let stateLabel = "Offline";

  if (!state.connected) {
    lensState = "offline";
    stateLabel = "Offline";
  } else if (state.streaming) {
    lensState = "generating";
    stateLabel = "Generating";
  } else if (state.lastError) {
    lensState = "error";
    stateLabel = "Error";
  } else if (state.messages.length === 0) {
    lensState = "waiting";
    stateLabel = state.hal?.mode === "provider" ? "Ready" : "Mock ready";
  } else {
    lensState = "idle";
    stateLabel = state.hal?.mode === "provider" ? "Ready" : "Mock ready";
  }

  els.halLens.setAttribute("data-state", lensState);
  const lens=els.views.conversation.querySelector(".optics .hal-lens");
  if(lens) lens.dataset.state=lensState;
  els.halLens.setAttribute("aria-label", `HAL optical status indicator: ${lensState}`);
  if (els.hdrState) els.hdrState.textContent = stateLabel;
  if (els.hdrModel) els.hdrModel.textContent = state.hal ? `${state.hal.model ?? "N/A"}` : "—";
  if (els.hdrSession) els.hdrSession.textContent = state.activeConversationId ?? "New session";
  const globalCognition=state.activeView==="cognition" && ["extensions","evaluation"].includes(state.cognitionView);
  if (els.hdrMission) {
    els.hdrMission.textContent=viewMission(state)??(state.activeView==="conversation"?"General":
      globalCognition?"Global":state.activeView==="evidence"||state.activeView==="cognition"?"All missions":"Unscoped");
  }
  for(const field of [els.hdrSession,els.hdrMission,els.hdrModel]) if(field) field.title=field.textContent;
  els.toggleInspector.dataset.state = lensState;
  els.toggleInspector.title = `System Inspector · ${stateLabel}`;

  if (state.hal && state.hal.mode !== "provider") {
    els.hdrOrigin.hidden = false;
    els.hdrOrigin.textContent = "DEMO MODE";
    els.hdrOrigin.className = "origin-badge is-mock";
  } else {
    els.hdrOrigin.hidden = true;
  }
}

let dismissPanels=()=>{};
function openTool(key){
  dismissPanels();
  const id=viewMission(state);
  if(id || ["commands","privacy","model","diagnostics"].includes(key)) return openDesk(id,key);
  const label=searchPanels("/"+key)[0].label;
  chooseMission(label,state.missions,selected=>openDesk(selected,key),()=>void navigate("missions"));
}
function jump(){
  const tabs=COGNITION_VIEWS.map(v=>({id:"tab/"+v.id,label:"Cognition · "+v.label,icon:"cognition"}));
  quickNavigation([...PRIMARY_NAV,...ADVANCED_NAV,...SECONDARY_NAV,...tabs],searchPanels,id=>{
    if(id.startsWith("settings/")){
      preferences.section=id.slice(9);
      preferences.recent=[preferences.section,...preferences.recent.filter(x=>x!==preferences.section)].slice(0,3);
      return void navigate("configuration");
    }
    if(!id.startsWith("tab/")) return void navigate(id);
    state.cognitionView=id.slice(4);
    if(state.activeView==="cognition") {updateHeaderAndLens();renderActiveView();}
    else void navigate("cognition");
  },openTool,viewMission(state),findSettings);
}

const LOCAL_TARGET_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "0.0.0.0", "host.docker.internal"]);

function shortTargetLabel(text) {
  if (!text || typeof text !== "string") return null;
  const idx = text.indexOf("://");
  if (idx < 0) return null;
  let start = idx;
  while (start > 0 && /[a-zA-Z]/.test(text[start - 1])) start -= 1;
  const rest = text.slice(start).split(/[\s<>"')\]}]/, 1)[0].replace(/[.,;:!?]+$/, "");
  try {
    const parsed = new URL(rest);
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.replace(/^www\./i, "");
    if (!host) return null;
    const isLocal = LOCAL_TARGET_HOSTS.has(host.toLowerCase()) || host.toLowerCase().endsWith(".local");
    if (isLocal) {
      const seg = parsed.pathname.split("/").filter(Boolean)[0] || "";
      if (seg && /^[a-zA-Z0-9][a-zA-Z0-9._-]{1,31}$/.test(seg) && !/^[0-9a-f]{16,}$/i.test(seg)) return seg;
      return parsed.port ? `${host}:${parsed.port}` : host;
    }
    return host;
  } catch {
    return null;
  }
}

function missionLabel(missionId) {
  if (!missionId || missionId === "general") return "General";
  const match = state.missions.find((m) => m.missionId === missionId);
  const raw = match?.title || missionId;
  const target = shortTargetLabel(raw);
  if (target) {
    const prefix = raw.split("·")[0]?.trim();
    if (prefix && prefix.length <= 24 && !prefix.includes("://")) return `${prefix} · ${target}`;
    return target;
  }
  return raw;
}

function missionShortTag(missionId) {
  if (!missionId || missionId === "general") return "General";
  const match = state.missions.find((m) => m.missionId === missionId);
  const raw = match?.title || missionId;
  const target = shortTargetLabel(raw);
  if (target) return target;
  return raw;
}

function displayConversationTitle(conv) {
  if (!conv) return "New conversation";
  const raw = (conv.title || "").trim();
  if (!raw) return conv.conversationId || "New conversation";
  const isLegacyBoilerplate = /^(?:perform|conduct|run|execute|make|do|start|launch)\s+(?:a\s+|an\s+|the\s+)?(?:comprehensive|authorized|authorised|non-destructive|full|field|web|penetration|pentest|security)/i.test(raw);
  if (!isLegacyBoilerplate) return raw;
  const target = shortTargetLabel(raw) || (conv.missionId && conv.missionId !== "general" ? shortTargetLabel(state.missions.find((m) => m.missionId === conv.missionId)?.title || "") : null);
  let activity = null;
  if (/\bweb\s+(?:app(?:lication)?\s+)?(?:penetration|pen[\s-]?test|pentest)/i.test(raw) || /comprehensive.*web/i.test(raw)) activity = "Web pentest";
  else if (/\b(?:field|web)\s+survey/i.test(raw)) activity = "Web survey";
  else if (/\b(?:penetration|pen[\s-]?test|pentest)/i.test(raw)) activity = "Pentest";
  else if (/\bsecurity\s+audit/i.test(raw)) activity = "Security audit";
  else if (/\bsecurity\s+assessment/i.test(raw)) activity = "Security assessment";
  if (activity && target) return `${activity} · ${target}`;
  if (activity) return activity;
  return raw;
}

function renderNavigation() {
  const makeNavItem = (item) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = state.activeView === item.id ? "nav-item active" : "nav-item";
    btn.title = item.label;
    btn.setAttribute("aria-label", item.label);
    btn.setAttribute("aria-current", state.activeView === item.id ? "page" : "false");
    btn.appendChild(createIcon(item.icon, 16));
    const span = document.createElement("span");
    span.className = "nav-label";
    span.textContent = item.label;
    btn.appendChild(span);
    btn.addEventListener("click", () => navigate(item.id));
    return btn;
  };
  els.navPrimary.replaceChildren(node("h2", "Workspace", "rail-heading"), ...PRIMARY_NAV.map(makeNavItem));
  els.navSecondary.replaceChildren(...SECONDARY_NAV.map(makeNavItem));

  const tools = document.getElementById("nav-review");
  const advActive = ADVANCED_NAV.some((item) => item.id === state.activeView);
  const advDetails = document.createElement("details");
  advDetails.className = "nav-advanced";
  if (advActive) advDetails.open = true;
  const advSum = document.createElement("summary");
  advSum.className = "rail-heading nav-advanced-summary";
  advSum.textContent = "Advanced";
  advDetails.appendChild(advSum);
  for (const item of ADVANCED_NAV) advDetails.appendChild(makeNavItem(item));
  const inboxLink = action("", () => openTool("inbox"));
  inboxLink.className = "nav-item";
  inboxLink.setAttribute("aria-label", "Open Case inbox");
  inboxLink.title = "Case inbox";
  inboxLink.append(createIcon("inbox", 16), node("span", "Case inbox", "nav-label"), createIcon("arrow", 12));
  advDetails.appendChild(inboxLink);
  tools.replaceChildren(advDetails);

  document.getElementById("recent").hidden = state.activeView !== "conversation";
}

let mcpProbing = false;
async function probeActiveMcps() {
  if (mcpProbing) return;
  mcpProbing = true;
  renderInspector();
  try {
    await apiFetch("/api/mcp-desk", {
      method: "POST",
      body: JSON.stringify({
        action: "operational-probe-all",
        confirm: true,
        mission: viewMission(state) || "general",
      }),
    });
  } catch {
    // Error details are captured in operational-mcp state or reported via refresh.
  } finally {
    mcpProbing = false;
    await refreshSystemAndTelemetry();
  }
}

function renderInspector() {
  const inConversation = state.activeView === "conversation";
  renderSystemInspector(els.inspectorContent, {
    system: state.system,
    chatActive: state.streaming,
    selectedComponent: state.selectedComponent,
    activeMissionId: viewMission(state),
    activeConversationId: inConversation ? state.activeConversationId : null,
    inConversation,
    conversationContext: inConversation ? state.conversationContext : null,
    contextBudget: state.contextBudget?.consumers?.hal ?? null,
    mcpProbing,
    onProbeMcp: () => void probeActiveMcps(),
    onOpenIntegrations: () => {
      preferences.section = "integrations";
      void navigate("configuration");
    },
    onSelectComponent: (id) => {
      state.selectedComponent = id;
      renderInspector();
    },
  });
  if (inConversation && state.selectedComponent === "AE-35") {
    const detailPane = els.inspectorContent.querySelector("#component-details");
    if (detailPane) detailPane.appendChild(contextWindow());
  }
}

function saveReply(msg){
  openDesk(msg.missionId,"artifacts",{answer:msg,ref:msg.attribution?.finding,
    constraints:msg.sequence===state.conversationContext?.through?
      state.conversationContext.effectiveConstraints??state.conversationContext.task?.constraints:[]});
}

function showPreview(id,focus=false){
  const root=els.views.conversation;
  const previous=state.previewId;
  const pane=id && artifactPane(state.messages,id,{
    close:()=>showPreview(null,true),
    choose:value=>showPreview(value,true),
    save:!state.streaming && state.activeConversationMissionId?saveReply:null,
    revise:state.streaming||state.independent||state.finding||state.output||state.sourceChoice?null:msg=>{
      const prefix="Revise this artifact (reply "+msg.sequence+"): ";
      composerInputEl.value=prefix+composerInputEl.value.replace(/^Revise this artifact \(reply \d+\):\s*/i,"");
      composerInputEl.focus();
    },
  });
  root.querySelector(".artifact-pane")?.remove();
  if(pane)root.append(pane);
  state.previewId=pane?id:null;
  if(!pane)state.previewInspector=false;
  dismissPanels.sync?.();
  let origin;
  for(const button of root.querySelectorAll(".artifact-link")){
    button.setAttribute("aria-expanded",String(button.dataset.reply===state.previewId));
    if(button.dataset.reply===previous)origin=button;
  }
  if(focus){
    if(!pane)(origin??composerInputEl)?.focus({preventScroll:true});
    else (pane.querySelector("select")??pane.querySelector(".artifact-exit")).focus({preventScroll:true});
  }
}

function splitLeadingThink(text) {
  if (typeof text !== "string" || !text) return { think: "", visible: "" };
  const match = /^\s*<think>([\s\S]*?)<\/think>\s*/i.exec(text);
  if (!match) return { think: "", visible: text };
  return { think: match[1].trim(), visible: text.slice(match[0].length) };
}

function makeMessageNode(msg, isStreaming = false) {
  const article = document.createElement("article");
  const isOperator = msg.role === "operator";
  const isSal = msg.role === "sal";
  article.className = isOperator ? "msg-row msg-row-operator" : "msg-row msg-row-assistant";

  const head = document.createElement("div");
  head.className = "msg-head";

  const idWrap = document.createElement("div");
  idWrap.className = "msg-identity";
  const dot = document.createElement("span");
  dot.className = isOperator ? "id-dot id-dot-operator" : isSal ? "id-dot id-dot-sal" : "id-dot id-dot-hal";
  const label = document.createElement("span");
  const receipt=msg.attribution?.adapterId==="odyssey:operator-update";
  label.textContent = isOperator ? "Operator" : receipt?"Odyssey":isSal ? "SAL" : "HAL";
  idWrap.append(dot, label);

  if (isStreaming) {
    idWrap.append(activeTurn.status);
  } else if (isOperator && msg.uncommitted) {
    const badge = document.createElement("span");
    badge.className = msg.cancelled ? "status-pill tone-warning" : "status-pill tone-error";
    badge.textContent = msg.cancelled ? "Stopped" : "Failed · not in context";
    idWrap.appendChild(badge);
  } else if (!isOperator) {
    const badge = document.createElement("span");
    badge.className = "status-pill tone-neutral";
    const isMock = msg.attribution ? msg.attribution.syntheticMock : state.hal?.mode !== "provider";
    const modelName = msg.attribution?.modelIdentity || state.hal?.model || "provider";
    badge.textContent = receipt ? "Saved update" : msg.attribution?.adapterId==="odyssey:checked-calculation"
      ? "Exact calculation" : isMock ? "mock" : modelName;
    idWrap.appendChild(badge);
  }

  const meta = document.createElement("div");
  meta.className = "msg-meta";
  if (msg.createdAt) {
    const ts = document.createElement("span");
    ts.className = "mono";
    ts.textContent = fmtClock(msg.createdAt);
    meta.appendChild(ts);
  }
  if (!isStreaming && msg.content) {
    meta.appendChild(createCopyButton(() => msg.content, "Copy"));
    if(!receipt && msg.role==="assistant" && msg.messageId && state.activeConversationMissionId) {
      const save=document.createElement("button");
      save.type="button";
      save.className="copy-btn";
      save.textContent="Save as artifact";
      save.disabled=msg.content.length>16000;
      if(save.disabled)save.title="Mission sections accept up to 16,000 characters.";
      save.onclick=()=>saveReply(msg);
      meta.appendChild(save);
    }
  }

  head.append(idWrap, meta);

  const body = document.createElement("div");
  body.className = "msg-body";
  if (isOperator) {
    const p = document.createElement("p");
    p.className = "md-para";
    p.textContent = msg.content;
    body.appendChild(p);
  } else if (msg.content) {
    const split = isStreaming ? { think: "", visible: msg.content } : splitLeadingThink(msg.content);
    const card = !isStreaming && artifactCard(msg, reply => showPreview(reply.messageId, true));
    if (!isStreaming && split.think && !turnPanels.get(msg)) {
      const thinkDetails = document.createElement("details");
      thinkDetails.className = "turn-thinking";
      const sum = document.createElement("summary");
      sum.textContent = "Thought";
      const pre = document.createElement("pre");
      pre.className = "mono";
      pre.textContent = split.think;
      thinkDetails.append(sum, pre);
      body.appendChild(thinkDetails);
    }
    body.appendChild(card || renderMarkdown(split.visible || msg.content));
  }

  article.append(head);
  const panel=isStreaming ? activeTurn.panel : turnPanels.get(msg);
  if(panel) article.append(panel);
  article.append(body);
  return article;
}

function makeFailedAttemptNodes(attempt, isLatest = false) {
  const frag = document.createDocumentFragment();
  frag.appendChild(makeMessageNode({
    role: "operator",
    content: attempt.prompt,
    createdAt: attempt.createdAt,
    uncommitted: true,
    cancelled: Boolean(attempt.cancelled),
  }, false));
  const details = document.createElement("details");
  details.open = Boolean(isLatest);
  details.className = attempt.cancelled ? "msg-system-event" : "msg-system-event is-error";
  const summary = document.createElement("summary");
  summary.textContent = `[HAL] ${attempt.cancelled ? "Generation stopped" : "Error"}${attempt.activity ? " · View activity" : ""}`;
  const pre = document.createElement("pre");
  pre.className = "mono";
  pre.textContent = attempt.errorMessage || "Inference failed.";
  details.append(summary, pre);
  if (attempt.activity) details.append(attempt.activity);
  const actions = document.createElement("div");
  actions.className = "settings-actions";
  actions.append(
    action("Retry prompt", () => {
      if (state.streaming || !composerInputEl) return;
      composerInputEl.value = attempt.prompt;
      void sendChatMessage();
    }, true),
    action("Edit in composer", () => {
      if (state.streaming || !composerInputEl) return;
      composerInputEl.value = attempt.prompt;
      composerInputEl.focus();
      composerInputEl.setSelectionRange(composerInputEl.value.length, composerInputEl.value.length);
    }),
  );
  details.append(actions);
  frag.appendChild(details);
  return frag;
}

function makeSystemEventNode(evt) {
  const details = document.createElement("details");
  details.open = Boolean(evt.missionBrief);
  details.className = evt.error ? "msg-system-event is-error" : "msg-system-event";
  const summary = document.createElement("summary");
  summary.textContent = `[${evt.component}] ${evt.title}`;
  const pre = document.createElement("pre");
  pre.className = "mono";
  pre.textContent = evt.detail;
  details.append(summary, pre);
  if(evt.activity) details.append(evt.activity);
  if(evt.diagnostic)details.append(action("Reopen diagnostic for review",()=>diagnosticsFor(state.activeConversationMissionId,undefined,undefined,evt.diagnostic)));
  if (evt.missionBrief) addMissionControls(details, evt, state, apiFetch, renderConversationView);
  return details;
}

function clearFinding() {
  if(state.finding) draftScope=null;
  state.finding=null;
}

function diagnosticsFor(id,kind,source,previous){
  const revision=state.providers?.desk?.revision;
  const missionId=id||"general";
  const active=()=>missionId===(state.activeConversationMissionId||"general")&&!state.streaming &&
    state.providers?.desk?.revision===revision;
  const conversationId=active()?state.activeConversationId:null;
  openDiagnostics(apiFetch,{missionId,conversationId},kind,source,state.hal?.model,active()?selection=>{
    if(!active()||state.activeConversationId!==conversationId||state.output||state.finding||state.nextTask||state.sourceChoice)return false;
    state.output={...selection,revision};
    void navigate("conversation");
    return true;
  }:null,previous);
}

function openDesk(id, pane, seed=null) {
  if(pane==="diagnostics")return diagnosticsFor(id);
  if(state.finding) {clearFinding();renderConversationView();}
  openWorkstation(id, pane, {
    api: apiFetch, hal: state.hal, seed, markdown: renderMarkdown,
    diagnostics:()=>diagnosticsFor(id),
    conversationId:id===state.activeConversationMissionId?state.activeConversationId:null,
    chooseSources: id && id === state.activeConversationMissionId && !state.streaming ? choice => {
      if (state.activeConversationMissionId !== id || state.streaming) return;
      state.sourceChoice = {choice,conversationId:state.activeConversationId};
      renderConversationView();
    } : null,
    configure: () => void navigate("configuration"),
    resume: runId => openRunDialog(id, runId),
    run: () => openRunDialog(id),
    evidence: evidenceId => void openEvidence(id, evidenceId),
    cognition: view => {
      setCognitionScope(id);
      state.cognitionView = view;
      void navigate("cognition");
    },
  });
}

function setCognitionScope(id) {
  state.cognitionMissionId = id;
  state.cognition = state.connectivity = null;
  state.cognitionError = state.connectivityError = null;
  state.connectivityFilters = { ...state.connectivityFilters, runId: null };
  updateHeaderAndLens();
}

async function openEvidence(id, evidenceId) {
  state.selectedEvidence = null;
  state.evidenceRecords = [];
  state.evidenceFilterMissionId = id;
  await navigate("evidence");
  if (state.evidenceFilterMissionId === id && state.activeView === "evidence") await selectEvidenceRecord(id, evidenceId);
}

let composerInputEl = null;
let draftScope = null;
let streamBodyEl = null;
let activeTurn = null;
const turnPanels = new WeakMap();
const turnOmissions = new WeakMap();

function following(stream){
  return stream.scrollHeight-stream.scrollTop-stream.clientHeight<=40;
}

function resetTaskPanel() {
  state.previewId=null;
  state.previewInspector=false;
  state.output=null;
  clearFinding();
  state.reuse = "prefix";
  state.independent = undefined;
  state.conversationContext = null;
  state.nextTask = null;
  state.taskDraft = null;
  state.panelOpen = false;
}

function contextWindow() {
  const panel = document.createElement("details");
  panel.className = "context-window";
  panel.open = Boolean(state.panelOpen);
  panel.ontoggle = () => { if (panel.isConnected) state.panelOpen = panel.open; };
  const ctx = state.conversationContext;
  const p = ctx?.profile;
  const task = state.nextTask ? state.nextTask.task : ctx?.task;
  const el = (tag, text, cls = "") => {
    const node = document.createElement(tag);
    node.textContent = text;
    node.className = cls;
    return node;
  };
  const summary = el("summary", "Working context");
  if (p) {
    const meter = document.createElement("meter");
    meter.min = 0;
    meter.max = p.hardLimit;
    meter.value = p.total;
    meter.setAttribute("aria-label", "Compiled context against hard limit");
    summary.append(meter, el("span", p.total.toLocaleString()+" estimated units · "+p.stage));
  }
  if (state.nextTask) summary.append(el("span","Update queued"));
  else if (task) summary.append(el("span",task.completed.length+" / "+task.criteria.length+" complete"));
  const body = el("div", "", "context-body");
  panel.append(summary,body);
  const view=state.contextBudget?.consumers?.hal;
  const remaining=remainingContext(view?.providerContextWindowTokens,p?.total);
  if(remaining!==null)summary.append(el("span","≈ "+remaining.toLocaleString()+" remaining"));
  body.append(el("p","Generation · "+generationLabel(view)),
    el("p",remaining===null?"Remaining context · unknown until a window and compiled turn are available.":
      "Remaining context · ≈ "+remaining.toLocaleString()+" of "+view.providerContextWindowTokens.toLocaleString()+
      " after the last compiled input, before generation. The next turn can differ."));
  const preference = el("label","Context reuse ");
  const reuse = el("select","");
  for (const [value,name] of [["local","Local only"],["off","Rebuild every turn"],
      ["prefix","Local + provider prefix"],["verify","Provider prefix + verify rebuild"]]) {
    const option = el("option",name);
    option.value = value;
    reuse.append(option);
  }
  reuse.value = state.reuse ?? "prefix";
  reuse.onchange = () => { state.reuse = reuse.value; };
  preference.append(reuse);
  body.append(preference,el("p","Provider hints are optional. Providers may cache automatically. Reopening resets to local only."));
  const dialogue=el("label","Prior answers ");
  const mode=el("select","");
  mode.setAttribute("aria-label","Prior answers");
  for(const [id,title] of [["auto","Automatic"],["retain","Keep relevant dialogue"],["isolate","Isolate independent questions"]]){
    mode.append(new Option(title,id));
  }
  mode.value=state.independent===undefined?"auto":state.independent?"isolate":"retain";
  mode.onchange=()=>{state.independent=mode.value==="auto"?undefined:mode.value==="isolate";};
  dialogue.append(mode);
  body.append(dialogue,el("p","Automatic uses the task’s independence instructions. Follow-ups can retain dialogue. Reopening restores Automatic."));
  if (p?.reuse) {
    const r = p.reuse;
    const read = ctx.provider.cacheRead;
    const evidence = read == null ? "unknown" : read > 0 ? "hit" : "miss";
    body.append(el("p","Last turn · "+r.mode+" · "+r.historyHits+" history messages reused · "+
      r.historyBuilt+" computed · "+r.evidenceHits+" indexes reused · "+r.evidenceBuilt+" built"+
      (r.expired?" · local cache expired":"")+(r.verified?" · rebuild verified":"")),
      el("p","Prefix hint · "+r.prefix+" · provider cache · "+evidence));
  }
  if (p) {
    const table = el("dl","","context-layers");
    for (const [label,key] of [["System","system"],["Mission","mission"],["Task & recall","checkpoint"],
        ["History","history"],["Current","current"],["Source overhead","sources"]]) {
      const row = el("div","");
      row.append(el("dt",label),el("dd",p[key].toLocaleString()));
      table.append(row);
    }
    const tokens = ctx.provider;
    const value = n => n == null ? "unknown" : n.toLocaleString();
    body.append(el("p","Last saved input · soft budget "+p.softBudget.toLocaleString()+" · hard limit "+p.hardLimit.toLocaleString()),
      table,el("p",p.included+" messages kept · "+p.excluded+" omitted ("+p.archived+" outside the window) · "+p.recalled+" earlier requests recalled"),
      el("p","Source retention · "+({none:"No observations",next:"Next exchange only",turn:"Expired at commit",question:"Question and answer only"})[p.observation]+
        " · "+p.expired+" expired exchanges"),
      el("p","Provider tokens · input "+value(tokens.input)+" · output "+value(tokens.output)+" · uncached "+value(tokens.uncachedInput)+
        " · Cache reads "+value(tokens.cacheRead)+" · writes "+value(tokens.cacheWrite)+" · reasoning "+value(tokens.reasoning)));
  }
  if (p?.reasoning) {
    const r=p.reasoning;
    body.append(el("p",r.inputs+" operator inputs · "+r.derived+" computed · "+r.assumptions+" assumptions · "+
      r.conflicts+" conflicts · "+r.blocked+" unresolved formulas"+(r.isolated?" · prior replies isolated":"")));
    if (r.calculation==="matched" || r.calculation==="replaced")
      body.append(el("strong",r.calculation==="matched"?"Calculation verified":"Displayed the exact calculation in place of the model reply"));
  }
  body.append(el("p","For exact arithmetic, enter unitless inputs such as units = 7 and formulas such as total := units * 3 as constraints. Send Calculate: total to the configured model for independent checking."));
  if (task) body.append(el("strong",task.objective));
  if (ctx?.changeThisTurn && !state.nextTask) {
    const change = ctx.changeThisTurn;
    const label = change.status === "changed" ? "Updated " : "Reaffirmed ";
    body.append(el("p",label+change.field+" · "+change.previous+" → "+change.active));
  }
  if (ctx?.effectiveConstraints && !state.nextTask) {
    body.append(el("p","Active constraints after corrections. The editor below keeps the original task."));
    const list=el("ul","");
    for (const constraint of ctx.effectiveConstraints) list.append(el("li",constraint));
    body.append(list);
  }
  const form = el("form","","context-form");
  const fields = {};
  const defaults = {objective:task?.objective??"",constraints:(task?.constraints??[]).join("\n"),
    criteria:(task?.criteria??[]).join("\n"),completed:(task?.completed??[]).join("\n")};
  for (const [key,label] of [["objective","Task objective"],["constraints","Constraints"],
      ["criteria","Completion criteria"],["completed","Completed criteria"]]) {
    const wrapper = el("label",label);
    const field = document.createElement(key==="objective"?"input":"textarea");
    if (key==="objective") field.maxLength=1200;
    else { field.rows=2; field.placeholder=key==="completed"?"Copy finished criteria exactly":"One per line"; }
    field.value=state.taskDraft?.[key]??defaults[key];
    field.oninput=()=>{ state.taskDraft={...(state.taskDraft??defaults),[key]:field.value}; };
    field.disabled=state.streaming;
    field.setAttribute("aria-label",label);
    fields[key]=field;
    wrapper.append(field);
    form.append(wrapper);
  }
  const lines=key=>fields[key].value.split("\n").map(v=>v.trim()).filter(Boolean);
  const error=el("span","");
  error.setAttribute("role","alert");
  function queue(task) {
    state.nextTask={through:ctx?.through??state.messages.at(-1)?.sequence??0,task};
    state.taskDraft=null;
    state.panelOpen=false;
    renderConversationView();
    composerInputEl?.focus();
  }
  const apply=el("button","Apply with next message","btn");
  apply.type="submit";
  apply.disabled=state.streaming;
  form.onsubmit=event=>{
    event.preventDefault();
    const update={objective:fields.objective.value.trim(),constraints:lines("constraints"),
      criteria:lines("criteria"),completed:lines("completed")};
    const lists=[update.constraints,update.criteria,update.completed];
    if(!update.objective || !update.criteria.length || lists.some(v=>v.length>12||new Set(v).size!==v.length||v.some(x=>x.length>300)) ||
      update.completed.some(x=>!update.criteria.includes(x))) {
      error.textContent="Enter an objective and at least one criterion. Use up to 12 unique lines of 300 characters per list. Completed items must match a criterion.";
      return;
    }
    queue(update);
  };
  const clear=el("button","Clear task with next message","btn btn-ghost");
  clear.type="button"; clear.disabled=state.streaming;
  clear.onclick=()=>queue(null);
  form.append(apply,clear,error);
  if(state.nextTask){
    const undo=el("button","Discard queued change","btn btn-ghost");
    undo.type="button";undo.disabled=state.streaming;
    undo.onclick=()=>{state.nextTask=null;state.taskDraft=null;renderConversationView();};
    form.append(undo);
  }
  body.append(el("p","Changing the objective, constraints or criteria starts a new scope. Marking progress keeps active corrections. The transcript stays available."),form);
  return panel;
}

function syncLensMotion(){
  els.shell.classList.toggle("lens-paused",state.lensPaused || document.hidden);
}

function lensControl(){
  const button=action("",()=>{
    state.lensPaused=!state.lensPaused;
    syncLensMotion();
    describe();
  });
  button.classList.add("lens-control");
  function describe(){
    button.title=state.lensPaused?"Resume lens motion":"Pause lens motion";
    button.setAttribute("aria-label",button.title);
    button.replaceChildren(createIcon(state.lensPaused?"play":"pause",15));
  }
  describe();
  return button;
}

function renderConversationView(keepPosition=false) {
  dismissConversationMenu();
  const root = els.views.conversation;
  const previous=root.querySelector(".chat-stream");
  const reading=keepPosition===true && previous && !following(previous) ? previous.scrollTop : null;
  const welcome=!state.messages.length && !state.failedAttempts.length && !state.streaming && !state.systemEvents.length && !state.activeConversationId;
  const scope = JSON.stringify([state.activeConversationMissionId, state.activeConversationId]);
  const previousInput = composerInputEl && draftScope === scope ? composerInputEl.value : "";
  draftScope = scope;
  const wasFocused = composerInputEl && document.activeElement === composerInputEl;
  root.replaceChildren();

  const rail = document.createElement("aside");
  rail.className = "conversation-rail";
  const railHead = document.createElement("div");
  railHead.className = "rail-head";
  const railTitle = document.createElement("h2");
  railTitle.className = "rail-title";
  railTitle.textContent = "Recent chats";
  const newBtn = document.createElement("button");
  newBtn.type = "button";
  newBtn.disabled = state.streaming;
  newBtn.className = "btn btn-ghost";
  newBtn.appendChild(createIcon("plus", 13));
  const newLbl = document.createElement("span");
  newLbl.textContent = "New";
  newBtn.appendChild(newLbl);
  newBtn.addEventListener("click", () => {dismissPanels();void startNewConversation();});
  railHead.append(railTitle, newBtn);

  const railList = document.createElement("div");
  railList.className = "rail-list";
  if (state.conversations.length === 0) {
    const p = document.createElement("p");
    p.className = "muted-note";
    p.textContent = "No saved chats yet.";
    railList.appendChild(p);
  } else {
    for (const conv of state.conversations) {
      const row = document.createElement("div");
      row.className = "conv-entry";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.disabled = state.streaming;
      const selected = conv.conversationId === state.activeConversationId &&
        conv.missionId === (state.activeConversationMissionId ?? "general");
      btn.className = selected ? "conv-item active" : "conv-item";
      const title = document.createElement("span");
      title.className = "conv-item-title";
      const labelText = displayConversationTitle(conv);
      title.textContent = labelText;
      title.title = labelText;
      const meta = document.createElement("span");
      meta.className = "conv-item-meta mono";
      const mTag = document.createElement("span");
      mTag.textContent = missionShortTag(conv.missionId);
      const updated = document.createElement("span");
      updated.textContent = fmtClock(conv.updatedAt);
      meta.append(mTag, updated);
      btn.append(title, meta);
      btn.addEventListener("click", () => {dismissPanels();void selectConversation(conv);});
      const more = document.createElement("button");
      more.type = "button";
      more.className = "conv-options";
      more.textContent = "⋯";
      more.title = "Chat options";
      more.setAttribute("aria-label", `Options for ${labelText}`);
      more.disabled = state.streaming || state.workflowApplying;
      bindConversationActions(row, more, conv, { missions: () => state.missions, busy: () => !state.connected || state.streaming || state.workflowApplying, perform: changeConversation });
      row.append(btn, more);
      railList.appendChild(row);
    }
  }
  rail.append(railHead,railList);
  document.getElementById("recent").replaceChildren(rail);

  const main = document.createElement("div");
  main.className = welcome ? "conversation-main" : "conversation-main in-chat";

  const topbar = document.createElement("div");
  topbar.className = "chat-topbar";
  const topLeft = document.createElement("div");
  topLeft.className = "chat-topbar-left";
  const activeConv = state.conversations.find((c) => c.conversationId === state.activeConversationId &&
    c.missionId === (state.activeConversationMissionId ?? "general"));
  const title = document.createElement("h1");
  title.className = "chat-session-title";
  title.textContent = activeConv ? displayConversationTitle(activeConv) : "New conversation";
  const scopeTag = document.createElement("span");
  scopeTag.className = "status-pill tone-neutral";
  scopeTag.textContent = missionShortTag(state.activeConversationMissionId);
  scopeTag.title = state.activeConversationMissionId ? `${missionLabel(state.activeConversationMissionId)} (${state.activeConversationMissionId})` : "General workspace";
  topLeft.append(title, scopeTag);

  const topRight = document.createElement("div");
  topRight.className = "view-actions";
  if (!welcome && state.activeConversationMissionId) {
    const reportBtn = action("Report", () => openTool("report"));
    reportBtn.className = "btn btn-ghost";
    reportBtn.title = "Open mission report";
    topRight.append(reportBtn);
  }
  const modelBtn = document.createElement("button");
  modelBtn.type = "button";
  modelBtn.className = "btn btn-ghost mono";
  const effort=state.providers?.desk?.route.effort;
  modelBtn.textContent = (state.hal?.model ?? "Model settings")+(effort&&effort!=="default"?" · "+effort:"");
  modelBtn.title = [state.hal?.provider,modelBtn.textContent,"Configuration"].filter(Boolean).join(" · ");
  modelBtn.prepend(createIcon("systems",14));
  modelBtn.setAttribute("aria-label","Switch chat model");
  modelBtn.disabled=state.streaming;
  modelBtn.addEventListener("click",()=>switchModels(state.providers?.desk,changeConnections,()=>{
    preferences.section="connections";void navigate("configuration");
  }));
  const fresh=action("",()=>void startNewConversation());
  fresh.append(createIcon("plus"));
  fresh.title="New conversation";
  fresh.setAttribute("aria-label",fresh.title);
  fresh.disabled=state.streaming;
  topRight.append(modelBtn);
  if(welcome) topRight.append(lensControl());
  topRight.append(fresh);
  topbar.append(topLeft, topRight);

  const stream = document.createElement("div");
  stream.className = "chat-stream";

  if (!state.connected && state.lastError) {
    const banner = document.createElement("div");
    banner.className = "connection-banner is-error";
    banner.setAttribute("role", "alert");
    const titleEl = document.createElement("strong");
    titleEl.textContent = "Local backend disconnected";
    const msgEl = document.createElement("p");
    msgEl.textContent = state.lastError;
    banner.append(titleEl, msgEl);
    stream.appendChild(banner);
  } else if (state.connected && state.hal?.mode === "provider" && state.hal?.credentialConfigured === false) {
    const banner = document.createElement("div");
    banner.className = "connection-banner is-warn";
    banner.setAttribute("role", "status");
    const titleEl = document.createElement("strong");
    titleEl.textContent = "Provider API credential not detected";
    const envName = state.providers?.active?.credentialEnvVar || "provider API key";
    const msgEl = document.createElement("p");
    msgEl.textContent = `HAL is configured for ${state.hal.provider ?? "provider"} (${state.hal.model ?? "model"}), but ${envName} is not set in the server environment. Export it before starting odyssey serve.`;
    banner.append(titleEl, msgEl);
    stream.appendChild(banner);
  }

  if (welcome) {
    const empty = document.createElement("div");
    empty.className = "chat-empty";
    const h = document.createElement("h2");
    h.textContent = state.finding ? "Review this finding" : state.opening;
    const id = state.activeConversationMissionId;
    const isMockMode = state.connected && state.hal?.mode !== "provider";
    const p = node("p", !state.connected ? "Waiting for a local session." :
      state.hal?.mode === "provider" ? "Ready — describe a target, paste evidence, or ask HAL to probe inside Docker." :
      "Running in offline demo mode. Connect Ollama or an API key to run live investigations.");
    const label = node("div", "HAL  /  " + (id ? missionLabel(id) : "General workspace"), "optics-caption");
    empty.append(optics(els.halLens), label, h, p);

    if (isMockMode && !state.onboardingDismissed && !state.finding) {
      const card = document.createElement("div");
      card.className = "onboarding-card";
      const copy = document.createElement("div");
      copy.className = "onboarding-copy";
      const strong = document.createElement("strong");
      strong.textContent = "Connect an AI model";
      const hint = document.createElement("span");
      hint.textContent = "Use a local Ollama model or add an OpenAI, Anthropic, Z.AI, or Gemini key in Settings.";
      copy.append(strong, hint);
      const btns = document.createElement("div");
      btns.className = "view-actions";
      btns.append(
        action("Connect model", () => {
          preferences.section = "connections";
          void navigate("configuration");
        }, true),
        action("Continue offline", () => {
          state.onboardingDismissed = true;
          renderConversationView();
        }),
      );
      card.append(copy, btns);
      empty.append(card);
    }

    stream.appendChild(empty);
  } else {
    const renderedAttemptIds = new Set();
    const latestAttempt = state.failedAttempts.at(-1) ?? null;
    const appendAttemptsAfter = (seq) => {
      for (const att of state.failedAttempts) {
        if (renderedAttemptIds.has(att)) continue;
        if ((att.afterSequence ?? 0) === seq) {
          renderedAttemptIds.add(att);
          stream.appendChild(makeFailedAttemptNodes(att, att === latestAttempt));
        }
      }
    };
    appendAttemptsAfter(0);
    for (const msg of state.messages) {
      stream.appendChild(makeMessageNode(msg, false));
      if(turnOmissions.has(msg))stream.appendChild(makeSystemEventNode(turnOmissions.get(msg)));
      if(!state.streaming&&msg===state.messages.at(-1)&&msg.role==="assistant"&&!state.providers?.desk?.locked)
        diagnosticSuggestion(stream,msg.content,key=>diagnosticsFor(state.activeConversationMissionId,key,"hal"));
      if (Number.isSafeInteger(msg.sequence)) appendAttemptsAfter(msg.sequence);
    }
    for (const att of state.failedAttempts) {
      if (renderedAttemptIds.has(att)) continue;
      renderedAttemptIds.add(att);
      stream.appendChild(makeFailedAttemptNodes(att, att === latestAttempt));
    }
    for (const evt of state.systemEvents) {
      stream.appendChild(makeSystemEventNode(evt));
    }
    if (state.streaming) {
      const node = makeMessageNode({
        role: "assistant",
        content: state.streamingDraft,
        createdAt: new Date().toISOString(),
      }, true);
      streamBodyEl = node.querySelector(".msg-body");
      stream.appendChild(node);
    } else {
      streamBodyEl = null;
    }
  }

  const composerWrap = document.createElement("div");
  composerWrap.className = "composer-wrap";
  const box = document.createElement("div");
  box.className = "composer-box";

  const textarea = document.createElement("textarea");
  textarea.className = "composer-input";
  textarea.rows = welcome ? 2 : 1;
  textarea.setAttribute("aria-label","Message HAL");
  textarea.placeholder = "Message HAL or type / for local commands…";
  textarea.value = previousInput;
  textarea.disabled = state.streaming;
  textarea.addEventListener("keydown", (event) => {
    if (state.enterToSend && event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void sendChatMessage();
    } else if (!state.enterToSend && event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void sendChatMessage();
    }
  });
  composerInputEl = textarea;

  const bar = document.createElement("div");
  bar.className = "composer-bar";

  const controls = document.createElement("div");
  controls.className = "composer-controls";
  const missionSelect = document.createElement("select");
  missionSelect.className = "select-control";
  missionSelect.setAttribute("aria-label", "Mission context for conversation");
  missionSelect.disabled = Boolean(state.activeConversationId) || state.streaming;

  const genOpt = document.createElement("option");
  genOpt.value = "";
  genOpt.textContent = "General (no mission)";
  missionSelect.appendChild(genOpt);
  for (const m of state.missions) {
    const opt = document.createElement("option");
    opt.value = m.missionId;
    opt.textContent = m.title || m.missionId;
    if (m.missionId === state.activeConversationMissionId) opt.selected = true;
    missionSelect.appendChild(opt);
  }
  missionSelect.addEventListener("change", () => {
    state.sourceChoice = null;
    resetTaskPanel();
    state.activeConversationMissionId = missionSelect.value || null;
    state.systemEvents = state.systemEvents.filter(evt => !evt.missionBrief && !evt.commandOutput);
    updateHeaderAndLens();
    renderConversationView();
  });

  const commands=action("",jump);
  commands.className="icon-btn";
  commands.setAttribute("aria-label","Browse tools");
  commands.title="Browse tools";
  commands.append(createIcon("panels"));
  const logButton=action("",()=>{
    const revision=state.providers?.desk?.revision;
    const profile=state.providers?.active??state.hal;
    const target=(profile?.model??"the active HAL model")+(profile?.endpointHost?" on "+profile.endpointHost:"");
    previewLog(apiFetch,{missionId:state.activeConversationMissionId||"general",
      conversationId:state.activeConversationId},target,selection=>{
      if(!logButton.isConnected || revision!==state.providers?.desk?.revision || state.streaming)return;
      state.output={...selection,revision};
      renderConversationView();
      composerInputEl?.focus();
    });
  });
  logButton.title="Command output";
  logButton.className="icon-btn";
  logButton.setAttribute("aria-label","Command output");
  logButton.append(createIcon("terminal",17));
  logButton.disabled=state.streaming;
  controls.append(commands,logButton,missionSelect);
  if(state.output){
    const attachment=node("div",null,"log-attachment");
    attachment.append(node("span",outputSummary(state.output.review)),
      action("Remove command output",()=>{state.output=null;renderConversationView();}));
    composerWrap.append(attachment);
  }
  if (state.sourceChoice) {
    const clear=document.createElement("button");
    clear.className="btn btn-ghost";
    clear.type="button";
    clear.textContent="Remove next-turn sources";
    clear.onclick=()=>{state.sourceChoice=null;renderConversationView();};
    controls.append(clear);
  }

  const actions = document.createElement("div");
  actions.className = "composer-actions";
  if (state.streaming) {
    const stopBtn = document.createElement("button");
    stopBtn.type = "button";
    stopBtn.className = "btn btn-danger";
    stopBtn.appendChild(createIcon("stop", 14));
    const lbl = document.createElement("span");
    lbl.textContent = "Stop";
    stopBtn.appendChild(lbl);
    stopBtn.addEventListener("click", () => void cancelActiveGeneration());
    actions.appendChild(stopBtn);
    const warning=document.createElement("p");
    warning.id="repetition-warning";
    warning.setAttribute("role","status");
    warning.hidden=!repeatingTail(state.streamingDraft);
    warning.textContent="The reply appears to be repeating. Use Stop to interrupt it.";
    box.append(warning);
  } else {
    const sendBtn = document.createElement("button");
    sendBtn.type = "button";
    sendBtn.className = "btn btn-primary";
    sendBtn.appendChild(createIcon("send", 14));
    const lbl = document.createElement("span");
    lbl.textContent = "Send";
    sendBtn.appendChild(lbl);
    sendBtn.addEventListener("click", () => void sendChatMessage());
    actions.appendChild(sendBtn);
  }

  bar.append(controls, actions);
  box.append(textarea, bar);
  if(state.finding) composerWrap.append(focusChip(state.finding,()=>{
    clearFinding();
    renderConversationView();
    composerInputEl?.focus();
  }));
  composerWrap.appendChild(box);
  main.append(topbar, stream, composerWrap);
  root.append(main);
  showPreview(state.previewId);

  if(!welcome) stream.scrollTop = reading ?? stream.scrollHeight;
  if (wasFocused && !state.streaming) textarea.focus();
}

let engagementPanel, qualificationPanel;
function renderActiveView() {
  dismissPanels.sync?.();
  for (const [id, el] of Object.entries(els.views)) {
    el.hidden = id !== state.activeView;
  }

  if (state.activeView === "conversation") {
    renderConversationView();
  } else if (state.activeView === "missions") {
    renderMissionsView(els.views.missions, {
      missions: state.missions,
      activeMissionId: state.activeMissionId,
      missionDetail: state.missionDetail,
      conversations: state.conversations,
      onSelectMission: (id) => void loadMissionDetail(id),
      onOpenConversation: (conv) => {
        void selectConversation(conv);
        void navigate("conversation");
      },
      onCreateMission: (input) => createMission(input),
      onStartField: (input) => startFieldSurvey(input),
      onOpenRunDialog: (missionId) => openRunDialog(missionId),
      onRunAction: (action, missionId, runId) => void runLifecycleAction(action, missionId, runId),
      onNavigate: (viewId, missionId) => {
        if (state.streaming && viewId === "conversation") return;
        if (missionId) {
          state.activeMissionId = missionId;
          if (viewId === "conversation") {
            resetConversation();
            state.activeConversationMissionId = missionId === "general" ? null : missionId;
          }
          if (viewId === "evidence") {
            state.selectedEvidence = null;
            state.evidenceRecords = [];
            state.evidenceFilterMissionId = missionId;
          }
        }
        void navigate(viewId);
      },
    });
    engagementPanel ??= createEngagementPanel(apiFetch, async (missionId, previousMission) => {
      await loadMissions();
      if (state.activeView === "missions" && (state.activeMissionId ?? null) === previousMission) await loadMissionDetail(missionId);
    });
    engagementPanel.selectMission(state.activeMissionId);
    const detailColumn = els.views.missions.querySelector(".split-detail-col") ?? els.views.missions;
    const fieldSlot = els.views.missions.querySelector(".mission-field-slot");
    const labSlot = els.views.missions.querySelector(".advanced-lab-slot");
    const isFieldSurveyMission = Boolean(
      state.missionDetail?.runs?.some((r) => r.domainId === "field-web") ||
      (state.activeMissionId && state.activeMissionId.startsWith("field-")),
    );
    qualificationPanel ??= createQualificationPanel(apiFetch);
    if (isFieldSurveyMission && fieldSlot) {
      fieldSlot.append(engagementPanel.element);
      if (labSlot) labSlot.append(qualificationPanel.element);
    } else if (labSlot) {
      labSlot.append(engagementPanel.element, qualificationPanel.element);
    } else {
      const labDetails = document.createElement("details");
      labDetails.className = "panel-box advanced-lab-box";
      const sum = document.createElement("summary");
      sum.className = "panel-summary";
      sum.textContent = "Advanced & Lab tools";
      labDetails.append(sum, engagementPanel.element, qualificationPanel.element);
      detailColumn.append(labDetails);
    }
  } else if (state.activeView === "investigation") {
    renderInvestigationView(els.views.investigation, {
      missions: state.missions,
      activeMissionId: state.activeMissionId,
      investigation: state.investigation,
      registry:state.investigation?.registry,
      api:apiFetch,
      artifacts:ref=>openDesk(state.activeMissionId,"artifacts",{ref}),
      ask:(id,preview)=>{
        if(state.streaming || state.activeView!=="investigation" || id!==state.activeMissionId) return;
        state.activeConversationMissionId=id;
        void startNewConversation();
        state.finding=preview;
        void navigate("conversation");
        composerInputEl?.focus();
      },
      onSelectMission: (id) => void loadInvestigation(id),
      onOpenEvidence: (missionId, evidenceId) => void openEvidence(missionId, evidenceId),
    });
  } else if (state.activeView === "evidence") {
    renderEvidenceView(els.views.evidence, {
      missions: state.missions,
      filterMissionId: state.evidenceFilterMissionId,
      records: state.evidenceRecords,
      selectedEvidence: state.selectedEvidence,
      onFilterMission: (missionId) => {
        state.evidenceFilterMissionId = missionId;
        state.evidenceRecords = [];
        state.selectedEvidence = null;
        updateHeaderAndLens();
        renderActiveView();
        void loadEvidenceCatalog();
      },
      onSelectEvidence: (missionId, evidenceId) => void selectEvidenceRecord(missionId, evidenceId),
    });
  } else if (state.activeView === "systems") {
    renderSystemsView(els.views.systems, {
      system: state.system,
      onSelectInspectorComponent: (compId) => {
        state.selectedComponent = compId;
        if(els.toggleInspector.getAttribute("aria-expanded")==="false") els.toggleInspector.click();
        renderInspector();
      },
      onRefresh: () => void refreshSystemAndTelemetry(),
    });
  } else if (state.activeView === "telemetry") {
    renderTelemetryView(els.views.telemetry, {
      telemetry: state.telemetry,
      onRefresh: () => void refreshSystemAndTelemetry(),
    });
  } else if (state.activeView === "logs") {
    renderLogsView(els.views.logs, {
      logs: state.logs,
      componentFilter: state.logsComponent,
      severityFilter: state.logsSeverity,
      onFilterChange: (comp, sev) => {
        state.logsComponent = comp;
        state.logsSeverity = sev;
        void loadLogs();
      },
      onRefresh: () => void loadLogs(),
    });
  } else if (state.activeView === "cognition") {
    renderCognitionView(els.views.cognition, {
      view: state.cognitionView,
      api:apiFetch,hal:state.hal,
      data: state.cognition,
      error: state.cognitionError,
      missions: state.missions,
      focusMissionId: state.cognitionMissionId,
      onSelectView: (viewId, options) => {
        state.cognitionView = viewId;
        updateHeaderAndLens();
        if (options && options.operation) selectLaboratoryOperation(options.operation);
        renderActiveView();
      },
      onFilterMission: (missionId) => {
        setCognitionScope(missionId);
        renderActiveView();
        void loadCognition();
      },
      onRefresh: () => void loadCognition(),
      // The laboratory computes on the server through the trusted registry; the page only sends the request.
      onCalculate: async (request) => {
        const response = await apiFetch("/api/cognition/laboratory", { method: "POST", body: JSON.stringify(request) });
        return response.cognition;
      },
      // One knowledge action per submission: the server builds the records, CHANDRA validates them and MONOLITH
      // persists them atomically. A rejected submission stores nothing and returns its issues.
      onRecord: async (request) => {
        const response = await apiFetch("/api/cognition/knowledge", { method: "POST", body: JSON.stringify(request) });
        return response.cognition;
      },
      connectivity: state.connectivity,
      connectivityError: state.connectivityError,
      connectivityFilters: state.connectivityFilters,
      missionRuns: state.missionRuns,
      extensions: state.extensions,
      evaluation: state.evaluation,
      evaluationError: state.evaluationError,
      // Connectivity filters are server-side scope; the perspective alone is a client-side selection.
      onFilterConnectivity: (patch) => {
        state.connectivityFilters = { ...state.connectivityFilters, ...patch };
        if (patch.perspective !== undefined && Object.keys(patch).length === 1) {
          renderActiveView();
          return;
        }
        void loadConnectivity();
      },
      // Catalogue operations go through the server catalogue; the response carries the fresh state.
      onExtensionAction: async (action, params) => {
        const response = await apiFetch(`/api/extensions/${action}`, { method: "POST", body: JSON.stringify(params) });
        state.extensions = response.extensions;
        renderActiveView();
        return response.extensions;
      },
      // Informational MCP reads are CHANDRA-authorized per mission and audited; responses are data only.
      onMcp: async (action, params) => {
        const response = await apiFetch(`/api/extensions/${action}`, { method: "POST", body: JSON.stringify(params) });
        state.extensions = response.extensions;
        return { extensions: response.extensions, mcp: response.mcp };
      },
    });
  } else if (state.activeView === "configuration") {
    renderConfigurationView(els.views.configuration, {
      settings: state.settings,
      api:apiFetch,ui:preferences,change:changeConnections,paused:state.lensPaused,
      motion:val=>{preferences.section="general";state.lensPaused=val;syncLensMotion();renderActiveView();},
      extensions:()=>{state.cognitionView="extensions";void navigate("cognition");},
      onMcpChanged:()=>{void refreshSystemAndTelemetry();},
      resetGroup:async group=>{
        try{
          const update=group==="context"?{contextConfiguration:null,providerContextWindowTokens:null}:{limits:null,defaultSal:false};
          const res=await apiFetch("/api/settings",{method:"POST",body:JSON.stringify({...state.settings,...update})});
          state.settings=res.settings;await loadContextBudget();renderActiveView();
        }catch(e){alert(e.message);}
      },
      providers: state.providers,
      system: state.system,
      contextBudget: state.contextBudget,
      enterToSend: state.enterToSend,
      onToggleEnterToSend: (val) => {
        preferences.section="general";state.enterToSend = val;
        renderActiveView();
      },
      onSaveSettings: async (payload) => {
        const res = await apiFetch("/api/settings", { method: "POST", body: JSON.stringify(payload) });
        preferences.section=preferences.visible??preferences.section;
        preferences.notice="Preferences saved";
        state.settings = res.settings;
        await Promise.all([refreshSystemAndTelemetry(), loadContextBudget()]);
        renderActiveView();
      },
      onResetSettings: async () => {
        const res = await apiFetch("/api/settings/reset", { method: "POST", body: JSON.stringify({}) });
        preferences.section=preferences.visible??preferences.section;
        preferences.notice="Preferences saved";
        state.settings = res.settings;
        await Promise.all([refreshSystemAndTelemetry(), loadContextBudget()]);
        renderActiveView();
      },
    });
  }
  if (state.activeView === "cognition") {
    const id = viewMission(state);
    const actions = els.views[state.activeView].querySelector(".view-actions");
    if (id && actions) {
      const desk = document.createElement("button");
      desk.type = "button";
      desk.className = "btn btn-ghost";
      desk.textContent = "Workstation";
      desk.onclick = () => openDesk(id, "summary");
      actions.append(desk);
    }
  }
}

async function navigate(viewId) {
  dismissConversationMenu();
  dismissPanels();
  if(viewId!=="conversation") clearFinding();
  if(viewId!=="configuration") preferences.notice="";
  if(viewId==="investigation") state.investigation=null;
  if(viewId==="configuration"){
    const pending=Symbol();
    preferences.pending=pending;
    await Promise.all([loadProviders(),loadContextBudget()]);
    if(preferences.pending!==pending)return;
  }
  preferences.pending=null;
  state.activeView = viewId;
  updateHeaderAndLens();
  renderNavigation();
  renderInspector();
  renderActiveView();

  if (viewId === "missions") {
    await loadMissions();
    if (!state.activeMissionId || state.activeMissionId === "general") {
      const preferred = state.missions.find((m) => m.missionId !== "general") ?? state.missions[0];
      if (preferred) state.activeMissionId = preferred.missionId;
    }
    if (state.activeMissionId) await loadMissionDetail(state.activeMissionId);
  } else if (viewId === "investigation") {
    await loadMissions();
    const preferred =
      (state.activeMissionId && state.activeMissionId !== "general" ? state.activeMissionId : null) ??
      state.missions.find((m) => m.missionId !== "general")?.missionId ??
      state.missions[0]?.missionId ??
      null;
    if (preferred) await loadInvestigation(preferred);
  } else if (viewId === "evidence") {
    await loadEvidenceCatalog();
  } else if (viewId === "systems" || viewId === "telemetry") {
    await refreshSystemAndTelemetry();
  } else if (viewId === "logs") {
    await loadLogs();
  } else if (viewId === "cognition") {
    await loadMissions();
    await loadCognition();
  }
}

function resetConversation() {
  state.opening = nextOpening();
  clearFinding();
  draftScope = null;
  state.activeConversationId = null;
  resetTaskPanel();
  state.messages = [];
  state.failedAttempts = [];
  state.sourceChoice = null;
  state.output = null;
  state.systemEvents = [];
  state.lastError = null;
}

async function startNewConversation() {
  if (state.streaming) return;
  resetConversation();
  updateHeaderAndLens();
  renderConversationView();
  renderInspector();
  composerInputEl?.focus();
}

async function selectConversation(conv) {
  if (state.streaming) return;
  state.activeConversationId = conv.conversationId;
  resetTaskPanel();
  state.activeConversationMissionId = conv.missionId === "general" ? null : conv.missionId;
  state.sourceChoice = null;
  state.systemEvents = [];
  const events = state.systemEvents;
  state.messages = [];
  state.failedAttempts = [];
  state.lastError = null;
  updateHeaderAndLens();
  renderConversationView();
  try {
    const missionQuery = `?mission=${encodeURIComponent(conv.missionId || "general")}`;
    const data = await apiFetch(`/api/conversations/${encodeURIComponent(conv.conversationId)}${missionQuery}`);
    if (events !== state.systemEvents || state.messages.length > 0) return;
    state.messages = data.messages ?? [];
    state.failedAttempts = data.failedAttempts ?? [];
    state.conversationContext = data.context ?? null;
  } catch (err) {
    if (events !== state.systemEvents || state.messages.length > 0) return;
    state.messages = [];
    state.failedAttempts = [];
    state.systemEvents.push({
      component: "MONOLITH",
      title: "Unable to load conversation history",
      detail: err instanceof Error ? err.message : String(err),
      error: true,
    });
  }
  updateHeaderAndLens();
  renderConversationView();
  renderInspector();
}

async function changeConversation(conv, action, payload) {
  if (!state.connected || state.streaming || state.workflowApplying) throw new Error("Wait for the current response to finish.");
  const result = await apiFetch(`/api/conversations/${encodeURIComponent(conv.conversationId)}/${action}`, {
    method: "POST", body: JSON.stringify({ missionId: conv.missionId, confirm: true, ...payload }),
  });
  const matches = item => item.conversationId === conv.conversationId && item.missionId === conv.missionId;
  if (action === "delete") {
    state.conversations = state.conversations.filter(item => !matches(item));
    if (matches({ conversationId: state.activeConversationId, missionId: state.activeConversationMissionId ?? "general" })) resetConversation();
  } else if (action === "rename") {
    state.conversations = state.conversations.map(item => matches(item) ? result.conversation : item);
  } else if (action === "save-evidence") {
    const savedMsg = result.savedCount > 0
      ? `Saved ${result.savedCount} evidence record(s) into ${result.missionId} (total: ${result.totalEvidence} in MONOLITH).`
      : `All chat history & tool receipts are already saved in ${result.missionId} (total: ${result.totalEvidence} in MONOLITH).`;
    state.systemEvents.push({
      component: "MONOLITH",
      title: result.createdMission ? `Created ${result.missionId} & saved chat evidence` : `Saved chat evidence (${result.missionId})`,
      detail: savedMsg,
    });
  } else {
    state.conversations = [...state.conversations, result.conversation];
  }
  state.conversations.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  if (action === "add-to-mission") await selectConversation(result.conversation);
  else {
    updateHeaderAndLens();
    renderConversationView();
    renderInspector();
  }
  await loadMissions().catch(() => undefined);
  if (action === "save-evidence") await refreshSystemAndTelemetry().catch(() => undefined);
}

let pendingWorkflowKickoff = null;

async function sendChatMessage() {
  const workflowKickoff = pendingWorkflowKickoff;
  pendingWorkflowKickoff = null;
  if (state.streaming || state.workflowApplying) return;
  if (!workflowKickoff && !composerInputEl) return;
  const text = workflowKickoff ? String(workflowKickoff.message || "").trim() : composerInputEl.value.trim();
  if (!text) return;
  if (!state.connected || !state.sessionToken) {
    state.lastError = state.lastError || "Not connected to the local ODYSSEY server. Open the full tokenized URL printed by odyssey serve.";
    updateHeaderAndLens();
    renderConversationView();
    return;
  }

  if (!workflowKickoff) {
    if(state.output && (state.output.revision!==state.providers?.desk?.revision || state.finding ||
        state.nextTask || state.sourceChoice || state.systemEvents.some(e=>e.missionBrief && e.approved) || text.startsWith("/"))){
      alert("Use command output on its own. If the model changed, remove and preview the log again.");
      return;
    }
    if(state.finding && (text.startsWith("/") || !state.finding.consented || state.nextTask)){
      state.finding.warning="Review the excerpts before sending. Remove the finding to use commands or task updates.";
      updateHeaderAndLens();
      renderConversationView();
      return;
    }
    const pane = localCommand(text);
    if (pane) {
      composerInputEl.value = "";
      openDesk(state.activeConversationMissionId, pane);
      return;
    }
    if (isMissionCommand(text)) {
      composerInputEl.value = "";
      const pending = showMissionBrief(state, text, apiFetch);
      renderConversationView();
      await pending;
      if (state.activeView === "conversation" && !state.streaming) renderConversationView();
      return;
    }
    if (/^\/(?:save-evidence|capture)\b/i.test(text)) {
      composerInputEl.value = "";
      const parts = text.trim().split(/\s+/);
      const destArg = parts[1] || "";
      if (!state.activeConversationId) {
        state.systemEvents.push({ component: "MONOLITH", title: "No active chat to save", detail: "Send at least one message first before running /save-evidence." });
        renderConversationView();
        return;
      }
      try {
        const res = await apiFetch(`/api/conversations/${encodeURIComponent(state.activeConversationId)}/save-evidence`, {
          method: "POST",
          body: JSON.stringify({
            missionId: state.activeConversationMissionId || "general",
            confirm: true,
            ...(destArg ? { destinationMissionId: destArg } : {}),
          }),
        });
        const savedMsg = res.savedCount > 0
          ? `Saved ${res.savedCount} evidence record(s) into ${res.missionId} (total: ${res.totalEvidence} in MONOLITH).`
          : `All chat history & prior tool receipts are already saved in ${res.missionId} (total: ${res.totalEvidence} in MONOLITH).`;
        state.systemEvents.push({
          component: "MONOLITH",
          title: res.createdMission ? `Created ${res.missionId} & saved chat evidence` : `Saved chat evidence (${res.missionId})`,
          detail: savedMsg,
        });
        await loadMissions().catch(() => undefined);
        await refreshSystemAndTelemetry().catch(() => undefined);
      } catch (err) {
        state.systemEvents.push({
          component: "MONOLITH",
          title: "Could not save chat evidence",
          detail: err instanceof Error ? err.message : String(err),
        });
      }
      renderConversationView();
      return;
    }
  }

  const missionId = state.activeConversationMissionId || "general";
  const focus=state.finding?.pin;
  clearFinding();
  const sources = takeSources(state);
  const handoff = consumeHandoff(state);
  const now = new Date().toISOString();

  const output=state.output;
  state.output=null;
  if(output){
    state.systemEvents=state.systemEvents.filter(e=>!e.commandOutput);
    state.systemEvents.push({component:output.diagnostic?"Diagnostics":"Caveman",commandOutput:true,
      diagnostic:output.diagnostic?.sal?output.diagnostic:undefined,title:outputSummary(output.review),
      detail:"Latest local attachment · exit "+(output.review.exitCode??"unknown")+"\n\nReviewed output\n"+
        output.review.text+"\n\nOriginal output\n"+output.original});
  }
  const committedMessages=state.messages.filter(m=>Number.isSafeInteger(m.sequence));
  const afterSequence=committedMessages.at(-1)?.sequence??0;
  if (!workflowKickoff && composerInputEl) composerInputEl.value = "";
  const pendingMessage = { role: "operator", content: text, createdAt: now };
  state.messages.push(pendingMessage);
  state.streaming = true;
  state.activeRequestId = null;
  state.streamingDraft = "";
  state.lastError = null;
  const controller = new AbortController();
  state.streamAbort = controller;
  const turn=startTurnActivity();
  activeTurn=turn;
  let reply=null;
  let metrics=null;
  let failedAttemptRecorded=null;
  try {
    updateHeaderAndLens();
    renderInspector();
    renderConversationView();
    const response = await fetch("/api/chat/stream", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(state.providers?.desk?{"x-odyssey-model-revision":state.providers.desk.revision}:{}),
        ...(state.sessionToken ? { "x-odyssey-session": state.sessionToken } : {}),
      },
      body: JSON.stringify({
        missionId,
        conversationId: state.activeConversationId ?? undefined,
        ...(workflowKickoff?.ticket ? { workflowKickoffTicket: workflowKickoff.ticket } : {}),
        ...(output?{commandPreview:output.ticket,approveOutput:true}:{}),
        message: text, focus, handoff, sources, afterSequence, reuse:state.reuse??"prefix", independent:state.independent, taskUpdate:state.nextTask??undefined,
      }),
      signal: controller.signal,
    });

    const headerReqId = response.headers.get("x-odyssey-request-id");
    if (headerReqId) state.activeRequestId = headerReqId;

    if (!response.ok || !response.body) {
      const errText = await response.text();
      let msg = `Stream request failed (${response.status})`;
      try {
        const parsed = JSON.parse(errText);
        if (parsed.error) msg = parsed.error;
      } catch {
        // use status text
      }
      throw new Error(msg);
    }


    let inlineThinkBuf="";
    let inInlineThink=false;
    let sawVisibleOutput=false;
    let draftPaintFrame=null;
    const cancelDraftPaint=()=>{
      if(draftPaintFrame!==null){
        cancelAnimationFrame(draftPaintFrame);
        draftPaintFrame=null;
      }
    };
    const paintStreamingDraft=()=>{
      draftPaintFrame=null;
      if(!streamBodyEl) return;
      const container=streamBodyEl.closest(".chat-stream");
      const follow=container && following(container);
      streamBodyEl.replaceChildren(renderMarkdown(state.streamingDraft));
      if(follow) container.scrollTop=container.scrollHeight;
    };
    const scheduleDraftPaint=()=>{
      if(!streamBodyEl || draftPaintFrame!==null) return;
      draftPaintFrame=requestAnimationFrame(paintStreamingDraft);
    };
    const routeTextChunk=(chunk)=>{
      // Only extract a leading <think>...</think> block (e.g. Qwen/DeepSeek) so <think> inside later
      // code examples or security payloads is never stripped from visible prose.
      if (sawVisibleOutput && !inInlineThink) return chunk;
      inlineThinkBuf+=chunk;
      let visible="";
      while(inlineThinkBuf.length>0){
        if(!inInlineThink){
          const trimmedLead=inlineThinkBuf.trimStart();
          if(!trimmedLead) break;
          if(trimmedLead.toLowerCase().startsWith("<think>")){
            const openIdx=inlineThinkBuf.toLowerCase().indexOf("<think>");
            inlineThinkBuf=inlineThinkBuf.slice(openIdx+7);
            inInlineThink=true;
            continue;
          }
          if("<think>".startsWith(trimmedLead.toLowerCase())) break;
          visible+=inlineThinkBuf;
          inlineThinkBuf="";
          sawVisibleOutput=true;
          break;
        }else{
          const lower=inlineThinkBuf.toLowerCase();
          const close=lower.indexOf("</think>");
          if(close===-1){
            const partial=inlineThinkBuf.lastIndexOf("<");
            if(partial!==-1&&"</think>".startsWith(lower.slice(partial))){
              turn.think(inlineThinkBuf.slice(0,partial));
              inlineThinkBuf=inlineThinkBuf.slice(partial);
            }else{
              turn.think(inlineThinkBuf);
              inlineThinkBuf="";
            }
            break;
          }
          turn.think(inlineThinkBuf.slice(0,close));
          inlineThinkBuf=inlineThinkBuf.slice(close+8).replace(/^\s*\n/,"");
          inInlineThink=false;
          if(inlineThinkBuf.trim().length>0){
            visible+=inlineThinkBuf;
            inlineThinkBuf="";
            sawVisibleOutput=true;
            break;
          }
        }
      }
      return visible;
    };

    const handleEvent = (eventType, rawData) => {
      if (!rawData) return;
      let payload = null;
      try {
        payload = JSON.parse(rawData);
      } catch {
        return;
      }
      if (!payload || typeof payload!=="object") return;
      if (eventType === "start" && typeof payload.requestId === "string") {
        state.activeRequestId = payload.requestId;
        if (payload.autoCreatedMission?.missionId) {
          const m = payload.autoCreatedMission;
          state.activeConversationMissionId = m.missionId;
          state.activeMissionId = m.missionId;
          state.systemEvents.push({
            component: "MONOLITH",
            title: `Mission created automatically · ${m.title}`,
            detail: `Mission ID: ${m.missionId}\nFamily: ${m.missionFamily}${m.targetLabel ? `\nTarget: ${m.targetLabel}` : ""}`,
            error: false,
          });
          updateHeaderAndLens();
          void loadMissions();
        }
      } else if (eventType === "thinking" && typeof payload.text === "string" && payload.text) {
        const stream=streamBodyEl?.closest(".chat-stream");
        const follow=stream && following(stream);
        turn.think(payload.text);
        if(follow) stream.scrollTop=stream.scrollHeight;
      } else if (eventType === "progress") {
        turn.progress(payload);
      } else if (eventType === "activity") {
        const stream=streamBodyEl?.closest(".chat-stream");
        const follow=stream && following(stream);
        turn.record(payload);
        // If the model emitted provisional text before invoking a tool in a multi-round turn,
        // clear the provisional draft when the tool starts so it never glues onto the final reply.
        if (payload.kind === "tool" && (payload.state === "running" || payload.state === "approval") && state.streamingDraft) {
          cancelDraftPaint();
          state.streamingDraft = "";
          inlineThinkBuf = "";
          inInlineThink = false;
          sawVisibleOutput = false;
          streamBodyEl?.replaceChildren();
        }
        if(follow) stream.scrollTop=stream.scrollHeight;
      } else if (eventType === "delta" && typeof payload.text === "string" && payload.text) {
        const visibleText=routeTextChunk(payload.text);
        if(!visibleText) return;
        const previousLength=state.streamingDraft.length;
        if(!previousLength) turn.respond();
        turn.markDelta(visibleText.length);
        state.streamingDraft += visibleText;
        if((previousLength>>6)!==(state.streamingDraft.length>>6)){
          const warning=document.getElementById("repetition-warning");
          if(warning)warning.hidden=!repeatingTail(state.streamingDraft);
        }
        scheduleDraftPaint();
      } else if (eventType === "done") {
        cancelDraftPaint();
        if (payload.autoCreatedMission?.missionId) {
          state.activeConversationMissionId = payload.autoCreatedMission.missionId;
          state.activeMissionId = payload.autoCreatedMission.missionId;
          void loadMissions();
        }
        if (payload.conversation?.conversationId) {
          state.activeConversationId = payload.conversation.conversationId;
        }
        if (Array.isArray(payload.messages)) {
          state.messages = payload.incremental ? [...committedMessages,...payload.messages] : payload.messages;
          reply=payload.messages.at(-1);
          state.conversationContext = payload.context??null;
          state.nextTask=null;
          state.taskDraft=null;
          renderInspector();
        }
        if (payload.omittedMessages > 0 && reply?.role==="assistant") {
          turnOmissions.set(reply,{
            component: "AE-35",
            title: `Earlier messages omitted from this reply (${payload.omittedMessages})`,
            detail: "Open System Inspector → AE-35 to review retained scope and history. The transcript remains available.",
            error: false,
          });
        }
        const used=payload.usage?.find(u=>u.operation==="hal.conversation");
        if (used) metrics=JSON.stringify({
          model: used.modelIdentity ?? state.hal?.model ?? "HAL",
          metrics: payload.metrics ?? null,
          providerTokens: used.providerTokens ?? null,
          estimatedInputUnits: used.estimatedInputUnits ?? null,
          estimatedOutputUnits: used.estimatedOutputUnits ?? null,
        }, null, 2);
      } else if (eventType === "error") {
        if (payload.autoCreatedMission?.missionId) {
          state.activeConversationMissionId = payload.autoCreatedMission.missionId;
          state.activeMissionId = payload.autoCreatedMission.missionId;
          void loadMissions();
        }
        if (payload.conversation?.conversationId) {
          state.activeConversationId = payload.conversation.conversationId;
        }
        const msg = payload.error || "Inference failed.";
        const wasCancelled = Boolean(payload.cancelled || payload.code === "cancelled");
        if (!wasCancelled) state.lastError = msg;
        if(payload.updateReceipt && payload.operatorMessage && payload.conversation?.conversationId===state.activeConversationId){
          state.messages=[...committedMessages,payload.operatorMessage,payload.updateReceipt];
          state.conversationContext=payload.context;
          state.systemEvents.push({
            component: "HAL",
            title: wasCancelled ? "Generation cancelled" : "Inference error",
            detail: msg,
            error: !wasCancelled,
          });
        } else {
          failedAttemptRecorded = payload.failedAttempt ?? {
            attemptId: `local-${Date.now().toString(36)}`,
            afterSequence,
            prompt: text,
            errorCode: payload.code || (wasCancelled ? "cancelled" : "chat-failed"),
            errorMessage: msg,
            cancelled: wasCancelled,
            createdAt: now,
          };
          state.failedAttempts = [...state.failedAttempts, failedAttemptRecorded];
        }
      }
    };

    // The turn ends on its terminal frame; a stalled stream is abandoned (ADR 0097).
    await consumeChatStream(response, handleEvent, { signal: controller.signal });
    cancelDraftPaint();
    if (inlineThinkBuf) {
      if (inInlineThink) turn.think(inlineThinkBuf);
      else if (streamBodyEl) {
        state.streamingDraft += inlineThinkBuf;
        paintStreamingDraft();
      }
      inlineThinkBuf = "";
    } else if (!reply && streamBodyEl && state.streamingDraft) {
      paintStreamingDraft();
    }
  } catch (err) {
    cancelDraftPaint();
    if (err && err.name === "AbortError") {
      failedAttemptRecorded = {
        attemptId: `local-${Date.now().toString(36)}`,
        afterSequence,
        prompt: text,
        errorCode: "cancelled",
        errorMessage: "Generation stopped by operator.",
        cancelled: true,
        createdAt: now,
      };
      state.failedAttempts = [...state.failedAttempts, failedAttemptRecorded];
    } else if (err instanceof ChatStreamStalled) {
      const seen = err.diagnostics;
      const detail = `No data for ${Math.round(seen.waitedMs / 1000)} s after ${seen.frames} frame(s) and ${seen.bytes} bytes; last frame: ${seen.lastEvent ?? "none"}.`;
      state.lastError = `The stream stalled. ${detail}`;
      failedAttemptRecorded = {
        attemptId: `local-${Date.now().toString(36)}`,
        afterSequence,
        prompt: text,
        errorCode: "stream-stalled",
        errorMessage: `Stream stalled. ${detail}`,
        cancelled: false,
        createdAt: now,
      };
      state.failedAttempts = [...state.failedAttempts, failedAttemptRecorded];
    } else {
      const msg = err instanceof Error ? err.message : String(err);
      state.lastError = msg;
      failedAttemptRecorded = {
        attemptId: `local-${Date.now().toString(36)}`,
        afterSequence,
        prompt: text,
        errorCode: "network-error",
        errorMessage: msg,
        cancelled: false,
        createdAt: now,
      };
      state.failedAttempts = [...state.failedAttempts, failedAttemptRecorded];
    }
  } finally {
    // Keep the operator's prompt visible even when a turn fails or disconnects:
    // replace the optimistic pending bubble with a failedAttempt card (with Retry / Edit)
    // so prompts and error diagnostics are never silently erased.
    if (state.messages.includes(pendingMessage)) {
      state.messages = state.messages.filter(m => m !== pendingMessage);
      if (!failedAttemptRecorded) {
        failedAttemptRecorded = {
          attemptId: `local-${Date.now().toString(36)}`,
          afterSequence,
          prompt: text,
          errorCode: "unconfirmed",
          errorMessage: "The stream ended before the reply was saved. Your prompt was preserved below — you can retry or edit it.",
          cancelled: false,
          createdAt: now,
        };
        state.failedAttempts = [...state.failedAttempts, failedAttemptRecorded];
      }
    }
    if(reply?.role==="assistant" && reply.attribution?.artifact && !controller.signal.aborted &&
       state.messages.includes(reply) && state.activeView==="conversation")state.previewId=reply.messageId;
    const panel=turn.finish(metrics);
    if(panel && reply?.role==="assistant") turnPanels.set(reply,panel);
    else if(panel && failedAttemptRecorded) failedAttemptRecorded.activity = panel;
    else if(panel && state.systemEvents.length) {
      const failure=state.systemEvents.at(-1);
      failure.activity=panel;
      failure.title+=" · View activity";
    }
    activeTurn=null;
    state.streaming = false;
    updateHeaderAndLens();
    state.activeRequestId = null;
    state.streamAbort = null;
    state.streamingDraft = "";
    await loadConversations();
    await refreshSystemAndTelemetry();
    updateHeaderAndLens();
    renderConversationView(true);
  }
}

async function cancelActiveGeneration() {
  const reqId = state.activeRequestId;
  if (reqId) {
    try {
      await apiFetch("/api/chat/cancel", { method: "POST", body: JSON.stringify({ requestId: reqId }) });
    } catch {
      // client abort below still terminates stream
    }
  }
  state.streamAbort?.abort();
}

async function loadConversations() {
  try {
    const data = await apiFetch("/api/conversations?all=1");
    state.conversations = data.conversations ?? [];
  } catch {
    state.conversations = [];
  }
}

async function loadMissions() {
  const data = await apiFetch("/api/missions");
  state.missions = data.missions ?? [];
  if (state.activeView === "missions" || state.activeView === "investigation" || state.activeView === "evidence") {
    renderActiveView();
  }
}

async function createMission(input) {
  const res = await apiFetch("/api/missions", { method: "POST", body: JSON.stringify(input) });
  await loadMissions();
  if (res.mission?.missionId) {
    await loadMissionDetail(res.mission.missionId);
  }
  await refreshSystemAndTelemetry();
}

/** One input starts a survey; the new mission opens with its engagement panel. */
async function startFieldSurvey(input) {
  const res = await apiFetch("/api/field/start", { method: "POST", body: JSON.stringify({ origins: input.origins, depth: input.depth }) });
  await loadMissions();
  if (res && res.result && res.result.missionId) {
    await loadMissionDetail(res.result.missionId);
    // The server advanced a first slice; the survey goes on while the page shows it (ADR 0091).
    for (let attempt = 0; attempt < 40 && !engagementPanel; attempt++) await new Promise(resolve => setTimeout(resolve, 250));
    if (res.result.runs?.at(-1)?.state === "running") engagementPanel?.advanceField(res.result.missionId);
  }
  await refreshSystemAndTelemetry();
}

let loadMissionDetailTicket = 0;
async function loadMissionDetail(missionId) {
  const ticket = ++loadMissionDetailTicket;
  if (state.activeMissionId !== missionId) state.missionDetail = state.investigation = null;
  state.activeMissionId = missionId;
  if (state.activeView === "missions" && !state.missionDetail) renderActiveView();
  try {
    const detail = await apiFetch(`/api/missions/${encodeURIComponent(missionId)}`);
    if (ticket !== loadMissionDetailTicket || state.activeMissionId !== missionId) return;
    state.missionDetail = detail;
  } catch {
    if (ticket !== loadMissionDetailTicket || state.activeMissionId !== missionId) return;
    state.missionDetail = null;
  }
  updateHeaderAndLens();
  renderInspector();
  if (state.activeView === "missions") renderActiveView();
}

let loadInvestigationTicket = 0;
async function loadInvestigation(missionId) {
  const ticket = ++loadInvestigationTicket;
  if (state.activeMissionId !== missionId) state.missionDetail = state.investigation = null;
  state.activeMissionId = missionId;
  if (state.activeView === "investigation" && !state.investigation) renderActiveView();
  try {
    const path="/api/missions/"+encodeURIComponent(missionId);
    const [data,registry]=await Promise.all([apiFetch(path+"/investigation"),apiFetch(path+"/findings").catch(()=>null)]);
    if (ticket !== loadInvestigationTicket || state.activeMissionId !== missionId) return;
    state.investigation = data.investigation ? {...data.investigation,registry} : null;
  } catch {
    if (ticket !== loadInvestigationTicket || state.activeMissionId !== missionId) return;
    state.investigation = null;
  }
  updateHeaderAndLens();
  renderInspector();
  if (state.activeView === "investigation") renderActiveView();
}

let loadEvidenceCatalogTicket = 0;
async function loadEvidenceCatalog() {
  const ticket = ++loadEvidenceCatalogTicket;
  const scope = state.evidenceFilterMissionId;
  const query = state.evidenceFilterMissionId
    ? `?mission=${encodeURIComponent(state.evidenceFilterMissionId)}`
    : "";
  try {
    const data = await apiFetch(`/api/evidence${query}`);
    if (ticket !== loadEvidenceCatalogTicket || scope !== state.evidenceFilterMissionId) return;
    state.evidenceRecords = data.evidence ?? [];
  } catch {
    if (ticket !== loadEvidenceCatalogTicket || scope !== state.evidenceFilterMissionId) return;
    state.evidenceRecords = [];
  }
  if (state.activeView === "evidence") renderActiveView();
}

let selectEvidenceRecordTicket = 0;
async function selectEvidenceRecord(missionId, evidenceId) {
  const ticket = ++selectEvidenceRecordTicket;
  const scope = state.evidenceFilterMissionId;
  try {
    const data = await apiFetch(`/api/evidence/${encodeURIComponent(missionId)}/${encodeURIComponent(evidenceId)}`);
    if (ticket !== selectEvidenceRecordTicket || scope !== state.evidenceFilterMissionId) return;
    state.selectedEvidence = data.evidence ?? null;
  } catch {
    if (ticket !== selectEvidenceRecordTicket || scope !== state.evidenceFilterMissionId) return;
    state.selectedEvidence = null;
  }
  if (state.activeView === "evidence") renderActiveView();
}

async function loadLogs() {
  const params = new URLSearchParams();
  if (state.logsComponent !== "ALL") params.set("component", state.logsComponent);
  if (state.logsSeverity !== "all") params.set("severity", state.logsSeverity);
  params.set("limit", "150");
  try {
    const data = await apiFetch(`/api/logs?${params.toString()}`);
    state.logs = data.logs ?? [];
  } catch {
    state.logs = [];
  }
  if (state.activeView === "logs") renderActiveView();
}

async function changeConnections(command){
  const revision=state.providers?.desk?.revision;
  const result=await apiFetch("/api/connections",{method:"POST",body:JSON.stringify({...command,revision})});
  if(state.activeView==="configuration"){
    preferences.section=preferences.visible??preferences.section;
    preferences.notice=({limit:"Limits saved",save:"Preset saved",apply:"Models applied for this session",test:"Connection check complete. See the connection below.",check:"Credential status updated",rotate:"Key replaced",add:"Connection saved. Select it in AI models.",delete:"Connection deleted",clearUsage:"Counters cleared"})[command.action]??"Settings saved";
  }
  state.hal=result.hal;
  state.providers={...state.providers,desk:result.desk};
  updateHeaderAndLens();
  await Promise.all([loadProviders(),loadContextBudget(),refreshSystemAndTelemetry()]);
  renderActiveView();
}
async function loadProviders() {
  try {
    state.providers = await apiFetch("/api/providers");
    if(state.providers.desk){
      state.hal=state.providers.active;
      updateHeaderAndLens();
    }
  } catch {
    state.providers = null;
  }

}

// M3.2B-3: requested versus effective per-consumer context budgets and observed consumption.
async function loadContextBudget() {
  const missionParam = state.activeMissionId ? `?mission=${encodeURIComponent(state.activeMissionId)}` : "";
  try {
    const res = await apiFetch(`/api/context-budget${missionParam}`);
    state.contextBudget = res.contextBudget ?? null;
  } catch {
    state.contextBudget = null;
  }

}

// Read-only: fetches the Cognition read-model views for the selected mission scope. The mathematics
// view carries the declarative catalogue of experimental statistical operations that the Laboratory renders
// from; laboratory results come only from the POST route and are never stored. The hypotheses view carries
// the persisted knowledge ledger (hypotheses, revisions, targets, predictions, outcomes); it changes only
// through the knowledge POST route.
let cognitionRequest = 0;
async function loadCognition() {
  const ticket = ++cognitionRequest;
  const scope = state.cognitionMissionId;
  const missionParam = state.cognitionMissionId ? `?mission=${encodeURIComponent(state.cognitionMissionId)}` : "";
  try {
    const [overview, mathematics, heuristics, evidence, hypotheses, desk] = await Promise.all([
      apiFetch(`/api/cognition/overview${missionParam}`),
      apiFetch(`/api/cognition/mathematics${missionParam}`),
      apiFetch(`/api/cognition/heuristics${missionParam}`),
      apiFetch(`/api/cognition/evidence${missionParam}`),
      apiFetch(`/api/cognition/hypotheses${missionParam}`),
      scope ? apiFetch("/api/missions/" + encodeURIComponent(scope) + "/workstation")
        .catch(error => ({ error: error.message })) : null,
    ]);
    if (ticket !== cognitionRequest || scope !== state.cognitionMissionId) return;
    state.cognition = {
      workspace: desk?.workspace, reviewError: desk?.error,
      overview: overview.cognition,
      mathematics: mathematics.cognition,
      heuristics: heuristics.cognition,
      evidence: evidence.cognition,
      hypotheses: hypotheses.cognition,
    };
    state.cognitionError = null;
  } catch (err) {
    if (ticket !== cognitionRequest || scope !== state.cognitionMissionId) return;
    state.cognition = null;
    state.cognitionError = err && err.message ? err.message : "Cognition read model unavailable.";
  }
  if (state.activeView === "cognition") renderActiveView();
  void loadConnectivity();
  void loadExtensions();
  void loadEvaluation();
}

// Evaluation summaries change only when `odyssey evaluate run` writes a report beside the database; the page
// reads them and computes nothing. An unreadable file is listed as such, never silently skipped.
async function loadEvaluation() {
  try {
    const response = await apiFetch("/api/evaluation");
    state.evaluation = response.evaluation;
    state.evaluationError = null;
  } catch (err) {
    state.evaluation = null;
    state.evaluationError = err && err.message ? err.message : "Evaluation reports unavailable.";
  }
  if (state.activeView === "cognition" && state.cognitionView === "evaluation") renderActiveView();
}

// Connectivity is scoped server-side (mission, run, component, extension type, state); the perspective is a
// client-side selection over the same report. Runtime edges exist only inside a mission scope, so the report
// says so instead of implying that an unscoped graph describes any run.
let loadConnectivityTicket = 0;
async function loadConnectivity() {
  const ticket = ++loadConnectivityTicket;
  const scope = state.cognitionMissionId;
  const params = new URLSearchParams();
  if (state.cognitionMissionId) params.set("mission", state.cognitionMissionId);
  const filters = state.connectivityFilters;
  if (filters.runId) params.set("run", filters.runId);
  if (filters.component) params.set("component", filters.component);
  if (filters.extensionType) params.set("extensionType", filters.extensionType);
  if (filters.state) params.set("state", filters.state);
  const query = params.toString();
  state.connectivity = null;
  state.connectivityError = null;
  state.missionRuns = [];
  try {
    const [report, mission] = await Promise.all([
      apiFetch(`/api/cognition/connectivity${query ? `?${query}` : ""}`),
      state.cognitionMissionId ? apiFetch(`/api/missions/${encodeURIComponent(state.cognitionMissionId)}`) : Promise.resolve(null),
    ]);
    if (ticket !== loadConnectivityTicket || scope !== state.cognitionMissionId) return;
    state.connectivity = report.cognition;
    state.missionRuns = mission && mission.runs ? mission.runs : [];
  } catch (err) {
    if (ticket !== loadConnectivityTicket || scope !== state.cognitionMissionId) return;
    state.connectivityError = err && err.message ? err.message : "Connectivity read model unavailable.";
  }
  if (state.activeView === "cognition" && state.cognitionView === "connectivity") renderActiveView();
}

// The catalogue may be unconfigured (503); that is reported as unavailable, never as an empty catalogue.
async function loadExtensions() {
  try {
    const response = await apiFetch("/api/extensions");
    state.extensions = response.extensions;
  } catch (err) {
    state.extensions = { unavailable: true, message: err && err.message ? err.message : "Extension catalogue unavailable." };
  }
  if (state.activeView === "cognition" && state.cognitionView === "extensions") renderActiveView();
}

async function refreshSystemAndTelemetry() {
  const missionParam = state.activeMissionId ? `?mission=${encodeURIComponent(state.activeMissionId)}` : "";
  try {
    const [sys, tel] = await Promise.all([
      apiFetch(`/api/system${missionParam}`),
      apiFetch(`/api/telemetry${missionParam}`),
    ]);
    state.system = sys;
    state.telemetry = tel.telemetry ?? null;
    state.connected = true;
  } catch {
    state.connected = false;
  }
  updateHeaderAndLens();
  renderInspector();
  if (state.activeView === "systems" || state.activeView === "telemetry") {
    renderActiveView();
  }
}

async function runLifecycleAction(action, missionId, runId) {
  if (action === "resume") {
    openRunDialog(missionId, runId);
    return;
  }
  try {
    await apiFetch(`/api/runs/${encodeURIComponent(missionId)}/${encodeURIComponent(runId)}/${action}`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    await loadMissions();
    await loadMissionDetail(missionId);
    await refreshSystemAndTelemetry();
  } catch (err) {
    state.lastError = err instanceof Error ? err.message : "Action failed.";
    updateHeaderAndLens();
  }
}

function populateQuestionOptions(domainId) {
  els.runQuestion.replaceChildren();
  const domain = state.domains.find((d) => d.id === domainId) ?? state.domains[0];
  if (!domain) return;
  for (const q of domain.questions) {
    const opt = document.createElement("option");
    opt.value = q.id;
    opt.textContent = q.description ? `${q.id} — ${q.description}` : q.id;
    els.runQuestion.appendChild(opt);
  }
}

let optionsGeneration = 0;
async function refreshRunOptions(scopeOnly = false) {
  const generation = ++optionsGeneration;
  els.runKnowledge.checked = false;
  els.runKnowledge.disabled = true;
  els.runReferenceLabel.textContent = "Checking enabled references…";
  if (!scopeOnly) {
    els.runMcp.disabled = els.runOperation.disabled = true;
    els.runMcp.replaceChildren(new Option("Off", ""));
    els.runOperation.replaceChildren(new Option("Choose an operation…", ""));
    els.runCalculations.value = "";
    document.getElementById("run-example").textContent = "";
  }
  try {
    const data = await apiFetch("/api/run-options?mission=" + encodeURIComponent(els.runMission.value.trim()));
    if (generation !== optionsGeneration) return;
    const packages = data.packageDomains.filter(domain => els.runForm.dataset.resume || domain === els.runDomain.value).length;
    els.runReferenceLabel.textContent = data.references || packages
      ? "Use applicable reviewed references · " + data.references + " catalogue · " + packages + " mission packages. Selected text may reach the provider."
      : "No enabled catalogue references or applicable mission packages";
    els.runKnowledge.disabled = !data.references && !packages;
    if (scopeOnly && !els.runOperation.disabled) return;
    for (const id of data.servers) els.runMcp.add(new Option(id, id));
    els.runMcp.disabled = !data.servers.length;
    for (const [label, operations] of [["Math", data.primitives], ["Experimental statistics", data.statistics]]) {
      const group = document.createElement("optgroup");
      group.label = label;
      for (const { algorithmId, version, example } of operations) {
        const request = { algorithmId, version, input: null };
        if (operations === data.statistics) request.parameterSource = { kind: "operator-supplied", source: "" };
        const option = new Option(`${algorithmId} @ ${version}`, JSON.stringify(request));
        option.dataset.example = JSON.stringify(example);
        group.appendChild(option);
      }
      els.runOperation.appendChild(group);
    }
    els.runOperation.disabled = false;
  } catch (error) {
    if (generation === optionsGeneration) els.runReferenceLabel.textContent = "Options unavailable. " + error.message;
  }
}

function openRunDialog(prefillMissionId, resumeId = null) {
  const resuming = resumeId !== null;
  els.runForm.dataset.resume = resumeId ?? "";
  document.getElementById("run-dialog-title").textContent = resuming ? "Resume analysis run" : "Start analysis run";
  document.getElementById("run-submit").textContent = resuming ? "Resume run" : "Start run";
  els.runMission.readOnly = resuming;
  els.runCurrentLimits.checked = false;
  els.runCurrentLimits.closest("label").classList.toggle("run-field-hidden", !resuming);
  for (const field of [els.runDomain, els.runQuestion, els.runFixtures, els.runTitle]) {
    field.disabled = resuming;
    field.closest("label").classList.toggle("run-field-hidden", resuming);
  }
  els.runForm.querySelector("details").open = resuming;
  els.runError.textContent = "";
  els.runMission.value = prefillMissionId || "";
  els.runTitle.value = "";
  els.runSalPost.checked = false;
  const reviewOff=state.hal?.mode==="provider" && state.providers?.desk?.route.sal==="off";
  els.runSal.disabled=els.runSalPost.disabled=reviewOff;
  els.runSal.checked = !reviewOff && Boolean(state.settings?.defaultSal);
  els.runDomain.replaceChildren();
  for (const d of state.domains) {
    const opt = document.createElement("option");
    opt.value = d.id;
    opt.textContent = `${d.id} (${d.revision})`;
    els.runDomain.appendChild(opt);
  }
  if (state.domains[0]) populateQuestionOptions(state.domains[0].id);
  void refreshRunOptions();
  els.runDialog.showModal();
}

function bindStaticControls() {
  document.addEventListener("visibilitychange",syncLensMotion);
  syncLensMotion();
  els.toggleSidebar.appendChild(createIcon("sidebar", 16));
  els.toggleInspector.appendChild(createIcon("inspector", 16));
  els.refreshInspector.appendChild(createIcon("refresh", 15));

  dismissPanels=bindShell(els.shell,state,jump);
  document.addEventListener("keydown",event=>{
    if(event.key==="Escape"&&!event.defaultPrevented&&!event.isComposing&&state.previewId&&
      state.activeView==="conversation"&&!document.querySelector("dialog[open]"))showPreview(null,true);
  });
  els.refreshInspector.addEventListener("click", () => void refreshSystemAndTelemetry());

  els.runMission.addEventListener("input", () => void refreshRunOptions(true));
  els.runDomain.addEventListener("change", () => {
    populateQuestionOptions(els.runDomain.value);
    void refreshRunOptions(true);
  });
  let running=null;
  const submit=document.getElementById("run-submit");
  async function stopRun(){
    if(!running){els.runDialog.close();return;}
    const current=running;
    els.runCancel.disabled=true;
    els.runCancel.textContent="Stopping…";
    try{
      await apiFetch("/api/runs/"+encodeURIComponent(current.id)+"/"+encodeURIComponent(current.run)+"/cancel",
        {method:"POST",body:"{}"});
    }catch{
      current.controller.abort();
    }
  }
  els.runDialog.addEventListener("cancel",e=>{if(running){e.preventDefault();void stopRun();}});
  els.runCancel.addEventListener("click",stopRun);
  els.runOperation.addEventListener("change", () => {
    if (!els.runOperation.value) return;
    try {
      const parsed = JSON.parse(els.runCalculations.value.trim() || "[]");
      const items = Array.isArray(parsed) ? parsed : [parsed];
      if (items.length >= 16) throw new Error("At most 16 calculations per run.");
      const request = JSON.parse(els.runOperation.value);
      document.getElementById("run-example").textContent =
        `Example input for ${request.algorithmId} (synthetic) • ${els.runOperation.selectedOptions[0].dataset.example}`;
      items.push(request);
      els.runCalculations.value = JSON.stringify(items, null, 2);
      els.runError.textContent = "";
      els.runCalculations.focus();
    } catch (error) {
      els.runError.textContent = error.message;
    } finally {
      els.runOperation.value = "";
    }
  });
  els.runForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if(running) return;
    els.runError.textContent = "";
    try {
      const payload = {
        missionId: els.runMission.value.trim(),
        domainId: els.runDomain.value,
        questionId: els.runQuestion.value,
        fixtureDir: els.runFixtures.value.trim(),
        title: els.runTitle.value.trim() || undefined,
        sal: els.runSal.checked || els.runSalPost.checked,
        salPost: els.runSalPost.checked,
        knowledge: els.runKnowledge.checked,
        informationalMcp: els.runMcp.value || null,
        calculations: JSON.parse(els.runCalculations.value.trim() || "[]"),
      };
      const resume = els.runForm.dataset.resume;
      const path = resume ? `/api/runs/${encodeURIComponent(payload.missionId)}/${encodeURIComponent(resume)}/resume` : "/api/runs";
      const { sal, salPost, knowledge, informationalMcp, calculations } = payload;
      const body = resume ? {
        sal, salPost, knowledge, informationalMcp, calculations, useCurrentLimits: els.runCurrentLimits.checked,
      } : payload;
      const run=resume||"run-"+crypto.randomUUID();
      if(!resume) body.clientRunId=run;
      running={id:payload.missionId,run,controller:new AbortController()};
      els.runCancel.textContent="Stop run";
      submit.disabled=true;
      const res = await apiFetch(path, { method: "POST", body: JSON.stringify(body),signal:running.controller.signal });
      els.runDialog.close();
      if(res.state==="cancelled") openDesk(payload.missionId,"budget");
      await loadMissions();
      await loadMissionDetail(payload.missionId || res.missionId);
      if (state.activeView === "cognition") await loadCognition();
      if (state.activeView === "conversation") renderConversationView();
      if (state.activeView === "investigation") await loadInvestigation(state.activeMissionId);
      await refreshSystemAndTelemetry();
    } catch (err) {
      els.runError.textContent = err instanceof Error ? err.message : "Unable to start analysis run.";
    } finally {
      running=null;
      submit.disabled=false;
      els.runCancel.disabled=false;
      els.runCancel.textContent="Cancel";
    }
  });
}

async function connectSession() {
  const token = readSessionTokenFromLocation();
  if (!token) {
    state.sessionToken = null;
    state.connected = false;
    state.lastError = "Missing session token. Open ODYSSEY using the full \"Open: http://127.0.0.1:<port>/#token=...\" link printed by odyssey serve.";
    updateHeaderAndLens();
    renderInspector();
    renderActiveView();
    return;
  }

  state.sessionToken = token;
  state.lastError = null;

  try {
    const base = await apiFetch("/api/state");
    state.hal = base.hal;
    state.domains = base.domains ?? [];
    state.settings = base.settings ?? { limits: null, defaultSal: false };
    state.connected = true;

    await Promise.all([
      loadMissions(),
      loadConversations(),
      loadProviders(),
      loadContextBudget(),
      refreshSystemAndTelemetry(),
    ]);

    if (state.conversations.length > 0 && !state.activeConversationId) {
      await selectConversation(state.conversations[0]);
    } else {
      updateHeaderAndLens();
      renderActiveView();
    }
  } catch (err) {
    state.connected = false;
    if (!state.lastError) {
      state.lastError = err instanceof Error ? err.message : "Unable to connect to local ODYSSEY backend.";
    }
    updateHeaderAndLens();
    renderInspector();
    renderActiveView();
  }
}

async function bootstrap() {
  bindStaticControls();
  renderNavigation();
  renderInspector();
  renderConversationView();

  window.addEventListener("hashchange", () => {
    if (window.location.hash.includes("token=")) {
      void connectSession();
    }
  });

  await connectSession();
  watchToolInbox(apiFetch,()=>state.connected && (state.streaming||state.workflowApplying||els.runDialog.open||
    (state.activeView==="configuration"&&document.querySelector(".tool-permissions")?.offsetParent)));
  watchWorkflowProposals(apiFetch,{
    scope:()=>state.activeConversationMissionId||"general",active:()=>state.connected&&state.activeView==="conversation",
    busy:()=>state.streaming||els.runDialog.open,setBusy:value=>{state.workflowApplying=value;},
    openResult:async (result,streamKickoff)=>{
      await loadMissions();await loadConversations();
      if(streamKickoff?.missionId&&streamKickoff?.message){
        resetConversation();
        state.activeConversationMissionId=streamKickoff.missionId==="general"?null:streamKickoff.missionId;
        await navigate("conversation");
        renderConversationView();
        updateHeaderAndLens();
        pendingWorkflowKickoff = streamKickoff;
        void sendChatMessage();
        return;
      }
      if(result?.conversationId){await navigate("conversation");await selectConversation({missionId:result.missionId,conversationId:result.conversationId});return;}
      resetConversation();state.activeConversationMissionId=result?.missionId==="general"?null:(result?.missionId??null);renderConversationView();
      if(result?.runId||result?.engagementId){await loadMissionDetail(result.missionId);await navigate("missions");}
      updateHeaderAndLens();
    },
  });
}

void bootstrap();
