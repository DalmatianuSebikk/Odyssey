/**
 * Non-secret workstation settings stored next to the mission database
 * (`odyssey-web-settings.json`). One reader for the CLI (`odyssey serve`) and
 * for `odyssey setup` / `odyssey doctor`, so both interpret the file identically.
 *
 * Two reading modes:
 *   - `loadWebSettings` (lenient): anything unreadable falls back to the defaults,
 *     so a damaged file never silently changes budgets or blocks the workstation.
 *   - `readWebSettings` (strict): reports what was ignored or invalid so `doctor`
 *     can surface it instead of hiding it.
 *
 * The file never holds credentials: provider profiles name an environment
 * variable, and context profiles hold input allocations and optional generation limits.
 */
import { existsSync, readFileSync } from "node:fs";

import { parseContextBudgetConfiguration } from "../ae35/budget.ts";
import type { ContextLimits } from "../contracts/index.ts";
import { parseContextWindowSettings } from "./context-budget.ts";
import type { WebSettings } from "./api.ts";

export const WEB_SETTINGS_FILENAME = "odyssey-web-settings.json";

export type WebSettingsRead =
  | { readonly status: "missing" }
  | { readonly status: "invalid"; readonly error: string }
  | {
      readonly status: "ok";
      readonly settings: WebSettings;
      /** Values that were present but not usable; each one fell back to its default. */
      readonly ignored: readonly string[];
    };

function defaultSettings(): WebSettings {
  return { limits: null, defaultSal: false };
}

export function readWebSettings(settingsPath: string): WebSettingsRead {
  if (!existsSync(settingsPath)) {
    return { status: "missing" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(settingsPath, "utf8"));
  } catch (error) {
    return { status: "invalid", error: `not valid JSON: ${error instanceof Error ? error.message : String(error)}` };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { status: "invalid", error: "the root must be a JSON object" };
  }
  const record = parsed as {
    limits?: unknown;
    defaultSal?: unknown;
    contextConfiguration?: unknown;
    providerContextWindowTokens?: unknown;
  };
  const ignored: string[] = [];
  let settings: WebSettings = defaultSettings();

  // Limits keep their historical lenient reading (an object is passed through unchanged); the
  // context-budget compiler validates them before any request is built.
  if (typeof record.limits === "object" && record.limits !== null) {
    settings = { ...settings, limits: record.limits as ContextLimits };
  } else if (record.limits !== undefined && record.limits !== null) {
    ignored.push("limits: must be an object; built-in limits apply");
  }
  if (record.defaultSal !== undefined) {
    settings = { ...settings, defaultSal: record.defaultSal === true };
    if (typeof record.defaultSal !== "boolean") ignored.push("defaultSal: must be true or false; treated as false");
  }
  if (record.contextConfiguration !== undefined && record.contextConfiguration !== null) {
    try {
      const parsedConfiguration = parseContextBudgetConfiguration(record.contextConfiguration);
      if (Object.keys(parsedConfiguration).length > 0) {
        settings = { ...settings, contextConfiguration: parsedConfiguration };
      }
    } catch (error) {
      // An unreadable profile never silently changes budgets: fall back to legacy limits.
      ignored.push(`contextConfiguration: ${error instanceof Error ? error.message : String(error)}; legacy limits apply`);
    }
  }
  if (record.providerContextWindowTokens !== undefined && record.providerContextWindowTokens !== null) {
    try {
      const windows = parseContextWindowSettings(record.providerContextWindowTokens);
      if (windows !== null) {
        settings = { ...settings, providerContextWindowTokens: windows };
      }
    } catch (error) {
      // An unreadable declaration never becomes a limit: the profile declaration or fallback applies.
      ignored.push(`providerContextWindowTokens: ${error instanceof Error ? error.message : String(error)}; not applied`);
    }
  }
  return { status: "ok", settings, ignored };
}

export function loadWebSettings(settingsPath: string): WebSettings {
  const read = readWebSettings(settingsPath);
  return read.status === "ok" ? read.settings : defaultSettings();
}
