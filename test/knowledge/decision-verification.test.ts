import { expect, test } from "bun:test";
import { previewMission } from "../../src/ae35/mission.ts";
import { assessmentReviewBlocked, projectMission } from "../../src/knowledge/mission-state.ts";
import { reviewDecision } from "../../src/knowledge/mission-decisions.ts";
import type { MissionSnapshot } from "../../src/knowledge/mission-dependencies.ts";

const at = "2026-01-02T00:00:00Z";
function snapshot(lifecycle = "under-assessment", next = false) {
  const base = { hypothesisId: "h", runId: "r", evidenceRefs: [], gaps: [], limitations: [],
    supportingObservationIds: [], contradictingObservationIds: [], heuristicEvaluationIds: [],
    missingPrerequisites: [], supportingEvidenceRefs: [], contradictingEvidenceRefs: [] };
  const head = { ...base, kind: "assessment-revision", revisionId: "v", revisionNumber: 1, previousRevisionId: null,
    lifecycle, evidenceState: { state: "contradicted" }, linkedClaimId: "claim", recordedAt: at };
  return { mission: { missionId: "m" }, snapshotId: "snap", acquisitions: [], ledger: [], checkpoints: [],
    records: [{ ...base, kind: "hypothesis", createdAt: at, evidenceState: { state: "supported" } }, head,
      ...(next ? [{ ...head, revisionId: "v2", revisionNumber: 2, previousRevisionId: "v", linkedClaimId: null }] : [])],
    results: [{ resultId: "accepted", status: "accepted", claimId: "claim", runId: "r", supporting: [], contradicting: [] }],
    decisions: [] } as unknown as MissionSnapshot;
}
for (const reason of ["retired", "superseded", "replacement", "current"]) test("verification follows recall for "+reason, () => {
  const source = snapshot(reason === "replacement" || reason === "current" ? undefined : reason);
  const state = projectMission({
    ...source,
    records: source.records.map(r => ({...r, evidenceState:{state:"supported"}})),
    ledger: reason === "replacement" ? [{kind:"hypothesis-relationship", relation:"supersedes",
      fromHypothesisId:"new", toHypothesisId:"h"}] : [],
  } as unknown as MissionSnapshot, Date.parse(at));
  const blocked = reason !== "current";
  expect(state.assessments[0]!.state).toBe("supported");
  expect(state.results[0]!.withheld).toBe(blocked);
  expect(previewMission(state).selected.length === 0).toBe(blocked);
  expect(assessmentReviewBlocked(state.assessments[0], "v")).toBe(blocked);
});

test("a result approval cannot override rejection of its linked revision", () => {
  const source = snapshot();
  const state = projectMission({ ...source, decisions: [
    { revisionId: "v", disposition: "reject" }, { resultId: "accepted", disposition: "approve" },
  ] } as unknown as MissionSnapshot, Date.parse(at));
  expect(state.results[0]!.withheld).toBe(true);
  expect(previewMission(state).selected).toEqual([]);
});
for (const state of ["retired", "superseded", "revised"]) test("exclude linked claims after " + state, () => {
  const source = state === "revised" ? snapshot(undefined, true) : snapshot(state);
  expect(projectMission(source, Date.parse(at)).results[0]!.withheld).toBe(true);
});
test("first revision decisions preserve the actual original hypothesis state", () => {
  const decision = reviewDecision(snapshot(), { revisionId: "v", operatorId: "local", reason: "review", disposition: "approve" }, at);
  expect(decision.original).toBe("supported");
});
test("an age policy cannot clear review for a claim with no dated evidence", () => {
  const source = snapshot();
  const state = projectMission({ ...source, decisions: [
    { resultId: "accepted", disposition: "approve", maxAgeDays: 10 },
  ] } as unknown as MissionSnapshot, Date.parse(at));
  expect(state.results[0]!.dependency.freshness).toBe("unknown");
  expect(state.results[0]!.withheld).toBe(true);
});

test("a first polarity reversal holds the linked answer until that exact revision is approved",()=>{
  const source=snapshot();
  const state=projectMission(source,Date.parse(at));
  expect(state.assessments[0]!.reviewReasons).toContain("reversal");
  expect(state.results[0]!.withheld).toBe(true);
  expect(previewMission(state).selected).toEqual([]);
  const decision=reviewDecision(source,{operatorId:"r",reason:"Checked both records",disposition:"approve",revisionId:"v"},at);
  const approved=projectMission({...source,decisions:[decision]},Date.parse(at));
  expect(approved.results[0]!.withheld).toBe(false);
  expect(previewMission(approved).selected.length).toBeGreaterThan(0);
});

test("an unchanged follow-up revision cannot launder an unreviewed reversal",()=>{
  const source=snapshot(undefined,true);
  expect(previewMission(projectMission(source,Date.parse(at))).selected).toEqual([]);
});

test("a conflicting revision cannot become a definitive linked claim through approval",()=>{
  const source=snapshot();
  const conflict={...source,records:source.records.map(r=>r.kind==="assessment-revision"?
    {...r,evidenceState:{state:"conflict"}}:r)} as unknown as MissionSnapshot;
  const decision=reviewDecision(conflict,{operatorId:"r",reason:"Confirmed disagreement",disposition:"approve",revisionId:"v"},at);
  const state=projectMission({...conflict,decisions:[decision]},Date.parse(at));
  expect(state.results[0]!.withheld).toBe(true);
  expect(previewMission(state).text).toContain("conflict");
});

test("different explicit targets retain separate correction scores",async()=>{
  const {measureCorrections}=await import("../../src/knowledge/mission-decisions.ts");
  const target=(id:string)=>({kind:"prediction-target",targetId:id,hypothesisId:"h"});
  const source={...snapshot(),ledger:[target("one"),target("two")]} as unknown as MissionSnapshot;
  const approve=(targetId:string)=>reviewDecision(source,{operatorId:"r",reason:"Checked",disposition:"approve",revisionId:"v",targetId},at);
  const outcome=(targetId:string)=>({kind:"verified-outcome",targetId,observedAt:null,recordedAt:"2026-01-03T00:00:00Z",
    outcomeStatus:"verified-positive",correction:null,outcomeId:"o-"+targetId,verificationKind:"operator-declared"});
  const measured=measureCorrections({...source,decisions:[approve("one"),approve("two")],
    ledger:[...source.ledger,outcome("one"),outcome("two")]} as unknown as MissionSnapshot);
  expect(measured.harmful).toBe(2);
  const generic=(disposition:string)=>reviewDecision(source,{operatorId:"r",reason:"Read again",revisionId:"v",disposition},at);
  for (const disposition of ["approve","reject","reopen"]) {
    const next=measureCorrections({...source,decisions:[approve("one"),generic(disposition)],
      ledger:[...source.ledger,outcome("one")]} as unknown as MissionSnapshot);
    expect(next.harmful).toBe(disposition==="approve"?1:0);
  }
});

test("a later correction suspends the old review without giving its answer to inference",()=>{
  const source=snapshot();
  const decision=reviewDecision(source,{operatorId:"r",reason:"Checked",disposition:"approve",revisionId:"v"},at);
  const corrected={...source,decisions:[decision],ledger:[
    {kind:"prediction-target",targetId:"t",hypothesisId:"h"},
    ...["o","o2"].map((outcomeId,i)=>({kind:"verified-outcome",targetId:"t",outcomeId,
      outcomeStatus:"verified-positive",evidenceRefs:[],recordedAt:"2026-01-0"+(3+i)+"T00:00:00Z",
      correction:i?{previousOutcomeId:"o",reason:"Updated"}:null}))]} as unknown as MissionSnapshot;
  const state=projectMission(corrected,Date.parse(at));
  expect(state.results[0]!.withheld).toBe(true);
  expect(previewMission(state).selected).toEqual([]);
  expect(previewMission(state).text).not.toContain("verified-positive");
  const reviewed=reviewDecision(corrected,{operatorId:"r",reason:"Checked again",disposition:"approve",revisionId:"v"},"2026-01-05T00:00:00Z");
  expect(projectMission({...corrected,decisions:[decision,reviewed]},Date.parse(at)).results[0]!.withheld).toBe(false);
});

test("an unknown intermediate state cannot hide a reversal from either memory consumer",async()=>{
  const {missionHistory}=await import("../../src/ae35/mission.ts");
  const source=snapshot(undefined,true);
  const gap={...source,records:source.records.map(r=>r.kind==="assessment-revision"&&r.revisionId==="v"?
    {...r,evidenceState:{state:"unknown"}}:r)} as unknown as MissionSnapshot;
  const state=projectMission(gap,Date.parse(at));
  expect(previewMission(state).selected).toEqual([]);
  expect(missionHistory(gap,state,{currentRunId:"new",domainId:"d",questionId:"read"}).entries).toEqual([]);
});

test("restating a rejected assessment does not bypass the reviewer",()=>{
  const source=snapshot(undefined,true);
  const records=source.records.map(r=>({...r,evidenceState:{state:"supported"}}));
  const held={...source,records,decisions:[{revisionId:"v",disposition:"reject"}]} as unknown as MissionSnapshot;
  expect(projectMission(held,Date.parse(at)).assessments[0]!.reuseHold).toBe("prior-review");
  expect(previewMission(projectMission(held,Date.parse(at))).selected).toEqual([]);
});

test("loss of decisive support cannot leave an older linked answer active",()=>{
  const source=snapshot();
  const gap={...source,records:source.records.map(r=>r.kind==="assessment-revision"?
    {...r,evidenceState:{state:"unknown"}}:r)} as unknown as MissionSnapshot;
  const state=projectMission(gap,Date.parse(at));
  expect(state.results[0]!.withheld).toBe(true);
  expect(previewMission(state).text).toContain("unknown");
});
