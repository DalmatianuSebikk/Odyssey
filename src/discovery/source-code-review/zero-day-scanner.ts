/**
 * Deterministic multi-language 0-day / novel vulnerability candidate scanner.
 *
 * Unlike CVE version lookup (which only matches known CVEs in NVD/OSV), this
 * scanner inspects source code across TS/JS, Python, Go, PHP, Java, C/C++, Ruby
 * and Rust to surface dangerous sink-to-source patterns, auth/JWT logic flaws,
 * unsafe deserialization, SSRF, injection, path traversal and crypto weaknesses.
 *
 * Output is structured candidate evidence meant to drive Hypothesis Generation,
 * Docker PoC Verification, and independent SAL Critic validation.
 */
import { sha256Digest } from "../../contracts/canonical.ts";

export type ZeroDayCategory =
  | "command-injection"
  | "sql-injection"
  | "path-traversal"
  | "ssrf"
  | "code-eval-deserialization"
  | "auth-jwt-flaw"
  | "xss-ssti"
  | "weak-crypto-tls";

export type ZeroDaySeverity = "critical" | "high" | "medium" | "low";

export interface ZeroDayCandidate {
  readonly candidateId: string;
  readonly file: string;
  readonly line: number;
  readonly language: string;
  readonly category: ZeroDayCategory;
  readonly cwe: string;
  readonly severity: ZeroDaySeverity;
  readonly sink: string;
  readonly snippet: string;
  readonly taintSignals: readonly string[];
  readonly confidenceHint: "elevated" | "baseline";
  readonly verificationHint: string;
}

export interface ZeroDayScanSummary {
  readonly filesScanned: number;
  readonly linesScanned: number;
  readonly candidates: readonly ZeroDayCandidate[];
  readonly byCategory: Readonly<Record<string, number>>;
}

interface Rule {
  readonly id: string;
  readonly category: ZeroDayCategory;
  readonly cwe: string;
  readonly severity: ZeroDaySeverity;
  readonly languages: readonly string[];
  readonly pattern: RegExp;
  readonly sink: string;
  readonly verificationHint: string;
}

const TAINT_SOURCE_RE =
  /(?:\b(?:req\.(?:body|query|params|headers|cookies)|request\.(?:args|form|json|values|headers|cookies|GET|POST)|ctx\.(?:query|params|request)|os\.Args|r\.URL\.Query|r\.FormValue|sys\.argv|window\.location|document\.location|location\.hash|location\.search|searchParams\.get|userInput|payload)\b|\$_(?:GET|POST|REQUEST|COOKIE|SERVER)\b|\binput\s*\()/g;

const RULES: readonly Rule[] = [
  {
    id: "cmd-js-exec",
    category: "command-injection",
    cwe: "CWE-78",
    severity: "critical",
    languages: ["js", "ts"],
    pattern: /\b(?:exec|execSync|spawn|spawnSync)\s*\([^)]*(?:\$\{|['"`]\s*\+|,\s*\{[^}]*shell\s*:\s*true)/,
    sink: "child_process exec/spawn with shell or interpolation",
    verificationHint: "Check if attacker-controlled input reaches command string without argument array separation.",
  },
  {
    id: "cmd-py-shell",
    category: "command-injection",
    cwe: "CWE-78",
    severity: "critical",
    languages: ["py"],
    pattern: /\b(?:os\.system|os\.popen|subprocess\.(?:run|Popen|call|check_output)\s*\([^)]*shell\s*=\s*True)/,
    sink: "Python shell execution (os.system / subprocess shell=True)",
    verificationHint: "Trace arguments to see if untrusted strings reach shell command execution.",
  },
  {
    id: "cmd-php",
    category: "command-injection",
    cwe: "CWE-78",
    severity: "critical",
    languages: ["php"],
    pattern: /\b(?:shell_exec|exec|system|passthru|proc_open|popen)\s*\([^)]*\$/,
    sink: "PHP OS command execution with variable",
    verificationHint: "Verify whether escapeshellarg/escapeshellcmd is missing on user-controlled variable.",
  },
  {
    id: "cmd-go",
    category: "command-injection",
    cwe: "CWE-78",
    severity: "critical",
    languages: ["go"],
    pattern: /\bexec\.Command\s*\(\s*["'](?:\/bin\/)?(?:sh|bash|cmd)["']\s*,\s*["']-c["']/,
    sink: "Go exec.Command invoking shell -c",
    verificationHint: "Verify whether dynamic input is concatenated into the -c command string.",
  },
  {
    id: "sqli-interp",
    category: "sql-injection",
    cwe: "CWE-89",
    severity: "critical",
    languages: ["js", "ts", "py", "php", "go", "java", "rb"],
    pattern: /(?:f["'][^\n]*?(?:SELECT|INSERT|UPDATE|DELETE)\b[^\n]*?\{[^}]+\}|(?:SELECT|INSERT|UPDATE|DELETE)\b[\s\S]{0,120}(?:\$\{[^}]+\}|%\s*\(|\+\s*[A-Za-z_$][A-Za-z0-9_$.]*|\.(?:format)\s*\())/i,
    sink: "Dynamic SQL query string construction",
    verificationHint: "Confirm query is not parameterized and test differential SQLi PoC against reachable endpoint.",
  },
  {
    id: "path-traversal",
    category: "path-traversal",
    cwe: "CWE-22",
    severity: "high",
    languages: ["js", "ts", "py", "php", "go", "java"],
    pattern: /\b(?:readFile|readFileSync|createReadStream|sendFile|open|os\.Open|ioutil\.ReadFile|file_get_contents|include|require)\s*\([^)]*(?:req\.|request\.|\$_|params|query|path\.join|os\.path\.join|filepath\.Join)/,
    sink: "Filesystem access with dynamic path",
    verificationHint: "Check if resolved path is verified with startsWith(baseDir) after realpath/normalization; test ../ traversal.",
  },
  {
    id: "ssrf-fetch",
    category: "ssrf",
    cwe: "CWE-918",
    severity: "high",
    languages: ["js", "ts", "py", "go", "php", "java"],
    pattern: /\b(?:fetch|axios\.(?:get|post|request)|requests\.(?:get|post|request)|urllib\.request\.urlopen|http\.(?:Get|Post)|curl_exec)\s*\([^)]*(?:req\.|request\.|\$_|url|target|endpoint|redirect|callback|webhook)/i,
    sink: "Outbound HTTP request with dynamic URL",
    verificationHint: "Verify host allowlist, redirect handling, and DNS rebinding / link-local (169.254.169.254) blocking.",
  },
  {
    id: "cmd-c-rust",
    category: "command-injection",
    cwe: "CWE-78",
    severity: "critical",
    languages: ["c", "rs"],
    pattern: /(?:\b(?:system|popen)\s*\(|\bCommand::new\s*\(\s*["'](?:\/bin\/)?(?:sh|bash|cmd)["'])/,
    sink: "C/Rust shell command invocation (system/popen/Command::new sh)",
    verificationHint: "Check if attacker-controlled strings reach shell execution or command arguments.",
  },
  {
    id: "mem-c-unsafe",
    category: "code-eval-deserialization",
    cwe: "CWE-120",
    severity: "high",
    languages: ["c", "rs"],
    pattern: /(?:\b(?:strcpy|strcat|sprintf|gets)\s*\(|\bunsafe\s*\{)/,
    sink: "Unbounded C buffer copy (strcpy/strcat/sprintf/gets) or Rust unsafe block",
    verificationHint: "Inspect buffer bounds, length checks, and pointer invariants around attacker-controlled input.",
  },
  {
    id: "deser-eval",
    category: "code-eval-deserialization",
    cwe: "CWE-502",
    severity: "critical",
    languages: ["js", "ts", "py", "php", "java", "rb"],
    pattern: /\b(?:pickle\.loads?|yaml\.load\s*\((?![^)]*Loader\s*=\s*yaml\.(?:SafeLoader|CSafeLoader))[^)]*\)|unserialize\s*\(|ObjectInputStream|Marshal\.load|vm\.runInNewContext|eval\s*\(|new\s+Function\s*\()/,
    sink: "Unsafe deserialization or dynamic code evaluation",
    verificationHint: "Confirm whether untrusted bytes/strings reach this sink and craft a safe non-destructive PoC.",
  },
  {
    id: "auth-jwt",
    category: "auth-jwt-flaw",
    cwe: "CWE-347",
    severity: "high",
    languages: ["js", "ts", "py", "go", "php", "java"],
    pattern: /(?:verify_signature["']?\s*:\s*False|verify\s*=\s*False|jwt\.decode\s*\([^)]*complete\s*:\s*true|algorithms\s*:\s*\[[^\]]*["']none["']|alg["']?\s*===?\s*["']none["'])/i,
    sink: "JWT signature verification bypass or alg=none acceptance",
    verificationHint: "Attempt forged JWT with modified claims/role or alg=none against authenticated endpoint.",
  },
  {
    id: "xss-ssti",
    category: "xss-ssti",
    cwe: "CWE-79",
    severity: "high",
    languages: ["js", "ts", "py", "php", "rb"],
    pattern: /(?:dangerouslySetInnerHTML|\.innerHTML\s*=|document\.write\s*\(|render_template_string\s*\(|v-html\s*=|\|\s*safe\b|Template\s*\([^)]*(?:req|request|user))/i,
    sink: "Unsanitized HTML sink or server-side template injection",
    verificationHint: "Check escaping/sanitization and test benign reflection/template expression (e.g. {{7*7}} or safe DOM probe).",
  },
  {
    id: "tls-crypto-weak",
    category: "weak-crypto-tls",
    cwe: "CWE-295",
    severity: "medium",
    languages: ["js", "ts", "py", "go", "php", "java"],
    pattern: /(?:rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*["']0["']|InsecureSkipVerify\s*:\s*true|verify\s*=\s*False\s*\)|CURLOPT_SSL_VERIFYPEER\s*,\s*(?:false|0)|createHash\s*\(\s*["'](?:md5|sha1)["']\))/i,
    sink: "TLS certificate verification disabled or weak hash primitive",
    verificationHint: "Verify whether this affects sensitive transport, password hashing, or token signing.",
  },
];

export function detectLanguageFromPath(filePath: string): string {
  const ext = filePath.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "ts" || ext === "tsx" || ext === "mts") return "ts";
  if (ext === "js" || ext === "jsx" || ext === "mjs" || ext === "cjs") return "js";
  if (ext === "py") return "py";
  if (ext === "go") return "go";
  if (ext === "php") return "php";
  if (ext === "java" || ext === "kt") return "java";
  if (ext === "rb") return "rb";
  if (ext === "c" || ext === "cpp" || ext === "cc" || ext === "h") return "c";
  if (ext === "rs") return "rs";
  return "generic";
}

/**
 * Scan one or more source files for novel / 0-day vulnerability candidates.
 * Returns ranked candidates (elevated taint-connected findings first).
 */
export function scanSourcesForZeroDays(
  files: readonly { readonly path: string; readonly content: string }[],
  maxCandidates = 100,
): ZeroDayScanSummary {
  const candidates: ZeroDayCandidate[] = [];
  let linesScanned = 0;

  const hardCap = Math.min(Math.max(maxCandidates, 1) * 4, 2000);
  scanLoop: for (const file of files) {
    const language = detectLanguageFromPath(file.path);
    const activeRules = RULES.filter((rule) => language === "generic" || rule.languages.includes(language));
    const lines = file.content.split(/\r?\n/);
    linesScanned += lines.length;

    for (let i = 0; i < lines.length; i += 1) {
      const lineText = lines[i]!;
      const trimmed = lineText.trim();
      if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("#") || trimmed.startsWith("*")) continue;

      for (const rule of activeRules) {
        if (!rule.pattern.test(lineText)) continue;
        // Inspect a 9-line window around the sink for taint-source signals.
        const windowStart = Math.max(0, i - 5);
        const windowEnd = Math.min(lines.length, i + 4);
        const windowText = lines.slice(windowStart, windowEnd).join("\n");
        const taintMatches = new Set<string>();
        for (const match of windowText.matchAll(TAINT_SOURCE_RE)) {
          if (match[0]) taintMatches.add(match[0]);
        }
        const taintSignals = [...taintMatches];
        const candidateId = `zd-${sha256Digest(`${file.path}:${i + 1}:${rule.id}`).slice(7, 19)}`;
        candidates.push({
          candidateId,
          file: file.path,
          line: i + 1,
          language,
          category: rule.category,
          cwe: rule.cwe,
          severity: rule.severity,
          sink: rule.sink,
          snippet: trimmed.slice(0, 240),
          taintSignals,
          confidenceHint: taintSignals.length > 0 ? "elevated" : "baseline",
          verificationHint: rule.verificationHint,
        });
        if (candidates.length >= hardCap) break scanLoop;
      }
    }
  }

  const severityOrder: Record<ZeroDaySeverity, number> = { critical: 0, high: 1, medium: 2, low: 3 };
  candidates.sort((a, b) => {
    if (a.confidenceHint !== b.confidenceHint) return a.confidenceHint === "elevated" ? -1 : 1;
    if (a.severity !== b.severity) return severityOrder[a.severity] - severityOrder[b.severity];
    return a.file.localeCompare(b.file) || a.line - b.line;
  });

  const bounded = candidates.slice(0, maxCandidates);
  const byCategory: Record<string, number> = {};
  for (const item of bounded) {
    byCategory[item.category] = (byCategory[item.category] ?? 0) + 1;
  }

  return {
    filesScanned: files.length,
    linesScanned,
    candidates: bounded,
    byCategory,
  };
}
