import { expect, test } from "bun:test";
import { loadStaticAssets } from "../../src/web/server.ts";
import { resolve } from "node:path";

// Exercise the shipped DOM module without a browser dependency. The test surface
// implements only the element operations the panel needs and records text verbatim.
class Element {
  readonly tag: string;
  children: Element[] = [];
  private content = "";
  readonly attributes = new Map<string, string>();
  readonly listeners = new Map<string, (() => unknown)[]>();
  disabled = false;
  required = false;
  checked = false;
  value = "";
  constructor(tag: string) { this.tag = tag; }
  get textContent(): string { return this.content + this.children.map(child => child.textContent).join(""); }
  set textContent(value: string) { this.content = String(value); this.children = []; }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  append(...items: Element[]) { this.children.push(...items); }
  replaceChildren(...items: Element[]) { this.children = items; this.content = ""; }
  insertBefore(child: Element, before: Element) { this.children.splice(this.children.indexOf(before), 0, child); }
  addEventListener(name: string, listener: (event: { preventDefault(): void }) => unknown) {
    this.listeners.set(name, [...(this.listeners.get(name) ?? []), () => listener({ preventDefault() {} })]);
  }
  querySelectorAll(tag: string): Element[] { return this.children.flatMap(item => [...(item.tag === tag ? [item] : []), ...item.querySelectorAll(tag)]); }
  async fire(event: string) {
    if (event === "click" && this.disabled) return;
    await Promise.all((this.listeners.get(event) ?? []).map(listener => listener()));
    // The panel intentionally starts some async operations from void click handlers.
    await new Promise<void>(done => setTimeout(done, 1));
  }
}
const labelled = (root: Element, tag: string, title: string) => root.querySelectorAll(tag).find(item => item.attributes.get("aria-label") === title)!;
const button = (root: Element, title: string) => root.querySelectorAll("button").find(item => item.textContent === title)!;
const MANIFEST = `sha256:${"a".repeat(64)}`;
const ENVIRONMENT = `sha256:${"b".repeat(64)}`;
const PLAN = `sha256:${"c".repeat(64)}`;
const IMAGE = `sha256:${"d".repeat(64)}`;
const EXECUTABLE = "/usr/local/bin/python3";
const ARGV = ["-I", "-S", "-B", "-m", "json.tool", "--sort-keys", "--indent", "2"];
const hostile = "<img src=x onerror=alert(1)>";
const missionId = "terminal-mission";
const engagementId = "laboratory";
const runId = "terminal-run";
const operator = "terminal-operator";
const parameters = { toolId: "json-format", version: "1.0.0", manifestDigest: MANIFEST, environmentDigest: ENVIRONMENT,
  options: { sortKeys: true, indent: 2 }, inputs: [], timeoutMs: 10000, maxOutputBytes: 8192, objective: hostile };
const action = { actionId: "command-action", capabilityId: "command.run", parameters };
const preview = { actionId: action.actionId, sequence: 4, status: "awaiting-approval", executable: EXECUTABLE, argv: ARGV, manifestDigest: MANIFEST, parameters };
const manifest = { toolId: "json-format", version: "1.0.0", executable: EXECUTABLE, digest: MANIFEST, environmentDigest: ENVIRONMENT, imageId: IMAGE };

function status(previews: unknown[] = [preview], toolStatus = "approved") {
  return { engagement: { missionId, engagementId, profile: "laboratory-terminal", operatorIdentity: operator }, plan: { digest: PLAN },
    runs: [{ runId, state: "suspended" }], concerns: [{ missionId, engagementId, runId, planDigest: PLAN, step: 4,
      concernId: "exact-concern", kind: "approval", state: "open", message: "Review the command" }],
    steps: [{ sequence: 4, runId, status: "awaiting-approval", action }], commandTool: { manifest, status: toolStatus, review: { operator } },
    commandPreviews: previews, commandResults: [{ evidenceId: "result", runId, contentHash: IMAGE, verifiedAgainstInputs: true,
      observed: { status: "succeeded", exitCode: 0, durationMs: 170, cleanupVerified: true, stdout: hostile, stderr: "", executable: EXECUTABLE, argv: ARGV } }],
    webReport: { digest: PLAN, coverage: { rows: [] }, findings: [], command: { verification: "verified", attempts: [] } },
    cognition: { state: { conclusion: "conflicting", hypotheses: [{ hypothesis: "consistent", state: "contradicted", statement: hostile }] },
      decisions: [{ capabilityId: "cognition.verify", status: "accepted" }], participation: [{ consumer: "HAL", outcome: "ok" }],
      motors: [{ motor: "DISCOVERY", status: "recorded" }], critique: { disposition: "disputes", conclusion: "conflicting", note: hostile } } };
}

test("field mission opens its persisted status and shows scope decisions and report as inert text", async () => {
  const previous=Object.getOwnPropertyDescriptor(globalThis,"document");
  Object.defineProperty(globalThis,"document",{configurable:true,value:{createElement:(tag:string)=>new Element(tag)}});
  try {
    const module=await import(resolve("src/web/static/engagement.js")) as {createEngagementPanel:(api:(url:string,request?:{body:string})=>Promise<unknown>,onCreated:(id:string)=>Promise<void>)=>{element:Element;selectMission:(id:string)=>void}};
    const reads:string[]=[],posts:string[]=[];
    const fieldMission="local-field-review";
    const panel=module.createEngagementPanel(async(url,request)=>{
      if(request){posts.push(request.body);return {result:{}};}
      if(url==="/api/engagement")return {available:true};
      reads.push(url);
      return {result:{engagement:{missionId:fieldMission,engagementId:"field",profile:"field-web",automation:"phase",operatorIdentity:"Operator",authorization:{validUntil:"2026-12-23T12:00:00Z"},fieldScope:{origins:["http://127.0.0.1:3000"],excludePaths:["/private"],respectRobots:true}},
        runs:[{runId:"field-run",state:"completed"}],steps:[{sequence:2,status:"failed",reason:"Outside approved scope"}],concerns:[],fieldScopeDecisions:[{decision:"allow",reason:"Approved read-only request"},{decision:"deny",reason:hostile}],fieldReport:{digest:IMAGE,requests:{observed:1,failed:1},findings:[{severity:"info",title:"Configuration observation"}]},fieldReportPreview:"# Field web assessment report",fieldReportWorkerAvailable:true}};
    },async()=>{});
    await new Promise<void>(done=>setTimeout(done,1));
    panel.selectMission(fieldMission);
    await new Promise<void>(done=>setTimeout(done,1));
    expect(reads).toEqual([`/api/engagement?missionId=${fieldMission}`]);
    expect(panel.element.textContent).toContain("CHANDRA · Approved scope");
    expect(panel.element.textContent).toContain("Phase approval covers routine read-only actions");
    expect(panel.element.textContent).toContain("1 allowed · 1 denied gate decisions");
    expect(panel.element.textContent).toContain("Outside approved scope");
    expect(panel.element.textContent).toContain("Read-only field assessment report");
    expect(panel.element.textContent).toContain(hostile);
    expect(panel.element.querySelectorAll("img")).toHaveLength(0);
    expect(posts).toHaveLength(0);
    expect(button(panel.element,"Verify report totals in Docker").disabled).toBe(true);
    const identity=labelled(panel.element,"input","Operator for control and approval");
    identity.value="Operator";await identity.fire("input");
    expect(button(panel.element,"Verify report totals in Docker").disabled).toBe(false);
    await button(panel.element,"Verify report totals in Docker").fire("click");
    expect(JSON.parse(posts[0]!)).toEqual({action:"verify-field-report",missionId:fieldMission,engagementId:"field",confirm:true,operator:"Operator",reportDigest:IMAGE});
  } finally {
    if(previous)Object.defineProperty(globalThis,"document",previous);else Reflect.deleteProperty(globalThis,"document");
  }
});

test("terminal profile requires image and exact controls; previews and results stay text-only", async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, value: { createElement: (tag: string) => new Element(tag) } });
  try {
    const source = loadStaticAssets(resolve("src/web/static"))["/engagement.js"]?.body ?? "";
    expect(source).toContain("Terminal + owned web laboratory");
    expect(/innerHTML|outerHTML|document\.write|\beval\(|localStorage|sessionStorage/.test(source)).toBe(false);
    const modulePath = resolve("src/web/static/engagement.js");
    const module = await import(modulePath) as { createEngagementPanel: (api: (url: string, request?: { body: string }) => Promise<unknown>, onCreated: (id: string) => Promise<void>) => { element: Element; selectMission: (id: string) => void } };
    const posts: Record<string, unknown>[] = [];
    const created: string[] = [];
    let persisted = status();
    const api = async (url: string, request?: { body: string }) => {
      if (request) {
        const body = JSON.parse(request.body) as Record<string, unknown>;
        posts.push(body);
        if (body.action === "revoke-tool") persisted = status([preview], "revoked");
        return { result: {} };
      }
      if (url === "/api/engagement") return { available: true };
      return { result: persisted };
    };
    const panel = module.createEngagementPanel(api, async id => { created.push(id); });
    const root = panel.element;
    await new Promise<void>(done => setTimeout(done, 1));
    const form = root.querySelectorAll("form")[0]!;
    const create = button(root, "Create engagement");
    const profile = labelled(root, "select", "Laboratory profile");
    const image = labelled(root, "input", "Worker image ID");
    labelled(root, "input", "New mission ID").value = missionId;
    labelled(root, "input", "Operator identity").value = operator;
    labelled(root, "select", "Automation").value = "action";
    profile.value = "terminal";
    form.querySelectorAll("input").at(-1)!.checked = true;
    await form.fire("input");
    expect(image.required).toBe(true);
    expect(create.disabled).toBe(true);
    image.value = "latest";
    await form.fire("input");
    expect(create.disabled).toBe(true);
    image.value = IMAGE;
    await form.fire("input");
    expect(create.disabled).toBe(false);
    expect(posts).toHaveLength(0);
    await form.fire("submit");
    expect(created).toEqual([missionId]);
    expect(posts).toEqual([{ action: "create", missionId, operator, automation: "action", confirm: true, workerImage: IMAGE, webLab: true, terminalLab: true }]);
    panel.selectMission(missionId);
    await new Promise<void>(done => setTimeout(done, 1));
    expect(root.textContent).toContain(EXECUTABLE);
    expect(root.textContent).toContain("Operational cognition");
    expect(root.textContent).toContain("Independent metadata conclusion: conflicting");
    expect(root.textContent).toContain("DISCOVERY · recorded");
    expect(root.textContent).toContain("Exact command preview");
    expect(root.textContent).toContain("\"--sort-keys\"");
    expect(root.textContent).toContain("Exit code 0 · Duration 170 ms");
    expect(root.textContent).toContain("Verified against original inputs: yes");
    expect(root.textContent).toContain(hostile);
    expect(root.querySelectorAll("img")).toHaveLength(0);
    expect(button(root, "Approve action").disabled).toBe(true);
    expect(button(root, "Revoke exact tool manifest").disabled).toBe(true);
    const identity = labelled(root, "input", "Operator for control and approval");
    identity.value = operator;
    await identity.fire("input");
    expect(button(root, "Approve action").disabled).toBe(false);
    expect(button(root, "Revoke exact tool manifest").disabled).toBe(false);
    expect(posts).toHaveLength(1);
    await button(root, "Approve action").fire("click");
    expect(posts.at(-1)).toEqual({ action: "approve", missionId, engagementId, confirm: true, operator, concernId: "exact-concern" });
    persisted = status([{ ...preview, manifestDigest: IMAGE }]);
    await button(root, "Refresh status").fire("click");
    expect(button(root, "Approve action").disabled).toBe(true);
    expect(root.textContent).toContain("Exact command preview unavailable.");
    await button(root, "Revoke exact tool manifest").fire("click");
    expect(posts.at(-1)).toEqual({ action: "revoke-tool", missionId, engagementId, confirm: true, operator, toolDigest: MANIFEST });
    expect(root.textContent).toContain("revoked");
    expect(button(root, "Revoke exact tool manifest")).toBeUndefined();
    expect(button(root, "Approve action").disabled).toBe(true);
    expect(posts).toHaveLength(3);
    const mcpParameters = { toolId: "cookie-metadata-summary", version: "1.0.0", manifestDigest: IMAGE, environmentDigest: ENVIRONMENT,
      inputs: [], timeoutMs: 10000, maxOutputBytes: 8192, objective: hostile };
    const mcpAction = { actionId: "mcp-action", capabilityId: "mcp.invoke", parameters: mcpParameters };
    const mcpStatus = { ...status([], "revoked"), engagement: { ...status().engagement, mcpManifestDigest: IMAGE },
      concerns: [{ ...status().concerns[0]!, message: "Review the MCP invocation" }], steps: [{ sequence: 4, runId, status: "awaiting-approval", action: mcpAction }],
      mcpTool: { manifest: { digest: IMAGE, toolId: mcpParameters.toolId, version: mcpParameters.version, serverId: "odyssey-assessment-cookie-metadata" }, status: "approved" },
      mcpLifecycle: { advertised: true, review: "approved", authorized: true, grants: { hal: "invoke-and-read", sal: "review" }, verified: true,
        proposed: [{ actionId: "mcp-action", sequence: 4, status: "awaiting-approval" }], denials: [], attempts: [{ invocation: "invoked", responseReceived: true,
          receiptStatus: "succeeded", contextIncluded: [{ consumer: "HAL", outcome: "ok" }, { consumer: "SAL", outcome: "ok" }], referenced: { hal: true, sal: true } }] },
      mcpResults: [{ observed: { status: "succeeded", stdout: hostile } }] };
    persisted = mcpStatus as unknown as typeof persisted;
    await button(root, "Refresh status").fire("click");
    expect(root.textContent).toContain("Reviewed assessment MCP");
    expect(root.textContent).toContain("Exact reviewed MCP invocation");
    expect(root.textContent).toContain("HAL verification binding: yes");
    expect(root.textContent).toContain("SAL evidence citation: yes");
    expect(root.querySelectorAll("img")).toHaveLength(0);
    expect(button(root, "Approve action").disabled).toBe(false);
    await button(root, "Revoke exact MCP manifest").fire("click");
    expect(posts.at(-1)).toEqual({ action: "revoke-tool", missionId, engagementId, confirm: true, operator, toolDigest: IMAGE });
  } finally {
    if (previous) Object.defineProperty(globalThis, "document", previous);
    else Reflect.deleteProperty(globalThis, "document");
  }
});

test("account profile keeps remediation, revocation and newly authorized retest scoped to the selected engagement", async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, value: { createElement: (tag: string) => new Element(tag) } });
  try {
    const module = await import(resolve("src/web/static/engagement.js")) as { createEngagementPanel: (api: (url: string, request?: { body: string }) => Promise<unknown>, onCreated: (id: string) => Promise<void>) => { element: Element; selectMission: (id: string) => void } };
    const grant = { digest: MANIFEST, validUntil: new Date(Date.now() + 60000).toISOString() };
    const reviewed = { missionId, engagementId, runId, reportDigest: PLAN, markdown: "Archived report", pdf: "Archived PDF", report: { runState: "completed", profileAssessment: { verified: true, account: { outcome: "exposed" } } } };
    const original = {
      engagement: { missionId, engagementId, profile: "laboratory-terminal", assessmentProfile: "account-context-v1",
        operatorIdentity: operator, kind: "bug-bounty", accountGrant: grant, profileRoleGrants: { hal: "read", sal: "review" } },
      plan: { digest: PLAN }, runs: [{ runId, state: "completed" }], concerns: [], actions: [], steps: [],
      profileAssessment: { profile: "account-context-v1", verified: true, account: { verified: true, outcome: "exposed", observed: 2,
        attempts: [{ verified: true, context: "anonymous", protectedControlVisible: true, sessionCleanup: "not-required", vaultCleanup: "not-required" },
          { verified: true, context: "reader", protectedControlVisible: true, sessionCleanup: "verified", vaultCleanup: "verified" }] } },
      reviewedReport: reviewed as typeof reviewed | null, reviewedReports: [reviewed], webReport: { digest: PLAN, coverage: { rows: [] }, findings: [] },
      remediations: [] as Record<string, unknown>[], retestLinks: [] as Record<string, unknown>[],
      accountRevocation: null as Record<string, unknown> | null,
      sessionReferences: [{ context: "reader", scope: { runId }, vaultCleanup: "unknown" }],
    };
    const linked = { ...original, engagement: { ...original.engagement, engagementId: "linked-retest",
      retestOf: { remediationId: "remediation-1" }, accountGrant: { ...grant, digest: ENVIRONMENT } }, runs: [{ runId: "retest-run", state: "running" }],
      remediationRecords: [], reviewedReport: null, reviewedReports: [], sessionReferences: [], retestComparison: { status: "untested", originalOutcome: "exposed", currentOutcome: null } };
    const posts: Record<string, unknown>[] = [], reads: string[] = [];
    const panel = module.createEngagementPanel(async (url, request) => {
      if (request) {
        const body = JSON.parse(request.body) as Record<string, unknown>;
        posts.push(body);
        if (body.action === "remediate") original.remediations.push({ remediationId: "remediation-1", owner: body.owner, mitigation: body.mitigation, status: "remediation-reported" });
        if (body.action === "retest") {
          original.retestLinks.push({ missionId, engagementId: "linked-retest", remediationId: "remediation-1", retestId: "retest-1" });
          return { result: linked };
        }
        if (body.action === "revoke-account") { original.accountRevocation = { grantDigest: body.grantDigest }; original.reviewedReport = null; original.webReport.digest = ENVIRONMENT; }
        if (body.action === "recover-account") original.sessionReferences[0]!.vaultCleanup = "verified";
        return { result: original };
      }
      if (url === "/api/engagement") return { available: true };
      reads.push(url);
      return { result: url.includes("engagementId=linked-retest") ? linked : original };
    }, async () => {});
    const root = panel.element;
    await new Promise<void>(done => setTimeout(done, 1));
    const form = root.querySelectorAll("form")[0]!;
    labelled(root, "select", "Laboratory profile").value = "account";
    labelled(root, "input", "New mission ID").value = missionId;
    labelled(root, "input", "Operator identity").value = operator;
    labelled(root, "select", "Automation").value = "phase";
    labelled(root, "input", "Worker image ID").value = IMAGE;
    form.querySelectorAll("input").at(-1)!.checked = true;
    await form.fire("input");
    labelled(root, "select", "Assessment governance").value = "bug-bounty";
    await form.fire("submit");
    expect(posts.at(-1)).toEqual({ action: "create", missionId, operator, automation: "phase", confirm: true, workerImage: IMAGE, accountLab: true, kind: "bug-bounty" });
    panel.selectMission(missionId);
    await new Promise<void>(done => setTimeout(done, 1));
    expect(root.textContent).toContain("Anonymous and reader evidence");
    expect(root.textContent).toContain("Outcome: exposed");
    expect(button(root, "Revoke exact account grant").disabled).toBe(true);
    const identity = labelled(root, "input", "Operator for control and approval");
    identity.value = operator;
    await identity.fire("input");
    await button(root, "Retry scoped vault cleanup").fire("click");
    expect(posts.at(-1)).toEqual({ action: "recover-account", missionId, engagementId, confirm: true, operator });
    expect(button(root, "Retry scoped vault cleanup")).toBeUndefined();
    await button(root, "Revoke exact account grant").fire("click");
    expect(posts.at(-1)).toEqual({ action: "revoke-account", missionId, engagementId, confirm: true, operator, grantDigest: MANIFEST });
    expect(button(root, "Revoke exact account grant")).toBeUndefined();
    expect(root.textContent).toContain("Historical reviewed edition");
    expect(root.textContent).toContain("Archived report");
    expect(button(root, "Download reviewed Markdown")).toBeDefined();
    const originalEdition = labelled(root, "select", "Original reviewed report");
    expect(originalEdition.value).toBe("");
    originalEdition.value = PLAN; await originalEdition.fire("change");
    const owner = labelled(root, "input", "Owner"), mitigation = labelled(root, "input", "Reported mitigation");
    owner.value = "fixture-owner"; mitigation.value = hostile;
    await owner.fire("input");
    await button(root, "Record remediation").fire("click");
    expect(posts.at(-1)).toEqual({ action: "remediate", missionId, engagementId, confirm: true, operator, reportDigest: PLAN, owner: "fixture-owner", mitigation: hostile });
    expect(root.querySelectorAll("img")).toHaveLength(0);
    const launch = button(root, "Create authorized retest");
    expect(launch.disabled).toBe(true);
    const freshConsent = root.querySelectorAll("input").find(item => item !== form.querySelectorAll("input").at(-1) && item.textContent === "" && item !== identity && !item.attributes.get("aria-label") && item !== owner && item !== mitigation);
    expect(freshConsent).toBeDefined();
    freshConsent!.checked = true;
    await freshConsent!.fire("change");
    expect(launch.disabled).toBe(false);
    await launch.fire("click");
    expect(posts.at(-1)).toEqual({ action: "retest", missionId, engagementId, confirm: true, operator, remediationId: "remediation-1", variant: "remediated" });
    expect(reads.at(-1)).toContain("engagementId=linked-retest");
    expect(root.textContent).toContain("Linked retest comparison");
    const selector = labelled(root, "select", "Assessment edition");
    selector.value = engagementId;
    await selector.fire("change");
    expect(reads.at(-1)).toContain("engagementId=laboratory");
    expect(root.textContent).toContain("Outcome: exposed");
  } finally {
    if (previous) Object.defineProperty(globalThis, "document", previous);
    else Reflect.deleteProperty(globalThis, "document");
  }
});
