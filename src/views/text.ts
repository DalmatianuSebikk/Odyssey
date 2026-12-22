/**
 * Small text helpers shared by the operator views.
 *
 * Presentation only: they shorten and humanise text that is already stored.
 * They never change meaning, and truncation is always marked with an ellipsis.
 */

const MAX_VALUE_CHARS = 100;

/** Collapses whitespace and truncates with a visible ellipsis. */
export function clampText(text: string): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  return collapsed.length > MAX_VALUE_CHARS ? `${collapsed.slice(0, MAX_VALUE_CHARS - 1)}…` : collapsed;
}

/** `component_version` -> `Component Version`; an array index -> `#n` (1-based for humans). */
export function humanizeSegment(segment: string): string {
  if (/^(0|[1-9]\d*)$/.test(segment)) return `#${Number(segment) + 1}`;
  const spaced = segment
    .replace(/[_-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");
  return spaced.replace(/(^|\s)([a-z])/g, (_match, lead: string, ch: string) => `${lead}${ch.toUpperCase()}`);
}

/** Last path segment of a source id, e.g. `fixtures/x/inventory.json` -> `inventory.json`. */
export function baseName(sourceId: string): string {
  const parts = sourceId.split(/[\\/]/).filter((part) => part.length > 0);
  return parts.length > 0 ? parts[parts.length - 1]! : sourceId;
}

/** Renders any stored JSON value as a single line. */
export function renderScalar(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null || typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/** Human file size; `N bytes` below one kilobyte, otherwise one decimal place. */
export function formatByteLength(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** First characters of an identifier, enough to recognise it without the wall of hex. */
export function shortId(id: string, keep = 12): string {
  return id.length <= keep ? id : `${id.slice(0, keep)}…`;
}
