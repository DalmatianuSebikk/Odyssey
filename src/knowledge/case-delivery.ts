import { hashCanonicalValue } from "../contracts/canonical.ts";
import { CaseError, deliveryFields, tracks, type CaseData, type Delivery } from "../contracts/professional.ts";
import type { MissionSnapshot } from "./mission-dependencies.ts";

export function timelineSources(s: MissionSnapshot) {
  return s.packages.active.filter(p => p.format === "event-v1").map(({digest,id,signer,domain,rows}) =>
    ({digest,packageId:id,signer,domain,count:rows.length}));
}

export function projectTimeline(s: MissionSnapshot, pin: NonNullable<CaseData["timeline"]>) {
  const pack = s.packages.active.find(p => p.digest === pin.digest && p.format === "event-v1");
  if (!pack) return null;
  const ordered = pack.rows.map(({event,id,locator}) => ({...event!,id,locator}))
    .sort((a,b) => a.utc < b.utc ? -1 : a.utc > b.utc ? 1 : a.id < b.id ? -1 : 1);
  const links = new Map<string,{actor:string; subject:string; relation:string; citations:string[]}>();
  const entities = new Set<string>();
  const events = ordered.map((event,i) => {
    const {actor,subject,relation,locator} = event;
    entities.add(actor);
    entities.add(subject);
    const key = JSON.stringify([actor,relation,subject]);
    const link = links.get(key) ?? {actor,subject,relation,citations:[]};
    link.citations.push(locator);
    links.set(key,link);
    return {...event, interval: i ? Date.parse(event.utc) - Date.parse(ordered[i-1]!.utc) : 0};
  });
  return {events, links:[...links.values()], entities:entities.size, longIntervals:events.filter(e => e.interval > 3600000).length};
}

export function parseDelivery(input: Record<string,unknown>): Delivery {
  const entries = Object.keys(deliveryFields).map(k => {
    const value = input[k];
    if (typeof value !== "string" || value.length > 180 || !/^[A-Za-z][A-Za-z0-9 ,.'()-]*$/.test(value) ||
        /[A-Za-z0-9]\.[A-Za-z0-9]|\b(password|secret|bearer|token|key|credential|private)\b|[A-Za-z0-9-]{25}/i.test(value))
      throw new CaseError("Use short, public wording without identifiers, addresses, markup or credentials.");
    return [k,value.trim().replace(/ +/g," ")];
  });
  return Object.fromEntries(entries) as Delivery;
}

function wrap(value:string) {
  const lines = [""];
  for (const word of value.split(" ")) {
    if (word.length > 53) throw new CaseError("Shorten long words in public wording.");
    const i = lines.length - 1;
    if (lines[i]!.length + word.length >= 53) lines.push(word);
    else lines[i] += (lines[i] ? " " : "") + word;
  }
  return lines;
}

// Intentionally no shared case prose. Only the six opt-in fields may contain author text.
export function clientPreview(data: CaseData, revision:number, timeline: ReturnType<typeof projectTimeline>) {
  const d = data.delivery;
  if (!d || (data.timeline && !timeline)) return null;
  const refs = [...data.evidence.map(e => ["Acquisition",e.runId,e.evidenceId,e.contentHash]),
    ...(data.finding ? [["Signed finding",data.finding.digest,data.finding.locator]] : []),
    ...(data.timeline ? [["Signed events",data.timeline.digest]] : []),
    ...(data.stixSource ? [["STIX record",data.stixSource.digest,data.stixSource.locator]] : [])];
  const lines = ["# " + tracks[data.track].label, "Revision " + revision + " / " + data.classification, "",
    "## Executive summary", ...wrap(d.executive), "", ...wrap("Scope - " + d.scope), "", ...wrap("Impact - " + d.impact),
    "", "## Technical assessment", ...wrap(d.analysis),
    ...(data.finding ? ["Recorded review stage - " + data.finding.stage] : []),
    ...(timeline ? ["Events " + timeline.events.length + ", entities " + timeline.entities + ", recorded links " + timeline.links.length,
      "Intervals over one hour " + timeline.longIntervals + ". Intervals alone do not prove data loss."] : []),
    "", "## Recommended action", ...wrap(d.action), "", ...wrap("Limits and follow-up - " + d.limits),
    "", "## Evidence references", ...refs.map((ref,i) => "E" + (i+1) + " " + ref[0] + " / " + hashCanonicalValue(ref).slice(7,23)),
    "", "Reviewed snapshot. Confirm current status before relying on this edition."];
  if (lines.length > 58) throw new CaseError("Reduce public text or evidence count for the single-page client report.");
  const markdown = lines.join("\n");
  return {markdown,digest:hashCanonicalValue({markdown,revision,refs})};
}
