import type { KnowledgeReferenceSource } from "../contracts/index.ts";

/** A normal operational step can expand its method context only within the run budget. */
export const ASSESSMENT_METHOD_UNITS = 1200;

const legacyWebTopics: Readonly<Record<string, string>> = {
  "web-reconnaissance-method.md": "method-web-reconnaissance",
  "tls-and-header-posture.md": "method-tls-headers",
  "authentication-and-session-observation.md": "method-auth-session",
  "access-control-observation.md": "method-access-control",
  "injection-and-input-observation.md": "method-injection",
  "ssrf-and-outbound-observation.md": "method-outbound-requests",
  "client-side-observation.md": "method-client-side",
  "api-and-client-structure.md": "method-api-structure",
  "version-and-cve-triage.md": "method-cve-triage",
  "web-hardening-baseline.md": "method-web-hardening",
  "scanner-alert-triage.md": "method-scanner-alert-triage",
  "web-threat-model-checklist.md": "method-web-threat-model",
};

/** Older installed editions keep their pinned content and get the same routing as new editions. */
export function methodCategories(reference: KnowledgeReferenceSource): readonly string[] {
  const categories = (reference.categories ?? []).filter(category => category.startsWith("method-"));
  if (categories.length) return categories;
  if (reference.extensionId === "knowledge-pack.odyssey-web-assessment" || reference.extensionId === "knowledge-pack.odyssey-defensive-web-baseline") {
    const topic = legacyWebTopics[reference.referenceId.split("#")[1] ?? ""];
    if (topic) return [topic];
  }
  return [];
}

const questionTopics: readonly (readonly [string, RegExp])[] = [
  ["method-fuzz-crash", /\b(?:fuzz(?:ing|er)|crash triage|sanitizer (?:report|diagnostic)|crash signature|seed corpus)\b/i],
  ["method-malware-static", /\b(?:malware (?:static )?analysis|static malware|suspicious (?:binary|artifact|sample)|malware triage|yara match)\b/i],
  ["method-cloud-identity", /\b(?:cloud (?:security|identity|iam|policy|configuration)|iam (?:policy|review|permissions?)|identity policy|effective cloud permission|cloud access)\b/i],
  ["method-network-directory", /\b(?:network (?:security|assessment|topology|segmentation)|active directory|directory.service|identity graph|network reachability)\b/i],
  ["method-mobile-artifact", /\b(?:mobile (?:application|app|security|artifact)|android (?:app|manifest|package)|ios (?:app|bundle)|apk (?:analysis|review))\b/i],
  ["method-source-audit", /\b(?:source.code (?:security )?audit|security code review|source.to.sink|taint analysis|patch.diff|code auditing|code audit)\b/i],
  ["method-cve-research", /\b(?:cve (?:research|hunting|applicability)|research cve|affected (?:version|range)|backports?|patch applicability|advisory applicability)\b/i],
  ["method-digital-forensics", /\b(?:digital forensics|forensic (?:artifacts?|analysis|images?)|disk images?|pcaps?|packet captures?|chain of custody|forensic timeline|incident reconstruction)\b/i],
  ["method-binary-firmware", /\b(?:binary (?:analysis|audit|firmware)|firmware|reverse engineering|disassembl(?:y|e)|decompil(?:ation|er)|crash dumps?|binary format)\b/i],
  ["method-api-authorization", /\b(?:api (?:security|authorization|access control|authorization review|testing)|role (?:and object )?matrix|object authorization|schema.based (?:analysis|review)|bola|idor)\b/i],
  ["method-assessment", /\b(?:security assessment|pentest|penetration test|threat model|assessment plan|rules of engagement|attack surface)\b/i],
  ["method-web-reconnaissance", /\b(?:web (?:assessment|reconnaissance|surface)|site survey|website assessment)\b/i],
  ["method-tls-headers", /\b(?:tls|hsts|security headers?|certificates?|clickjacking|referrer.policy)\b/i],
  ["method-auth-session", /\b(?:authentication|login|sessions?|cookies?|samesite|httponly)\b/i],
  ["method-access-control", /\b(?:access control|authorization|idor|bola|object access)\b/i],
  ["method-injection", /\b(?:injection|sql errors?|stack traces?)\b/i],
  ["method-outbound-requests", /\b(?:ssrf|outbound requests?|open redirects?|webhooks?)\b/i],
  ["method-client-side", /\b(?:xss|cross.site scripting|client.side|reflection|dom)\b/i],
  ["method-api-structure", /\b(?:api|openapi|graphql|swagger|cors)\b/i],
  ["method-cve-triage", /\b(?:cve|advisory|version disclosure|patch applicability)\b/i],
  ["method-web-threat-model", /\b(?:web threat model|application threat model)\b/i],
  ["method-scanner-alert-triage", /\b(?:scanner alerts?|web alert triage|scan alerts?)\b/i],
  ["method-web-hardening", /\b(?:hardening|remediation|ret(?:est|esting))\b/i],
  ["method-sandbox-analysis", /\b(?:sandbox|isolated (?:analysis|worker|tool)|python script|tool output|script repair|artifact analysis)\b/i],
  ["method-investigation-correlation", /\b(?:investigat(?:ion|e|ing)|incident|forensic|timeline|correlat(?:ion|e|ing)|event logs?|alert triage)\b/i],
  ["method-osint-source-evaluation", /\b(?:osint|open.source intelligence|public sources?|source reliability|entity resolution)\b/i],
  ["method-vulnerability-validation", /\b(?:false positives?|vulnerability validation|validate (?:a |the )?(?:finding|vulnerability)|exploitability|retest)\b/i],
];

export function methodTopicsForQuestion(text: string): string[] {
  return questionTopics.filter(([, pattern]) => pattern.test(text)).map(([topic]) => topic);
}

const specialistOverlap: Readonly<Record<string, readonly string[]>> = {
  "method-cve-research": ["method-cve-triage"],
  "method-digital-forensics": ["method-investigation-correlation"],
  "method-api-authorization": ["method-api-structure", "method-access-control"],
  "method-fuzz-crash": ["method-sandbox-analysis"],
  "method-malware-static": ["method-binary-firmware", "method-sandbox-analysis"],
};

/** Topics determine eligibility, priority determines order. Explicit operator selections remain eligible. */
export function routeKnowledgeMethods(documents: readonly KnowledgeReferenceSource[], topics: readonly string[], explicitIds: readonly string[] = [], operational = false) {
  const explicit = new Set(explicitIds);
  const ranks = new Map(topics.map((topic, index) => [topic, index]));
  const availableTopics = new Set(documents.flatMap(methodCategories));
  // Prefer one qualified, more specific method over overlapping generic navigation.
  // Without an enabled specialist, the existing general method remains eligible.
  const covered = new Set(topics.filter(topic => availableTopics.has(topic)).flatMap(topic => specialistOverlap[topic] ?? []));
  const rank = (document: KnowledgeReferenceSource) => Math.min(Infinity, ...methodCategories(document).map(category => covered.has(category) ? Infinity : ranks.get(category) ?? Infinity));
  const selected: KnowledgeReferenceSource[] = [];
  const omitted: KnowledgeReferenceSource[] = [];
  for (const document of documents) {
    if (explicit.has(document.referenceId) || document.extensionType === "mcp-server" ||
      Number.isFinite(rank(document)) || (!operational && methodCategories(document).length === 0)) selected.push(document);
    else omitted.push(document);
  }
  const preferred = selected.filter(document => Number.isFinite(rank(document))).sort((a, b) => rank(a) - rank(b) || (a.priority ?? 100) - (b.priority ?? 100)).map(document => document.referenceId);
  return { selected, omitted, preferred };
}

/** Brief decision checks for the currently selected method, outside reference data.
 * These apply to arbitrary investigations rather than prescribing a conclusion. */
export function methodEvidenceFraming(topics: readonly string[]): string {
  const chosen = new Set(topics);
  const lines: string[] = [];
  if (topics.length) lines.push("For citations, copy each source record label exactly. Use only labels from the supplied observations, without titles, internal IDs or method references.");
  if (chosen.has("method-digital-forensics") || chosen.has("method-investigation-correlation")) {
    lines.push("Count distinct events separately from log rows and copies. UTC = local occurrence time minus timezone offset. Compare normalized instants and preserve unresolved ties.");
  }
  if (chosen.has("method-osint-source-evaluation")) lines.push("Count each independent original source once. Association and controller identity are separate claims. When no record identifies the requested person or controller, attribution is unknown.");
  if (chosen.has("method-source-audit")) lines.push("A supported injection claim requires a reachable unguarded sink. A correctly bound input is contrary evidence; keep the claim unresolved if a different unsafe path lacks evidence.");
  if (chosen.has("method-cve-research")) lines.push("For a downstream build, exact vendor patch evidence overrides the upstream range. If a matching installed build contains the fix, report affected=no and version-only evidence insufficient; missing or conflicting patch status is unknown.");
  if (chosen.has("method-binary-firmware")) lines.push("Strings and static metadata establish observed contents, not reachable execution. Feature activation without behavior or configuration evidence remains unknown.");
  if (chosen.has("method-api-authorization")) lines.push("Check the actual protected data returned and expected identity. An error body or authentication challenge does not show protected-object access; bypass remains unconfirmed without evidence of unauthorized access.");
  if (chosen.has("method-fuzz-crash")) lines.push("Group reports sharing the same normalized crash signature; a crash without impact evidence leaves exploitability unknown.");
  if (chosen.has("method-malware-static")) lines.push("Static indicators are observations. Unknown behavior and attribution remain unknown without supporting behavior evidence.");
  if (chosen.has("method-cloud-identity")) lines.push("An applicable explicit deny overrides an allow. Unresolved policy conditions prevent a supported effective-access claim.");
  if (chosen.has("method-network-directory")) lines.push("A configured route or directory graph edge does not establish observed reachability or effective privilege.");
  if (chosen.has("method-mobile-artifact")) lines.push("A declared component or requested permission does not establish an observed grant or unauthorized behavior.");
  return lines.length ? " " + lines.join(" ") : "";
}

/** A bounded JSON object is requested only when the operator explicitly names it. */
export function explicitJsonObjectRequest(text: string): boolean {
  return /\b(?:return|respond(?: with)?|output|provide|produce)\s+(?:(?:only|just|a|one|single|valid)\s+)*JSON\s*(?:object\b|\{)/i.test(text);
}
