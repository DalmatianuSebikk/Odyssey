import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MonolithStore } from "../../src/monolith/index.ts";
import { assessmentActionDigest } from "../../src/contracts/assessment-action.ts";
import { authorizeAssessmentAction } from "../../src/chandra/assessment-policy.ts";
import { NOW, UNTIL, LAB_CONTENT, setupEngagement } from "../helpers/engagement.ts";

test("ENG-01 durable immutable revisions and mission-scoped approvals survive reopening", () => {
  const dir = mkdtempSync(join(tmpdir(), "odyssey-eng-"));
  const file = join(dir, "store.sqlite");
  let store = new MonolithStore({ dbPath: file });
  try {
    const { engagement, plan, action } = setupEngagement(store);
    expect(() => store.engagements.approvePlan("m", "e", plan.digest, "foreign", NOW, UNTIL)).toThrow();
    store.engagements.approvePlan("m", "e", plan.digest, "operator", NOW, UNTIL);
    const grant = store.engagements.approveAction("m", "e", action, "operator", NOW, UNTIL);
    store.close();
    store = new MonolithStore({ dbPath: file });
    expect(store.engagements.currentEngagement("m", "e")).toEqual(engagement);
    expect(store.engagements.currentEngagement("other", "e")).toBeNull();
    expect(store.engagements.currentPlan("m", "e")).toEqual(plan);
    expect(store.engagements.listApprovals("m", "e").map(row => row.approvalId)).toContain(grant.approvalId);
    const { digest: _, ...body } = engagement;
    const updated = store.engagements.appendEngagement({ ...body, revision: 2, previousDigest: engagement.digest });
    expect(updated.digest).not.toBe(engagement.digest);
    expect(() => store.engagements.approveAction("m", "e", action, "operator", NOW, UNTIL)).toThrow();
    expect(store.engagements.listEngagementRevisions("m", "e")).toEqual([engagement, updated]);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test("approval, reservation, audit and one-use action claim are atomic", () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const { engagement, plan, action, supervisor } = setupEngagement(store);
    const authorize = (candidate: typeof action) => authorizeAssessmentAction({
      supervisor, engagement, plan, action: candidate, actor: { role: "hal", id: "hal-a" }, now: NOW,
    });
    const check = () => store.engagements.reserveAction("m", "e", action, authorize(action), 64, NOW);
    expect(check).toThrow();
    store.engagements.approvePlan("m", "e", plan.digest, "operator", NOW, UNTIL);
    expect(check).toThrow();
    store.engagements.approveAction("m", "e", action, "operator", NOW, UNTIL);
    const receipt = check();
    expect(receipt.actionDigest).toBe(assessmentActionDigest(action));
    expect(receipt.reservedBytes).toBe(64);
    expect(check).toThrow();
    const another = { ...action, actionId: "b" };
    store.engagements.approveAction("m", "e", another, "operator", NOW, UNTIL);
    expect(() => store.engagements.reserveAction("m", "e", another, authorize(another), 64, NOW)).toThrow();
    expect(store.engagements.listActions("m", "e")).toEqual([receipt]);
    expect(store.listAudit("m", "r").some(a => a.action === "assessment:fixture.fetch")).toBe(true);
  } finally { store.close(); }
});


test("failed audit transaction preserves the unused grant and charges no resources", () => {
  let fail = false;
  const store = new MonolithStore({ dbPath: ":memory:", faultInjector: point => {
    if (fail && point === "write-audit") throw new Error("audit fault");
  } });
  try {
    const { engagement, plan, action, supervisor } = setupEngagement(store);
    store.engagements.approvePlan("m", "e", plan.digest, "operator", NOW, UNTIL);
    const grant = store.engagements.approveAction("m", "e", action, "operator", NOW, UNTIL);
    const reserve = () => store.engagements.reserveAction("m", "e", action, authorizeAssessmentAction({
      supervisor, engagement, plan, action, actor: { role: "hal", id: "hal-a" }, now: NOW,
    }), 64, NOW);
    fail = true;
    expect(reserve).toThrow();
    expect(store.engagements.listActions("m", "e")).toHaveLength(0);
    expect(store.engagements.listApprovals("m", "e").find(row => row.approvalId === grant.approvalId)?.usedAt).toBeNull();
    fail = false;
    expect(reserve().approvalId).toBe(grant.approvalId);
  } finally { store.close(); }
});


test("late fixture completion cannot ingest evidence after an action grant expires", () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const { engagement, plan, action, supervisor } = setupEngagement(store);
    const expiry = "2026-12-21T10:01:00.000Z";
    store.engagements.approvePlan("m", "e", plan.digest, "operator", NOW, UNTIL);
    store.engagements.approveAction("m", "e", action, "operator", NOW, expiry);
    const result = store.engagements.reserveAction("m", "e", action, authorizeAssessmentAction({
      supervisor, engagement, plan, action, actor: { role: "hal", id: "hal-a" }, now: NOW,
    }), new TextEncoder().encode(LAB_CONTENT).length, NOW);
    let writes = 0;
    expect(() => store.engagements.commitFixtureEvidence("m", "e", action.actionId, {
      missionId: "m", runId: "r", evidenceId: "ev", artifactKind: "response", mediaType: "application/json",
      basis: "observed", synthetic: true, trustClass: "untrusted-artifact", byteLength: result.reservedBytes,
      rawContent: LAB_CONTENT, contentHash: action.parameters.contentHash,
      provenance: { sourceId: action.parameters.fixtureId, sourceRevision: result.actionDigest, sourcePath: null,
        acquisitionMethod: "local-fixture-read", capturedAt: null, ingestedAt: expiry, derivationLinks: [], relationships: [] },
    }, expiry, record => { writes++; return record; })).toThrow();
    expect(writes).toBe(0);
    expect(store.engagements.listActions("m", "e")[0]?.status).toBe("outcome-unknown");
  } finally { store.close(); }
});


test("unknown future assessment schema is refused before ordinary schema writes", () => {
  const dir = mkdtempSync(join(tmpdir(), "odyssey-eng-format-"));
  const file = join(dir, "future.sqlite");
  try {
    let db = new Database(file);
    db.exec("CREATE TABLE assessment_schema(slot INTEGER PRIMARY KEY, version INTEGER); INSERT INTO assessment_schema VALUES(1,8)");
    db.close();
    expect(() => new MonolithStore({ dbPath: file })).toThrow();
    db = new Database(file);
    expect(db.query("SELECT name FROM sqlite_master WHERE name='missions'").get()).toBeNull();
    db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("assessment schema v2 migrates additively to authenticated assessment v7 and preserves ENG-01 approvals", () => {
  const dir=mkdtempSync(join(tmpdir(),"odyssey-eng-v2-"));const file=join(dir,"legacy.sqlite");
  let store=new MonolithStore({dbPath:file});
  try {
    const {engagement,plan,action}=setupEngagement(store);
    const approval=store.engagements.approvePlan("m","e",plan.digest,"operator",NOW,UNTIL);
    store.engagements.approveAction("m","e",action,"operator",NOW,UNTIL);store.close();
    const db=new Database(file);db.exec("DROP TABLE assessment_reviewed_reports; DROP TABLE assessment_web_critic; DROP TABLE assessment_tool_reviews; DROP TABLE assessment_mcp_reviews; UPDATE assessment_schema SET version=2 WHERE slot=1");db.close();
    store=new MonolithStore({dbPath:file});expect(store.engagements.currentEngagement("m","e")).toEqual(engagement);
    expect(store.engagements.listApprovals("m","e").some(item=>item.approvalId===approval.approvalId)).toBe(true);
    expect(store.engagements.reviewedWebReports("m","e")).toEqual([]);store.close();
    const migrated=new Database(file);expect(migrated.query<{version:number}>("SELECT version FROM assessment_schema WHERE slot=1").get()?.version).toBe(7);migrated.close();
  } finally {store.close();rmSync(dir,{recursive:true,force:true});}
});
