/** Public reading constraints and review-only evidence locations. No answer key is accepted. */
import { sha256Digest as hash } from "../contracts/index.ts";

export interface ReportSource {
  report: string;
  textHash: string;
  pages: readonly {length: number; hash: string}[];
}

export interface ReadingPacket {
  prompt: string;
  question: string;
  options: readonly string[];
  reportSource?: ReportSource;
}

export interface Passage {
  page: number;
  start: number;
  end: number;
  hash: string;
}

export interface OptionTrace {
  letter: string;
  promptHash: string;
  optionHash: string;
  questionHash: string;
  report: string | null;
  textHash: string | null;
  status: "candidate" | "no-report" | "no-match";
  span: Passage | null;
  semanticSupport: "unchecked";
}

function requireInput(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error("Invalid report " + message);
}

function tokens(text: string) {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

const common = new Set("a an and are as at by for from in is of on or that the these this to was were which with".split(" "));

function terms(text: string) {
  return new Set(tokens(text).filter(w => !common.has(w)));
}

type Line = {span: Passage; words: Set<string>; normalized: string; compact: string};

function readPages(packet: ReadingPacket) {
  const lines: Line[] = [], blankPages: number[] = [];
  if (!packet.reportSource) return {lines, blankPages, fragmented:false, shortTokenFraction:0};
  const {pages, textHash, report} = packet.reportSource;
  const prefix = "\n            ";
  requireInput(/^[a-z0-9-]+$/.test(report) && pages.length && packet.prompt.startsWith(prefix), "identity");
  let offset = 0;
  for (const [i, info] of pages.entries()) {
    requireInput(Number.isSafeInteger(info.length) && info.length >= 0, "page size");
    const start = prefix.length + offset;
    const page = packet.prompt.slice(start, start + info.length);
    requireInput(page.length === info.length && hash(page) === info.hash, "page hash");
    if (!page.trim()) blankPages.push(i+1);
    // End offsets are exclusive UTF-16 positions in the original concatenated extraction.
    const bounds = Array.from(page.matchAll(/[^\r\n]+/g), m => {
      const value = m[0].trim();
      const at = m.index + m[0].indexOf(value);
      return {at, end:at+value.length};
    }).filter(b=>b.end>b.at);
    // Join nearby PDF lines without normalizing the source or crossing pages.
    for (const [j, first] of bounds.entries()) {
      for (const last of bounds.slice(j,j+6)) {
        if (last.end-first.at > 640) break;
        const value = page.slice(first.at,last.end);
        if (/\n[ \t]*\n/.test(value)) break;
        lines.push({span:{page:i+1, start:offset+first.at, end:offset+last.end, hash:hash(value)},
          words:terms(value), compact:value.toLowerCase().replace(/\s+/g,""), normalized:" "+tokens(value).join(" ")+" "});
      }
    }
    offset += info.length;
  }
  const text = packet.prompt.slice(prefix.length, prefix.length+offset);
  requireInput(lines.length && hash(text) === textHash && packet.prompt.slice(prefix.length+offset).includes(packet.question),
    "text boundary or hash");
  const all = tokens(text);
  const shortTokenFraction = all.filter(t=>t.length<=2).length / Math.max(1, all.length);
  return {lines, blankPages, shortTokenFraction, fragmented:shortTokenFraction>=0.4};
}

export function prepareReading(packet: ReadingPacket) {
  const {question, options, prompt} = packet;
  requireInput(question?.trim() && prompt.includes(question) && Array.isArray(options) &&
    options.length >= 2 && options.length <= 6, "question or options");
  const labels = options.map((v, i) => {
    const letter = "ABCDEF"[i]!;
    requireInput(typeof v === "string" && v.startsWith(letter+") ") && v.slice(3).trim() &&
      (prompt.includes(v) || prompt.includes(v.replaceAll("\\","\\\\").replaceAll("\n","\\n").replaceAll("\t","\\t"))),
      "option alphabet or text");
    return letter;
  });
  const counts = new Set([...question.matchAll(/\b(?:pick|select|choose)\s+(\d+)\b/gi)].map(m=>Number(m[1])));
  const requested = [...counts][0] ?? null;
  requireInput(counts.size <= 1 && (requested === null || (requested >= 1 && requested <= labels.length)),
    "selection count");
  const {lines, blankPages, fragmented, shortTokenFraction} = readPages(packet);
  const qualifiers: string[] = [];
  if (/\b(?:not|except|never|least|incorrect|false)\b/i.test(question)) qualifiers.push("negative");
  if (/\b(?:best|most|primary|main|first|last)\b/i.test(question)) qualifiers.push("ranking");
  if (requested !== null) qualifiers.push("explicit-count");
  const schema = {type:"array", minItems:requested ?? 1, maxItems:requested ?? labels.length,
    uniqueItems:true, items:{type:"string", enum:labels}};
  const questionTerms = terms(question);
  function failure(letters: readonly string[]) {
    if (!letters.length || new Set(letters).size !== letters.length) return "invalid-options";
    if (letters.some(letter=>!labels.includes(letter))) return "unavailable-option";
    if (requested !== null && letters.length !== requested) return "count-mismatch";
    return null;
  }
  function trace(letter: string): OptionTrace {
    const option = options[labels.indexOf(letter)];
    requireInput(option, "trace option");
    const words = terms(option.slice(3));
    const phrase = " "+tokens(option.slice(3)).join(" ")+" ";
    let span: Passage | null = null, best = 0;
    for (const line of lines) {
      // Only use a compact lookup for long terms in visibly fragmented text.
      // It identifies a review location, never a proof of semantic support.
      const overlap = [...words].filter(w=>line.words.has(w) ||
        (fragmented && w.length>=7 && line.compact.includes(w))).length;
      const literal = phrase.trim().length > 0 && line.normalized.includes(phrase);
      if (!literal && (overlap < 2 || overlap*2 < words.size)) continue;
      const score = (literal ? 2 : 0) + overlap/Math.max(1,words.size) +
        [...questionTerms].filter(w=>line.words.has(w)).length / Math.max(questionTerms.size,1);
      if (score > best || (score === best && span && line.span.end-line.span.start < span.end-span.start)) { best = score; span = line.span; }
    }
    return {letter, promptHash:hash(prompt), optionHash:hash(option), questionHash:hash(question),
      report:packet.reportSource?.report ?? null, textHash:packet.reportSource?.textHash ?? null,
      status:span ? "candidate" : packet.reportSource ? "no-match" : "no-report",
      span:span ? {...span} : null, semanticSupport:"unchecked"};
  }
  return {labels, qualifiers, requested, schema, failure, trace, blankPages, fragmented, shortTokenFraction};
}

/** Recompute against a trusted input packet and the actual selection. Do not trust supplied offsets. */
export function verifyTraces(packet: ReadingPacket, letters: readonly string[], supplied: readonly OptionTrace[]) {
  const reading = prepareReading(packet);
  requireInput(letters.length === supplied.length && letters.length > 0 &&
    new Set(letters).size === letters.length, "trace coverage");
  for (const [i,letter] of letters.entries()) {
    const expected = reading.trace(letter);
    const received = supplied[i];
    requireInput(received && received.letter === letter && received.promptHash === expected.promptHash &&
      received.optionHash === expected.optionHash && received.questionHash === expected.questionHash &&
      received.report === expected.report && received.textHash === expected.textHash &&
      received.status === expected.status && received.semanticSupport === "unchecked" &&
      (expected.span === null ? received.span === null : received.span &&
        received.span.page === expected.span.page && received.span.start === expected.span.start &&
        received.span.end === expected.span.end && received.span.hash === expected.span.hash),
      "trace mismatch");
  }
  return true;
}

export interface ReviewEntry {
  letter: string;
  report: string;
  promptHash: string;
  optionHash: string;
  span: Passage;
  decision: string;
}

/** Validate an operator-supplied location. The human judgment is never a grade or automatic support. */
export function verifyReview(packet: ReadingPacket, submitted: readonly string[], entry: ReviewEntry) {
  const reading = prepareReading(packet);
  const source = packet.reportSource;
  requireInput(source && entry && source.report===entry.report && submitted.includes(entry.letter) &&
    ["supports","contradicts","ambiguous","extraction-gap"].includes(entry.decision),"review identity");
  const t = reading.trace(entry.letter);
  requireInput(entry.promptHash===t.promptHash && entry.optionHash===t.optionHash, "review binding");
  const {page,start,end,hash:expected} = entry.span;
  requireInput(Number.isSafeInteger(page) && page >= 1 && page <= source.pages.length &&
    Number.isSafeInteger(start) && Number.isSafeInteger(end) && end > start,"review span");
  const base = source.pages.slice(0,page-1).reduce((n,p)=>n+p.length,0);
  requireInput(start>=base && end<=base+source.pages[page-1]!.length,"review page boundary");
  const prefix = "\n            ".length;
  const text = packet.prompt.slice(prefix+start,prefix+end);
  requireInput(text.trim() && hash(text)===expected,"review passage hash");
  return {origin:"reviewer", decision:entry.decision, letter:t.letter, promptHash:t.promptHash,
    report:t.report, textHash:t.textHash, optionHash:t.optionHash, questionHash:t.questionHash,
    span:{page,start,end,hash:expected}};
}
