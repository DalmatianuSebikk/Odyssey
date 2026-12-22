import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { resourcesFor } from "../../src/web/workstation.ts";
import type { UsageRecord } from "../../src/contracts/index.ts";

const client = () => import(resolve("src/web/static/workstation.js"));

test("M3.7 resource totals separate missing, partial, mock and overlapping counts", () => {
  const operation = { usageId: "a", operation: "hal.chat", syntheticMock: false,
    telemetry: { requestCount: 2, usagePartial: false },
    providerTokens: { input: 400, output: 100, reasoning: 80, cacheRead: null, overlapSemantics: "included" },
  } as UsageRecord;
  const mock = { ...operation, usageId: "b", syntheticMock: true };
  expect(resourcesFor([operation, mock, { ...operation, operation: "context.compile" }])).toMatchObject({
    input: 400, output: 100, reasoning: 80, requests: 2, mockCount: 1, costUsd: null });
  expect(resourcesFor([mock]).input).toBeNull();
  const partial = { ...operation, telemetry: { ...operation.telemetry!, usagePartial: true } };
  expect(resourcesFor([operation, partial]).input).toBeNull();
  expect(resourcesFor([partial]).operations[0]?.partial.input).toBe(400);
  expect(resourcesFor([{ ...operation, providerTokens: { ...operation.providerTokens, reasoning: null } }]).reasoning).toBeNull();
});

test("M3.7 chat shortcuts stay local, including unsupported arguments", async () => {
  const { localCommand } = await client();
  for (const id of ["cases","packages","resume","context","evidence","summary","review","history","compare","report","budget","model","privacy","intelligence"]) {
    expect(localCommand("/" + id.toUpperCase())).toBe(id);
    expect(localCommand("/" + id + " other-mission")).toBe("commands");
  }
  expect(localCommand("/mission")).toBeNull(); // existing explicit brief and handoff
  for(const command of ["/explore inspect the case","/capabilities","/whereami","/workflow","/plan create a mission"])expect(localCommand(command)).toBeNull();
  expect(localCommand("explain /model")).toBeNull();
  expect(localCommand("/unknown")).toBe("commands");
});

test("M3.7 comparison keeps missing costs unknown and identifies different inputs", async () => {
  const { compareRuns } = await client();
  const a = { runId: "a", domainId: "d", questionId: "q", contexts: [{ manifest: [{ contentHash: "1" }] }] };
  const b = { ...a, runId: "b", questionId: "other", contexts: [] };
  const operations = [{ runId: "a", exact: { input: 10 } }, { runId: "b", exact: { input: 22 } }];
  expect(compareRuns(a,b,operations)).toMatchObject({ comparable: false, removed: ["1"], added: [], input: 12, reasoning: null });
  expect(compareRuns(a,a,operations)).toBeNull();
  expect(compareRuns(a,{ ...a, runId: "c" },operations)).toMatchObject({ comparable: true, input: null });
});

test("M5.18 source approval is consumed once and cannot follow a scope switch", async () => {
  const { localCommand, takeSources } = await client();
  expect(localCommand("/sources")).toBe("sources");
  const choice={missionId:"desk",runId:"r"};
  const state={activeConversationMissionId:"desk", activeConversationId:"a",sourceChoice:{choice,conversationId:"a"}};
  expect(takeSources(state)).toEqual(choice);
  expect(takeSources(state)).toBeUndefined();
  expect(takeSources({...state,sourceChoice:{choice,conversationId:"b"}})).toBeUndefined();
  expect(takeSources({...state,activeConversationMissionId:"other",sourceChoice:{choice,conversationId:"a"}})).toBeUndefined();
});

test("M5.18 workstation recomputes paired gains, rejects missing trials and distinguishes dry runs",async()=>{
  const { compareSourceStudy } = await client();
  const {interop}=await import("../../scripts/verify-interoperability.ts");
  expect(typeof compareSourceStudy).toBe("function");
  expect(compareSourceStudy(await interop([])).comparisons).toBeNull();
  const study=await interop([],async()=>({text:'{"answer":"unknown"}',finish:"stop",input:10,output:2,reasoning:null}));
  const numeric=await interop([],async()=>({text:'{"answer":14}',finish:"stop",input:10,output:2,reasoning:null}));
  expect(compareSourceStudy(numeric)).toMatchObject({correct:0,answerCorrect:2});
  const old={...numeric,rows:numeric.rows.map(({answerCorrect,...r})=>r)};
  expect(compareSourceStudy(old).answerCorrect).toBeNull();
  expect(()=>compareSourceStudy({...numeric,rows:[old.rows[0],...numeric.rows.slice(1)]})).toThrow();
  expect(compareSourceStudy({...study,quality:{}}).comparisons[0]).toMatchObject({gains:0,losses:0,paired:16,reasoning:null});
  expect(()=>compareSourceStudy({...study,rows:study.rows.slice(1)})).toThrow();
  expect(()=>compareSourceStudy({...study,rows:[study.rows[1],...study.rows.slice(1)]})).toThrow();
  expect(()=>compareSourceStudy({...study,rows:study.rows.map((r,i)=>i===0?{...r,caseHash:"wrong"}:r)})).toThrow();
});
test("Stage 1 opens the evidence review from a local shortcut",async()=>{
  const {localCommand}=await client();
  expect(localCommand("/checks")).toBe("checks");
  expect(localCommand("/checks fake-scope")).toBe("commands");
});

test("Finding rows preserve unknown metadata, distinct case links, age and disputed evidence",async()=>{
  const {findingRows}=await import(resolve("src/web/static/findings.js"));
  const bare={runId:"A",resultId:"result"};
  const rows=findingRows([bare,{...bare,runId:"B",recordedAt:"2026-01-03",contradictoryCitations:[{}]}],{findings:[
    {...bare,caseId:"one",owner:"Operator",status:"draft"},{...bare,caseId:"two",disputed:true},
  ]},Date.parse("2026-01-08"));
  expect(rows).toHaveLength(3);
  expect(rows[0]).toMatchObject({days:null,owner:"Operator",status:"draft",disputed:null});
  expect(rows[1]).toMatchObject({days:null,owner:null,status:null,disputed:"Disputed"});
  expect(rows[2]).toMatchObject({days:5,owner:null,disputed:"Disputed"});
  expect((await client()).localCommand("/artifacts")).toBe("artifacts");
});

test("Workstation search resolves all local tools without accepting data as commands", async()=>{
  const {searchPanels,localCommand}=await client();
  const keys=["checks","summary","sources","context","evidence","intelligence","inbox","trial","artifacts",
    "cases","packages","history","review","compare","report","budget","resume","model","privacy","commands","diagnostics"];
  expect(typeof searchPanels).toBe("function");
  expect(searchPanels("").map((p:{id:string})=>p.id).sort()).toEqual(keys.sort());
  for(const key of keys) expect(searchPanels(" /"+key.toUpperCase()+" ")[0].id).toBe(localCommand("/"+key));
  expect(searchPanels("  ReQuEsT   limit ")[0].id).toBe("budget");
  expect(searchPanels("/trial something")).toEqual([]);
  expect(searchPanels("__proto__")).toEqual([]);
});

test("Navigation keeps conversation, evidence and cognition scope independent",async()=>{
  const {viewMission}=await client();
  expect(typeof viewMission).toBe("function");
  const s={activeMissionId:"desk",activeConversationMissionId:null,cognitionMissionId:"lab",evidenceFilterMissionId:"archive"};
  for(const [activeView,expected] of Object.entries({conversation:null,missions:"desk",investigation:"desk",evidence:"archive",cognition:"lab",systems:null,logs:null})){
    expect(viewMission({...s,activeView})).toBe(expected);
  }
  expect(viewMission({...s,activeView:"conversation",activeConversationMissionId:"work"})).toBe("work");
  for(const cognitionView of ["extensions","evaluation"])
    expect(viewMission({...s,activeView:"cognition",cognitionView})).toBeNull();
});

test("Suggested panels stay local, limited and relevant to the opening subject",async()=>{
  const {suggestPanels}=await client();
  expect(typeof suggestPanels).toBe("function");
  expect(suggestPanels("Review the synthetic handoff")).toEqual(["inbox"]);
  expect(suggestPanels("Explain the token budget and context cache")).toEqual(["budget","context"]);
  expect(suggestPanels("Draft a report with citations and a timeline")).toEqual(["artifacts","report"]);
  expect(suggestPanels("Hello")).toEqual([]);
  expect(suggestPanels("redraft the budgetary plan")).toEqual([]);
  expect(suggestPanels("/unknown")).toEqual([]);
});

test("Fresh chat openings rotate without repeats across a full cycle",async()=>{
  const {openingDeck}=await import(resolve("src/web/static/navigation.js"));
  expect(typeof openingDeck).toBe("function");
  const next=openingDeck();
  const messages=Array.from({length:36},()=>next());
  expect(new Set(messages.slice(0,10)).size).toBe(10);
  expect(messages.every((v,i)=>v!==messages[i-1] && v.length<48)).toBe(true);
});

test("maintenance is searchable through local navigation and settings",async()=>{
  const desk=await client();
  expect(desk.localCommand("/diagnostics")).toBe("diagnostics");
  expect(desk.searchPanels("maintenance")[0].id).toBe("diagnostics");
  const settings=await import(resolve("src/web/static/settings.js"));
  expect(settings.findSettings("diagnostic retention")[0].id).toBe("diagnostics");
});
