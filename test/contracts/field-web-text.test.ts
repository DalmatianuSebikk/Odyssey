import { describe, expect, test } from "bun:test";
import { sha256Digest } from "../../src/contracts/canonical.ts";
import {
  FIELD_WEB_EVIDENCE_MAX_BYTES, FIELD_WEB_JOB_RESERVATION_BYTES, FIELD_WEB_MAX_TEXT_CHARS, FIELD_WEB_VIEW_ITEM_BYTES,
  fieldWebEvidenceView, fieldWebRecordBytes, fieldWebTextPrefix, fieldWebTextShares, fieldWebTextView, fitFieldWebAcquisition,
  isFieldWebEvidenceItem, parseFieldWebAcquisition,
} from "../../src/contracts/field-web.ts";
import type { EvidenceRecord } from "../../src/contracts/types.ts";
import { fieldAcquisition } from "../helpers/field-engagement.ts";

const stored = (text: string) => fieldAcquisition({ text });

describe("stored page text and the view a step shows", () => {
  test("keeps the plan's bounds: a whole derived page in the record, one reservation slot per action", () => {
    expect(FIELD_WEB_MAX_TEXT_CHARS).toBe(262144);
    expect(FIELD_WEB_EVIDENCE_MAX_BYTES).toBe(FIELD_WEB_JOB_RESERVATION_BYTES);
    expect(FIELD_WEB_EVIDENCE_MAX_BYTES).toBeGreaterThan(FIELD_WEB_MAX_TEXT_CHARS);
    expect(parseFieldWebAcquisition({ ...JSON.parse(JSON.stringify(stored(""))), text: "x".repeat(262144) }).text).toHaveLength(262144);
  });

  test("a view marker must describe the text it travels with and only an observed response carries one", () => {
    const full = stored("Welcome to the target");
    // "Welcome to the target" is twenty-one characters.
    expect(parseFieldWebAcquisition({ ...full, textView: { chars: 21, total: 21 } }).textView).toEqual({ chars: 21, total: 21 });
    expect(() => parseFieldWebAcquisition({ ...full, textView: { chars: 7, total: 21 } })).toThrow("Invalid field web text view.");
    expect(() => parseFieldWebAcquisition({ ...full, textView: { chars: 21, total: 20 } })).toThrow("Invalid field web text view.");
    const denied = { ...full, outcome: "scope-denied", status: null, contentType: null, headers: [], cookies: [], tls: null, addresses: [],
      addressClass: null, title: null, text: "", links: [], forms: [], scripts: [], technologies: [], checks: [], bodyBytes: 0,
      bodyTruncated: false, originalDigest: sha256Digest(""), originalBytes: 0, textView: { chars: 0, total: 0 } };
    expect(() => parseFieldWebAcquisition(denied)).toThrow("Invalid field web text view.");
  });

  test("cuts text on a character boundary, never inside a multi-byte character", () => {
    expect(fieldWebTextPrefix("abcdef", 3)).toBe("abc");
    expect(fieldWebTextPrefix("ééé", 4)).toBe("éé");
    expect(fieldWebTextPrefix("😀😀", 5)).toBe("😀");
    expect(fieldWebTextPrefix("abc", 0)).toBe("");
    expect(fieldWebTextPrefix("abc", 99)).toBe("abc");
    expect(new TextEncoder().encode(fieldWebTextPrefix("a😀b".repeat(50), 101)).length).toBeLessThanOrEqual(101);
  });

  test("a record too large for its slot loses page text first and list items last, and never its checks", () => {
    const large = fitFieldWebAcquisition({ ...stored(""), text: "y".repeat(500000) }) as unknown as { text: string; checks: unknown[] };
    expect(large.text).toHaveLength(250000);
    expect(fieldWebRecordBytes(large)).toBeLessThanOrEqual(FIELD_WEB_EVIDENCE_MAX_BYTES);
    expect(large.checks).toEqual(stored("").checks);
    expect(() => parseFieldWebAcquisition(large)).not.toThrow();

    const crowded = fitFieldWebAcquisition({ ...stored("Welcome"), technologies: new Array(2000).fill("t".repeat(200)) }) as unknown as { checks: unknown[]; technologies: string[] };
    expect(crowded.technologies.length).toBeLessThan(2000);
    expect(crowded.technologies.length).toBeGreaterThan(0);
    expect(crowded.checks).toEqual(stored("Welcome").checks);
    expect(fieldWebRecordBytes(crowded)).toBeLessThanOrEqual(FIELD_WEB_EVIDENCE_MAX_BYTES);

    const small = stored("Welcome to the target");
    expect(fitFieldWebAcquisition(small)).toBe(small);
  });

  test("shares a step's text budget with the newest page, each within the item bound", () => {
    expect(fieldWebTextShares([262144, 262144], 32000)).toEqual([8000, 24000]);
    expect(fieldWebTextShares([262144, 262144], 352000)).toEqual([89856, 262144]);
    expect(fieldWebTextShares([262144, 10], 32000)).toEqual([31990, 10]);
    expect(fieldWebTextShares([262144, 262144, 262144], 352000)).toEqual([58666, 58666, 234668]);
    expect(fieldWebTextShares([40000], 0)).toEqual([0]);
    expect(FIELD_WEB_VIEW_ITEM_BYTES).toBe(262144);
    expect(fieldWebTextShares([500000], 1e9)).toEqual([262144]);
  });

  test("the view is a cut copy with a marker; the stored record and its hash rule stay intact", () => {
    const page = stored("a".repeat(40000));
    const view = fieldWebTextView(page, 32000);
    expect(view.text).toHaveLength(32000);
    expect(view.textView).toEqual({ chars: 32000, total: 40000 });
    expect(page.text).toHaveLength(40000);
    expect(page.textView).toBeUndefined();
    expect(fieldWebTextView(page, 100000)).toEqual(page);

    const rawContent = JSON.stringify(page);
    const record: EvidenceRecord = { evidenceId: "ev-1", missionId: "m", runId: "r", artifactKind: "response", mediaType: "application/json",
      basis: "observed", synthetic: false, trustClass: "untrusted-artifact", contentHash: sha256Digest(rawContent), byteLength: rawContent.length, rawContent,
      provenance: { sourceId: "field-web", sourcePath: null, sourceRevision: null, acquisitionMethod: "field-web-inspect", capturedAt: null,
        ingestedAt: "2026-12-24T10:00:00.000Z", derivationLinks: [], relationships: [] } };
    const shown = fieldWebEvidenceView(record, page, 32000);
    expect(isFieldWebEvidenceItem(shown)).toBe(true);
    expect(shown.contentHash).toBe(sha256Digest(shown.rawContent));
    expect(JSON.parse(shown.rawContent).textView).toEqual({ chars: 32000, total: 40000 });
    expect(record.contentHash).toBe(sha256Digest(rawContent));
    expect(isFieldWebEvidenceItem({ ...shown, contentHash: record.contentHash })).toBe(false);
  });
});
