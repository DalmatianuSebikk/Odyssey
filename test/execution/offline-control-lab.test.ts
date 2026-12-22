import { describe, expect, test } from "bun:test";
import { sha256Digest } from "../../src/contracts/canonical.ts";
import type { WebWireResponse } from "../../src/execution/network-broker.ts";
import { acquireOfflineControlLab, consumeOfflineControlLabResponse, prepareOfflineControlLab } from "../../src/execution/offline-control-lab.ts";

const spec = { scenario: "baseline-v1" as const, artifactId: "lab-export", assetId: "lab-asset", capturedAt: "2026-12-21T12:00:00.000Z" };
const proof = "transient-proof";
const expected = { schemaVersion: "offline-control-telemetry-v1", artifactId: "lab-export", assetId: "lab-asset", capturedAt: spec.capturedAt,
  issuedEvents: ["event-1", "event-2", "event-3"], observedEvents: ["event-1", "event-2", "event-3"], detections: ["event-1", "event-2", "event-3"] };
const bytes = new TextEncoder().encode(JSON.stringify(expected));
const pin = { artifactId: spec.artifactId, assetId: spec.assetId, kind: "control-telemetry" as const, contentHash: sha256Digest(bytes), byteLength: bytes.byteLength };
const headers = ["content-type", "application/json", "content-length", String(pin.byteLength), "x-odyssey-offline-lab-receipt", proof,
  "x-odyssey-offline-lab-method", "offline-control-owned-lab-v1"];

function wire(status = 200, rawHeaders: readonly string[] = headers, parts: readonly Uint8Array[] = [bytes]) {
  let reads = 0, destroyed = false;
  const response: WebWireResponse = { status, rawHeaders,
    async *[Symbol.asyncIterator]() { for (const part of parts) { reads++; yield part; } }, destroy() { destroyed = true; } };
  return { response, reads: () => reads, destroyed: () => destroyed };
}

describe("owned control lab qualification boundary", () => {
  test("previews an immutable candidate pin from fixed independent event pipeline scenarios", () => {
    const plan = prepareOfflineControlLab(spec);
    expect(plan).toMatchObject({ method: "offline-control-owned-lab-v1", classification: "controlled-synthetic", spec, pin });
    expect(prepareOfflineControlLab(spec)).toEqual(plan);
    for (const [scenario, observations, detections] of [
      ["detector-limited-v1", expected.observedEvents, ["event-1", "event-3"]],
      ["observer-limited-v1", ["event-1", "event-2"], ["event-1", "event-2"]],
    ] as const) {
      const artifact = new TextEncoder().encode(JSON.stringify({ ...expected, observedEvents: observations, detections }));
      expect(prepareOfflineControlLab({ ...spec, scenario }).pin).toEqual({ ...pin, byteLength: artifact.length, contentHash: sha256Digest(artifact) });
    }
    expect(JSON.stringify(plan)).not.toContain("issuedEvents");
    for (const invalid of [{ ...spec, scenario: "custom" }, { ...spec, host: "127.0.0.1" }, { ...spec, port: 80 }, { ...spec, url: "https://invalid.example" },
      { ...spec, assetId: "../outside" }, { ...spec, capturedAt: "not-a-date" }, { ...spec, events: ["event-8"] }]) {
      expect(() => prepareOfflineControlLab(invalid)).toThrow();
    }
  });

  test("consumes only exact authenticated complete response bytes and retains metadata without payload in the receipt", async () => {
    const w = wire();
    const result = await consumeOfflineControlLabResponse(w.response, proof, pin, () => true);
    expect(result).toMatchObject({ bytes, receipt: { outcome: "observed", httpStatus: 200, mediaType: "application/json", byteLength: bytes.length, contentHash: pin.contentHash } });
    expect(JSON.stringify(result.receipt)).not.toContain("event-1");
    expect(JSON.stringify(result.receipt)).not.toContain(proof);
    expect(w.destroyed()).toBe(true);
  });

  test("rejects redirects, malformed media, missing length, encodings and proof without consuming bodies", async () => {
    for (const [status, badHeaders] of [
      [302, [...headers, "location", "https://invalid.example"]], [500, headers],
      [200, headers.filter((_, i) => i !== 2 && i !== 3)], [200, headers.map(value => value === "application/json" ? "text/plain" : value)],
      [200, [...headers, "content-encoding", "gzip"]], [200, [...headers, "content-type", "application/json"]],
      [200, headers.map(value => value === proof ? "wrong" : value)], [200, [...headers, "set-cookie", "secret=value"]],
      [200, [...headers, "transfer-encoding", "chunked"]], [200, headers.map(value => value === String(pin.byteLength) ? String(pin.byteLength + 1) : value)],
    ] as const) {
      const w = wire(status, badHeaders);
      const result = await consumeOfflineControlLabResponse(w.response, proof, pin, () => true);
      expect(result.bytes).toBeNull();
      expect(result.receipt.contentHash).toBeNull();
      expect(w.reads()).toBe(0);
      expect(w.destroyed()).toBe(true);
    }
  });

  test("rejects short, excess, changed and invalid telemetry bytes", async () => {
    for (const parts of [[bytes.subarray(0, -1)], [bytes, new Uint8Array(1)], [Uint8Array.from(bytes, byte => byte ^ 1)]]) {
      const w = wire(200, headers, parts);
      const result = await consumeOfflineControlLabResponse(w.response, proof, pin, () => true);
      expect(result.bytes).toBeNull();
      expect(result.receipt.contentHash).toBeNull();
      expect(w.destroyed()).toBe(true);
    }
    const wrongIdentity = new TextEncoder().encode(JSON.stringify({ ...expected, artifactId: "foreign-export" }));
    const changed = { ...pin, byteLength: wrongIdentity.length, contentHash: sha256Digest(wrongIdentity) };
    const w = wire(200, headers.map(value => value === String(pin.byteLength) ? String(changed.byteLength) : value), [wrongIdentity]);
    expect((await consumeOfflineControlLabResponse(w.response, proof, changed, () => true)).bytes).toBeNull();
  });

  test("honors authorization and cancellation before and during response consumption", async () => {
    const before = wire();
    expect((await consumeOfflineControlLabResponse(before.response, proof, pin, () => false)).receipt.outcome).toBe("authorization-denied");
    expect(before.reads()).toBe(0); expect(before.destroyed()).toBe(true);
    let permitted = true, destroyed = false;
    const response: WebWireResponse = { status: 200, rawHeaders: headers, async *[Symbol.asyncIterator]() {
      yield bytes.subarray(0, 4); permitted = false; yield bytes.subarray(4);
    }, destroy() { destroyed = true; } };
    const revoked = await consumeOfflineControlLabResponse(response, proof, pin, () => permitted);
    expect(revoked.receipt.outcome).toBe("authorization-denied"); expect(revoked.bytes).toBeNull(); expect(destroyed).toBe(true);
    const controller = new AbortController(); controller.abort();
    const cancelled = wire();
    expect((await consumeOfflineControlLabResponse(cancelled.response, proof, pin, () => true, controller.signal)).receipt.outcome).toBe("cancelled");
    expect(cancelled.reads()).toBe(0);
  });

  test("denied, cancelled and mismatched acquisitions never bind a listener or dispatch", async () => {
    const denied = await acquireOfflineControlLab(spec, pin, () => false);
    expect(denied).toMatchObject({ bytes: null, receipt: { outcome: "authorization-denied", requestCount: 0, targetRequestCount: 0, targetAcceptedCount: 0, cleanupVerified: true } });
    const controller = new AbortController(); controller.abort();
    const cancelled = await acquireOfflineControlLab(spec, pin, () => true, controller.signal);
    expect(cancelled).toMatchObject({ bytes: null, receipt: { outcome: "cancelled", requestCount: 0, targetRequestCount: 0, targetAcceptedCount: 0, cleanupVerified: true } });
    await expect(acquireOfflineControlLab(spec, { ...pin, contentHash: sha256Digest("wrong") }, () => true)).rejects.toThrow();
    await expect(acquireOfflineControlLab(spec, { ...pin, endpoint: "https://invalid.example" } as typeof pin, () => true)).rejects.toThrow();
  });
});
