/**
 * Deterministic canonical serialization, SHA-256 content hashing,
 * stable ID derivation, and RFC 6901 JSON Pointer helpers.
 *
 * Pure value utilities only; zero filesystem, network, database, or policy side effects.
 */

import { createHash } from "node:crypto";
import type { JsonPointerLocator, Sha256Digest } from "./types.ts";

/**
 * Deterministic canonical JSON stringification (lexicographically sorted object keys).
 * Rejects non-finite numbers and undefined top-level/array values; omits undefined object properties.
 */
export function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "boolean":
      return value ? "true" : "false";
    case "number":
      if (!Number.isFinite(value)) {
        throw new Error(`Non-finite number cannot be canonically serialized: ${String(value)}`);
      }
      return JSON.stringify(value);
    case "string":
      return JSON.stringify(value);
    case "object": {
      if (Array.isArray(value)) {
        return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
      }
      const record = value as Record<string, unknown>;
      const keys = Object.keys(record)
        .filter((key) => record[key] !== undefined)
        .sort();
      const entries = keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
      return `{${entries.join(",")}}`;
    }
    default:
      throw new Error(`Unsupported canonical JSON value type: ${typeof value}`);
  }
}

/** Compute `sha256:<hex>` over UTF-8 text or raw bytes. */
export function sha256Digest(data: string | Uint8Array): Sha256Digest {
  const hex = createHash("sha256").update(data).digest("hex");
  return `sha256:${hex}`;
}

/** Compute deterministic SHA-256 digest of a structured value via canonical JSON. */
export function hashCanonicalValue(value: unknown): Sha256Digest {
  return sha256Digest(canonicalJson(value));
}

/**
 * Derive a stable deterministic scoped identifier from a prefix and component parts.
 * Uses canonical JSON framing so boundary collisions (`["ab","c"]` vs `["a","bc"]`) cannot occur.
 */
export function deriveStableId(prefix: string, parts: readonly (string | number)[]): string {
  const hex = createHash("sha256").update(canonicalJson([prefix, ...parts])).digest("hex");
  return `${prefix}_${hex.slice(0, 24)}`;
}

// ---------------------------------------------------------------------------
// RFC 6901 JSON Pointer validation and resolution
// ---------------------------------------------------------------------------

export function isValidJsonPointer(value: string): value is JsonPointerLocator {
  if (value === "") return true;
  if (!value.startsWith("/")) return false;
  // RFC 6901: '~' must only be followed by '0' or '1'.
  for (let i = 0; i < value.length; i += 1) {
    if (value[i] === "~") {
      const next = value[i + 1];
      if (next !== "0" && next !== "1") return false;
    }
  }
  return true;
}

export function decodeJsonPointerSegments(pointer: JsonPointerLocator): readonly string[] {
  if (pointer === "") return [];
  return pointer
    .slice(1)
    .split("/")
    .map((segment) => segment.replace(/~1/g, "/").replace(/~0/g, "~"));
}

export function encodeJsonPointer(segments: readonly (string | number)[]): JsonPointerLocator {
  if (segments.length === 0) return "";
  const encoded = segments
    .map((segment) => String(segment).replace(/~/g, "~0").replace(/\//g, "~1"))
    .join("/");
  return `/${encoded}`;
}

export type JsonPointerResolution =
  | { readonly found: true; readonly value: unknown }
  | { readonly found: false; readonly reason: string };

/**
 * Resolve an RFC 6901 JSON Pointer against a parsed JSON document.
 * Rejects prototype-polluting segments and non-canonical array indices.
 */
export function resolveJsonPointer(
  document: unknown,
  pointer: string,
): JsonPointerResolution {
  if (!isValidJsonPointer(pointer)) {
    return { found: false, reason: `Invalid JSON Pointer syntax: ${pointer}` };
  }
  if (pointer === "") {
    return { found: true, value: document };
  }
  const segments = decodeJsonPointerSegments(pointer);
  let current: unknown = document;
  for (const segment of segments) {
    if (current === null || typeof current !== "object") {
      return { found: false, reason: `Cannot traverse segment "${segment}" on primitive/null value` };
    }
    if (Array.isArray(current)) {
      if (!/^(0|[1-9][0-9]*)$/.test(segment)) {
        return { found: false, reason: `Invalid array index "${segment}" in pointer ${pointer}` };
      }
      const index = Number(segment);
      if (index < 0 || index >= current.length) {
        return { found: false, reason: `Array index ${index} out of bounds in pointer ${pointer}` };
      }
      current = current[index];
    } else {
      const record = current as Record<string, unknown>;
      if (!Object.prototype.hasOwnProperty.call(record, segment)) {
        return { found: false, reason: `Property "${segment}" not found in pointer ${pointer}` };
      }
      current = record[segment];
    }
  }
  return { found: true, value: current };
}
