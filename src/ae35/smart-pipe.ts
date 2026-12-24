/**
 * AE-35 Smart Pipe — deterministic security-tool output compressor.
 *
 * Inspired by Cybermes's `smart_pipe` and integrated into Odyssey's AE-35 token
 * optimization layer so small local models (e.g. Qwen) and hosted models alike
 * receive high-signal security output without drowning in banners, progress bars,
 * ANSI escapes, duplicate 404s or static asset noise.
 */

export type SmartPipeProfile = "ffuf" | "sqlmap" | "dirb" | "http" | "nuclei" | "generic";

export interface SmartPipeOptions {
  readonly command?: string;
  /** Skip filtering when input is already compact (preserves exact small command outputs). */
  readonly minBytesToFilter?: number;
  /** Hard character ceiling for returned output. */
  readonly maxChars?: number;
}

export interface SmartPipeResult {
  readonly text: string;
  readonly filtered: boolean;
  readonly profile: SmartPipeProfile;
  readonly originalBytes: number;
  readonly filteredBytes: number;
  readonly savedPercent: number;
  readonly droppedLines: number;
}

const ANSI_RE = /\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g;
const ANSI_TEST_RE = /\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/;
const STATIC_ASSET_RE = /\.(?:css|js\.map|map|png|jpe?g|gif|svg|ico|woff2?|ttf|eot|webp|avif|mp4|mp3)(?:[?#\s]|$)/i;
const HIGH_SIGNAL_RE =
  /(?:\b(?:200|201|204|301|302|307|308|401|403|405|500|502|503)\b|CVE-\d{4}-\d{4,}|CWE-\d+|vulnerable|injectable|payload|parameter|sqlmap|set-cookie|authorization|bearer|eyJ[A-Za-z0-9_-]{8,}\.|stack trace|traceback|syntaxerror|sqlstate|exception|critical|high|medium|\[(?:critical|high|medium|low|info)\]|https?:\/\/)/i;

const BANNER_LINE_RE =
  /^(?:\s*[|\\/_#=*~-]{4,}\s*$|\s*\/'___\b|\s*\\\/__|\s*::\s*(?:Method|URL|Wordlist|Follow redirects|Calibration|Timeout|Threads|Matcher|Filter)\s*:|\s*\[\*\]\s*(?:starting|ending) @|\s*legal disclaimer:|\s*\[!\]\s*legal disclaimer|\s*---\s*DIRB|\s*GENERATED WORDS:|\s*---- Scanning URL:|\s*END_TIME:|\s*DOWNLOADED:)/i;

export function detectSmartPipeProfile(command?: string): SmartPipeProfile {
  const cmd = (command ?? "").toLowerCase();
  if (/\bffuf\b/.test(cmd)) return "ffuf";
  if (/\bsqlmap\b/.test(cmd)) return "sqlmap";
  if (/\bdirb\b/.test(cmd)) return "dirb";
  if (/\bnuclei\b/.test(cmd)) return "nuclei";
  if (/\b(?:curl|httpx|wget)\b/.test(cmd)) return "http";
  return "generic";
}

function resolveCarriageReturns(raw: string): string {
  // Terminal tools (ffuf, curl progress meter) overwrite the current line with \r.
  return raw
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => {
      if (!line.includes("\r")) return line;
      const parts = line.split("\r").filter((segment) => segment.trim().length > 0);
      return parts.length > 0 ? parts[parts.length - 1]! : "";
    })
    .join("\n");
}

function isProgressOrNoise(line: string, profile: SmartPipeProfile): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (BANNER_LINE_RE.test(trimmed)) return true;

  if (profile === "ffuf") {
    if (/^::\s*Progress:/i.test(trimmed)) return true;
    if (/^(?:\S+\s+)?\[Status:\s*404\b/i.test(trimmed)) return true;
    if (STATIC_ASSET_RE.test(trimmed) && !HIGH_SIGNAL_RE.test(trimmed)) return true;
  }

  if (profile === "sqlmap") {
    if (/^\[\d{2}:\d{2}:\d{2}\]\s+\[(?:INFO|DEBUG)\]\s+(?:testing|heuristic|fetching|checking|trying)\b/i.test(trimmed) &&
        !/(?:appears to be|might be injectable|confirmed|vulnerable|back-end DBMS|payload:|fetched data)/i.test(trimmed)) {
      return true;
    }
  }

  if (profile === "dirb") {
    if (/^-->\s*Testing:/i.test(trimmed)) return true;
    if (STATIC_ASSET_RE.test(trimmed) && !/\(CODE:(?:200|301|302|401|403|500)\b/i.test(trimmed)) return true;
  }

  if (profile === "http") {
    // curl progress meter lines: "  % Total    % Received ..." or numeric transfer lines
    if (/^\s*%\s*Total\s+%\s*Received/i.test(trimmed)) return true;
    if (/^Dload\s+Upload\s+Total/i.test(trimmed)) return true;
    if (/^\d+\s+\d+[kMG]?\s+\d+\s+\d+[kMG]?\s+\d+\s+\d+[kMG]?\s+\d+[kMG]?/i.test(trimmed)) return true;
  }

  return false;
}

/**
 * Filter noisy security CLI output into a compact, high-signal form for HAL/Qwen.
 */
export function smartPipeOutput(raw: string, options: SmartPipeOptions = {}): SmartPipeResult {
  const originalBytes = new TextEncoder().encode(raw).byteLength;
  const profile = detectSmartPipeProfile(options.command);
  const minBytes = options.minBytesToFilter ?? 2048;
  const maxChars = options.maxChars ?? 32_768;

  if (originalBytes < minBytes && !ANSI_TEST_RE.test(raw) && raw.length <= maxChars) {
    return {
      text: raw,
      filtered: false,
      profile,
      originalBytes,
      filteredBytes: originalBytes,
      savedPercent: 0,
      droppedLines: 0,
    };
  }

  const cleaned = resolveCarriageReturns(raw.replace(ANSI_RE, ""));
  const lines = cleaned.split("\n");
  const kept: string[] = [];
  let droppedLines = 0;
  let lastLine: string | null = null;
  let repeatCount = 0;

  const flushRepeats = () => {
    if (repeatCount > 0 && lastLine !== null) {
      kept.push(`[repeated ${repeatCount} more time${repeatCount === 1 ? "" : "s"}]`);
      repeatCount = 0;
    }
  };

  for (const line of lines) {
    if (isProgressOrNoise(line, profile)) {
      droppedLines += 1;
      continue;
    }
    const normalized = line.trimEnd();
    if (normalized === lastLine) {
      repeatCount += 1;
      droppedLines += 1;
      continue;
    }
    flushRepeats();
    kept.push(normalized);
    lastLine = normalized;
  }
  flushRepeats();

  let text = kept.join("\n").trim();
  if (text.length === 0 && raw.trim().length > 0) {
    // Never discard everything: keep bounded tail of cleaned output.
    text = cleaned.trim().slice(-Math.min(maxChars, 4096));
  }

  if (text.length > maxChars) {
    const marker = "\n... [AE-35 smart_pipe truncated] ...\n";
    if (maxChars <= marker.length + 16) {
      text = text.slice(0, maxChars);
    } else {
      const budget = maxChars - marker.length;
      const headLen = Math.floor(budget * 0.65);
      const tailLen = budget - headLen;
      text = `${text.slice(0, headLen)}${marker}${text.slice(-tailLen)}`;
    }
  }

  const filteredBytes = new TextEncoder().encode(text).byteLength;
  const savedPercent = originalBytes > 0
    ? Math.max(0, Math.round(((originalBytes - filteredBytes) / originalBytes) * 100))
    : 0;

  return {
    text,
    filtered: filteredBytes < originalBytes || droppedLines > 0,
    profile,
    originalBytes,
    filteredBytes,
    savedPercent,
    droppedLines,
  };
}
