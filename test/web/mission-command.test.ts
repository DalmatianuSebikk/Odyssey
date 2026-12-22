import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const path = resolve("src/web/static/mission.js");
const { isMissionCommand, showMissionBrief } = await import(path);

test("the workstation handles /mission locally and refuses an implicit scope or extra arguments", async () => {
  expect(isMissionCommand("/mission")).toBe(true);
  expect(isMissionCommand("/MISSION another")).toBe(true);
  expect(isMissionCommand("/missionary")).toBe(false);
  const state = { activeConversationMissionId: null, systemEvents: [] as { detail: string }[] };
  let requests = 0;
  const fetch = async () => { requests++; };
  await showMissionBrief(state, "/mission", fetch);
  expect(state.systemEvents.at(-1)?.detail).toContain("Select");
  await showMissionBrief({ ...state, activeConversationMissionId: "selected" }, "/mission another", fetch);
  expect(requests).toBe(0);
  const app = readFileSync(resolve("src/web/static/app.js"), "utf8");
  const handler = app.slice(app.indexOf("async function sendChatMessage()"));
  expect(handler.indexOf("if (isMissionCommand(text))")).toBeGreaterThan(0);
  expect(handler.indexOf("if (isMissionCommand(text))")).toBeLessThan(handler.indexOf("state.messages.push"));
  expect(readFileSync(path, "utf8")).not.toMatch(/innerHTML|localStorage|sessionStorage|\/api\/chat/);
});

test("late replies, failed refreshes and wrong mission IDs cannot show stale data", async () => {
  const state = { activeConversationMissionId: "a:b", systemEvents: [] as { detail: string; error: boolean }[] };
  const brief = { missionId: "a:b", objective: "Original", evidenceCount: 0, observations: [], targets: [], assessments: [] };
  const pending = Promise.withResolvers<{ brief: typeof brief }>();
  const first = showMissionBrief(state, "/mission", () => pending.promise);
  await showMissionBrief(state, "/mission", async (url: string) => {
    expect(url).toBe("/api/missions/a%3Ab/brief");
    return { brief: { ...brief, objective: "Updated" } };
  });
  pending.resolve({ brief });
  await first;
  expect(state.systemEvents).toHaveLength(1);
  expect(state.systemEvents[0]?.detail).toContain("Updated");
  await showMissionBrief(state, "/mission", async () => ({ brief: { ...brief, missionId: "wrong" } }));
  expect(state.systemEvents[0]?.error).toBe(true);
  expect(state.systemEvents[0]?.detail).not.toContain("Original");
  const stale = showMissionBrief(state, "/mission", async () => ({ brief }));
  state.activeConversationMissionId = "other";
  state.systemEvents = [];
  await stale;
  expect(state.systemEvents).toHaveLength(0);
});

test("approval is consumed once and cannot follow a mission switch", async () => {
  const { consumeHandoff } = await import(path);
  const event = { missionBrief: true, approved: true, brief: { missionId: "a", preview: { digest: "pin" } } };
  const state = { systemEvents: [event], activeConversationMissionId: "a" };
  expect(consumeHandoff(state)).toEqual({ approved: true, digest: "pin" });
  expect(consumeHandoff(state)).toBeUndefined();
  event.approved = true;
  state.activeConversationMissionId = "b";
  expect(consumeHandoff(state)).toBeUndefined();
  expect(event.approved).toBe(false);
});

test("the workstation controls attach only an approved preview and submit a pinned operator review", async () => {
  const { addMissionControls, consumeHandoff } = await import(path);
  const elements: Control[] = [];
  class Control {
    textContent = "";
    value = "";
    label = "";
    disabled = false;
    click = async () => {};
    setAttribute(key: string, value: string) { if (key === "aria-label") this.label = value; }
    addEventListener(_name: string, handler: () => Promise<void>) { this.click = handler; }
    appendChild(child: Control) { if (!this.value) this.value = child.value; }
  }
  const doc = { createElement: () => new Control() };
  const globals = globalThis as unknown as { document?: typeof doc };
  const original = globals.document;
  globals.document = doc;
  try {
    const brief = { missionId: "case", objective: "Snapshot", snapshotId: "version", results: [],
      preview: { digest: "pin", selected: [{ slot: 1 }], omitted: [] },
      page: { offset: 0, next: null, limit: 25, totals: { revisions: 1 } },
      assessments: [{ revisionId: "revision", revisionNumber: 1, hypothesisId: "hyp" }] };
    const event = { missionBrief: true, brief };
    const state = { systemEvents: [event], activeConversationMissionId: "case", streaming: false };
    const writes: unknown[] = [];
    addMissionControls({ appendChild: (node: Control) => elements.push(node) }, event, state,
      async (path: string, options?: { body: string }) => {
        if (options) writes.push({ path, ...JSON.parse(options.body) });
        return { brief: { ...brief, assessments: [], observations: [], targets: [], decisions: [], checkpoints: [],
          metrics: {}, revisions: [] } };
      }, () => {});
    expect(consumeHandoff(state)).toBeUndefined();
    await elements.find(el => el.textContent.includes("Attach preview"))!.click();
    expect(consumeHandoff(state)).toEqual({ approved: true, digest: "pin" });
    elements.find(el => el.label === "Reviewer")!.value = "operator";
    elements.find(el => el.label === "Reason for decision")!.value = "test reason";
    await elements.find(el => el.textContent === "Record decision")!.click();
    expect(writes).toEqual([{ path: "/api/missions/case/decisions", snapshotId: "version",
      revisionId: "revision", disposition: "reopen", reason: "test reason", operatorId: "operator",
      maxAgeDays: null, targetId: null }]);
  } finally {
    if (original) globals.document = original;
    else delete globals.document;
  }
});

test("M5 mission brief suppresses the text of held results while showing current claims", async () => {
  const state = { activeConversationMissionId: "desk", systemEvents: [] as {detail: string}[] };
  const brief = { missionId:"desk", observations:[], targets:[], assessments:[], checkpoints:[], decisions:[],
    preview:{ selected:[], omitted:[] }, page:{ totals:{ revisions:0 }, limit:10, offset:0 }, metrics:{},
    results: [{ dependency:{}, withheld:true, statement:"Superseded conclusion" },
      { dependency:{}, withheld:false, statement:"Current conclusion" }] };
  await showMissionBrief(state, "/mission", async () => ({ brief }));
  const detail = state.systemEvents[0]!.detail;
  expect(detail).toContain("Current conclusion");
  expect(detail).not.toContain("Superseded conclusion");
  expect(detail).toContain("Withheld for review");
});
