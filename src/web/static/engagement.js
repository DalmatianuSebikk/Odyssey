// The desk is a local service; every mutation follows an explicit operator gesture.
const ENGAGEMENT_ID = "laboratory";
const FIELD_ENGAGEMENT_ID = "field";
const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/;
const imagePattern = /^sha256:[0-9a-f]{64}$/;
const nonterminal = new Set(["pending", "running", "paused", "suspended"]);
const terminal = new Set(["completed", "partial", "failed", "cancelled"]);

function node(tag, value, cls) {
  const el = document.createElement(tag);
  if (value !== undefined) el.textContent = value;
  if (cls) el.className = cls;
  return el;
}
function note(text) { return node("p", text, "muted-note"); }
function button(text, fn, primary = false) {
  const el = node("button", text, primary ? "btn btn-primary" : "btn btn-ghost");
  el.type = "button";
  el.addEventListener("click", fn);
  return el;
}
function labelField(title, el) {
  const label = node("label", title, "engagement-field");
  el.setAttribute("aria-label", title);
  label.append(el);
  return label;
}
function input(length, placeholder) {
  const el = node("input");
  el.type = "text";
  el.maxLength = length;
  el.placeholder = placeholder;
  return el;
}
function rows(value) { return Array.isArray(value) ? value : null; }
function text(value, fallback = "Unknown") { return typeof value === "string" && value ? value : fallback; }
function recordText(value, limit = 100000) {
  const encoded = JSON.stringify(value, null, 2);
  if (typeof encoded !== "string") return "Unavailable";
  return encoded.length <= limit ? encoded : encoded.slice(0, limit) + "\n[Display truncated]";
}
function recordBlock(value) { return node("pre", recordText(value), "engagement-record-text mono"); }
function collection(title, values, describe) {
  const group = node("section", undefined, "engagement-collection");
  const list = rows(values);
  group.append(node("h3", title + (list ? ` (${list.length})` : "")));
  if (!list) group.append(note("Unavailable in this status response."));
  else if (!list.length) group.append(note("No records."));
  else {
    if (list.length > 64) group.append(note("Showing the latest 64 records."));
    for (const item of list.slice(-64)) {
      const details = node("details", undefined, "engagement-record");
      details.append(node("summary", describe(item)), recordBlock(item));
      group.append(details);
    }
  }
  return group;
}
function scriptHistory(values) {
  const group = collection("Python script revisions", values, script => `${text(script?.scriptId)} · revision ${script?.revision ?? "?"}`);
  const scripts = rows(values);
  if (!scripts) return group;
  const details = group.querySelectorAll("details");
  scripts.slice(-64).forEach((script, index) => {
    if (typeof script.source !== "string") return;
    const source = node("pre", script.source, "engagement-record-text mono");
    details[index]?.insertBefore(source, details[index].children[1]);
    const parent = scripts.find(item => item.digest === script.previousDigest && item.scriptId === script.scriptId);
    if (typeof parent?.source !== "string") return;
    const before = parent.source.split("\n"), after = script.source.split("\n");
    let prefix = 0, suffix = 0;
    while (prefix < Math.min(before.length, after.length) && before[prefix] === after[prefix]) prefix++;
    while (suffix < Math.min(before.length, after.length) - prefix && before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix++;
    const changed = [...before.slice(prefix, before.length - suffix).map(line => "- " + line),
      ...after.slice(prefix, after.length - suffix).map(line => "+ " + line)].join("\n");
    const diff = node("details", undefined, "engagement-record-detail");
    diff.append(node("summary", `Changes from revision ${parent.revision} (line ${prefix + 1})`), node("pre", changed || "Source unchanged; inspect input pins.", "engagement-record-text mono"));
    details[index]?.append(diff);
  });
  return group;
}
function commandPreview(preview) {
  const detail = node("details", undefined, "engagement-record-detail");
  detail.open = true;
  detail.append(node("summary", "Exact command preview"), note("Executable"), node("pre", text(preview?.executable), "engagement-record-text mono"),
    note("Argument vector"), recordBlock(preview?.argv), note("Manifest digest"), node("pre", text(preview?.manifestDigest), "engagement-record-text mono"),
    note("Pinned command parameters"), recordBlock(preview?.parameters));
  return detail;
}
function commandResults(values) {
  const group = node("section", undefined, "engagement-collection");
  const list = rows(values);
  group.append(node("h3", "Terminal result evidence" + (list ? ` (${list.length})` : "")));
  if (!list) group.append(note("Terminal results unavailable in this status response."));
  else if (!list.length) group.append(note("No command results recorded."));
  else {
    if (list.length > 64) group.append(note("Showing the latest 64 records."));
    for (const item of list.slice(-64)) {
      const observed = item?.observed;
      const detail = node("details", undefined, "engagement-record");
      detail.append(node("summary", `${text(observed?.status)} · ${text(item?.evidenceId)}`),
        note(`Exit code ${observed?.exitCode === null ? "none" : Number.isSafeInteger(observed?.exitCode) ? observed.exitCode : "unknown"} · Duration ${Number.isSafeInteger(observed?.durationMs) ? `${observed.durationMs} ms` : "unknown"}`),
        note(`Verified against original inputs: ${item?.verifiedAgainstInputs === true ? "yes" : item?.verifiedAgainstInputs === false ? "no" : "unknown"} · Worker cleanup: ${observed?.cleanupVerified === true ? "verified" : "unconfirmed"}`),
        note("Standard output"), node("pre", typeof observed?.stdout === "string" ? observed.stdout || "(empty)" : "Unavailable", "engagement-record-text mono"),
        note("Standard error"), node("pre", typeof observed?.stderr === "string" ? observed.stderr || "(empty)" : "Unavailable", "engagement-record-text mono"));
      const pins = node("details", undefined, "engagement-record-detail");
      pins.append(node("summary", "Result and input lineage"), recordBlock(item));
      detail.append(pins); group.append(detail);
    }
  }
  return group;
}
const operationName = item => text(item?.action?.capabilityId ?? item?.proposal?.capabilityId ?? item?.capabilityId, "Operation");
const actionIdentity = item => text(item?.action?.actionId ?? item?.actionId ?? item?.receiptId, "Unknown ID");
function statusScope(result, missionId, engagementId) {
  return result?.engagement?.missionId === missionId && result?.engagement?.engagementId === engagementId;
}

/** Reattached by the Missions view when it renders; no browser storage or automatic advancement. */
export function createEngagementPanel(api, onMissionCreated) {
  const element = node("section", undefined, "panel-box engagement-panel");
  const heading = node("h3", "Assessments");
  const availability = note("Checking local engagement service…");
  availability.setAttribute("role", "status");
  const connection = button("Check service", () => void checkService());
  const head = node("div", undefined, "panel-row");
  head.append(heading, connection);
  element.append(head, availability,
    note("Laboratory assessments use synthetic fixtures and qualified local Docker workers. Field assessments use the authorized read-only scope displayed in the selected mission."));

  const createBox = node("details", undefined, "engagement-create");
  createBox.append(node("summary", "Create a laboratory engagement", "panel-summary"));
  const form = node("form", undefined, "engagement-form");
  const createFields = node("div", undefined, "engagement-form-grid");
  const missionInput = input(96, "new-lab-mission");
  missionInput.required = true;
  missionInput.pattern = "[a-zA-Z0-9][a-zA-Z0-9_\\-]{0,95}";
  const operatorInput = input(256, "Operator identity");
  operatorInput.required = true;
  const imageInput = input(71, "sha256:… (optional)");
  imageInput.pattern = "sha256:[0-9a-f]{64}";
  const localModelInput = input(200, "qwen2.5:7b-instruct-q4_K_M (optional)");
  const reviewerInput = input(200, "Optional local SAL model");
  const profile = node("select", undefined, "select-control");
  for (const [value, caption] of [["fixture", "Synthetic fixture / Python"], ["web", "Owned web service laboratory"], ["terminal", "Terminal + owned web laboratory"], ["cognition", "Cognitive assessment laboratory"], ["mcp", "Reviewed MCP cognitive laboratory"], ["account", "Account-context assessment"], ["control", "Control-evidence assessment"]]) {
    const option = node("option", caption); option.value = value; profile.append(option);
  }
  const governance = node("select", undefined, "select-control");
  const governanceLabel = labelField("Assessment governance", governance);
  const automation = node("select", undefined, "select-control");
  for (const [value, caption] of [["action", "Approve each action"], ["phase", "Approve phase-scoped actions"]]) {
    const option = node("option", caption);
    option.value = value;
    automation.append(option);
  }
  createFields.append(labelField("New mission ID", missionInput), labelField("Operator identity", operatorInput),
    labelField("Laboratory profile", profile), governanceLabel, labelField("Worker image ID", imageInput), labelField("Local Ollama model (optional)", localModelInput), labelField("Local web SAL reviewer (optional)", reviewerInput), labelField("Automation", automation));
  const consent = node("input");
  consent.type = "checkbox";
  const consentLabel = node("label", undefined, "engagement-consent");
  consentLabel.append(consent, node("span", "I approve creation and the bounded synthetic laboratory plan. Any requested worker image must pass local qualification; the terminal profile includes the reviewed, pinned JSON formatting tool. The MCP profile also grants HAL the reviewed local cookie summary invocation and, if a local SAL reviewer is selected, grants SAL separate read-only result review."));
  const profileNote = note("");
  const createButton = node("button", "Create engagement", "btn btn-primary");
  createButton.type = "submit";
  createButton.disabled = true;
  const createMessage = note("");
  createMessage.setAttribute("role", "status");
  form.append(createFields, note("The mission ID must be unused. Leave the image blank to use the available fixture profile. Owned web and terminal laboratories use a registered HTTP fixture service and require an immutable local worker image. Leave the local model blank to use the deterministic laboratory demonstration."), profileNote, consentLabel, createButton, createMessage);
  createBox.append(form);
  element.append(createBox);

  const scope = node("div", undefined, "panel-row");
  const missionLabel = node("h3", "Select a mission to inspect its engagement");
  const refresh = button("Refresh status", () => void loadStatus());
  scope.append(missionLabel, refresh);
  element.append(scope);
  const statusNote = note("");
  statusNote.setAttribute("role", "status");
  const current = node("div", undefined, "engagement-status");
  const operatorField = input(256, "Authorized operator identity");
  const control = node("div", undefined, "engagement-controls");
  const operatorLabel = labelField("Operator for control and approval", operatorField);
  const controls = node("div", undefined, "view-actions");
  const advance = button("Advance assessment", () => void mutate("advance"), true);
  const pause = button("Pause", () => void mutate("pause"));
  const resume = button("Resume", () => void mutate("resume"));
  const stop = button("Stop", () => void mutate("stop"));
  controls.append(advance, pause, resume, stop);
  control.append(operatorLabel, controls);
  element.append(statusNote, control, current);

  let currentGovernanceOptions = "";
  let available = null;
  let checking = false;
  let creating = false;
  let missionId = null;
  let currentEngagementId = null;
  let data = null;
  let ticket = 0;
  let reading = false;
  let readError = "";
  let actionMessage = "";
  let creatingMission = null;
  const active = new Map();
  const activeControls = new Set();

  const operatorReady = () => operatorField.value.trim().length > 0;
  function syncCreate() {
    const image = imageInput.value.trim();
    const model = localModelInput.value.trim();
    const reviewer = reviewerInput.value.trim();
    const usesWeb = ["web", "terminal", "cognition", "mcp", "account", "control"].includes(profile.value);
    const kindOptions = profile.value === "account" ? ["penetration-testing", "bug-bounty", "red-teaming"] : profile.value === "control" ? ["penetration-testing", "blue-teaming", "purple-teaming"] : [];
    governanceLabel.hidden = !kindOptions.length;
    if (currentGovernanceOptions !== kindOptions.join(",")) {
      currentGovernanceOptions = kindOptions.join(",");
      governance.replaceChildren(...kindOptions.map(kind => { const option = node("option", kind); option.value = kind; return option; }));
      governance.value = kindOptions[0] ?? "";
    }
    profileNote.textContent = profile.value === "account" ? "Selecting this profile approves separate anonymous and registered synthetic reader GET observations. Odyssey creates a short-lived reader credential in the local vault and verifies cleanup. The scope includes the previously reviewed web, Python, terminal, MCP, HAL and SAL methods." : profile.value === "control" ? "Selecting this profile approves read-only inspection of pinned supplied synthetic event and detection telemetry, including the previously reviewed laboratory methods." : "";
    imageInput.required = usesWeb;
    createButton.disabled = (reviewer !== "" && (!usesWeb || !/^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,199}$/.test(reviewer))) || (usesWeb && image === "") || (model !== "" && !/^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,199}$/.test(model)) || available !== true || creating || !consent.checked || !idPattern.test(missionInput.value.trim()) ||
      missionInput.value.trim() === "general" || !operatorInput.value.trim() || (image !== "" && !imagePattern.test(image));
  }
  form.addEventListener("input", syncCreate);
  form.addEventListener("change", syncCreate);
  operatorField.addEventListener("input", () => { if (data?.webReport || data?.fieldReport || data?.commandTool) renderStatus(); else { syncControls(); renderConcerns(); } });

  async function checkService() {
    if (checking) return;
    checking = true;
    connection.disabled = true;
    try {
      const reply = await api("/api/engagement");
      available = reply?.available === true;
      availability.textContent = available ? "Local engagement service available." : "Engagement service unavailable in this workstation.";
    } catch (error) {
      available = null;
      availability.textContent = "Engagement service status unknown. " + text(error?.message, "Check the local session.");
    } finally {
      checking = false;
      connection.disabled = false;
      syncCreate();
      if (available === true && missionId !== null) await loadStatus();
      else syncControls();
    }
  }

  function selectMission(id) {
    const next = typeof id === "string" && idPattern.test(id) && id !== "general" ? id : null;
    if (next === missionId) return;
    missionId = next;
    currentEngagementId = null;
    data = null;
    readError = "";
    actionMessage = "";
    reading = false;
    ticket++;
    operatorField.value = creatingMission?.id === next ? creatingMission.operator : "";
    missionLabel.textContent = next === null ? "Select a mission to inspect its engagement" : `Engagement · ${next}`;
    renderStatus();
    if (available === true && next !== null) void loadStatus();
  }

  async function loadStatus() {
    if (missionId === null || available !== true) { syncControls(); return; }
    const selected = missionId;
    const selectedEngagement = currentEngagementId;
    const request = ++ticket;
    reading = true;
    readError = "";
    syncControls();
    renderConcerns();
    try {
      const query = `missionId=${encodeURIComponent(selected)}${selectedEngagement ? `&engagementId=${encodeURIComponent(selectedEngagement)}` : ""}`;
      const response = await api(`/api/engagement?${query}`);
      if (request !== ticket || selected !== missionId) return;
      const resolved = selectedEngagement ?? response?.result?.engagement?.engagementId;
      if ((!selectedEngagement && ![ENGAGEMENT_ID, FIELD_ENGAGEMENT_ID].includes(resolved)) || !statusScope(response?.result, selected, resolved)) throw new Error("No engagement status confirmed for this mission.");
      currentEngagementId = resolved;
      data = response.result;
      if (data?.engagement?.profile === "field-web" && typeof data?.engagement?.operatorIdentity === "string" && data.engagement.operatorIdentity.trim()) {
        operatorField.placeholder = data.engagement.operatorIdentity;
      }
    } catch (error) {
      if (request !== ticket || selected !== missionId) return;
      data = null;
      readError = text(error?.message, "Engagement status unknown.");
    } finally {
      if (request === ticket && selected === missionId) { reading = false; renderStatus(); continueSurvey(); }
    }
  }

  function currentRun() {
    const stored = rows(data?.runs);
    return stored?.at(-1) ?? null;
  }
  function reviewedEditions() {
    return (rows(data?.reviewedReports) ?? []).filter(item => item.missionId === missionId && item.engagementId === currentEngagementId && imagePattern.test(item.reportDigest));
  }
  function needsVaultRecovery() {
    return (rows(data?.sessionReferences) ?? []).some(item => item.scope?.runId === currentRun()?.runId && item.context === "reader" && item.vaultCleanup === "unknown");
  }
  function openConcerns() { return (rows(data?.concerns) ?? []).filter(c => c?.state === "open"); }
  function concernScope(concern) {
    return concern?.missionId === missionId && concern?.engagementId === currentEngagementId &&
      typeof concern.runId === "string" && concern.runId === currentRun()?.runId &&
      typeof concern.planDigest === "string" && concern.planDigest === data?.plan?.digest;
  }
  function syncControls() {
    const busy = missionId !== null && active.has(missionId);
    const controlling = missionId !== null && activeControls.has(missionId);
    const run = currentRun();
    const state = run?.state;
    const ready = available === true && data !== null && missionId !== null;
    statusNote.textContent = [reading ? "Reading persisted status…" : "", busy ? "Assessment operation in progress." : "", readError, actionMessage].filter(Boolean).join(" ");
    refresh.disabled = missionId === null || available !== true || reading;
    control.hidden = !ready;
    advance.disabled = !ready || reading || busy || controlling || state !== "running" || openConcerns().length > 0;
    pause.disabled = !ready || controlling || !operatorReady() || state !== "running";
    resume.disabled = !ready || reading || busy || controlling || !operatorReady() || (state !== "paused" && state !== "suspended") || openConcerns().length > 0;
    const needsWorkerRecovery = (rows(data?.actions) ?? []).some(item => item.action?.runId === run?.runId && item.status === "outcome-unknown" &&
      ["python.run", "command.run", "mcp.invoke"].includes(item.action?.capabilityId) && !item.reason?.includes("cleanup verified"));
    const retryWorkerCleanup = terminal.has(state) && needsWorkerRecovery;
    stop.textContent = retryWorkerCleanup ? "Retry worker cleanup" : "Stop";
    stop.disabled = !ready || controlling || !operatorReady() || (!nonterminal.has(state) && !retryWorkerCleanup);
  }

  let concernsRegion = null;
  function renderConcerns() {
    if (!concernsRegion || data === null) return;
    const list = rows(data.concerns);
    concernsRegion.replaceChildren(node("h3", "Operator concerns" + (list ? ` (${list.length})` : "")));
    if (list === null) { concernsRegion.append(note("Concern status unavailable.")); return; }
    if (!list.length) { concernsRegion.append(note("No concerns recorded.")); return; }
    for (const concern of list) {
      const card = node("article", undefined, "engagement-record concern-card");
      const id = text(concern?.concernId, "Unknown ID");
      const kind = text(concern?.kind);
      card.append(node("h4", `${kind} · ${text(concern?.state)} · ${id}`), note(text(concern?.message, "No concern message recorded.")));
      const details = node("details", undefined, "engagement-record-detail");
      details.append(node("summary", "Persisted concern"), recordBlock(concern));
      card.append(details);
      if (concern?.state === "open" && idPattern.test(id)) {
        const step = (rows(data.steps) ?? []).find(item => item?.sequence === concern.step && (item?.runId === undefined || item.runId === concern.runId));
        const exact = step?.action ?? step?.proposal;
        let approvable = concernScope(concern) && (["review", "error"].includes(concern.kind) ||
          (concern.kind === "approval" && exact !== undefined && exact !== null));
        if (exact !== undefined && exact !== null) {
          const pin = node("details", undefined, "engagement-record-detail");
          pin.open = concern.kind === "approval";
          pin.append(node("summary", "Exact proposed action for this concern"), recordBlock(exact));
          card.append(pin);
          if (JSON.stringify(exact).length > 100000) approvable = false;
          if (concern.kind === "approval" && exact.capabilityId === "mcp.invoke") {
            const tool = data.mcpTool;
            const manifest = tool?.manifest;
            const proposed = (rows(data.mcpLifecycle?.proposed) ?? []).find(item => item.actionId === exact.actionId && item.sequence === step.sequence);
            if (tool?.status !== "approved" || !proposed || manifest?.digest !== exact.parameters?.manifestDigest ||
                manifest?.toolId !== exact.parameters?.toolId || manifest?.version !== exact.parameters?.version) {
              card.append(note("Exact reviewed MCP manifest or proposal is unavailable.")); approvable = false;
            } else card.append(note("Exact reviewed MCP invocation"), recordBlock({ server: manifest.serverId, tool: manifest.toolId, version: manifest.version, parameters: exact.parameters }));
          }
          if (concern.kind === "approval" && exact.capabilityId === "account.read") {
            const grant = data.engagement?.accountGrant, params = exact.parameters;
            if (!grant || data.accountRevocation || Date.parse(grant.validUntil) <= Date.now() ||
                params?.grantDigest !== grant.digest || params?.serviceId !== grant.serviceId || params?.method !== grant.method ||
                !["anonymous", "reader"].includes(params?.context)) {
              card.append(note("Exact account grant unavailable, expired or revoked.")); approvable = false;
            } else card.append(note("Exact synthetic account observation"), recordBlock({ context: params.context, service: grant.serviceId, method: grant.method, grantDigest: grant.digest }));
          }
          if (concern.kind === "approval" && exact.capabilityId === "control.inspect") {
            if (data.engagement?.assessmentProfile !== "control-evidence-v1" || exact.parameters?.contentHash !== data.engagement.controlArtifactDigest) {
              card.append(note("Exact supplied control telemetry pin unavailable.")); approvable = false;
            }
          }
          if (concern.kind === "approval" && exact.capabilityId === "command.run") {
            const matches = (rows(data.commandPreviews) ?? []).filter(preview => preview?.sequence === step.sequence &&
              (exact.actionId === undefined || preview.actionId === exact.actionId) && preview?.manifestDigest === exact.parameters?.manifestDigest &&
              recordText(preview.parameters) === recordText(exact.parameters));
            const preview = matches.length === 1 ? matches[0] : null;
            const manifest = data.commandTool?.manifest;
            if (preview && typeof preview.executable === "string" && rows(preview.argv)?.every(arg => typeof arg === "string")) card.append(commandPreview(preview));
            else { card.append(note("Exact command preview unavailable.")); approvable = false; }
            if (data.commandTool?.status !== "approved" || !preview || manifest?.digest !== preview.manifestDigest || manifest?.executable !== preview.executable) {
              card.append(note("Command manifest approval unavailable or revoked.")); approvable = false;
            }
          }
        }
        if (!approvable) card.append(note("Current concern scope or exact proposed action is unavailable. Refresh before approving."));
        const approve = button(concern.kind === "approval" ? "Approve action" : "Acknowledge concern", () => void mutate("approve", id), true);
        approve.disabled = !approvable || !operatorReady() || reading || active.has(missionId) || activeControls.has(missionId);
        card.append(approve);
      }
      concernsRegion.append(card);
    }
  }

  function renderStatus() {
    const openDetails = new Set();
    if (typeof current.querySelectorAll === "function") {
      for (const item of current.querySelectorAll("details[open] > summary")) {
        const key = (item.textContent ?? "").replace(/\s*\(\d+\)\s*$/, "").trim();
        if (key) openDetails.add(key);
      }
    }
    current.replaceChildren();
    concernsRegion = null;
    syncControls();
    if (missionId === null || data === null) {
      current.append(note(missionId === null ? "Choose a mission or create a dedicated laboratory engagement above." : "No engagement status confirmed."));
      return;
    }
    const run = currentRun();
    const engagement = data.engagement;
    const summary = node("div", undefined, "engagement-summary");
    if (engagement.assessmentProfile) {
      const links = (rows(data.retestLinks) ?? []).filter(link => link.missionId === missionId && idPattern.test(link.engagementId));
      if (links.length) {
        const selector = node("select", undefined, "select-control");
        const original = node("option", "Original assessment"); original.value = ENGAGEMENT_ID;
        selector.append(original);
        for (const link of links) {
          const option = node("option", "Retest · " + text(link.retestId));
          option.value = link.engagementId; selector.append(option);
        }
        selector.value = currentEngagementId;
        selector.disabled = reading || active.has(missionId) || activeControls.has(missionId);
        selector.addEventListener("change", () => {
          currentEngagementId = selector.value;
          data = null;
          actionMessage = "";
          renderStatus(); void loadStatus();
        });
        current.append(labelField("Assessment edition", selector));
      }
    }
    const entries = [
      ["Run", text(run?.runId)], ["Run state", text(run?.state)], ["Python execution", text(data.pythonExecution)],
      ["Assessment profile", text(engagement.assessmentProfile ?? engagement.profile)], ["Governance", text(engagement.kind)], ["HAL model", text(engagement.localModel ?? (engagement.providerData === "configured-provider" ? "Configured HAL provider" : null), "Deterministic lab mock")], ["Automation", text(engagement.automation)], ["Authorized operator", text(engagement.operatorIdentity)],
      ["Open concerns", rows(data.concerns) === null ? "Unknown" : String(openConcerns().length)],
      ["Actions charged", data.resources ? String(data.resources.chargedActions) + " / " + String(data.resources.actionLimit) : "Unknown"],
      ["Steps", data.resources ? String(data.resources.steps) + " / " + String(data.resources.stepLimit) : "Unknown"],
      ["Reserved bytes", data.resources ? String(data.resources.reservedBytes) + " / " + String(data.resources.byteLimit) : "Unknown"],

    ];
    for (const [name, value] of entries) {
      const cell = node("div", undefined, "engagement-summary-cell");
      cell.append(note(name), node("strong", value)); summary.append(cell);
    }
    current.append(summary);
    if (engagement.profile === "field-web" && engagement.fieldScope) {
      const scope = engagement.fieldScope;
      const depth = typeof scope.depth === "string" ? scope.depth : "read-only";
      const depthLabel = depth === "full" ? "full (every HTTP method)" : depth === "active" ? "active (GET, HEAD, OPTIONS, POST, PUT, PATCH)" : "read-only (GET, HEAD, OPTIONS)";
      const boundary = node("section", undefined, "engagement-collection");
      const decisions = rows(data.fieldScopeDecisions);
      const phaseNote = depth === "read-only"
        ? "Phase approval covers routine read-only actions within the recorded scope. Review requests remain visible below."
        : `Phase approval covers authorized ${depth} actions within the recorded scope. Review requests remain visible below.`;
      boundary.append(node("h3", "CHANDRA · Approved scope"),
        note(engagement.automation === "phase" ? phaseNote : "Each action requires operator approval."),
        note("Approved origins"), ...((rows(scope.origins) ?? []).map(origin => node("p", text(origin), "engagement-record-text mono"))),
        note("Depth & methods: " + depthLabel),
        note("Authorization valid until: " + text(engagement.authorization?.validUntil)),
        note(scope.respectRobots ? "Robots policy: advisory (marked on offers)" : "Robots policy: advisory (the operator asked not to be shown the markers)"),
        note(scope.allowPrivateAddresses ? "Address scope: explicitly authorized private or loopback origins" : "Address scope: public origins"),
        note("Path exclusions: " + ((rows(scope.excludePaths) ?? []).map(path => text(path)).join(", ") || "None")),
        note(decisions ? `${decisions.filter(item => item.decision === "allow").length} allowed · ${decisions.filter(item => item.decision === "deny").length} denied gate decisions` : "Scope decisions are unavailable in this response."),
        collection("Scope decisions", decisions, item => `${text(item?.decision)} · ${text(item?.reason)}`),
        collection("Failed or interrupted steps", (rows(data.steps) ?? []).filter(step => step.status === "failed" || step.status === "interrupted"), item => `Step ${item?.sequence ?? "?"} · ${text(item?.reason, item?.status)}`));
      current.append(boundary);
    }
    concernsRegion = node("section", undefined, "engagement-collection");
    current.append(concernsRegion);
    renderConcerns();
    const contract = node("details", undefined, "engagement-record");
    contract.append(node("summary", "Engagement revision and approved plan"), recordBlock(engagement), recordBlock(data.plan));
    current.append(contract);
    const worker = node("details", undefined, "engagement-record");
    worker.append(node("summary", "Worker qualification"), data.worker ? recordBlock(data.worker) : note("Worker qualification unavailable in this status response."));
    current.append(worker,
      collection("Assessment steps", data.steps, step => `Step ${step?.sequence ?? "?"} · ${text(step?.status)} · ${operationName(step)}`),
      collection("Action receipts", data.actions, item => `${operationName(item)} · ${text(item?.status)} · ${actionIdentity(item)}`),
      scriptHistory(data.scripts),
      collection("Python result evidence", data.executionResults, item => `${text(item?.observed?.status)} · ${text(item?.evidenceId)}`),
      collection("Original fixture evidence", data.fixtureEvidence, item => `${text(item?.provenance?.sourceId)} · ${text(item?.evidenceId)}`),
      collection("Deterministic observations and features", data.reasoning, item => `${text(item?.kind)} · ${text(item?.propositionKey, item?.featureId)}`),
      collection("Context and model usage", data.usage, item => `${text(item?.operation)} · ${text(item?.adapterId)}`),
      collection("Coverage", data.coverage ? [data.coverage] : null, item => engagement.profile === "field-web"
        ? `${item?.fixturesAcquired ?? "?"}/${item?.fixtureObjectives ?? "?"} origins observed · isolated Python ${text(data.pythonExecution)}`
        : `${item?.fixturesAcquired ?? "?"}/${item?.fixtureObjectives ?? "?"} fixtures · Python ${item?.pythonVerified ? "verified" : "unverified"}`),
      collection("Approval records", data.approvals, approval => `${text(approval?.kind)} · ${text(approval?.approvalId)}`),
      collection("Runs", data.runs, value => `${text(value?.runId)} · ${text(value?.state)}`));
    if (engagement.profile === "laboratory-terminal" || data.commandTool || rows(data.commandPreviews)?.length || rows(data.commandResults)?.length) {
      const terminalSection = node("section", undefined, "engagement-collection");
      terminalSection.append(node("h3", "Reviewed terminal tool"));
      const tool = data.commandTool;
      const manifest = tool?.manifest;
      if (manifest) {
        terminalSection.append(note(`${text(manifest.toolId)} · ${text(manifest.version)} · ${text(tool.status)}`),
          note("Executable and immutable tool pins"), node("pre", text(manifest.executable), "engagement-record-text mono"),
          node("pre", text(manifest.digest), "engagement-record-text mono"));
        const details = node("details", undefined, "engagement-record");
        details.append(node("summary", "Tool manifest and operator review"), recordBlock(tool));
        terminalSection.append(details);
        if (tool.status === "approved" && imagePattern.test(manifest.digest)) {
          const revoke = button("Revoke exact tool manifest", () => void mutate("revoke-tool", manifest.digest));
          revoke.disabled = !operatorReady() || reading || active.has(missionId) || activeControls.has(missionId);
          terminalSection.append(note("Revoking this pinned manifest prevents subsequent terminal execution under its approval."), revoke);
        }
      } else terminalSection.append(note("Qualified command manifest status unavailable."));
      const previews = rows(data.commandPreviews);
      terminalSection.append(node("h3", "Command previews" + (previews ? ` (${previews.length})` : "")));
      if (!previews) terminalSection.append(note("Command previews unavailable in this status response."));
      else if (!previews.length) terminalSection.append(note("No commands proposed."));
      else {
        if (previews.length > 64) terminalSection.append(note("Showing the latest 64 records."));
        for (const preview of previews.slice(-64)) {
          const detail = node("details", undefined, "engagement-record");
          detail.append(node("summary", `${text(preview?.status)} · ${text(preview?.actionId)}`), commandPreview(preview));
          terminalSection.append(detail);
        }
      }
      terminalSection.append(commandResults(data.commandResults));
      current.append(terminalSection);
    }
    if (engagement.mcpManifestDigest || data.mcpTool) {
      const section = node("section", undefined, "engagement-collection");
      section.append(node("h3", "Reviewed assessment MCP"));
      const tool = data.mcpTool, lifecycle = data.mcpLifecycle, manifest = tool?.manifest;
      if (manifest && lifecycle) {
        section.append(note(`${text(manifest.serverId)} · ${text(manifest.toolId)} · ${text(manifest.version)}`),
          note(`Advertised: ${lifecycle.advertised ? "yes" : "unavailable"} · Review: ${text(lifecycle.review)} · Authorized: ${lifecycle.authorized ? "yes" : "no"}`),
          note(`HAL: ${text(lifecycle.grants?.hal)} · SAL: ${text(lifecycle.grants?.sal)}`),
          note(`Independent MCP output verification: ${lifecycle.verified ? "verified" : "incomplete"}`));
        const details = node("details", undefined, "engagement-record");
        details.append(node("summary", "Pinned server, schemas, destination and review"), recordBlock(tool));
        section.append(details);
        if (tool.status === "approved" && imagePattern.test(manifest.digest)) {
          const revoke = button("Revoke exact MCP manifest", () => void mutate("revoke-tool", manifest.digest));
          revoke.disabled = !operatorReady() || reading || activeControls.has(missionId);
          section.append(revoke);
        }
        for (const attempt of (rows(lifecycle.attempts) ?? []).slice(-64)) {
          const detail = node("details", undefined, "engagement-record");
          detail.append(node("summary", `Invocation ${text(attempt.invocation)} · Response ${attempt.responseReceived ? "received" : "unavailable"} · ${text(attempt.receiptStatus)}`),
            note(`HAL context deliveries: ${(rows(attempt.contextIncluded) ?? []).filter(item => item.consumer === "HAL" && item.outcome === "ok").length} · SAL context deliveries: ${(rows(attempt.contextIncluded) ?? []).filter(item => item.consumer === "SAL" && item.outcome === "ok").length}`),
            note(`HAL verification binding: ${attempt.referenced?.hal ? "yes" : "no"} · SAL evidence citation: ${attempt.referenced?.sal ? "yes" : "no"}`), recordBlock(attempt));
          section.append(detail);
        }
        for (const denial of (rows(lifecycle.denials) ?? []).slice(-64)) section.append(note(`${text(denial.reasonCode)} · ${text(denial.reason)}`));
        for (const result of (rows(data.mcpResults) ?? []).slice(-64)) {
          const detail = node("details", undefined, "engagement-record");
          detail.append(node("summary", `Bounded MCP result · ${text(result.observed?.status)}`), recordBlock(result));
          section.append(detail);
        }
      } else section.append(note("Qualified MCP manifest and lifecycle unavailable."));
      current.append(section);
    }
    if (engagement.assessmentProfile) {
      const section = node("section", undefined, "engagement-collection");
      const profile = data.profileAssessment;
      const isAccount = engagement.assessmentProfile === "account-context-v1";
      section.append(node("h3", isAccount ? "Account-context evidence" : "Control-evidence coverage"),
        note("Independent method verification: " + (profile?.verified ? "verified" : "unresolved")),
        note("HAL: " + text(engagement.profileRoleGrants?.hal) + " · SAL: " + text(engagement.profileRoleGrants?.sal)));
      if (isAccount) {
        const account = profile?.account, grant = engagement.accountGrant;
        section.append(note("Outcome: " + text(account?.outcome)),
          note("Observed contexts: " + (account?.observed ?? 0) + "/2"),
          note("Account grant: " + (data.accountRevocation ? "revoked" : Date.parse(grant?.validUntil) <= Date.now() ? "expired" : "active")),
          collection("Anonymous and reader evidence", account?.attempts, item =>
            `${text(item?.context)} · ${item?.verified ? item.protectedControlVisible ? "visible" : "protected" : "unresolved"} · Session cleanup ${text(item?.sessionCleanup)} · Vault cleanup ${text(item?.vaultCleanup)}`),
          collection("Session cleanup records", data.sessionReferences, item => `${text(item?.context)} · ${text(item?.state)} · Vault ${text(item?.vaultCleanup)}`));
        if (needsVaultRecovery() && (terminal.has(run?.state) || run?.state === "suspended")) {
          const recover = button("Retry scoped vault cleanup", () => void mutate("recover-account"));
          recover.disabled = !operatorReady() || reading || active.has(missionId) || activeControls.has(missionId);
          section.append(note("Vault cleanup is still unverified. Retry cleanup for the recorded account reservation."), recover);
        }
        if (grant && !data.accountRevocation && imagePattern.test(grant.digest)) {
          const revoke = button("Revoke exact account grant", () => void mutate("revoke-account", grant.digest));
          revoke.disabled = !operatorReady() || reading || activeControls.has(missionId);
          section.append(revoke);
        }
        if (data.retestComparison) section.append(collection("Linked retest comparison", [data.retestComparison], item =>
          `${text(item.status)} · original ${text(item.originalOutcome)} · current ${text(item.currentOutcome, "untested")}`));
        const remediationRecords = rows(data.remediations) ?? [];
        section.append(collection("Recorded remediation", remediationRecords, item => `${text(item.owner)} · ${text(item.status)}`));
        const exposureEditions = reviewedEditions().filter(item => item.runId === run?.runId && item.report?.runState === "completed" && item.report.profileAssessment?.verified && item.report.profileAssessment?.account?.outcome === "exposed");
        if (account?.verified && account.outcome === "exposed" && exposureEditions.length && !engagement.retestOf && !remediationRecords.length && run?.state === "completed") {
          const editionSelect = node("select", undefined, "select-control");
          const placeholder = node("option", "Select a reviewed report digest"); placeholder.value = ""; editionSelect.append(placeholder);
          for (const edition of exposureEditions) {
            const option = node("option", edition.reportDigest); option.value = edition.reportDigest; editionSelect.append(option);
          }
          editionSelect.value = exposureEditions.some(item => item.reportDigest === data.reviewedReport?.reportDigest) ? data.reviewedReport.reportDigest : "";
          const owner = input(256, "Remediation owner");
          const mitigation = input(2048, "Reported mitigation");
          const due = input(10, "YYYY-MM-DD (optional)"); due.type = "date";
          const record = button("Record remediation", () => void mutate("remediate", editionSelect.value,
            { owner: owner.value.trim(), mitigation: mitigation.value.trim(), ...(due.value ? { dueDate: due.value } : {}) }), true);
          const syncRemediation = () => { record.disabled = !operatorReady() || reading || active.has(missionId) || activeControls.has(missionId) || !editionSelect.value || !owner.value.trim() || !mitigation.value.trim(); };
          editionSelect.addEventListener("change", syncRemediation); owner.addEventListener("input", syncRemediation); mitigation.addEventListener("input", syncRemediation);
          syncRemediation();
          section.append(labelField("Original reviewed report", editionSelect), labelField("Owner", owner), labelField("Reported mitigation", mitigation), labelField("Due date", due), record);
        }
        for (const remediation of remediationRecords) {
          const links = (rows(data.retestLinks) ?? []).filter(link => link.remediationId === remediation.remediationId);
          const history = rows(data.retestHistory) ?? [];
          if (links.some(link => {
            const previous = history.find(item => item.engagementId === link.engagementId);
            return !terminal.has(previous?.state);
          })) continue;
          const confirm = node("input"); confirm.type = "checkbox";
          const consent = node("label", undefined, "engagement-consent");
          const variant = node("select", undefined, "select-control");
          for (const [value, caption] of [["remediated", "Remediated synthetic fixture"], ["initial", "Unchanged synthetic fixture"]]) {
            const option = node("option", caption); option.value = value; variant.append(option);
          }
          variant.value = "remediated";
          consent.append(confirm, node("span", "Authorize a fresh assessment of the selected synthetic fixture with the same reviewed method, new grant and new run."));
          const launch = button("Create authorized retest", () => void mutate("retest", remediation.remediationId, { variant: variant.value }), true);
          const syncRetest = () => { launch.disabled = !confirm.checked || !operatorReady() || reading || active.has(missionId) || activeControls.has(missionId); };
          confirm.addEventListener("change", syncRetest); syncRetest();
          section.append(labelField("Retest fixture", variant), consent, launch);
        }
      } else {
        const control = profile?.control;
        section.append(note("Outcome: " + text(control?.outcome)),
          collection("Supplied telemetry results", control?.attempts, item =>
            `${item?.expectedEventCount ?? "?"} expected · ${item?.observedEventCount ?? "?"} observed · ${item?.matchedDetectionCount ?? "?"} detected`));
      }
      current.append(section);
    }
    if (data.providerExecution) {
      const reservations = rows(data.providerExecution.reservations) ?? [];
      const pins = rows(data.providerExecution.modelPins) ?? [];
      const provider = node("section", undefined, "engagement-collection");
      provider.append(node("h3", "Local model request reservations"),
        note(`${reservations.length} physical requests reserved · ${reservations.filter(item => item.metadata?.operation === "assessment-local-model-inventory").length} inventory checks`));
      for (const consumer of ["hal", "sal"]) {
        const matching = pins.filter(item => item.metadata?.consumer === consumer);
        if (matching.length) provider.append(note(`${consumer.toUpperCase()} weights digest ${text(matching[0].metadata?.digest)}`));
      }
      current.append(provider);
    }
    if (data.cognition) {
      const cognition = node("section", undefined, "engagement-collection");
      const state = data.cognition.state;
      cognition.append(node("h3", "Operational cognition"),
        note("Independent metadata conclusion: " + text(state?.conclusion)),
        collection("Current hypotheses", state?.hypotheses, item => `${text(item?.hypothesis)} · ${text(item?.state)}`),
        collection("Assessment decisions", data.cognition.decisions, item => `${text(item?.capabilityId)} · ${text(item?.status)}`),
        collection("Cognitive motor participation", data.cognition.motors, item => `${text(item?.motor)} · ${text(item?.status)}`),
        collection("Context delivery", data.cognition.participation, item => `${text(item?.consumer)} · ${text(item?.outcome)}`),
        collection("Independent critique", data.cognition.critique ? [data.cognition.critique] : [], item => `${text(item?.disposition)} · ${text(item?.conclusion)}`));
      current.append(cognition);
    }
    if (data.webReport) {
      const report = node("section", undefined, "engagement-collection");
      report.append(node("h3", "Web assessment report"), collection("Resource coverage", data.webReport.coverage?.rows, item => `${text(item?.path)} · ${text(item?.state)}`),
        collection("Configuration observations", data.webReport.findings, item => `${text(item?.resourceId)} · ${text(item?.check)} · ${text(item?.state)}`));
      if (data.webReport.command) report.append(collection("Terminal command lineage", [data.webReport.command], item => `Verification ${text(item?.verification)}`));
      const preview = node("details", undefined, "engagement-record");
      preview.append(node("summary", "Redacted report preview"), node("pre", text(data.webReportPreview), "engagement-record-text mono"));
      report.append(preview);
      if (data.webCriticReview) report.append(collection("SAL advisory review", [data.webCriticReview], item => `${text(item?.status)} · ${text(item?.model)}`));
      const editions = reviewedEditions();
      if (editions.length) {
        const history = node("section", undefined, "engagement-collection");
        history.append(node("h3", "Reviewed report history"));
        const download = (content, name, mimeType) => {
          const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
          const link = node("a"); link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
        };
        for (const edition of editions) {
          const details = node("details", undefined, "engagement-record");
          details.append(node("summary", edition.reportDigest === data.reviewedReport?.reportDigest ? "Current reviewed edition · " + edition.reportDigest : "Historical reviewed edition · " + edition.reportDigest),
            note("Reviewed " + text(edition.reviewedAt)), node("pre", text(edition.markdown), "engagement-record-text mono"),
            button("Download reviewed Markdown", () => download(edition.markdown, "assessment-report.md", "text/markdown")),
            button("Download reviewed PDF", () => download(edition.pdf, "assessment-report.pdf", "application/pdf")));
          history.append(details);
        }
        report.append(history);
      }
      if (data.reviewedReport) report.append(note("Reviewed report recorded."));
      else {
        const approve = button("Approve exact redacted report", () => void mutate("review-report", data.webReport.digest), true);
        const currentComplete = run?.state === "completed" && engagement.cognitiveMode && !data.webReport.cognition?.verified;
        approve.disabled = !terminal.has(run?.state) || data.webCriticReview?.status === "reserved" || currentComplete || !operatorReady() || reading || active.has(missionId) || activeControls.has(missionId);
        if (currentComplete) report.append(note("Current cognitive verification is unresolved. Existing reviewed editions remain available above."));
        report.append(approve);
      }
      current.append(report);
    }
    if (data.fieldProgress) {
      // The model's running account of the survey, rewritten after each step; interpretation, not verification (ADR 0091).
      const liveReport = node("section", undefined, "engagement-collection");
      const stepLabel = typeof data.fieldProgress.step === "number" ? String(data.fieldProgress.step) : text(data.fieldProgress.step);
      liveReport.append(node("h3", "Mission report (model-written, live)"),
        note(`Rewritten after step ${stepLabel} · ${text(data.fieldProgress.at)}`),
        node("p", text(data.fieldProgress.summary)),
        collection("Findings so far", data.fieldProgress.findings, item => `${text(item?.severity)} · ${text(item?.title)} · ${text(item?.evidence)}`),
        collection("Next steps", data.fieldProgress.next, item => text(item)));
      current.append(liveReport);
    }
    if (data.fieldReport) {
      const report = node("section", undefined, "engagement-collection");
      report.append(node("h3", "Field survey report"),
        note(`${data.fieldReport.requests?.observed ?? "?"} responses observed · ${data.fieldReport.requests?.failed ?? "?"} failed`),
        collection("Configuration observations", data.fieldReport.findings, item => `${text(item?.severity)} · ${text(item?.title)}`),
        collection("Local Python analyses (interpretation, not verification)", data.fieldReport.analyses, item => `${text(item?.scriptId)} · ${text(item?.status)} · read ${rows(item?.inputs)?.length ?? 0} acquisition(s)`));
      const preview = node("details", undefined, "engagement-record");
      preview.append(node("summary", "Redacted field report"), node("pre", text(data.fieldReportPreview), "engagement-record-text mono"));
      report.append(preview);
      report.append(note("Docker report verification reconciles the recorded response and check totals using numeric data only."));
      if (data.fieldReportVerification) {
        const verification = data.fieldReportVerification;
        report.append(note(verification.reason), recordBlock(verification.metadata));
      }
      if (data.fieldReportWorkerAvailable !== true) report.append(note("A qualified Docker worker is required for report verification."));
      const verify = button("Verify report totals in Docker", () => void mutate("verify-field-report", data.fieldReport.digest), true);
      verify.disabled = data.fieldReportWorkerAvailable !== true || !operatorReady() || reading || active.has(missionId) || activeControls.has(missionId) ||
        !(terminal.has(run?.state) || run?.state === "paused" || run?.state === "suspended");
      if (run?.state === "running") report.append(note("Pause or finish the survey before verifying its recorded totals."));
      report.append(verify);
      current.append(report);
    }
    if (openDetails.size > 0 && typeof current.querySelectorAll === "function") {
      for (const item of current.querySelectorAll("details > summary")) {
        const key = (item.textContent ?? "").replace(/\s*\(\d+\)\s*$/, "").trim();
        if (openDetails.has(key) && item.parentElement) item.parentElement.open = true;
      }
    }
  }

  // A survey advances in slices (ADR 0091): each advance returns after a while so the page can show the mission
  // report, then the panel asks for the next slice by itself while the survey runs. It continues only a survey that
  // was started or advanced from this panel; one left waiting is continued by Refresh status or Advance.
  const continuing = new Set();
  function continueSurvey() {
    if (reading || data === null || missionId === null || !continuing.has(missionId) || currentEngagementId !== FIELD_ENGAGEMENT_ID) return;
    const target = missionId;
    const latest = data.runs?.at(-1);
    if (latest?.state !== "running" || latest.cancellationRequestedAt) { continuing.delete(target); return; }
    if (!active.has(target) && !activeControls.has(target)) void mutate("advance");
  }
  function advanceField(target) {
    continuing.add(target);
    continueSurvey();
  }

  async function mutate(action, concernId, fields = {}) {
    const selected = missionId;
    if (selected === null || data === null || !statusScope(data, selected, currentEngagementId)) return;
    const mcpRevocation = action === "revoke-tool" && data.mcpTool?.manifest?.digest === concernId;
    const isControl = ["pause", "resume", "stop"].includes(action) || mcpRevocation || action === "revoke-account" || action === "recover-account";
    if (isControl ? activeControls.has(selected) : active.has(selected) || activeControls.has(selected)) return;
    if (reading && action !== "pause" && action !== "stop") return;
    if (action !== "advance" && !operatorReady()) return;
    const body = { action, missionId: selected, engagementId: currentEngagementId, confirm: true };
    if (action !== "advance") body.operator = operatorField.value.trim();
    if (action === "review-report") {
      if (data.webReport?.digest !== concernId || !imagePattern.test(concernId)) return;
      body.reportDigest = concernId;
    }
    if (action === "verify-field-report") {
      if (data.fieldReportWorkerAvailable !== true || data.fieldReport?.digest !== concernId || !imagePattern.test(concernId)) return;
      body.reportDigest = concernId;
    }
    if (action === "revoke-tool") {
      const tool = mcpRevocation ? data.mcpTool : data.commandTool;
      if (tool?.status !== "approved" || tool?.manifest?.digest !== concernId || !imagePattern.test(concernId)) return;
      body.toolDigest = concernId;
    }
    if (action === "recover-account" && (!needsVaultRecovery() || !(terminal.has(currentRun()?.state) || currentRun()?.state === "suspended"))) return;
    if (action === "revoke-account") {
      if (data.accountRevocation || data.engagement.accountGrant?.digest !== concernId || !imagePattern.test(concernId)) return;
      body.grantDigest = concernId;
    }
    if (action === "remediate") {
      if (!reviewedEditions().some(item => item.reportDigest === concernId) || !imagePattern.test(concernId) || !fields.owner || !fields.mitigation) return;
      body.reportDigest = concernId;
      body.owner = fields.owner; body.mitigation = fields.mitigation;
      if (fields.dueDate) body.dueDate = fields.dueDate;
    }
    if (action === "retest") {
      if (!(rows(data.remediations) ?? []).some(record => record.remediationId === concernId)) return;
      body.remediationId = concernId;
      if (!["initial", "remediated"].includes(fields.variant)) return;
      body.variant = fields.variant;
    }
    if (action === "approve") {
      if (!openConcerns().some(concern => concern.concernId === concernId && concernScope(concern))) return;
      body.concernId = concernId;
    }
    if (isControl) activeControls.add(selected);
    else active.set(selected, action);
    actionMessage = "";
    syncControls(); renderConcerns();
    const poll = action === "advance" ? setInterval(() => {
      if (selected === missionId && active.has(selected) && !reading && element.isConnected) void loadStatus();
    }, 1000) : null;
    try {
      const response = await api("/api/engagement", { method: "POST", body: JSON.stringify(body) });
      if (selected === missionId) {
        if (action === "retest" && response?.result?.engagement?.missionId === selected &&
            idPattern.test(response.result.engagement.engagementId) && response.result.engagement.retestOf?.remediationId === concernId) {
          currentEngagementId = response.result.engagement.engagementId;
          data = response.result;
        }
        actionMessage = "Operation returned.";
        // A slice that returned while the survey still runs is followed by the next one once the status has loaded.
        if (action === "advance" && currentEngagementId === FIELD_ENGAGEMENT_ID && response?.result?.runs?.at(-1)?.state === "running") continuing.add(selected);
      }
    } catch (error) {
      if (selected === missionId) actionMessage = text(error?.message, "Operation not confirmed.");
    } finally {
      if (poll !== null) clearInterval(poll);
      if (isControl) activeControls.delete(selected);
      else active.delete(selected);
      if (selected === missionId) await loadStatus();
    }
  }

  form.addEventListener("submit", async event => {
    event.preventDefault();
    syncCreate();
    if (createButton.disabled) return;
    const id = missionInput.value.trim();
    const previousMission = missionId;
    const operator = operatorInput.value.trim();
    const image = imageInput.value.trim();
    const body = { action: "create", missionId: id, operator, automation: automation.value, confirm: true };
    if (image) body.workerImage = image;
    if (["web", "terminal", "cognition", "mcp"].includes(profile.value)) body.webLab = true;
    if (["terminal", "cognition", "mcp"].includes(profile.value)) body.terminalLab = true;
    if (["cognition", "mcp"].includes(profile.value)) body.cognitiveLab = true;
    if (profile.value === "mcp") body.mcpLab = true;
    if (profile.value === "account") { body.accountLab = true; body.kind = governance.value; }
    if (profile.value === "control") { body.controlLab = true; body.kind = governance.value; }
    if (localModelInput.value.trim()) body.localModel = localModelInput.value.trim();
    if (reviewerInput.value.trim()) body.localReviewer = reviewerInput.value.trim();
    creating = true;
    consent.checked = false;
    syncCreate();
    createMessage.textContent = "Creating confirmed synthetic engagement…";
    try {
      await api("/api/engagement", { method: "POST", body: JSON.stringify(body) });
      creatingMission = { id, operator };
      createMessage.textContent = "Creation returned. Reading the persisted mission.";
      missionInput.value = "";
      createBox.open = false;
      await onMissionCreated(id, previousMission);
    } catch (error) {
      createMessage.textContent = text(error?.message, "Creation not confirmed. Inspect the mission list before retrying.");
    } finally {
      creating = false;
      creatingMission = null;
      syncCreate();
    }
  });

  renderStatus();
  void checkService();
  return { element, selectMission, advanceField };
}
