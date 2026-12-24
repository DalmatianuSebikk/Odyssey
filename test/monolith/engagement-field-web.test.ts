import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MonolithStore } from "../../src/monolith/index.ts";
import { authorizeAssessmentAction } from "../../src/chandra/assessment-policy.ts";
import { FIELD_WEB_USER_AGENT } from "../../src/contracts/field-web.ts";
import {
  FIELD_NOW, FIELD_RESERVATION_BYTES, FIELD_UNTIL, fieldAcquisition, fieldAction, fieldEvidence, setupFieldEngagement,
} from "../helpers/field-engagement.ts";

const TOKEN = "field-lease";

function ready(store: MonolithStore, options: Parameters<typeof setupFieldEngagement>[1] = {}) {
  const setup = setupFieldEngagement(store, options);
  store.engagements.approvePlan("m", "e", setup.plan.digest, "operator", FIELD_NOW, FIELD_UNTIL);
  store.engagements.acquireLease("m", "e", "r", setup.plan.digest, TOKEN, FIELD_NOW, 180000);
  const authorize = (action: ReturnType<typeof fieldAction>) => authorizeAssessmentAction({
    supervisor: setup.supervisor, engagement: setup.engagement, plan: setup.plan, action, actor: { role: "hal", id: "hal-a" }, now: FIELD_NOW,
  });
  const approve = (action: ReturnType<typeof fieldAction>) => store.engagements.approveAction("m", "e", action, "operator", FIELD_NOW, FIELD_UNTIL);
  const reserve = (action: ReturnType<typeof fieldAction>, bytes = FIELD_RESERVATION_BYTES) =>
    store.engagements.reserveAction("m", "e", action, authorize(action), bytes, FIELD_NOW, TOKEN);
  const persist = (record: Parameters<Parameters<MonolithStore["engagements"]["commitFieldWebEvidence"]>[5]>[0]) => store.ingestEvidence("m", "r", record).record;
  return { ...setup, authorize, approve, reserve, persist };
}

test("a field web action reserves its fixed evidence budget and commits observed, checked evidence as untrusted non-synthetic data", () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const t = ready(store);
    const action = fieldAction(t, { actionId: "root" });
    t.approve(action);
    const receipt = t.reserve(action);
    expect(receipt.reservedBytes).toBe(FIELD_RESERVATION_BYTES);
    const acquisition = fieldAcquisition();
    const committed = store.engagements.commitFieldWebEvidence("m", "e", "root", fieldEvidence(t, action, acquisition), FIELD_NOW, t.persist, TOKEN);
    expect(committed.status).toBe("succeeded");
    expect(committed.evidenceId).toBe("ev-root");
    const stored = store.listEvidence("m", "r").find(item => item.evidenceId === "ev-root");
    expect(stored?.synthetic).toBe(false);
    expect(stored?.trustClass).toBe("untrusted-artifact");
    expect(stored?.provenance.acquisitionMethod).toBe("field-web-fetch");
    // Only the bounded derived record is stored; the original response is referenced by digest.
    expect(stored?.rawContent).toEqual(JSON.stringify(acquisition));
    expect(stored?.byteLength).toBeLessThanOrEqual(FIELD_RESERVATION_BYTES);
    expect(JSON.parse(stored!.rawContent).originalDigest).not.toBe(stored?.contentHash);
  } finally { store.close(); }
});

test("the ledger refuses any reservation size other than the field evidence budget and never dispatches on a denied gate", () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const t = ready(store, { excludePaths: ["/private/"] });
    const action = fieldAction(t, { actionId: "root" });
    t.approve(action);
    expect(() => t.reserve(action, 16384)).toThrow("field evidence budget");
    const outside = fieldAction(t, { actionId: "outside", path: "/private/secret" });
    expect(t.authorize(outside).allowed).toBe(false);
    expect(() => t.approve(outside)).toThrow("outside the current engagement envelope");
    expect(() => t.reserve(outside)).toThrow();
    expect(store.engagements.listActions("m", "e")).toHaveLength(0);
  } finally { store.close(); }
});

test("a form submitted with other field values is a new request; the same submission twice is refused", () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const t = ready(store, { depth: "active" });
    const form = (actionId: string, user: string) => fieldAction(t, { actionId, path: "/login", method: "POST", contentType: "application/x-www-form-urlencoded", body: `user=${user}&password=` });
    const first = form("first", "");
    t.approve(first);
    expect(t.authorize(first).allowed).toBe(true);
    expect(t.reserve(first).reservedBytes).toBe(FIELD_RESERVATION_BYTES);
    store.engagements.commitFieldWebEvidence("m", "e", "first", fieldEvidence(t, first, fieldAcquisition({ path: "/login", method: "POST" })), FIELD_NOW, t.persist, TOKEN);
    // Acquired once: the identical request is never sent again.
    const same = form("same", "");
    t.approve(same);
    expect(() => t.reserve(same)).toThrow("already been acquired");
    // Other field values are another request of the same target.
    const other = form("other", "admin");
    t.approve(other);
    expect(t.reserve(other).reservedBytes).toBe(FIELD_RESERVATION_BYTES);
  } finally { store.close(); }
});

test("an acquired target is never requested again; a failed one may be retried once; a different path is a new charged action", () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const t = ready(store);
    const root = fieldAction(t, { actionId: "root" });
    t.approve(root);
    t.reserve(root);
    store.engagements.commitFieldWebEvidence("m", "e", "root", fieldEvidence(t, root, fieldAcquisition()), FIELD_NOW, t.persist, TOKEN);
    const repeat = fieldAction(t, { actionId: "repeat" });
    t.approve(repeat);
    expect(() => t.reserve(repeat)).toThrow("already been acquired");
    const unavailable = fieldAcquisition({ path: "/login", outcome: "timeout", detail: "The target did not answer within 15 s.", status: null, contentType: null, headers: [], cookies: [],
      redirectTarget: null, redirectInScope: null, tls: null, addresses: [], addressClass: null, title: null, text: "", redactions: 0, sensitive: false, links: [], forms: [], scripts: [],
      technologies: [], checks: [], originalDigest: null, originalBytes: null, bodyBytes: 0, transport: { kind: "http-client", requestCount: 1, redirectFollowed: false, userAgent: FIELD_WEB_USER_AGENT } });
    const first = fieldAction(t, { actionId: "first", path: "/login" });
    t.approve(first);
    t.reserve(first);
    store.engagements.commitFieldWebEvidence("m", "e", "first", fieldEvidence(t, first, unavailable), FIELD_NOW, t.persist, TOKEN);
    const retry = fieldAction(t, { actionId: "retry", path: "/login" });
    t.approve(retry);
    expect(t.reserve(retry).reservedBytes).toBe(FIELD_RESERVATION_BYTES);
    store.engagements.commitFieldWebEvidence("m", "e", "retry", fieldEvidence(t, retry, unavailable), FIELD_NOW, t.persist, TOKEN);
    expect(store.engagements.listActions("m", "e").find(item => item.action.actionId === "retry")?.status).toBe("failed");
    const third = fieldAction(t, { actionId: "third", path: "/login" });
    t.approve(third);
    expect(() => t.reserve(third)).toThrow("attempted 2 times");
    const head = fieldAction(t, { actionId: "head", method: "HEAD" });
    t.approve(head);
    expect(t.reserve(head).reservedBytes).toBe(FIELD_RESERVATION_BYTES);
    expect(store.engagements.listActions("m", "e").map(item => item.action.actionId)).toEqual(["root", "first", "retry", "head"]);
  } finally { store.close(); }
});

test("evidence that does not match the reservation exactly is refused and the reservation is retained", () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const t = ready(store);
    const root = fieldAction(t, { actionId: "root" });
    t.approve(root);
    t.reserve(root);
    const commit = (evidence: ReturnType<typeof fieldEvidence>) =>
      store.engagements.commitFieldWebEvidence("m", "e", "root", evidence, FIELD_NOW, t.persist, TOKEN);
    expect(() => commit(fieldEvidence(t, root, fieldAcquisition({ path: "/other" })))).toThrow("reservation");
    expect(() => commit(fieldEvidence(t, root, fieldAcquisition({ checks: [] })))).toThrow("check");
    expect(() => commit({ ...fieldEvidence(t, root, fieldAcquisition()), synthetic: true } as ReturnType<typeof fieldEvidence>)).toThrow("reservation");
    expect(() => commit(fieldEvidence(t, root, fieldAcquisition({ origin: "https://other.example" })))).toThrow("reservation");
    expect(store.listEvidence("m", "r")).toHaveLength(0);
    expect(store.engagements.listActions("m", "e")[0]?.status).toBe("reserved");
    // After the authorization window nothing can complete the reservation: the write is refused whole.
    expect(() => store.engagements.commitFieldWebEvidence("m", "e", "root", fieldEvidence(t, root, fieldAcquisition()), "2026-12-22T13:00:00.000Z", t.persist, TOKEN)).toThrow();
    expect(store.engagements.listActions("m", "e")[0]?.status).not.toBe("succeeded");
    expect(store.listEvidence("m", "r")).toHaveLength(0);
  } finally { store.close(); }
});

test("a request that never reached the target commits as failed with its outcome, without response content", () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const t = ready(store);
    const action = fieldAction(t, { actionId: "denied" });
    t.approve(action);
    t.reserve(action);
    const denied = fieldAcquisition({ outcome: "dns-denied", detail: "target-host-not-allowed", status: null, contentType: null, headers: [], tls: null,
      addresses: [], addressClass: null, title: null, text: "", checks: [], originalDigest: null, originalBytes: null, timingMs: null,
      transport: { kind: "none", requestCount: 0, redirectFollowed: false, userAgent: FIELD_WEB_USER_AGENT } });
    const committed = store.engagements.commitFieldWebEvidence("m", "e", "denied", fieldEvidence(t, action, denied), FIELD_NOW, t.persist, TOKEN);
    expect(committed.status).toBe("failed");
    expect(committed.reason).toContain("dns-denied");
  } finally { store.close(); }
});

test("field receipts survive reopening the store with their non-synthetic evidence intact", () => {
  const dir = mkdtempSync(join(tmpdir(), "odyssey-field-eng-"));
  const file = join(dir, "store.sqlite");
  let store = new MonolithStore({ dbPath: file });
  try {
    const t = ready(store);
    const action = fieldAction(t, { actionId: "root" });
    t.approve(action);
    t.reserve(action);
    store.engagements.commitFieldWebEvidence("m", "e", "root", fieldEvidence(t, action, fieldAcquisition()), FIELD_NOW, t.persist, TOKEN);
    store.close();
    store = new MonolithStore({ dbPath: file });
    expect(store.engagements.listActions("m", "e")[0]?.status).toBe("succeeded");
    expect(store.listEvidence("m", "r").some(item => item.synthetic === false && item.provenance.acquisitionMethod === "field-web-fetch")).toBe(true);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});
