import { clientPreview, parseDelivery, projectTimeline, timelineSources } from "./case-delivery.ts";
import { investigationState } from "./investigation.ts";
import { summaryPdf } from "../views/summary-pdf.ts";
import { randomUUID } from "node:crypto";
import { hashCanonicalValue } from "../contracts/index.ts";
import { deliveryFields, findingStages, type FindingRecord, type FindingStage, type CaseData, type CaseEvent, type Track, CaseError, tracks, classifications } from "../contracts/professional.ts";
import { missionDependencies, type MissionSnapshot } from "./mission-dependencies.ts";

function requireCase(ok: unknown, detail: string): asserts ok {
  if (!ok) throw new CaseError(detail);
}
function text(value: unknown, label: string, limit = 2048) {
  requireCase(typeof value === "string" && value.trim().length && value.length <= limit &&
    !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(value), "Check " + label + ".");
  return value.trim();
}
function object(value: unknown, allowed?: string[]) {
  requireCase(value && typeof value === "object" && !Array.isArray(value), "Expected case fields.");
  if (allowed) requireCase(Object.keys(value).every(k => allowed.includes(k)), "Unexpected case field.");
  return value as Record<string, unknown>;
}
function stixSources(source: MissionSnapshot) {
  return source.packages.active.filter(p => p.format === "stix").flatMap(p =>
    p.rows.map(r => ({ digest: p.digest, locator: r.locator, packageId: p.id, recordId: r.id })));
}
function findingSources(source: MissionSnapshot) {
  return source.packages.active.flatMap(pack => pack.rows.flatMap(row => row.details ? [{
    signer: pack.signer, packageId: pack.id, domain: pack.domain, digest: pack.digest, rowId: row.id, locator: row.locator,
    summary: row.summary, details: row.details,
  }] : []));
}

function parseFinding(source: MissionSnapshot, raw: unknown, at: string, last?: CaseEvent): FindingRecord {
  const input = object(raw, ["digest","rowId","stage","remediation"]);
  const selected = findingSources(source).find(row => row.digest === input.digest && row.rowId === input.rowId);
  requireCase(selected, "Choose an active reviewed finding.");
  const { packageId, domain, digest, rowId, locator, details } = selected;
  const { observation, observedAt, sourceDigest, tool, asset } = details;
  const prior = last?.data.finding;
  const stage = input.stage as FindingStage;
  requireCase(findingStages.includes(stage), "Unknown finding stage.");
  requireCase(!observedAt || Date.parse(observedAt) <= Date.parse(at), "Future observation.");
  const remediation = stage === "open" && !input.remediation ? "" : text(input.remediation, "remediation reference", 128);
  const alias = details.ruleId === null && details.originalId.startsWith("sarif:");
  requireCase(!alias || prior, "A SARIF retest must reference an existing SARIF case.");
  const family = details.ruleId !== null || alias ? "sarif" : "record";
  const identity = hashCanonicalValue([packageId, domain, selected.signer, tool, asset, family, rowId]);
  requireCase(!prior || prior.identity === identity, "Finding identity is fixed across revisions.");
  if (!prior) {
    requireCase(stage === "open" && observation === "detected", "Start with an observed finding.");
    requireCase(!source.caseEvents.some(e => e.data.finding?.identity === identity), "Finding already has a case.");
  }
  let retestOf: string | null = null;
  if (stage === "open" || stage === "retest-pending") {
    const recheck = prior?.stage === "inconclusive" && stage === "retest-pending" && digest === prior.digest;
    requireCase((observation === "detected" || recheck) && prior?.stage !== "fixed", "A new detection after closure requires recurrence review.");
  } else {
    const expected = stage === "fixed" ? "cleared" : stage === "inconclusive" ? "inconclusive" : "detected";
    requireCase(prior && last && observation === expected, "The observation does not support this stage.");
    if (prior.stage === stage && prior.digest === digest && prior.rowId === rowId && prior.remediation === remediation) {
      retestOf = prior.retestOf;
    } else {
      const expectedPrior = stage === "recurring" ? "fixed" : "retest-pending";
      // A rejected retest keeps its original approval pin. Never search backwards
      // for an arbitrary compatible stage or treat the rejection as an approval.
      const basis = last.action === "reject" && prior.retestOf
        ? source.caseEvents.find(e => e.caseId === last.caseId && e.eventId === prior.retestOf)
        : last;
      const approved = basis?.data.finding;
      const retry = expectedPrior === "retest-pending" && approved?.stage === "inconclusive";
      requireCase(basis && approved && approved.identity === identity &&
        (approved.stage === expectedPrior || retry) && basis.disposition === "retain" &&
        (basis.action === "approve" || basis.action === "handoff") && approved.remediation === remediation,
        "An approved prior stage with this remediation reference is required.");
      requireCase(sourceDigest !== approved.sourceDigest && observedAt && Date.parse(observedAt) > Date.parse(last.recordedAt) &&
        !source.caseEvents.some(e => e.caseId === last.caseId && e.data.finding?.sourceDigest === sourceDigest),
        "Use fresh, timestamped retest evidence after prior approval.");
      retestOf = basis.eventId;
    }
  }
  return { identity, packageId, domain, digest, rowId, locator, sourceDigest, tool, asset, observation, observedAt, stage, remediation, retestOf };
}

function parseData(source: MissionSnapshot, value: unknown, at: string, last?: CaseEvent): CaseData {
  const d = object(value, ["timeline","delivery","finding","reviewer","due","missing","track","classification","scope","owner","uncertainty","limitations","evidence","fields","resultId","stixSource"]);
  requireCase(typeof d.track === "string" && Object.hasOwn(tracks, d.track), "Select a case track.");
  const reviewer=d.reviewer===undefined?null:text(d.reviewer,"assigned reviewer",128);
  const due=d.due;
  requireCase(due===undefined || (typeof due==="string" && /^\d{4}-\d{2}-\d{2}$/.test(due) &&
    Number.isFinite(Date.parse(due)) && new Date(due).toISOString().slice(0,10)===due),"Invalid review date.");
  requireCase(d.missing===undefined || (Array.isArray(d.missing) && d.missing.length<=32),"List up to 32 missing records.");
  const missing=d.missing?.map(v=>text(v,"missing record",256))??[];
  const track = d.track as Track;
  const delivery = d.delivery == null ? null : parseDelivery(object(d.delivery,Object.keys(deliveryFields)));
  const prior = last?.data.timeline;
  let timeline: CaseData["timeline"];
  if (d.timeline != null) {
    const pin = object(d.timeline, ["digest"]);
    const selected = timelineSources(source).find(p => p.digest === pin.digest);
    requireCase(selected && ["incident","detection","assessment","assurance"].includes(track), "Choose a current signed event batch for an eligible case.");
    const {digest, packageId, signer, domain} = selected;
    const batch = source.packages.active.find(p => p.digest === digest);
    requireCase(batch?.rows.every(r => r.event && Date.parse(r.event.utc) <= Date.parse(at)), "Future event.");
    requireCase(!prior || (packageId === prior.packageId && signer === prior.signer && domain === prior.domain),
      "Event batch identity changed.");
    timeline = {digest, packageId, signer, domain};
  }
  requireCase(!prior || timeline, "Replace the event batch with its reviewed successor.");
  const finding = d.finding == null ? null : parseFinding(source, d.finding, at, last);
  requireCase(!timeline || !finding || timeline.domain === finding.domain, "Signed evidence domains differ.");
  requireCase(!last || !!last.data.finding === !!finding, "A finding link cannot be added or removed on revision.");
  requireCase(!finding || track === "assessment" || track === "assurance", "Use an assessment or assurance case for imported findings.");
  const classification = d.classification ?? "Unspecified";
  requireCase(typeof classification === "string" && (classification === "Unspecified" ||
    classifications[track].includes(classification)), "Unknown reporting classification.");
  if (finding) requireCase(classification === "Unspecified", "Finding stage replaces manual classification.");
  const labels = tracks[track].fields;
  const inputs = object(d.fields, Object.keys(labels));
  const fields = Object.fromEntries(Object.entries(labels).map(([k,label]) => [k, text(inputs[k], label)]));
  requireCase(Array.isArray(d.evidence) && (finding || timeline || d.evidence.length) && d.evidence.length <= 64, "Select 1 to 64 recorded acquisitions.");
  const seen = new Set<string>();
  const evidence = d.evidence.map(item => {
    const ref = object(item, ["evidenceId","runId","contentHash"]);
    const found = source.acquisitions.find(a => a.runId === ref.runId && a.evidenceId === ref.evidenceId && a.contentHash === ref.contentHash);
    const key = JSON.stringify([ref.runId,ref.evidenceId]);
    requireCase(found && !seen.has(key), "Duplicate, changed or out-of-scope evidence.");
    seen.add(key);
    return { runId: found.runId, evidenceId: found.evidenceId, contentHash: found.contentHash };
  });
  if (track === "intelligence" && (classification === "Corroborated" || fields.corroboration?.toLowerCase() === "independent")) {
    requireCase(classification === "Corroborated", "Choose the corroborated classification for an independent confirmation.");
    // Separate recorded origins are necessary. The operator still attests to actual independence.
    const inspect = missionDependencies(source, Date.parse(at));
    const origins = new Set<string>(), hashes = new Set<string>();
    requireCase(evidence.length >= 2, "Corroboration requires multiple acquisitions.");
    for (const e of evidence) {
      const row = source.acquisitions.find(a => a.runId === e.runId && a.evidenceId === e.evidenceId)!;
      const path = inspect(null, [{ evidenceId: e.evidenceId, contentHash: row.contentHash, locator: "" }], e.runId, null);
      requireCase(!path.requiresReview && !path.unresolved && path.independence !== "overlap", "Review dependencies before corroboration.");
      for (const id of path.evidenceIds) {
        const matches = source.acquisitions.filter(a => a.evidenceId === id);
        const origin = matches.find(a => a.runId === e.runId) ?? matches[0];
        requireCase(origin && !origins.has(origin.sourceId) && !hashes.has(origin.contentHash),
          "Corroboration requires distinct source and content histories.");
        origins.add(origin.sourceId);
        hashes.add(origin.contentHash);
      }
    }
  }
  const resultId = d.resultId == null ? null : text(d.resultId, "linked result", 256);
  if (resultId) {
    const result = source.results.find(r => r.resultId === resultId && r.status === "accepted");
    requireCase(result && evidence.some(e => e.runId === result.runId), "Select evidence from the linked result's run.");
  }
  let stixSource = null;
  if (d.stixSource != null) {
    const pin = object(d.stixSource, ["digest","locator"]);
    const row = stixSources(source).find(s => s.digest === pin.digest && s.locator === pin.locator);
    requireCase(track === "intelligence" && row, "Choose an active mission STIX record.");
    stixSource = { digest: row.digest, locator: row.locator };
  }
  return { track, classification, ...(timeline ? {timeline} : {}), ...(delivery ? {delivery} : {}), fields, evidence, resultId, stixSource, ...(finding ? { finding } : {}),
    ...(reviewer?{reviewer}:{}),...(due?{due}:{}),...(missing.length?{missing}:{}),scope: text(d.scope,"scope"),
    owner: text(d.owner,"receiving owner",128), uncertainty: text(d.uncertainty,"uncertainty"),
    limitations: text(d.limitations,"limitations") };
}

// Unrelated mission activity must not reopen an approved case. Only bind the records it uses.
function basis(s: MissionSnapshot, data: CaseData, at: string) {
  const linked = s.results.find(r => r.resultId === data.resultId);
  const refs = data.evidence.map(e => s.acquisitions.find(a => a.runId === e.runId && a.evidenceId === e.evidenceId) ?? null);
  const inspect = missionDependencies(s, Date.parse(at));
  const paths = data.evidence.map(e => inspect(null, [{ evidenceId:e.evidenceId, contentHash:e.contentHash, locator:"" }], e.runId, null));
  const ids = new Set([...data.evidence.map(e => e.evidenceId), ...paths.flatMap(path => path.evidenceIds)]);
  const sources = new Set(s.acquisitions.filter(a => ids.has(a.evidenceId)).map(a => a.sourceId));
  const related = s.acquisitions.filter(a => a.relationships.some(r => sources.has(r.targetSourceId)));
  const outcomes = s.ledger.filter(r => r.kind === "verified-outcome");
  const targets = new Set(outcomes.filter(o => o.evidenceRefs.some(e => ids.has(e.evidenceId))).map(o => o.targetId));
  const revisions = s.records.filter(r => r.kind === "assessment-revision");
  const hypotheses = new Set(revisions.filter(r => linked?.claimId && r.runId === linked.runId &&
    r.linkedClaimId === linked.claimId).map(r => r.hypothesisId));
  return hashCanonicalValue({
    ...(data.timeline ? {timelineActive: s.packages.active.some(p => p.digest === data.timeline!.digest && p.format === "event-v1")} : {}),
    ...(data.finding ? { findingActive: s.packages.active.some(p => p.digest === data.finding!.digest &&
      p.rows.some(r => r.id === data.finding!.rowId && r.details?.sourceDigest === data.finding!.sourceDigest)),
      provenance: s.caseEvents.filter(e => e.data.finding?.identity === data.finding!.identity).map(e => e.data.finding!.digest)
        .concat(data.finding.digest).filter((d,i,all) => all.indexOf(d) === i).map(d =>
          s.packages.packages.some(p => p.digest === d && p.verified && p.compatible && !p.revoked && p.review === "approve")) } : {}),
    refs, paths, related, linked: linked ?? null, held: linked ? s.heldRuns.includes(linked.runId) : false,
    decisions: s.decisions.filter(d => (linked && d.resultId === linked.resultId) || (d.hypothesisId && hypotheses.has(d.hypothesisId))),
    revisions: revisions.filter(r => hypotheses.has(r.hypothesisId)).map(r => r.revisionId),
    corrections: outcomes.filter(o => o.correction && targets.has(o.targetId)).map(o => o.outcomeId),
    active: !data.stixSource || stixSources(s).some(p => p.digest === data.stixSource!.digest && p.locator === data.stixSource!.locator),
  });
}

function redaction(data: CaseData, revision: number) {
  return ["# Reviewed case", "", "## " + tracks[data.track].label, "",
    "Report revision " + revision, "Operator classification - " + data.classification, "Evidence acquisitions " + data.evidence.length,
    ...(data.finding ? ["Recorded finding stage - " + data.finding.stage, "Signed observation linked. Check current review status."] : []),
    ...(data.timeline ? ["Signed event batch linked. Check current status."] : []),
    "## Review checklist", "",
    ...Object.values(tracks[data.track].fields).map(label => "- " + label + " recorded"), "",
    "## Handoff", "",
    "Scope, uncertainty and limitations documented.", "Receiving owner assigned.",
    "Reviewer decision recorded at issue.", "",
    "Redacted receipt. All case text, names, raw artifacts and identifiers omitted.",
    "Check current status before relying on an archived revision.", ""].join("\n");
}

// Only a handling recommendation leaves the local record. Identities are fresh per archive.
function stixReceipt(at: string, classification: string) {
  const timestamp = new Date(at).toISOString();
  return JSON.stringify({ type: "bundle", id: "bundle--" + randomUUID(), objects: [{
    type: "course-of-action", spec_version: "2.1", id: "course-of-action--" + randomUUID(),
    created: timestamp, modified: timestamp, description: "Recorded source status - " + classification,
    name: "Review source confidence and corroboration before reuse",
  }] }, null, 2);
}

export function projectCases(source: MissionSnapshot) {
  const groups = new Map<string, CaseEvent[]>();
  for (const event of source.caseEvents ?? []) {
    const history = groups.get(event.caseId) ?? [];
    const { eventId, ...body } = event;
    requireCase(event.missionId === source.mission.missionId && hashCanonicalValue(body) === eventId &&
      event.previous === (history.at(-1)?.eventId ?? null), "Case history verification failed.");
    history.push(event);
    groups.set(event.caseId, history);
  }
  const review=investigationState(source.investigations??[],[...groups.values()].map(history=>history.at(-1)!));
  return [...groups.values()].map(history => {
    const head = history.at(-1)!;
    const stale = head.basis !== basis(source, head.data, head.recordedAt);
    const gaps=review.checks.filter(r=>r.caseId===head.caseId && r.current!=="supported");
    const status = stale || gaps.length>0 || head.action === "correct" ? "reopened" : head.action === "handoff" ? "closed" :
      head.action === "approve" ? "approved" : head.action === "reject" ? "changes requested" : "draft";
    const finding = head.data.finding;
    const findingHold = !!finding && (head.disposition !== "retain" || !["approved","closed"].includes(status) ||
      ["fixed","inconclusive","retest-pending"].includes(finding.stage));
    const timeline = head.data.timeline ? projectTimeline(source,head.data.timeline) : null;
    const timelineHold = !!head.data.timeline && (!timeline || head.disposition !== "retain" || !["approved","closed"].includes(status));
    const hold = timelineHold || findingHold || stale || gaps.length>0 || !!head.data.missing?.length || head.disposition === "withhold";
    return { head, status, hold, stale, history, gaps, timeline, client:clientPreview(head.data,head.revision,timeline), preview: redaction(head.data,head.revision) };
  });
}

export function caseWorkspace(source: MissionSnapshot) {
  return { missionId: source.mission.missionId, snapshotId: source.snapshotId, tracks, classifications,
    deliveryFields, timelineSources: timelineSources(source), findingStages, findingSources: findingSources(source), stixSources: stixSources(source), cases: projectCases(source) };
}

export function caseEvent(s: MissionSnapshot, input: Record<string,unknown>, at: string): CaseEvent {
  const { action } = input;
  requireCase(action === "open" || action === "revise" || action === "correct" || action === "approve" ||
    action === "reject" || action === "handoff", "Unknown case action.");
  const editing = action === "open" || action === "revise" || action === "correct";
  object(input, ["action","snapshotId","caseId","actor","reason",...(editing ? ["data"] : []),
    ...(action === "approve" ? ["reviewed","disposition","clientDigest"] : [])]);
  const caseId = text(input.caseId,"case identifier",80);
  requireCase(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(caseId), "Use letters, digits, dot, underscore and dash in the case ID.");
  const actor = text(input.actor,"actor",128), reason = text(input.reason,"decision reason");
  const row = projectCases(s).find(c => c.head.caseId === caseId);
  const last = row?.head;
  requireCase(action === "open" ? !last : !!last, "Case already exists or could not be found.");
  const data = editing ? parseData(s,input.data, at, last) : last!.data;
  requireCase(!last || (data.track === last.data.track && data.resultId === last.data.resultId),
    "Track and linked result are fixed for the lifetime of a case.");
  if (action === "revise") requireCase(row?.status === "draft" || row?.status === "changes requested" ||
    (row?.status === "reopened" && !row.stale), "Use a correction to reopen this case.");
  if (action === "correct") requireCase(row?.stale || row?.status === "closed" || row?.status === "approved",
    "Corrections apply to reviewed cases or changed sources.");
  if (data.finding) {
    const history = row?.history ?? [];
    requireCase(history.every(e => s.packages.packages.some(p => p.digest === e.data.finding?.digest &&
      p.verified && p.compatible && !p.revoked && p.review === "approve")), "A prior signed finding is no longer trusted.");
  }
  if (action==="approve" && input.disposition==="retain")
    requireCase(!row?.gaps.length && !data.missing?.length,"Resolve outstanding evidence checks before accepting this case.");
  if (action === "reject" || action === "approve") {
    requireCase(row && !row.stale && (row.status === "draft" || row.status === "reopened"), "Review the latest revision first.");
    requireCase(!data.reviewer || actor.toLowerCase()===data.reviewer.toLowerCase(),"Use the assigned reviewer.");
    requireCase(actor.toLowerCase() !== last!.author.toLowerCase(), "Use a different reviewer from the revision author.");
  }
  if (action === "handoff") requireCase(row?.status === "approved" && actor === data.owner, "Only the named receiving owner can acknowledge an approved revision.");
  if(editing) requireCase(data.reviewer?.toLowerCase()!==actor.toLowerCase(),"Assign a reviewer other than the author.");
  const revision = (last?.revision ?? 0) + (editing ? 1 : 0);
  const client = data.delivery ? clientPreview(data,revision,data.timeline ? projectTimeline(s,data.timeline) : null) : null;
  let disposition = last?.disposition ?? null;
  let archive = null;
  if (action === "correct" || action === "reject") disposition = "withhold" as const;
  if (action === "approve") {
    requireCase(input.reviewed === true && (input.disposition === "retain" || input.disposition === "withhold"),
      "Inspect the redacted preview and choose a disposition.");
    disposition = input.disposition;
    const markdown = redaction(data, revision);
    const issue = disposition === "retain" && client;
    requireCase(issue ? input.clientDigest === issue.digest : input.clientDigest === undefined,
      "Check the exact customer report before release.");
    archive = { ...(issue ? {clientMarkdown:issue.markdown,clientPdf:summaryPdf(issue.markdown)} : {}), markdown, pdf: summaryPdf(markdown), stix: data.track === "intelligence" ? stixReceipt(at, data.classification) : null };
  }
  const body: Omit<CaseEvent,"eventId"> = { missionId: s.mission.missionId, caseId, action, actor, reason, data,
    author: editing ? actor : last!.author, previous: last?.eventId ?? null, revision, recordedAt: at,
    basis: basis(s,data,at), disposition, archive };
  return { ...body, eventId: hashCanonicalValue(body) };
}
