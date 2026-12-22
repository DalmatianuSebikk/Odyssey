import { Buffer } from "node:buffer";
import { test, expect } from "bun:test";
import { canonicalJson } from "../../src/contracts/index.ts";
import { generateKeyPairSync, sign } from "node:crypto";
import { mapImport, verifyPackage, resolvePackages, nextAction } from "../../src/extensions/defensive.ts";

const keys = generateKeyPairSync("ed25519");
const trust = [{ missionId: "desk", signer: "local", publicKey: keys.publicKey.export({ format: "der", type: "spki" }).toString("base64") }];
const csv = 'id,summary\r\nR1,"Reviewed, ""local"" note"\r\nR2,"Second\nline"\r\n';
const base = { missionId: "desk", signer: "local", id: "bulletin", version: "1.0.0", domain: "phishing-website-analysis",
  interfaceVersion: "1.0.0", dependencies: [], format: "csv", data: csv };
function signed(fields = {}) {
  const manifest = { ...base, ...fields };
  return JSON.stringify({ manifest, signature: sign(null, Buffer.from(canonicalJson(manifest)), keys.privateKey).toString("base64") });
}
test("M4 defensive mapping retains record locators and specifies dropped fields", () => {
  expect(mapImport("csv", csv).rows).toEqual([
    { id: "R1", summary: 'Reviewed, "local" note', locator: "row:2" },
    { id: "R2", summary: "Second\nline", locator: "row:3" }]);
  expect(mapImport("json", '[{"id":"a","summary":"safe"}]').rows[0]!.locator).toBe("/0");
  const sarif = { version: "2.1.0", runs: [{ results: [{ ruleId: "R1", message: { text: "triage" }, locations: [] }] }] };
  const imported = mapImport("sarif", JSON.stringify(sarif));
  expect(imported.rows[0]!.locator).toBe("/runs/0/results/0");
  expect(imported.losses.join(" ")).toContain("locations");
  const stix = { type: "bundle", id: "bundle--4fda48c1-3cc2-4cce-bb7c-a6140dbe165a", objects: [
    { type: "course-of-action", id: "course-of-action--4fda48c1-3cc2-4cce-bb7c-a6140dbe165b", spec_version: "2.1", name: "Review policy" }] };
  expect(mapImport("stix", JSON.stringify(stix)).rows[0]!.locator).toBe("/objects/0");
});
test("M4 rejects ambiguous or malformed input rather than silently dropping invalid rows", () => {
  for (const [format, input] of [["csv", 'id,summary\na,"unterminated'],["csv","id,summary\na,b,c"],
    ["csv","id,summary\na,b\na,c"],["json",'[{"id":"a","id":"b","summary":"note"}]'],
    ["json","[]"],["json",'[{"id":"a","summary":1}]'],["sarif",'{"version":"2.1.0","runs":[{}]}'],
    ["stix",'{"type":"bundle","objects":[{"type":"unknown"}]}'],["text","unknown"]] as const)
    expect(() => mapImport(format, input)).toThrow();
});
test("M4 verifies mission-bound signatures, interface versions and exact dependency pins", () => {
  const input = signed();
  const pack = verifyPackage(input, "desk", trust);
  expect(pack.rows).toHaveLength(2);
  for (const bad of [input.replace("Reviewed","Changed"), signed({ interfaceVersion: "9.0.0" }),
    signed({ dependencies: [{ id: "bulletin", version: "1.0.0", digest: pack.digest }] }), signed({ version: "*" })])
    expect(() => verifyPackage(bad, "desk", trust)).toThrow();
  expect(() => verifyPackage(input, "foreign", trust)).toThrow();
  expect(() => verifyPackage(input, "desk", [])).toThrow();
  expect(() => verifyPackage(input, "desk", [{ ...trust[0]!, missionId: "other" }])).toThrow();
});
test("M4 exact pins, explicit approval, transitive revocation, key withdrawal and rollback", () => {
  const events: ReturnType<typeof nextAction>[] = [];
  const view = () => resolvePackages("desk", events, trust);
  const act = (action: string, value: string) => {
    const input = action === "import" ? { envelope: value } : { digest: value };
    const event = nextAction("desk", events, trust, { ...input, action, reviewer: "reader", reason: "checked" }, "2026-01-02T00:00:00Z");
    events.push(event);
    return event.digest;
  };
  const first = act("import", signed());
  expect(() => act("pin", first)).toThrow();
  act("approve", first);
  act("pin", first);
  const child = act("import", signed({ id: "child", dependencies: [{ id: "bulletin", version: "1.0.0", digest: first }] }));
  act("approve", child);
  act("pin", child);
  expect(view().active).toHaveLength(2);
  const second = act("import", signed({ version: "2.0.0" }));
  act("approve", second);
  act("pin", second);
  expect(view().active.map(x => x.digest)).toEqual([second]);
  expect(() => act("pin", first)).toThrow();
  act("rollback", first);
  expect(view().active).toHaveLength(2);
  expect(resolvePackages("desk", events, []).active).toHaveLength(0);
  act("revoke", first);
  expect(view().active).toHaveLength(0);
  expect(() => act("approve", first)).toThrow();
  expect(() => act("rollback", first)).toThrow();
  expect(() => act("import", signed({ data: "id,summary\na,other" }))).toThrow();
  expect(view().history).toHaveLength(11);
});

test("M4 rejection removes consent to activate even after another approval", () => {
  const events: ReturnType<typeof nextAction>[] = [];
  function record(action: string) {
    events.push(nextAction("desk", events, trust, { action, envelope: signed(), digest: events[0]?.digest,
      reviewer: "reader", reason: "checked" }, "2026-01-02T00:00:00Z"));
  }
  for (const action of ["import","approve","pin","reject","approve"]) record(action);
  expect(resolvePackages("desk", events, trust).active).toHaveLength(0);
  record("pin");
  expect(resolvePackages("desk", events, trust).active).toHaveLength(1);
});

test("M4 failed audit is atomic, restart rechecks trust, revocation during HAL prevents acceptance", async () => {
  const { MonolithStore } = await import("../../src/monolith/index.ts");
  const { OdysseyHarness, createDefaultMockHalRuntime } = await import("../../src/harness/index.ts");
  const { createDefaultDomainRegistry } = await import("../../src/discovery/index.ts");
  const { ChandraSupervisor, createDefaultM0Policy } = await import("../../src/chandra/index.ts");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { join, resolve } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = mkdtempSync(join(tmpdir(),"odyssey-m4-"));
  const dbPath = join(dir, "test.sqlite");
  let fault = true;
  let store = new MonolithStore({ dbPath, packageTrust: trust, faultInjector: point => {
    if (fault && point === "write-audit") throw Error("audit interrupted");
  } });
  const missionId = "desk", registry = createDefaultDomainRegistry(), at = "2026-01-02T00:00:00Z";
  const supervisor = new ChandraSupervisor(createDefaultM0Policy({ missionId, allowedFixtureRoots: [resolve("fixtures")] }));
  const act = (action: string, digest?: string) => new OdysseyHarness({ store, registry, supervisor })
    .recordPackageAction(missionId, { action, digest, snapshotId: store.getMissionBriefSource(missionId)!.snapshotId,
      reviewer: "reader", reason: "checked", envelope: signed() });
  try {
    store.createMission({ missionId, title: "Test", objective: "Check", createdAt: at, updatedAt: at });
    expect(() => act("import")).toThrow();
    expect(store.getMissionBriefSource(missionId)!.packages.history).toHaveLength(0);
    fault = false;
    const digest = act("import").digest;
    act("approve", digest);
    act("pin", digest);
    store.close();
    store = new MonolithStore({ dbPath, packageTrust: [] });
    expect(store.activePackageDomains(missionId)).toEqual([]);
    store.close();
    store = new MonolithStore({ dbPath, packageTrust: trust });
    expect(store.activePackageDomains(missionId)).toEqual([base.domain]);
    const halRuntime = createDefaultMockHalRuntime(registry);
    const execute = halRuntime.execute.bind(halRuntime);
    let submitted = "";
    halRuntime.execute = async (request, handlers) => {
      submitted = JSON.stringify(request);
      act("revoke", digest);
      return execute(request, handlers);
    };
    const harness = new OdysseyHarness({ store, supervisor, registry, halRuntime, knowledgeSource: { selectReferences: () => [] } });
    const domain = registry.get(base.domain)!.declaration;
    const root = resolve("fixtures/m2-phishing/case-02-benign-login");
    const { readdirSync } = await import("node:fs");
    const outcome = await harness.runAssessment({ missionId, runId: "race", domainId: base.domain, objective: "Offline",
      domainRevision: domain.domainRevision, dcsVersion: domain.dcsVersion, questionId: domain.questions[0]!.questionId,
      artifacts: readdirSync(root).filter(f => f.endsWith(".json")).map(f => ({
        sourceId: f, sourcePath: join(root, f), artifactKind: f.slice(0,-5), mediaType: "application/json" })) });
    expect(submitted).toContain("Reviewed,");
    expect(outcome.run?.failure?.code).toBe("stale-mission");
    expect(store.listAcceptedResults(missionId,"race")).toHaveLength(0);
    expect(store.activePackageDomains(missionId)).toHaveLength(0);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test("signed finding profiles preserve SARIF locations and flows privately across reordered exports", async () => {
  const { packageReferences } = await import("../../src/extensions/defensive.ts");
  const results = [8,17].map(startLine => ({ ruleId:"rule", level:"warning", message:{text:"PRIVATE_SUMMARY"},
    locations:[{physicalLocation:{artifactLocation:{uri:"PRIVATE_FILE"}, region:{startLine}}}],
    codeFlows:[{threadFlows:[{locations:[]}]}] }));
  const data = (items:typeof results) => JSON.stringify({version:"2.1.0",runs:[{tool:{driver:{name:"tool",version:"1"}},results:items}]});
  const pack = verifyPackage(signed({format:"sarif-v2",data:data(results)}),"desk",trust);
  const next = mapImport("sarif-v2",data([...results].reverse()));
  expect(pack.rows[0]!.id).toBe(next.rows[1]!.id);
  expect(pack.rows[0]!.id).not.toBe(next.rows[0]!.id);
  expect(pack.rows[0]!.details).toMatchObject({severity:"warning",toolVersion:"1",locations:results[0]!.locations,codeFlows:results[0]!.codeFlows});
  expect(packageReferences([pack],base.domain)).toEqual([]);
  expect(() => mapImport("sarif-v2",data([results[0]!,results[0]!]))).toThrow("Ambiguous");
  expect(() => mapImport("sarif-v2",data([{...results[0]!,locations:[]}]))).toThrow();
  for (const extra of [{kind:"pass"},{kind:"notApplicable"},{baselineState:"absent"},{suppressions:[{}]}])
    expect(() => mapImport("sarif-v2",data([{...results[0]!,...extra}]))).toThrow();
  expect(() => mapImport("sarif-v2",data(results).replace('"threadFlows":[','"threadFlows":[1e999,'))).toThrow("Non-finite");
});

test("finding CSV and JSON share stable identity and exact columns with bounded imports", () => {
  const finding = { id:"item",summary:"Reviewed",tool:"tool",toolVersion:"2",asset:"asset-a",severity:"low",observedAt:"2026-01-01T00:00:00Z",observation:"detected" };
  const csv = Object.keys(finding).join(",")+"\n"+Object.values(finding).join(",");
  const row = mapImport("csv-v2",csv).rows[0]!;
  const rows = Array.from({length:1000},(_,i) => ({...finding,id:i ? "item"+i : "item"}));
  const pack = verifyPackage(signed({format:"json-v2",data:JSON.stringify(rows)}),"desk",trust);
  expect(pack.rows).toHaveLength(1000);
  expect(row.id).toBe(pack.rows[0]!.id);
  expect(()=>mapImport("json-v2",JSON.stringify([finding,{...finding,id:"sarif:"+row.id}]))).toThrow("Ambiguous");
  expect(()=>mapImport("json-v2",JSON.stringify([{...finding,id:"sarif:broken"}]))).toThrow();
  expect(row.details!.sourceDigest).not.toBe(pack.rows[0]!.details!.sourceDigest);
  expect(() => mapImport("json-v2",JSON.stringify([...rows,{...finding,id:"extra"}]))).toThrow();
  for (const bad of [{extra:1},{observedAt:"2026-02-31T12:00:00Z"},{observation:"fixed"}])
    expect(() => mapImport("json-v2",JSON.stringify([{...finding,...bad}]))).toThrow();
  expect(() => mapImport("csv-v2",csv+",extra")).toThrow();
  expect(() => mapImport("json-v2"," ".repeat(512*1024+1))).toThrow();
});
