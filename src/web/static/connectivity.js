// Connectivity workspace (M3.2B-2): the declared architecture beside the runtime records that were actually
// observed, in five perspectives.
//
// The view renders only the server read model. It derives nothing on its own: an edge exists because a
// registry, manifest or persisted runtime record states it, its state comes from that record, and an absent
// interaction renders as absent. "Observed" means a persisted record shows that a connection carried something
// (a compiled snapshot, a participation audit, a produced record, an MCP read audit); it never means the model
// used it, agreed with it or even read it. This is not a graph reasoning engine.

import { fmtNum, makePill, makeRow } from "/inspector.js";

const PERSPECTIVES = [
  { id: "architecture", label: "Architecture", note: "Declared component connections from registries, manifests and the run pipeline, beside the same connections when a run exercised them." },
  { id: "extension-dependencies", label: "Extension dependencies", note: "Installed extensions, their exact-pin dependencies and the components whose interfaces they bind to." },
  { id: "runtime-participation", label: "Runtime participation", note: "Which subsystems actually produced or consumed something in scope: reasoning producers, AE-35 compiles, HAL and SAL participation audits, informational reads." },
  { id: "context-composition", label: "Context composition", note: "What each compiled context contains: included evidence, omissions, deterministic results and approved references." },
  { id: "provenance", label: "Provenance", note: "Where every record in scope came from: the evidence an observation cites, the producer of a result, the context that carried it." },
];

const STATE_LABELS = {
  declared: "Declared",
  available: "Available",
  observed: "Observed",
  disabled: "Disabled",
  failed: "Failed",
  planned: "Planned",
  disconnected: "Disconnected",
};

// Edge colours by state. Declared is muted; observed is the only state drawn in a saturated colour.
const STATE_COLORS = {
  declared: "#657282",
  available: "#8C98A6",
  observed: "#65C18C",
  disabled: "#4A5563",
  failed: "#E64B3C",
  planned: "#3C4652",
  disconnected: "#D7AA63",
};

const STATE_TONES = {
  declared: "muted",
  available: "neutral",
  observed: "healthy",
  disabled: "muted",
  failed: "error",
  planned: "muted",
  disconnected: "warning",
};

const KIND_LABELS = {
  subsystem: "Subsystem",
  capability: "Registered capability",
  extension: "Extension",
  section: "Reference section",
  evidence: "Evidence",
  context: "Compiled context",
  record: "Reasoning record",
  ledger: "Knowledge ledger",
};

const NODE_STATE_LABELS = {
  active: "Active",
  registered: "Registered",
  "installed-enabled": "Installed · enabled",
  "installed-disabled": "Installed · disabled",
  "installed-incompatible": "Installed · incompatible",
  "not-implemented": "Not implemented",
};

const NODE_WIDTH = 200;

/**
 * State pill of a selected node. A reference section is shared by every context that selected or
 * omitted it, so its pill states selection explicitly instead of the generic "Active" label.
 */
function nodeStatePill(node) {
  if (node.kind === "section" && typeof node.detail?.selected === "boolean") {
    const into = Number(node.detail.selectedContexts ?? 0);
    const from = Number(node.detail.omittedFromContexts ?? 0);
    return node.detail.selected
      ? makePill(`Selected into ${into} context${into === 1 ? "" : "s"}${from > 0 ? `, omitted from ${from}` : ""}`, "healthy")
      : makePill(`Not selected${from > 0 ? ` (omitted from ${from} context${from === 1 ? "" : "s"})` : ""}`, "muted");
  }
  const label = NODE_STATE_LABELS[node.state] ?? node.state;
  const tone = node.state === "active" || node.state === "installed-enabled" ? "healthy" : node.state === "installed-incompatible" ? "error" : "muted";
  return makePill(label, tone);
}
const NODE_HEIGHT = 36;
const COLUMN_GAP = 90;
const ROW_GAP = 14;
const MARGIN = 24;

const SVG_NS = "http://www.w3.org/2000/svg";

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function svgEl(tag, attrs) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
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

function statePill(state) {
  return makePill(STATE_LABELS[state] ?? state, STATE_TONES[state] ?? "muted");
}

function truncate(text, max) {
  if (typeof text !== "string") return "";
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function legendChips(report) {
  const row = el("div", "conn-legend");
  for (const entry of report.legend) {
    const chip = el("span", "conn-legend-item");
    const swatch = el("span", "conn-swatch");
    swatch.style.backgroundColor = STATE_COLORS[entry.state] ?? STATE_COLORS.declared;
    swatch.title = entry.meaning;
    chip.append(swatch, el("span", null, STATE_LABELS[entry.state] ?? entry.state));
    row.appendChild(chip);
  }
  return row;
}

function countStrip(report) {
  const strip = el("div", "metric-strip");
  for (const state of Object.keys(STATE_LABELS)) {
    const count = report.counts ? report.counts[state] : undefined;
    if (count === undefined || count === 0) continue;
    const card = el("div", "metric-card");
    card.append(el("div", "metric-label", `${STATE_LABELS[state]} connections`), el("div", "metric-value mono", fmtNum(count)));
    strip.appendChild(card);
  }
  return strip.childElementCount === 0 ? null : strip;
}

function scopeText(report) {
  const scope = report.scope ?? { missionId: null, runId: null, runsInScope: 0 };
  if (scope.runId) return `Scope: run ${scope.runId} of mission ${scope.missionId}.`;
  if (scope.missionId) return `Scope: mission ${scope.missionId} (${fmtNum(scope.runsInScope)} runs inspected).`;
  return "Scope: declared architecture only. Choose a mission to see runtime records; without one nothing is claimed about any run.";
}

// ---- Layout -------------------------------------------------------------------------------------

function compareIds(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Layered left-to-right layout. Layer = longest path from a source node, relaxed a bounded number of
 * times so that a cycle (dependency declarations can form one) settles instead of looping.
 */
function layout(nodes, edges) {
  const ids = [...nodes.keys()].sort(compareIds);
  const layer = new Map(ids.map((id) => [id, 0]));
  const predecessors = new Map(ids.map((id) => [id, []]));
  for (const edge of edges) {
    if (!predecessors.has(edge.to) || !layer.has(edge.from)) continue;
    predecessors.get(edge.to).push(edge.from);
  }
  for (let pass = 0; pass < ids.length + 1; pass += 1) {
    let changed = false;
    for (const id of ids) {
      let next = 0;
      for (const from of predecessors.get(id)) next = Math.max(next, (layer.get(from) ?? 0) + 1);
      if (next > (layer.get(id) ?? 0)) {
        layer.set(id, next);
        changed = true;
      }
    }
    if (!changed) break;
  }
  const layers = new Map();
  for (const id of ids) {
    const index = layer.get(id) ?? 0;
    if (!layers.has(index)) layers.set(index, []);
    layers.get(index).push(id);
  }
  const columnCount = Math.max(1, layers.size);
  const positions = new Map();
  let maxRows = 1;
  for (const [index, column] of [...layers.entries()].sort((a, b) => a[0] - b[0])) {
    maxRows = Math.max(maxRows, column.length);
    column.forEach((id, row) => {
      positions.set(id, {
        x: MARGIN + index * (NODE_WIDTH + COLUMN_GAP),
        y: MARGIN + row * (NODE_HEIGHT + ROW_GAP),
      });
    });
  }
  return {
    positions,
    width: MARGIN * 2 + columnCount * NODE_WIDTH + (columnCount - 1) * COLUMN_GAP,
    height: MARGIN * 2 + maxRows * NODE_HEIGHT + (maxRows - 1) * ROW_GAP,
  };
}

function edgePath(from, to) {
  const x1 = from.x + NODE_WIDTH;
  const y1 = from.y + NODE_HEIGHT / 2;
  const x2 = to.x;
  const y2 = to.y + NODE_HEIGHT / 2;
  const bend = Math.max(40, (x2 - x1) / 2);
  return `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`;
}

// ---- Graph --------------------------------------------------------------------------------------

function renderGraph(report, visibleEdges, selection, onSelect) {
  const nodes = new Map();
  for (const edge of visibleEdges) {
    for (const id of [edge.from, edge.to]) {
      const node = report.nodes.find((candidate) => candidate.id === id);
      if (node) nodes.set(id, node);
    }
  }
  if (visibleEdges.length === 0) {
    return emptyBox("No connections in this perspective", "No edge matches the current scope and filters. This is an empty result, not a healthy one: check the mission scope, the state filter and the perspective.");
  }
  const { positions, width, height } = layout(nodes, visibleEdges);
  const scroller = el("div", "conn-canvas");
  const svg = svgEl("svg", { class: "graph-svg conn-svg", viewBox: `0 0 ${width} ${height}`, width, height, role: "img", "aria-label": "Connectivity graph" });
  svg.style.maxWidth = "none";
  const defs = svgEl("defs", {});
  for (const [state, color] of Object.entries(STATE_COLORS)) {
    const marker = svgEl("marker", { id: `conn-arrow-${state}`, viewBox: "0 0 10 10", refX: "9", refY: "5", markerWidth: "7", markerHeight: "7", orient: "auto-start-reverse" });
    marker.appendChild(svgEl("path", { d: "M 0 0 L 10 5 L 0 10 z", fill: color }));
    defs.appendChild(marker);
  }
  svg.appendChild(defs);

  for (const edge of visibleEdges) {
    const from = positions.get(edge.from);
    const to = positions.get(edge.to);
    if (!from || !to) continue;
    const d = edgePath(from, to);
    const color = STATE_COLORS[edge.state] ?? STATE_COLORS.declared;
    const group = svgEl("g", { class: "conn-edge", tabindex: "0", role: "button", "aria-label": `${edge.label}: ${STATE_LABELS[edge.state]}` });
    const hit = svgEl("path", { d, fill: "none", stroke: "transparent", "stroke-width": "14" });
    const line = svgEl("path", {
      d,
      fill: "none",
      stroke: color,
      "stroke-width": edge.state === "observed" ? "2.5" : "1.5",
      "stroke-dasharray": edge.evidenceKind === "runtime-record" ? "none" : "5 4",
      "marker-end": `url(#conn-arrow-${edge.state})`,
      opacity: edge.state === "declared" || edge.state === "planned" ? "0.75" : "1",
    });
    group.append(hit, line);
    if (selection && selection.kind === "edge" && selection.id === edge.id) {
      line.setAttribute("stroke-width", "4");
      group.setAttribute("data-selected", "true");
    }
    group.addEventListener("click", () => onSelect({ kind: "edge", id: edge.id }));
    group.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        onSelect({ kind: "edge", id: edge.id });
      }
    });
    svg.appendChild(group);
  }

  for (const [id, node] of [...nodes.entries()].sort((a, b) => compareIds(a[0], b[0]))) {
    const position = positions.get(id);
    const group = svgEl("g", { class: "conn-node", tabindex: "0", role: "button", "aria-label": node.label });
    const box = svgEl("rect", {
      x: position.x,
      y: position.y,
      width: NODE_WIDTH,
      height: NODE_HEIGHT,
      rx: "6",
      class: `conn-node-box conn-node-${node.kind}`,
    });
    const selected = selection && selection.kind === "node" && selection.id === id;
    if (selected) box.setAttribute("data-selected", "true");
    const label = svgEl("text", { x: position.x + 10, y: position.y + (node.version ? 15 : 22), class: "conn-node-label" });
    label.textContent = truncate(node.label, 30);
    group.append(box, label);
    if (node.version) {
      const version = svgEl("text", { x: position.x + 10, y: position.y + 28, class: "conn-node-version" });
      version.textContent = truncate(String(node.version), 28);
      group.appendChild(version);
    }
    group.addEventListener("click", () => onSelect({ kind: "node", id }));
    group.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        onSelect({ kind: "node", id });
      }
    });
    svg.appendChild(group);
  }
  scroller.appendChild(svg);
  return scroller;
}

function nodeLabel(report, id) {
  const node = report.nodes.find((candidate) => candidate.id === id);
  return node ? node.label : id;
}

function selectionPanel(report, visibleEdges, selection) {
  const resolved = selection
    ? selection.kind === "edge"
      ? visibleEdges.some((candidate) => candidate.id === selection.id)
      : report.nodes.some((candidate) => candidate.id === selection.id)
    : false;
  const box = panel("Selection", resolved ? null : "Select a node or an edge in the graph. Edge meanings are documented below the legend.");
  if (!selection) return box;
  if (selection.kind === "edge") {
    const edge = visibleEdges.find((candidate) => candidate.id === selection.id);
    if (!edge) return box;
    const head = el("div", "compact-event-head");
    head.append(el("span", null, edge.label), statePill(edge.state), makePill(edge.evidenceKind === "runtime-record" ? "runtime record" : "declared only", edge.evidenceKind === "runtime-record" ? "neutral" : "muted"));
    const grid = el("div", "kv-grid");
    grid.append(
      makeRow("From", nodeLabel(report, edge.from), true),
      makeRow("To", nodeLabel(report, edge.to), true),
      makeRow("Meaning", (report.legend.find((entry) => entry.state === edge.state) ?? {}).meaning ?? "No documented meaning."),
    );
    grid.appendChild(makeRow("Mission", edge.missionId ?? "none (mission independent)"));
    if (edge.runId) grid.appendChild(makeRow("Run", edge.runId, true));
    if (edge.reason) grid.appendChild(makeRow("Recorded reason", edge.reason));
    if (edge.units !== null && edge.units !== undefined) grid.appendChild(makeRow("Estimated units", fmtNum(edge.units)));
    box.append(head, grid);
    if (edge.recordRefs.length > 0) {
      const list = el("ul", "gap-list");
      for (const ref of edge.recordRefs.slice(0, 12)) list.appendChild(el("li", "mono", ref));
      if (edge.recordRefs.length > 12) list.appendChild(el("li", null, `+ ${edge.recordRefs.length - 12} more`));
      box.appendChild(el("h4", "inspector-subhead", "Justifying records"));
      box.appendChild(list);
    }
    return box;
  }
  const node = report.nodes.find((candidate) => candidate.id === selection.id);
  if (!node) return box;
  const head = el("div", "compact-event-head");
  head.append(el("span", null, node.label), makePill(KIND_LABELS[node.kind] ?? node.kind, "neutral"), nodeStatePill(node));
  const grid = el("div", "kv-grid");
  grid.appendChild(makeRow("Identifier", node.id, true));
  grid.appendChild(makeRow("Component", node.subsystem));
  if (node.version) grid.appendChild(makeRow("Version", node.version, true));
  for (const [key, value] of Object.entries(node.detail ?? {})) {
    if (value === null || value === undefined) continue;
    grid.appendChild(makeRow(key, typeof value === "boolean" ? (value ? "yes" : "no") : String(value)));
  }
  const connected = visibleEdges.filter((edge) => edge.from === node.id || edge.to === node.id);
  box.append(head, grid);
  box.appendChild(el("h4", "inspector-subhead", `Connections in this perspective (${connected.length})`));
  const list = el("ul", "gap-list");
  for (const edge of connected.slice(0, 12)) {
    const item = el("li", "conn-edge-row");
    item.append(statePill(edge.state), el("span", null, edge.from === node.id ? `→ ${truncate(nodeLabel(report, edge.to), 40)}` : `← ${truncate(nodeLabel(report, edge.from), 40)}`));
    list.appendChild(item);
  }
  if (connected.length === 0) list.appendChild(el("li", null, "None in this perspective."));
  box.appendChild(list);
  return box;
}

function acceptancePanel(report) {
  const box = panel(
    "Integration acceptance",
    "One row per cognitive subsystem. Every column comes from the audit recorded in the read model; nothing is inferred from imports, tests or this view.",
  );
  for (const row of report.acceptance) {
    const item = el("div", "compact-event");
    const head = el("div", "compact-event-head");
    head.append(el("span", null, row.capability), makePill(row.implemented ? "implemented" : "not implemented", row.implemented ? "neutral" : "muted"));
    if (row.empiricallyEvaluated) head.appendChild(makePill("empirically evaluated", "healthy"));
    const grid = el("div", "kv-grid");
    grid.appendChild(makeRow("Registered", row.registered === "yes" ? "yes" : row.registered === "no" ? "no" : "not applicable"));
    grid.appendChild(makeRow("Runtime consumer", row.runtimeConsumer));
    grid.appendChild(makeRow("Persisted", row.persisted));
    grid.appendChild(makeRow("Observed reaching a context", row.observedInContext > 0 ? fmtNum(row.observedInContext) : "none in scope"));
    grid.appendChild(makeRow("Participation recorded", row.participationRecorded ? "yes" : "no"));
    grid.appendChild(makeRow("Empirically evaluated", row.empiricallyEvaluated ? "yes" : "no"));
    item.append(head, grid, el("p", "compact-event-msg", row.note));
    box.appendChild(item);
  }
  return box;
}

function perspectiveSelector(activeId, onChange) {
  const tabs = el("div", "cognition-tabs conn-perspectives");
  tabs.setAttribute("role", "tablist");
  for (const perspective of PERSPECTIVES) {
    const active = perspective.id === activeId;
    const btn = el("button", active ? "cognition-tab active" : "cognition-tab");
    btn.type = "button";
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", active ? "true" : "false");
    btn.appendChild(el("span", null, perspective.label));
    btn.addEventListener("click", () => onChange(perspective.id));
    tabs.appendChild(btn);
  }
  return tabs;
}

function filterSelect(labelText, ariaLabel, current, options, onChange) {
  const field = el("label", "field-label");
  field.appendChild(el("span", null, labelText));
  const select = el("select", "select-control");
  select.setAttribute("aria-label", ariaLabel);
  for (const option of options) select.appendChild(new Option(option.label, option.value));
  select.value = current ?? "";
  select.addEventListener("change", () => onChange(select.value || null));
  field.appendChild(select);
  return field;
}

/**
 * ctx: { report, filters: { perspective, runId, component, extensionType, state }, missions, runs,
 *        onFilterConnectivity(filters) }
 * The mission scope and refresh actions live in the Cognition header (see renderCognitionView).
 */
export function renderConnectivity(container, ctx) {
  const report = ctx.report;
  const filters = ctx.filters ?? { perspective: "architecture" };
  const perspective = PERSPECTIVES.some((entry) => entry.id === filters.perspective) ? filters.perspective : "architecture";
  let selection = null;
  // The Cognition workspace owns the page header (mission scope, refresh) and the tabs; this view
  // only owns its own section so that a re-draw never removes the navigation.
  const section = el("div", "conn-section");
  container.appendChild(section);

  const filtersRow = () => {
    const row = el("div", "conn-filters");
    row.appendChild(
      filterSelect(
        "Run",
        "Connectivity run filter",
        filters.runId ?? "",
        [{ label: "All runs", value: "" }, ...(ctx.runs ?? []).map((run) => ({ label: `${run.runId} · ${run.state}`, value: run.runId }))],
        (value) => ctx.onFilterConnectivity({ runId: value }),
      ),
    );
    row.appendChild(
      filterSelect(
        "Connection state",
        "Connectivity state filter",
        filters.state ?? "",
        [{ label: "All states", value: "" }, ...Object.keys(STATE_LABELS).map((state) => ({ label: STATE_LABELS[state], value: state }))],
        (value) => ctx.onFilterConnectivity({ state: value }),
      ),
    );
    row.appendChild(
      filterSelect(
        "Extension type",
        "Connectivity extension type filter",
        filters.extensionType ?? "",
        [
          { label: "All types", value: "" },
          { label: "skill", value: "skill" },
          { label: "knowledge-pack", value: "knowledge-pack" },
          { label: "plugin", value: "plugin" },
          { label: "mcp-server", value: "mcp-server" },
          { label: "math-extension", value: "math-extension" },
        ],
        (value) => ctx.onFilterConnectivity({ extensionType: value }),
      ),
    );
    row.appendChild(
      filterSelect(
        "Component",
        "Connectivity component filter",
        filters.component ?? "",
        [
          { label: "All components", value: "" },
          ...["discovery", "ae35", "hal", "sal", "chandra", "monolith", "harness", "cognition", "knowledge", "mcp-server"].map((id) => ({ label: id, value: id })),
        ],
        (value) => ctx.onFilterConnectivity({ component: value }),
      ),
    );
    return row;
  };

  const draw = () => {
    section.replaceChildren();
    const note = PERSPECTIVES.find((entry) => entry.id === perspective).note;
    section.appendChild(perspectiveSelector(perspective, (next) => {
      ctx.onFilterConnectivity({ perspective: next });
    }));
    section.appendChild(filtersRow());

    const summary = panel(perspective === "architecture" ? "Architecture perspective" : `${PERSPECTIVES.find((entry) => entry.id === perspective).label} perspective`, note);
    summary.appendChild(el("p", "muted-note", scopeText(report)));
    const strip = countStrip(report);
    if (strip !== null) summary.appendChild(strip);
    summary.appendChild(legendChips(report));
    section.appendChild(summary);

    const visibleEdges = report.edges.filter((edge) => edge.perspectives.includes(perspective));
    const graphPanel = panel("Graph", "Solid lines are backed by a runtime record; dashed lines are declarations. Only observed connections are drawn in colour.");
    graphPanel.appendChild(renderGraph(report, visibleEdges, selection, (next) => {
      selection = next;
      draw();
    }));
    section.appendChild(graphPanel);

    const columns = el("div", "conn-columns");
    columns.appendChild(selectionPanel(report, visibleEdges, selection));
    columns.appendChild(acceptancePanel(report));
    section.appendChild(columns);

    if ((report.assessmentMcp ?? []).length > 0) {
      const tools = panel("Reviewed assessment MCP participation", "Recorded qualification, dispatch, context delivery and evidence references for the selected runs.");
      for (const { runId, lifecycle } of report.assessmentMcp) {
        const item = el("div", "compact-event");
        const head = el("div", "compact-event-head");
        head.append(el("span", null, `${lifecycle.toolId} · ${runId}`), makePill(lifecycle.verified ? "verified" : "incomplete", lifecycle.verified ? "healthy" : "muted"));
        const grid = el("div", "kv-grid");
        grid.append(makeRow("Advertised / review", `${lifecycle.advertised ? "yes" : "unavailable"} / ${lifecycle.review}`), makeRow("Authorized", lifecycle.authorized ? "yes" : "no"));
        for (const attempt of lifecycle.attempts) {
          grid.append(makeRow("Invocation / response", `${attempt.invocation} / ${attempt.responseReceived ? "received" : "unavailable"}`),
            makeRow("HAL / SAL successful contexts", `${attempt.contextIncluded.filter(row => row.consumer === "HAL" && row.outcome === "ok").length} / ${attempt.contextIncluded.filter(row => row.consumer === "SAL" && row.outcome === "ok").length}`),
            makeRow("HAL interpretation / SAL citation", `${attempt.referenced.hal ? "recorded" : "none"} / ${attempt.referenced.sal ? "recorded" : "none"}`));
        }
        item.append(head, grid);
        tools.appendChild(item);
      }
      section.appendChild(tools);
    }

    if ((report.assessmentProfiles ?? []).length > 0) {
      const profiles = panel("Assessment profile participation", "Qualified evidence and independently recorded model interpretations for the selected runs.");
      for (const { runId, lifecycle } of report.assessmentProfiles) {
        const item = el("div", "compact-event");
        const head = el("div", "compact-event-head");
        head.append(el("span", null, `${lifecycle.profile} · ${runId}`), makePill(lifecycle.verified ? "verified" : "incomplete", lifecycle.verified ? "healthy" : "muted"));
        const grid = el("div", "kv-grid");
        grid.append(makeRow("Observed outcome", lifecycle.conclusion), makeRow("Profile evidence", String(lifecycle.evidencePins.length)),
          makeRow("HAL / SAL grant", `${lifecycle.grants?.hal ?? "none"} / ${lifecycle.grants?.sal ?? "none"}`),
          makeRow("HAL / SAL successful contexts", `${lifecycle.contextIncluded.filter(row => row.consumer === "HAL").length} / ${lifecycle.contextIncluded.filter(row => row.consumer === "SAL").length}`),
          makeRow("HAL interpretation / SAL citation", `${lifecycle.referenced.hal ? "recorded" : "none"} / ${lifecycle.referenced.sal ? "recorded" : "none"}`));
        for (const session of lifecycle.sessions) {
          grid.append(makeRow(`${session.context} lifecycle`, `${session.state} · session ${session.sessionCleanup} · vault ${session.vaultCleanup}`));
        }
        item.append(head, grid);
        profiles.appendChild(item);
      }
      section.appendChild(profiles);
    }

    if ((report.limitations ?? []).length > 0) {
      const limits = panel("Limitations of this view", null);
      const list = el("ul", "gap-list");
      for (const line of report.limitations) list.appendChild(el("li", null, line));
      limits.appendChild(list);
      section.appendChild(limits);
    }
  };

  draw();
}
