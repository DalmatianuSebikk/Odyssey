import { describe, expect, test } from "bun:test";
import { FIELD_WEB_MAX_ORIGINAL_BYTES, FIELD_WEB_RATE_PER_MINUTE_GLOBAL, FIELD_WEB_RATE_PER_MINUTE_PER_ORIGIN, FIELD_WEB_USER_AGENT, fieldScopeEntries, parseFieldWebScope, resolveFieldWebTarget, type FieldWebScope } from "../../src/contracts/field-web.ts";
import { sha256Digest } from "../../src/contracts/canonical.ts";
import { FieldWebRateLimiter, createFieldWebAcquirer, pinnedFieldFetchRequest, type FieldWebTransport } from "../../src/execution/field-web-executor.ts";
import { parseFieldWebPage, redactFieldWebText } from "../../src/execution/field-web-page.ts";

const scopeOf = (allowPrivateAddresses = false): FieldWebScope =>
  parseFieldWebScope({ origins: ["https://target.example", "http://127.0.0.1:8080"], excludePaths: ["/logout", "/private/"], respectRobots: true, allowPrivateAddresses });
const targetFor = (scope: FieldWebScope, fixtureId: string, path: string, method: "GET" | "HEAD" = "GET", operation: "web.fetch" | "web.inspect" = "web.fetch") =>
  resolveFieldWebTarget(scope, { ...fieldScopeEntries(scope).find(entry => entry.fixtureId === fixtureId)!, path, method }, operation)!;

const PAGE = `<!doctype html><html><head><title>Acme &amp; Co — Portal</title><meta name="generator" content="WordPress 6.5">
<script src="/wp-includes/js/jquery.min.js"></script><script>var secret = "inline-secret-value";</script></head>
<body><h1>Welcome</h1><p>Session password=hunter2secret for admin &amp; key AKIAIOSFODNN7EXAMPLE</p>
<a href="/about">About</a> <a href="/private/docs">Docs</a> <a href="https://other.example/x">Other</a>
<a href="javascript:void(0)">x</a> <a href="#top">top</a> <a href="/logout">Logout</a> <a href="/about">Dup</a>
<form method="post" action="/login"><input type="text" name="username"><input type="password" name="password"><input type="hidden" name="csrf" value="abc"></form>
<!-- a comment with password=comment-secret --></body></html>`;

function harness(options: {
  respond?: (url: string, init: RequestInit) => Response | Promise<Response>;
  addresses?: Record<string, string[]>;
  allow?: boolean;
  advanceMs?: number;
  timeoutMs?: number;
  scope?: FieldWebScope;
} = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const gateCalls: { endpoint: string; method: string; tlsHandshake?: boolean }[] = [];
  let clock = 1_700_000_000_000;
  const transport: FieldWebTransport = {
    fetchImpl: (async (input: string | URL | { url: string }, init?: RequestInit) => {
      calls.push({ url: String(input), init: init ?? {} });
      return options.respond ? options.respond(String(input), init ?? {}) : new Response("ok");
    }) as typeof fetch,
    tlsHandshake: async () => ({ version: "TLSv1.3", cipher: "TLS_AES_128_GCM_SHA256", authorized: true, authorizationError: null, subject: "CN=target.example",
      issuer: "CN=Lab CA", validFrom: "Dec 20 22:27:46 2026 GMT", validTo: "Dec 27 22:27:46 2026 GMT", daysRemaining: 5, subjectAltNames: ["DNS:target.example"] }),
    resolveHost: async host => options.addresses?.[host] ?? ["93.184.216.34"],
  };
  const gate = (input: { endpoint: string; method: string; tlsHandshake?: boolean }) => {
    gateCalls.push(input);
    return { allowed: options.allow ?? true, reasonCode: options.allow === false ? "target-host-not-allowed" : "target-egress-authorized", reason: "test gate" };
  };
  const acquire = createFieldWebAcquirer(options.scope ?? scopeOf(), gate, transport, {
    rateLimiter: new FieldWebRateLimiter(), timeoutMs: options.timeoutMs ?? 2_000,
    now: () => { clock += options.advanceMs ?? 7_000; return clock; },
  });
  return { acquire, calls, gateCalls };
}

describe("field web page derivation", () => {
  test("reduces HTML to redacted text and an in-scope surface", () => {
    const page = parseFieldWebPage(new TextEncoder().encode(PAGE), { origin: "https://target.example", path: "/", contentType: "text/html; charset=utf-8",
      origins: ["https://target.example"], excludePaths: ["/logout", "/private/"], headerTechnologies: ["nginx"] });
    expect(page.title).toBe("Acme & Co — Portal");
    expect(page.text).toContain("Welcome");
    expect(page.text).toContain("password=[REDACTED] for admin");
    expect(page.text).toContain("key [REDACTED access key id]");
    for (const leak of ["hunter2secret", "AKIAIOSFODNN7EXAMPLE", "inline-secret-value", "comment-secret", "var secret", "<script", "<p>"]) expect(page.text).not.toContain(leak);
    // 2 redactions in visible text + 1 in the extracted HTML comment surface.
    expect(page.redactions).toBe(3);
    expect(page.surface?.htmlComments).toEqual(["a comment with password=[REDACTED]"]);
    expect(JSON.stringify(page.surface)).not.toContain("comment-secret");
    expect(page.surface?.hiddenInputs).toEqual([{ name: "csrf", hasValue: true, looksLikeCsrf: true }]);
    expect(page.links).toEqual([
      { target: "https://target.example/about", inScope: true, excluded: false },
      { target: "https://target.example/private/docs", inScope: false, excluded: true },
      { target: "https://other.example/x", inScope: false, excluded: false },
      { target: "https://target.example/logout", inScope: false, excluded: true },
    ]);
    expect(page.forms).toEqual([{ method: "POST", action: "https://target.example/login", fields: ["username", "password", "csrf"] }]);
    expect(page.scripts).toEqual(["https://target.example/wp-includes/js/jquery.min.js"]);
    expect(page.technologies.slice(0, 2)).toEqual(["nginx", "WordPress 6.5"]);
    expect(page.technologies).toContain("wordpress");
  });

  test("keeps plain text and JSON bodies as redacted text without a surface", () => {
    const json = parseFieldWebPage(new TextEncoder().encode('{"token": "abcdefghijklmnop", "ok": true}'), { origin: "https://target.example", path: "/api/status", contentType: "application/json",
      origins: ["https://target.example"], excludePaths: [], headerTechnologies: [] });
    expect(json.text).toContain('[REDACTED]');
    expect(json.text).not.toContain("abcdefghijklmnop");
    expect(json.links).toEqual([]);
    const binary = parseFieldWebPage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0]), { origin: "https://target.example", path: "/logo.jpg", contentType: "image/jpeg", origins: ["https://target.example"], excludePaths: [], headerTechnologies: [] });
    expect(binary.text).toBe("");
    const sniffed = parseFieldWebPage(new TextEncoder().encode("<html><body><a href='/x'>x</a></body></html>"), { origin: "https://target.example", path: "/", contentType: null, origins: ["https://target.example"], excludePaths: [], headerTechnologies: [] });
    expect(sniffed.links).toEqual([{ target: "https://target.example/x", inScope: true, excluded: false }]);
  });

  test("decodes valid numeric entities without confusing projected text with raw encoding", () => {
    const page = parseFieldWebPage(new TextEncoder().encode("<p>&#60;sample&#x3e; &#x1f600;</p>"), { origin: "https://target.example", path: "/", contentType: "text/html",
      origins: ["https://target.example"], excludePaths: [], headerTechnologies: [] });
    expect(page.text).toBe("<sample> 😀");
  });

  test("bounds text and redacts common secret shapes", () => {
    expect(redactFieldWebText("Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop").redactions).toBe(1);
    expect(redactFieldWebText("https://admin:correct-horse@internal.example/").text).toBe("https://[REDACTED]@internal.example/");
    expect(redactFieldWebText("-----BEGIN RSA PRIVATE KEY-----\nMIIB\n-----END RSA PRIVATE KEY-----").text).toBe("[REDACTED private key]");
    expect(redactFieldWebText("nothing secret here").redactions).toBe(0);
    const long = parseFieldWebPage(new TextEncoder().encode(`<html><body><p>${"a".repeat(300000)}</p></body></html>`), { origin: "https://target.example", path: "/", contentType: "text/html", origins: ["https://target.example"], excludePaths: [], headerTechnologies: [] });
    // The stored record keeps up to 256 KiB of page text (ADR 0094).
    expect(long.text.length).toBe(262144);
  });
});

describe("field web acquisition", () => {
  test("performs one read-only request and returns the original separately", async () => {
    const h = harness({ respond: () => new Response(PAGE, { status: 200, headers: { "content-type": "text/html; charset=utf-8", server: "nginx/1.25.3", "x-powered-by": "PHP/8.3",
      "set-cookie": "sid=abcdefghijklmnopqrstuvwxyz; Path=/; Secure; HttpOnly; SameSite=Lax", "x-secret-header": "hidden", "strict-transport-security": "max-age=31536000" } }) });
    const { acquisition, original } = await h.acquire(targetFor(scopeOf(), "scope-0", "/pages/1?x=2"), "web.fetch");
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0]!.url).toBe("https://target.example/pages/1?x=2");
    expect(h.calls[0]!.init).toMatchObject({ method: "GET", redirect: "manual", credentials: "omit" });
    expect((h.calls[0]!.init.headers as Record<string, string>)["user-agent"]).toBe(FIELD_WEB_USER_AGENT);
    expect((h.calls[0]!.init.headers as Record<string, string>)["accept-encoding"]).toBe("identity");
    expect(h.gateCalls).toEqual([{ endpoint: "https://target.example/pages/1?x=2", method: "GET", pinnedAddress: "93.184.216.34" }]);
    expect(acquisition).toMatchObject({ outcome: "observed", status: 200, scopeId: "scope-0", path: "/pages/1?x=2", method: "GET", operation: "web.fetch", title: "Acme & Co — Portal", sensitive: false, bodyTruncated: false });
    // Every response header is derived in order, except cookies, which stay in the local original.
    expect(acquisition.headers.map(header => header.name)).toEqual(["content-type", "server", "strict-transport-security", "x-powered-by", "x-secret-header"]);
    expect(acquisition.cookies).toEqual([{ name: "sid", domain: null, path: "/", secure: true, httpOnly: true, sameSite: "lax" }]);
    expect(JSON.stringify(acquisition)).not.toContain("abcdefghijklmnopqrstuvwxyz");
    expect(acquisition.transport).toEqual({ kind: "http-client", requestCount: 1, redirectFollowed: false, userAgent: FIELD_WEB_USER_AGENT, pinnedAddress: "93.184.216.34" });
    expect(acquisition.addresses).toEqual(["93.184.216.34"]);
    expect(acquisition.request).toBeUndefined();
    expect(original?.digest).toBe(sha256Digest(PAGE));
    expect(original?.bytes.byteLength).toBe(new TextEncoder().encode(PAGE).length);
  });

  test("sends the body and headers of a method the depth permits and records the request", async () => {
    const scopeOfDepth = (depth?: "full") => parseFieldWebScope({ origins: ["https://target.example"], excludePaths: [], respectRobots: true, allowPrivateAddresses: false, ...(depth ? { depth } : {}) });
    const readOnly = scopeOfDepth();
    const full = scopeOfDepth("full");
    const entry = (scope: FieldWebScope) => fieldScopeEntries(scope)[0]!;
    const parameters = { path: "/login", method: "POST", contentType: "application/x-www-form-urlencoded", body: "user=&password=", headers: [{ name: "x-test", value: "1" }] };
    // A scope without a depth stays read-only.
    expect(resolveFieldWebTarget(readOnly, { ...entry(readOnly), ...parameters }, "web.fetch")).toBeNull();
    const target = resolveFieldWebTarget(full, { ...entry(full), ...parameters }, "web.fetch")!;
    const h = harness({ scope: full });
    const { acquisition } = await h.acquire(target, "web.fetch");
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0]!.init).toMatchObject({ method: "POST", body: "user=&password=" });
    const sent = h.calls[0]!.init.headers as Record<string, string>;
    expect(sent["content-type"]).toBe("application/x-www-form-urlencoded");
    expect(sent["x-test"]).toBe("1");
    expect(sent["user-agent"]).toBe(FIELD_WEB_USER_AGENT);
    expect(h.gateCalls).toEqual([{ endpoint: "https://target.example/login", method: "POST", pinnedAddress: "93.184.216.34" }]);
    expect(acquisition).toMatchObject({ outcome: "observed", status: 200, method: "POST" });
    expect(acquisition.request).toEqual({ contentType: "application/x-www-form-urlencoded", bodyBytes: 15, headers: [{ name: "x-test", value: "1" }] });
  });

  test("rejects an inconsistent target URL or excluded pathname before dispatch", async () => {
    const h = harness({});
    const target = targetFor(scopeOf(), "scope-0", "/pages/1");
    for (const candidate of [{ ...target, url: "https://target.example/logout?x=1" },
      { ...target, path: "/logout?x=1", url: "https://target.example/logout?x=1" }]) {
      expect((await h.acquire(candidate, "web.fetch")).acquisition.outcome).toBe("scope-denied");
    }
    expect(h.calls).toEqual([]);
    expect(h.gateCalls).toEqual([]);
  });

  test("never follows redirects; it records where they point", async () => {
    const off = harness({ respond: () => new Response(null, { status: 302, headers: { location: "https://other.example/login" } }) });
    const offResult = await off.acquire(targetFor(scopeOf(), "scope-0", "/"), "web.fetch");
    expect(off.calls).toHaveLength(1);
    expect(offResult.acquisition).toMatchObject({ outcome: "observed", status: 302, redirectTarget: "https://other.example/login", redirectInScope: false, text: "" });
    const on = harness({ respond: () => new Response(null, { status: 301, headers: { location: "/private/start" } }) });
    expect((await on.acquire(targetFor(scopeOf(), "scope-0", "/old"), "web.fetch")).acquisition).toMatchObject({ status: 301, redirectTarget: "https://target.example/private/start", redirectInScope: false });
  });

  test("refuses before any network activity when the gate, the scope or the address class says no", async () => {
    const denied = harness({ allow: false });
    expect((await denied.acquire(targetFor(scopeOf(), "scope-0", "/"), "web.fetch")).acquisition).toMatchObject({ outcome: "scope-denied", transport: { requestCount: 0 } });
    expect(denied.calls).toHaveLength(0);
    const privateRange = harness({ addresses: { "target.example": ["10.0.0.9"] } });
    expect((await privateRange.acquire(targetFor(scopeOf(), "scope-0", "/"), "web.fetch")).acquisition).toMatchObject({ outcome: "dns-denied", addresses: ["10.0.0.9"], addressClass: "private" });
    expect(privateRange.calls).toHaveLength(0);
    const unresolved = harness({ addresses: { "target.example": [] } });
    expect((await unresolved.acquire(targetFor(scopeOf(), "scope-0", "/"), "web.fetch")).acquisition.outcome).toBe("dns-failed");
    expect(unresolved.calls).toHaveLength(0);
    const cancelled = new AbortController(); cancelled.abort();
    expect((await harness().acquire(targetFor(scopeOf(), "scope-0", "/"), "web.fetch", cancelled.signal)).acquisition.outcome).toBe("cancelled");
  });

  test("link-local and metadata addresses are refused even for private targets", async () => {
    const scope = scopeOf(true);
    const transport: FieldWebTransport = { fetchImpl: (async () => new Response("x")) as typeof fetch, tlsHandshake: async () => null, resolveHost: async () => ["169.254.169.254"] };
    const acquire = createFieldWebAcquirer(scope, () => ({ allowed: true, reasonCode: "ok", reason: "" }), transport);
    expect((await acquire(targetFor(scope, "scope-0", "/latest/meta-data/"), "web.fetch")).acquisition).toMatchObject({ outcome: "dns-denied", addressClass: "link-local" });
    const loopbackTransport: FieldWebTransport = { ...transport, resolveHost: async () => ["127.0.0.1"] };
    const loopback = createFieldWebAcquirer(scope, () => ({ allowed: true, reasonCode: "ok", reason: "" }), loopbackTransport);
    expect((await loopback(targetFor(scope, "scope-1", "/"), "web.fetch")).acquisition).toMatchObject({ outcome: "observed", addressClass: "loopback" });
    const forbidden = createFieldWebAcquirer(scopeOf(false), () => ({ allowed: true, reasonCode: "ok", reason: "" }), loopbackTransport);
    expect((await forbidden(targetFor(scopeOf(false), "scope-1", "/"), "web.fetch")).acquisition.outcome).toBe("dns-denied");
  });

  test("builds a literal peer URL with original Host and TLS name and no proxy or redirect", () => {
    const request = pinnedFieldFetchRequest("https://target.example:8443/a?x=1", { method: "GET" }, "2606:2800:220:1::1");
    expect(request.url).toBe("https://[2606:2800:220:1::1]:8443/a?x=1");
    expect(request.init).toMatchObject({ headers: { host: "target.example:8443" }, tls: { servername: "target.example" }, proxy: false, redirect: "manual", keepalive: false, credentials: "omit" });
    expect(() => pinnedFieldFetchRequest("https://target.example/", { method: "GET" }, "target.example")).toThrow();
    expect(() => pinnedFieldFetchRequest("http://127.0.0.1/", { method: "GET" }, "127.0.0.2")).toThrow();
  });

  test("passes the same admitted IP to TLS and HTTP and rejects mixed DNS answers", async () => {
    const scope = scopeOf();
    let resolutions = 0;
    const tlsHosts: string[] = [];
    const httpPins: (string | undefined)[] = [];
    const transport: FieldWebTransport = {
      resolveHost: async () => ++resolutions === 1 ? ["93.184.216.34"] : ["127.0.0.1"],
      tlsHandshake: async input => { tlsHosts.push(input.host); expect(input.servername).toBe("target.example"); return null; },
      fetchImpl: (async (_input: string, _init: RequestInit, pin?: string) => { httpPins.push(pin); return new Response("synthetic"); }) as typeof fetch,
    };
    const acquire = createFieldWebAcquirer(scope, () => ({ allowed: true, reasonCode: "ok", reason: "" }), transport);
    const first = await acquire(targetFor(scope, "scope-0", "/", "GET", "web.inspect"), "web.inspect");
    expect(first.acquisition.outcome).toBe("observed");
    expect(tlsHosts).toEqual(["93.184.216.34"]);
    expect(httpPins).toEqual(["93.184.216.34"]);
    expect(resolutions).toBe(1);
    expect((await acquire(targetFor(scope, "scope-0", "/next"), "web.fetch")).acquisition.outcome).toBe("dns-denied");
    expect(httpPins).toHaveLength(1);
    const mixed = createFieldWebAcquirer(scope, () => ({ allowed: true, reasonCode: "ok", reason: "" }), { ...transport,
      resolveHost: async () => ["93.184.216.34", "::ffff:7f00:1"] });
    expect((await mixed(targetFor(scope, "scope-0", "/mixed"), "web.fetch")).acquisition.outcome).toBe("dns-denied");
    expect(httpPins).toHaveLength(1);
  });

  test("rate limits per origin and overall without queueing", async () => {
    const limiter = new FieldWebRateLimiter();
    for (let i = 0; i < FIELD_WEB_RATE_PER_MINUTE_PER_ORIGIN; i += 1) expect(limiter.tryAcquire("https://a.example", 1_000)).toBe(true);
    expect(limiter.tryAcquire("https://a.example", 2_000)).toBe(false);
    expect(limiter.tryAcquire("https://b.example", 2_000)).toBe(true);
    expect(limiter.tryAcquire("https://a.example", 61_001)).toBe(true);
    const global = new FieldWebRateLimiter();
    for (let i = 0; i < FIELD_WEB_RATE_PER_MINUTE_GLOBAL; i += 1) global.tryAcquire(`https://host-${i}.example`, 1_000);
    expect(global.tryAcquire("https://host-extra.example", 2_000)).toBe(false);
    const h = harness({ advanceMs: 0 });
    for (let i = 0; i < FIELD_WEB_RATE_PER_MINUTE_PER_ORIGIN; i += 1) expect((await h.acquire(targetFor(scopeOf(), "scope-0", `/p${i}`), "web.fetch")).acquisition.outcome).toBe("observed");
    expect((await h.acquire(targetFor(scopeOf(), "scope-0", `/p${FIELD_WEB_RATE_PER_MINUTE_PER_ORIGIN}`), "web.fetch")).acquisition).toMatchObject({ outcome: "rate-limited", transport: { requestCount: 0 } });
    expect(h.calls).toHaveLength(FIELD_WEB_RATE_PER_MINUTE_PER_ORIGIN);
  });

  test("reports timeouts and transport failures without inventing a response", async () => {
    const hanging = harness({ respond: () => new Promise<Response>(() => {}), timeoutMs: 40 });
    expect((await hanging.acquire(targetFor(scopeOf(), "scope-0", "/"), "web.fetch")).acquisition).toMatchObject({ outcome: "timeout", status: null, transport: { requestCount: 1 } });
    const refused = harness({ respond: () => Promise.reject(new TypeError("connection refused")) });
    expect((await refused.acquire(targetFor(scopeOf(), "scope-0", "/"), "web.fetch")).acquisition).toMatchObject({ outcome: "unavailable", status: null, text: "" });
  });

  test("withholds the text of sensitive files that answer with content", async () => {
    const exposed = harness({ respond: () => new Response("ref: refs/heads/main\n", { headers: { "content-type": "text/plain" } }) });
    const { acquisition, original } = await exposed.acquire(targetFor(scopeOf(), "scope-0", "/.git/HEAD"), "web.fetch");
    expect(acquisition).toMatchObject({ outcome: "observed", status: 200, sensitive: true, text: "" });
    expect(original?.digest).toBe(sha256Digest("ref: refs/heads/main\n"));
    const fallback = harness({ respond: () => new Response(PAGE, { headers: { "content-type": "text/html" } }) });
    expect((await fallback.acquire(targetFor(scopeOf(), "scope-0", "/.env"), "web.fetch")).acquisition.sensitive).toBe(false);
    const missing = harness({ respond: () => new Response("Not found", { status: 404 }) });
    expect((await missing.acquire(targetFor(scopeOf(), "scope-0", "/.env"), "web.fetch")).acquisition.sensitive).toBe(false);
  });

  test("caps the bytes read from the wire and marks truncation", async () => {
    const big = harness({ respond: () => new Response("x".repeat(FIELD_WEB_MAX_ORIGINAL_BYTES * 2), { headers: { "content-type": "text/plain" } }) });
    const { acquisition, original } = await big.acquire(targetFor(scopeOf(), "scope-0", "/dump.txt"), "web.fetch");
    expect(acquisition).toMatchObject({ outcome: "observed", bodyBytes: FIELD_WEB_MAX_ORIGINAL_BYTES, bodyTruncated: true, originalBytes: FIELD_WEB_MAX_ORIGINAL_BYTES });
    expect(original?.bytes.byteLength).toBe(FIELD_WEB_MAX_ORIGINAL_BYTES);
    expect(acquisition.text.length).toBe(262144);
  });

  test("inspect adds one authorized TLS handshake and one root request", async () => {
    const h = harness({ respond: () => new Response(PAGE, { headers: { "content-type": "text/html" } }) });
    const { acquisition } = await h.acquire(targetFor(scopeOf(), "scope-0", "/", "GET", "web.inspect"), "web.inspect");
    expect(h.gateCalls).toEqual([{ endpoint: "https://target.example/", method: "GET", tlsHandshake: true, pinnedAddress: "93.184.216.34" }, { endpoint: "https://target.example/", method: "GET", pinnedAddress: "93.184.216.34" }]);
    expect(acquisition.tls).toMatchObject({ version: "TLSv1.3", authorized: true, daysRemaining: 5, subjectAltNames: ["DNS:target.example"] });
    expect(acquisition.transport.requestCount).toBe(1);
    const plain = harness({ addresses: { "127.0.0.1": ["127.0.0.1"] } });
    const create = createFieldWebAcquirer(scopeOf(true), () => ({ allowed: true, reasonCode: "ok", reason: "" }), { fetchImpl: plainTransportFetch(plain), tlsHandshake: async () => { throw new Error("must not be called for http"); }, resolveHost: async () => ["127.0.0.1"] });
    const httpResult = await create(targetFor(scopeOf(true), "scope-1", "/", "GET", "web.inspect"), "web.inspect");
    expect(h.gateCalls.length).toBeGreaterThan(0);
    expect(httpResult.acquisition.tls).toBeNull();
  });

  test("HEAD requests carry no body and pass the method through", async () => {
    const h = harness({ respond: () => new Response(null, { status: 200, headers: { "content-type": "text/html" } }) });
    const { acquisition, original } = await h.acquire(targetFor(scopeOf(), "scope-0", "/large", "HEAD"), "web.fetch");
    expect(h.calls[0]!.init.method).toBe("HEAD");
    expect(acquisition).toMatchObject({ outcome: "observed", method: "HEAD", bodyBytes: 0, text: "" });
    expect(original?.digest).toBe(sha256Digest(""));
  });

  test("runs one request at a time per process", async () => {
    const release: (() => void)[] = [];
    const h = harness({ respond: () => new Promise<Response>(resolve => { release.push(() => resolve(new Response("done"))); }) });
    const first = h.acquire(targetFor(scopeOf(), "scope-0", "/a"), "web.fetch");
    const second = await h.acquire(targetFor(scopeOf(), "scope-0", "/b"), "web.fetch");
    expect(second.acquisition.outcome).toBe("rate-limited");
    release.forEach(finish => finish());
    expect((await first).acquisition.outcome).toBe("observed");
  });
});

function plainTransportFetch(h: ReturnType<typeof harness>): typeof fetch {
  return (async (input: string | URL | { url: string }, init?: RequestInit) => { h.calls.push({ url: String(input), init: init ?? {} }); return new Response("<html><body>lab</body></html>", { headers: { "content-type": "text/html" } }); }) as typeof fetch;
}
