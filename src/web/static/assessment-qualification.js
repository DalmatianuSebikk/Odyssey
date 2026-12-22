// A local operator's planning register, independent of all mission runtimes.
const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/;
const digestPattern = /^sha256:[0-9a-f]{64}$/;
const statusValues = new Set(["recorded", "expired", "not-current", "revoked"]);
const endpoint = "/api/assessment-qualification";

function node(tag, value, cls) {
  const element = document.createElement(tag);
  if (value !== undefined) element.textContent = value;
  if (cls) element.className = cls;
  return element;
}
function labelField(title, control, cls = "engagement-field") {
  const label = node("label", undefined, cls);
  label.append(control.type === "checkbox" ? control : node("span", title));
  label.append(control.type === "checkbox" ? node("span", title) : control);
  return label;
}
function button(text, handler, primary = false) {
  const element = node("button", text, primary ? "btn btn-primary" : "btn btn-ghost");
  element.type = "button";
  element.addEventListener("click", handler);
  return element;
}
function identityInput() {
  const element = node("input");
  element.type = "text";
  element.maxLength = 96;
  element.autocomplete = "off";
  return element;
}
function checkbox() {
  const element = node("input");
  element.type = "checkbox";
  return element;
}
function receiptMatches(result, qualificationId) {
  return result?.executionAuthorized === false && result?.scope?.qualificationId === qualificationId &&
    digestPattern.test(result?.scopeDigest) && digestPattern.test(result?.receiptDigest) &&
    idPattern.test(result?.recordedBy) && statusValues.has(result?.status);
}

/** No automatic reads, file uploads, provider or assessment actions. Scope text
 * remains in this page instance, with no browser persistence. */
export function createQualificationPanel(api) {
  const element = node("section", undefined, "panel-box qualification-panel");
  const heading = node("h3", "Real-world qualification planning");
  element.append(heading, node("p", "Planning only. Record an operator declaration for the offline control evidence method. Owner verification and operational admission are separate requirements. Execution authority remains false.", "muted-note"));

  const editing = node("details", undefined, "engagement-create");
  editing.append(node("summary", "Preview and record candidate scope"));
  const editor = node("div", undefined, "engagement-form");
  const draft = node("textarea", undefined, "qualification-scope-input mono");
  draft.rows = 9;
  draft.maxLength = 65536;
  draft.spellcheck = false;
  draft.placeholder = '{ "schemaVersion": "assessment-qualification-scope-v1", … }';
  const previewButton = button("Preview scope", () => void runPreview(), true);
  const previewText = node("pre", undefined, "engagement-record-text mono");
  const previewRegion = node("section", undefined, "engagement-collection");
  previewRegion.append(node("h4", "Reviewed scope and digest"), previewText);
  previewRegion.hidden = true;
  const attestationOperator = identityInput();
  const attestationConfirm = checkbox();
  const recordButton = button("Record exact scope", () => void runRecord(), true);
  const recordControls = node("div", undefined, "engagement-form");
  recordControls.append(labelField("Recording operator identity", attestationOperator),
    labelField("I reviewed this exact scope and digest and confirm an operator declaration for planning only.", attestationConfirm, "engagement-consent"), recordButton);
  previewRegion.append(recordControls);
  editor.append(node("p", "Paste approved-scope JSON metadata with symbolic identities and declared artifact pins. Use document digests and current approved windows; keep credentials, raw evidence and artifact paths outside the planning record.", "muted-note"),
    labelField("Candidate scope JSON", draft), previewButton, previewRegion);
  editing.append(editor);
  element.append(editing);

  const inspection = node("details", undefined, "engagement-create");
  inspection.append(node("summary", "Inspect or revoke a qualification receipt"));
  const inspectForm = node("div", undefined, "engagement-form");
  const qualificationId = identityInput();
  const statusButton = button("Check qualification status", () => void runLookup());
  const receiptRegion = node("section", undefined, "engagement-collection");
  const receiptSummary = node("h4");
  const receiptText = node("pre", undefined, "engagement-record-text mono");
  const revokeOperator = identityInput();
  const revokeConsent = checkbox();
  const revokeButton = button("Revoke exact receipt", () => void runRevoke());
  const revokeControls = node("div", undefined, "engagement-form");
  revokeControls.append(labelField("Revoking operator identity", revokeOperator),
    labelField("I confirm revocation of this exact qualification receipt and digest.", revokeConsent, "engagement-consent"), revokeButton);
  receiptRegion.append(receiptSummary, receiptText, revokeControls);
  receiptRegion.hidden = true;
  inspectForm.append(labelField("Qualification ID", qualificationId), statusButton, receiptRegion);
  inspection.append(inspectForm);
  element.append(inspection);
  const statusNote = node("p", "", "muted-note");
  statusNote.setAttribute("role", "status");
  statusNote.setAttribute("aria-live", "polite");
  element.append(statusNote);

  let reviewed = null;
  let receipt = null;
  let busy = false;

  function sync() {
    for (const control of [draft, qualificationId, attestationOperator, attestationConfirm, revokeOperator, revokeConsent]) control.disabled = busy;
    previewButton.disabled = busy || !draft.value.trim();
    statusButton.disabled = busy || !idPattern.test(qualificationId.value.trim());
    recordButton.disabled = busy || !reviewed || draft.value !== reviewed.draft || !attestationConfirm.checked ||
      attestationOperator.value !== reviewed.result.scope.operatorIdentity;
    revokeButton.disabled = busy || !receipt || receipt.status === "revoked" || !revokeConsent.checked ||
      receipt.scope.qualificationId !== qualificationId.value.trim() || revokeOperator.value !== receipt.recordedBy;
  }
  function clearPreview() {
    reviewed = null;
    previewRegion.hidden = true;
    previewText.textContent = "";
    attestationOperator.value = "";
    attestationConfirm.checked = false;
  }
  function clearReceipt() {
    receipt = null;
    receiptRegion.hidden = true;
    receiptSummary.textContent = "";
    receiptText.textContent = "";
    revokeOperator.value = "";
    revokeConsent.checked = false;
  }
  function displayReceipt(result) {
    clearReceipt();
    receipt = result;
    receiptSummary.textContent = `Persisted status: ${result.status} · Planning only`;
    receiptText.textContent = JSON.stringify(result, null, 2);
    receiptRegion.hidden = false;
    revokeControls.hidden = result.status === "revoked";
  }
  async function perform(task, pendingMessage) {
    if (busy) return;
    busy = true;
    statusNote.textContent = pendingMessage;
    sync();
    try { await task(); }
    catch (error) { statusNote.textContent = typeof error?.message === "string" ? error.message : "Qualification request could not be confirmed."; }
    finally { busy = false; sync(); }
  }
  async function runPreview() {
    if (!draft.value.trim() || busy) return;
    clearPreview();
    const source = draft.value;
    await perform(async () => {
      if (new TextEncoder().encode(source).length > 65536) throw new Error("Scope metadata exceeds 64 KiB.");
      let candidate;
      try { candidate = JSON.parse(source); } catch { throw new Error("Enter a valid JSON scope document."); }
      if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) throw new Error("Enter a JSON scope object.");
      // Preserve the submitted document's exact JSON syntax for server-side
      // duplicate-key validation. JSON.stringify(candidate) would erase it.
      const response = await api(endpoint, { method: "POST", body: '{"action":"preview","scope":' + source + '}' });
      const result = response?.result;
      if (draft.value !== source || result?.status !== "preflight-valid" || result.executionAuthorized !== false ||
          result.scope?.qualificationId !== candidate.qualificationId || result.scope?.operatorIdentity !== candidate.operatorIdentity ||
          !digestPattern.test(result.scopeDigest)) throw new Error("No exact planning preview confirmed.");
      reviewed = { result, draft: source };
      previewText.textContent = JSON.stringify(result, null, 2);
      previewRegion.hidden = false;
      statusNote.textContent = "Review the canonical scope and its digest, then confirm recording with the matching operator identity.";
    }, "Validating candidate scope…");
  }
  async function runRecord() {
    if (recordButton.disabled) return;
    const approved = reviewed.result;
    const operator = attestationOperator.value;
    await perform(async () => {
      clearPreview();
      clearReceipt();
      qualificationId.value = approved.scope.qualificationId;
      inspection.open = true;
      const result = (await api(endpoint, { method: "POST", body: JSON.stringify({ action: "record", scope: approved.scope,
        scopeDigest: approved.scopeDigest, operator, confirm: true }) }))?.result;
      if (!receiptMatches(result, approved.scope.qualificationId) || result.scopeDigest !== approved.scopeDigest ||
          result.recordedBy !== operator || result.status !== "recorded") throw new Error("No exact receipt confirmed; check persisted qualification status.");
      displayReceipt(result);
      statusNote.textContent = "Exact planning receipt recorded. Execution authority remains false.";
    }, "Recording confirmed scope…");
  }
  async function runLookup() {
    if (statusButton.disabled) return;
    const id = qualificationId.value.trim();
    clearReceipt();
    await perform(async () => {
      const result = (await api(`${endpoint}?qualificationId=${encodeURIComponent(id)}`))?.result;
      if (qualificationId.value.trim() !== id || !receiptMatches(result, id)) throw new Error("No exact qualification status confirmed.");
      displayReceipt(result);
      statusNote.textContent = "Persisted qualification status refreshed.";
    }, "Reading qualification status…");
  }
  async function runRevoke() {
    if (revokeButton.disabled) return;
    const selected = receipt;
    const operator = revokeOperator.value;
    await perform(async () => {
      clearReceipt();
      const result = (await api(endpoint, { method: "POST", body: JSON.stringify({ action: "revoke", qualificationId: selected.scope.qualificationId,
        receiptDigest: selected.receiptDigest, operator, confirm: true }) }))?.result;
      if (!receiptMatches(result, selected.scope.qualificationId) || result.receiptDigest !== selected.receiptDigest ||
          result.status !== "revoked" || result.revocation?.receiptDigest !== selected.receiptDigest || result.revocation?.revokedBy !== operator) {
        throw new Error("No exact revocation confirmed; check persisted qualification status.");
      }
      displayReceipt(result);
      statusNote.textContent = "Exact qualification receipt revoked.";
    }, "Revoking confirmed receipt…");
  }

  draft.addEventListener("input", () => { clearPreview(); sync(); });
  qualificationId.addEventListener("input", () => { clearReceipt(); sync(); });
  for (const control of [attestationOperator, attestationConfirm, revokeOperator, revokeConsent]) control.addEventListener("input", sync);
  sync();
  return { element };
}
