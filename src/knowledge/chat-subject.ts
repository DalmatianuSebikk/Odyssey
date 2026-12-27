// Display metadata only. Never send a second prompt or rewrite the stored message.

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "0.0.0.0", "host.docker.internal"]);

const SECURITY_ACTIVITIES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bweb\s+(?:app(?:lication)?\s+)?(?:penetration\s+test|pen[\s-]?test|pentest)\b/i, "Web pentest"],
  [/\bapi\s+(?:penetration\s+test|pen[\s-]?test|pentest)\b/i, "API pentest"],
  [/\b(?:penetration\s+test|pen[\s-]?test|pentest)\b/i, "Pentest"],
  [/\b(?:field|web)\s+survey\b/i, "Web survey"],
  [/\b(?:vulnerability|vuln)\s+(?:scan|assessment|check)\b/i, "Vulnerability scan"],
  [/\bsecurity\s+audit\b/i, "Security audit"],
  [/\bsecurity\s+assessment\b/i, "Security assessment"],
  [/\bsecurity\s+(?:review|test(?:ing)?)\b/i, "Security review"],
  [/\b(?:reconnaissance|recon|footprint(?:ing)?|enumerat(?:e|ion))\b/i, "Recon"],
  [/\bred\s*team\b/i, "Red team"],
  [/\b(?:port|network|service|web)\s+scan\b/i, "Web scan"],
  [/\b(?:code|source)\s+(?:review|audit)\b/i, "Code review"],
  [/\bconfig(?:uration)?\s+(?:review|audit)\b/i, "Config audit"],
  [/\bthreat\s+model(?:ing)?\b/i, "Threat model"],
  [/\b(?:incident|forensic)\s+(?:response|analysis|investigation|triage)\b/i, "Incident analysis"],
  [/\blog\s+(?:analysis|review|investigation|triage)\b/i, "Log analysis"],
  [/\bfuzz(?:ing)?\b/i, "Fuzzing"],
  [/\bexploit\s+(?:test(?:ing)?|check|verification)\b/i, "Exploit check"],
];

function extractSafeTarget(text: string): string | null {
  // Never scan past credentials or pasted email addresses.
  const sensitive = text.search(/\b(?:bearer |(?:api[ _-]?key|password|token|secret)\s*[:=])|\S+@\S+/i);
  const candidate = sensitive < 0 ? text : text.slice(0, sensitive);
  const match = /\bhttps?:\/\/[^\s<>"')\]}]+/i.exec(candidate);
  if (!match) return null;
  const raw = match[0].replace(/[.,;:!?]+$/, "");
  try {
    const parsed = new URL(raw);
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.replace(/^www\./i, "");
    if (!host) return null;
    const isLocal = LOCAL_HOSTS.has(host.toLowerCase()) || host.toLowerCase().endsWith(".local");
    if (isLocal) {
      const firstSeg = parsed.pathname.split("/").filter(Boolean)[0] ?? "";
      if (firstSeg && /^[a-zA-Z0-9][a-zA-Z0-9._-]{1,31}$/.test(firstSeg) && !/^[0-9a-f]{16,}$/i.test(firstSeg)) {
        return firstSeg;
      }
      return parsed.port ? `${host}:${parsed.port}` : host;
    }
    return host;
  } catch {
    return null;
  }
}

function matchSecurityActivity(text: string): string | null {
  for (const [pattern, label] of SECURITY_ACTIVITIES) {
    if (pattern.test(text)) return label;
  }
  const cve = /\b(CVE-\d{4}-\d{4,7})\b/i.exec(text);
  return cve ? cve[1]!.toUpperCase() : null;
}

function clipTitle(raw: string): string {
  const [first, ...rest] = Array.from(raw);
  const title = Array.from((first ?? "").toUpperCase() + rest.join(""));
  if (title.length <= 60) return title.join("");
  const prefix = title.slice(0, 59).join("");
  return (title[59] === " " ? prefix : prefix.replace(/\s+\S*$/, "")) + "…";
}

export function chatSubject(message: string): string {
  const fallback = "New conversation";
  const line = message.trim().slice(0, 512).split(/[\r\n]/, 1)[0] ?? "";
  if (/^(?:~~~|\x60\x60\x60|-----BEGIN)/.test(line)) return fallback;

  const opening = line
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^(?:hi|hey|hello)[,!. ]+/i, "")
    .replace(/^(?:hal|sal)[,:!.] +/i, "")
    .replace(/^(?:could you |can you |would you |i (?:want|need|would like) to |i['’]d like to )/i, "")
    .replace(/^(?:please )?(?:help me (?:to )?)?/i, "");

  // For security/survey tasks aimed at a safe target URL, derive a concise "Activity · Target" title.
  const activity = matchSecurityActivity(opening);
  if (activity) {
    const target = extractSafeTarget(opening);
    if (target) return clipTitle(`${activity} · ${target}`);
  }

  // Strip verbose imperative boilerplate on security tasks so titles focus on the action, not filler.
  const focused = opening.replace(
    /^(?:perform|conduct|run|execute|make|do|start|launch)\s+(?:a\s+|an\s+|the\s+)?(?:(?:comprehensive|authorized|authorised|non-destructive|nondestructive|full|complete|thorough|detailed|deep|quick|basic|initial|safe)[,\s]+)*(?=(?:web|api|penetration|pen[\s-]?test|pentest|field|security|vulnerability|vuln|recon|port|network|service|red\s*team|exploit|fuzz|code|config|threat|incident|log)\b)/i,
    "",
  );

  // Omit common pasted addresses and credential assignments from the sidebar.
  const cut = focused.search(/\b(?:https?:\/\/|www\.|bearer |(?:api[ _-]?key|password|token|secret)\s*[:=])|\S+@\S+|[\w-]{32,}/i);
  const safe = cut < 0 ? focused : focused.slice(0, cut).trim().replace(/\s+(?:for|at|from|to|on|with|in|by|against|of)$/i, "");
  const subject = safe.split(/[.!?](?=\s|$)|[。！？]/, 1)[0]?.trim();
  if (!subject) return activity ? clipTitle(activity) : fallback;
  return clipTitle(subject);
}
