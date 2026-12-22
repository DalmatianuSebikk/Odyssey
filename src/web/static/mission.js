// Local-only chat command. The UI renders the result with textContent.
export function isMissionCommand(text) {
  return /^\/mission(?:\s|$)/i.test(text);
}

function formatBrief(brief) {
  const lines = [
    brief.objective || "No objective recorded.",
    brief.evidenceCount + " evidence records · " + brief.observations.length + " observations",
    "", "Assessments",
  ];
  if (!brief.assessments.length) lines.push("No hypotheses recorded.");
  for (const item of brief.assessments) {
    lines.push("", item.statement, item.hypothesisId + " · revision " + item.revisionNumber + " · " + item.state);
    if (item.dependency?.invalidatedBy.length) lines.push("Changed sources · " + item.dependency.invalidatedBy.join(", "));
    if (item.dependency) lines.push("Basis · " + item.basis + " · freshness " + item.dependency.freshness +
      " · source independence " + item.dependency.independence + " · decision " + (item.disposition ?? "pending"));
    if (item.reviewReasons.length) lines.push("Review — " + item.reviewReasons.join(", "));
    if (item.supersededBy.length) lines.push("Replaced by " + item.supersededBy.join(", "));
    if (item.supportingEvidenceIds.length) lines.push("For — " + item.supportingEvidenceIds.join(", "));
    if (item.contradictingEvidenceIds.length) lines.push("Against — " + item.contradictingEvidenceIds.join(", "));
    for (const gap of [...item.gaps, ...item.missingPrerequisites]) lines.push("Open — " + gap.description);
    for (const limit of item.limitations) lines.push("Limit — " + limit);
    for (const revision of item.history) {
      lines.push("  " + revision.revisionNumber + " · " + revision.state + " · " + revision.rationale);
    }
  }
  if (brief.observations.length) lines.push("", "Recorded observations");
  for (const obs of brief.observations) {
    lines.push(obs.observationId + " · " + obs.basis + (obs.synthetic ? " · synthetic" : "") + " — " + obs.statement);
    for (const ref of obs.evidenceRefs) lines.push("  " + ref.evidenceId + " · " + ref.locator);
    for (const limit of obs.limitations) lines.push("  Limit — " + limit);
  }
  if (brief.targets.length) lines.push("", "Outcome records");
  for (const target of brief.targets) {
    const status = target.ambiguous ? "ambiguous" : target.status ?? "unresolved";
    lines.push(target.targetId + " · " + target.event + " — " + status + (target.verification ? " · " + target.verification : ""));
    if (target.correction) lines.push("Correction — " + target.correction.reason);
  }
  if (brief.preview) {
    for (const result of brief.results) lines.push(result.status + " · " + result.resultId + " · " + (result.disposition ?? "pending") + " · " + result.runId + " · " + result.basis +
      (result.dependency.requiresReview ? " · review dependency" : "") + " — " + (result.withheld ? "Withheld for review" : result.statement ?? "No claim"));
    for (const point of brief.checkpoints) lines.push("Checkpoint · " + point.runId + " · " + point.stage + (point.resumable ? " · resumable" : ""));
    for (const d of brief.decisions) lines.push(d.disposition + " · " + d.operatorId + " · " + (d.revisionId ?? d.resultId) + " — " + d.reason);
    if (brief.page.totals.revisions > brief.page.limit) {
      lines.push("", "Revision archive");
      for (const r of brief.revisions) lines.push(r.hypothesisId + " · " + r.revisionNumber + " · " + r.state + " — " + r.rationale);
    }
    const m = brief.metrics;
    lines.push("", "Corrections · helpful " + m.helpful + " · harmful " + m.harmful + " · net " + m.net +
      " · excluded " + m.excluded + " · operator-declared " + m.operatorDeclared);
    lines.push("", "Next message preview · " + brief.preview.estimatedUnits + " estimated units · " +
      brief.preview.omittedCount + " omitted · no statements or outcomes attached");
    for (const row of brief.preview.selected) lines.push("Slot " + row.slot + " · " + (row.hypothesisId ?? row.resultId));
    for (const row of brief.preview.omitted) lines.push("Omitted · " + (row.hypothesisId ?? row.resultId) + " · " + row.reason);
    lines.push(brief.preview.text, "", "Page " + (1 + Math.floor(brief.page.offset / brief.page.limit)) +
      " · up to " + brief.page.limit + " rows per collection");
  }
  lines.push("", "Run /mission to refresh. Review flags do not change evidence states.");
  return lines.join("\n");
}

export async function showMissionBrief(state, text, apiFetch) {
  const missionId = state.activeConversationMissionId;
  const events = state.systemEvents;
  // Replace the previous snapshot, leaving unrelated system messages alone.
  const index = events.findIndex(item => item.missionBrief);
  if (index >= 0) events.splice(index, 1);
  const event = {
    missionBrief: true, component: "MONOLITH", title: "Mission brief · local only",
    detail: "Select a mission in the composer, then use /mission.", error: false,
  };
  events.push(event);
  if (text.toLowerCase() !== "/mission") {
    event.detail = "Use /mission without arguments. Select the mission in the composer.";
    return;
  }
  if (!missionId || missionId === "general") return;
  event.title = "Mission brief · " + missionId;
  event.detail = "Loading mission records…";
  try {
    const { brief } = await apiFetch("/api/missions/" + encodeURIComponent(missionId) + "/brief");
    if (state.activeConversationMissionId !== missionId || state.systemEvents !== events || !events.includes(event)) return;
    if (brief.missionId !== missionId) throw new Error("Scope mismatch");
    event.detail = formatBrief(brief);
    event.brief = brief;
  } catch {
    event.error = true;
    event.detail = "Unable to read this mission. Check the selection and local session, then retry /mission.";
  }
}

export function consumeHandoff(state) {
  const event = state.systemEvents.find(item => item.missionBrief && item.approved);
  if (!event || event.pending) return undefined;
  event.approved = false;
  if (event.brief?.missionId !== state.activeConversationMissionId) return undefined;
  return { approved: true, digest: event.brief.preview.digest };
}

export function addMissionControls(container, event, state, apiFetch, refresh) {
  const brief = event.brief;
  if (!brief?.preview || state.streaming || brief.missionId !== state.activeConversationMissionId) return;
  const path = "/api/missions/" + encodeURIComponent(brief.missionId);
  const current = () => state.systemEvents.includes(event) && state.activeConversationMissionId === brief.missionId;
  const button = (text, run) => {
    const node = document.createElement("button");
    node.type = "button";
    node.className = "btn btn-ghost";
    node.textContent = text;
    node.addEventListener("click", async () => {
      if (!current() || state.streaming || event.pending) return;
      event.pending = true;
      node.disabled = true;
      try { await run(); }
      catch (error) {
        event.approved = false;
        event.brief = null;
        event.error = true;
        event.detail = "Refresh /mission. " + (error instanceof Error ? error.message : "Request failed.");
      } finally {
        event.pending = false;
        if (current() && !state.streaming) refresh();
      }
    });
    container.appendChild(node);
  };
  const page = async offset => {
    event.approved = false;
    const query = "?offset=" + offset + "&limit=" + brief.page.limit + "&snapshot=" + encodeURIComponent(brief.snapshotId);
    const data = await apiFetch(path + "/brief" + query);
    if (!current() || data.brief.missionId !== brief.missionId || data.brief.snapshotId !== brief.snapshotId) {
      throw new Error("Mission changed.");
    }
    event.brief = data.brief;
    event.detail = formatBrief(data.brief);
  };
  if (brief.page.offset) button("Previous", () => page(Math.max(0, brief.page.offset - brief.page.limit)));
  if (brief.page.next !== null) button("Next", () => page(brief.page.next));
  if (brief.preview.selected.length || brief.preview.pendingFacts || brief.preview.findingCount || brief.preview.timelineCount) button(event.approved ? "Remove from next message" : "Attach preview to next message", () => {
    event.approved = !event.approved;
  });
  const choices = brief.assessments.filter(item => item.revisionId);
  const claims = brief.results.filter(item => item.status === "accepted");
  if (!choices.length && !claims.length) return;
  const field = (tag, name) => {
    const el = document.createElement(tag);
    el.setAttribute("aria-label", name);
    if (tag === "input") el.placeholder = name;
    container.appendChild(el);
    return el;
  };
  const select = (label, options) => {
    const el = field("select", label);
    for (const [value, text] of options) {
      const opt = document.createElement("option");
      opt.value = value;
      opt.textContent = text;
      el.appendChild(opt);
    }
    return el;
  };
  const revision = select("Revision or accepted claim", [
    ...choices.map(item => [item.revisionId, item.hypothesisId + " · r" + item.revisionNumber]),
    ...claims.map(item => [item.resultId, "Claim · " + item.resultId]),
  ]);
  const disposition = select("Disposition", [["reopen", "Reopen"], ["approve", "Approve"], ["reject", "Reject"]]);
  const reviewer = field("input", "Reviewer");
  const reason = field("input", "Reason for decision");
  const age = field("input", "Optional evidence age in days");
  age.type = "number";
  age.min = "1";
  const target = field("input", "Optional outcome target ID");
  button("Record decision", async () => {
    event.approved = false;
    await apiFetch(path + "/decisions", { method: "POST", body: JSON.stringify({
      snapshotId: brief.snapshotId, disposition: disposition.value,
      ...(claims.some(c => c.resultId === revision.value) ? { resultId: revision.value } : { revisionId: revision.value }),
      operatorId: reviewer.value, reason: reason.value, maxAgeDays: age.value ? Number(age.value) : null,
      targetId: target.value.trim() || null,
    }) });
    if (current()) await showMissionBrief(state, "/mission", apiFetch);
    if (!state.streaming && state.activeConversationMissionId === brief.missionId) refresh();
  });
}
