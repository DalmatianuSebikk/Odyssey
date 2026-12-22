import { describe, expect, test } from "bun:test";
import {
  canonicalJson,
  decodeJsonPointerSegments,
  deriveStableId,
  encodeJsonPointer,
  hashCanonicalValue,
  isValidJsonPointer,
  resolveJsonPointer,
  sha256Digest,
} from "../../src/contracts/index.ts";

describe("canonicalJson and deterministic hashing", () => {
  test("canonicalizes objects with sorted keys independently of insertion order", () => {
    const a = { z: 1, a: { c: true, b: [3, 2, 1] }, m: null };
    const b = { m: null, a: { b: [3, 2, 1], c: true }, z: 1 };
    expect(canonicalJson(a)).toBe(canonicalJson(b));
    expect(canonicalJson(a)).toBe('{"a":{"b":[3,2,1],"c":true},"m":null,"z":1}');
    expect(hashCanonicalValue(a)).toBe(hashCanonicalValue(b));
  });

  test("rejects non-finite numbers and top-level/array undefined; omits undefined object properties", () => {
    expect(() => canonicalJson(Number.NaN)).toThrow();
    expect(() => canonicalJson(Number.POSITIVE_INFINITY)).toThrow();
    expect(() => canonicalJson(undefined)).toThrow();
    expect(() => canonicalJson([undefined])).toThrow();
    expect(canonicalJson({ b: 1, a: undefined })).toBe('{"b":1}');
  });

  test("sha256Digest matches known SHA-256 vector for both strings and bytes", () => {
    const expected =
      "sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
    expect(sha256Digest("abc")).toBe(expected);
    expect(sha256Digest(new Uint8Array([0x61, 0x62, 0x63]))).toBe(expected);
  });

  test("deriveStableId is deterministic, prefixed, and sensitive to part boundaries", () => {
    const id1 = deriveStableId("ev", ["mission-1", "a/b", "sha256:00"]);
    const id2 = deriveStableId("ev", ["mission-1", "a/b", "sha256:00"]);
    const idBoundary = deriveStableId("ev", ["mission-1a", "/b", "sha256:00"]);
    expect(id1).toBe(id2);
    expect(id1).not.toBe(idBoundary);
    expect(id1.startsWith("ev_")).toBe(true);
    expect(id1).toHaveLength(3 + 24);
  });
});

describe("RFC 6901 JSON Pointer", () => {
  test("validates syntax including escaping rules", () => {
    expect(isValidJsonPointer("")).toBe(true);
    expect(isValidJsonPointer("/")).toBe(true);
    expect(isValidJsonPointer("/component/version")).toBe(true);
    expect(isValidJsonPointer("/settings/a~1b/c~0d")).toBe(true);
    expect(isValidJsonPointer("component/version")).toBe(false);
    expect(isValidJsonPointer("/bad~2escape")).toBe(false);
    expect(isValidJsonPointer("/dangling~")).toBe(false);
  });

  test("round-trips encoding and decoding of special characters", () => {
    const segments = ["settings", "feature/v1", "tilde~flag", 0];
    const pointer = encodeJsonPointer(segments);
    expect(pointer).toBe("/settings/feature~1v1/tilde~0flag/0");
    expect(decodeJsonPointerSegments(pointer)).toEqual([
      "settings",
      "feature/v1",
      "tilde~flag",
      "0",
    ]);
    expect(encodeJsonPointer([])).toBe("");
    expect(decodeJsonPointerSegments("")).toEqual([]);
  });

  test("resolves nested objects, arrays, escaped keys, and root pointer", () => {
    const doc = {
      component: { version: "1.4.2", nullable: null },
      affected: [{ ranges: [{ comparators: [{ op: "<", version: "1.5.0" }] }] }],
      "a/b": { "c~d": 42 },
    };
    expect(resolveJsonPointer(doc, "")).toEqual({ found: true, value: doc });
    expect(resolveJsonPointer(doc, "/component/version")).toEqual({ found: true, value: "1.4.2" });
    expect(resolveJsonPointer(doc, "/component/nullable")).toEqual({ found: true, value: null });
    expect(resolveJsonPointer(doc, "/affected/0/ranges/0/comparators/0/version")).toEqual({
      found: true,
      value: "1.5.0",
    });
    expect(resolveJsonPointer(doc, "/a~1b/c~0d")).toEqual({ found: true, value: 42 });
  });

  test("rejects missing paths, bad array indices, primitives, and prototype properties", () => {
    const doc = {
      arr: ["x", "y"],
      obj: { a: 1 },
      prim: "text",
    };
    expect(resolveJsonPointer(doc, "/obj/missing").found).toBe(false);
    expect(resolveJsonPointer(doc, "/arr/2").found).toBe(false);
    expect(resolveJsonPointer(doc, "/arr/01").found).toBe(false);
    expect(resolveJsonPointer(doc, "/arr/-").found).toBe(false);
    expect(resolveJsonPointer(doc, "/arr/not-an-index").found).toBe(false);
    expect(resolveJsonPointer(doc, "/prim/child").found).toBe(false);
    // Prototype-inherited keys must never resolve as own properties
    expect(resolveJsonPointer(doc, "/obj/toString").found).toBe(false);
    expect(resolveJsonPointer(doc, "/obj/__proto__").found).toBe(false);
    expect(resolveJsonPointer(doc, "/obj/constructor").found).toBe(false);
    expect(resolveJsonPointer(doc, "no-leading-slash").found).toBe(false);
  });
});
