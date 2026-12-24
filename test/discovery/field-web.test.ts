import { expect, test } from "bun:test";
import { sha256Digest, validateObservationRecord, type EvidenceRecord, type ObservationRecord } from "../../src/contracts/index.ts";
import { FIELD_WEB_SERVICE, FIELD_WEB_USER_AGENT, parseFieldWebAcquisition, type FieldWebAcquisition, type FieldWebCookie, type FieldWebHeader } from "../../src/contracts/field-web.ts";
import { FIELD_WEB_ENGAGEMENT_DECLARATION, FIELD_WEB_QUESTION, applyFieldWebChecks, fieldWebCheckSeverity, observeFieldWebRecords,
  requireFieldWebRecord, runFieldWebChecks } from "../../src/discovery/web-engagement/field.ts";

const now = "2026-12-22T12:00:00.000Z";

const tls = { version: "TLSv1.3", cipher: "TLS_AES_128_GCM_SHA256", authorized: true, authorizationError: null, subject: "CN=example.test",
  issuer: "CN=Example Lab CA", validFrom: "Jan  1 00:00:00 2026 GMT", validTo: "Feb  5 00:00:00 2027 GMT", daysRemaining: 400, subjectAltNames: ["DNS:example.test"] };

function acquisition(overrides: Partial<FieldWebAcquisition> = {}): FieldWebAcquisition {
  return parseFieldWebAcquisition({ schemaVersion: "field-web-acquisition-v1", serviceId: FIELD_WEB_SERVICE, scopeId: "scope-0",
    origin: "https://example.test", path: "/", method: "GET", operation: "web.fetch", outcome: "observed", detail: null, status: 200,
    contentType: "text/html; charset=utf-8", headers: [], cookies: [], redirectTarget: null, redirectInScope: null, tls,
    addresses: ["203.0.113.10"], addressClass: "public", title: "Example", text: "Example page", redactions: 0, sensitive: false,
    links: [], forms: [], scripts: [], technologies: [], checks: [], bodyBytes: 14, bodyTruncated: false,
    originalDigest: sha256Digest("example page\n"), originalBytes: 14, timingMs: 120,
    transport: { kind: "http-client", requestCount: 1, redirectFollowed: false, userAgent: FIELD_WEB_USER_AGENT }, ...overrides });
}

function record(value: FieldWebAcquisition, overrides: Partial<EvidenceRecord> = {}): EvidenceRecord {
  const rawContent = JSON.stringify(value);
  return { evidenceId: "ev-field-1", missionId: "mission-field", runId: "run-field", artifactKind: "response", mediaType: "application/json",
    basis: "observed", synthetic: false, trustClass: "untrusted-artifact", contentHash: sha256Digest(rawContent),
    byteLength: new TextEncoder().encode(rawContent).length, rawContent,
    provenance: { sourceId: value.scopeId, sourceRevision: sha256Digest("action"), sourcePath: null, acquisitionMethod: "field-web-fetch",
      capturedAt: null, ingestedAt: now, derivationLinks: [], relationships: [] }, ...overrides };
}

const header = (name: string, value: string): FieldWebHeader => ({ name, value });
const cookie = (name: string, flags: Partial<FieldWebCookie> = {}): FieldWebCookie => ({ name, domain: null, path: "/", secure: false, httpOnly: false, sameSite: null, ...flags });
const status = (a: FieldWebAcquisition, id: string) => runFieldWebChecks(a).find(check => check.id === id)?.status;

test("field web domain declares the survey scope as far as the depth permits and its non-goals", () => {
  expect(FIELD_WEB_ENGAGEMENT_DECLARATION.domainId).toBe("field-web");
  expect(FIELD_WEB_ENGAGEMENT_DECLARATION.status).toBe("field-authorized");
  expect(FIELD_WEB_ENGAGEMENT_DECLARATION.implementedQuestionIds).toEqual([FIELD_WEB_QUESTION.questionId]);
  expect(FIELD_WEB_ENGAGEMENT_DECLARATION.allowedOperations).toEqual(["web.fetch", "web.inspect", "network.fetch", "persistence.local", "python.run", "shell.run"]);
  // A shell command is admitted as a whole (ADR 0093); packet-level scanning and credential collection stay forbidden.
  expect(FIELD_WEB_ENGAGEMENT_DECLARATION.forbiddenOperations).toEqual(["network.scan", "credential.collect", "command.run", "mcp.invoke"]);
  expect(FIELD_WEB_QUESTION.nonGoals).toContain("Requests outside the approved origins");
});

test("missing security headers, weak cookies and trusted TLS are derived only from the observed response", () => {
  const a = acquisition({ cookies: [cookie("sid"), cookie("theme", { secure: true, httpOnly: true, sameSite: "lax" })] });
  const checks = runFieldWebChecks(a);
  const by = Object.fromEntries(checks.map(check => [check.id, check]));
  expect(by.hsts!.status).toBe("fail");
  expect(by["x-content-type-options"]!.status).toBe("fail");
  expect(by["frame-protection"]!.status).toBe("fail");
  expect(by["referrer-policy"]!.status).toBe("fail");
  expect(by["cookie-secure"]!.status).toBe("fail");
  expect(by["cookie-secure"]!.detail).toContain("sid");
  expect(by["cookie-secure"]!.detail).not.toContain("theme");
  expect(by["cookie-httponly"]!.status).toBe("fail");
  expect(by["cookie-samesite"]!.status).toBe("fail");
  expect(by["tls-trust"]!.status).toBe("pass");
  expect(by["tls-expiry"]!.status).toBe("pass");
  expect(by["version-disclosure"]!.status).toBe("pass");
  expect(by["https-redirect"]).toBeUndefined();
  for (const check of checks) expect(check.detail.length).toBeLessThanOrEqual(512);
});

test("present headers pass, short HSTS fails and the frame check accepts either mechanism", () => {
  const headers = [header("strict-transport-security", "max-age=31536000; includeSubDomains"), header("x-content-type-options", "nosniff"),
    header("content-security-policy", "default-src 'self'; frame-ancestors 'none'"), header("referrer-policy", "strict-origin-when-cross-origin")];
  const a = acquisition({ headers });
  expect(status(a, "hsts")).toBe("pass");
  expect(status(a, "x-content-type-options")).toBe("pass");
  expect(status(a, "frame-protection")).toBe("pass");
  expect(status(a, "referrer-policy")).toBe("pass");
  expect(status(acquisition({ headers: [header("x-frame-options", "SAMEORIGIN")] }), "frame-protection")).toBe("pass");
  expect(status(acquisition({ headers: [header("strict-transport-security", "max-age=600")] }), "hsts")).toBe("fail");
  expect(status(acquisition({ headers: [header("referrer-policy", "unsafe-url")] }), "referrer-policy")).toBe("fail");
});

test("untrusted or expiring certificates, version disclosure, listings and errors are reported with their facts", () => {
  const untrusted = acquisition({ tls: { ...tls, authorized: false, authorizationError: "SELF_SIGNED_CERT_IN_CHAIN" } });
  expect(status(untrusted, "tls-trust")).toBe("fail");
  expect(runFieldWebChecks(untrusted).find(check => check.id === "tls-trust")?.detail).toContain("SELF_SIGNED_CERT_IN_CHAIN");
  expect(status(acquisition({ tls: { ...tls, daysRemaining: -3 } }), "tls-expiry")).toBe("fail");
  expect(status(acquisition({ tls: { ...tls, daysRemaining: 12 } }), "tls-expiry")).toBe("fail");
  expect(status(acquisition({ tls: { ...tls, daysRemaining: 30 } }), "tls-expiry")).toBe("info");
  expect(status(acquisition({ tls: { ...tls, version: "unavailable", authorized: false, authorizationError: "handshake-failed: ECONNREFUSED", daysRemaining: null } }), "tls-trust")).toBe("fail");
  const versions = acquisition({ headers: [header("server", "nginx/1.18.0"), header("x-powered-by", "PHP/8.1")], technologies: ["WordPress"] });
  expect(status(versions, "version-disclosure")).toBe("fail");
  expect(runFieldWebChecks(versions).find(check => check.id === "version-disclosure")?.detail).toContain("nginx/1.18.0");
  expect(status(acquisition({ headers: [header("server", "cloudflare")] }), "version-disclosure")).toBe("info");
  const listing = acquisition({ title: "Index of /backup", text: "Index of /backup Name Last modified Size" });
  expect(status(listing, "directory-listing")).toBe("fail");
  expect(status(acquisition({ status: 503 }), "server-error")).toBe("info");
  expect(status(acquisition({ headers: [header("www-authenticate", "Basic realm=\"Admin\"")] }), "authentication-challenge")).toBe("info");
});

test("sensitive exposure is the only high-severity check and is withheld from text", () => {
  const exposed = acquisition({ path: "/.git/HEAD", contentType: "text/plain", sensitive: true, text: "", title: null, links: [], status: 200, tls });
  const check = runFieldWebChecks(exposed).find(item => item.id === "sensitive-exposure");
  expect(check?.status).toBe("fail");
  expect(check?.detail).toContain("withheld");
  expect(fieldWebCheckSeverity("sensitive-exposure")).toBe("high");
  expect(fieldWebCheckSeverity("hsts")).toBe("medium");
  expect(fieldWebCheckSeverity("x-content-type-options")).toBe("low");
  expect(fieldWebCheckSeverity("robots")).toBe("info");
  expect(fieldWebCheckSeverity("not-a-check")).toBe("info");
  expect(status(acquisition({ path: "/.env", status: 404, tls }), "sensitive-exposure")).toBe("pass");
  expect(status(acquisition({ path: "/.env", status: 200, contentType: "text/html" }), "sensitive-exposure")).toBe("unknown");
});

test("plain HTTP origins are flagged unless they redirect to HTTPS and robots rules are counted", () => {
  const http = (overrides: Partial<FieldWebAcquisition>) => acquisition({ origin: "http://example.test", tls: null, ...overrides });
  expect(status(http({}), "https-redirect")).toBe("fail");
  expect(status(http({ status: 301, redirectTarget: "https://example.test/" }), "https-redirect")).toBe("pass");
  expect(status(http({ path: "/login" }), "https-redirect")).toBeUndefined();
  const robots = http({ path: "/robots.txt", contentType: "text/plain", title: null, text: "User-agent: * Disallow: /admin Disallow: /private/" });
  const check = runFieldWebChecks(robots).find(item => item.id === "robots");
  expect(check?.status).toBe("info");
  expect(check?.detail).toContain("2 Disallow");
  expect(status(acquisition({ cookies: [] }), "cookie-secure")).toBe("info");
});

test("checks are attached inside the strict acquisition and non-observed acquisitions carry none", () => {
  const applied = applyFieldWebChecks(acquisition());
  expect(applied.checks.length).toBeGreaterThan(3);
  expect(() => parseFieldWebAcquisition(applied)).not.toThrow();
  expect(applied.text).toBe("Example page");
  const denied = acquisition({ outcome: "scope-denied", detail: "target-host-not-allowed", status: null, contentType: null, tls: null, addresses: [], addressClass: null,
    title: null, text: "", originalDigest: null, originalBytes: null, bodyBytes: 0, transport: { kind: "none", requestCount: 0, redirectFollowed: false, userAgent: FIELD_WEB_USER_AGENT } });
  expect(applyFieldWebChecks(denied).checks).toEqual([]);
  // A page whose surface nearly fills the reservation still yields a valid record.
  const large = acquisition({ text: "x".repeat(7900), checks: [], links: Array.from({ length: 40 }, (_, index) => ({ target: "https://example.test/" + "a".repeat(60) + index, inScope: true, excluded: false })) });
  expect(parseFieldWebAcquisition(applyFieldWebChecks(large)).text.length).toBeGreaterThan(1000);
});

test("evidence must match the field acquisition contract before any observation is derived", () => {
  expect(requireFieldWebRecord(record(acquisition())).scopeId).toBe("scope-0");
  expect(() => requireFieldWebRecord(record(acquisition(), { synthetic: true }))).toThrow();
  expect(() => requireFieldWebRecord(record(acquisition(), { provenance: { ...record(acquisition()).provenance, acquisitionMethod: "owned-web-fixture-http" } }))).toThrow();
  expect(() => requireFieldWebRecord(record(acquisition(), { contentHash: sha256Digest("other") }))).toThrow();
  expect(() => requireFieldWebRecord(record(acquisition({ operation: "web.inspect" }), { provenance: { ...record(acquisition()).provenance, acquisitionMethod: "field-web-fetch" } }))).toThrow();
  expect(() => requireFieldWebRecord({ ...record(acquisition()), rawContent: "{}" })).toThrow();
});

test("observations are deterministic, unique per check and explicitly non-synthetic", () => {
  const observations = observeFieldWebRecords(record(applyFieldWebChecks(acquisition({ path: "/login" }))), now);
  expect(observations.length).toBeGreaterThan(8);
  for (const observation of observations) {
    expect(observation.kind).toBe("observation");
    expect(() => validateObservationRecord(observation)).not.toThrow();
    expect(observation.synthetic).toBe(false);
    expect(observation.domainId).toBe("field-web");
    expect(observation.evidenceRefs.length).toBe(1);
  }
  expect(new Set(observations.map(item => item.observationId)).size).toBe(observations.length);
  expect(new Set(observations.map(item => item.propositionKey)).size).toBe(observations.length);
  const check = observations.find(item => item.propositionKey.endsWith(".hsts"))!;
  expect(check.statement).toContain("hsts");
  const again = observeFieldWebRecords(record(applyFieldWebChecks(acquisition({ path: "/login" }))), now);
  expect(again).toEqual(observations);
  const other = observeFieldWebRecords(record(applyFieldWebChecks(acquisition({ path: "/" }))), now);
  expect(other.find(item => item.propositionKey.endsWith(".hsts"))!.propositionKey).not.toBe(check.propositionKey);
  expect(() => observeFieldWebRecords(record(acquisition(), { provenance: { ...record(acquisition()).provenance, acquisitionMethod: "owned-web-fixture-http" } }), now)).toThrow();
  const typed: readonly ObservationRecord[] = observations;
  expect(typed[0]?.basis).toBe("observed");
});
