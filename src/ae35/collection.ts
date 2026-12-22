/** Plan one read from a caller-approved index. The host checks access and charges
 * the call. Only the user's objective and trusted host metadata belong here. */
export type CollectionRead =
  | { kind: "schedule"; day: string }
  | { kind: "files"; field: "bytes" | "sharing" };

interface CollectionRequest {
  readonly question: string;
  readonly partial: boolean;
  readonly remaining: number;
  readonly today: string;
  readonly available: readonly CollectionRead["kind"][];
}

const months = "january february march april may june july august september october november december".split(" ");
const datePattern = new RegExp(
  "\\b(?:(today)|(\\d{4}-\\d{2}-\\d{2})|(" + months.join("|") +
  ")\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?)\\b", "gi",
);

function requestedDay(text: string, today: string): string | null {
  const matches = [...text.matchAll(datePattern)];
  if (matches.length !== 1 || /\b(?:tomorrow|yesterday|through|until|week|month|year)\b/i.test(text)) return null;
  const [, current, iso, month, day, year] = matches[0]!;
  // Never invent a year for an undated month/day.
  const value = current ? today : iso ?? (year && day && month
    ? [year, String(months.indexOf(month.toLowerCase()) + 1).padStart(2, "0"), day.padStart(2, "0")].join("-")
    : "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const stamp = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(stamp) && new Date(stamp).toISOString().startsWith(value) ? value : null;
}

export function planCollectionRead(input: CollectionRequest): CollectionRead | null {
  if (input.partial !== true || !Number.isSafeInteger(input.remaining) || input.remaining < 1) return null;
  const q = input.question.toLowerCase();
  const files = /\b(?:files?|documents?|folders?|drive)\b/.test(q);
  const schedule = /\b(?:calendar|appointments?|meetings?|events?|schedule|bookings?)\b/.test(q);
  if (schedule === files || /\b(?:emails?|inbox|messages?)\b/.test(q)) return null;
  if (files && input.available.includes("files")) {
    const size = /\b(?:largest|smallest|biggest|file sizes?|bytes)\b/.test(q);
    const sharing = /\b(?:shared with|shared files?|sharing permissions?)\b/.test(q);
    if (size !== sharing) return {kind:"files", field:size ? "bytes" : "sharing"};
  }
  if (schedule && input.available.includes("schedule") &&
      /\b(?:how many|how much time|total|count|list|all|summari[sz]e|between|before|after|free|gap|available)\b/.test(q)) {
    const day = requestedDay(q, input.today);
    if (day) return {kind:"schedule", day};
  }
  return null;
}
