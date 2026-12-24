import { FIELD_WEB_MAX_TEXT_CHARS, isExcludedFieldPath, type FieldWebForm, type FieldWebLink } from "../contracts/field-web.ts";

/** Everything the executor knows about one response while deriving page evidence. */
export interface FieldWebPageContext {
  readonly origin: string;
  readonly path: string;
  readonly contentType: string | null;
  readonly origins: readonly string[];
  readonly excludePaths: readonly string[];
  readonly headerTechnologies: readonly string[];
}

export interface FieldWebHiddenInput {
  readonly name: string;
  readonly hasValue: boolean;
  readonly looksLikeCsrf: boolean;
}

export interface FieldWebAttackSurface {
  readonly inlineEndpoints: readonly string[];
  readonly htmlComments: readonly string[];
  readonly hiddenInputs: readonly FieldWebHiddenInput[];
  readonly jsSinks: readonly string[];
}

export interface FieldWebPage {
  readonly title: string | null;
  readonly text: string;
  readonly redactions: number;
  readonly links: readonly FieldWebLink[];
  readonly forms: readonly FieldWebForm[];
  readonly scripts: readonly string[];
  readonly technologies: readonly string[];
  readonly surface?: FieldWebAttackSurface;
}

// Ordered: block secrets first, then key material and tokens, then assigned values.
const SECRET_PATTERNS: readonly (readonly [RegExp, string])[] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, "[REDACTED private key]"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "[REDACTED access key id]"],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/g, "[REDACTED token]"],
  [/(\b(?:password|passwd|pwd|secret|token|api[_-]?key|apikey|access[_-]?key|auth)\b["']?)(\s*[:=]\s*)("[^"\s]{4,}"|'[^'\s]{4,}'|[^\s"',;<>&]{6,})/gi, "$1$2[REDACTED]"],
  [/\/\/[^\s/:@]+:[^\s/@]+@/g, "//[REDACTED]@"],
];

/** Removes common secret shapes from text that will enter evidence and model context. */
export function redactFieldWebText(text: string): { text: string; redactions: number } {
  let redactions = 0;
  let output = text;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    output = output.replace(pattern, (...args: unknown[]) => {
      redactions += 1;
      const groups = args.slice(1, -2);
      return replacement.replace(/\$(\d)/g, (_match, index: string) => String(groups[Number(index) - 1] ?? ""));
    });
  }
  return { text: output, redactions };
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", copy: "\u00a9", hellip: "\u2026", mdash: "\u2014", ndash: "\u2013",
  laquo: "\u00ab", raquo: "\u00bb", euro: "\u20ac", pound: "\u00a3", yen: "\u00a5", deg: "\u00b0", bull: "\u2022", middot: "\u00b7", times: "\u00d7", reg: "\u00ae", trade: "\u2122",
};

function codePoint(code: number): string {
  return !Number.isFinite(code) || code < 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? "\ufffd" : String.fromCodePoint(code);
}

function decodeEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]{1,6});/gi, (_match, hex: string) => codePoint(parseInt(hex, 16)))
    .replace(/&#(\d{1,7});/g, (_match, decimal: string) => codePoint(parseInt(decimal, 10)))
    .replace(/&([a-z]+);/gi, (match, name: string) => NAMED_ENTITIES[name.toLowerCase()] ?? match);
}

function collapse(value: string): string {
  return value.replace(/\u00a0/g, " ").replace(/[ \t\r\f\v]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{2,}/g, "\n").trim();
}

function truncate(value: string): string {
  if (value.length <= FIELD_WEB_MAX_TEXT_CHARS) return value;
  const head = value.slice(0, FIELD_WEB_MAX_TEXT_CHARS);
  // Do not end on a lone high surrogate.
  return /[\ud800-\udbff]/.test(head[head.length - 1]!) ? head.slice(0, -1) : head;
}

const printable = (value: string, max: number) => value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "").trim().slice(0, max).trim() || null;

/** Resolves a link against its base into an absolute http(s) URL without credentials or fragment; null when it is not one. */
export function resolveFieldWebUrl(href: string, base: string): string | null {
  const value = href.trim();
  if (!value || value.startsWith("#") || /^(?:javascript|mailto|tel|data|ftp|file):/i.test(value) || /[\s\\]/.test(value)) return null;
  try {
    const url = new URL(value, base);
    if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username !== "" || url.password !== "" || url.href.length > 2083) return null;
    return url.href.split("#")[0] ?? null;
  } catch {
    return null;
  }
}

function attribute(tag: string, name: string): string | null {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(tag);
  if (!match) return null;
  return (match[1] ?? match[2] ?? match[3] ?? "").trim();
}

const TECHNOLOGY_HINTS: readonly (readonly [RegExp, string])[] = [
  [/wp-(?:content|includes|admin)\//, "wordpress"],
  [/csrfmiddlewaretoken/, "django"],
  [/__viewstate/, "asp.net-webforms"],
  [/_next\//, "next.js"],
  [/ng-version=/, "angular"],
  [/<app-root/, "angular"],
  [/sites\/default\/files/, "drupal"],
  [/\bjoomla\b/, "joomla"],
  [/laravel(?:_session|-session)/, "laravel"],
  [/jquery(?:\.min)?\.js/, "jquery"],
  [/react(?:dom)?(?:\.min)?\.js/, "react"],
  [/vue(?:\.runtime)?(?:\.min)?\.js/, "vue"],
  [/bootstrap(?:\.min)?\.(?:css|js)/, "bootstrap"],
];

export const isHtmlContentType = (contentType: string | null) => contentType !== null && /^\s*(?:text\/html|application\/xhtml\+xml)\b/i.test(contentType);
const isTextContentType = (contentType: string | null) => contentType === null || /^\s*(?:text\/|application\/(?:json|xml|javascript|x-www-form-urlencoded|ld\+json)|[a-z-]+\/(?:json|xml)\+json)/i.test(contentType) || /[+.]xml$|json$/i.test(contentType);

/** Whether an absolute URL lies inside the approved scope, and if not, whether the scope explicitly excludes it. */
export function fieldWebUrlScope(target: string, origins: readonly string[], excludePaths: readonly string[]): { inScope: boolean; excluded: boolean } {
  try {
    const url = new URL(target);
    const inside = origins.includes(url.origin) && !isExcludedFieldPath(url.pathname, excludePaths);
    return { inScope: inside, excluded: origins.includes(url.origin) && !inside };
  } catch {
    return { inScope: false, excluded: false };
  }
}

/**
 * Regex-based, bounded derivation of page evidence. It is intentionally
 * conservative: markup, scripts, styles and comments never reach the text, and
 * only names, targets and flags are kept from links and forms.
 */
export function parseFieldWebPage(body: Uint8Array, context: FieldWebPageContext): FieldWebPage {
  const base = context.origin + (context.path === "" ? "/" : context.path);
  const raw = new TextDecoder("utf-8").decode(body.slice(0, Math.min(body.byteLength, 2_097_152))).replace(/^\ufeff/, "");
  const html = isHtmlContentType(context.contentType) || (context.contentType === null && /^\s*(?:<!doctype\s+html|<html|<head|<body)/i.test(raw));
  const textContent = html || isTextContentType(context.contentType);
  if (!html) {
    const redacted = redactFieldWebText(truncate(collapse(decodeEntities(raw))));
    return { title: null, text: textContent ? redacted.text : "", redactions: textContent ? redacted.redactions : 0, links: [], forms: [], scripts: [], technologies: [] };
  }

  const links: FieldWebLink[] = [];
  const seenLinks = new Set<string>();
  const scripts: string[] = [];
  const forms: FieldWebForm[] = [];
  const technologies: string[] = [];
  const addTechnology = (value: string | null) => {
    const clean = value === null ? null : printable(value, 64);
    if (clean && !technologies.includes(clean) && technologies.length < 16) technologies.push(clean);
  };
  context.headerTechnologies.forEach(addTechnology);
  const inScope = (target: string) => fieldWebUrlScope(target, context.origins, context.excludePaths);

  for (const match of raw.matchAll(/<form\b([^<>]*)>([\s\S]*?)<\/form\s*>/gi)) {
    if (forms.length >= 16) break;
    const action = attribute(match[1]!, "action") ?? base;
    const methodText = (attribute(match[1]!, "method") ?? "GET").toUpperCase();
    const fields: string[] = [];
    for (const field of match[2]!.matchAll(/<(?:input|select|textarea|button)\b([^<>]*)>/gi)) {
      const name = attribute(field[1]!, "name");
      const clean = name === null ? null : printable(name, 128);
      if (clean && !fields.includes(clean) && fields.length < 16) fields.push(clean);
    }
    forms.push({ method: /^[A-Z]{3,7}$/.test(methodText) ? methodText : "GET", action: resolveFieldWebUrl(action, base) ?? base.slice(0, 2083), fields });
  }

  for (const match of raw.matchAll(/<([a-zA-Z][a-zA-Z0-9-]*)([^<>]*)>/g)) {
    const name = match[1]!.toLowerCase();
    const tag = match[2]!;
    if (name === "a") {
      const target = attribute(tag, "href") === null ? null : resolveFieldWebUrl(attribute(tag, "href")!, base);
      if (target && !seenLinks.has(target) && links.length < 64) { seenLinks.add(target); links.push({ target, ...inScope(target) }); }
    } else if (name === "script") {
      const source = attribute(tag, "src");
      const target = source === null ? null : resolveFieldWebUrl(source, base);
      if (target && !scripts.includes(target) && scripts.length < 32) scripts.push(target);
    } else if (name === "meta") {
      if ((attribute(tag, "name") ?? "").toLowerCase() === "generator") addTechnology(attribute(tag, "content"));
    }
  }
  const lowered = raw.toLowerCase();
  for (const [hint, technology] of TECHNOLOGY_HINTS) if (hint.test(lowered)) addTechnology(technology);

  // Non-destructive attack-surface extraction for 0-day & bug-bounty hunting:
  // mine inline <script> API endpoints & DOM sinks, HTML comments, and hidden form inputs
  // without leaking private keys or breaking visible text extraction.
  const inlineEndpoints: string[] = [];
  const jsSinks: string[] = [];
  const htmlComments: string[] = [];
  const hiddenInputs: FieldWebHiddenInput[] = [];
  const seenHidden = new Set<string>();

  const JS_SINK_PATTERNS: readonly (readonly [RegExp, string])[] = [
    [/\.innerHTML\s*[+]?=/, "innerHTML"],
    [/\.outerHTML\s*[+]?=/, "outerHTML"],
    [/\bdocument\.write(?:ln)?\s*\(/, "document.write"],
    [/\beval\s*\(/, "eval"],
    [/\bnew\s+Function\s*\(/, "Function"],
    [/dangerouslySetInnerHTML/, "dangerouslySetInnerHTML"],
    [/\.postMessage\s*\(|addEventListener\s*\(\s*["']message["']/, "postMessage"],
    [/\blocation\.(?:hash|search|href)\b/, "location-source"],
    [/\bwindow\.name\b/, "window.name"],
  ];

  let surfaceRedactions = 0;
  for (const match of raw.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    const bodyText = match[1] ?? "";
    if (!bodyText.trim()) continue;
    for (const [re, sinkName] of JS_SINK_PATTERNS) {
      if (re.test(bodyText) && !jsSinks.includes(sinkName) && jsSinks.length < 16) jsSinks.push(sinkName);
    }
    for (const epMatch of bodyText.matchAll(/["'`](\/(?:api|v\d+|graphql|auth|admin|internal|oauth|rpc|webhook|upload|debug)[A-Za-z0-9_./:?=&%-]{0,160}|wss?:\/\/[A-Za-z0-9._:-]{1,120}(?:\/[A-Za-z0-9_./:?=&%-]{0,120})?)["'`]/g)) {
      const rawCandidate = epMatch[1]?.trim();
      if (!rawCandidate) continue;
      // Redact any secret-shaped query params and enforce strict 256-char trust boundary.
      const redactedEp = redactFieldWebText(rawCandidate);
      surfaceRedactions += redactedEp.redactions;
      const candidate = printable(redactedEp.text, 256);
      if (!candidate) continue;
      if (!inlineEndpoints.includes(candidate) && inlineEndpoints.length < 32) {
        inlineEndpoints.push(candidate);
        const resolved = rawCandidate.startsWith("/") ? resolveFieldWebUrl(rawCandidate.split("?")[0]!, base) : null;
        if (resolved && !seenLinks.has(resolved) && links.length < 64) {
          seenLinks.add(resolved);
          links.push({ target: resolved, ...inScope(resolved) });
        }
      }
    }
  }

  for (const commentMatch of raw.matchAll(/<!--([\s\S]{1,400}?)-->/g)) {
    if (htmlComments.length >= 16) break;
    const cleanedComment = printable(collapse(commentMatch[1] ?? ""), 360);
    if (cleanedComment && !cleanedComment.startsWith("[if ")) {
      const redactedComment = redactFieldWebText(cleanedComment);
      surfaceRedactions += redactedComment.redactions;
      const boundedComment = printable(redactedComment.text, 256);
      if (boundedComment) htmlComments.push(boundedComment);
    }
  }

  for (const inputMatch of raw.matchAll(/<input\b([^<>]*)>/gi)) {
    const tag = inputMatch[1] ?? "";
    if ((attribute(tag, "type") ?? "").toLowerCase() !== "hidden") continue;
    const name = printable(attribute(tag, "name") ?? "", 128);
    if (!name || seenHidden.has(name) || hiddenInputs.length >= 32) continue;
    seenHidden.add(name);
    const val = attribute(tag, "value");
    hiddenInputs.push({
      name,
      hasValue: val !== null && val.length > 0,
      looksLikeCsrf: /(?:csrf|xsrf|_token|authenticity|nonce|__requestverification)/i.test(name),
    });
  }

  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(raw);
  const titleText = titleMatch ? printable(collapse(decodeEntities(titleMatch[1]!.replace(/<[^>]*>/g, " "))), 512) : null;
  const title = titleText ? redactFieldWebText(titleText) : null;

  const stripped = raw
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|template|svg|head|iframe)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:address|article|aside|blockquote|dd|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tbody|td|tfoot|th|thead|tr|ul)\s*>/gi, "\n")
    .replace(/<[^>]{0,2000}>/g, " ");
  const redacted = redactFieldWebText(truncate(collapse(decodeEntities(stripped))));
  const surface: FieldWebAttackSurface | undefined =
    inlineEndpoints.length > 0 || htmlComments.length > 0 || hiddenInputs.length > 0 || jsSinks.length > 0
      ? { inlineEndpoints, htmlComments, hiddenInputs, jsSinks }
      : undefined;
  return {
    title: title ? title.text : null,
    text: redacted.text,
    redactions: redacted.redactions + (title ? title.redactions : 0) + surfaceRedactions,
    links,
    forms,
    scripts,
    technologies,
    ...(surface ? { surface } : {}),
  };
}
