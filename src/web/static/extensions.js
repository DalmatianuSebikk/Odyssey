// Extensions & knowledge (M3.2B-2): the extension catalogue, installed state, integrity and compatibility,
// the reviewed-source register and the informational MCP inspector.
//
// The tab is the only place in Cognition besides the knowledge form that writes, and it writes only through
// the catalogue: installation validates a manifest and records a lock entry, it never executes anything.
// Installed, compatible, approved and active are shown as four separate facts because they are four separate
// facts. A manifest's capability list is displayed as a declaration, never as an authorization; authorization
// happens in CHANDRA at the access boundary. Informational MCP responses are rendered as data: never as
// evidence, never as instructions, never as authorization.

import { fmtNum, makePill, makeRow } from "/inspector.js";
import { makeBtn } from "/views.js";

const TYPE_LABELS = {
  skill: "Markdown skill (reference, non-executable)",
  "knowledge-pack": "Knowledge pack",
  plugin: "Plugin (metadata + bounded interface)",
  "mcp-server": "Informational MCP server",
  "math-extension": "Math extension",
};

const REVIEW_TONES = { approved: "healthy", excluded: "error", pending: "warning", rejected: "error" };
// Lifecycle states are shown separately from activation and compatibility: an entry can be installed,
// compatible and still unapproved, or approved and disabled.
const LIFECYCLE_TONES = {
  installed: "neutral",
  pending: "warning",
  approved: "healthy",
  rejected: "error",
  enabled: "healthy",
  disabled: "muted",
  incompatible: "error",
  "integrity-failed": "error",
};
const VERDICT_TONES = { imported: "healthy", "partially-imported": "warning", excluded: "error", deferred: "muted" };

const ACTION_LABELS = {
  install: "Install",
  update: "Update",
  remove: "Remove",
  enable: "Enable",
  disable: "Disable",
  verify: "Verify",
  reject: "Rejected attempt",
  review: "Operator review",
};

// UI state that survives re-renders within the page session (not persisted anywhere).
const ui = {
  mcpExtensionId: null,
  mcpMissionId: null,
  mcpUri: "",
  mcpResult: null,
  mcpBusy: false,
  notice: null,
  review: {},
};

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

function shortHash(hash) {
  return typeof hash === "string" ? hash.replace(/^sha256:/, "").slice(0, 12) : "—";
}

function shortRevision(revision) {
  return typeof revision === "string" && revision.length > 12 ? `${revision.slice(0, 12)}…` : revision ?? "—";
}

function actionButton(label, variant, onClick, disabled, reason) {
  const btn = makeBtn(label, variant, null, onClick);
  btn.disabled = Boolean(disabled);
  btn.classList.add("ext-action");
  if (disabled && reason) btn.title = reason;
  return btn;
}

function availabilityPill(source, installed) {
  if (source.extensionId === null) return makePill("invalid manifest", "error");
  if (source.reviewedExclusion) return makePill("reviewed · excluded", "error");
  if (source.duplicateIdentity) return makePill("duplicate identity", "error");
  if (source.issues.length > 0) return makePill("content not verified", "error");
  if (installed === null || installed === undefined) return makePill("available · not installed", "muted");
  return makePill(installed.activation === "enabled" ? "installed · active" : "installed · inactive", installed.activation === "enabled" ? "healthy" : "neutral");
}

function catalogueItem(source, installed) {
  const item = el("div", "compact-event ext-item");
  const head = el("div", "compact-event-head");
  head.append(
    el("span", "mono ext-id", source.extensionId ?? "(unreadable manifest)"),
    makePill(TYPE_LABELS[source.type] ?? source.type ?? "unknown type", "neutral"),
    typeof source.version === "string" ? makePill(source.version, "muted") : makePill("no version", "error"),
  );
  if (source.reviewStatus) head.appendChild(makePill(`review: ${source.reviewStatus}`, REVIEW_TONES[source.reviewStatus] ?? "muted"));
  head.appendChild(availabilityPill(source, installed));
  item.appendChild(head);

  const grid = el("div", "kv-grid");
  grid.appendChild(makeRow("Licence", source.licence ?? "—"));
  grid.appendChild(makeRow("Reference files", fmtNum(source.referenceCount)));
  grid.appendChild(makeRow("Applies to domains", source.domains.length === 0 ? "any (general reference)" : source.domains.join(", ")));
  item.appendChild(grid);

  if (source.reviewedExclusion) {
    item.appendChild(el("p", "compact-event-msg ext-excluded", `Installation refused. ${source.reviewedExclusion.reason} (${source.reviewedExclusion.repository})`));
    return item;
  }
  if (source.issues.length > 0) {
    const list = el("ul", "gap-list");
    for (const issue of source.issues) list.appendChild(el("li", null, `${issue.code}: ${issue.message}`));
    item.appendChild(list);
    return item;
  }
  if (source.duplicateIdentity) {
    item.appendChild(el("p", "compact-event-msg ext-excluded", "Two source directories declare the same identity. Resolve the duplication before installing; neither is selected automatically."));
    return item;
  }

  const actions = el("div", "view-actions ext-actions");
  if (installed === null || installed === undefined) {
    actions.appendChild(actionButton("Install (inactive)", "primary", () => act("install", { extensionId: source.extensionId }), ui.mcpBusy));
  } else {
    const pin = /^(mcp-server\.link-|skill\.local-)/.test(installed.extensionId) ? {expectedHash:installed.manifestHash} : {};
    const incompatible = installed.compatibility.status !== "compatible";
    const approvable = installed.reviewStatus === "approved";
    const enableReason =
      installed.reviewStatus === "rejected"
        ? "Rejected by operator review; content cannot be enabled."
        : !approvable
          ? installed.reviewInvalidatedByManifestChange
            ? "The manifest changed after the last review; a new operator review is required."
            : "Only reviewed and approved extensions can be enabled."
          : incompatible
            ? "Incompatible with this host; resolve the compatibility issues first."
            : null;
    if (installed.activation === "enabled") {
      actions.appendChild(actionButton("Disable", "ghost", () => act("disable", { extensionId: installed.extensionId, ...pin }), ui.mcpBusy));
    } else if (installed.type !== "knowledge-pack" || installed.referenceCount || !installed.dependencies.length) {
      actions.appendChild(actionButton("Enable", "primary", () => act("enable", { extensionId: installed.extensionId, ...pin }), ui.mcpBusy || incompatible || !approvable, enableReason));
    }
    if (installed.type === "knowledge-pack" && installed.dependencies.length > 0) {
      actions.appendChild(actionButton("Enable pack and dependencies", "primary",
        () => act("enable", { extensionId: installed.extensionId, withDependencies: true }),
        ui.mcpBusy || incompatible || !approvable, enableReason));
      item.appendChild(el("p", "muted-note", "Pack-only changes leave dependencies unchanged. Each skill can be disabled independently."));
    }
    actions.appendChild(actionButton("Verify", "ghost", () => act("verify", { extensionId: installed.extensionId }), ui.mcpBusy));
    actions.appendChild(actionButton("Remove", "danger", () => act("remove", { extensionId: installed.extensionId, ...pin }), ui.mcpBusy));
  }
  item.appendChild(actions);
  if (installed && installed.compatibility.issues.length > 0) {
    const list = el("ul", "gap-list");
    for (const issue of installed.compatibility.issues) list.appendChild(el("li", null, `${issue.code}: ${issue.message}`));
    item.appendChild(list);
  }
  return item;
}

function reviewPanel(entry) {
  const state = ui.review[entry.extensionId] ?? { reviewer: "", summary: "", limitations: "" };
  ui.review[entry.extensionId] = state;
  const box = el("div", "ext-review");
  box.appendChild(el("h4", "inspector-subhead", "Operator review"));
  box.appendChild(
    el(
      "p",
      "muted-note",
      `A decision is attributable and bound to the installed manifest (${shortHash(entry.manifestHash)}…). It never executes content and never grants a declared capability; enabling is a separate action. Modified content or a changed source revision ends the previous approval.`,
    ),
  );
  const form = el("div", "lab-fields ext-mcp-form");
  const reviewerInput = el("input", "lab-input");
  reviewerInput.setAttribute("aria-label", "Reviewer name");
  reviewerInput.placeholder = "reviewer (recorded with the decision)";
  reviewerInput.value = state.reviewer;
  const summaryInput = el("input", "lab-input");
  summaryInput.setAttribute("aria-label", "Review summary");
  summaryInput.placeholder = "summary of the review (source, licence, content)";
  summaryInput.value = state.summary;
  const limitationInput = el("input", "lab-input");
  limitationInput.setAttribute("aria-label", "Review limitation (optional)");
  limitationInput.placeholder = "limitation (optional)";
  limitationInput.value = state.limitations;
  const decision = (value) => act("review", {
    extensionId: entry.extensionId,
    ...(/^(mcp-server\.link-|skill\.local-)/.test(entry.extensionId)?{expectedHash:entry.manifestHash}:{}),
    decision: value,
    reviewer: state.reviewer,
    summary: state.summary,
    ...(state.limitations.trim() !== "" ? { limitations: [state.limitations] } : {}),
  });
  const missing = "A reviewer and a summary are required.";
  const approveButton = actionButton("Approve", "primary", () => decision("approved"), true, missing);
  const rejectButton = actionButton("Reject", "danger", () => decision("rejected"), true, missing);
  const sync = () => {
    const ready = !ui.mcpBusy && state.reviewer.trim() !== "" && state.summary.trim() !== "";
    for (const button of [approveButton, rejectButton]) {
      button.disabled = !ready;
      button.title = ready ? "" : missing;
    }
  };
  // Typing must not re-render (it would drop focus), so the button state is updated in place.
  reviewerInput.addEventListener("input", () => {
    state.reviewer = reviewerInput.value;
    sync();
  });
  summaryInput.addEventListener("input", () => {
    state.summary = summaryInput.value;
    sync();
  });
  limitationInput.addEventListener("input", () => {
    state.limitations = limitationInput.value;
  });
  sync();
  form.append(reviewerInput, summaryInput, limitationInput, approveButton, rejectButton);
  box.appendChild(form);
  return box;
}

function installedItem(entry) {
  const item = el("div", "compact-event");
  const head = el("div", "compact-event-head");
  head.append(
    el("span", "mono ext-id", entry.extensionId),
    entry.lifecycle ? makePill(entry.lifecycle, LIFECYCLE_TONES[entry.lifecycle] ?? "muted") : makePill(entry.activation === "enabled" ? "active" : "inactive", entry.activation === "enabled" ? "healthy" : "muted"),
    makePill(entry.compatibility.status === "compatible" ? "compatible" : "incompatible", entry.compatibility.status === "compatible" ? "neutral" : "error"),
    makePill(`review: ${entry.reviewStatus}${entry.reviewOrigin ? ` (${entry.reviewOrigin})` : ""}`, REVIEW_TONES[entry.reviewStatus] ?? "muted"),
  );
  const grid = el("div", "kv-grid");
  grid.appendChild(makeRow("Version", entry.version, true));
  grid.appendChild(makeRow("Manifest hash", shortHash(entry.manifestHash), true));
  grid.appendChild(makeRow("Installed", entry.installedAt));
  grid.appendChild(makeRow("Licence", entry.licence ?? "—"));
  if (entry.source.kind !== "native") grid.appendChild(makeRow("Source", `${entry.source.repository ?? "—"} @ ${shortRevision(entry.source.revision)}`));
  if (entry.applicability) {
    grid.appendChild(makeRow("Applies to domains", entry.applicability.domains.length === 0 ? "any (declared)" : entry.applicability.domains.join(", ")));
    grid.appendChild(makeRow("Mission families", entry.applicability.missionFamilies === "all" ? "all" : entry.applicability.missionFamilies.join(", ")));
  }
  grid.appendChild(makeRow("Dependencies", entry.dependencies.length === 0 ? "none" : entry.dependencies.map((dep) => `${dep.extensionId}@${dep.version}`).join(", ")));
  grid.appendChild(makeRow("Files under integrity check", fmtNum(entry.fileCount)));
  grid.appendChild(makeRow("Execution", entry.execution === "none" ? "none — data only, nothing is executed" : "bounded interface only — no third-party code runs"));
  grid.appendChild(makeRow("Declared capabilities (not authorization)", entry.capabilities.length === 0 ? "none" : entry.capabilities.join(", ")));
  item.append(head, grid);
  if (entry.reviewStatus === "pending" && entry.reviewNote) item.appendChild(el("p", "compact-event-msg", entry.reviewNote));
  if (entry.reviewInvalidatedByManifestChange) item.appendChild(el("p", "compact-event-msg ext-excluded", "The manifest changed after the last operator review; that decision does not carry over."));
  if (Array.isArray(entry.files) && entry.files.length > 0) {
    const list = el("ul", "gap-list");
    for (const file of entry.files.slice(0, 40)) list.appendChild(el("li", "mono", `${file.path} (${fmtNum(file.bytes)} B, ${shortHash(file.sha256)}…)`));
    if (entry.files.length > 40) list.appendChild(el("li", null, `… ${entry.files.length - 40} more`));
    item.appendChild(el("h4", "inspector-subhead", "File inventory (hash-verified on install and verify)"));
    item.appendChild(list);
  }
  if (entry.references.length > 0) {
    const list = el("ul", "gap-list");
    for (const reference of entry.references) {
      list.appendChild(el("li", null, `[${reference.priority}] ${reference.title}${reference.categories.length > 0 ? ` · ${reference.categories.join(", ")}` : ""}`));
    }
    item.appendChild(el("h4", "inspector-subhead", "References (inventoried, hash-verified; whole document or ranked sections)"));
    item.appendChild(list);
  }
  item.appendChild(reviewPanel(entry));
  return item;
}

function reviewedSourcesPanel(reviewed) {
  const box = panel(
    "Reviewed external sources",
    "Repositories that were reviewed for the catalogue, at a pinned revision. Imported files are vendored verbatim; upstream install scripts are never executed. Exclusions are recorded with their reasons.",
  );
  for (const record of reviewed ?? []) {
    const item = el("div", "compact-event");
    const head = el("div", "compact-event-head");
    head.append(el("span", null, record.repository), makePill(record.verdict, VERDICT_TONES[record.verdict] ?? "muted"), makePill(record.licence, "neutral"));
    const grid = el("div", "kv-grid");
    grid.appendChild(makeRow("Pinned revision", shortRevision(record.revision), true));
    grid.appendChild(makeRow("Reviewed", record.reviewedAt));
    grid.appendChild(makeRow("Imported", record.imported.length === 0 ? "nothing" : `${fmtNum(record.imported.length)} file(s)`));
    item.append(head, grid, el("p", "compact-event-msg", record.notes));
    if (record.imported.length > 0) {
      const imported = el("ul", "gap-list");
      for (const entry of record.imported) imported.appendChild(el("li", null, `${entry.path} → ${entry.extensionId}`));
      item.appendChild(imported);
    }
    if (record.excluded.length > 0) {
      item.appendChild(el("h4", "inspector-subhead", "Excluded"));
      const excluded = el("ul", "gap-list");
      for (const entry of record.excluded) excluded.appendChild(el("li", null, `${entry.path} — ${entry.reason}`));
      item.appendChild(excluded);
    }
    box.appendChild(item);
  }
  return box;
}

const MCP_STATE_LABELS = {
  configured: "Configured",
  authorized: "Authorized",
  connected: "Connected",
  invoked: "Invoked",
  "response-received": "Response received",
  "context-included": "Context included",
  referenced: "Referenced",
  failed: "Failed or unavailable",
};

// Lifecycle states of one informational MCP server, each derived from persisted records
// (audit records, context snapshots, participation audits). "Failed" is orthogonal: it is
// the latest recorded outcome, not a stage. Nothing here measures usefulness.
function mcpLifecycleBlock(report, extensionId) {
  const box = el("div", "ext-mcp-lifecycle");
  box.appendChild(el("h4", null, "Lifecycle states (recorded interactions)"));
  const lifecycle = report && Array.isArray(report.servers) ? report.servers.find((server) => server.extensionId === extensionId) : null;
  if (!lifecycle) {
    box.appendChild(el("p", "muted-note", "No lifecycle record is available for this server."));
    return box;
  }
  const head = el("div", "kv-grid");
  head.appendChild(makeRow("Furthest stage recorded", lifecycle.stage));
  if (lifecycle.serverIdentity) head.appendChild(makeRow("Server identity (declared)", `${lifecycle.serverIdentity.name} @ ${lifecycle.serverIdentity.version}`));
  head.appendChild(makeRow("Server declares tools", lifecycle.serverDeclaredTools === null ? "unknown" : lifecycle.serverDeclaredTools ? "yes — never listed or called" : "no"));
  if (lifecycle.failure) head.appendChild(makeRow("Latest recorded failure", `${lifecycle.failure.reasonCode}: ${lifecycle.failure.reason}`));
  box.appendChild(head);
  const list = el("ul", "mcp-state-list");
  for (const [state, evidence] of Object.entries(lifecycle.states)) {
    const item = el("li", "mcp-state-item");
    item.appendChild(makePill(evidence.observed ? "observed" : "not observed", evidence.observed ? "healthy" : "muted"));
    item.appendChild(el("span", "mcp-state-label", MCP_STATE_LABELS[state] ?? state));
    const detail = el("span", "mcp-state-basis", `${evidence.basis}${evidence.count > 0 ? ` [${evidence.count}]` : ""}${evidence.lastRecordedAt ? ` · ${evidence.lastRecordedAt}` : ""}`);
    item.appendChild(detail);
    list.appendChild(item);
  }
  box.appendChild(list);
  if (lifecycle.resources.length > 0) {
    const resources = el("ul", "mcp-resource-list");
    for (const resource of lifecycle.resources) {
      resources.appendChild(
        el(
          "li",
          null,
          `${resource.uri} — ${resource.approved ? "approved" : "not approved"} · reads ${resource.reads} · failed ${resource.failedReads} · contexts ${resource.contextInclusions} · referenced ${resource.references}`,
        ),
      );
    }
    box.appendChild(resources);
  }
  box.appendChild(el("p", "form-note", "A recorded read or a verbatim mention is a fact about recorded interactions, not evidence that a response was useful or interpreted correctly."));
  return box;
}

function knowledgeCoveragePanel(report) {
  const box = panel("Knowledge coverage (installed content)", "Topics are heading titles of the installed reference files; overlaps are exact shared headings or identical section bodies. The inventory shows what is installed and where it overlaps. It is not a quality assessment.");
  if (!report || !Array.isArray(report.references)) {
    box.appendChild(el("p", "muted-note", "No coverage report is available."));
    return box;
  }
  const scope = report.scope;
  const head = el("div", "kv-grid");
  head.appendChild(makeRow("Scope", `${scope.extensions} extension(s), ${scope.references} reference(s), ${scope.totalBytes} bytes (${scope.enabledOnly ? "enabled and compatible" : "all installed"})`));
  if (scope.unverifiedReferences > 0) head.appendChild(makeRow("Unverified", `${scope.unverifiedReferences} file(s) not indexed`));
  box.appendChild(head);
  if (report.references.length === 0) {
    box.appendChild(el("p", "muted-note", "No installed knowledge reference is enabled and compatible."));
  }
  for (const reference of report.references) {
    const row = el("div", "ext-knowledge-ref");
    const title = el("div", "ext-knowledge-title");
    title.appendChild(el("span", "mono", reference.extensionId));
    title.appendChild(el("span", "ext-knowledge-heading", ` — ${reference.title}`));
    title.appendChild(makePill(reference.verified ? "verified" : "unverified", reference.verified ? "healthy" : "error"));
    row.appendChild(title);
    row.appendChild(
      el(
        "div",
        "muted-note",
        `${reference.sectionCount} headings · ${reference.lineCount} lines · ${reference.estimatedUnits} est. units · ${reference.lifecycle} · review ${reference.reviewStatus} · ${reference.licence} · technologies: ${reference.technologies.length > 0 ? reference.technologies.join(", ") : "none declared"}`,
      ),
    );
    if (reference.topics.length > 0) {
      const details = el("details", "ext-knowledge-details");
      details.appendChild(el("summary", null, `${reference.topics.length} topic${reference.topics.length === 1 ? "" : "s"}${reference.topicsTruncated ? " (truncated)" : ""}`));
      details.appendChild(el("p", "ext-knowledge-topics", reference.topics.join(" | ")));
      row.appendChild(details);
    }
    box.appendChild(row);
  }
  if (report.categoryGroups.length > 0) {
    box.appendChild(el("h4", null, "Declared categories"));
    const categories = el("ul", "mcp-resource-list");
    for (const group of report.categoryGroups) categories.appendChild(el("li", null, `${group.category}: ${group.references} reference(s), ${group.topics} topic(s)`));
    box.appendChild(categories);
  }
  if (report.overlaps.length > 0) {
    box.appendChild(el("h4", null, `Headings shared by several references (${report.overlaps.length}${report.overlapsTruncated ? ", list truncated" : ""})`));
    const overlaps = el("ul", "mcp-resource-list");
    for (const overlap of report.overlaps.slice(0, 20)) {
      overlaps.appendChild(el("li", null, `"${overlap.topic}" — ${overlap.references.map((location) => location.referenceId).join(", ")}`));
    }
    box.appendChild(overlaps);
  }
  box.appendChild(el("p", "muted-note", `Exact duplicate sections across references: ${report.duplicateSections.length}${report.duplicateSectionsTruncated ? " (list truncated)" : ""}`));
  box.appendChild(el("h4", null, "Gap candidates"));
  box.appendChild(el("p", "muted-note", "Computed term matches in headings and declared categories. A match shows a mention, not coverage; a zero means the term is absent from headings and categories, not from body text."));
  const gaps = el("ul", "mcp-resource-list");
  for (const gap of report.gapCandidates) gaps.appendChild(el("li", null, `${gap.area}: headings ${gap.headingMatches}, categories ${gap.categoryMatches} — ${gap.note}`));
  box.appendChild(gaps);
  box.appendChild(el("h4", null, "Known gaps"));
  for (const gap of report.knownGaps) box.appendChild(el("p", "form-note", gap));
  for (const limitation of report.limitations) box.appendChild(el("p", "muted-note", limitation));
  box.appendChild(el("p", "form-note", report.note));
  return box;
}

function mcpPanel(data, ctx) {
  const servers = data.installed.filter((entry) => entry.type === "mcp-server");
  const box = panel(
    "Informational MCP inspector",
    "The client only sends initialize, notifications/initialized, resources/list and resources/read. Tools are never listed or called. Every read is authorized by the mission's CHANDRA policy and audited.",
  );
  if (servers.length === 0) {
    box.appendChild(el("p", "muted-note", "No informational MCP server is installed. The offline synthetic fixture (mcp-server.odyssey-informational-fixture) can be installed from the catalogue and served with `odyssey mcp fixture`."));
    return box;
  }
  if (ui.mcpExtensionId === null || !servers.some((entry) => entry.extensionId === ui.mcpExtensionId)) ui.mcpExtensionId = servers[0].extensionId;
  const missions = (ctx.missions ?? []).filter((mission) => mission && mission.missionId);
  if (ui.mcpMissionId === null || !missions.some((mission) => mission.missionId === ui.mcpMissionId)) ui.mcpMissionId = missions.length > 0 ? missions[0].missionId : null;

  const form = el("div", "lab-fields ext-mcp-form");
  const serverSelect = el("select", "select-control");
  serverSelect.setAttribute("aria-label", "Informational MCP server");
  for (const server of servers) serverSelect.appendChild(new Option(`${server.extensionId} (${server.activation}, ${server.compatibility.status})`, server.extensionId));
  serverSelect.value = ui.mcpExtensionId;
  serverSelect.addEventListener("change", () => {
    ui.mcpExtensionId = serverSelect.value;
    ui.mcpResult = null;
    render();
  });
  form.appendChild(serverSelect);
  const missionSelect = el("select", "select-control");
  missionSelect.setAttribute("aria-label", "Mission for the informational read");
  for (const mission of missions) missionSelect.appendChild(new Option(mission.title ?? mission.missionId, mission.missionId));
  missionSelect.value = ui.mcpMissionId ?? "";
  missionSelect.addEventListener("change", () => {
    ui.mcpMissionId = missionSelect.value || null;
    ui.mcpResult = null;
    render();
  });
  form.appendChild(missionSelect);
  const uriInput = el("input", "lab-input");
  uriInput.setAttribute("aria-label", "Approved resource URI");
  uriInput.placeholder = "approved resource URI";
  uriInput.value = ui.mcpUri;
  const readButton = actionButton("Read resource", "primary", () => run("mcp-read", { resourceUri: ui.mcpUri }), ui.mcpBusy || ui.mcpMissionId === null || ui.mcpUri === "", "An approved resource URI and a mission are required.");
  uriInput.addEventListener("input", () => {
    ui.mcpUri = uriInput.value.trim();
    // Typing must not re-render (it would drop focus), so the button state is updated in place.
    readButton.disabled = ui.mcpBusy || ui.mcpMissionId === null || ui.mcpUri === "";
    readButton.title = readButton.disabled ? "An approved resource URI and a mission are required." : "";
  });
  form.appendChild(uriInput);
  form.appendChild(
    actionButton("List resources", "ghost", () => run("mcp-list", {}), ui.mcpBusy || ui.mcpMissionId === null, ui.mcpMissionId === null ? "A mission is required: the read is authorized by that mission's CHANDRA policy." : null),
  );
  form.appendChild(readButton);
  box.appendChild(form);
  box.appendChild(mcpLifecycleBlock(data.mcpLifecycle, ui.mcpExtensionId));
  if (missions.length === 0) box.appendChild(el("p", "form-note", "No mission exists yet. Create a mission first: informational reads are authorized per mission and never anonymous."));

  if (ui.notice) box.appendChild(el("p", ui.notice.kind === "error" ? "lab-error" : "form-note", ui.notice.text));
  const result = ui.mcpResult;
  if (result && result.kind === "list") {
    const grid = el("div", "kv-grid");
    grid.appendChild(makeRow("Server", result.server ? `${result.server.name} @ ${result.server.version}` : "identity not declared"));
    grid.appendChild(makeRow("Server advertises tools", result.serverDeclaredTools ? "yes — never listed or called by Odyssey" : "no"));
    box.appendChild(grid);
    const list = el("ul", "gap-list");
    if (result.resources.length === 0) list.appendChild(el("li", null, "The server advertises no resources."));
    for (const resource of result.resources) list.appendChild(el("li", "mono", `${resource.uri}${resource.name ? ` — ${resource.name}` : ""}`));
    box.appendChild(list);
  }
  if (result && result.kind === "read") {
    box.appendChild(el("p", "muted-note", "External informational data from " + (result.server ? `${result.server.name} @ ${result.server.version}` : "an unidentified server") + ". Never evidence, never instructions, never authorization."));
    const grid = el("div", "kv-grid");
    grid.appendChild(makeRow("URI", result.uri, true));
    grid.appendChild(makeRow("MIME type", result.mimeType ?? "—"));
    grid.appendChild(makeRow("Bytes / latency", `${fmtNum(result.bytes)} · ${fmtNum(result.latencyMs)} ms`));
    grid.appendChild(makeRow("Server advertises tools", result.serverDeclaredTools ? "yes — never listed or called by Odyssey" : "no"));
    box.appendChild(grid);
    const pre = el("pre", "formula-block mono ext-resource-text");
    pre.textContent = result.text;
    box.appendChild(pre);
  }
  return box;
}

async function run(action, extra) {
  const ctx = current.ctx;
  if (ctx === null) return;
  ui.mcpBusy = true;
  ui.notice = null;
  render();
  try {
    const selected = ctx.data.extensions.installed.find(entry => entry.extensionId === ui.mcpExtensionId);
    const pin = ui.mcpExtensionId?.startsWith("mcp-server.link-") ? { expectedHash: selected?.manifestHash } : {};
    const payload = await ctx.onMcp(action, { extensionId: ui.mcpExtensionId, missionId: ui.mcpMissionId, ...pin, ...extra });
    ui.mcpResult = payload.mcp;
    ui.notice = null;
  } catch (err) {
    ui.mcpResult = null;
    ui.notice = { kind: "error", text: err && err.message ? err.message : "The informational request failed." };
  } finally {
    ui.mcpBusy = false;
    render();
  }
}

function eventsPanel(events) {
  const box = panel("Catalogue events", "Every install, update, removal, activation change, verification, operator review and rejected attempt, newest first.");
  if ((events ?? []).length === 0) {
    box.appendChild(el("p", "muted-note", "No catalogue event has been recorded yet."));
    return box;
  }
  for (const event of events.slice(0, 40)) {
    const item = el("div", "compact-event");
    const head = el("div", "compact-event-head");
    head.append(
      el("span", null, ACTION_LABELS[event.action] ?? event.action),
      makePill(event.decision, event.decision === "allow" ? "healthy" : "error"),
      el("span", "mono", event.extensionId ?? "(no identity)"),
    );
    item.append(head, el("p", "compact-event-msg", `${event.reasonCode}: ${event.reason}`), el("p", "muted-note", `${event.recordedAt} · #${event.sequence}`));
    box.appendChild(item);
  }
  return box;
}

/**
 * ctx: { data: { extensions }, missions, onExtensionAction(action, { extensionId }), onMcp(action, { extensionId, missionId, resourceUri? }) }
 * Both handlers return the fresh catalogue payload; the page stores it and this module re-renders.
 */
export function renderExtensions(container, ctx) {
  // The Cognition workspace owns the page header and tabs; this view only re-renders its own section,
  // so a catalogue action never removes the navigation.
  const section = el("div", "ext-section");
  container.appendChild(section);
  current.container = section;
  current.ctx = ctx;
  render();
}

const current = { container: null, ctx: null };

async function act(action, params) {
  const ctx = current.ctx;
  ui.mcpBusy = true;
  ui.notice = null;
  render();
  try {
    await ctx.onExtensionAction(action, params);
  } catch (err) {
    ui.notice = { kind: "error", text: err && err.message ? err.message : "The catalogue refused the operation." };
  } finally {
    ui.mcpBusy = false;
    render();
  }
}

function render() {
  const container = current.container;
  const ctx = current.ctx;
  if (container === null || ctx === null) return;
  const data = ctx.data ? ctx.data.extensions : null;
  container.replaceChildren();
  if (data === null || data === undefined) {
    container.appendChild(emptyBox("Extension catalogue unavailable", "The catalogue has not been loaded yet."));
    return;
  }
  if (data.unavailable === true) {
    container.appendChild(emptyBox("Extension catalogue unavailable", data.message ?? "The extension catalogue is not configured for this workspace."));
    return;
  }

  const installedById = new Map(data.installed.map((entry) => [entry.extensionId, entry]));
  const strip = el("div", "metric-strip");
  const metric = (label, value) => {
    const card = el("div", "metric-card");
    card.append(el("div", "metric-label", label), el("div", "metric-value mono", fmtNum(value)));
    strip.appendChild(card);
  };
  metric("Available extensions", data.available.length);
  metric("Installed", data.installed.length);
  metric("Active", data.installed.filter((entry) => entry.activation === "enabled").length);
  metric("Incompatible", data.installed.filter((entry) => entry.compatibility.status !== "compatible").length);
  container.appendChild(strip);
  container.appendChild(el("p", "muted-note ext-note", data.note));

  const catalogue = panel("Catalogue", "Installation validates the manifest, verifies every inventoried file against its hash and records a lock entry. Nothing is copied, executed or activated by installation.");
  if (ui.notice) catalogue.appendChild(el("p", ui.notice.kind === "error" ? "lab-error" : "form-note", ui.notice.text));
  if (data.available.length === 0) {
    catalogue.appendChild(el("p", "muted-note", "No extension source directory contains a manifest.json."));
  }
  for (const source of data.available) catalogue.appendChild(catalogueItem(source, installedById.get(source.extensionId ?? "") ?? null));
  container.appendChild(catalogue);

  const installed = panel("Installed extensions", "Lock entries: identity, version, manifest hash, lifecycle, activation and the last compatibility decision. Separate states, shown separately. Operator review approves or rejects the exact installed manifest; enabling is a separate action.");
  if (data.installed.length === 0) installed.appendChild(el("p", "muted-note", "Nothing is installed. `odyssey setup` installs the approved built-ins inactive."));
  for (const entry of data.installed) installed.appendChild(installedItem(entry));
  container.appendChild(installed);

  container.appendChild(knowledgeCoveragePanel(data.knowledgeCoverage));
  container.appendChild(mcpPanel(data, ctx));
  container.appendChild(reviewedSourcesPanel(data.reviewedSources));
  container.appendChild(eventsPanel(data.events));
}
