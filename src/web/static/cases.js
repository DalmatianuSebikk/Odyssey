// Case prose is fetched only on explicit inspection. Never add it to the conversation.
function node(tag, value, cls) {
  const item = document.createElement(tag);
  if (value != null) item.textContent = value;
  if (cls) item.className = cls;
  return item;
}
const note = message => node("p", message, "muted-note");
function action(name, fn, primary = false) {
  const item = node("button", name, primary ? "btn btn-primary" : "btn btn-ghost");
  item.type = "button";
  item.onclick = fn;
  return item;
}
function control(parent, title, input) {
  const label = node("label", title);
  input.setAttribute("aria-label", title);
  label.append(input);
  parent.append(label);
  return input;
}
function select(parent, title, options, value) {
  const input = node("select", null, "select-control");
  for (const [id,label] of options) input.append(new Option(label,id));
  if (value != null) input.value = value;
  return control(parent, title, input);
}
function field(parent, title, value = "", limit = 2048) {
  const item = node(limit > 128 ? "textarea" : "input");
  item.maxLength = limit;
  item.value = value;
  if (limit > 128) item.rows = 2;
  return control(parent,title,item);
}
function checkbox(parent, label, checked = false) {
  const input = node("input");
  input.type = "checkbox";
  input.checked = checked;
  input.setAttribute("aria-label",label);
  const caption = node("label");
  caption.append(input, " " + label);
  parent.append(caption);
  return input;
}

function editFields(parent, desk, w, existing) {
  const names = Object.entries(desk.tracks).map(([id,t]) => [id, t.label]);
  const track = select(parent,"Case track",names,existing?.track);
  track.disabled = Boolean(existing);
  const scope = field(parent,"Case scope",existing?.scope);
  const owner = field(parent,"Receiving owner",existing?.owner,128);
  const reviewer=field(parent,"Assigned reviewer",existing?.reviewer??"",128);
  const due=field(parent,"Review due",existing?.due??"",10);
  due.type="date";
  const missing=field(parent,"Missing records · one per line",existing?.missing?.join("\n")??"",8192);
  parent.append(note("Missing records block retention and linked reuse. The due date is visible in the sanitized handoff."));
  const uncertainty = field(parent,"Uncertainty",existing?.uncertainty);
  const limitations = field(parent,"Limitations",existing?.limitations);
  const results = w.runs.filter(r => r.resultId).map(r =>
    [r.resultId, r.questionId + " · " + r.runId + (r.withheld ? " · Withheld" : "")]);
  const result = select(parent,"Linked result",[["","No linked result"], ...results],existing?.resultId);
  result.disabled = Boolean(existing);
  parent.append(note("A review hold suppresses reuse of a linked result. The link stays fixed for this case."));
  const register = node("fieldset", null, "case-evidence");
  register.append(node("legend","Evidence register"));
  if (!w.evidence.length) register.append(note("Select signed findings, a signed event batch or recorded acquisitions."));
  const refs = w.evidence.map(({runId,evidenceId,sourceId,contentHash}) => {
    const checked = existing?.evidence.some(e => e.runId === runId && e.evidenceId === evidenceId);
    const input = checkbox(register, sourceId + " · " + runId + " · " + evidenceId + " · " + contentHash, checked);
    return { input, ref: {runId,evidenceId,contentHash} };
  });
  const special = node("div");
  parent.append(register,special);
  const deliver = checkbox(parent,"Prepare customer report",!!existing?.delivery);
  const publicFields = node("fieldset");
  publicFields.append(node("legend","Customer wording"),note("These six fields appear in full. Use public text only. Omit names, addresses, identifiers and secrets. Each field accepts up to 180 simple English characters."));
  const wording = Object.entries(desk.deliveryFields).map(([k,label]) => [k,field(publicFields,label,existing?.delivery?.[k],180)]);
  parent.append(publicFields);
  deliver.onchange = () => { publicFields.hidden = !deliver.checked; };
  deliver.onchange();
  let entries, pin, classification, readFinding, timeline;
  function findingFields() {
    const prior = existing?.finding;
    const available = desk.findingSources ?? [];
    if (!["assessment","assurance"].includes(track.value) || (existing && !prior) || (!available.length && !prior)) return;
    const previous = available.findIndex(r => r.rowId === prior?.rowId && r.digest === prior.digest);
    const list = select(special, "Signed finding", [["",prior ? "Select current evidence" : "No imported finding"],
      ...available.map((r,i) => [String(i),r.packageId+" · "+r.details.originalId+" · "+r.details.asset+" · "+r.locator])],
      previous < 0 ? "" : String(previous));
    const details = node("div");
    special.append(details);
    const info = node("pre");
    details.append(info);
    const stage = select(details, "Finding stage", desk.findingStages.map(k => [k,k]), prior?.stage ?? "open");
    stage.disabled = !prior;
    const remediation = field(details, "Remediation reference", prior?.remediation ?? "", 128);
    details.append(note("Approve retest-pending before recording a later signed retest. Missing findings never confirm a fix. Fixed and inconclusive evidence withhold the original result."));
    function refresh() {
      const row = list.value ? available[Number(list.value)] : null;
      details.hidden = !row;
      classification.disabled = !!row;
      if (row) classification.value = "Unspecified";
      info.textContent = row ? JSON.stringify(row, null, 2) : "";
    }
    list.onchange = refresh;
    refresh();
    readFinding = () => {
      if (!list.value && prior) throw Error("Select the active replacement observation. The original link cannot be dropped.");
      const row = list.value ? available[Number(list.value)] : null;
      return row ? { digest:row.digest, rowId:row.rowId, stage:stage.value, remediation:remediation.value } : undefined;
    };
  }
  function showTrack() {
    special.replaceChildren();
    classification = select(special, "Reporting classification", ["Unspecified", ...desk.classifications[track.value]]
      .map(label => [label,label]), existing?.classification);
    special.append(note("This classification appears on the redacted receipt. Case notes stay local."));
    entries = Object.entries(desk.tracks[track.value].fields).map(([key,title]) =>
      [key,field(special,title,existing?.fields[key])]);
    pin = null;
    readFinding = null;
    findingFields();
    timeline = null;
    if (["incident","assessment","assurance","detection"].includes(track.value) && (desk.timelineSources.length || existing?.timeline)) {
      timeline = select(special,"Signed event batch",[["",existing?.timeline ? "Choose current version" : "No event batch"],
        ...desk.timelineSources.map(s => [s.digest,s.packageId + " / " + s.signer + " / " + s.count + " events / " + s.digest])],existing?.timeline?.digest);
    }
    if (track.value === "intelligence") {
      const current = desk.stixSources.findIndex(p => p.digest === existing?.stixSource?.digest &&
        p.locator === existing.stixSource.locator);
      pin = select(special,"STIX reference",[["","No pinned STIX record"], ...desk.stixSources.map((p,i) =>
        [String(i),p.packageId + " · " + p.recordId + " · " + p.locator])], current < 0 ? "" : String(current));
      if (existing?.stixSource && current < 0) special.append(note("Previous STIX pin is inactive. Recheck the source."));
    }
  }
  track.onchange = showTrack;
  showTrack();
  return () => {
    const linked = pin?.value ? desk.stixSources[Number(pin.value)] : null;
    return {timeline:timeline?.value ? {digest:timeline.value} : undefined,
      delivery:deliver.checked ? Object.fromEntries(wording.map(([k,input]) => [k,input.value])) : undefined,
      finding:readFinding?.(),reviewer:reviewer.value.trim()||undefined,due:due.value||undefined,
      missing:missing.value.split("\n").map(v=>v.trim()).filter(Boolean),track:track.value, classification:classification.value, scope:scope.value, owner:owner.value, uncertainty:uncertainty.value,
      limitations:limitations.value, resultId:result.value || null, evidence:refs.filter(r => r.input.checked).map(r => r.ref),
      fields:Object.fromEntries(entries.map(([name,input]) => [name,input.value])),
      stixSource:linked ? { digest:linked.digest, locator:linked.locator } : null };
  };
}

export {node, note, action, select, checkbox, field};
export function archivePanel(parent, row, event, api, path, snapshotId, typeName="case") {
  const historical = row.head.revision !== event.revision || !["approved","closed"].includes(row.status);
  const box = node("details");
  box.append(node("summary", "Revision " + event.revision + (historical ? " · historical receipt" : " · current receipt")));
  if (historical) box.append(node("p","Historical edition. A later correction or source change affects this record.","desk-warning"));
  box.append(node("pre",event.archive.markdown));
  if (event.archive.clientMarkdown) box.append(node("h4","Customer report"),node("pre",event.archive.clientMarkdown));
  if (event.archive.stix) box.append(note("STIX handling recommendation includes fresh identifiers and issue time."), node("pre",event.archive.stix));
  const checked = checkbox(box,historical ? "I reviewed this historical edition" : "I reviewed this edition");
  const status = note("");
  status.setAttribute("role","status");
  const downloads = [];
  for (const [format,label,suffix,type] of [
    ["clientMarkdown","customer Markdown","md","text/markdown"],["clientPdf","customer PDF","pdf","application/pdf"],
    ["markdown","Markdown","md","text/markdown"],["pdf","PDF","pdf","application/pdf"],["stix","STIX","json","application/stix+json"],
  ]) {
    const pdf = format === "pdf" || format === "clientPdf";
    if (pdf ? !event.archive[format+"Digest"] : !event.archive[format]) continue;
    const button = action("Download " + typeName + " " + label,async () => {
      if (!checked.checked) return;
      button.disabled = true;
      try {
        const response = await api(path + "/export", { method:"POST", body:JSON.stringify({
          snapshotId, eventId:event.eventId, format, reviewed:true, historical,
        }) });
        if (!checked.checked || !box.isConnected || !box.closest("dialog")?.open) return;
        if (response.eventId !== event.eventId || response.format !== format || response.historical !== historical)
          throw Error("Receipt changed. Refresh first.");
        if (pdf) {
          const hash = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(response.content));
          const digest = "sha256:" + Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2,"0")).join("");
          if (digest !== event.archive[format+"Digest"]) throw Error("PDF changed. Refresh first.");
          if (!checked.checked || !box.isConnected || !box.closest("dialog")?.open) return;
        } else if (response.content !== event.archive[format]) throw Error("Receipt changed. Refresh first.");
        const link = node("a");
        link.href = URL.createObjectURL(new Blob([response.content],{type}));
        link.download = (historical ? "historical-" : "") + (format.startsWith("client") ? "customer-" : "") + typeName + "-r" + event.revision + "." + suffix;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href),5000);
        status.textContent = "Local download requested.";
      } catch (error) { status.textContent = error.message; }
      finally { button.disabled = !checked.checked; }
    });
    button.disabled = true;
    downloads.push(button);
    box.append(button);
  }
  checked.onchange = () => { for (const b of downloads) b.disabled = !checked.checked; };
  box.append(status);
  parent.append(box);
}

function showRecord(parent, event, desk) {
  const d = event.data;
  const fields = node("dl",null,"case-facts");
  const pair = (key,value) => fields.append(node("dt",key),node("dd",value));
  pair("Classification",d.classification);
  pair("Scope",d.scope);
  pair("Assigned reviewer",d.reviewer??"Unassigned");
  pair("Review due",d.due??"No date");
  if(d.missing?.length) pair("Missing records",d.missing.join(" · "));
  pair("Receiving owner",d.owner);
  pair("Uncertainty",d.uncertainty);
  pair("Limitations",d.limitations);
  for (const [k,v] of Object.entries(d.fields)) pair(desk.tracks[d.track].fields[k],v);
  if (d.finding) {
    const f = d.finding;
    pair("Finding stage",f.stage);
    pair("Stable identity",f.identity);
    pair("Signed observation",f.observation+" · "+(f.observedAt ?? "No observation time"));
    pair("Evidence",f.packageId+" · "+f.locator+" · "+f.sourceDigest);
    pair("Remediation reference",f.remediation || "Unassigned");
    if (f.retestOf) pair("Prior review",f.retestOf);
    const source = desk.findingSources.find(s => s.digest === f.digest && s.rowId === f.rowId);
    if (source) pair("Current signed record",JSON.stringify(source,null,2));
    else pair("Source status","Historical or inactive. Inspect the signed package history.");
  }
  if (d.timeline) {
    const {packageId,signer,domain,digest} = d.timeline;
    pair("Event source",[packageId,signer,domain,digest].join(" · "));
  }
  if (d.delivery) for (const [k,v] of Object.entries(d.delivery)) pair(desk.deliveryFields[k],v);
  if (d.resultId) pair("Linked result",d.resultId);
  if (d.stixSource) pair("STIX source",d.stixSource.digest + " · " + d.stixSource.locator);
  for (const e of d.evidence) pair("Acquisition",e.evidenceId + " · " + e.runId + " · " + e.contentHash);
  parent.append(fields);
}

// A saved correction or reviewer request is already in the private case record.
// Show one short cue per event per drawer. No polling, text analysis or new reads.
const seenReviews=new WeakMap();
function reviewSignal(parent,head){
  const dialog=parent.closest("dialog");
  if(!dialog || !["correct","reject"].includes(head.action)) return;
  const seen=seenReviews.get(dialog)??new Set();
  seenReviews.set(dialog,seen);
  const banner=node("div",null,"review-signal");
  banner.setAttribute("role","status");
  const lamp=node("span",null,"review-light");
  lamp.setAttribute("aria-hidden","true");
  const reason=head.action==="correct"?"A correction reopened this case.":"The reviewer requested changes.";
  banner.append(lamp,node("span","Review requested · "+reason));
  parent.append(banner);
  if(!seen.has(head.eventId) && !document.hidden && !document.querySelector(".app-shell.lens-paused") &&
      matchMedia("(prefers-reduced-motion: no-preference)").matches){
    lamp.classList.add("flare");
    lamp.onanimationcancel=lamp.onanimationend=()=>lamp.classList.remove("flare");
  }
  seen.add(head.eventId);
}

export async function renderCases(parent, w, api, selected, reload, openChanges) {
  const path = "/api/missions/" + encodeURIComponent(w.missionId) + "/cases";
  const panel = node("section",null,"desk-card case-panel");
  panel.append(note("Loading local records…"));
  parent.append(panel);
  let desk;
  try {
    desk = (await api(path)).desk;
    if (!panel.isConnected) return;
    if (desk.missionId !== w.missionId || desk.snapshotId !== w.missionSnapshot) throw Error("Mission changed. Refresh first.");
  } catch (e) { panel.replaceChildren(note(e.message)); return; }
  panel.replaceChildren(note("Private local records for completed work. Sign-off documents an operator decision. It grants no permissions and sends nothing externally."));
  const picker = select(panel,"Case record",[["","New case"],...desk.cases.map(c =>
    [c.head.caseId,c.head.caseId + " · " + desk.tracks[c.head.data.track].label + " · " + (c.head.data.finding?.stage ? c.head.data.finding.stage+" · " : "") + c.status])],
    selected || desk.cases.at(-1)?.head.caseId || "");
  const content = node("div");
  panel.append(content);
  function show(mode) {
    content.replaceChildren();
    const row = desk.cases.find(c => c.head.caseId === picker.value);
    const head = row?.head;
    if (head) {
      content.append(node("h3","Revision " + head.revision + " · " + row.status));
      if(!mode) reviewSignal(content,head);
      const prior=row.history.findLast(e=>e.revision<head.revision);
      if(prior) {
        const changes=node("details");
        changes.append(node("summary","Changes since revision "+prior.revision),
          note(head.data.resultId?"Affected finding · "+head.data.resultId:"No linked finding"));
        const values=e=>({...e.data,fields:undefined,...e.data.fields});
        const before=values(prior), after=values(head);
        for (const key of new Set([...Object.keys(before),...Object.keys(after)])) {
          if (JSON.stringify(before[key]) !== JSON.stringify(after[key]))
            changes.append(node("strong",key),node("pre",(JSON.stringify(before[key]) ?? "Absent")+" → "+(JSON.stringify(after[key]) ?? "Removed")));
        }
        content.append(changes);
      }
      if (head.data.resultId && openChanges) content.append(action("Review affected sections",openChanges));
      if (row.stale) content.append(note("Linked records changed. Recheck the evidence and file a correction."));
      if (row.hold && head.data.resultId) content.append(note("Linked result is on hold."));
    }
    const id = head ? null : field(content,"Case ID","",80);
    const read = !row || mode ? editFields(content,desk,w,head?.data) : null;
    if (head && !mode) {
      showRecord(content,head,desk);
      if (head.data.timeline) {
        content.append(node("h3","Signed event timeline"),note(head.data.timeline.packageId + " / " + head.data.timeline.digest));
        if (row.timeline) showTimeline(content,row.timeline);
        else content.append(note("Batch inactive. Select a current source before review."));
      }
    }
    const actor = field(content,"Recorded by","",128);
    const reason = field(content,"Action reason");
    const status = note("");
    status.setAttribute("role","status");
    let pending = false;
    function submit(label, kind, extra = () => ({})) {
      const b = action(label,async () => {
        if (pending) return;
        pending = true;
        picker.disabled = true;
        b.disabled = true;
        try {
          const caseId = head?.caseId ?? id.value.trim();
          await api(path, { method:"POST", body:JSON.stringify({ caseId, snapshotId:desk.snapshotId,
            action:kind, actor:actor.value, reason:reason.value, ...extra() }) });
          if (panel.isConnected) await reload(caseId);
        } catch (error) {
          status.textContent = error.message;
          status.scrollIntoView({ block:"nearest" });
        } finally { pending = false; picker.disabled = b.disabled = false; }
      },kind !== "reject");
      content.append(b);
      return b;
    }
    if (read) {
      submit(!row ? "Save case" : mode === "correct" ? "Reopen with correction" : "Save revision", mode || "open", () => ({data:read()}));
      if (row) content.append(action("Cancel changes", () => show()));
    } else {
      const correction = row.stale || ["closed","approved"].includes(row.status);
      content.append(action(correction ? "Edit correction" : "Edit revision",() => show(correction ? "correct" : "revise")));
      if (row.status === "approved") submit("Acknowledge handoff","handoff");
      if (!row.stale && ["draft","reopened"].includes(row.status)) {
        content.append(note("Review the current revision by " + head.author + " and the receipt below."),node("pre",row.preview));
        const decision = select(content,"Review disposition",[["withhold","Withhold linked result"],["retain",head.data.finding ? "Accept reviewed observation" : "Clear this case hold"]]);
        const checked = checkbox(content,"I reviewed this revision and its redacted receipt");
        let release;
        if (row.client) {
          content.append(node("h3","Customer preview"),note("Check every field for private information. Retention archives this exact wording."),
            node("pre",row.client.markdown));
          release = checkbox(content,"I approve this customer report");
        }
        const approve = submit("Approve revision","approve",() => ({reviewed:checked.checked,disposition:decision.value,
          clientDigest:decision.value === "retain" && release?.checked ? row.client.digest : undefined}));
        approve.disabled = true;
        checked.onchange = decision.onchange = () => {
          approve.disabled = !checked.checked || (decision.value === "retain" && release && !release.checked);
        };
        if (release) release.onchange = checked.onchange;
        submit("Request changes","reject");
      }
    }
    content.append(status);
    if (!row) return;
    content.append(node("h3","Handoff archive"));
    const editions = row.history.filter(e => e.archive).reverse();
    if (!editions.length) content.append(note("Awaiting the first approved revision."));
    for (const e of editions) archivePanel(content,row,e,api,path,desk.snapshotId);
    content.append(node("h3","Case timeline"));
    for (const e of [...row.history].reverse()) {
      const details = node("details");
      details.append(node("summary", e.recordedAt + " · " + e.action + " · r" + e.revision),
        note(e.actor + " · " + e.reason), note(e.eventId));
      if (e.disposition) details.append(note("Disposition · " + e.disposition));
      details.ontoggle = () => { if (details.open && !details.querySelector("dl")) showRecord(details,e,desk); };
      content.append(details);
    }
  }
  picker.onchange = () => show();
  show();
}

function showTimeline(parent,t) {
  parent.append(note("Entities " + t.entities + " · Recorded links " + t.links.length + " · Intervals over one hour " + t.longIntervals +
    ". Intervals alone do not establish missing data."));
  const names = [...new Set(t.events.flatMap(e => [e.actor,e.subject]))].sort();
  const focus = select(parent,"Filter by entity",[["","All entities"],...names.map(n=>[n,n])]);
  const events = node("pre"), links = node("pre");
  parent.append(node("h4","Chronology in UTC"),events,node("h4","Recorded relationships"),links);
  focus.onchange = () => {
    const matches = e => !focus.value || e.actor === focus.value || e.subject === focus.value;
    events.textContent = t.events.filter(matches).map(e => [e.utc,e.id,e.actor,e.relation,e.subject,e.locator,
      "original " + e.at,e.interval > 3600000 ? "over one hour since previous event in batch" : ""].join(" ")).join("\n");
    links.textContent = t.links.filter(matches).map(e => e.actor + " " + e.relation + " " + e.subject +
      " · source rows " + e.citations.join(", ")).join("\n");
  };
  focus.onchange();
}
