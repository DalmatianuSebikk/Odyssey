import {createIcon} from "./icons.js";
const STATUS_LABELS = {
  ready: "Ready",
  active: "Active",
  standby: "Standby",
  unavailable: "Unavailable",
  "not-configured": "Not configured",
  failed: "Failed",
  "not-implemented": "Not implemented",
};

const COMPONENT_ORDER = [
  { key: "hal", id: "HAL", role: "Intelligence Runtime" },
  { key: "sal", id: "SAL", role: "Independent Critic" },
  { key: "ae35", id: "AE-35", role: "Context & Accounting" },
  { key: "monolith", id: "MONOLITH", role: "Evidence & Persistence" },
  { key: "chandra", id: "CHANDRA", role: "Policy & Lifecycle" },
  { key: "discovery", id: "DISCOVERY", role: "Domains & Capabilities" },
];

function fmtNum(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "N/A";
  return value.toLocaleString();
}

function fmtMs(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "N/A";
  if (value >= 1000) return `${(value / 1000).toFixed(2)}s`;
  return `${Math.round(value)}ms`;
}

function fmtPct(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "N/A";
  return `${value.toFixed(1)}%`;
}

function makeRow(label, value, mono = false) {
  const row = document.createElement("div");
  row.className = "kv-row";
  const k = document.createElement("span");
  k.className = "kv-key";
  k.textContent = label;
  const v = document.createElement("span");
  v.className = mono ? "kv-val mono" : "kv-val";
  v.textContent = value === null || value === undefined || value === "" ? "N/A" : String(value);
  row.append(k, v);
  return row;
}

function makeSection(title, rows) {
  const section = document.createElement("section");
  section.className = "inspector-section";
  const h = document.createElement("h4");
  h.className = "inspector-subhead";
  h.textContent = title;
  section.appendChild(h);
  for (const node of rows) section.appendChild(node);
  return section;
}

function makePill(text, tone = "neutral") {
  const span = document.createElement("span");
  span.className = `status-pill tone-${tone}`;
  span.textContent = text;
  return span;
}

function statusTone(status) {
  if (status === "active" || status === "ready") return "healthy";
  if (status === "standby" || status === "not-configured") return "warning";
  if (status === "failed") return "error";
  return "muted";
}

function resolveChatContextMetrics(ae, conversationContext, contextBudget, inConversation) {
  if (!inConversation) return null;
  const providerWindow = Number.isSafeInteger(contextBudget?.providerContextWindowTokens) && contextBudget.providerContextWindowTokens > 0
    ? contextBudget.providerContextWindowTokens
    : null;
  const p = conversationContext?.profile ?? null;
  if (p) {
    const used = Number.isFinite(p.total) ? p.total : 0;
    const hardLimit = Number.isFinite(p.hardLimit) && p.hardLimit > 0 ? p.hardLimit : (ae?.effectiveLimits?.hardLimit ?? 16000);
    const softBudget = Number.isFinite(p.softBudget) && p.softBudget > 0 ? p.softBudget : (ae?.effectiveLimits?.softBudget ?? hardLimit);
    const budget = providerWindow ?? hardLimit;
    const remaining = Math.max(0, budget - used);
    const pct = budget > 0 ? Math.min(100, Math.round((used / budget) * 1000) / 10) : 0;
    return {
      fresh: false,
      used,
      budget,
      remaining,
      pct,
      softBudget,
      hardLimit,
      providerWindow,
      stage: p.stage ?? "normal",
      through: conversationContext.through ?? null,
      included: p.included ?? 0,
      excluded: p.excluded ?? 0,
      system: p.system ?? 0,
      history: p.history ?? 0,
      current: p.current ?? 0,
      mission: p.mission ?? 0,
      sources: p.sources ?? 0,
      provider: conversationContext.provider ?? null,
    };
  }
  const hardLimit = contextBudget?.effective?.hardLimit ?? ae?.effectiveLimits?.hardLimit ?? 16000;
  const softBudget = contextBudget?.effective?.softBudget ?? ae?.effectiveLimits?.softBudget ?? hardLimit;
  const budget = providerWindow ?? hardLimit;
  return {
    fresh: true,
    used: 0,
    budget,
    remaining: budget,
    pct: 0,
    softBudget,
    hardLimit,
    providerWindow,
    stage: "normal",
    through: 0,
    included: 0,
    excluded: 0,
    system: 0,
    history: 0,
    current: 0,
    mission: 0,
    sources: 0,
    provider: null,
  };
}

function mcpHealthDisplay(health) {
  if (health === "online") return { label: "Online", tone: "healthy" };
  if (health === "offline") return { label: "Offline", tone: "error" };
  if (health === "error") return { label: "Error", tone: "error" };
  if (health === "unprobed") return { label: "Unchecked", tone: "warning" };
  return { label: "Disabled", tone: "muted" };
}

function discoveryStatusSummary(data) {
  const op = data?.mcp?.operational;
  if (!op || !op.total) return null;
  const issues = (op.offline ?? 0) + (op.error ?? 0);
  if (issues > 0) return { label: `MCP ${issues} err`, tone: "error" };
  if (op.online > 0) return { label: `MCP ${op.online}/${op.enabled}`, tone: "healthy" };
  if (op.enabled > 0) return { label: `${op.enabled} MCP`, tone: "warning" };
  return null;
}

function componentSummaryLine(key, data, chatCtx = null) {
  if (!data) return "Connecting…";
  if (key === "hal") return data.mode === "mock" ? `Mock · ${data.model ?? "offline"}` : `${data.provider ?? "provider"} · ${data.model ?? "N/A"}`;
  if (key === "sal") return data.available ? `${data.model ? `${data.model} · ` : ""}${data.reviewCount} review(s)` : "Not configured";
  if (key === "ae35") {
    if (chatCtx) return `${fmtPct(chatCtx.pct)} used · ${fmtNum(chatCtx.remaining)} left`;
    return data.utilizationPct !== null ? `${fmtPct(data.utilizationPct)} est. context` : `${data.accounting?.recordCount ?? 0} usage record(s)`;
  }
  if (key === "monolith") return `${data.missionCount} mission(s) · ${data.evidenceCount} evidence`;
  if (key === "chandra") return `${data.decisionCounts?.allowed ?? 0} allow · ${data.decisionCounts?.denied ?? 0} deny`;
  if (key === "discovery") {
    const op = data.mcp?.operational;
    if (op && op.total > 0) {
      const issues = (op.offline ?? 0) + (op.error ?? 0);
      if (issues > 0) return `MCP: ${op.online}/${op.enabled} online · ${issues} offline/err`;
      if (op.online > 0) return `MCP: ${op.online}/${op.enabled} online (${op.total} found)`;
      if (op.enabled > 0) return `MCP: ${op.enabled} active (unchecked)`;
      return `${data.domains?.length ?? 0} domains · ${op.total} MCP off`;
    }
    return `${data.domains?.length ?? 0} domain(s) registered`;
  }
  return data.role ?? "";
}

function renderComponentDetails(system, selectedId, activeMissionId, activeConversationId, chatActive, chatCtx = null, actions = {}) {
  const box = document.createElement("div");
  box.className = "inspector-detail-body";

  if (!system || !system.components) {
    const empty = document.createElement("p");
    empty.className = "muted-note";
    empty.textContent = "Awaiting runtime state from backend.";
    box.appendChild(empty);
    return box;
  }

  const c = system.components;

  if (selectedId === "HAL") {
    const hal = c.hal;
    const rows = [
      makeRow("Mode", hal.mode === "provider" ? "Live provider" : "Synthetic mock", true),
      makeRow("Provider", hal.provider ?? "mock", true),
      makeRow("Model", hal.model ?? "N/A", true),
      makeRow("Profile", hal.profileName ?? "Default / CLI", true),
      makeRow("Protocol", hal.protocol ?? "N/A", true),
      makeRow("Endpoint host", hal.endpointHost ?? "N/A", true),
      makeRow("Current generation", hal.activeGeneration ? `Active (${fmtMs(hal.activeGeneration.elapsedMs)})` : chatActive ? "Chat in progress" : "Idle", true),
      makeRow("Last duration", fmtMs(hal.lastDurationMs), true),
      makeRow("Last TTFT", fmtMs(hal.lastTtftMs), true),
      makeRow("Total HAL calls", fmtNum(hal.totalCalls), true),
      makeRow("Session", activeConversationId ?? hal.activeGeneration?.conversationId ?? "None", true),
    ];
    box.appendChild(makeSection("Inference runtime", rows));

    const errNodes = [];
    if (!hal.lastError) {
      const ok = document.createElement("p");
      ok.className = "muted-note";
      ok.textContent = "No active inference errors.";
      errNodes.push(ok);
    } else {
      const item = document.createElement("div");
      item.className = "compact-event";
      const top = document.createElement("div");
      top.className = "compact-event-head";
      const code = document.createElement("span");
      code.className = "mono tone-text-error";
      code.textContent = hal.lastError.code ?? "error";
      const ts = document.createElement("span");
      ts.className = "muted-ts";
      ts.textContent = (hal.lastError.timestamp ?? "").slice(11, 19);
      top.append(code, ts);
      const msg = document.createElement("p");
      msg.className = "compact-event-msg";
      msg.textContent = hal.lastError.message;
      item.append(top, msg);
      errNodes.push(item);
    }
    box.appendChild(makeSection("Recorded errors", errNodes));
    return box;
  }

  if (selectedId === "SAL") {
    const sal = c.sal;
    const salModelText = sal.model ? `${sal.model}${sal.sharedWithHal ? " (shared with HAL)" : ""}` : "Not configured";
    box.appendChild(makeSection("Independent critic", [
      makeRow("Availability", sal.available ? (sal.defaultEnabled ? "Enabled by default" : "Available on demand") : "Not configured"),
      makeRow("Model", salModelText, true),
      ...(sal.provider ? [makeRow("Provider", sal.provider, true)] : []),
      makeRow("Completed reviews", fmtNum(sal.reviewCount), true),
      makeRow("Disagreements", fmtNum(sal.disagreementCount), true),
    ]));

    const list = [];
    if (!sal.recentReviews || sal.recentReviews.length === 0) {
      const note = document.createElement("p");
      note.className = "muted-note";
      note.textContent = sal.available
        ? "No SAL reviews recorded yet. Request SAL review when starting a mission run."
        : "SAL critic is not configured with an independent model adapter in this session.";
      list.push(note);
    } else {
      for (const rev of sal.recentReviews) {
        const card = document.createElement("div");
        card.className = "compact-event";
        const head = document.createElement("div");
        head.className = "compact-event-head";
        const tag = document.createElement("span");
        tag.className = "mono tone-text-sal";
        tag.textContent = rev.agreement ?? rev.status;
        const mission = document.createElement("span");
        mission.className = "muted-ts";
        mission.textContent = rev.missionId;
        head.append(tag, mission);
        const text = document.createElement("p");
        text.className = "compact-event-msg";
        text.textContent = rev.reason || (rev.notes?.[0]) || `Label: ${rev.label ?? "N/A"} (vs ${rev.comparedLabel ?? "N/A"})`;
        card.append(head, text);
        list.push(card);
      }
    }
    box.appendChild(makeSection("Recorded reviews", list));
    return box;
  }

  if (selectedId === "AE-35") {
    const ae = c.ae35;
    if (chatCtx) {
      const breakdownParts = [
        `Sys ${fmtNum(chatCtx.system)}`,
        `Hist ${fmtNum(chatCtx.history)}`,
        `Prompt ${fmtNum(chatCtx.current)}`,
      ];
      if (chatCtx.mission > 0) breakdownParts.push(`Mission ${fmtNum(chatCtx.mission)}`);
      if (chatCtx.sources > 0) breakdownParts.push(`Sources ${fmtNum(chatCtx.sources)}`);
      const chatRows = [
        makeRow("Scope", chatCtx.fresh ? "Current chat (new)" : `Current chat (msg #${chatCtx.through})`, true),
        makeRow("Context used", `${fmtNum(chatCtx.used)} / ${fmtNum(chatCtx.budget)} (${fmtPct(chatCtx.pct)})`, true),
        makeRow("Remaining", `${fmtNum(chatCtx.remaining)} est. units`, true),
        makeRow("Budget stage", `${chatCtx.stage} · soft ${fmtNum(chatCtx.softBudget)} / hard ${fmtNum(chatCtx.hardLimit)}`, true),
        ...(chatCtx.providerWindow ? [makeRow("Provider window", `${fmtNum(chatCtx.providerWindow)} tokens`, true)] : []),
        makeRow("Breakdown", breakdownParts.join(" · "), true),
        makeRow("History messages", `${fmtNum(chatCtx.included)} included · ${fmtNum(chatCtx.excluded)} omitted`, true),
      ];
      const meter = document.createElement("div");
      meter.className = "util-bar";
      const fill = document.createElement("div");
      fill.className = "util-fill";
      fill.style.width = `${Math.min(100, Math.round(chatCtx.pct))}%`;
      if (chatCtx.pct >= 90) fill.style.background = "var(--status-error)";
      else if (chatCtx.pct >= 75) fill.style.background = "var(--status-warning)";
      meter.appendChild(fill);
      chatRows.unshift(meter);
      box.appendChild(makeSection("Current chat context", chatRows));

      if (chatCtx.provider) {
        box.appendChild(makeSection("Last turn tokens (this chat)", [
          makeRow("Input tokens", fmtNum(chatCtx.provider.input), true),
          makeRow("Output tokens", fmtNum(chatCtx.provider.output), true),
          makeRow("Cached tokens", fmtNum(chatCtx.provider.cacheRead), true),
          makeRow("Reasoning tokens", fmtNum(chatCtx.provider.reasoning), true),
        ]));
      }
    } else {
      const utilRows = [
        makeRow("Context utilization", fmtPct(ae.utilizationPct), true),
        makeRow("Utilization basis", ae.utilizationBasis ?? "N/A", true),
        makeRow("Soft / hard budget", `${fmtNum(ae.effectiveLimits.softBudget)} / ${fmtNum(ae.effectiveLimits.hardLimit)}`, true),
        makeRow("Model capacity", fmtNum(ae.effectiveLimits.modelContextCapacity), true),
        makeRow("Retrieved evidence", fmtNum(ae.retrievedEvidenceCount), true),
        makeRow("Omissions", fmtNum(ae.omissionCount), true),
      ];
      if (typeof ae.utilizationPct === "number") {
        const meter = document.createElement("div");
        meter.className = "util-bar";
        const fill = document.createElement("div");
        fill.className = "util-fill";
        fill.style.width = `${Math.min(100, Math.round(ae.utilizationPct))}%`;
        meter.appendChild(fill);
        utilRows.unshift(meter);
      }
      box.appendChild(makeSection("Context diagnostics", utilRows));
    }

    box.appendChild(makeSection("Workspace token totals", [
      makeRow("Input tokens", fmtNum(ae.accounting.providerReported.inputTokens), true),
      makeRow("Output tokens", fmtNum(ae.accounting.providerReported.outputTokens), true),
      makeRow("Cached tokens", fmtNum(ae.accounting.providerReported.cachedInputTokens), true),
      makeRow("Reasoning tokens", fmtNum(ae.accounting.providerReported.reasoningTokens), true),
    ]));

    box.appendChild(makeSection("Local AE-35 estimates", [
      makeRow("Est. input units", fmtNum(ae.accounting.localEstimates.inputUnits), true),
      makeRow("Est. output units", fmtNum(ae.accounting.localEstimates.outputUnits), true),
      makeRow("Capabilities", (ae.selectedCapabilities ?? []).join(", ") || "None", true),
    ]));
    return box;
  }

  if (selectedId === "MONOLITH") {
    const m = c.monolith;
    box.appendChild(makeSection("Persistence state", [
      makeRow("Storage", m.persistenceMode, true),
      makeRow("Active mission", activeMissionId ?? m.activeMission?.missionId ?? "None", true),
      makeRow("Missions", fmtNum(m.missionCount), true),
      makeRow("Analysis runs", fmtNum(m.runCount), true),
      makeRow("Evidence records", fmtNum(m.evidenceCount), true),
      makeRow("Conversations", fmtNum(m.conversationCount), true),
      makeRow("Checkpoints", fmtNum(m.checkpointCount), true),
    ]));

    const cpNodes = [];
    if (!m.recentCheckpoints || m.recentCheckpoints.length === 0) {
      const note = document.createElement("p");
      note.className = "muted-note";
      note.textContent = "No checkpoints recorded yet.";
      cpNodes.push(note);
    } else {
      for (const cp of m.recentCheckpoints) {
        const row = document.createElement("div");
        row.className = "compact-event";
        const head = document.createElement("div");
        head.className = "compact-event-head";
        const state = document.createElement("span");
        state.className = "mono";
        state.textContent = `${cp.stage} (${cp.state})`;
        const ts = document.createElement("span");
        ts.className = "muted-ts";
        ts.textContent = (cp.createdAt ?? "").slice(11, 19);
        head.append(state, ts);
        const info = document.createElement("p");
        info.className = "compact-event-msg mono";
        info.textContent = `${cp.missionId} · ${cp.runId}`;
        row.append(head, info);
        cpNodes.push(row);
      }
    }
    box.appendChild(makeSection("Recent checkpoints", cpNodes));
    return box;
  }

  if (selectedId === "CHANDRA") {
    const ch = c.chandra;
    const lc = ch.runLifecycleCounts ?? {};
    box.appendChild(makeSection("Policy & lifecycle", [
      makeRow("Enforcement", ch.policyEnforcement, true),
      makeRow("Egress mode", ch.egressMode, true),
      makeRow("Capabilities", (ch.allowedCapabilities ?? []).join(", ") || "None", true),
      makeRow("Allowed / denied", `${fmtNum(ch.decisionCounts?.allowed)} / ${fmtNum(ch.decisionCounts?.denied)}`, true),
      makeRow("Runs active / paused", `${fmtNum(lc.running)} / ${fmtNum(lc.paused)}`, true),
      makeRow("Runs completed / failed", `${fmtNum(lc.completed)} / ${fmtNum(lc.failed)}`, true),
      makeRow("Runs cancelled", fmtNum(lc.cancelled), true),
    ]));

    const decNodes = [];
    if (!ch.recentDecisions || ch.recentDecisions.length === 0) {
      const note = document.createElement("p");
      note.className = "muted-note";
      note.textContent = "No policy decisions recorded yet.";
      decNodes.push(note);
    } else {
      for (const dec of ch.recentDecisions.slice(0, 8)) {
        const item = document.createElement("div");
        item.className = "compact-event";
        const head = document.createElement("div");
        head.className = "compact-event-head";
        const type = document.createElement("span");
        type.className = dec.decision === "deny" ? "mono tone-text-error" : "mono";
        type.textContent = `${dec.decision.toUpperCase()} · ${dec.action}`;
        const ts = document.createElement("span");
        ts.className = "muted-ts";
        ts.textContent = (dec.decidedAt ?? "").slice(11, 19);
        head.append(type, ts);
        const msg = document.createElement("p");
        msg.className = "compact-event-msg";
        msg.textContent = dec.reason;
        item.append(head, msg);
        decNodes.push(item);
      }
    }
    box.appendChild(makeSection("Recent policy decisions", decNodes));
    return box;
  }

  const disc = c.discovery;
  const op = disc.mcp?.operational ?? null;
  if (op) {
    const mcpNodes = [];
    const controls = document.createElement("div");
    controls.className = "settings-actions";
    if (actions.onProbeMcp && op.enabled > 0) {
      const checkBtn = document.createElement("button");
      checkBtn.type = "button";
      checkBtn.className = "btn btn-sm";
      checkBtn.disabled = Boolean(actions.mcpProbing);
      checkBtn.textContent = actions.mcpProbing ? "Checking MCPs…" : "Check active MCPs";
      checkBtn.addEventListener("click", () => actions.onProbeMcp());
      controls.appendChild(checkBtn);
    }
    if (actions.onOpenIntegrations) {
      const manageBtn = document.createElement("button");
      manageBtn.type = "button";
      manageBtn.className = "btn btn-sm";
      manageBtn.textContent = "Manage MCPs";
      manageBtn.addEventListener("click", () => actions.onOpenIntegrations());
      controls.appendChild(manageBtn);
    }
    if (controls.childElementCount > 0) mcpNodes.push(controls);

    if (!op.servers || op.servers.length === 0) {
      const none = document.createElement("p");
      none.className = "muted-note";
      none.textContent = "No executable MCP servers detected yet.";
      mcpNodes.push(none);
    } else {
      const ordered = [...op.servers].sort((a, b) => Number(b.enabled) - Number(a.enabled));
      for (const srv of ordered) {
        const item = document.createElement("div");
        item.className = "compact-event";
        const head = document.createElement("div");
        head.className = "compact-event-head";
        const id = document.createElement("span");
        id.className = "mono";
        id.textContent = srv.id;
        const badgeInfo = mcpHealthDisplay(srv.health);
        head.append(id, makePill(badgeInfo.label, badgeInfo.tone));
        const parts = [srv.transport];
        if (srv.toolCount > 0) parts.push(`${srv.toolCount} tool(s)`);
        if (typeof srv.lastDurationMs === "number") parts.push(fmtMs(srv.lastDurationMs));
        if (srv.lastProbedAt) parts.push(`checked ${srv.lastProbedAt.slice(11, 19)}`);
        const meta = document.createElement("p");
        meta.className = "compact-event-msg";
        meta.textContent = parts.join(" · ");
        item.append(head, meta);
        if (srv.lastError && srv.enabled) {
          const err = document.createElement("p");
          err.className = "compact-event-msg tone-text-error";
          err.textContent = srv.lastError;
          item.appendChild(err);
        }
        mcpNodes.push(item);
      }
    }
    box.appendChild(makeSection(`Executable MCPs (${op.online}/${op.enabled} online)`, mcpNodes));
  }
  const domNodes = (disc.domains ?? []).map((dom) => {
    const item = document.createElement("div");
    item.className = "compact-event";
    const name = document.createElement("div");
    name.className = "compact-event-head";
    const id = document.createElement("span");
    id.className = "mono";
    id.textContent = dom.id;
    const rev = document.createElement("span");
    rev.className = "muted-ts mono";
    rev.textContent = dom.revision;
    name.append(id, rev);
    const meta = document.createElement("p");
    meta.className = "compact-event-msg";
    meta.textContent = `${dom.questions.length} question(s) · ${dom.supportedArtifactKinds.length} artifact kind(s)`;
    item.append(name, meta);
    return item;
  });
  box.appendChild(makeSection("Registered domains", domNodes));
  box.appendChild(makeSection("Extensions", [
    makeRow("Skills runtime", STATUS_LABELS[disc.skills?.status] ?? "Not implemented"),
    makeRow("MCP integrations", STATUS_LABELS[disc.mcp?.status] ?? "Not implemented"),
  ]));
  return box;
}

export function renderSystemInspector(container, options) {
  const { system, selectedComponent, onSelectComponent, activeMissionId, activeConversationId, conversationContext, contextBudget, inConversation } = options;
  const chatCtx = resolveChatContextMetrics(system?.components?.ae35 ?? null, conversationContext ?? null, contextBudget ?? null, Boolean(inConversation));
  const hadFocus=container.querySelector(".comp-row:focus")!==null;
  container.replaceChildren();

  const list = document.createElement("div");
  list.className = "component-list";
  list.setAttribute("role", "tablist");
  list.setAttribute("aria-orientation","vertical");
  list.onkeydown=e=>{
    const tabs=[...list.children],index=tabs.indexOf(e.target);
    if(index<0) return;
    const dest={Home:0,End:tabs.length-1,ArrowDown:(index+1)%tabs.length,ArrowUp:(index+tabs.length-1)%tabs.length}[e.key];
    if(typeof dest==="number"){e.preventDefault();tabs[dest].click();}
  };
  list.setAttribute("aria-label", "ODYSSEY harness components");

  for (const meta of COMPONENT_ORDER) {
    const data = system?.components?.[meta.key] ?? null;
    const chatActive = meta.key==="hal" && options.chatActive && (data?.status==="standby" || data?.status==="ready");
    const status = chatActive ? "active" : data?.status ?? "unavailable";
    const discBadge = meta.key === "discovery" ? discoveryStatusSummary(data) : null;
    const tone = discBadge ? discBadge.tone : statusTone(status);
    const badgeLabel = discBadge ? discBadge.label : (chatActive ? "Chat active" : STATUS_LABELS[status] ?? status);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute("role","tab");
    btn.id="inspect-"+meta.key;
    btn.setAttribute("aria-controls","component-details");
    const active = meta.id === selectedComponent;
    btn.tabIndex=active?0:-1;
    btn.className = active ? "comp-row active" : "comp-row";
    btn.setAttribute("aria-selected", String(active));

    const left = document.createElement("div");
    left.className = "comp-row-left";
    const dot = document.createElement("span");
    dot.className = `status-dot tone-${tone}`;
    const nameWrap = document.createElement("div");
    nameWrap.className = "comp-name-wrap";
    const title = document.createElement("span");
    title.className = "comp-name";
    title.textContent = meta.id;
    const role = document.createElement("span");
    role.className = "comp-role";
    role.textContent = componentSummaryLine(meta.key, data, meta.key === "ae35" ? chatCtx : null);
    nameWrap.append(title, role);
    const symbol=document.createElement("span");
    symbol.className="component-symbol";
    symbol.append(createIcon(({hal:"lens",sal:"cognition",ae35:"telemetry",monolith:"database",chandra:"shield",discovery:"compass"})[meta.key],18),dot);
    left.append(symbol, nameWrap);

    const badge = makePill(badgeLabel, tone);
    btn.append(left, badge);
    btn.addEventListener("click", () => onSelectComponent(meta.id));
    list.appendChild(btn);
  }

  container.appendChild(list);
  if(hadFocus) list.querySelector(".active")?.focus({preventScroll:true});

  const detailHead = document.createElement("div");
  detailHead.className = "inspector-detail-head";
  const activeMeta = COMPONENT_ORDER.find((c) => c.id === selectedComponent) ?? COMPONENT_ORDER[0];
  const heading = document.createElement("h3");
  heading.textContent = `${activeMeta.id} — ${activeMeta.role}`;
  detailHead.appendChild(heading);
  const details=document.createElement("div");
  details.id="component-details";
  details.setAttribute("role","tabpanel");
  details.setAttribute("aria-labelledby","inspect-"+activeMeta.key);
  details.tabIndex=0;
  details.append(detailHead,renderComponentDetails(system,selectedComponent,activeMissionId,activeConversationId,options.chatActive,chatCtx,{
    onProbeMcp: options.onProbeMcp,
    onOpenIntegrations: options.onOpenIntegrations,
    mcpProbing: options.mcpProbing,
  }));
  container.append(details);
}

export { COMPONENT_ORDER, STATUS_LABELS, statusTone, mcpHealthDisplay, discoveryStatusSummary, fmtNum, fmtMs, fmtPct, makePill, makeRow, componentSummaryLine, resolveChatContextMetrics };
