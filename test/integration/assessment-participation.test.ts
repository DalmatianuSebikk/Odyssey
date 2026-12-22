import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, test } from "bun:test";
import { MonolithStore } from "../../src/monolith/index.ts";
import { learningReport } from "../../src/knowledge/learning.ts";
import { buildConnectivityReport } from "../../src/views/connectivity.ts";
import { cognitiveFixture } from "./assessment-fixture.ts";

test("cognitive context, decision history, outcome and report are inspectable in the existing read models", async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const { desk, advance } = await cognitiveFixture(store, "cognition-participation");
    const result = await advance();
    expect(result.runs[0]?.state).toBe("completed");
    const cognition = result.cognition!;
    expect(cognition.participation.some(item => item.consumer === "HAL" && item.outcome === "ok" && item.reasoningIds.length > 0 && item.knowledgeIds.length > 0)).toBe(true);
    expect(cognition.motors.find(item => item.motor === "DISCOVERY")?.status).toBe("recorded");
    expect(cognition.motors.find(item => item.motor === "mathematical reasoning")?.status).toBe("included");
    expect(cognition.knowledge.filter(item => item.kind === "verified-outcome")).toHaveLength(1);
    const learning = learningReport(store, "cognition-participation");
    expect(learning.excluded.some(item => item.reasons.includes("synthetic-mock-assessment-forecast"))).toBe(true);
    expect(learning.assessmentCognition[0]?.helpful).toBe(1);
    const graph = buildConnectivityReport({ store, filters: { missionId: "cognition-participation" } });
    expect(graph.assessmentCognition?.[0]?.decisions).toBe(2);
    expect(graph.assessmentCognition?.[0]?.hypotheses).toBe(2);
    expect(graph.assessmentCognition?.[0]?.outcomes).toBe(1);
    const reviewed = desk.reviewReport("cognition-participation", "laboratory", result.webReport!.digest, "op");
    expect(reviewed.reviewedReport?.markdown).toContain("Verified cookie metadata conclusion conflicting");
    expect(reviewed.reviewedReport?.markdown).not.toContain(cognition.state.hypotheses[0]!.hypothesisId);
    expect(reviewed.reviewedReport?.reportDigest).toBe(result.webReport!.digest);
  } finally { store.close(); }
});

test("held-out consistent fixture outcomes remain independent of resource names and forecast labels", async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const { advance } = await cognitiveFixture(store, "cognition-consistent", { conflict: false });
    const result = await advance();
    expect(result.runs[0]?.state).toBe("completed");
    expect(result.cognition?.state.conclusion).toBe("consistent");
    expect(result.cognition?.knowledge.find(item => item.kind === "verified-outcome")?.outcomeStatus).toBe("verified-negative");
    expect(result.cognition?.decisions.at(-1)?.parameters.conclusion).toBe("consistent");
  } finally { store.close(); }
});

test("reviewed Markdown and PDF must independently match the approved edition", async () => {
  const dir = mkdtempSync(join(tmpdir(), "edition-check-")), dbPath = join(dir, "test.sqlite");
  const store = new MonolithStore({ dbPath }), db = new Database(dbPath);
  try {
    const mission = "edition-check";
    const { desk, advance } = await cognitiveFixture(store, mission);
    const result = await advance();
    const edition = desk.reviewReport(mission, "laboratory", result.webReport!.digest, "op").reviewedReport!;
    for (const field of ["markdown", "pdf"]) {
      db.run("UPDATE assessment_reviewed_reports SET payload=?", JSON.stringify({ ...edition, [field]: "changed" }));
      expect(() => desk.status(mission, "laboratory")).toThrow();
    }
    db.run("UPDATE assessment_reviewed_reports SET payload=?", JSON.stringify(edition));
    expect(desk.status(mission, "laboratory").reviewedReport).toEqual(edition);
    db.run("UPDATE audit_log SET metadata_json=json_remove(metadata_json,'$.exportDigest') WHERE action='assessment:web-report-review'");
    expect(desk.status(mission, "laboratory").reviewedReport).toEqual(edition);
    db.run("UPDATE assessment_reviewed_reports SET payload=?", JSON.stringify({ ...edition, pdf: "changed" }));
    expect(() => desk.status(mission, "laboratory")).toThrow("Legacy reviewed export mismatch");
  } finally { db.close(); store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test("one desk snapshot reuses reads only within the current request", async () => {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const mission = "desk-reads";
    const { desk, advance } = await cognitiveFixture(store, mission, { mcp: true });
    const first = await advance();
    let briefs = 0, audits = 0, steps = 0;
    const brief = store.getMissionBriefSource.bind(store), audit = store.listAudit.bind(store), list = store.engagements.listSteps.bind(store.engagements);
    store.getMissionBriefSource = id => { briefs++; return brief(id); };
    store.listAudit = (...args) => { audits++; return audit(...args); };
    store.engagements.listSteps = (...args) => { steps++; return list(...args); };
    for (const calls of [1, 2]) {
      expect(desk.status(mission, "laboratory")).toEqual(first);
      expect([briefs, audits, steps]).toEqual([calls, calls, calls]);
    }
  } finally { store.close(); }
});
