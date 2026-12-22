/**
 * DISCOVERY shared fixture-field readers (M2).
 *
 * Strict by design: every declared field must be present (nothing is defaulted),
 * types are exact, and `synthetic: true` is mandatory. Pure functions only:
 * no filesystem, network, process, or storage access.
 */

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | readonly JsonValue[] | { readonly [key: string]: JsonValue };
export type JsonObject = { readonly [key: string]: JsonValue };

export type FixtureParseFailure = {
  readonly code:
    | "invalid-json"
    | "invalid-root"
    | "invalid-schema-version"
    | "non-synthetic-fixture"
    | "invalid-field"
    | "unsupported-artifact-kind"
    | "unsupported-media-type";
  readonly path: string;
  readonly message: string;
};

export type FixtureParseResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly failure: FixtureParseFailure };

class FieldError extends Error {
  constructor(readonly failure: FixtureParseFailure) {
    super(failure.message);
  }
}

export function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function describeJson(value: unknown): string {
  if (value === undefined) return "undefined";
  if (typeof value === "string") return `"${value}"`;
  if (value === null || typeof value !== "object") return String(value);
  return Array.isArray(value) ? "an array" : "an object";
}

function fail(path: string, message: string): never {
  throw new FieldError({ code: "invalid-field", path, message });
}

function requireKey(document: JsonObject, path: string, key: string): JsonValue {
  if (!Object.hasOwn(document, key)) {
    fail(`${path}/${key}`, "Required field is missing; nothing is defaulted.");
  }
  return document[key] as JsonValue;
}

/** Reads declared fields of one JSON object. Every method throws a private FieldError. */
export interface FieldReader {
  /** JSON Pointer prefix of this object ("" for the document root). */
  readonly path: string;
  string(key: string): string;
  nullableString(key: string): string | null;
  stringArray(key: string): string[];
  boolean(key: string): boolean;
  integer(key: string): number;
  nullableInteger(key: string): number | null;
  nullableNumber(key: string): number | null;
  array(key: string): readonly JsonValue[];
  object(key: string): JsonObject;
}

const isText = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const isNullableText = (value: unknown): value is string | null => value === null || typeof value === "string";
const isInteger = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value);
const isNullableInteger = (value: unknown): value is number | null => value === null || isInteger(value);
const isNullableNumber = (value: unknown): value is number | null =>
  value === null || (typeof value === "number" && Number.isFinite(value));
const isBoolean = (value: unknown): value is boolean => typeof value === "boolean";
const isArray = (value: unknown): value is readonly JsonValue[] => Array.isArray(value);
const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

function buildReader(document: JsonObject, path: string): FieldReader {
  const read = <T>(key: string, expected: string, accept: (value: unknown) => value is T): T => {
    const value = requireKey(document, path, key);
    if (!accept(value)) fail(`${path}/${key}`, `Expected ${expected}; found ${describeJson(value)}.`);
    return value;
  };
  return {
    path,
    string: (key) => read(key, "a non-empty string", isText),
    nullableString: (key) => read(key, "a string or null", isNullableText),
    stringArray: (key) => read(key, "an array of strings", isStringArray),
    boolean: (key) => read(key, "a boolean", isBoolean),
    integer: (key) => read(key, "an integer", isInteger),
    nullableInteger: (key) => read(key, "an integer or null", isNullableInteger),
    nullableNumber: (key) => read(key, "a finite number or null", isNullableNumber),
    array: (key) => read(key, "an array", isArray),
    object: (key) => read(key, "an object", isJsonObject),
  };
}

export function reader(document: JsonObject, path = ""): FieldReader {
  return buildReader(document, path);
}

export function itemReader(value: JsonValue, path: string): FieldReader {
  if (!isJsonObject(value)) fail(path, `Expected an object; found ${describeJson(value)}.`);
  return buildReader(value, path);
}

/** Reports an invalid field from a parsing closure (converted to a failure by `runFixtureParse`). */
export function failField(path: string, message: string): never {
  fail(path, message);
}

/** Re-throws an existing fixture failure inside a parsing closure without altering its code. */
export function rejectFixture(failure: FixtureParseFailure): never {
  throw new FieldError(failure);
}

/** Runs a parsing closure and converts field failures into an explicit result. */
export function runFixtureParse<T>(parse: () => T): FixtureParseResult<T> {
  try {
    return { ok: true, value: parse() };
  } catch (error) {
    if (error instanceof FieldError) return { ok: false, failure: error.failure };
    throw error;
  }
}

export function parseJsonDocument(rawContent: string): FixtureParseResult<unknown> {
  let value: unknown;
  try {
    value = JSON.parse(rawContent);
  } catch (error) {
    return {
      ok: false,
      failure: {
        code: "invalid-json",
        path: "",
        message: `Content is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      },
    };
  }
  return { ok: true, value };
}

/**
 * Parses the root of a synthetic JSON fixture: a JSON object carrying exactly the
 * expected `schema` identifier and `"synthetic": true`.
 */
export function parseSyntheticSchema(rawContent: string, expectedSchema: string): FixtureParseResult<JsonObject> {
  const parsed = parseJsonDocument(rawContent);
  if (!parsed.ok) return parsed;
  if (!isJsonObject(parsed.value)) {
    return { ok: false, failure: { code: "invalid-root", path: "", message: "Expected a JSON object at the document root." } };
  }
  const schema = parsed.value["schema"];
  if (schema !== expectedSchema) {
    return {
      ok: false,
      failure: {
        code: "invalid-schema-version",
        path: "/schema",
        message: `Expected schema "${expectedSchema}"; found ${describeJson(schema)}.`,
      },
    };
  }
  if (parsed.value["synthetic"] !== true) {
    return {
      ok: false,
      failure: { code: "non-synthetic-fixture", path: "/synthetic", message: 'Fixtures must declare "synthetic": true.' },
    };
  }
  return { ok: true, value: parsed.value };
}
