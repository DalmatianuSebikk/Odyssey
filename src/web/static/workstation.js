import {groups,searchPanels as matchPanels} from "./navigation.js";
import {createIcon} from "./icons.js";
export {viewMission} from "./navigation.js";
export const searchPanels=query=>matchPanels(query,panes);
import {renderInbox,renderInspector,renderAllowance,renderTrial} from "./review-desk.js";
import {renderArtifacts,discardDraft} from "./artifacts.js";
import { renderCases } from "./cases.js";

// Local UI only. Read persisted snapshots and never submit a message or start a run.
const panes = {
  checks: "Evidence checks", summary: "Summary", sources: "Sources", context: "Context", evidence: "Evidence", intelligence: "Intelligence",
  inbox:"Case inbox", trial:"Usability trial", artifacts: "Artifacts & changes", cases: "Cases", packages: "Packages", history: "Timeline", review: "SAL Review", compare: "Compare", report: "Report",
  diagnostics:"Diagnostics", budget: "Resources", resume: "Resume", model: "Model", privacy: "Privacy", commands: "Commands",
};

export function localCommand(text) {
  const cmd = text.trim().toLowerCase();
  if (!cmd.startsWith("/") || /^\/(?:mission|explore|capabilities|whereami|workflow|plan)(?:\s|$)/.test(cmd)) return null;
  return Object.hasOwn(panes, cmd.slice(1)) ? cmd.slice(1) : "commands";
}

export function compareRuns(a, b, operations) {
  if (a.runId === b.runId) return null;
  const hashes = r => new Set(r.contexts.flatMap(c => c.manifest.map(m => m.contentHash)));
  const left = hashes(a), right = hashes(b);
  function total(r, field) {
    const calls = operations.filter(o => !o.mock && o.runId === r.runId);
    if (!calls.length || calls.some(o => o.exact[field] == null)) return null;
    return calls.reduce((n, o) => n + o.exact[field], 0);
  }
  function delta(field) {
    const before = total(a, field), after = total(b, field);
    return before == null || after == null ? null : after - before;
  }
  return {
    comparable: a.domainId === b.domainId && a.domainRevision === b.domainRevision && a.questionId === b.questionId,
    added: [...right].filter(h => !left.has(h)), removed: [...left].filter(h => !right.has(h)),
    input: delta("input"), output: delta("output"), reasoning: delta("reasoning"),
  };
}

function el(tag, text, cls) {
  const n = document.createElement(tag);
  if (text != null) n.textContent = text;
  if (cls) n.className = cls;
  return n;
}
function button(label, fn, primary = false) {
  const b = el("button", label, primary ? "btn btn-primary" : "btn btn-ghost");
  b.type = "button";
  b.addEventListener("click", fn);
  return b;
}
const note = text => el("p", text, "muted-note");
const count = n => n == null ? "unknown" : n.toLocaleString();
const endpoint = id => "/api/missions/" + encodeURIComponent(id);
const tokens = r => "Input " + count(r.input) + " · Output " + count(r.output) + " · Reasoning " + count(r.reasoning);
function card(parent, heading, subtitle) {
  const item = el("section", null, "desk-card");
  item.append(el("h3", heading));
  if (subtitle) item.append(note(subtitle));
  parent.append(item);
  return item;
}
function inspect(parent, label, value) {
  const box = el("details");
  box.append(el("summary", label));
  box.addEventListener("toggle", () => {
    if (box.open && !box.querySelector("pre")) box.append(el("pre", JSON.stringify(value, null, 2)));
  });
  parent.append(box);
  return box;
}
function list(parent, rows, empty, render) {
  if (!rows.length) parent.append(note(empty));
  let i = 0;
  const more = button("Show more", next);
  function next() {
    more.remove();
    const end = Math.min(rows.length, i + 25);
    for (; i < end; i++) render(rows[i]);
    if (i < rows.length) parent.append(more);
  }
  next();
}
function select(label, options) {
  const control = el("select", null, "select-control");
  control.setAttribute("aria-label", label);
  for (const [id, name] of options) control.append(new Option(name, id));
  return control;
}

// Navigation hints only. Choose from existing panels in order of mention.
const topics = {
  budget: /\b(?:tokens?|budget|costs?|spending|usage)\b/i,
  context: /\b(?:context|cache|caching|compaction)\b/i,
  artifacts: /\b(?:drafts?|artifacts?|revisions?)\b/i,
  report: /\breports?\b/i,
  inbox: /\b(?:handoffs?|inbox|assignments?)\b/i,
  checks: /\b(?:missing evidence|evidence checks?|evidence gaps?)\b/i,
  evidence: /\b(?:evidence|citations?)\b/i,
  sources: /\bsources?\b/i,
  cases: /\bcases?\b/i,
  history: /\b(?:timelines?|history|chronology)\b/i,
  review: /\bsal review\b/i,
  compare: /\bcompare (?:the )?(?:two )?runs\b/i,
  trial: /\busability trial\b/i,
  model: /\b(?:models?|providers?)\b/i,
  privacy: /\b(?:privacy|redaction)\b/i,
};
export function suggestPanels(subject) {
  const text = subject.trim().slice(0, 512).split(/[\r\n]/,1)[0];
  if (!text || text.startsWith("/")) return [];
  return Object.entries(topics)
    .map(([key, pattern]) => [key, text.search(pattern)])
    .filter(([, index]) => index >= 0)
    .sort((a,b) => a[1] - b[1])
    .slice(0, 2).map(([key]) => key);
}

export function resourceBar(id, api, open, subject = "") {
  const bar = el("div", null, "desk-bar");
  const status = el("span", id ? "Loading mission usage…" : "General conversation", "desk-usage");
  bar.append(button("Workstation", () => open(id ? "summary" : "commands")), status);
  const suggestions = suggestPanels(subject);
  if (suggestions.length) {
    const group = el("div", null, "suggested-tools");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "Suggested tools");
    group.append(el("span", "Suggested"));
    for (const key of suggestions) group.append(button(panes[key], () => open(key)));
    bar.append(group);
  }
  if (id) {
    for (const key of ["context", "report"]) {
      if (!suggestions.includes(key)) bar.append(button(panes[key], () => open(key)));
    }
    api(endpoint(id) + "/resources").then(({ resources: r }) => {
      if (!bar.isConnected) return;
      status.textContent = !r.operationCount ? "No recorded calls" :
        r.mockCount === r.operationCount ? r.mockCount + " mock operations" : tokens(r) + " · Cost unknown";
    }).catch(() => { status.textContent = "Usage unavailable"; });
  }
  return bar;
}

function renderRun(parent, r) {
  const c = card(parent, r.questionId + " · " + r.status, r.runId + " · " + r.updatedAt);
  if (r.answer) {
    const a = r.answer;
    c.append(el("strong", a.label + " · " + a.certainty + (a.synthetic ? " · Synthetic" : "")),
      el("p", a.statement), note(a.supporting.length + " supporting · " + a.contrary.length + " contrary · " + a.gaps.length + " gaps"));
    inspect(c, "Citations and limitations", a);
  } else c.append(note(r.caseHold ? "Answer withheld for case review." : r.packageHold ? "Answer withheld because a source package is inactive." : r.withheld ? "Answer withheld for review." : "No accepted answer."));
  if (r.failureCode) c.append(note(r.failureCode));
  if (r.disposition) c.append(note("Operator decision · " + r.disposition));
  if (r.dependency) inspect(c, "Source dependencies", r.dependency);
}

export function renderSalReviews(parent, w) {
  if (!w) return parent.append(note("Select one mission to inspect its SAL records."));
  parent.append(note("Recorded opinions only. HAL acceptance and operator decisions are separate."));
  list(parent, w.runs.filter(r => r.review || r.postReview), "No SAL records in this mission.", r => {
    const c = card(parent, r.questionId, r.runId);
    const pre = r.review, post = r.postReview;
    if (pre) {
      c.append(el("strong", "Independent · " + pre.status + (pre.mock ? " · Synthetic" : "")),
        note([pre.model, pre.agreement, pre.assessmentStatus, pre.reason].filter(Boolean).join(" · ")));
      if (pre.assessment) c.append(el("p", pre.assessment.label + " · " + pre.assessment.statement));
      for (const n of pre.notes) c.append(note(n));
      inspect(c, "Independent review and omissions", pre);
    }
    if (post) {
      c.append(el("strong", "Post-draft · " + post.status + " · " + post.disposition),
        note([...post.triggers, post.reason, ...post.objections].filter(Boolean).join(" · ")));
      inspect(c, "Objections and citations", post);
    }
    c.append(note(r.answer ? "Accepted · " + r.answer.label + " · " + r.answer.statement :
      r.withheld ? "Answer withheld." : "No accepted answer."));
    inspect(c, "Review usage", w.resources.operations.filter(o => o.runId === r.runId && o.operation.startsWith("sal.")));
  });
}

function renderResources(parent, w) {
  const r = w.resources;
  const c = card(parent, "Provider tokens · mission", tokens(r));
  c.append(note(count(r.requests) + " provider requests · " + r.mockCount + " mock operations · Cost unavailable"),
    note("Uncached input " + count(r.uncachedInput) + " · Cache read " + count(r.cacheRead) + " · Cache write " + count(r.cacheWrite)),
    note(r.pricing + " Totals require complete provider counts. Estimates are separate."),
    note("Reasoning can be a subset of generated output. It is never added twice."));
  inspect(c, "Run limits", w.runs.map(run => ({ runId: run.runId, ...run.limits })));
  list(parent, r.operations, "No usage recorded.", o => {
    const row = card(parent, o.operation + (o.mock ? " · Synthetic" : ""), [o.model, o.recordedAt, o.runId].filter(Boolean).join(" · "));
    row.append(note(o.partialUsage ? "Partial · " + tokens(o.partial) : tokens(o.exact)));
    inspect(row, "Requests, estimates and overlap", o);
  });
}

function renderContext(parent, w) {
  list(parent, w.runs.flatMap(r => r.contexts.map(c => ({ run: r.runId, c }))), "No run context recorded.", ({ run, c }) => {
    const item = card(parent, c.consumer.toUpperCase() + " · " + c.estimatedUnits + " estimated units", run);
    item.append(note("Target " + c.softBudget + " · Hard limit " + c.hardLimit + " · Capacity " + c.capacity));
    if (c.blockedReason) item.append(el("p", c.blockedReason));
    if (c.layers) item.append(note(Object.entries(c.layers).map(([k,v]) => k + " " + v).join(" · ")));
    item.append(note(c.manifest.length + " included · " + c.omissions.length + " evidence omissions · " +
      (c.exclusions?.length ?? 0) + " other exclusions · " + count(c.excludedOutcomes) + " outcomes excluded"));
    for (const reason of c.explicitOmissions) item.append(el("p", reason));
    for (const o of c.omissions) item.append(el("p", o.sourceId + " · " + o.reason));
    for(const entry of c.evidence??[]) item.append(note((entry.source??entry.id)+" · "+(entry.included?"Included":"Omitted")+" · "+entry.priority));
    inspect(item, "Selection, priorities and provenance", c);
  });
  list(parent, w.chatContexts, "No chat context recorded.", c => {
    const row = card(parent, "Chat · " + c.recordedAt, c.included + " prior messages included · " + c.omitted + " omitted");
    row.append(note("Estimated units · System " + c.system + " · Mission " + c.mission + " · History " + c.history + " · Current " + c.current));
    inspect(row, "Mission handoff and exclusions", c);
  });
}

function renderCompare(parent, w) {
  if (w.runs.length < 2) return parent.append(note("At least two recorded runs are needed."));
  const options = w.runs.map(r => [r.runId, r.updatedAt + " · " + r.questionId + " · " + r.runId]);
  const a = select("Baseline run", options), b = select("Comparison run", options), result = el("div");
  b.selectedIndex = 1;
  function show() {
    result.replaceChildren();
    const left = w.runs[a.selectedIndex], right = w.runs[b.selectedIndex];
    const diff = compareRuns(left, right, w.resources.operations);
    if (!diff) return result.append(note("Choose two different runs."));
    if (!diff.comparable) result.append(el("p", "Different questions or domain revisions. Treat this as a descriptive comparison.", "desk-warning"));
    result.append(note("Token change · " + tokens(diff)),
      note(diff.added.length + " new evidence hashes · " + diff.removed.length + " removed"));
    inspect(result, "Evidence changes", diff);
    renderRun(result, left);
    renderRun(result, right);
  }
  a.onchange = b.onchange = show;
  parent.append(note("Baseline → comparison"), a, b, result);
  show();
}

function renderPackages(parent, w, api, refresh) {
  const box = card(parent, "Signed defensive packages",
    "Import for local review. Approve and pin separately. Legacy knowledge records may enter HAL and SAL context. Private finding details stay local. Attach active findings in Cases. Use sanitized material only.");
  const field = (label, type, limit) => {
    const input = el("input");
    input.type = type;
    input.setAttribute("aria-label", label);
    if (limit) input.maxLength = limit;
    const caption = el("label", label);
    caption.append(input);
    box.append(caption);
    return input;
  };
  const reviewer = field("Reviewer name", "text", 128);
  const reason = field("Review reason", "text", 512);
  const file = field("Signed package file", "file");
  file.accept = ".json";
  const status = note("Use a signed JSON envelope. Choose sarif-v2, json-v2 or csv-v2 for private finding evidence or event-v1 for local timelines. Legacy JSON, CSV, SARIF and STIX are knowledge references.");
  status.setAttribute("role", "status");
  let pending = false;
  async function submit(action, pack) {
    if (pending) return;
    pending = true;
    try {
      if (!reviewer.value.trim() || !reason.value.trim()) throw Error("Enter a reviewer and reason first.");
      const body = { action, reviewer: reviewer.value, reason: reason.value, snapshotId: w.missionSnapshot };
      if (pack) body.digest = pack.digest;
      else {
        const input = file.files[0];
        if (!input || input.size > 1048576) throw Error("Select a signed envelope up to 1 MiB.");
        body.envelope = new TextDecoder("utf-8", { fatal: true }).decode(await input.arrayBuffer());
      }
      if (!box.isConnected || !box.closest("dialog")?.open) return;
      status.textContent = "Recording local review…";
      await api(endpoint(w.missionId) + "/packages", { method: "POST", body: JSON.stringify(body) });
      if (box.isConnected) await refresh();
    } catch (error) {
      status.textContent = error.message;
      status.scrollIntoView({ block: "nearest" });
    } finally { pending = false; }
  }
  box.append(button("Import signed package", () => submit("import"), true), status);
  inspect(parent, "Review history · " + w.packageHistory.length, w.packageHistory);
  list(parent, w.packages, "No imported packages for this mission.", p => {
    const c = card(parent, p.id + " · " + p.version, [p.domain, p.format, p.signer, p.digest].filter(Boolean).join(" · "));
    const state = p.revoked ? "Revoked" : !p.verified ? "Untrusted signer or content" : p.active ? "Active" :
      !p.compatible ? "Dependency unavailable" : p.review === "approve" ? "Approved" : p.review === "reject" ? "Rejected" : "Pending review";
    c.append(el("strong", state));
    if (p.pinned && !p.active) c.append(note("Inactive pin. Unavailable references are withheld."));
    if (p.dependencies.length) inspect(c, "Exact dependencies", p.dependencies);
    for (const reason of p.losses) c.append(el("p", reason, "desk-warning"));
    if (p.verified) inspect(c, "Mapped records and original locators · " + p.rows.length, p.rows);
    if (p.revoked) return;
    const action = (label, name) => button(label, () => submit(name, p));
    if (p.verified && p.compatible && p.review !== "approve") c.append(action("Approve", "approve"));
    if (p.review !== "reject") c.append(action("Reject", "reject"));
    if (p.review === "approve" && p.compatible && !p.pinned) {
      const current = w.packageHistory.filter(e => e.id === p.id && (e.action === "pin" || e.action === "rollback")).at(-1);
      const older = current && p.version.localeCompare(current.version, "en", { numeric: true }) < 0;
      if (!older) c.append(action("Pin", "pin"));
      else if (p.previouslyPinned) c.append(action("Rollback", "rollback"));
      else c.append(note("An older version cannot replace the current pin without a previous activation."));
    }
    const revoke = el("details");
    revoke.append(el("summary", "Revoke this version…"), note("Permanent for this mission. Dependent packages will also be withheld."),
      action("Revoke", "revoke"));
    c.append(revoke);
  });
}

function renderReport(parent, w, api, redacted) {
  const formats = select("Report format", [["json","Private JSON"], ["markdown","Redacted Markdown"], ["pdf","Redacted PDF"]]);
  const area = el("div");
  const render = () => {
    area.replaceChildren();
    renderDownload(area, w, api, formats.value, redacted);
  };
  formats.onchange = render;
  parent.append(formats, area);
  render();
}

function renderDownload(parent, w, api, format, redacted) {
  const privateReport = format === "json";
  const labelText = { json: "JSON", markdown: "Markdown", pdf: "PDF" }[format];
  const box = card(parent, "Review before export", labelText + " · " + w.snapshotId);
  box.append(note(tokens(w.resources) + " · Cost unavailable. " + w.resources.pricing));
  const excluded = w.runs.flatMap(r => r.contexts.map(c => ({ runId: r.runId, consumer: c.consumer,
    omissions: c.omissions, explicitOmissions: c.explicitOmissions, exclusions: c.exclusions, outcomes: c.excludedOutcomes, blocked: c.blockedReason })));
  inspect(box, "Omissions across " + excluded.length + " contexts", { runs: excluded, chat: w.chatContexts });
  inspect(box, w.corrections.length + " corrections · " + w.decisions.length + " decisions", {
    decisions: w.decisions, corrections: w.corrections, effective: w.targets, metrics: w.metrics,
  });
  inspect(box, "Usage and missing counts", w.resources);
  inspect(box,"Case evidence checks",w.investigation);
  inspect(box, "SAL omissions and objections", w.runs.filter(r => r.review || r.postReview)
    .map(r => ({ runId: r.runId, omissions: r.review?.omissions, postReview: r.postReview })));
  box.append(note(privateReport ? "Contains mission text, mapped package records, identities and review notes. Check for sensitive content before sharing."
    : "Only aggregate counts and fixed labels are exported. Review small cohorts for identifiability."));
  const preview = privateReport ? inspect(box, "Full JSON preview", w) : el("details");
  if (!privateReport) {
    preview.append(el("summary", "Redacted preview"), el("pre", redacted));
    box.append(preview);
  }
  const check = el("input");
  check.type = "checkbox";
  check.disabled = true;
  const label = el("label");
  label.append(check, " I reviewed the preview, omissions, corrections and usage.");
  const status = note("Open the full preview to enable review.");
  status.setAttribute("role", "status");
  const download = button("Download " + labelText, async () => {
    if (!check.checked || check.disabled) return;
    check.disabled = download.disabled = true;
    status.textContent = "Checking the current snapshot…";
    try {
      const response = await api(endpoint(w.missionId) + "/export", {
        method: "POST", body: JSON.stringify({ snapshotId: w.snapshotId, reviewed: true, ...(privateReport ? {} : { format }) }),
      });
      if (!parent.isConnected || !box.isConnected || !box.closest("dialog")?.open) return;
      const report = privateReport ? response.report : response;
      if (report.snapshotId !== w.snapshotId || (privateReport ? report.missionId !== w.missionId :
          report.format !== format || (format === "markdown" && report.content !== redacted))) throw Error("Preview changed. Refresh first.");
      const link = el("a");
      const type = { json: "application/json", markdown: "text/markdown", pdf: "application/pdf" }[format];
      link.href = URL.createObjectURL(new Blob([privateReport ? JSON.stringify(report, null, 2) : report.content], { type }));
      link.download = privateReport ? "odyssey-" + w.snapshotId.slice(7, 19) + ".json" : "review." + (format === "pdf" ? "pdf" : "md");
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 5000);
      status.textContent = "Download requested.";
    } catch (e) {
      status.textContent = e.message + " Refresh and review again.";
    }
  }, true);
  download.disabled = true;
  preview.addEventListener("toggle", () => {
    if (preview.open) { check.disabled = false; status.textContent = ""; }
  }, { once: true });
  check.onchange = () => { download.disabled = !check.checked; };
  box.append(label, download, status);
}

function renderChecks(parent,w,api,refresh) {
  const review=w.investigation;
  const panel=card(parent,"Review mode",review.pending+" unresolved · "+review.reads+" supplementary reads");
  const mode=select("Review mode",[["laboratory","Laboratory"],["individual","Individual"],
    ["collaborative","Collaborative review"],["replay","Frozen replay"]]);
  mode.value=review.mode;
  const status=note("");
  let busy=false;
  async function send(input) {
    if (busy || !panel.isConnected) return;
    busy=true;
    try {
      await api(endpoint(w.missionId)+"/cases/checks",{method:"POST",
        body:JSON.stringify({...input,snapshotId:w.missionSnapshot})});
      if (panel.isConnected) await refresh();
    } catch (e) { status.textContent=e.message;status.scrollIntoView({block:"nearest"}); }
    finally {busy=false;}
  }
  panel.append(mode,button("Apply mode",()=>send({action:"mode",mode:mode.value})),
    note("Local case review only. Modes preserve provider and source permissions. Frozen replay uses recorded results. Changing mode expires pending approvals."),status);
  list(parent,review.checks,"No fact checks recorded.",row=>{
    const box=card(parent,row.caseId+" · "+row.property,row.operation+" · "+row.current);
    box.append(note(row.references.length+" records examined · revision "+row.revision));
    inspect(box,"References and decision",row);
  });
  inspect(parent,"Immutable review history",review.events);
  inspect(parent,"Chat read decisions",w.selections);
  if (review.mode==="replay") return;
  const choices=review.cases.filter(c=>!c.stale && c.evidence.length);
  if (!choices.length) return parent.append(note("Open a case with evidence in Cases, or correct a stale case first."));
  const box=card(parent,"Check a fact","Check a top-level JSON field against a proposed value. Approvals apply once, to this case and snapshot.");
  const form=el("div",null,"case-panel");
  box.append(form);
  function add(name,control) {
    const label=el("label",name);
    control.setAttribute("aria-label",name);
    label.append(control);
    form.append(label);
    return control;
  }
  const which=add("Review case",select("Review case",choices.map(c=>[c.caseId,c.caseId])));
  const primary=add("Primary record",select("Primary record",[]));
  const other=add("Additional record",select("Additional record",[]));
  const field=add("Fact field",el("input"));
  const op=add("Check type",select("Check type",[["equals","Exact value"],["sum","Total of integer list"]]));
  const expected=add("Proposed value",el("input"));
  const type=add("Value type",select("Value type",[["string","Text"],["number","Integer"],["boolean","True or false"]]));
  const compare=add("Require both records",el("input"));
  compare.type="checkbox";
  const actor=add("Checked by",el("input"));
  const reason=add("Why check this fact?",el("input"));
  const permission=add("If more evidence is needed",select("Read permission",[
    ["ask","Show request"],["deny","Deny read"],["allow","Allow one additional read"]]));
  function populate(){
    primary.replaceChildren();
    other.replaceChildren(new Option("None",""));
    for (const pin of choices.find(c=>c.caseId===which.value).evidence) {
      const row=w.evidence.find(e=>e.evidenceId===pin.evidenceId && e.runId===pin.runId);
      for (const menu of [primary,other]) menu.append(new Option((row?.sourceId??"Record")+" · "+pin.evidenceId.slice(-8),pin.evidenceId));
    }
    permission.value="ask";
    for (const input of [field,expected,actor,reason]) input.value="";
    compare.checked=false;
  }
  which.onchange=populate;
  populate();
  form.addEventListener("input",e=>{ if (e.target!==permission) permission.value="ask"; });
  box.append(button("Review fact",()=>{
    let value=expected.value;
    if (type.value!=="string") {
      try { value=JSON.parse(value); } catch { value=null; }
      if (typeof value!==type.value) {status.textContent="Check the proposed value and type.";return;}
    }
    void send({action:"check",caseId:which.value,primary:primary.value,supplement:other.value||null,
      property:field.value,operation:op.value,expected:value,compare:compare.checked,actor:actor.value,
      reason:reason.value,permission:permission.value});
    permission.value="ask";
  },true));
}

export function openWorkstation(id, pane, actions) {
  const dialog = el("dialog", null, "desk-dialog");
  dialog.setAttribute("aria-label", "Mission workstation");
  const header = el("header", null, "desk-head");
  const menu = select("Workstation panel", Object.entries(panes));
  menu.value = pane;
  const content = el("div", null, "desk-body");
  content.tabIndex = 0;
  const rail=el("nav",null,"desk-rail");
  rail.setAttribute("aria-label","Workstation tools");
  const toolButtons=new Map();
  function visit(key){
    menu.value=key;
    if(menu.onchange()!==false) content.focus();
  }
  for(const [label,keys] of groups){
    rail.append(el("h3",label,"rail-heading"));
    for(const key of keys){
      const b=button(panes[key],()=>visit(key));
      b.setAttribute("aria-label","Go to "+panes[key]);
      b.prepend(createIcon(({
        checks:"check",summary:"panels",history:"history",review:"shield",sources:"database",context:"cognition",
        compare:"sidebar",intelligence:"investigation",report:"evidence",cases:"folder",privacy:"shield",
        model:"systems",diagnostics:"systems",commands:"logs",packages:"artifacts",resume:"play"
      })[key]??key,15));
      rail.append(b);
      toolButtons.set(key,b);
    }
  }
  let workspace, redacted, selectedCase, ticket = 0, timed=false;
  const resumeTrial=button("Return to timed trial",()=>visit("trial"));
  resumeTrial.classList.add("trial-return");
  resumeTrial.prepend(createIcon("trial"));
  function updateTrial(active){
    timed=!!active;
    resumeTrial.hidden=!timed || menu.value==="trial";
  }
  function leave(fn) {
    dialog.close();
    fn();
  }
  function show() {
    content.replaceChildren();
    content.scrollTop = 0;
    const page = menu.value;
    updateTrial(timed);
    for(const [key,b] of toolButtons) b.setAttribute("aria-current",key===page?"page":"false");
    content.dataset.page=page;
    content.append(el("h2", panes[page]), note(id ? "Mission · " + id : "General conversation"));
    if(page==="diagnostics"){
      content.append(note("Inspect Odyssey and review maintenance for the selected scope."),
        button("Open local diagnostics",()=>leave(actions.diagnostics),true));
      return;
    }
    if (page === "commands") {
      content.append(note("Local shortcuts take no arguments. Use /mission in chat for decisions and explicit handoff."));
      for (const [key, name] of Object.entries(panes)) {
        if (key !== page) content.append(button("/" + key + " · " + name, () => visit(key)));
      }
      return;
    }
    if (page === "model") {
      const h = actions.hal;
      content.append(note(h ? [h.mode, h.provider, h.model].filter(Boolean).join(" · ") : "No model information available."),
        button("Open configuration", () => leave(actions.configure)));
      return;
    }
    if (page === "privacy") {
      content.append(note("These panels use the local database. No review or export sends a model request. Chat and runs can send selected context to your configured provider. Use /mission to approve a handoff for one message."),
        note("Reports omit chat bodies, artifact payloads and raw provider telemetry. Mission statements and notes can still contain private information."));
      return;
    }
    if (!id) return content.append(note("Select a mission in a new conversation first."));
    const w = workspace;
    if (!w) return content.append(note("Loading mission…"));
    switch (page) {
      case "checks": renderChecks(content,w,actions.api,load); break;
      case "inbox": void renderInbox(content,w,actions.api,key=>{selectedCase=key;menu.value="cases";show();}); break;
      case "trial": void renderTrial(content,id,actions.api,updateTrial); break;
      case "summary":
        content.append(el("p",w.objective,"mission-objective"));
        const metrics=el("div",null,"mission-metrics");
        for(const [key,label,value,icon] of [
          ["evidence","evidence records",w.evidence.length,"database"],
          ["checks","unresolved checks",w.investigation.pending,"alert"],
          ["cases","cases",w.caseSummary.total,"folder"],
          ["intelligence","flagged hypotheses",w.assessments.filter(h=>h.reviewReasons.length).length,"cognition"],
        ]){
          const tile=button("",()=>visit(key));
          tile.setAttribute("aria-label","Open "+label+" · "+value);
          tile.append(createIcon(icon,18),el("strong",count(value)),el("span",label));
          metrics.append(tile);
        }
        content.append(metrics);
        for(const key of ["inbox","artifacts","budget","report"]) content.append(button(panes[key],()=>visit(key)));
        content.append(el("h3","Run history · "+w.runs.length,"rail-heading"));
        list(content, w.runs, "No runs recorded.", r => renderRun(content, r));
        break;
      case "intelligence":
        content.append(button("Hypotheses", () => leave(() => actions.cognition("hypotheses"))),
          button("Learning", () => leave(() => actions.cognition("learning"))));
        inspect(content, "Outcomes and corrections", { targets: w.targets, corrections: w.corrections, metrics: w.metrics });
        inspect(content, "Operator decisions", w.decisions);
        list(content, w.assessments, "No hypotheses recorded.", a => {
          const c = card(content, a.statement, [a.state, a.lifecycle, a.disposition, ...a.reviewReasons].filter(Boolean).join(" · "));
          inspect(c, "Evidence, gaps and revision history", a);
        });
        list(content, w.observations, "No observations recorded.", o =>
          inspect(content, o.basis + " · " + o.statement, o));
        break;
      case "evidence":
        inspect(content,"Fact checks and pending reads",w.investigation.checks);
        list(content, w.evidence, "No evidence recorded.", e => {
          const c = card(content, e.sourceId + (e.synthetic ? " · Synthetic" : ""), e.runId + " · " + e.evidenceId);
          inspect(c, "Hash and provenance", e);
          c.append(button("Inspect evidence", () => leave(() => actions.evidence(e.evidenceId))));
        });
        break;
      case "history":
        list(content, [...w.timeline].reverse(), "No recorded events.", e =>
          inspect(content, e.at + " · " + e.kind + " · " + e.detail, e));
        break;
      case "resume":
        list(content, w.runs.filter(r => r.resumable), "No suspended runs with a resumable checkpoint.", r =>
          content.append(button("Review resume · " + r.runId, () => leave(() => actions.resume(r.runId)))));
        break;
      case "sources": renderParticipation(content,w,actions.chooseSources ? choice=>leave(()=>actions.chooseSources(choice)):null); break;
      case "context": void renderInspector(content,id,actions); renderContext(content, w); break;
      case "budget": renderAllowance(content,w,actions.api,load); renderResources(content, w); break;
      case "review": renderSalReviews(content, w); break;
      case "compare": renderCompare(content, w); break;
      case "artifacts": void renderArtifacts(content,id,actions); break;
      case "cases":
        void renderCases(content, w, actions.api, selectedCase, id => { selectedCase = id; return load(); },
          () => { menu.value="artifacts"; show(); });
        break;
      case "packages":
        content.append(button("Review run options", () => leave(actions.run)));
        renderPackages(content, w, actions.api, load);
        break;
      case "report": renderReport(content, w, actions.api, redacted); break;
    }
  }
  async function load() {
    const current = ++ticket;
    workspace = null;
    show();
    if (!id || ["commands","privacy","model","diagnostics"].includes(menu.value)) return;
    try {
      const response = await actions.api(endpoint(id) + "/workstation");
      if (current !== ticket || !dialog.open) return;
      if (response.workspace.missionId !== id) throw Error("Mission mismatch.");
      workspace = response.workspace;
      redacted = response.redacted;
      show();
    } catch (error) {
      if (current === ticket && dialog.open) content.replaceChildren(note("Unable to load mission. " + error.message));
    }
  }
  menu.onchange = () => {
    if(!discardDraft(content)){
      menu.value=content.dataset.page;
      return false;
    }
    if(menu.value!=="artifacts") actions.seed=null;
    return workspace ? show() : void load();
  };
  const mark=el("div","Workstation","desk-mark");
  mark.prepend(createIcon("panels",18));
  dialog.oncancel=e=>{if(!discardDraft(content)) e.preventDefault();};
  header.append(mark,menu,button("Refresh",()=>{if(discardDraft(content)) void load();}),
    button("Close",()=>{if(discardDraft(content)) dialog.close();}));
  dialog.append(header,resumeTrial,rail,content);
  document.body.append(dialog);
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  dialog.showModal();
  void load();
}

export function takeSources(state) {
  const item=state.sourceChoice;
  state.sourceChoice=null;
  if (item && item.choice.missionId===state.activeConversationMissionId &&
      item.conversationId===state.activeConversationId) return item.choice;
}

function renderParticipation(parent,w,choose) {
  const p=w.participation;
  const summary=card(parent,"Source participation",p.contexts+" assessment contexts · "+p.reviews+" review records · "+
    p.measurements+" measurements · "+p.histories+" historical records");
  summary.append(note("Counts show compiled reference units. Model use and accuracy contribution require matched evaluation."),
    note(count(p.omittedUnits)+" estimated units omitted · "+p.unknownReads+" older reads without a digest."));
  if (choose && w.runs.length) {
    const form=card(parent,"Sources for one message","Choose a run for its domain and question. Your next message can send selected references to the configured model.");
    form.classList.add("source-form");
    const run=select("Source run",w.runs.map(r=>[r.runId,r.questionId+" · "+r.runId]));
    const options=p.components.flatMap(c=>c.resources.map(uri=>({server:c.id,uri})));
    const mcp=select("Informational resource",[["","No informational request"],...options.map((r,i)=>[String(i),r.server+" · "+r.uri])]);
    const local=el("input");
    local.type="checkbox";
    const caption=el("label");
    caption.append(local," Include applicable reviewed skills, packs and active mission references");
    const apply=button("Approve for next message",()=>{
      if(apply.disabled) return;
      choose({missionId:w.missionId,runId:run.value,snapshotId:w.missionSnapshot,catalogue:p.digest,
        approved:true,knowledge:local.checked,resource:mcp.value===""?null:options[Number(mcp.value)]});
    },true);
    const update=()=>{apply.disabled=!local.checked && !mcp.value;};
    local.onchange=mcp.onchange=update;
    update();
    form.append(run,caption,mcp,note("Choosing a resource permits one informational read when you send. No tool execution."),apply);
  } else parent.append(note("Select this mission in chat and record a run to approve next-turn sources."));
  list(parent,p.components,"No registered or observed sources.",r=>{
    const box=card(parent,r.id,r.type+" · "+r.status+" · "+(r.version??"historical"));
    box.append(el("strong","HAL "+r.hal+" · SAL "+r.sal+" · Chat "+r.chat),
      note(count(r.units)+" estimated units included · "+r.omitted+" omissions"),
      note(r.successfulRequestUnits+" reference units in HAL or SAL requests with a successful response."));
    if(r.type==="plugin") box.append(note("Interface metadata only. No plugin code runs."));
    if(r.type==="mcp-server" || r.reads || r.failed) box.append(note(r.reads+" successful reads · "+r.failed+
      " failed · "+r.unmatched+" without a matching compiled reference in this run"));
  });
  sourceStudy(parent);
  inspect(parent,"Source limitations · "+p.issues.length,p.issues);
  inspect(parent,"Conversation selections",w.chatContexts.filter(c=>c.sources).map(c=>c.sources));
}

// This local file is untrusted. Recompute comparisons from paired rows without uploading it.
export function compareSourceStudy(report) {
  const arms=["direct","all","selected","no-skill","no-pack","no-mcp"];
  function check(ok) { if(!ok) throw Error("Incomplete or inconsistent interop-v1 report."); }
  check(report?.schema==="odyssey-interop-v1" && ["local","dry","scripted"].includes(report.mode) &&
    report.scheduled===96 && Array.isArray(report.rows) && report.rows.length===96 && report.hostedCalls===0 &&
    report.localCalls===(report.mode==="local"?96:0));
  const values=report.rows.some(r=>Object.hasOwn(r,"answerCorrect"));
  const rows=new Map(), hashes=new Map();
  const key=(r,arm)=>[r.index,r.repeat,arm].join("/");
  for (const r of report.rows) {
    check(Number.isInteger(r.index) && r.index>=0 && r.index<8 && [0,1].includes(r.repeat) &&
      arms.includes(r.arm) && !rows.has(key(r,r.arm)) && /^sha256:[a-f0-9]{64}$/.test(r.caseHash) &&
      (report.mode==="dry" ? r.correct===null : typeof r.correct==="boolean") &&
      (!values || (report.mode==="dry" ? r.answerCorrect===null :
        typeof r.answerCorrect==="boolean" && (!r.correct || r.answerCorrect))) &&
      [r.inputTokens,r.outputTokens,r.reasoningTokens].every(n=>n===null || (Number.isSafeInteger(n) && n>=0)));
    if(hashes.has(r.index)) check(hashes.get(r.index)===r.caseHash);
    hashes.set(r.index,r.caseHash);
    rows.set(key(r,r.arm),r);
  }
  check(new Set(hashes.values()).size===8);
  const selected=report.rows.filter(r=>r.arm==="selected");
  const comparisons=report.mode==="dry"?null:arms.filter(a=>a!=="selected").map(arm=>{
    const pairs=selected.map(s=>[s,rows.get(key(s,arm))]);
    const delta=field=>pairs.some(([s,b])=>s[field]===null || b[field]===null)?null:
      pairs.reduce((sum,[s,b])=>sum+s[field]-b[field],0);
    const answer=values?{gains:pairs.filter(([s,b])=>s.answerCorrect && !b.answerCorrect).length,
      losses:pairs.filter(([s,b])=>!s.answerCorrect && b.answerCorrect).length}:null;
    return {arm,paired:pairs.length,answer,gains:pairs.filter(([s,b])=>s.correct && !b.correct).length,
      losses:pairs.filter(([s,b])=>!s.correct && b.correct).length,input:delta("inputTokens"),
      output:delta("outputTokens"),reasoning:delta("reasoningTokens")};
  });
  return {mode:report.mode,suite:report.suite==="transfer"?"transfer":"original",correct:selected.filter(s=>s.correct).length,
    answerCorrect:values && comparisons?selected.filter(s=>s.answerCorrect).length:null,comparisons};
}

function sourceStudy(parent) {
  const box=card(parent,"Matched source diagnostic","Open an Odyssey interop-v1 JSON file locally. The file stays in this browser. Scores are self-reported and separate from mission records.");
  const file=el("input"), result=el("div");
  file.type="file";
  file.accept=".json";
  file.setAttribute("aria-label","Source diagnostic report");
  file.onchange=async()=>{
    result.replaceChildren();
    const item=file.files?.[0];
    if(!item) return;
    try {
      if(item.size>512*1024) throw Error();
      const study=compareSourceStudy(JSON.parse(await item.text()));
      if(file.files?.[0]!==item) return;
      if(!study.comparisons) return result.append(note("Dry run · no model answers."));
      result.append(el("strong",study.mode+" · "+study.suite+" · "+study.correct+"/16 correct with selection (strict)"+
        (study.answerCorrect===null?"":" · "+study.answerCorrect+"/16 by value")+" · 8 cases repeated twice"));
      for(const row of study.comparisons) result.append(note("Selected vs "+row.arm+" · "+row.gains+" gains · "+
        row.losses+" losses (strict)"+(row.answer?" · "+row.answer.gains+" gains · "+row.answer.losses+" losses by value":"")+
        " · token change · "+tokens(row)));
    } catch { result.replaceChildren(note("Choose a complete interop-v1 report up to 512 KiB.")); }
  };
  box.append(file,result);
}
