import { strictJson } from "../extensions/defensive-import.ts";
import { checkCveRecords } from "./cve-record-checks.ts";

export const investigationOperations = ["event-count", "earliest-event", "independent-sources", "controller-attribution", "unique-values", "cve-applicability"] as const;
export type InvestigationOperation = typeof investigationOperations[number];
export interface InvestigationDerivation { readonly answer: string; readonly sources: readonly string[] }
interface RecordInput { readonly id: string; readonly content: string }
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const exact = (value: Record<string, unknown>, keys: readonly string[]) => Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value,key));
const label = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 160 && value.trim() === value && !/[\x00-\x1f]/.test(value);

/** An explicit operation is required. Free-text requests retain the ordinary model path. */
export function investigationOperation(message: string): InvestigationOperation | null {
  if (!message.trim().startsWith("{")) return null;
  try {
    const value = strictJson(message);
    if (!object(value) || !exact(value, ["investigate"]) || !object(value.investigate) || !exact(value.investigate, ["operation"])) return null;
    return investigationOperations.includes(value.investigate.operation as InvestigationOperation) ? value.investigate.operation as InvestigationOperation : null;
  } catch { return null; }
}

/** Require an explicit date and offset, and reject normalized impossible dates. */
function utc(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.\d{1,3})?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/.exec(value);
  if (!match) return null;
  const date = new Date(`${match[1]}-${match[2]}-${match[3]}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0,10) !== value.slice(0,10) || /[+-]14:[0-5][1-9]$|[+-]14:[1-5]0$/.test(value)) return null;
  const result = Date.parse(value);
  return Number.isFinite(result) ? result : null;
}

/** Exact checks over explicitly typed, operator-supplied records. Copies must resolve to a
 * present original, and conflicting or missing lineage is withheld rather than guessed. */
export function checkInvestigationRecords(operation: InvestigationOperation, records: readonly RecordInput[]): InvestigationDerivation | null {
  if (!records.length || records.length > 128 || new Set(records.map(record => record.id)).size !== records.length || records.some(record => !label(record.id) || record.content.length > 8192)) return null;
  const rows = new Map<string, Record<string, unknown>>();
  for (const record of records) {
    let value: unknown;
    try { value = strictJson(record.content); } catch { return null; }
    if (!object(value)) return null;
    rows.set(record.id,value);
  }
  const sources = [...rows.keys()].sort();
  if (operation === "cve-applicability") {
    const answer = checkCveRecords([...rows.values()]);
    return answer === null ? null : {answer,sources};
  }
  if (operation === "unique-values") {
    const values: string[] = [];
    for (const row of rows.values()) {
      if (!exact(row,["kind","value"]) || row.kind !== "record" || !label(row.value)) return null;
      values.push(row.value);
    }
    return {answer:String(new Set(values).size),sources};
  }
  if (operation === "earliest-event" || operation === "event-count") {
    const originals = new Map<string,{id:string;time:number}>();
    const copies: {id:string;eventId:string;time:number;copyOf:string}[] = [];
    for (const [id,row] of rows) {
      const time = utc(row.occurredAt);
      if (!exact(row,["kind","eventId","occurredAt","copyOf"]) || row.kind !== "event" || !label(row.eventId) || time === null || !(row.copyOf === null || label(row.copyOf))) return null;
      if (row.copyOf === null) {
        if (originals.has(row.eventId)) return null;
        originals.set(row.eventId,{id,time});
      } else copies.push({id,eventId:row.eventId,time,copyOf:row.copyOf});
    }
    if (!originals.size || copies.some(copy => originals.get(copy.eventId)?.id !== copy.copyOf || originals.get(copy.eventId)?.time !== copy.time)) return null;
    if (operation === "event-count") return {answer:String(originals.size),sources};
    const ordered = [...originals.values()].sort((a,b)=>a.time-b.time);
    return {answer:ordered[0]!.time === ordered[1]?.time ? "unknown" : ordered[0]!.id,sources};
  }
  const roots = new Map<string,string|null>();
  let subject: string | null = null;
  for (const [id,row] of rows) {
    if (!exact(row,["kind","subject","origin","controller"]) || row.kind !== "source" || !label(row.subject) || !label(row.origin) || !(row.controller === null || label(row.controller))) return null;
    if (subject !== null && row.subject !== subject) return null;
    subject = row.subject;
    if (row.origin === id) roots.set(id,row.controller);
  }
  if (!roots.size || [...rows.values()].some(row => !roots.has(row.origin as string) || roots.get(row.origin as string) !== row.controller)) return null;
  if (operation === "independent-sources") return {answer:String(roots.size),sources};
  const claims = new Set([...roots.values()].filter((value):value is string=>value!==null));
  return {answer:claims.size === 1 ? [...claims][0]! : claims.size === 0 ? "unknown" : "conflict",sources};
}
