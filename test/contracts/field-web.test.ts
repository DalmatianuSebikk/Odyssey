import { DEFAULT_FIELD_DEPTH, FIELD_WEB_DEPTHS, fieldWebDepth } from "../../src/contracts/field-web.ts";
import { describe, expect, test } from "bun:test";
import {
  FIELD_WEB_CAPABILITIES, FIELD_WEB_EVIDENCE_MAX_BYTES, FIELD_WEB_SERVICE, FIELD_WEB_USER_AGENT, classifyAddress, fieldScopeEntries,
  FIELD_WEB_MAX_BODY_BYTES, FIELD_WEB_MAX_REQUEST_HEADERS, FIELD_WEB_RATE_PER_MINUTE_GLOBAL, FIELD_WEB_RATE_PER_MINUTE_PER_ORIGIN, FIELD_WEB_WORDLIST,
  emptyFormBody, fieldWebAttemptKey, formFieldNames, isExcludedFieldPath, isFieldWebEvidenceItem, isFieldWebParameters, isSensitiveFieldPath, normalizeFieldWebOrigin,
  parseFieldWebAcquisition, parseFieldWebParameters, parseFieldWebScope, resolveFieldWebTarget,
} from "../../src/contracts/field-web.ts";
import { FIELD_WEB_PROBE_PATHS, FIELD_WEB_PYTHON_CAPABILITIES } from "../../src/contracts/field-web.ts";
import { parseEngagementRevision } from "../../src/contracts/engagement.ts";
import { hashCanonicalValue, sha256Digest } from "../../src/contracts/canonical.ts";
import { LAB_PIN } from "../helpers/engagement.ts";

const scope = parseFieldWebScope({ origins: ["HTTPS://Example.COM:443", "http://10.0.0.5:8080"], excludePaths: ["/logout", "/admin/"], respectRobots: true, allowPrivateAddresses: true });

describe("field web scope", () => {
  test("normalizes origins and rejects anything that is not a bare http(s) origin", () => {
    expect(scope.origins).toEqual(["https://example.com", "http://10.0.0.5:8080"]);
    expect(normalizeFieldWebOrigin("https://example.com/")).toBe("https://example.com");
    for (const bad of ["ftp://example.com", "https://user:pw@example.com", "https://example.com/path", "https://example.com?x=1", "https://example.com/#f", "example.com", "https://", "file:///etc/passwd", "https://exa mple.com"]) {
      expect(() => normalizeFieldWebOrigin(bad)).toThrow();
    }
  });

  test("derives stable pinned scope entries", () => {
    const entries = fieldScopeEntries(scope);
    expect(entries.map(entry => entry.fixtureId)).toEqual(["scope-0", "scope-1"]);
    expect(entries[0]!.contentHash).toBe(hashCanonicalValue({ serviceId: FIELD_WEB_SERVICE, origin: "https://example.com", scopeId: "scope-0" }));
    expect(fieldScopeEntries(parseFieldWebScope({ ...scope, origins: ["https://other.example"] }))[0]!.contentHash).not.toBe(entries[0]!.contentHash);
  });

  test("validates exclusions and flags", () => {
    expect(() => parseFieldWebScope({ ...scope, excludePaths: ["/ok", "no-slash"] })).toThrow();
    expect(() => parseFieldWebScope({ ...scope, excludePaths: ["/dup", "/dup"] })).toThrow();
    expect(() => parseFieldWebScope({ ...scope, excludePaths: new Array(17).fill(0).map((_, i) => `/p${i}`) })).toThrow();
    expect(() => parseFieldWebScope({ ...scope, origins: [] })).toThrow();
    expect(() => parseFieldWebScope({ ...scope, origins: ["https://a.example", "https://a.example"] })).toThrow();
    expect(() => parseFieldWebScope({ ...scope, origins: ["https://a.example", "https://b.example", "https://c.example", "https://d.example", "https://e.example"] })).toThrow();
    expect(() => parseFieldWebScope({ ...scope, respectRobots: "yes" as unknown as boolean })).toThrow();
    expect(() => parseFieldWebScope({ ...scope, extra: true } as unknown as Record<string, unknown>)).toThrow();
    expect(parseFieldWebScope({ ...scope, excludePaths: [] }).excludePaths).toEqual([]);
  });
});

describe("field web parameters and targets", () => {
  const pin = fieldScopeEntries(scope)[0]!;

  test("parses read-only parameters", () => {
    expect(parseFieldWebParameters({ ...pin, path: "/a/b?c=d", method: "GET" })).toEqual({ ...pin, path: "/a/b?c=d", method: "GET" });
    expect(isFieldWebParameters({ ...pin, path: "/", method: "GET" })).toBe(true);
    expect(isFieldWebParameters(pin)).toBe(false);
    expect(isFieldWebParameters(null)).toBe(false);
    for (const bad of [{ ...pin, path: "/", method: "get" }, { ...pin, path: "/", method: "P" }, { ...pin, path: "relative", method: "GET" }, { ...pin, path: "//evil.example/x", method: "GET" },
      { ...pin, path: "/a#frag", method: "GET" }, { ...pin, path: "/a b", method: "GET" }, { ...pin, path: "/" + "x".repeat(2048), method: "GET" }, { ...pin, path: "/", method: "GET", extra: 1 }]) {
      expect(() => parseFieldWebParameters(bad)).toThrow();
    }
    // Which methods a survey may send is a decision of its scope, not of the parser.
    expect(parseFieldWebParameters({ ...pin, path: "/a", method: "POST" })).toEqual({ ...pin, path: "/a", method: "POST" });
  });

  test("carries a request body with its content type and extra headers", () => {
    const headers = [{ name: "x-requested-with", value: "XMLHttpRequest" }];
    const posted = parseFieldWebParameters({ ...pin, path: "/login", method: "POST", body: "user=&pass=", contentType: "application/x-www-form-urlencoded", headers });
    expect(posted).toEqual({ ...pin, path: "/login", method: "POST", body: "user=&pass=", contentType: "application/x-www-form-urlencoded", headers });
    expect(parseFieldWebParameters({ ...pin, path: "/api", method: "PUT", body: "{}", contentType: "application/json" })).toEqual({ ...pin, path: "/api", method: "PUT", body: "{}", contentType: "application/json" });
    expect(parseFieldWebParameters({ ...pin, path: "/a", method: "GET", headers }).headers).toEqual(headers);
    expect(emptyFormBody(["user", "b d"])).toBe("user=&b%20d=");
    expect(formFieldNames("user=&b%20d=&")).toEqual(["user", "b d"]);
    for (const bad of [
      { ...pin, path: "/", method: "POST", body: "a=b" }, { ...pin, path: "/", method: "POST", contentType: "application/json" },
      { ...pin, path: "/", method: "GET", body: "a=b", contentType: "text/plain" }, { ...pin, path: "/", method: "HEAD", body: "a", contentType: "text/plain" },
      { ...pin, path: "/", method: "POST", body: "a=b", contentType: "multipart/form-data" }, { ...pin, path: "/", method: "POST", body: "a\u0000b", contentType: "text/plain" },
      { ...pin, path: "/", method: "POST", body: "x".repeat(FIELD_WEB_MAX_BODY_BYTES + 1), contentType: "text/plain" },
      { ...pin, path: "/", method: "GET", headers: [{ name: "cookie", value: "a=1" }] }, { ...pin, path: "/", method: "GET", headers: [{ name: "authorization", value: "x" }] },
      { ...pin, path: "/", method: "GET", headers: [{ name: "host", value: "x" }] }, { ...pin, path: "/", method: "GET", headers: [{ name: "content-length", value: "1" }] },
      { ...pin, path: "/", method: "GET", headers: [{ name: "X-Token", value: "1" }] }, { ...pin, path: "/", method: "GET", headers: [{ name: "x-token", value: "a\u0000b" }] },
      { ...pin, path: "/", method: "GET", headers: [{ name: "x", value: "1" }, { name: "x", value: "2" }] },
      { ...pin, path: "/", method: "GET", headers: new Array(FIELD_WEB_MAX_REQUEST_HEADERS + 1).fill(0).map((_, i) => ({ name: `x-${i}`, value: "1" })) },
    ]) {
      expect(() => parseFieldWebParameters(bad)).toThrow();
    }
    // A form submitted with other field values is a different request; the same request keeps its key.
    const plain = fieldWebAttemptKey({ ...pin, path: "/login", method: "POST" });
    expect(fieldWebAttemptKey({ ...pin, path: "/login", method: "POST", body: "a=1", contentType: "text/plain" })).not.toBe(plain);
    expect(fieldWebAttemptKey({ ...pin, path: "/login", method: "POST", body: "a=1", contentType: "text/plain" })).toBe(fieldWebAttemptKey({ ...pin, path: "/login", method: "POST", body: "a=1", contentType: "text/plain" }));
    expect(fieldWebAttemptKey({ ...pin, path: "/login", method: "POST", headers })).not.toBe(plain);
    expect(fieldWebAttemptKey({ ...pin, path: "/login", method: "POST" })).not.toBe(fieldWebAttemptKey({ ...pin, path: "/login", method: "PUT" }));
  });

  test("the scope's depth decides which methods an action may use", () => {
    const post = { ...pin, path: "/login", method: "POST", body: "user=", contentType: "application/x-www-form-urlencoded" };
    const resolve = (depth: undefined | "read-only" | "active" | "full", method: string) => resolveFieldWebTarget({ ...scope, ...(depth ? { depth } : {}) }, { ...pin, path: "/", method }, "web.fetch");
    // A revision without a depth is read-only, never more.
    for (const method of ["GET", "HEAD", "OPTIONS"]) expect(resolve(undefined, method)).not.toBeNull();
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) expect(resolve(undefined, method)).toBeNull();
    for (const method of ["POST", "PUT", "PATCH"]) expect(resolve("active", method)).not.toBeNull();
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "PROPFIND"]) expect(resolve("full", method)).not.toBeNull();
    expect(resolve("active", "DELETE")).toBeNull();
    expect(resolve("read-only", "POST")).toBeNull();
    // The target carries the exact request the executor must send.
    const target = resolveFieldWebTarget({ ...scope, depth: "full" }, { ...post, headers: [{ name: "x-test", value: "1" }] }, "web.fetch");
    expect(target).toMatchObject({ method: "POST", url: "https://example.com/login", body: "user=", contentType: "application/x-www-form-urlencoded", headers: [{ name: "x-test", value: "1" }] });
    // The root inspection stays a bare GET.
    expect(resolveFieldWebTarget({ ...scope, depth: "full" }, { ...pin, path: "/", method: "GET", headers: [{ name: "x-test", value: "1" }] }, "web.inspect")).toBeNull();
    expect(resolveFieldWebTarget({ ...scope, depth: "full" }, { ...post, path: "/" }, "web.inspect")).toBeNull();
  });

  test("resolves only pinned, in-scope targets", () => {
    expect(resolveFieldWebTarget(scope, { ...pin, path: "/pages/1", method: "GET" }, "web.fetch")).toEqual({
      scopeId: "scope-0", origin: "https://example.com", scheme: "https", host: "example.com", port: 443, path: "/pages/1", method: "GET", url: "https://example.com/pages/1",
    });
    expect(resolveFieldWebTarget(scope, { ...pin, path: "/", method: "HEAD" }, "web.fetch")?.url).toBe("https://example.com/");
    expect(resolveFieldWebTarget(scope, { ...pin, path: "/", method: "GET" }, "web.inspect")?.url).toBe("https://example.com/");
    const second = fieldScopeEntries(scope)[1]!;
    expect(resolveFieldWebTarget(scope, { ...second, path: "/", method: "GET" }, "web.inspect")).toMatchObject({ origin: "http://10.0.0.5:8080", host: "10.0.0.5", port: 8080, scheme: "http" });
    // Out of scope: wrong pin, foreign scope id, excluded path, wrong inspect shape, non-field operation.
    expect(resolveFieldWebTarget(scope, { ...pin, contentHash: hashCanonicalValue("not-the-scope-pin"), path: "/", method: "GET" }, "web.fetch")).toBeNull();
    expect(resolveFieldWebTarget(scope, { ...pin, fixtureId: "scope-7", path: "/", method: "GET" }, "web.fetch")).toBeNull();
    expect(resolveFieldWebTarget(scope, { ...pin, fixtureId: "web-root", path: "/", method: "GET" }, "web.fetch")).toBeNull();
    expect(resolveFieldWebTarget(scope, { ...pin, path: "/logout", method: "GET" }, "web.fetch")).toBeNull();
    expect(resolveFieldWebTarget(scope, { ...pin, path: "/admin/users", method: "GET" }, "web.fetch")).toBeNull();
    expect(resolveFieldWebTarget(scope, { ...pin, path: "/admin", method: "GET" }, "web.fetch")).not.toBeNull();
    expect(resolveFieldWebTarget(scope, { ...pin, path: "/deep", method: "GET" }, "web.inspect")).toBeNull();
    expect(resolveFieldWebTarget(scope, { ...pin, path: "/", method: "HEAD" }, "web.inspect")).toBeNull();
    expect(resolveFieldWebTarget(scope, { ...pin, path: "/", method: "GET" }, "web.crawl" as never)).toBeNull();
  });
});

describe("address classification", () => {
  test("classifies literal addresses", () => {
    expect(classifyAddress("127.0.0.1")).toBe("loopback");
    expect(classifyAddress("::1")).toBe("loopback");
    expect(classifyAddress("10.1.2.3")).toBe("private");
    expect(classifyAddress("192.168.1.1")).toBe("private");
    expect(classifyAddress("172.20.0.1")).toBe("private");
    expect(classifyAddress("100.64.0.1")).toBe("private");
    expect(classifyAddress("fd00::1")).toBe("private");
    expect(classifyAddress("::ffff:10.0.0.1")).toBe("private");
    expect(classifyAddress("169.254.169.254")).toBe("link-local");
    expect(classifyAddress("fe80::1")).toBe("link-local");
    expect(classifyAddress("172.16.0.1")).toBe("private");
    expect(classifyAddress("172.32.0.1")).toBe("public");
    expect(classifyAddress("93.184.216.34")).toBe("public");
    expect(classifyAddress("2606:2800:220:1:248:1893:25c8:1946")).toBe("public");
    expect(classifyAddress("0.0.0.0")).toBe("unspecified");
    expect(classifyAddress("224.0.0.1")).toBe("multicast");
    expect(classifyAddress("not-an-ip")).toBe("unknown");
    expect(classifyAddress("::ffff:7f00:1")).toBe("loopback");
    expect(classifyAddress("::ffff:a9fe:a9fe")).toBe("link-local");
    expect(classifyAddress("0:0:0:0:0:0:0:1")).toBe("loopback");
    expect(classifyAddress("0:0:0:0:0:0:0:0")).toBe("unspecified");
    expect(classifyAddress("999.10.2.3")).toBe("unknown");
    expect(classifyAddress("dead:beef:bad")).toBe("unknown");

  });
});

const observed = {
  schemaVersion: "field-web-acquisition-v1", serviceId: FIELD_WEB_SERVICE, scopeId: "scope-0", origin: "https://example.com", path: "/", method: "GET", operation: "web.fetch",
  outcome: "observed", detail: null, status: 200, contentType: "text/html; charset=utf-8", headers: [{ name: "server", value: "nginx" }], cookies: [],
  redirectTarget: null, redirectInScope: null, tls: null, addresses: ["93.184.216.34"], addressClass: "public", title: "Example", text: "hello", redactions: 0, sensitive: false,
  links: [{ target: "https://example.com/about", inScope: true, excluded: false }], forms: [], scripts: [], technologies: ["nginx"],
  checks: [{ id: "x-content-type-options", status: "fail", detail: "missing" }], bodyBytes: 5, bodyTruncated: false, originalDigest: hashCanonicalValue({ body: "hello" }),
  originalBytes: 5, timingMs: 42, transport: { kind: "http-client", requestCount: 1, redirectFollowed: false, userAgent: FIELD_WEB_USER_AGENT },
};

describe("field web acquisition", () => {
  test("accepts a well-formed observed acquisition unchanged", () => {
    expect(parseFieldWebAcquisition(observed)).toEqual(observed);
  });

  test("accepts historical receipts and binds new observed pins to their recorded numeric addresses", () => {
    expect(parseFieldWebAcquisition(observed).transport.pinnedAddress).toBeUndefined();
    const pinned = { ...observed, transport: { ...observed.transport, pinnedAddress: "93.184.216.34" } };
    expect(parseFieldWebAcquisition(pinned).transport.pinnedAddress).toBe("93.184.216.34");
    expect(() => parseFieldWebAcquisition({ ...pinned, transport: { ...pinned.transport, pinnedAddress: "127.0.0.1" } })).toThrow();
    expect(() => parseFieldWebAcquisition({ ...pinned, transport: { ...pinned.transport, pinnedAddress: "target.example" } })).toThrow();
  });

  test("rejects inconsistent or oversized records", () => {
    expect(() => parseFieldWebAcquisition({ ...observed, extra: 1 })).toThrow();
    expect(() => parseFieldWebAcquisition({ ...observed, outcome: "observed", status: 99 })).toThrow();
    expect(() => parseFieldWebAcquisition({ ...observed, status: null })).toThrow();
    expect(() => parseFieldWebAcquisition({ ...observed, transport: { ...observed.transport, requestCount: 0 } })).toThrow();
    expect(() => parseFieldWebAcquisition({ ...observed, transport: { ...observed.transport, redirectFollowed: true } })).toThrow();
    expect(() => parseFieldWebAcquisition({ ...observed, headers: [{ name: "set-cookie", value: "a=1" }] })).toThrow();
    expect(() => parseFieldWebAcquisition({ ...observed, cookies: [{ name: "sid", domain: null, path: "/", secure: true, httpOnly: false, sameSite: "lax", value: "x" }] } as unknown as Record<string, unknown>)).toThrow();
    expect(() => parseFieldWebAcquisition({ ...observed, text: "x".repeat(262145) })).toThrow();
    expect(() => parseFieldWebAcquisition({ ...observed, links: new Array(65).fill(0).map(() => ({ target: "https://example.com/", inScope: true, excluded: false })) })).toThrow();
    expect(() => parseFieldWebAcquisition({ ...observed, operation: "web.crawl" })).toThrow();
    expect(() => parseFieldWebAcquisition({ ...observed, operation: "web.inspect", path: "/x" })).toThrow();
    expect(() => parseFieldWebAcquisition({ ...observed, method: "post" })).toThrow();
    expect(() => parseFieldWebAcquisition({ ...observed, headers: [{ name: "x-token", value: "a=1" }], request: { contentType: null, bodyBytes: 0, headers: [{ name: "cookie", value: "a=1" }] } })).toThrow();
    expect(() => parseFieldWebAcquisition({ ...observed, request: { contentType: "text/plain", bodyBytes: FIELD_WEB_MAX_BODY_BYTES + 1, headers: [] } })).toThrow();
  });

  test("records what a request with a body or extra headers sent, and every response header except the credential-bearing ones", () => {
    const request = { contentType: "application/x-www-form-urlencoded", bodyBytes: 6, headers: [{ name: "x-test", value: "1" }] };
    const posted = { ...observed, path: "/login", method: "POST", request, headers: [{ name: "content-security-policy", value: "default-src 'self'" }, { name: "x-powered-by", value: "Express" }] };
    expect(parseFieldWebAcquisition(posted)).toEqual(posted);
    // A receipt may describe a request that carried only extra headers.
    expect(parseFieldWebAcquisition({ ...observed, request: { contentType: null, bodyBytes: 0, headers: [] } })).toMatchObject({ method: "GET", request: { contentType: null, bodyBytes: 0, headers: [] } });
    for (const bad of [
      { ...observed, request: { contentType: "text/plain", bodyBytes: -1, headers: [] } }, { ...observed, request: { contentType: null, bodyBytes: 0, headers: [{ name: "authorization", value: "x" }] } },
      { ...observed, request: { contentType: null, bodyBytes: 0 } },
    ]) {
      expect(() => parseFieldWebAcquisition(bad)).toThrow();
    }
    // A request that was not sent carries no receipt.
    const denied = { ...observed, outcome: "scope-denied", status: null, contentType: null, headers: [], cookies: [], tls: null, addresses: [], addressClass: null, title: null, text: "", links: [], forms: [],
      scripts: [], technologies: [], checks: [], bodyBytes: 0, originalDigest: null, originalBytes: null, timingMs: null, redirectTarget: null, redirectInScope: null,
      transport: { kind: "none", requestCount: 0, redirectFollowed: false, userAgent: FIELD_WEB_USER_AGENT } };
    expect(() => parseFieldWebAcquisition({ ...denied, request })).toThrow();
  });

  test("non-observed outcomes must carry no response content", () => {
    const denied = { ...observed, outcome: "scope-denied", status: null, contentType: null, headers: [], cookies: [], tls: null, addresses: [], addressClass: null, title: null, text: "", links: [], forms: [],
      scripts: [], technologies: [], checks: [], bodyBytes: 0, originalDigest: null, originalBytes: null, timingMs: null, redirectTarget: null, redirectInScope: null,
      transport: { kind: "none", requestCount: 0, redirectFollowed: false, userAgent: FIELD_WEB_USER_AGENT } };
    expect(parseFieldWebAcquisition(denied)).toEqual(denied);
    expect(parseFieldWebAcquisition({ ...denied, outcome: "dns-denied", addresses: ["10.0.0.9"], addressClass: "private", detail: "address class private is outside the approved scope" })).toMatchObject({ outcome: "dns-denied", addressClass: "private" });
    expect(() => parseFieldWebAcquisition({ ...denied, outcome: "dns-failed", addresses: ["10.0.0.9"] })).toThrow();
    expect(() => parseFieldWebAcquisition({ ...denied, detail: "x".repeat(257) })).toThrow();
    expect(() => parseFieldWebAcquisition({ ...observed, detail: "explains a response" })).toThrow();
    expect(() => parseFieldWebAcquisition({ ...denied, text: "leak" })).toThrow();
    expect(() => parseFieldWebAcquisition({ ...denied, transport: { ...denied.transport, requestCount: 1 } })).toThrow();
    const timeout = { ...denied, outcome: "timeout", transport: { ...denied.transport, kind: "http-client", requestCount: 1 } };
    expect(parseFieldWebAcquisition(timeout)).toEqual(timeout);
  });

  test("recognizes field evidence items at trust boundaries", () => {
    const rawContent = JSON.stringify(observed);
    const item = { evidenceId: "e1", artifactKind: "response", mediaType: "application/json", sourceId: "scope-0", sourceRevision: "1", contentHash: sha256Digest(rawContent),
      basis: "observed", synthetic: false, trustClass: "untrusted-artifact", rawContent } as unknown as Parameters<typeof isFieldWebEvidenceItem>[0];
    expect(isFieldWebEvidenceItem(item)).toBe(true);
    expect(isFieldWebEvidenceItem({ ...item, synthetic: true } as unknown as typeof item)).toBe(false);
    expect(isFieldWebEvidenceItem({ ...item, mediaType: "text/html" } as unknown as typeof item)).toBe(false);
    expect(isFieldWebEvidenceItem({ ...item, trustClass: "trusted" } as unknown as typeof item)).toBe(false);
    expect(isFieldWebEvidenceItem({ ...item, rawContent: "{}" } as unknown as typeof item)).toBe(false);
    expect(isFieldWebEvidenceItem({ ...item, rawContent: "not json" } as unknown as typeof item)).toBe(false);
  });

  test("keeps the derived record within the reserved size", () => {
    expect(new TextEncoder().encode(JSON.stringify(observed)).length).toBeLessThan(FIELD_WEB_EVIDENCE_MAX_BYTES);
    expect(FIELD_WEB_CAPABILITIES).toEqual(["web.fetch", "web.inspect"]);
  });

  test("names the paths whose successful response is treated as sensitive", () => {
    expect(isSensitiveFieldPath("/.git/HEAD")).toBe(true);
    expect(isSensitiveFieldPath("/.env")).toBe(true);
    expect(isSensitiveFieldPath("/config/web.config")).toBe(true);
    expect(isSensitiveFieldPath("/backup.sql")).toBe(true);
    expect(isSensitiveFieldPath("/.htaccess")).toBe(true);
    expect(isSensitiveFieldPath("/about")).toBe(false);
    expect(isSensitiveFieldPath("/environment")).toBe(false);
    expect(isSensitiveFieldPath("/.gitignore")).toBe(false);
  });

  test("fixes the standard probe paths every survey offers", () => {
    expect(FIELD_WEB_PROBE_PATHS).toEqual(["/.env", "/.git/HEAD", "/.htaccess", "/.DS_Store"]);
    for (const path of FIELD_WEB_PROBE_PATHS) expect(isSensitiveFieldPath(path)).toBe(true);
  });

  test("bounds the discovery list and the request rates", () => {
    expect(new Set(FIELD_WEB_WORDLIST).size).toBe(FIELD_WEB_WORDLIST.length);
    for (const path of FIELD_WEB_WORDLIST) {
      expect(path.startsWith("/")).toBe(true);
      expect(isExcludedFieldPath(path, [])).toBe(false);
    }
    expect([...FIELD_WEB_PROBE_PATHS].some(path => FIELD_WEB_WORDLIST.includes(path))).toBe(false);
    expect(FIELD_WEB_RATE_PER_MINUTE_PER_ORIGIN).toBe(120);
    expect(FIELD_WEB_RATE_PER_MINUTE_GLOBAL).toBe(240);
  });
});

describe("field web isolated Python scope", () => {
  const worker = sha256Digest("worker");
  const draft = (allowedCapabilities: readonly string[], workerEnvironmentDigest?: string) => ({
    schemaVersion: "engagement-v1", missionId: "field", engagementId: "field", revision: 1, previousDigest: null,
    recordedAt: "2026-12-23T10:00:00.000Z", operatorIdentity: "op", kind: "penetration-testing", objective: "Survey owned origins",
    authorization: { reference: "written", validFrom: "2026-12-23T10:00:00.000Z", validUntil: "2026-12-23T12:00:00.000Z" },
    profile: "field-web", fieldScope: scope, fixtures: fieldScopeEntries(scope), allowedCapabilities, automation: "phase",
    limits: { actions: 20, bytes: 20 * FIELD_WEB_EVIDENCE_MAX_BYTES, steps: 60, wallMs: 3600000 }, providerData: "local-only", localModel: "test-model",
    ...(workerEnvironmentDigest ? { workerEnvironmentDigest } : {}),
  });
  const web = ["web.fetch", "web.inspect"];

  test("offers the Python trio as an all-or-nothing addition tied to a pinned worker", () => {
    expect(FIELD_WEB_PYTHON_CAPABILITIES).toEqual(["script.create", "script.revise", "python.run"]);
    expect(parseEngagementRevision(draft(web)).allowedCapabilities).toEqual(web);
    expect(parseEngagementRevision(draft(web)).workerEnvironmentDigest).toBeUndefined();
    const pinned = parseEngagementRevision(draft([...web, ...FIELD_WEB_PYTHON_CAPABILITIES], worker));
    expect(pinned.allowedCapabilities).toEqual([...web, ...FIELD_WEB_PYTHON_CAPABILITIES]);
    expect(pinned.workerEnvironmentDigest).toBe(worker);

    // A partial trio is never a valid scope, with or without the worker pin.
    expect(() => parseEngagementRevision(draft(["web.fetch", "python.run"], worker))).toThrow("Field web requires read-only web capabilities");
    expect(() => parseEngagementRevision(draft(["web.fetch", "web.inspect", "script.create", "script.revise"], worker))).toThrow("Unused worker environment pin");
    expect(() => parseEngagementRevision(draft(["web.fetch", "web.inspect", "script.create", "script.revise"]))).toThrow("Field web requires read-only web capabilities");
    expect(() => parseEngagementRevision(draft(["web.fetch", "python.run"]))).toThrow("pinned qualified worker environment");
    expect(() => parseEngagementRevision(draft(web, worker))).toThrow("Unused worker environment pin");

    // Python never widens the profile to other laboratory capabilities, and the web capabilities stay mandatory.
    expect(() => parseEngagementRevision(draft([...web, ...FIELD_WEB_PYTHON_CAPABILITIES, "command.run"], worker))).toThrow("read-only web capabilities");
    expect(() => parseEngagementRevision(draft([...FIELD_WEB_PYTHON_CAPABILITIES], worker))).toThrow("Field web requires read-only web capabilities");
    expect(() => parseEngagementRevision(draft([...FIELD_WEB_PYTHON_CAPABILITIES], "not-a-digest"))).toThrow("Invalid worker environment");
  });

  test("a required analysis is pinned into the engagement revision", () => {
    const trio = [...web, ...FIELD_WEB_PYTHON_CAPABILITIES];
    const parse = (value: unknown) => parseEngagementRevision(value as Parameters<typeof parseEngagementRevision>[0]);
    expect(parse({ ...draft(trio, worker), requiredAnalysis: true }).requiredAnalysis).toBe(true);
    expect(parse(draft(web)).requiredAnalysis).toBeUndefined();
    expect(() => parse({ ...draft(web), requiredAnalysis: true })).toThrow("Required analysis needs isolated Python pinned to the engagement.");
    expect(() => parse({ ...draft(web), requiredAnalysis: "yes" })).toThrow("Engagement revision contains an invalid requiredAnalysis.");
  });

  test("a field revision names its reasoner: an installed local model or the configured HAL provider", () => {
    const { localModel: _localModel, ...withoutModel } = draft(web);
    const parse = (value: unknown) => parseEngagementRevision(value as Parameters<typeof parseEngagementRevision>[0]);
    const reasoner = "names either an installed local model or the configured HAL provider";

    // No local model: the survey reasons on the configured HAL provider, which the revision records truthfully.
    const configured = parse({ ...withoutModel, providerData: "configured-provider" });
    expect(configured.providerData).toBe("configured-provider");
    expect(configured.localModel).toBeUndefined();
    expect(parse({ ...withoutModel, providerData: "configured-provider" }).digest).toBe(configured.digest);

    // Exactly one of the two: a revision without either, or with both, names no reachable reasoner.
    expect(() => parse({ ...withoutModel, providerData: "local-only" })).toThrow(reasoner);
    expect(() => parse({ ...draft(web), providerData: "configured-provider" })).toThrow(reasoner);
    expect(() => parse({ ...withoutModel, providerData: "any-provider" })).toThrow("provider data policy");

    // Synthetic laboratory profiles never send their data to a configured provider.
    expect(() => parse({ ...withoutModel, profile: "laboratory-fixture", fieldScope: undefined, fixtures: [LAB_PIN], allowedCapabilities: ["fixture.fetch"],
      limits: { actions: 2, bytes: 1024, steps: 2, wallMs: 300000 }, providerData: "configured-provider" })).toThrow(reasoner);
  });
});

test("a scope records how far the survey may go, and a scope recorded without one is read-only", () => {
  const base = { origins: ["https://target.example"], excludePaths: [], respectRobots: true, allowPrivateAddresses: false };
  for (const depth of ["read-only", "active", "full"]) {
    const scope = parseFieldWebScope({ ...base, depth });
    expect(fieldWebDepth(scope)).toBe(depth);
  }
  // The widest depth is the default for a new survey; nothing wider exists.
  expect(DEFAULT_FIELD_DEPTH).toBe("full");
  expect(FIELD_WEB_DEPTHS).toEqual(["read-only", "active", "full"]);
  // An older scope keeps its exact shape, so its digest is unchanged, and is never read as wider than read-only.
  expect(parseFieldWebScope(base)).toEqual(base);
  expect("depth" in parseFieldWebScope(base)).toBe(false);
  expect(fieldWebDepth(parseFieldWebScope(base))).toBe("read-only");
  expect(fieldWebDepth({})).toBe("read-only");
  for (const depth of ["wider", "", "FULL", 1, null]) expect(() => parseFieldWebScope({ ...base, depth })).toThrow("Invalid field web depth.");
});
