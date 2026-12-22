import { describe, expect, test } from "bun:test";
import { sha256Digest } from "../../src/contracts/canonical.ts";
import { WEB_LAB_MAX_BODY_BYTES, WEB_LAB_RESOURCES } from "../../src/contracts/web-assessment.ts";
import { consumeWebLabResponse, requireWebLabResource, type WebWireResponse } from "../../src/execution/network-broker.ts";

const proof = "proof-for-unit-test";
const proofHeader = ["x-odyssey-web-lab-receipt", proof];
const jsonHeader = ["content-type", "application/json"];
const body = '{"links":[]}';
const bytes = new TextEncoder().encode(body);
function wire(status = 200, rawHeaders: readonly string[] = [...proofHeader, ...jsonHeader], parts: readonly Uint8Array[] = [bytes]) {
  let reads = 0, destroyed = false;
  const response: WebWireResponse = {
    status, rawHeaders,
    async *[Symbol.asyncIterator]() { for (const part of parts) { reads++; yield part; } },
    destroy() { destroyed = true; },
  };
  return { response, reads: () => reads, destroyed: () => destroyed };
}

describe("ENG-03 owned loopback HTTP boundary", () => {
  test("rejects every unregistered/mutated resource before binding or transport", () => {
    expect(requireWebLabResource(WEB_LAB_RESOURCES[0])).toEqual(WEB_LAB_RESOURCES[0]);
    for (const input of [
      { ...WEB_LAB_RESOURCES[0], path: "/private" },
      { ...WEB_LAB_RESOURCES[0], path: "http://example.invalid/" },
      { ...WEB_LAB_RESOURCES[0], path: "//example.invalid/" },
      { ...WEB_LAB_RESOURCES[0], path: "/config" },
      { ...WEB_LAB_RESOURCES[0], capabilityId: "web.crawl" },
      { ...WEB_LAB_RESOURCES[0], contentHash: sha256Digest("wrong") },
      { ...WEB_LAB_RESOURCES[0], host: "outside" },
    ]) expect(() => requireWebLabResource(input)).toThrow();
  });

  test("admits complete bounded bytes with verified endpoint proof and redacted attributes", async () => {
    const w = wire(200, [...proofHeader, ...jsonHeader, "content-length", String(bytes.length),
      "x-content-type-options", "nosniff", "set-cookie", "secret-name=private-value; Secure; HttpOnly"]);
    const receipt = await consumeWebLabResponse(w.response, proof);
    expect(receipt).toMatchObject({ outcome: "observed", status: 200, contentType: "application/json", nosniff: true,
      cookieSecure: true, cookieHttpOnly: true, cookieState: "consistent", bodyBytes: bytes.length,
      bodyDigest: sha256Digest(bytes), bodyText: body });
    expect(JSON.stringify(receipt)).not.toContain("private-value");
    expect(JSON.stringify(receipt)).not.toContain("secret-name");
    expect(JSON.stringify(receipt)).not.toContain(proof);
    expect(w.destroyed()).toBe(true);
  });

  test("redirects, rate limits and mismatched proof are never followed or consumed", async () => {
    for (const [status, headers, outcome] of [
      [302, [...proofHeader, "location", "https://example.invalid/never"], "redirect-denied"],
      [429, [...proofHeader, "retry-after", "1"], "rate-limited"],
      [200, [...jsonHeader, "x-odyssey-web-lab-receipt", "wrong"], "unavailable"],
    ] as const) {
      const w = wire(status, headers);
      const receipt = await consumeWebLabResponse(w.response, proof);
      expect(receipt.outcome).toBe(outcome);
      expect(receipt.bodyDigest).toBeNull();
      expect(receipt.nosniff).toBeNull();
      expect(receipt.cookieState).toBe("unknown");
      expect(w.reads()).toBe(0);
      expect(w.destroyed()).toBe(true);
    }
  });

  test("bounds declared and streamed body bytes, rejects compressed and malformed metadata", async () => {
    const tooLarge = wire(200, [...proofHeader, ...jsonHeader, "content-length", String(WEB_LAB_MAX_BODY_BYTES + 1)]);
    expect((await consumeWebLabResponse(tooLarge.response, proof)).outcome).toBe("output-limit");
    expect(tooLarge.reads()).toBe(0);
    const streamed = wire(200, [...proofHeader, ...jsonHeader], [new Uint8Array(WEB_LAB_MAX_BODY_BYTES), new Uint8Array(1)]);
    const limited = await consumeWebLabResponse(streamed.response, proof);
    expect(limited.outcome).toBe("output-limit");
    expect(limited.bodyBytes).toBe(WEB_LAB_MAX_BODY_BYTES);
    expect(limited.bodyDigest).toBeNull();
    expect(streamed.destroyed()).toBe(true);
    for (const extras of [ ["content-encoding", "gzip"], ["set-cookie", "bad-cookie"], ["content-length", "not-a-number"] ]) {
      const w = wire(200, [...proofHeader, ...jsonHeader, ...extras]);
      expect((await consumeWebLabResponse(w.response, proof)).outcome).toBe("unsupported");
      expect(w.reads()).toBe(0);
    }
  });

  test("contradictory duplicate cookie attributes never become a positive finding", async () => {
    const w = wire(200, [...proofHeader, ...jsonHeader, "set-cookie", "session=synthetic-a; Secure; HttpOnly", "set-cookie", "session=synthetic-b"]);
    const receipt = await consumeWebLabResponse(w.response, proof);
    expect(receipt).toMatchObject({ outcome: "observed", cookieState: "conflicting", cookieSecure: null, cookieHttpOnly: null });
    expect(JSON.stringify(receipt)).not.toContain("synthetic-a");
  });

  test("honors pre-abort and discards an interrupted partial response", async () => {
    const c = new AbortController(); c.abort("cancelled");
    const before = wire();
    expect((await consumeWebLabResponse(before.response, proof, c.signal)).outcome).toBe("cancelled");
    expect(before.reads()).toBe(0);
    const during = new AbortController();
    let destroyed = false;
    const response: WebWireResponse = { status: 200, rawHeaders: [...proofHeader, ...jsonHeader],
      async *[Symbol.asyncIterator]() { yield bytes; during.abort("cancelled"); yield bytes; }, destroy() { destroyed = true; } };
    const result = await consumeWebLabResponse(response, proof, during.signal);
    expect(result.outcome).toBe("cancelled"); expect(result.bodyDigest).toBeNull(); expect(destroyed).toBe(true);
  });
});
