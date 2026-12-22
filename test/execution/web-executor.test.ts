import { describe, expect, test } from "bun:test";
import { sha256Digest } from "../../src/contracts/canonical.ts";
import { parseWebAcquisition, WEB_LAB_RESOURCES } from "../../src/contracts/web-assessment.ts";
import { acquireWebFixture, normalizeWebAcquisition } from "../../src/execution/web-executor.ts";
import { acquireOwnedWebResponse, type WebBrokerReceipt } from "../../src/execution/network-broker.ts";

const root = WEB_LAB_RESOURCES[0];
function observed(bodyText: string): WebBrokerReceipt {
  return { outcome: "observed", status: 200, contentType: "application/json", nosniff: true, cookieSecure: true, cookieHttpOnly: true,
    cookieState: "consistent", bodyBytes: new TextEncoder().encode(bodyText).length, bodyDigest: sha256Digest(bodyText), bodyText };
}

describe("ENG-03 host-normalized web acquisitions", () => {
  test("discovers registered fixture IDs and safe exclusion labels only", () => {
    const body = JSON.stringify({ links: ["/config", "/conflict", "/private", "https://example.invalid/secret?a=sensitive", "/config", "//elsewhere.invalid", "/unknown-secret", "javascript:void(0)"] });
    const result = normalizeWebAcquisition(root, observed(body), 12345, 1);
    expect(parseWebAcquisition(result)).toEqual(result);
    expect(result.discovered).toEqual(["web-config", "web-conflict"]);
    expect(result.excluded).toEqual([
      { target: "/private", reason: "excluded-path" },
      { target: "external-origin", reason: "outside-scope" },
      { target: "unregistered-path", reason: "outside-scope" },
      { target: "invalid-link", reason: "invalid-link" },
    ]);
    const encoded = JSON.stringify(result);
    expect(encoded).not.toContain("example.invalid");
    expect(encoded).not.toContain("sensitive");
    expect(encoded).not.toContain("unknown-secret");
    expect(result.transport).toMatchObject({ address: "127.0.0.1", port: 12345, requestCount: 1, tls: "not-applicable", dns: "not-used" });
  });

  test("invalid JSON, oversized frontier and unverified request count cannot become observations", () => {
    for (const content of ["not-json", JSON.stringify({ links: "bad" }), JSON.stringify({ links: [1] }), JSON.stringify({ links: Array(9).fill("/config") })]) {
      const result = normalizeWebAcquisition(root, observed(content), 12345, 1);
      expect(result.outcome).toBe("unsupported");
      expect(result.discovered).toEqual([]);
      expect(result.nosniff).toBeNull();
      expect(result.cookieState).toBe("unknown");
    }
    expect(normalizeWebAcquisition(root, observed(bodyForRoot()), 12345, 0).outcome).not.toBe("observed");
    expect(normalizeWebAcquisition(root, { ...observed(bodyForRoot()), bodyDigest: sha256Digest("wrong") }, 12345, 1).outcome).not.toBe("observed");
  });

  test("pre-abort performs no listener or HTTP request", async () => {
    const c = new AbortController(); c.abort();
    const result = await acquireWebFixture(root, c.signal);
    expect(parseWebAcquisition(result)).toEqual(result);
    expect(result.outcome).toBe("cancelled");
    expect(result.transport.requestCount).toBe(0);
    expect(result.transport.port).toBe(0);
  });
});

function bodyForRoot() { return JSON.stringify({ links: ["/config", "/conflict", "/private", "https://example.invalid/"] }); }

if (process.env.ODYSSEY_VERIFY_WEB_LAB === "1") {
  test("real local-only HTTP acquisition through an owned ephemeral listener", async () => {
    const [rootEvidence, config, conflict] = [await acquireWebFixture(root), await acquireWebFixture(WEB_LAB_RESOURCES[1]), await acquireWebFixture(WEB_LAB_RESOURCES[2])];
    for (const evidence of [rootEvidence, config, conflict]) {
      expect(parseWebAcquisition(evidence)).toEqual(evidence);
      expect(evidence.outcome).toBe("observed");
      expect(evidence.status).toBe(200);
      expect(evidence.transport.requestCount).toBe(1);
      expect(evidence.transport.port).toBeGreaterThan(0);
      expect(evidence.bodyDigest).not.toBeNull();
      // Immediate rebinding proves the original owned listener released the port.
      const rebound = Bun.serve({ hostname: "127.0.0.1", port: evidence.transport.port, development: false,
        fetch() { return new Response(null, { status: 204 }); } });
      await (rebound as unknown as { stop(force: boolean): void | Promise<void> }).stop(true);
    }
    expect(rootEvidence).toMatchObject({ discovered: ["web-config", "web-conflict"], excluded: [
      { target: "/private", reason: "excluded-path" }, { target: "external-origin", reason: "outside-scope" }],
      nosniff: true, cookieSecure: true, cookieHttpOnly: true, cookieState: "consistent" });
    expect(config).toMatchObject({ nosniff: false, cookieSecure: false, cookieHttpOnly: false, cookieState: "consistent" });
    expect(conflict).toMatchObject({ cookieSecure: null, cookieHttpOnly: null, cookieState: "conflicting" });
  });

  test("concurrent owned acquisitions return a bounded zero-dispatch limit receipt", async () => {
    const [active, limited] = await Promise.all([acquireWebFixture(root), acquireWebFixture(WEB_LAB_RESOURCES[1])]);
    expect(active.outcome).toBe("observed");
    expect(active.transport.requestCount).toBe(1);
    expect(limited.outcome).toBe("rate-limited");
    expect(limited.transport.requestCount).toBe(0);
    expect((await acquireWebFixture(WEB_LAB_RESOURCES[1])).outcome).toBe("observed");
  });

  test("real redirect, rate limit and large body each stop at the owned HTTP endpoint", async () => {
    const cases = [
      { status: 302, headers: [["Location", "https://example.invalid/never"]] as const, body: "", outcome: "redirect-denied" },
      { status: 429, headers: [["Retry-After", "1"]] as const, body: "", outcome: "rate-limited" },
      { status: 200, headers: [["Content-Type", "application/json"]] as const, body: "x".repeat(8193), outcome: "output-limit" },
    ];
    for (const fixture of cases) {
      const result = await acquireOwnedWebResponse(root, fixture);
      expect(result.receipt.outcome).toBe(fixture.outcome);
      expect(result.receipt.bodyDigest).toBeNull();
      expect(result.requestCount).toBe(1);
      const rebound = Bun.serve({ hostname: "127.0.0.1", port: result.port, development: false,
        fetch() { return new Response(null, { status: 204 }); } });
      await (rebound as unknown as { stop(force: boolean): void | Promise<void> }).stop(true);
    }
  });
}
