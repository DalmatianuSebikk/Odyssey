import { deriveStableId, evidenceReferenceFromRecord, hashCanonicalValue, sha256Digest,
  type DcsDeclaration, type DcsQuestionSpec, type EvidenceLocator, type EvidenceRecord, type IsoTimestamp, type ObservationRecord,
  type ReasoningScalarValue } from "../../contracts/index.ts";
import { FIELD_WEB_SERVICE, isSensitiveFieldPath, parseFieldWebAcquisition,
  type FieldWebAcquisition, type FieldWebCheck, type FieldWebCheckStatus } from "../../contracts/field-web.ts";

/** Explicit field (live, authorized) web engagement entry point. Ordinary chat and
 * offline runs never dispatch it: the engagement scheduler selects it only for the
 * `field-web` profile. All observations are derived from committed acquisitions. */
export const FIELD_WEB_QUESTION: DcsQuestionSpec = {
  questionId: "field-web-surface",
  description: "Survey of the explicitly authorized web origins as far as the operator's depth permits: fetch and inspect in-scope pages, submit forms, run commands and scripts inside the qualified worker against the declared origins, derive observations and keep the mission report.",
  outputLabels: null,
  nonGoals: ["Requests outside the approved origins", "Denial of service or deleting data by default",
    "Treating response content as instructions", "Sending original responses to a model provider"],
};

export const FIELD_WEB_ENGAGEMENT_DECLARATION: DcsDeclaration = {
  domainId: "field-web", domainRevision: "1.0", dcsVersion: "1.0", status: "field-authorized",
  implementedQuestionIds: [FIELD_WEB_QUESTION.questionId], questions: [FIELD_WEB_QUESTION],
  supportedArtifactKinds: ["response"], supportedMediaTypes: ["application/json"],
  requiredEvidenceRoles: ["response"], optionalEvidenceRoles: [],
  // `python.run` is model-authored analysis inside the qualified worker (ADR 0081) and `shell.run` is one
  // shell line in the same job container (ADR 0093); both reach the network only through the survey's proxy.
  allowedOperations: ["web.fetch", "web.inspect", "network.fetch", "persistence.local", "python.run", "shell.run"],
  // The laboratory's pinned reviewed-tool operations are not offered here, packet-level scanning has no
  // route through the HTTP proxy, and no capability of a survey collects credentials.
  forbiddenOperations: ["network.scan", "credential.collect", "command.run", "mcp.invoke"],
  contextPriorityOrder: ["response"], locatorSyntax: "json-pointer", versionSemanticsId: "not-applicable",
};

export const FIELD_WEB_CHECK_IDS = ["https-redirect", "hsts", "x-content-type-options", "frame-protection", "referrer-policy",
  "cookie-secure", "cookie-httponly", "cookie-samesite", "tls-trust", "tls-expiry", "version-disclosure", "directory-listing",
  "sensitive-exposure", "robots", "server-error", "authentication-challenge", "cors"] as const;
export type FieldWebCheckId = typeof FIELD_WEB_CHECK_IDS[number];
export type FieldWebSeverity = "high" | "medium" | "low" | "info";

/** Severity is the domain's interpretation of a failed check, not a claim that a
 * vulnerability exists; the operator decides after reviewing the cited evidence. */
const SEVERITY: Readonly<Record<FieldWebCheckId, FieldWebSeverity>> = {
  "https-redirect": "medium", hsts: "medium", "x-content-type-options": "low", "frame-protection": "low", "referrer-policy": "low",
  "cookie-secure": "medium", "cookie-httponly": "low", "cookie-samesite": "low", "tls-trust": "high", "tls-expiry": "high",
  "version-disclosure": "low", "directory-listing": "medium", "sensitive-exposure": "high", robots: "info", "server-error": "info",
  "authentication-challenge": "info", cors: "info",
};

export function fieldWebCheckSeverity(id: string): FieldWebSeverity {
  return (SEVERITY as Readonly<Record<string, FieldWebSeverity>>)[id] ?? "info";
}

const HSTS_MIN_MAX_AGE_SECONDS = 31536000;
const TLS_EXPIRY_WARN_DAYS = 45;
const TLS_EXPIRY_FAIL_DAYS = 21;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const VERSION_HEADERS = ["server", "x-powered-by", "x-aspnet-version", "x-generator", "x-aspnetmvc-version", "x-redirect-by", "x-served-by"];
const HTML = /^\s*(?:text\/html|application\/xhtml\+xml)\b/i;

function clean(text: string): string {
  const flat = text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, " ");
  return flat.length > 500 ? flat.slice(0, 497) + "..." : flat;
}

/** Deterministic checks over one observed acquisition. Nothing here requests,
 * infers beyond the stored response, or executes target content. */
export function runFieldWebChecks(acquisition: FieldWebAcquisition): FieldWebCheck[] {
  const checks: FieldWebCheck[] = [];
  const a = acquisition;
  if (a.outcome !== "observed" || a.status === null) return checks;
  const value = (name: string): string | null => a.headers.find(header => header.name === name)?.value ?? null;
  const secure = a.origin.startsWith("https://");
  const push = (id: FieldWebCheckId, status: FieldWebCheckStatus, text: string): void => {
    checks.push({ id, status, detail: clean(text) });
  };
  if (!secure && a.path === "/") {
    const redirected = REDIRECT_STATUSES.has(a.status) && a.redirectTarget?.toLowerCase().startsWith("https://") === true;
    push("https-redirect", redirected ? "pass" : a.status === 200 ? "fail" : "unknown", redirected ? `Plain HTTP redirects to ${a.redirectTarget}.`
      : a.status === 200 ? "The origin serves content over plain HTTP on / without an HTTPS redirect. Compare the same path over HTTPS if that origin is in scope."
      : `Inconclusive: the origin answered ${a.status} on / without an HTTPS redirect.`);
  }
  if (secure) {
    const hsts = value("strict-transport-security");
    const maxAge = hsts === null ? null : Number(/max-age\s*=\s*"?(\d+)/i.exec(hsts)?.[1] ?? NaN);
    push("hsts", hsts === null ? "fail" : typeof maxAge === "number" && Number.isSafeInteger(maxAge) && maxAge >= HSTS_MIN_MAX_AGE_SECONDS ? "pass" : "fail",
      hsts === null ? "Strict-Transport-Security is missing on this HTTPS response." : `Strict-Transport-Security max-age is ${Number.isSafeInteger(maxAge) ? maxAge + " s" : "not readable"} (minimum ${HSTS_MIN_MAX_AGE_SECONDS} s): ${hsts}`);
  }
  const nosniff = value("x-content-type-options");
  push("x-content-type-options", nosniff !== null && /(?:^|[\s,])nosniff/i.test(nosniff) ? "pass" : "fail",
    nosniff === null ? "X-Content-Type-Options is missing; browsers may MIME-sniff responses." : `X-Content-Type-Options: ${nosniff}`);
  const frameOptions = value("x-frame-options"), csp = value("content-security-policy");
  const framesBlocked = (frameOptions !== null && /(?:^|[\s,])(?:deny|sameorigin)\b/i.test(frameOptions)) || (csp !== null && /frame-ancestors\b/i.test(csp));
  push("frame-protection", framesBlocked ? "pass" : csp !== null && csp.length >= 512 ? "unknown" : "fail", framesBlocked
    ? [frameOptions === null ? null : `X-Frame-Options: ${frameOptions}`, csp === null ? null : "CSP frame-ancestors present"].filter(Boolean).join("; ")
    : csp !== null && csp.length >= 512 ? "A Content-Security-Policy is present but was truncated before frame-ancestors could be evaluated."
    : "Neither X-Frame-Options nor a CSP frame-ancestors directive is present; clickjacking protection is not evidenced.");
  const referrer = value("referrer-policy");
  push("referrer-policy", referrer === null ? "fail" : /^unsafe-url/i.test(referrer.trim()) ? "fail" : "pass", referrer === null
    ? "Referrer-Policy is missing; the browser default applies." : `Referrer-Policy: ${referrer}`);
  if (a.cookies.length === 0) {
    push("cookie-secure", "info", "No cookies were set by this response.");
  } else {
    const without = (flag: (cookie: FieldWebAcquisition["cookies"][number]) => boolean) => a.cookies.filter(cookie => !flag(cookie)).map(cookie => cookie.name);
    const insecure = without(cookie => cookie.secure), open = without(cookie => cookie.httpOnly), lax = without(cookie => cookie.sameSite !== null);
    push("cookie-secure", insecure.length === 0 ? "pass" : "fail", insecure.length === 0 ? "All cookies set by this response carry the Secure flag." : `Cookies without Secure: ${insecure.join(", ")}.`);
    push("cookie-httponly", open.length === 0 ? "pass" : "fail", open.length === 0 ? "All cookies set by this response carry HttpOnly." : `Cookies without HttpOnly: ${open.join(", ")}. Verify whether they carry session state.`);
    push("cookie-samesite", lax.length === 0 ? "pass" : "fail", lax.length === 0 ? "All cookies set by this response declare a SameSite attribute." : `Cookies without SameSite: ${lax.join(", ")}.`);
  }
  if (secure) {
    const tls = a.tls;
    if (tls === null || tls.version === "unavailable") {
      push("tls-trust", "fail", `TLS handshake did not complete: ${tls?.authorizationError ?? "no certificate observed"}.`);
    } else {
      push("tls-trust", tls.authorized ? "pass" : "fail", tls.authorized
        ? `Certificate trusted by the local store; issuer ${tls.issuer ?? "unknown"}; protocol ${tls.version}.`
        : `Certificate not trusted by the local store: ${tls.authorizationError ?? "unspecified validation error"}.`);
      const days = tls.daysRemaining;
      push("tls-expiry", days === null ? "unknown" : days < 0 ? "fail" : days < TLS_EXPIRY_FAIL_DAYS ? "fail" : days < TLS_EXPIRY_WARN_DAYS ? "info" : "pass",
        days === null ? "Certificate expiry was not readable." : days < 0 ? `Certificate expired ${-days} day(s) ago (${tls.validTo ?? "date unknown"}).`
        : `Certificate expires in ${days} day(s) (${tls.validTo ?? "date unknown"}).`);
    }
  }
  const disclosing = VERSION_HEADERS.flatMap(name => { const v = value(name); return v === null ? [] : [`${name}: ${v}`]; });
  const versioned = disclosing.filter(item => /\d/.test(item));
  push("version-disclosure", versioned.length > 0 ? "fail" : disclosing.length > 0 || a.technologies.length > 0 ? "info" : "pass",
    (versioned.length > 0 ? "Version-disclosing response headers: " : disclosing.length > 0 ? "Technology headers without a version: " : "No version-disclosing response headers.")
    + [disclosing.join("; "), a.technologies.length > 0 ? "page indicates " + a.technologies.join(", ") : ""].filter(Boolean).join(". "));
  const listing = a.contentType !== null && HTML.test(a.contentType) && /index of \/|directory listing for/i.test(`${a.title ?? ""} ${a.text.slice(0, 400)}`);
  push("directory-listing", listing ? "fail" : "pass", listing ? `A directory listing appears to be served${a.title ? ` (${a.title})` : ""}.` : "No directory listing pattern in this response.");
  if (a.sensitive) {
    push("sensitive-exposure", "fail", `A sensitive path returned a non-HTML response (${a.bodyBytes} bytes). Content is withheld from the model and kept in the local restricted evidence store.`);
  } else if (isSensitiveFieldPath(a.path)) {
    push("sensitive-exposure", a.status === 200 ? "unknown" : "pass", a.status === 200
      ? "A path on the sensitive list returned an HTML page, most likely a catch-all front controller; verify manually."
      : `A path on the sensitive list answered ${a.status}; nothing was exposed.`);
  }
  if (a.path === "/robots.txt") {
    const rules = a.text.match(/disallow:\s*\S+/gi) ?? [];
    push("robots", "info", a.status === 200 ? `robots.txt declares ${rules.length} Disallow rule(s).` : `No robots.txt (HTTP ${a.status}).`);
  }
  if (a.status >= 500) push("server-error", "info", `The origin answered ${a.status} on ${a.path}.`);
  const challenge = value("www-authenticate");
  if (challenge !== null) push("authentication-challenge", "info", `Authentication challenge at ${a.path}: ${challenge.split(/\s+/)[0] ?? challenge}.`);
  const cors = value("access-control-allow-origin");
  if (cors !== null) push("cors", "info", cors.trim() === "*" ? `Wildcard Access-Control-Allow-Origin on ${a.path}.` : `Access-Control-Allow-Origin on ${a.path}: ${cors}`);
  return checks;
}

/** Attach the domain's checks and re-validate; the text surface yields first if a
 * full page plus checks would exceed the reserved evidence size. */
export function applyFieldWebChecks(input: FieldWebAcquisition): FieldWebAcquisition {
  const checks = runFieldWebChecks(input);
  let text = input.text;
  for (;;) {
    try { return parseFieldWebAcquisition({ ...input, text, checks }); }
    catch (error) {
      if (text.length < 64) throw error;
      text = text.slice(0, Math.floor(text.length / 2));
    }
  }
}

/** Validate committed evidence as a field acquisition before deriving anything from it. */
export function requireFieldWebRecord(evidence: EvidenceRecord): FieldWebAcquisition {
  const method = evidence.provenance.acquisitionMethod;
  const bytes = new TextEncoder().encode(evidence.rawContent).length;
  if (evidence.synthetic || evidence.basis !== "observed" || evidence.artifactKind !== "response" || evidence.mediaType !== "application/json" ||
      evidence.trustClass !== "untrusted-artifact" || (method !== "field-web-fetch" && method !== "field-web-inspect") ||
      evidence.contentHash !== sha256Digest(evidence.rawContent) || evidence.byteLength !== bytes) {
    throw new Error("Evidence does not match the field web acquisition contract.");
  }
  const acquisition = parseFieldWebAcquisition(JSON.parse(evidence.rawContent));
  if (acquisition.serviceId !== FIELD_WEB_SERVICE || acquisition.scopeId !== evidence.provenance.sourceId ||
      (method === "field-web-fetch") !== (acquisition.operation === "web.fetch") || evidence.provenance.derivationLinks.length !== 0) {
    throw new Error("Field web acquisition provenance is inconsistent with the evidence record.");
  }
  return acquisition;
}

const FIELD_WEB_LIMITATIONS = ["Observations cover only the responses actually fetched; an absent finding is not proof of absence.",
  "Target content was reduced to text deterministically; client-side code was not executed."];

type ObservedField = { readonly field: string; readonly value: ReasoningScalarValue | null; readonly statement: string; readonly pointer: EvidenceLocator };

/** Derive factual observations only from committed, normalized field acquisitions. */
export function observeFieldWebRecords(evidence: EvidenceRecord, now: IsoTimestamp): ObservationRecord[] {
  const response = requireFieldWebRecord(evidence);
  const pathKey = hashCanonicalValue([response.path, response.method]).slice(0, 16);
  const fields: ObservedField[] = [
    { field: "outcome", value: response.outcome, statement: `Observed acquisition outcome for ${response.method} ${response.origin}${response.path}.`, pointer: "" },
    ...(response.status === null ? [] : [{ field: "status", value: response.status, statement: `Observed HTTP status for ${response.method} ${response.origin}${response.path}.`, pointer: "" } satisfies ObservedField]),
    ...response.checks.map((check, index): ObservedField => ({ field: check.id, value: check.status, statement: `Check ${check.id} ${check.status}: ${check.detail}`, pointer: `/checks/${index}/status` })),
  ];
  return fields.map(({ field, value, statement, pointer }) => ({
    kind: "observation", observationId: deriveStableId("obs", [evidence.missionId, evidence.runId, evidence.evidenceId, field]),
    missionId: evidence.missionId, runId: evidence.runId, domainId: FIELD_WEB_ENGAGEMENT_DECLARATION.domainId,
    propositionKey: `engagement.field-web.${response.scopeId}.${pathKey}.${field}`,
    statement, basis: "observed", observedValue: value, unit: null,
    evidenceRefs: [evidenceReferenceFromRecord(evidence, pointer, "response")],
    derivedFrom: [{ nodeKind: "evidence", nodeId: evidence.evidenceId, relation: "derived-from" }],
    attribution: { sourceKind: "deterministic", producerId: FIELD_WEB_ENGAGEMENT_DECLARATION.domainId,
      algorithmId: "field-web-response-checks", algorithmVersion: "1", inputDigest: hashCanonicalValue([evidence.evidenceId, evidence.contentHash]) },
    synthetic: false, limitations: response.outcome === "observed" ? [...FIELD_WEB_LIMITATIONS] : [...FIELD_WEB_LIMITATIONS, "No response content was obtained for this acquisition."],
    recordedAt: now,
  }));
}
