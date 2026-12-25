/**
 * Mission Surface & Operator Exclusion Ledger contracts and deterministic parsers.
 *
 * Single component owner shared between interactive Chat and Field-Web surveys:
 * - Persists explicit operator exclusions (path prefixes, named forms, input
 *   parameters, keywords) so excluding e.g. a contact form blocks ONLY that
 *   form deterministically without freezing unrelated URLs or inputs.
 * - Tracks discovered URLs, forms, input parameters, and API endpoints across
 *   turns in MONOLITH (`discovered` | `tested` | `excluded` | `skipped`) so
 *   AE-35 compaction never drops remaining attack surface.
 * - Pure, bounded, synchronous (< 2 ms per ingestion).
 */

import type { FieldWebAcquisition } from "./field-web.ts";
import type { IsoTimestamp, MissionId } from "./types.ts";

export const EXCLUSION_KINDS = ["path-prefix", "form", "parameter", "keyword"] as const;
export type MissionExclusionKind = (typeof EXCLUSION_KINDS)[number];

export const SURFACE_ENTRY_KINDS = ["url", "form", "input", "api-endpoint"] as const;
export type SurfaceEntryKind = (typeof SURFACE_ENTRY_KINDS)[number];

export const SURFACE_ENTRY_STATUSES = ["discovered", "tested", "excluded", "skipped"] as const;
export type SurfaceEntryStatus = (typeof SURFACE_ENTRY_STATUSES)[number];

export interface MissionExclusionRecord {
  readonly exclusionId: string;
  readonly missionId: MissionId;
  readonly kind: MissionExclusionKind;
  readonly pattern: string;
  readonly reason: string;
  readonly source: "operator-chat" | "field-scope" | "manual";
  readonly createdAt: IsoTimestamp;
}

export interface MissionExclusionInput {
  readonly kind: MissionExclusionKind;
  readonly pattern: string;
  readonly reason: string;
  readonly source: "operator-chat" | "field-scope" | "manual";
}

export interface SurfaceEntryRecord {
  readonly missionId: MissionId;
  readonly kind: SurfaceEntryKind;
  readonly targetKey: string;
  readonly origin: string;
  readonly path: string;
  readonly method: string;
  readonly inputName: string | null;
  readonly status: SurfaceEntryStatus;
  readonly evidenceId: string | null;
  readonly note: string | null;
  readonly updatedAt: IsoTimestamp;
}

export interface SurfaceEntryUpsert {
  readonly kind: SurfaceEntryKind;
  readonly origin: string;
  readonly path: string;
  readonly method?: string;
  readonly inputName?: string | null;
  readonly status: SurfaceEntryStatus;
  readonly evidenceId?: string | null;
  readonly note?: string | null;
}

export interface SurfaceKindCounts {
  readonly total: number;
  readonly tested: number;
  readonly discovered: number;
  readonly excluded: number;
  readonly skipped: number;
}

export interface SurfaceLedgerSummary {
  readonly missionId: string;
  readonly urls: SurfaceKindCounts;
  readonly forms: SurfaceKindCounts;
  readonly inputs: SurfaceKindCounts;
  readonly apiEndpoints: SurfaceKindCounts;
  readonly totalRemaining: number;
  readonly exclusions: readonly { readonly kind: MissionExclusionKind; readonly pattern: string; readonly reason: string }[];
  readonly nextUntested: readonly {
    readonly kind: SurfaceEntryKind;
    readonly path: string;
    readonly method: string;
    readonly inputName: string | null;
    readonly origin: string;
  }[];
  readonly promptSummary: string;
}

const MAX_EXTRACTED_ENTRIES = 300;
const STATIC_ASSET_RE =
  /\.(?:png|jpe?g|gif|svg|webp|ico|woff2?|ttf|eot|otf|css|map|mp4|mp3|webm|avif)(?:$|\?)/i;

export function normalizeSurfacePath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "/";
  const withoutHash = trimmed.split("#")[0] ?? "/";
  if (withoutHash.startsWith("/")) return withoutHash.slice(0, 512);
  return `/${withoutHash}`.slice(0, 512);
}

export function buildSurfaceTargetKey(input: {
  readonly kind: SurfaceEntryKind;
  readonly origin: string;
  readonly path: string;
  readonly method?: string;
  readonly inputName?: string | null;
}): string {
  const origin = input.origin.trim().toLowerCase().replace(/\/+$/, "");
  const path = normalizeSurfacePath(input.path);
  const method = (input.method ?? "GET").trim().toUpperCase();
  const field = input.inputName ? input.inputName.trim().toLowerCase() : "";
  return `${input.kind}|${origin}|${method}|${path}|${field}`;
}

/**
 * Check whether a surface entry matches any active mission exclusion.
 * Keeps exclusions surgical: excluding `form:contact` excludes ONLY contact
 * forms/submissions, never unrelated forms, inputs, or routes.
 */
export function matchesMissionExclusion(
  entry: Pick<SurfaceEntryUpsert, "kind" | "path" | "method" | "inputName" | "note">,
  exclusions: readonly Pick<MissionExclusionRecord, "kind" | "pattern">[],
): Pick<MissionExclusionRecord, "kind" | "pattern"> | null {
  const pathLower = normalizeSurfacePath(entry.path).toLowerCase();
  const pathname = pathLower.split("?")[0] ?? pathLower;
  const fieldLower = (entry.inputName ?? "").trim().toLowerCase();
  const noteLower = (entry.note ?? "").trim().toLowerCase();
  const methodUpper = (entry.method ?? "GET").trim().toUpperCase();

  for (const ex of exclusions) {
    const pat = ex.pattern.trim().toLowerCase();
    if (!pat) continue;
    if (ex.kind === "path-prefix") {
      const prefix = pat.startsWith("/") ? pat : `/${pat}`;
      const cleanPrefix = prefix.length > 1 ? prefix.replace(/\/+$/, "") : prefix;
      if (
        pathname === cleanPrefix ||
        pathname.startsWith(`${cleanPrefix}/`) ||
        pathname.startsWith(`${cleanPrefix}-`)
      ) {
        return ex;
      }
    } else if (ex.kind === "form") {
      const formMatchesPathOrNote =
        pathname.includes(pat) || noteLower.includes(pat) || fieldLower.includes(pat);
      if (
        (entry.kind === "form" || entry.kind === "input") &&
        formMatchesPathOrNote
      ) {
        return ex;
      }
      if (
        entry.kind === "url" &&
        methodUpper !== "GET" &&
        methodUpper !== "HEAD" &&
        methodUpper !== "OPTIONS" &&
        formMatchesPathOrNote
      ) {
        return ex;
      }
    } else if (ex.kind === "parameter") {
      if (
        fieldLower === pat ||
        (pathLower.includes("?") && new RegExp(`[?&]${escapeRegex(pat)}=`, "i").test(pathLower))
      ) {
        return ex;
      }
    } else if (ex.kind === "keyword") {
      if (pathname.includes(pat) || fieldLower.includes(pat) || noteLower.includes(pat)) {
        return ex;
      }
    }
  }
  return null;
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const MUTATING_CMD_RE =
  /(?:-X\s*(?:POST|PUT|PATCH|DELETE)\b|--request\s+(?:POST|PUT|PATCH|DELETE)\b|\s(?:-d|--data|--data-raw|--data-urlencode|-F|--form)\s|\bform_submit\b|\brequests\.post\b|\bhttpx\.post\b|\bsqlmap\b.*--data\b)/i;

/**
 * Deterministically check whether a shell command, Python script, or MCP
 * argument string explicitly targets an excluded path, form, or parameter.
 * Returns the matched exclusion when blocked, or `null` when permitted.
 */
export function checkActionTextAgainstExclusions(
  actionText: string,
  exclusions: readonly Pick<MissionExclusionRecord, "kind" | "pattern" | "reason">[],
): Pick<MissionExclusionRecord, "kind" | "pattern" | "reason"> | null {
  if (!actionText || exclusions.length === 0) return null;
  const lower = actionText.toLowerCase();
  const isMutating = MUTATING_CMD_RE.test(actionText);

  for (const ex of exclusions) {
    const pat = ex.pattern.trim().toLowerCase();
    if (!pat) continue;
    if (ex.kind === "path-prefix") {
      const prefix = pat.startsWith("/") ? pat : `/${pat}`;
      const cleanPrefix = prefix.length > 1 ? prefix.replace(/\/+$/, "") : prefix;
      const pathHit = new RegExp(
        `(?:https?:\\/\\/[^\\s"'<>]+|["'\\s(])${escapeRegex(cleanPrefix)}(?:$|[\\s/"'?#)&])`,
        "i",
      );
      if (pathHit.test(actionText)) return ex;
    } else if (ex.kind === "form") {
      // Only block mutating submissions / form posts targeting that specific excluded form.
      if (isMutating && new RegExp(`\\b${escapeRegex(pat)}\\b|${escapeRegex(pat)}[-_]?form|form[-_]?${escapeRegex(pat)}`, "i").test(lower)) {
        return ex;
      }
    } else if (ex.kind === "parameter") {
      const paramHit = new RegExp(`(?:[?&]|["'])${escapeRegex(pat)}(?:=|["']\\s*:)`, "i");
      if (paramHit.test(actionText)) return ex;
    }
  }
  return null;
}

const EXCLUDE_CLAUSE_RE =
  /(?<![a-z0-9-])(?:do\s+not|don['’]t|not\s+to|never|avoid|skip|exclude|without|no\s+(?:requests?\s+to|traffic\s+(?:to|on|through)|submissions?\s+(?:to|on|through))|nu\s+(?:testa|încerca|incerca|trimite|atinge|accesa|folosi)|f[aă]r[aă]|omite)\b([^.!;\n]{2,140})/gi;

const FORM_NAME_RE =
  /\b(contact|newsletter|checkout|payment|plat[aă]|login|register|signup|comment|comentariu|feedback|support|booking|rezervare|order|comand[aă])\b/i;

/**
 * Deterministically extract explicit operator exclusions from English or
 * Romanian chat instructions (e.g. "don't send anything through that contact
 * form", "exclude /checkout and /logout", "nu testa câmpul email").
 */
export function extractOperatorExclusions(message: string): MissionExclusionInput[] {
  const out: MissionExclusionInput[] = [];
  const seen = new Set<string>();
  const add = (item: MissionExclusionInput) => {
    const key = `${item.kind}:${item.pattern.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(item);
  };

  let match: RegExpExecArray | null;
  EXCLUDE_CLAUSE_RE.lastIndex = 0;
  while ((match = EXCLUDE_CLAUSE_RE.exec(message)) !== null) {
    const clause = match[1] ?? "";
    const full = match[0] ?? "";

    // 1. Explicit path prefixes inside the negative clause (e.g. /contact, /api/checkout).
    const paths = clause.match(/(?:^|[\s(`"'])\/[a-zA-Z0-9._~/-]{2,120}/g) ?? [];
    for (const rawPath of paths) {
      const cleaned = rawPath.replace(/^[\s(`"']+/, "").replace(/[),.;:'"`]+$/, "");
      if (cleaned.length >= 2 && cleaned !== "/") {
        add({
          kind: "path-prefix",
          pattern: cleaned,
          reason: `Operator excluded path ${cleaned}: "${full.trim().slice(0, 100)}"`,
          source: "operator-chat",
        });
      }
    }

    // 2. Named forms inside the negative clause (e.g. "contact form", "formularul de contact").
    if (/\b(?:form(?:ular(?:ul)?)?|submit|send|trimite|submi[st])\b/i.test(full)) {
      const formMatch = FORM_NAME_RE.exec(clause);
      if (formMatch?.[1]) {
        const token = formMatch[1].toLowerCase();
        const normalized = token === "plat[aă]" || token === "plata" || token === "plată"
          ? "payment"
          : token === "comentariu"
            ? "comment"
            : token === "rezervare"
              ? "booking"
              : token === "comandă" || token === "comanda"
                ? "order"
                : token;
        add({
          kind: "form",
          pattern: normalized,
          reason: `Operator excluded ${normalized} form: "${full.trim().slice(0, 100)}"`,
          source: "operator-chat",
        });
      }
    }

    // 3. Explicit parameter/input exclusions (e.g. "skip parameter email", "nu testa câmpul phone").
    const paramRe =
      /\b(?:param(?:eter|etru(?:l)?)?|input(?:ul)?|field|c[aâ]mp(?:ul)?)\s+["'`]?([a-zA-Z0-9_.\-[\]]{2,48})["'`]?/gi;
    let pMatch: RegExpExecArray | null;
    while ((pMatch = paramRe.exec(clause)) !== null) {
      const paramName = pMatch[1]?.trim();
      if (
        paramName &&
        !/^(?:form|forms|field|fields|input|inputs|param|params|parameter|parameters|page|pages|url|urls|path|paths|route|routes|endpoint|endpoints|site|website|target|targets|item|items|entry|entries|all|any|none|these|those|this|that)$/i.test(
          paramName,
        )
      ) {
        add({
          kind: "parameter",
          pattern: paramName.toLowerCase(),
          reason: `Operator excluded input/parameter "${paramName}": "${full.trim().slice(0, 100)}"`,
          source: "operator-chat",
        });
      }
    }
  }

  return out.slice(0, 16);
}

/**
 * Extract surface entries from one committed Field-Web acquisition.
 */
export function extractSurfaceFromFieldAcquisition(
  acquisition: FieldWebAcquisition,
  evidenceId: string | null,
): SurfaceEntryUpsert[] {
  const entries: SurfaceEntryUpsert[] = [];
  if (acquisition.outcome === "observed") {
    entries.push({
      kind: "url",
      origin: acquisition.origin,
      path: acquisition.path,
      method: acquisition.method,
      status: "tested",
      evidenceId,
      note: acquisition.status !== null ? `HTTP ${acquisition.status}` : null,
    });
  }

  for (const link of acquisition.links) {
    if (!link.inScope || entries.length >= MAX_EXTRACTED_ENTRIES) continue;
    try {
      const parsed = new URL(link.target);
      const path = parsed.pathname + parsed.search;
      if (STATIC_ASSET_RE.test(path)) continue;
      entries.push({
        kind: /\/(?:api|graphql)\b/i.test(path) ? "api-endpoint" : "url",
        origin: parsed.origin,
        path,
        method: "GET",
        status: "discovered",
        evidenceId,
        note: `Link from ${acquisition.path}`,
      });
    } catch {
      // Ignore unparseable links.
    }
  }

  for (const form of acquisition.forms) {
    if (entries.length >= MAX_EXTRACTED_ENTRIES) break;
    try {
      const parsed = new URL(form.action);
      const formPath = parsed.pathname + parsed.search;
      const formMethod = form.method.toUpperCase();
      entries.push({
        kind: "form",
        origin: parsed.origin,
        path: formPath,
        method: formMethod,
        status: "discovered",
        evidenceId,
        note: `Form on ${acquisition.path} (${form.fields.length} fields)`,
      });
      for (const field of form.fields) {
        if (entries.length >= MAX_EXTRACTED_ENTRIES) break;
        entries.push({
          kind: "input",
          origin: parsed.origin,
          path: formPath,
          method: formMethod,
          inputName: field,
          status: "discovered",
          evidenceId,
          note: `Form input on ${acquisition.path}`,
        });
      }
    } catch {
      // Ignore invalid form action URLs.
    }
  }

  for (const endpoint of acquisition.surface?.inlineEndpoints ?? []) {
    if (entries.length >= MAX_EXTRACTED_ENTRIES) break;
    entries.push({
      kind: "api-endpoint",
      origin: acquisition.origin,
      path: normalizeSurfacePath(endpoint),
      method: "GET",
      status: "discovered",
      evidenceId,
      note: `Inline JS endpoint on ${acquisition.path}`,
    });
  }

  for (const hidden of acquisition.surface?.hiddenInputs ?? []) {
    if (entries.length >= MAX_EXTRACTED_ENTRIES) break;
    entries.push({
      kind: "input",
      origin: acquisition.origin,
      path: acquisition.path,
      method: "POST",
      inputName: hidden.name,
      status: "discovered",
      evidenceId,
      note: `Hidden input on ${acquisition.path}`,
    });
  }

  return entries;
}

const URL_IN_TEXT_RE = /\bhttps?:\/\/[a-zA-Z0-9._:-]{2,160}(?:\/[^\s"'<>`)\]}]{0,240})?/g;
const LOC_XML_RE = /<loc>\s*(https?:\/\/[^<\s]{4,320})\s*<\/loc>/gi;
const FORM_TAG_RE = /<form\b([^>]{0,400})>/gi;
const INPUT_TAG_RE = /<(?:input|textarea|select)\b([^>]{0,300})>/gi;
const ATTR_ACTION_RE = /\baction\s*=\s*["']([^"']{1,240})["']/i;
const ATTR_METHOD_RE = /\bmethod\s*=\s*["']([a-zA-Z]{3,7})["']/i;
const ATTR_NAME_RE = /\bname\s*=\s*["']([^"']{1,96})["']/i;

/**
 * Deterministically extract URLs, sitemap entries, forms, and input names from
 * interactive Chat tool outputs (`odyssey_command`, `odyssey_python`,
 * `odyssey_mcp_call`) in < 2 ms without any LLM call.
 */
export function extractSurfaceFromToolOutput(input: {
  readonly text: string;
  readonly command?: string;
  readonly defaultOrigin?: string | null;
  readonly evidenceId?: string | null;
}): SurfaceEntryUpsert[] {
  const entries: SurfaceEntryUpsert[] = [];
  const seen = new Set<string>();
  const evidenceId = input.evidenceId ?? null;

  let inferredOrigin = input.defaultOrigin ?? null;
  if (!inferredOrigin && input.command) {
    const cmdUrl = URL_IN_TEXT_RE.exec(input.command)?.[0];
    URL_IN_TEXT_RE.lastIndex = 0;
    if (cmdUrl) {
      try {
        inferredOrigin = new URL(cmdUrl).origin;
      } catch {
        inferredOrigin = null;
      }
    }
  }

  const pushEntry = (entry: SurfaceEntryUpsert) => {
    if (entries.length >= MAX_EXTRACTED_ENTRIES) return;
    const key = buildSurfaceTargetKey(entry);
    if (seen.has(key)) return;
    seen.add(key);
    entries.push(entry);
  };

  // 1. Mark explicitly requested URL in a curl/httpx command as tested.
  if (input.command) {
    URL_IN_TEXT_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = URL_IN_TEXT_RE.exec(input.command)) !== null) {
      try {
        const parsed = new URL(m[0].replace(/[),.;:'"`]+$/, ""));
        const path = parsed.pathname + parsed.search;
        if (STATIC_ASSET_RE.test(path)) continue;
        const methodMatch = /-X\s*([A-Z]{3,7})\b|--request\s+([A-Z]{3,7})\b/.exec(input.command);
        const method =
          methodMatch?.[1] ??
          methodMatch?.[2] ??
          (/(?:\s-d\s|--data|--form|-F\s)/.test(input.command) ? "POST" : "GET");
        if (!inferredOrigin) inferredOrigin = parsed.origin;
        pushEntry({
          kind: /\/(?:api|graphql)\b/i.test(path) ? "api-endpoint" : "url",
          origin: parsed.origin,
          path,
          method,
          status: "tested",
          evidenceId,
          note: "Direct chat command target",
        });
      } catch {
        // Ignore non-URL tokens.
      }
    }
  }

  // 2. Sitemap `<loc>` URLs (captures all 100+ sitemap URLs deterministically).
  LOC_XML_RE.lastIndex = 0;
  let locMatch: RegExpExecArray | null;
  while ((locMatch = LOC_XML_RE.exec(input.text)) !== null) {
    if (entries.length >= MAX_EXTRACTED_ENTRIES) break;
    try {
      const parsed = new URL(locMatch[1]!);
      if (inferredOrigin && parsed.origin !== inferredOrigin) continue;
      if (!inferredOrigin) inferredOrigin = parsed.origin;
      const path = parsed.pathname + parsed.search;
      if (STATIC_ASSET_RE.test(path)) continue;
      pushEntry({
        kind: /\/(?:api|graphql)\b/i.test(path) ? "api-endpoint" : "url",
        origin: parsed.origin,
        path,
        method: "GET",
        status: "discovered",
        evidenceId,
        note: "Sitemap <loc>",
      });
    } catch {
      // Ignore invalid XML loc.
    }
  }

  // 3. Absolute URLs printed by crawlers (`katana`, `httpx`, Python scripts, MCP).
  URL_IN_TEXT_RE.lastIndex = 0;
  let urlMatch: RegExpExecArray | null;
  while ((urlMatch = URL_IN_TEXT_RE.exec(input.text)) !== null) {
    if (entries.length >= MAX_EXTRACTED_ENTRIES) break;
    try {
      const parsed = new URL(urlMatch[0].replace(/[),.;:'"`]+$/, ""));
      if (inferredOrigin && parsed.origin !== inferredOrigin) continue;
      if (!inferredOrigin) inferredOrigin = parsed.origin;
      const path = parsed.pathname + parsed.search;
      if (STATIC_ASSET_RE.test(path)) continue;
      pushEntry({
        kind: /\/(?:api|graphql)\b/i.test(path) ? "api-endpoint" : "url",
        origin: parsed.origin,
        path,
        method: "GET",
        status: "discovered",
        evidenceId,
        note: "Observed in tool output",
      });
    } catch {
      // Ignore malformed URLs.
    }
  }

  // 4. HTML forms and input fields observed in tool output, binding each input to its enclosing <form>.
  if (inferredOrigin && input.text.includes("<")) {
    const FORM_BLOCK_RE = /<form\b([^>]{0,400})>([\s\S]{0,16000}?)<\/form>/gi;
    const consumedRanges: Array<[number, number]> = [];
    let formBlock: RegExpExecArray | null;
    while ((formBlock = FORM_BLOCK_RE.exec(input.text)) !== null) {
      if (entries.length >= MAX_EXTRACTED_ENTRIES) break;
      consumedRanges.push([formBlock.index, formBlock.index + formBlock[0].length]);
      const attrs = formBlock[1] ?? "";
      const body = formBlock[2] ?? "";
      const actionRaw = ATTR_ACTION_RE.exec(attrs)?.[1] ?? "/";
      const methodRaw = (ATTR_METHOD_RE.exec(attrs)?.[1] ?? "POST").toUpperCase();
      try {
        const resolved = new URL(actionRaw, inferredOrigin);
        if (resolved.origin !== inferredOrigin) continue;
        const formPath = resolved.pathname + resolved.search;
        pushEntry({
          kind: "form",
          origin: resolved.origin,
          path: formPath,
          method: methodRaw,
          status: "discovered",
          evidenceId,
          note: "HTML <form> observed in tool output",
        });
        INPUT_TAG_RE.lastIndex = 0;
        let inFormInput: RegExpExecArray | null;
        while ((inFormInput = INPUT_TAG_RE.exec(body)) !== null) {
          if (entries.length >= MAX_EXTRACTED_ENTRIES) break;
          const name = ATTR_NAME_RE.exec(inFormInput[1] ?? "")?.[1]?.trim();
          if (!name || name.startsWith("_csrf")) continue;
          pushEntry({
            kind: "input",
            origin: resolved.origin,
            path: formPath,
            method: methodRaw,
            inputName: name,
            status: "discovered",
            evidenceId,
            note: `HTML form input on ${formPath}`,
          });
        }
      } catch {
        // Ignore unresolvable form actions.
      }
    }

    // Also handle unclosed <form ...> tags or standalone inputs outside closed form blocks.
    let fallbackFormPath = "/";
    let fallbackFormMethod = "POST";
    FORM_TAG_RE.lastIndex = 0;
    let formMatch: RegExpExecArray | null;
    while ((formMatch = FORM_TAG_RE.exec(input.text)) !== null) {
      if (entries.length >= MAX_EXTRACTED_ENTRIES) break;
      if (consumedRanges.some(([s, e]) => formMatch!.index >= s && formMatch!.index < e)) continue;
      const attrs = formMatch[1] ?? "";
      const actionRaw = ATTR_ACTION_RE.exec(attrs)?.[1] ?? "/";
      const methodRaw = (ATTR_METHOD_RE.exec(attrs)?.[1] ?? "POST").toUpperCase();
      try {
        const resolved = new URL(actionRaw, inferredOrigin);
        if (resolved.origin !== inferredOrigin) continue;
        fallbackFormPath = resolved.pathname + resolved.search;
        fallbackFormMethod = methodRaw;
        pushEntry({
          kind: "form",
          origin: resolved.origin,
          path: fallbackFormPath,
          method: fallbackFormMethod,
          status: "discovered",
          evidenceId,
          note: "HTML <form> observed in tool output",
        });
      } catch {
        // Ignore unresolvable form actions.
      }
    }

    INPUT_TAG_RE.lastIndex = 0;
    let inputMatch: RegExpExecArray | null;
    while ((inputMatch = INPUT_TAG_RE.exec(input.text)) !== null) {
      if (entries.length >= MAX_EXTRACTED_ENTRIES) break;
      if (consumedRanges.some(([s, e]) => inputMatch!.index >= s && inputMatch!.index < e)) continue;
      const attrs = inputMatch[1] ?? "";
      const name = ATTR_NAME_RE.exec(attrs)?.[1]?.trim();
      if (!name || name.startsWith("_csrf")) continue;
      pushEntry({
        kind: "input",
        origin: inferredOrigin,
        path: fallbackFormPath,
        method: fallbackFormMethod,
        inputName: name,
        status: "discovered",
        evidenceId,
        note: "HTML form input observed in tool output",
      });
    }
  }

  return entries;
}

function countByKind(
  entries: readonly SurfaceEntryRecord[],
  kind: SurfaceEntryKind,
): SurfaceKindCounts {
  let total = 0;
  let tested = 0;
  let discovered = 0;
  let excluded = 0;
  let skipped = 0;
  for (const entry of entries) {
    if (entry.kind !== kind) continue;
    total++;
    if (entry.status === "tested") tested++;
    else if (entry.status === "discovered") discovered++;
    else if (entry.status === "excluded") excluded++;
    else skipped++;
  }
  return { total, tested, discovered, excluded, skipped };
}

/**
 * Produce a compact, AE-35-friendly summary of a mission's surface coverage
 * and active operator exclusions.
 */
export function summarizeSurfaceLedger(
  missionId: string,
  entries: readonly SurfaceEntryRecord[],
  exclusions: readonly MissionExclusionRecord[],
  maxNextUntested = 12,
): SurfaceLedgerSummary {
  const urls = countByKind(entries, "url");
  const forms = countByKind(entries, "form");
  const inputs = countByKind(entries, "input");
  const apiEndpoints = countByKind(entries, "api-endpoint");

  // Prioritize untested API endpoints, forms, and inputs ahead of plain URLs.
  const priority: Record<SurfaceEntryKind, number> = {
    "api-endpoint": 0,
    form: 1,
    input: 2,
    url: 3,
  };
  const untested = entries
    .filter((entry) => entry.status === "discovered")
    .sort((a, b) => {
      const pDiff = priority[a.kind] - priority[b.kind];
      return pDiff !== 0 ? pDiff : a.path.localeCompare(b.path);
    });

  const nextUntested = untested.slice(0, maxNextUntested).map((entry) => ({
    kind: entry.kind,
    path: entry.path,
    method: entry.method,
    inputName: entry.inputName,
    origin: entry.origin,
  }));

  const exclList = exclusions.map((e) => ({
    kind: e.kind,
    pattern: e.pattern,
    reason: e.reason,
  }));

  const totalRemaining =
    urls.discovered + forms.discovered + inputs.discovered + apiEndpoints.discovered;

  const exclSummary =
    exclList.length > 0
      ? exclList.map((e) => `${e.kind}:${e.pattern}`).join(", ")
      : "none";

  const nextPreview =
    nextUntested.length > 0
      ? nextUntested
          .slice(0, 6)
          .map((item) =>
            item.inputName
              ? `${item.kind}:${item.method} ${item.path}[${item.inputName}]`
              : `${item.kind}:${item.method} ${item.path}`,
          )
          .join(", ")
      : "none";

  const promptSummary =
    `Surface ledger: URLs ${urls.tested}/${urls.total} tested (${urls.discovered} remaining, ${urls.excluded} excluded); ` +
    `APIs ${apiEndpoints.tested}/${apiEndpoints.total}; Forms ${forms.tested}/${forms.total} (${forms.excluded} excluded); ` +
    `Inputs ${inputs.tested}/${inputs.total} (${inputs.discovered} remaining, ${inputs.excluded} excluded). ` +
    `Active exclusions (surgical — do NOT skip non-excluded targets): [${exclSummary}]. ` +
    `Next untested: [${nextPreview}].`;

  return {
    missionId,
    urls,
    forms,
    inputs,
    apiEndpoints,
    totalRemaining,
    exclusions: exclList,
    nextUntested,
    promptSummary,
  };
}
