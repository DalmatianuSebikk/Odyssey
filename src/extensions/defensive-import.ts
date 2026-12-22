import { hashCanonicalValue, sha256Digest } from "../contracts/canonical.ts";
import { Buffer } from "node:buffer";
/** Deliberately narrow defensive interchange profiles. No paths or links are dereferenced. */
export class PackageError extends Error {}
export function check(value: unknown, reason: string): asserts value {
  if (!value) throw new PackageError(reason);
}
export function record(value: unknown): Record<string, unknown> {
  check(value && typeof value === "object" && !Array.isArray(value), "Expected an object.");
  return value as Record<string, unknown>;
}
export function field(value: unknown, limit: number) {
  check(typeof value === "string" && value.trim() && value.length <= limit &&
    !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(value), "Invalid or oversized text field.");
  return value;
}
export function strictJson(text: string, limit = 128 * 1024): unknown {
  check(Buffer.byteLength(text) <= limit, "Document exceeds byte limit.");
  try {
    const value: unknown = JSON.parse(text);
    // JSON.parse alone silently overwrites duplicate fields, including escaped keys.
    const stack: Set<string>[] = [];
    for (const [token] of text.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}\[\]]/g)) {
      if (token === "{" || token === "[") stack.push(new Set());
      else if (token === "}" || token === "]") stack.pop();
      else if (token.endsWith(":")) {
        const name = JSON.parse(token.slice(0,-1));
        const keys = stack.at(-1)!;
        check(!keys.has(name), "Duplicate JSON field.");
        keys.add(name);
      }
      check(stack.length <= 24, "Excessive nesting.");
    }
    return value;
  } catch (error) {
    if (error instanceof PackageError) throw error;
    throw new PackageError("Invalid JSON.");
  }
}

function csvRows(data: string, header = ["id","summary"]) {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false, closed = false;
  for (let i = 0; i < data.length; i++) {
    const c = data[i]!;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (data[i+1] === '"') { cell += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (c === "," || c === "\n" || c === "\r") {
      check(row.length < header.length, "Unexpected CSV column.");
      row.push(cell);
      cell = "";
      closed = false;
      if (c !== ",") {
        check(rows.length <= 1000, "Too many CSV rows.");
        rows.push(row);
        row = [];
        if (c === "\r" && data[i+1] === "\n") i++;
      }
    } else {
      check(!closed, "Unexpected characters after closing quote.");
      if (c === '"') { check(!cell, "Invalid quote."); quoted = true; }
      else cell += c;
    }
  }
  check(!quoted, "Unterminated CSV field.");
  if (row.length || cell || closed) rows.push([...row, cell]);
  check(JSON.stringify(rows.shift()) === JSON.stringify(header), "CSV requires " + header.join(",") + " headers.");
  return rows;
}

export function mapImport(format: string, data: string): { rows: ImportedRow[]; losses: string[] } {
  if (format === "event-v1") return mapEvents(data);
  if (isFindingFormat(format)) return mapFindings(format, data);
  check(typeof data === "string" && Buffer.byteLength(data) <= 65536, "Expected up to 64 KiB of text.");
  const rows: { id: string; summary: string; locator: string }[] = [];
  const losses: string[] = [];
  const ids = new Set<string>();
  function add(id: unknown, summary: unknown, locator: string) {
    const name = field(id, 128);
    check(/^[A-Za-z0-9._:/-]+$/.test(name) && !ids.has(name), "Duplicate or invalid record id.");
    ids.add(name);
    check(rows.length < 100, "Maximum 100 mapped records.");
    rows.push({ id: name, summary: field(summary, 2048), locator });
  }
  if (format === "csv") {
    csvRows(data).forEach((row, i) => {
      check(row.length === 2, "CSV requires two columns.");
      add(row[0], row[1], "row:" + (i + 2));
    });
  } else {
    const parsed = strictJson(data);
    if (format === "json") {
      check(Array.isArray(parsed), "Expected a JSON record array.");
      parsed.forEach((value,i) => {
        const row = record(value);
        check(Object.keys(row).length === 2, "JSON accepts id and summary only.");
        add(row.id, row.summary, "/" + i);
      });
    } else if (format === "sarif") {
      const doc = record(parsed);
      check(doc.version === "2.1.0" && Array.isArray(doc.runs), "Expected SARIF 2.1.0 runs.");
      losses.push("Only rule ID and message text retained. Original locations, tool metadata, severity and code flows omitted.");
      doc.runs.forEach((value,i) => {
        const results = record(value).results;
        check(Array.isArray(results), "Missing SARIF results.");
        results.forEach((result,j) => {
          const r = record(result);
          add(field(r.ruleId, 96) + ":" + i + ":" + j, record(r.message).text, "/runs/" + i + "/results/" + j);
        });
      });
    } else if (format === "stix") {
      const bundle = record(parsed);
      const identifier = (id: unknown, kind: string) => typeof id === "string" && id.startsWith(kind + "--") &&
        /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id.slice(kind.length + 2));
      check(bundle.type === "bundle" && identifier(bundle.id,"bundle") && Array.isArray(bundle.objects), "Expected a STIX bundle.");
      losses.push("Only course-of-action IDs and names retained. Description, times and relationships omitted.");
      bundle.objects.forEach((value,i) => {
        const o = record(value);
        check(o.type === "course-of-action" && o.spec_version === "2.1" &&
          identifier(o.id, o.type), "Only STIX 2.1 courses of action are accepted.");
        add(o.id, o.name, "/objects/" + i);
      });
    } else throw new PackageError("Unsupported import format.");
  }
  check(rows.length, "No records to review.");
  return { rows, losses };
}

export const MAX_ENVELOPE = 1024 * 1024;
export const MAX_FINDING_DATA = 512 * 1024;
export function isFindingFormat(format: string) {
  return ["sarif-v2", "csv-v2", "json-v2"].includes(format);
}
type Details = {
  sourceDigest: string; originalId: string; tool: string; toolVersion: string | null;
  asset: string; severity: string | null; observedAt: string | null;
  observation: "detected" | "cleared" | "inconclusive";
  locations: unknown[]; codeFlows: unknown[]; ruleId: string | null;
};
export function isPrivateEvidenceFormat(format: string) {
  return format === "event-v1" || isFindingFormat(format);
}
type ImportedRow = { event?: LocalEvent; id: string; summary: string; locator: string; details?: Details };
const columns = ["id","summary","tool","toolVersion","asset","severity","observedAt","observation"];
function timestamp(value: unknown) {
  const date = field(value, 40);
  check(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(date) &&
    Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0,19) === date.slice(0,19), "Expected UTC observation time.");
  return date;
}

// Even valid JSON numbers can overflow on parse. Reject before signing a mission snapshot.
function checkFinite(value: unknown): void {
  if (typeof value === "number") check(Number.isFinite(value), "Non-finite SARIF value.");
  if (value && typeof value === "object") for (const item of Object.values(value)) checkFinite(item);
}

/** Retain locations as inert local data. Never follow a supplied path or URI. */
function mapFindings(format: string, data: string) {
  check(typeof data === "string" && Buffer.byteLength(data) <= MAX_FINDING_DATA, "Finding data exceeds 512 KiB.");
  const sourceDigest = sha256Digest(data), rows: ImportedRow[] = [], ids = new Set<string>();
  const losses: string[] = [];
  function add(locator: string, summary: unknown, details: Details, identity: unknown) {
    const alias = details.ruleId === null && details.originalId.startsWith("sarif:");
    check(!alias || /^sarif:sha256:[a-f0-9]{64}$/.test(details.originalId), "Invalid SARIF retest reference.");
    const id = alias ? details.originalId.slice(6) : hashCanonicalValue([details.tool, details.asset, identity]);
    check(!ids.has(id), "Ambiguous finding identity. Supply distinct stable identifiers.");
    check(rows.length < 1000, "Maximum 1000 findings.");
    ids.add(id);
    rows.push({ id, locator, summary: field(summary, 4096), details });
  }
  if (format === "sarif-v2") {
    const doc = record(strictJson(data, MAX_FINDING_DATA));
    check(doc.version === "2.1.0" && Array.isArray(doc.runs), "Expected SARIF 2.1.0 runs.");
    losses.push("Only driver name/version, rule, GUID, message text, level, locations and codeFlows are mapped. Other fields remain in the signed local envelope.");
    doc.runs.forEach((value,i) => {
      const run = record(value), driver = record(record(run.tool).driver);
      const tool = field(driver.name, 128), version = driver.semanticVersion ?? driver.version;
      check(Array.isArray(run.results), "Missing SARIF results.");
      run.results.forEach((value,j) => {
        const r = record(value), ruleId = field(r.ruleId, 256);
        check((r.kind === undefined || r.kind === "fail") && r.baselineState !== "absent" &&
          r.suppressions === undefined, "Only current unsuppressed SARIF failures are supported.");
        const locations = r.locations, codeFlows = r.codeFlows ?? [];
        check(Array.isArray(locations) && locations.length && Array.isArray(codeFlows), "Expected SARIF physical location and optional flows.");
        checkFinite(locations);
        checkFinite(codeFlows);
        const physical = record(record(locations[0]).physicalLocation);
        const artifact = record(physical.artifactLocation), asset = field(artifact.uri, 2048);
        const region = physical.region === undefined ? {} : record(physical.region);
        const level = r.level === undefined ? null : field(r.level, 16);
        check(!level || ["none","note","warning","error"].includes(level), "Invalid SARIF level.");
        const guid = r.guid === undefined ? null : field(r.guid, 128);
        const line = region.startLine, column = region.startColumn ?? 1;
        check(guid || (Number.isSafeInteger(line) && Number(line)>0 && Number.isSafeInteger(column) && Number(column)>0),
          "Supply a result GUID or positive line and column.");
        const base = artifact.uriBaseId === undefined ? null : field(artifact.uriBaseId,128);
        add("/runs/"+i+"/results/"+j, record(r.message).text, { sourceDigest, originalId: guid ?? ruleId,
          tool, toolVersion: version == null ? null : field(version,128), asset, severity: level, locations, codeFlows,
          ruleId, observedAt: null, observation: "detected" }, ["sarif",base,ruleId,guid ?? [line,column]]);
      });
    });
  } else {
    const csv = format === "csv-v2";
    const records = csv ? csvRows(data,columns).map(row => {
      check(row.length === columns.length, "Incomplete finding row.");
      return Object.fromEntries(columns.map((key,i) => [key,row[i]]));
    }) : strictJson(data, MAX_FINDING_DATA);
    check(Array.isArray(records), "Expected a finding array.");
    records.forEach((value,i) => {
      const r = record(value);
      check(Object.keys(r).length === columns.length && columns.every(k => Object.hasOwn(r,k)), "Unexpected finding fields.");
      const observation = r.observation, originalId = field(r.id,256);
      check(observation === "detected" || observation === "cleared" || observation === "inconclusive", "Invalid observation.");
      add(csv ? "row:"+(i+2) : "/"+i, r.summary, { sourceDigest, originalId, tool: field(r.tool,128),
        toolVersion: field(r.toolVersion,128), asset: field(r.asset,2048), severity: field(r.severity,64),
        observedAt: timestamp(r.observedAt), observation, ruleId: null, locations: [], codeFlows: [] }, ["record",originalId]);
    });
  }
  check(rows.length, "No findings to review.");
  return { rows, losses };
}

export type LocalEvent = { at: string; utc: string; actor: string; subject: string; relation: string; sourceDigest: string };
function mapEvents(data: string) {
  const values = strictJson(data, MAX_FINDING_DATA);
  check(Array.isArray(values) && values.length > 0 && values.length <= 1000, "Expected 1 to 1000 events.");
  const sourceDigest = sha256Digest(data), seen = new Set<string>();
  function identifier(input: unknown) {
    const id = field(input, 64);
    check(/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(id), "Use pseudonymous identifiers.");
    return id;
  }
  function entity(input: unknown) {
    const e = record(input), type = field(e.type, 16);
    check(Object.keys(e).length === 2 && ["host","user","process","file","ip","service"].includes(type), "Unknown entity.");
    return type + ":" + identifier(e.id);
  }
  const rows = values.map((value, i) => {
    const r = record(value), id = identifier(r.id), at = field(r.at, 40);
    check(Object.keys(r).length === 5 && !seen.has(id), "Unexpected event fields or duplicate event.");
    seen.add(id);
    const zone = at.match(/(Z|[+-](?:(?:0[0-9]|1[0-3]):[0-5][0-9]|14:00))$/)?.[0];
    check(zone && zone !== "-00:00", "Explicit time zone required.");
    timestamp(at.slice(0,-zone.length) + "Z");
    const utc = new Date(at).toISOString();
    check(utc.length === 24, "Event time outside supported range.");
    const actor = entity(r.actor), subject = entity(r.subject), relation = field(r.relation, 24);
    check(["observed","signed-in","accessed","started","connected"].includes(relation), "Unknown recorded relation.");
    return {id, locator: "/" + i, summary: "Recorded event", event:{at,utc,actor,subject,relation,sourceDigest}};
  });
  return {rows, losses:[]};
}
