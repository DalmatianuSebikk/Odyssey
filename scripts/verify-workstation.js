// Optional local browser check. Supply an already installed Playwright module.
// No package installation, existing profile, external service or provider keys.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import assert from "node:assert/strict";

const { chromium } = createRequire(import.meta.url)(process.env.ODYSSEY_PLAYWRIGHT || "playwright");
const dir = mkdtempSync(join(tmpdir(), "odyssey-browser-"));
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const trust = join(dir, "trust.json");
writeFileSync(trust, JSON.stringify([{ signer: "test", missionId: "desk",
  publicKey: publicKey.export({ type: "spki", format: "der" }).toString("base64") }]));
const manifest = { data: "id,summary\ncase1,Hidden-Summary", dependencies: [], domain: "phishing-website-analysis",
  format: "csv", id: "bulletin", interfaceVersion: "1.0.0", missionId: "desk", signer: "test", version: "1.0.0" };
const envelope = JSON.stringify({ manifest, signature: sign(null, Buffer.from(JSON.stringify(manifest)), privateKey).toString("base64") });
const pilot=process.argv.includes("--pilot");
mkdirSync(join(dir,".cursor"));
const clientFile=join(dir,".cursor","mcp.json");
const desktopConfig=url=>writeFileSync(clientFile,JSON.stringify({mcpServers:{
  manual:{url},helper:{command:"DO-NOT-EXECUTE",env:{EXAMPLE:"NEVER-DISPLAY"}}}}));
desktopConfig("https://docs.example.org/mcp");
const caveman = !pilot && process.env.ODYSSEY_VERIFY_CAVEMAN;
if(caveman){
  const bin=join(dir,".caveman","bin");
  mkdirSync(bin,{recursive:true});
  copyFileSync(caveman,join(bin,process.platform==="win32"?"caveman-mcp.exe":"caveman-mcp"));
}
const artifacts=process.argv.includes("--artifacts");
const host = spawn("bun", artifacts?["--no-env-file","run","test/web/artifact-fixture.ts"]:pilot?["--no-env-file","run","scripts/prepare-review.ts"]:["--no-env-file", "run", "src/cli/index.ts", "serve",
  "--db", join(dir, "local.sqlite"), "--allow-root", join(process.cwd(), "fixtures"), "--port", "0"],
  { env: { PATH: process.env.PATH, HOME: dir, USERPROFILE:dir, TMPDIR:dir, ODYSSEY_PACKAGE_TRUST: trust } });
let browser;
try {
  const url = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error("Local startup timed out")), 10000);
    timeout.unref();
    let output = "";
    host.on("error", reject);
    host.on("exit", () => reject(Error("Local server stopped")));
    host.stdout.on("data", chunk => {
      output += chunk;
      const match = output.match(/http:\/\/127\.0\.0\.1:\d+\/#token=[a-zA-Z0-9_-]+(?=\s)/);
      if (match) { clearTimeout(timeout); resolve(match[0]); }
    });
  });
  const origin = new URL(url).origin;
  async function run() {
    const response = await fetch(origin + "/api/runs", { method: "POST", redirect: "error",
      headers: { "x-odyssey-session": url.split("#token=")[1], "content-type": "application/json" },
      body: JSON.stringify({ missionId: "desk", domainId: "phishing-website-analysis",
        fixtureDir: "m2-phishing/case-02-benign-login", sal: true }) });
    assert(response.ok, "Local mock fixture failed");
  }
  if(!pilot&&!artifacts){await run();await run();}
  browser = await chromium.launch({ headless: true, args: ["--disable-background-networking"] });
  // Playwright's worker-blocking init script reads navigator.serviceWorker in every frame.
  // Opaque sandbox frames forbid that read. Use a fresh context and assert no workers below.
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 }, ...(!artifacts?{serviceWorkers:"block"}:{}) });
  const errors = [], writes = [];
  page.on("pageerror", err => errors.push(err.message));
  page.setDefaultTimeout(5000);
  await page.route("**/*", route => {
    const request = route.request();
    const target = new URL(request.url());
    if (target.origin !== origin) {
      errors.push("nonlocal request");
      return route.abort();
    }
    if (request.method() === "POST") writes.push(target.pathname);
    return route.continue();
  });
  await page.goto(url);
  if(artifacts){
    const {verifyArtifacts}=await import("../test/web/verify-artifact-browser.js");
    await verifyArtifacts(page);
    assert.deepEqual(page.context().serviceWorkers(),[]);
    assert.deepEqual(errors,[]);
  } else if(process.argv.includes("--chat")){
    const {verifyChat}=await import("../test/web/verify-chat-browser.js");
    await verifyChat(page);
    assert.deepEqual(errors,[]);
    console.log("Chat passed · activity, approval, small screens, scroll position and cancellation");
  } else if(pilot){
    await page.getByText("MOCK OUTPUT",{exact:true}).waitFor();
    await page.getByLabel("Open Usability trial",{exact:true}).click();
    await page.getByLabel("Choose a mission for Usability trial").selectOption("review-pilot");
    await page.getByRole("dialog",{name:"Select a mission"}).getByText("Open Usability trial").click();
    const desk=page.getByRole("dialog",{name:"Mission workstation"});
    const record=desk.getByLabel("Reviewed record");
    await record.waitFor();
    assert.deepEqual((await record.locator("option").allTextContents()).sort(),["Aurora · incident","Vega · incident"]);
    assert.equal(await desk.getByLabel("Trial mode").inputValue(),"human");
    await desk.getByLabel("Workstation panel").selectOption("budget");
    await desk.getByText(/0 used since first limit · 0 remaining/).waitFor();
    assert.deepEqual(writes,[]);
    assert.deepEqual(errors,[]);
    console.log("Review pilot passed · two synthetic records, mock profile, zero allowance, no browser writes");
  } else {
  // One source may contain passages with opposing roles. Check the real
  // Investigation renderer without persisting or submitting a new record.
  const groups = await page.evaluate(async () => {
    const {renderInvestigationView} = await import("/views.js");
    const box=document.createElement("div");
    const selected=[];
    const evidenceId="same-record";
    const finding={label:"Decision",statement:"Records disagree",objectType:"assessment",
      supportingCitations:[{evidenceId,locator:"/first"},{evidenceId,locator:"/second"}],
      contradictoryCitations:[{evidenceId,locator:"/other"}]};
    renderInvestigationView(box,{missions:[],activeMissionId:"desk",investigation:{findings:[finding]},
      onOpenEvidence:(mission,id)=>selected.push([mission,id])});
    const rows=[...box.querySelectorAll(".expand-body [role=group]")];
    rows[1]?.querySelector("button")?.click();
    return {selected,labels:rows.map(r=>r.getAttribute("aria-label")),
      locators:rows.map(r=>[...r.querySelectorAll("code")].map(x=>x.textContent))};
  });
  assert.deepEqual(groups,{selected:[["desk","same-record"]],
    labels:["Supporting evidence","Contradictory evidence"],locators:[["/first","/second"],["/other"]]});
  const scope = page.getByLabel("Mission context for conversation");
  const palette=page.getByRole("dialog",{name:"Quick navigation"});
  const find=palette.getByRole("searchbox");
  const toolbar=page.getByRole("button",{name:"Quick navigation",exact:true});
  await toolbar.waitFor();
  await page.getByText("MOCK OUTPUT",{exact:true}).waitFor();
  await page.emulateMedia({reducedMotion:"no-preference"});
  const opening=page.locator(".chat-empty h2");
  const firstGreeting=await opening.innerText();
  await page.getByRole("button",{name:"New conversation",exact:true}).click();
  const secondGreeting=await opening.innerText();
  assert.notEqual(firstGreeting,secondGreeting,"Fresh chats should get different openings");
  await scope.selectOption("desk");
  assert.equal(await opening.innerText(),secondGreeting,"Changing mission should not reshuffle the same opening");
  await scope.selectOption("");
  const suggestions=page.getByRole("group",{name:"Suggested tools"});
  assert.equal(await suggestions.count(),0);
  assert.deepEqual(writes,[]);
  await page.keyboard.press("Control+k");
  await find.fill("xxmissing");
  await palette.getByText("No matching tools").waitFor();
  await find.fill("/inbox");
  await find.press("Enter");
  await page.getByLabel("Choose a mission for Case inbox").selectOption("desk");
  await page.getByRole("dialog",{name:"Select a mission"}).getByRole("button",{name:"Open Case inbox",exact:true}).click();
  await page.getByText("No matching cases.").waitFor();
  await page.getByRole("button",{name:"Create first case"}).waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await scope.inputValue(),"","A local tool cannot silently scope chat");
  await page.getByRole("tab",{name:/^HAL/}).first().press("ArrowDown");
  assert.equal(await page.locator(".comp-row:focus .comp-name").textContent(),"SAL");
  await page.locator(".comp-row:focus").press("Home");
  await page.setViewportSize({width:390,height:844});
  const toggle=page.getByLabel("Toggle navigation sidebar");
  await toggle.click();
  await page.locator("#nav-primary .nav-item").first().waitFor();
  await page.keyboard.press("Escape");
  assert(await page.locator("#app-sidebar").isHidden());
  await page.getByLabel("Toggle system inspector").click();
  await page.locator("#app-inspector").waitFor();
  await page.keyboard.press("Escape");
  assert(await page.locator("#app-inspector").isHidden());
  assert(await page.locator(".conversation-main").evaluate(n=>n.scrollWidth<=n.clientWidth));
  for(const name of ["Systems","Telemetry","Configuration"]){
    await page.setViewportSize({width:320,height:680});
    await toggle.click();
    await page.locator('.nav-item[aria-label="'+name+'"]').click();
    await page.locator("#view-"+name.toLowerCase()).waitFor();
    assert(await page.locator("#view-"+name.toLowerCase()).evaluate(n=>n.scrollWidth<=n.clientWidth),name+" overflow");
  }
  await toggle.click();
  await page.locator('.nav-item[aria-label="Conversation"]').click();
  await page.setViewportSize({width:1440,height:950});
  await scope.selectOption("desk");
  const input = page.locator(".composer-input");
  const drawer = page.locator(".desk-dialog[open]");
  async function command(name) {
    await input.fill("/" + name);
    await input.press("Control+Enter");
    await drawer.waitFor();
  }
  await input.fill("Unsent draft");
  await toolbar.click();
  await find.fill("request limit");
  await find.press("Enter");
  await drawer.getByText("Outbound request limit").waitFor();
  await drawer.getByRole("button",{name:"Go to Summary",exact:true}).click();
  await drawer.getByRole("button",{name:/^Open evidence records/}).click();
  await drawer.getByText("Inspect evidence").first().waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await input.inputValue(),"Unsent draft");
  assert.deepEqual(writes,[]);
  await command("summary");
  await drawer.locator(".desk-card").first().waitFor();
  const menu = drawer.getByLabel("Workstation panel");
  for (const pane of ["context","history","compare","intelligence","review","evidence","budget","model","privacy","resume","commands","report"]) {
    await menu.selectOption(pane);
    const text = await drawer.locator(".desk-body").innerText();
    assert(text.length > 30 && !/Unable to load|Loading mission/.test(text), pane);
  }
  await menu.selectOption("packages");
  await drawer.getByLabel("Signed package file").setInputFiles({
    name: "test.json", mimeType: "application/json", buffer: Buffer.from(envelope),
  });
  async function change(label, expected) {
    await drawer.getByLabel("Reviewer name").fill("Confidential-Reviewer");
    await drawer.getByLabel("Review reason").fill("Private-Reason");
    await drawer.getByRole("button", { name: label, exact: true }).click();
    await drawer.getByText(expected, { exact: true }).waitFor();
  }
  if (process.argv.includes("--findings")) {
    const source = {...manifest,format:"json-v2",data:JSON.stringify(Array.from({length:750},(_,i)=>({
      id:"record-"+i,summary:"Private sanitized finding sample",asset:"fixture.txt",tool:"records",toolVersion:"1",
      observedAt:"2026-01-01T10:00:00Z",observation:"detected",severity:"low"
    })))};
    const payload = JSON.stringify({manifest:source,signature:sign(null,Buffer.from(JSON.stringify(source)),privateKey).toString("base64")});
    assert(Buffer.byteLength(payload)>131072);
    await drawer.getByLabel("Signed package file").setInputFiles({name:"records.json",mimeType:"application/json",buffer:Buffer.from(payload)});
    await change("Import signed package","Pending review");
    await change("Approve","Approved");
    await change("Pin","Active");
    const events = {...manifest,id:"events",format:"event-v1",data:JSON.stringify([
      {id:"e1",at:"2025-01-03T02:00:00+02:00",actor:{type:"user",id:"LOCAL_ID"},relation:"observed",subject:{type:"host",id:"observer"}}
    ])};
    const signed = JSON.stringify({manifest:events,signature:sign(null,Buffer.from(JSON.stringify(events)),privateKey).toString("base64")});
    await drawer.getByLabel("Signed package file").setInputFiles({name:"events.json",mimeType:"application/json",buffer:Buffer.from(signed)});
    await change("Import signed package","Pending review");
    await change("Approve","Approved");
    await drawer.getByLabel("Reviewer name").fill("Confidential-Reviewer");
    await drawer.getByLabel("Review reason").fill("Event review");
    await drawer.getByRole("button",{name:"Pin",exact:true}).click();
    await drawer.getByText("Active",{exact:true}).nth(1).waitFor();
    await menu.selectOption("cases");
    const control = name => drawer.getByLabel(name,{exact:true});
    await control("Case track").selectOption("assessment");
    await control("Signed finding").selectOption("0");
    await control("Signed event batch").selectOption({index:1});
    await control("Prepare customer report").check();
    for (const key of ["Public scope","Executive summary","Business impact","Technical assessment","Recommended action","Limitations and follow-up"])
      await control(key).fill("Reviewed sample for client delivery.");
    assert.equal(await control("Signed finding").locator("option").count(),751);
    for(const key of ["Case ID","Case scope","Receiving owner","Uncertainty","Limitations","Scope authorization record",
      "Evidence custody","Remediation handover","Recorded by","Action reason"]) await control(key).fill("training");
    await drawer.getByRole("button",{name:"Save case",exact:true}).click();
    await drawer.getByText("Revision 1 · draft",{exact:true}).waitFor();
    await control("Recorded by").fill("second-reviewer");
    await control("Action reason").fill("reviewed");
    await control("Review disposition").selectOption("retain");
    await control("I reviewed this revision and its redacted receipt").check();
    assert(await drawer.getByRole("button",{name:"Approve revision",exact:true}).isDisabled());
    await control("Filter by entity").selectOption("user:LOCAL_ID");
    await drawer.getByText(/2025-01-03T00:00:00.000Z e1/).waitFor();
    await control("I approve this customer report").check();
    await drawer.getByRole("button",{name:"Approve revision",exact:true}).click();
    await drawer.getByText("Revision 1 · approved",{exact:true}).waitFor();
    await drawer.getByText("Revision 1 · current receipt",{exact:true}).click();
    await control("I reviewed this edition").check();
    for (const format of ["Markdown","PDF"]) {
      const [download] = await Promise.all([page.waitForEvent("download"),drawer.getByRole("button",{name:"Download case customer "+format}).click()]);
      const file = readFileSync(await download.path(),"utf8");
      assert(file.includes("Reviewed sample for client delivery.") && !file.includes("Private sanitized") && !file.includes("fixture.txt") && !file.includes("LOCAL_ID"));
    }
    assert.deepEqual(errors,[]);
    console.log("Signed finding workflow passed with 750 observations, separate review and retained case.");
  } else {
  await change("Import signed package", "Pending review");
  await change("Approve", "Approved");
  await change("Pin", "Active");
  await drawer.getByText("Review run options", { exact: true }).click();
  await page.locator("#run-domain").selectOption("phishing-website-analysis");
  await page.locator("#run-fixtures").fill("m2-phishing/case-02-benign-login");
  await page.locator("#run-dialog summary").click();
  await page.locator("#run-knowledge:enabled").waitFor();
  assert(!await page.locator("#run-knowledge").isChecked());
  await page.locator("#run-knowledge").check();
  await page.locator("#run-submit").click();
  await page.locator("#run-dialog").waitFor({ state: "hidden" });
  await command("sources");
  await drawer.getByText("Source participation",{exact:true}).waitFor();
  if (process.env.ODYSSEY_INTEROP_REPORT) {
    await drawer.getByLabel("Source diagnostic report").setInputFiles(process.env.ODYSSEY_INTEROP_REPORT);
    await drawer.getByText(/correct with selection/).waitFor();
  }
  await drawer.getByLabel("Include applicable reviewed skills, packs and active mission references").check();
  await drawer.getByText("Approve for next message",{exact:true}).click();
  await page.getByText("Remove next-turn sources").waitFor();
  const panel=page.locator(".context-window");
  assert.equal(await panel.count(),1,"Conversation must have one context panel");
  await panel.locator("summary").click();
  const isolation=panel.getByLabel("Prior answers",{exact:true});
  assert.equal(await isolation.inputValue(),"auto");
  await isolation.selectOption("retain");
  assert.equal(await isolation.inputValue(),"retain");
  await isolation.selectOption("isolate");
  await panel.getByLabel("Context reuse").selectOption("verify");
  await panel.getByLabel("Task objective").fill("Reconcile local deliveries");
  await panel.getByLabel("Constraints").fill("Only reviewed records\nTransit time is 14 hours.");
  await panel.getByLabel("Completion criteria").fill("Count boxes");
  await panel.getByRole("button",{name:"Apply with next message"}).click();
  await input.fill("Could you please help me review the synthetic handoff?");
  // Hold a real fixture request at the browser boundary to inspect the pending state.
  // This avoids relying on the machine taking any particular time to answer.
  const lens=page.locator("#view-conversation .optics");
  const effects=()=>lens.evaluate(n=>n.getAnimations({subtree:true})
    .filter(a=>a.animationName).map(a=>[a.animationName,a.playState]));
  await page.emulateMedia({reducedMotion:"no-preference"});
  assert((await effects()).some(([name,status])=>name==="optic-breathe" && status==="running"),"Idle lens should breathe");
  assert((await effects()).some(([name,status])=>name==="optic-trail" && status==="running"),"Intro needs moving trails");
  const trails=await lens.locator(".optic-tracer").evaluateAll(nodes=>nodes.map(n=>getComputedStyle(n).animationDuration));
  assert(new Set(trails).size>=4,"Independent particle cycles");
  assert(await lens.locator(".optic-tracer").evaluateAll(nodes=>nodes.every(el=>{
    const animation=el.getAnimations()[0];
    const {duration,delay}=animation.effect.getTiming();
    const distance=fraction=>{
      animation.currentTime=delay+duration*(1+fraction);
      const rect=el.getBoundingClientRect();
      return Math.abs(rect.left+rect.width/2-innerCenter(el.closest(".optics")));
    };
    function innerCenter(element){
      const rect=element.getBoundingClientRect();
      return rect.left+rect.width/2;
    }
    return distance(.8)>distance(.2)+20;
  })),"Particles should move away from the lens");
  const pause=page.getByRole("button",{name:"Pause lens motion"});
  await pause.click();
  assert((await effects()).every(([,status])=>status==="paused"));
  await page.getByRole("button",{name:"Resume lens motion"}).click();
  assert.equal(await input.inputValue(),"Could you please help me review the synthetic handoff?");
  await page.emulateMedia({reducedMotion:"reduce"});
  assert.deepEqual(await effects(),[]);
  await page.emulateMedia({reducedMotion:"no-preference"});
  await page.evaluate(()=>{
    Object.defineProperty(document,"hidden",{configurable:true,value:true});
    document.dispatchEvent(new Event("visibilitychange"));
  });
  assert((await effects()).every(([,status])=>status==="paused"));
  await page.evaluate(()=>{
    delete document.hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  assert((await effects()).some(([,status])=>status==="running"));
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  await page.route("**/api/chat/stream",async route=>{await gate;await route.fallback();},{times:1});
  const stream=page.waitForResponse(r=>r.url().endsWith("/api/chat/stream"));
  await input.press("Control+Enter");
  try{
    await page.locator("#hal-lens[data-state=generating]").waitFor();
    assert.equal(await lens.count(),0);
    assert.equal(await pause.count(),0);
    assert.match(await page.locator(".turn-status").innerText(),/Thinking/);
    assert.equal(await page.locator("#hal-lens").evaluate(n=>n.getAnimations({subtree:true}).length),0);
  }finally{release();}
  const response=await stream;
  assert.equal(response.status(),200);
  await response.finished();
  const eventText=await response.text();
  await page.getByText("Remove next-turn sources").waitFor({state:"hidden"});
  await panel.getByText(/estimated units/).first().waitFor({state:"attached"});
  await page.locator("#hal-lens[data-state=idle]").waitFor();
  assert.equal(await lens.count(),0);
  await page.locator(".chat-session-title").filter({hasText:/^Review the synthetic handoff$/}).waitFor();
  const beforeSuggestions=writes.length;
  await suggestions.getByRole("button",{name:"Case inbox",exact:true}).click();
  await drawer.getByText("Create first case",{exact:true}).waitFor();
  await page.keyboard.press("Escape");
  assert.equal(writes.length,beforeSuggestions);
  assert.match(await panel.textContent(),/Reconcile local deliveries/);
  assert.match(await panel.textContent(),/Cache reads/);
  assert.match(await panel.textContent(),/Generation · Automatic/);
  assert.match(await panel.textContent(),/Remaining context · unknown/);
  assert.match(await panel.textContent(),/rebuild verified/);
  assert.match(await panel.textContent(),/Prefix hint · excluded/);
  assert(eventText.includes('"incremental":true'));
  assert(eventText.includes("event: activity"));
  assert.equal(await page.locator(".turn-status").count(),0);
  const turnReceipt=page.locator(".msg-row-assistant .turn-activity");
  await turnReceipt.locator("summary").press("Enter");
  await turnReceipt.getByText("knowledge-pack.mission.bulletin",{exact:true}).waitFor();
  await turnReceipt.locator("summary").press("Space");
  assert(!await turnReceipt.evaluate(el=>el.open));
  assert(eventText.includes('"context":'));
  assert(eventText.includes('"observation":"turn"'));
  await page.getByRole("button",{name:"New",exact:true}).click();
  assert(!(await panel.textContent()).includes("Reconcile local deliveries"));
  assert.equal(await suggestions.count(),0);
  await page.locator(".conv-item").filter({hasText:"Review the synthetic handoff"}).first().click();
  await panel.getByText("Reconcile local deliveries",{exact:true}).waitFor({state:"attached"});
  await suggestions.getByRole("button",{name:"Case inbox",exact:true}).waitFor();
  await panel.locator("summary").click();
  assert.equal(await panel.getByLabel("Context reuse").inputValue(),"local");
  assert.equal(await isolation.inputValue(),"auto");
  await isolation.selectOption("retain");
  assert.equal(await isolation.inputValue(),"retain");
  await isolation.selectOption("isolate");
  assert.equal(await panel.getByLabel("Completion criteria",{exact:true}).inputValue(),"Count boxes");
  await input.fill("Correction: Transit time is now 8 hours.");
  const corrected=page.waitForResponse(r=>r.url().endsWith("/api/chat/stream"));
  await input.press("Control+Enter");
  const correctionReceipt=await corrected;
  assert.equal(correctionReceipt.status(),200);
  assert((await correctionReceipt.text()).includes('"isolated":true'));
  assert((await correctionReceipt.text()).includes('"effectiveConstraints":["Only reviewed records","Transit time is 8 hours."]'));
  if (!(await panel.evaluate(node=>node.open))) await panel.locator("summary").click();
  await panel.getByText("Transit time is 8 hours.",{exact:true}).waitFor();
  await panel.getByText("Updated Transit time · 14 hours → 8 hours",{exact:true}).waitFor();
  assert.match(await panel.getByLabel("Constraints",{exact:true}).inputValue(),/14 hours/);
  for (const body of ['event: error\ndata: {"error":"Incomplete response."}\n\n','event: start\ndata: {}\n\n']) {
    await page.route("**/api/chat/stream",route=>route.fulfill({status:200,contentType:"text/event-stream",body}),{times:1});
    await input.fill("Correction: Transit time is now 77 hours.");
    const attempt=page.waitForResponse(r=>r.url().endsWith("/api/chat/stream"));
    await input.press("Control+Enter");
    await attempt;
    await page.getByText(/Turn unconfirmed/).last().waitFor();
    await page.getByText("Correction: Transit time is now 77 hours.",{exact:true}).waitFor({state:"detached"});
    assert.match(await panel.textContent(),/Transit time is 8 hours/);
  }
  assert.equal(await page.getByText(/Turn unconfirmed/).count(),2);
  await input.fill("Calculate: (12 - 2) / 4");
  const calculation=page.waitForResponse(r=>r.url().endsWith("/api/chat/stream"));
  await input.press("Control+Enter");
  const calcEvents=await (await calculation).text();
  assert(calcEvents.includes('"text":"2.5"'));
  assert(calcEvents.includes('"calculation":"replaced"'));
  await page.getByText("Exact calculation",{exact:true}).waitFor();
  if (!(await panel.evaluate(node=>node.open))) await panel.locator("summary").click();
  await panel.getByLabel("Completed criteria",{exact:true}).fill("Count boxes");
  await panel.getByRole("button",{name:"Apply with next message"}).click();
  await input.fill("Confirm local completion");
  const second=page.waitForResponse(r=>r.url().endsWith("/api/chat/stream"));
  await input.press("Control+Enter");
  const follow=await second;
  assert.equal(follow.status(),200);
  assert((await follow.text()).includes('"completed":["Count boxes"]'));
  await panel.getByText("1 / 1 complete",{exact:true}).waitFor();
  await page.getByRole("button",{name:"New",exact:true}).click();
  await scope.selectOption("desk");
  await command("report");
  async function review() {
    const box = drawer.getByRole("checkbox");
    assert(await box.isDisabled());
    await drawer.getByText("Full JSON preview").click();
    await box.check();
    return JSON.parse(await drawer.locator("details[open] pre").innerText());
  }
  await review();
  await run();
  await drawer.getByText("Download JSON").click();
  await drawer.getByText(/Refresh and review again/).waitFor();
  await drawer.getByText("Refresh", { exact: true }).click();
  await drawer.getByText("Full JSON preview").waitFor();
  const preview = await review();
  assert(preview.participation.components.some(c=>c.id==="knowledge-pack.mission.bulletin" && c.chat>0 && c.hal>0));
  assert(preview.runs.some(run => run.contexts.some(c => c.references.some(r => r.sourceRevision === preview.packages[0].digest))));
  const downloaded = page.waitForEvent("download");
  await drawer.getByText("Download JSON").click();
  const file = await downloaded;
  assert.deepEqual(JSON.parse(readFileSync(await file.path(), "utf8")), preview);
  for (const format of ["Markdown", "PDF"]) {
    await menu.selectOption("summary");
    await menu.selectOption("report");
    await drawer.getByLabel("Report format").selectOption(format.toLowerCase());
    await drawer.getByText("Redacted preview", { exact: true }).click();
    await drawer.getByRole("checkbox").check();
    const saved = page.waitForEvent("download");
    await drawer.getByText("Download " + format, { exact: true }).click();
    const data = readFileSync(await (await saved).path(), "utf8");
    assert(data.includes("Mission review") && !/Hidden-Summary|Private-Reason|Confidential-Reviewer|desk/.test(data));
    if (format === "PDF") assert(data.startsWith("%PDF-1.4"));
  }
  await menu.selectOption("packages");
  await drawer.getByText("Revoke this version…", { exact: true }).click();
  await change("Revoke", "Revoked");
  await menu.selectOption("cases");
  const field = name => drawer.getByLabel(name, { exact: true });
  await field("Case track").waitFor();
  assert.equal(await field("Case track").locator("option").count(), 10);
  await field("Case track").selectOption("incident");
  await field("Case ID").fill("desk-incident");
  await field("Case scope").fill("PRIVATE-SCOPE");
  await field("Receiving owner").fill("PRIVATE-OWNER");
  await field("Assigned reviewer").fill("reviewer");
  await field("Review due").fill("2001-01-02");
  await field("Uncertainty").fill("Pending");
  await field("Limitations").fill("Synthetic material");
  await field("Incident timeline entry").fill("Local record");
  await field("Disposition or false-positive reason").fill("Unresolved");
  await field("Shift handoff").fill("PRIVATE-SHIFT");
  await drawer.locator(".case-evidence input").first().check();
  async function caseAction(actor, label, expected) {
    await field("Recorded by").fill(actor);
    await field("Action reason").fill("PRIVATE-ACTION");
    await drawer.getByRole("button", { name: label, exact: true }).click();
    await drawer.getByText(expected, { exact: true }).waitFor();
  }
  await caseAction("author","Save case","Revision 1 · draft");
  const cue=drawer.locator(".review-signal");
  assert.equal(await cue.count(),0);
  await menu.selectOption("inbox");
  await drawer.locator("strong").filter({hasText:"Overdue"}).first().waitFor();
  await drawer.getByText("Sanitized handoff",{exact:true}).first().click();
  assert(!(await drawer.locator(".handoff-packet").first().innerText()).includes("PRIVATE"));
  await drawer.getByText("Review case",{exact:true}).first().click();
  await field("I reviewed this revision and its redacted receipt").check();
  await caseAction("reviewer","Approve revision","Revision 1 · approved");
  await caseAction("PRIVATE-OWNER","Acknowledge handoff","Revision 1 · closed");
  async function receipt(historical) {
    await drawer.getByText(historical ? "Revision 1 · historical receipt" : "Revision 1 · current receipt", { exact: true }).click();
    await field(historical ? "I reviewed this historical edition" : "I reviewed this edition").check();
    const saved = page.waitForEvent("download");
    await drawer.getByRole("button", { name: "Download case PDF", exact: true }).click();
    return readFileSync(await (await saved).path(), "utf8");
  }
  const issued = await receipt(false);
  assert(issued.startsWith("%PDF-1.4") && !issued.includes("PRIVATE"));
  await drawer.getByRole("button", { name: "Edit correction", exact: true }).click();
  await field("Uncertainty").fill("Updated");
  await caseAction("author","Reopen with correction","Revision 2 · reopened");
  assert.equal(await cue.count(),1,"The corrected revision needs a visible review cue");
  assert.match(await cue.innerText(),/Review requested/);
  const reviewCycle=await cue.evaluate(el=>el.getAnimations({subtree:true})
    .find(a=>a.animationName==="review-flare")?.effect.getTiming().iterations);
  assert.equal(reviewCycle,1);
  await page.emulateMedia({reducedMotion:"reduce"});
  assert.equal(await cue.evaluate(el=>el.getAnimations({subtree:true}).length),0);
  assert(await cue.isVisible());
  await page.emulateMedia({reducedMotion:"no-preference"});
  await menu.selectOption("cases");
  await cue.waitFor();
  assert.equal(await cue.evaluate(el=>el.getAnimations({subtree:true}).length),0);
  assert.equal(await receipt(true), issued);
  await menu.selectOption("checks");
  await field("Fact field").fill("synthetic");
  await field("Proposed value").fill("true");
  await field("Value type").selectOption("boolean");
  await field("Checked by").fill("Local analyst");
  await field("Why check this fact?").fill("Verify fixture label");
  await drawer.getByRole("button",{name:"Review fact",exact:true}).click();
  await drawer.getByText("equals · supported",{exact:true}).waitFor();
  await field("Review mode").selectOption("replay");
  await drawer.getByRole("button",{name:"Apply mode",exact:true}).click();
  await field("Fact field").waitFor({state:"detached"});
  await field("Review mode").selectOption("laboratory");
  await drawer.getByRole("button",{name:"Apply mode",exact:true}).click();
  await field("Fact field").waitFor();
  await page.keyboard.press("Escape");
  await input.fill("draft");
  await scope.selectOption("");
  assert.equal(await input.inputValue(), "");
  await command("context");
  await drawer.getByText(/Select a mission/).waitFor();
  await page.keyboard.press("Escape");
  await scope.selectOption("desk");
  await command("review");
  await drawer.getByText(/Independent ·/).first().waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  for (const pane of ["checks","history","compare","context","report","review","packages","cases","sources"]) {
    await menu.selectOption(pane);
    assert(await drawer.evaluate(d => d.scrollWidth <= d.clientWidth &&
      d.querySelector(".desk-body").scrollWidth <= d.clientWidth), pane + " overflow");
  }
  await page.setViewportSize({ width: 1440, height: 950 });
  await menu.selectOption("intelligence");
  await drawer.getByText("Learning", { exact: true }).click();
  await page.getByRole("tab",{name:"Learning",selected:true}).waitFor();
  await page.getByLabel("Cognition mission scope").selectOption("desk");
  const learn=page.locator(".learning-report");
  await learn.getByRole("heading",{name:"Forecast quality"}).waitFor();
  await learn.getByText("How the numbers work",{exact:true}).click();
  await learn.getByText(/Mean squared/i).first().waitFor();
  await learn.getByText("Inspect calculation",{exact:true}).first().click();
  await learn.getByRole("button",{name:"Ask HAL to explain"}).first().waitFor();
  await page.setViewportSize({width:360,height:780});
  assert(await learn.evaluate(n=>n.scrollWidth<=n.clientWidth),"Learning dashboard overflow");
  await page.setViewportSize({width:1440,height:950});
  for(const [name,title] of [["Corrections","HAL and SAL"],["Models & sources","Integration participation"],["Calibration","Calibration review"],["Performance","Classification errors"]]){
    await learn.getByRole("button",{name,exact:true}).click();
    await learn.getByRole("heading",{name:title}).waitFor();
  }
  const kind=page.getByRole("combobox",{name:"Record type",exact:true});
  await kind.selectOption("prediction");
  assert.equal(await kind.count(),1);
  await kind.selectOption("outcome");
  assert.equal(await page.getByRole("button",{name:"Record",exact:true}).count(),1);
  await page.getByRole("tab", { name: "SAL Review" }).click();
  // Exercise shared form state with two isolated mission choices in a throwaway DOM.
  const source=await fetch(origin+"/api/cognition/learning?mission=desk",{
    headers:{"x-odyssey-session":url.split("#token=")[1]}});
  assert.equal(source.status,200);
  const scopeCheck=await page.evaluate(async inspection=>{
    const {renderLearning}=await import("/hypotheses.js");
    const root=document.createElement("section");
    document.body.append(root);
    try{
      inspection.focusMissionId=null;
      inspection.missions=["one","two"].map(missionId=>({missionId,evidence:[]}));
      inspection.targets=inspection.missions.map(({missionId})=>({missionId,targetId:"target-"+missionId,eventDefinition:missionId}));
      renderLearning(root,{data:{hypotheses:inspection}});
      const control=label=>root.querySelector('.knowledge-entry [aria-label="'+label+'"]');
      const change=(name,value,event="change")=>{
        const el=control(name);el.value=value;el.dispatchEvent(new Event(event,{bubbles:true}));
      };
      change("Record type","prediction");
      const targets=()=>Array.from(control("Prediction target").options,o=>o.value);
      const before=targets();
      change("Operator id","draft","input");
      change("Mission","two");
      return [before,targets(),control("Operator id").value,root.querySelectorAll(".knowledge-entry").length];
    }finally{root.remove();}
  },(await source.json()).cognition);
  assert.deepEqual(scopeCheck,[["target-one"],["target-two"],"",1]);
  await page.keyboard.press("Control+k");
  await find.fill("Cognition · Connectivity");
  await find.press("Enter");
  await page.getByRole("tab",{name:"Connectivity",selected:true}).waitFor();
  await page.getByRole("tab",{name:"Connectivity"}).press("End");
  await page.getByRole("tab",{name:"Extensions",selected:true}).waitFor();
  await page.getByRole("tab",{name:"SAL Review"}).click();
  await page.getByText(/Independent ·/).first().waitFor();
  await page.getByRole("button", { name: "Workstation", exact: true }).click();
  await menu.selectOption("evidence");
  await drawer.getByText("Inspect evidence").first().click();
  await page.locator('.nav-item.active[aria-label="Evidence"]').waitFor();
  for (const view of ["Investigation", "Missions"]) {
    await page.locator('.nav-item[aria-label="' + view + '"]').click();
    await page.getByRole("button", { name: "Workstation", exact: true }).click();
    await drawer.locator(".desk-card").first().waitFor();
    await page.keyboard.press("Escape");
  }
  // The actual Missions view offers explicitly selected account and control governance.
  const engagementPanel=page.locator(".engagement-panel");
  await engagementPanel.getByText("Local engagement service available.",{exact:true}).waitFor();
  await engagementPanel.getByText("Create a laboratory engagement",{exact:true}).click();
  const assessmentProfile=engagementPanel.getByLabel("Laboratory profile");
  const governance=engagementPanel.getByLabel("Assessment governance");
  const createAssessment=engagementPanel.getByRole("button",{name:"Create engagement",exact:true});
  await assessmentProfile.selectOption("account");
  assert.deepEqual(await governance.locator("option").allTextContents(),["penetration-testing","bug-bounty","red-teaming"]);
  await governance.selectOption("bug-bounty");
  await engagementPanel.getByText(/short-lived reader credential/).waitFor();
  assert.equal(await engagementPanel.getByLabel("Worker image ID").getAttribute("required"),"");
  assert.equal(await createAssessment.isDisabled(),true);
  await assessmentProfile.selectOption("control");
  assert.deepEqual(await governance.locator("option").allTextContents(),["penetration-testing","blue-teaming","purple-teaming"]);
  await engagementPanel.getByText(/supplied synthetic event and detection telemetry/).waitFor();
  assert.equal(await createAssessment.isDisabled(),true);
  await assessmentProfile.selectOption("fixture");
  await engagementPanel.getByText("Create a laboratory engagement",{exact:true}).click();
  await page.getByLabel("Search missions").fill("absent-test-record");
  await page.getByText("0 of 1 missions",{exact:true}).waitFor();
  await page.getByLabel("Search missions").fill("desk");
  await page.getByText("1 of 1 missions",{exact:true}).waitFor();
  await page.locator('.nav-item[aria-label="Evidence"]').click();
  const records=page.getByLabel("Search evidence records");
  await records.fill("absent-test-record");
  await page.getByText(/^0 of .* evidence records/).waitFor();
  await records.fill("desk");
  await page.locator("#view-evidence .record-item").first().click();
  await page.getByText("Copy raw",{exact:true}).waitFor();
  assert.equal(await records.inputValue(),"desk");
  const action = "/api/missions/desk/packages", report = "/api/missions/desk/export";
  const cases = "/api/missions/desk/cases", download = cases + "/export";
  assert.deepEqual(writes, [action, action, action, "/api/runs", ...Array(4).fill("/api/chat/stream"), report, report, report, report, action,
    cases, cases, cases, download, cases, download, ...Array(3).fill(cases+"/checks")]);
  // End-to-end finding review. Only explicit sends and saves may write.
  const baseline=writes.length;
  const investigate=async()=>{
    const done=page.waitForResponse(r=>r.url().endsWith("/findings"));
    await page.locator('.nav-item[aria-label="Investigation"]').click();
    await (await done).finished();
    await page.waitForFunction(()=>document.querySelector("#view-investigation .finding-filters"));
  };
  await investigate();
  const view=page.locator("#view-investigation");
  await view.getByRole("button",{name:/^Accepted findings/}).click();
  assert(await view.getByText("Validated assessments & findings",{exact:true}).evaluate(n=>n===document.activeElement));
  const ready=view.locator(".expand-item").filter({has:page.locator("button:enabled").filter({hasText:"Ask about this finding"})}).first();
  await ready.locator("summary").first().press("Enter");
  const runName=(await ready.locator(".muted-ts").first().textContent()).split(" · ")[1];
  const search=view.getByLabel("Search findings");
  await search.fill("no matching finding here");
  await view.getByText(/^0 of .* finding and case records/).waitFor();
  await search.fill(runName);
  const passage=ready.locator('[aria-label="Supporting evidence"] button').first();
  await passage.focus();
  const priorScroll=await view.evaluate(n=>n.scrollTop);
  await passage.press("Enter");
  await drawer.locator("pre").first().waitFor();
  await page.keyboard.press("Escape");
  await drawer.waitFor({state:"detached"});
  assert(await passage.evaluate(e=>document.activeElement===e));
  assert.equal(await view.evaluate(n=>n.scrollTop),priorScroll);
  assert.equal(await search.inputValue(),runName);
  await passage.click();
  await drawer.getByText("Back to finding").click();
  const ask=ready.getByText("Ask about this finding");
  await ask.click();
  await page.locator(".finding-chip").waitFor();
  await input.fill("Drop this question");
  await scope.selectOption("");
  assert.equal(await page.locator(".finding-chip").count(),0);
  assert.equal(await input.inputValue(),"");
  await investigate();
  await ready.locator("summary").first().click();
  await ask.click();
  await page.getByText("Remove finding",{exact:true}).click();
  assert.equal(await page.locator(".finding-chip").count(),0);
  await investigate();
  await ready.locator("summary").first().click();
  await ask.click();
  await input.fill("Summarize this record.");
  await input.press("Control+Enter");
  assert.equal(writes.length,baseline);
  await page.getByLabel("Send these excerpts",{exact:false}).check();
  await input.press("Control+Enter");
  await page.getByText("Save as artifact",{exact:true}).last().click();
  await field("Your name").fill("Writer");
  await field("Artifact title").fill("PRIVATE-BRIEF");
  await drawer.getByText("Save draft",{exact:true}).click();
  await field("Edition").waitFor();
  await field("Section").selectOption({index:1});
  await field("Section text").fill("PRIVATE-EDIT **local** <img src=x>");
  await field("Your name").fill("Writer");
  await drawer.getByText("Save draft",{exact:true}).click();
  await drawer.getByText("Compare revisions",{exact:true}).click();
  await drawer.getByText("Before",{exact:true}).waitFor();
  assert.equal(await drawer.locator("img").count(),0);
  await field("Your name").fill("Reviewer");
  await drawer.getByText("Review for approval",{exact:true}).click();
  await drawer.getByLabel("I reviewed the draft",{exact:false}).check();
  await drawer.getByText("Approve artifact",{exact:true}).click();
  await drawer.getByText(/Revision 3 · current receipt/).click();
  await drawer.getByLabel("I reviewed this edition").check();
  const saved=page.waitForEvent("download");
  await drawer.getByText("Download artifact Markdown",{exact:true}).click();
  assert(!readFileSync(await (await saved).path(),"utf8").includes("PRIVATE"));
  await page.setViewportSize({width:390,height:844});
  assert(await drawer.evaluate(d=>d.querySelector(".desk-body").scrollWidth<=d.clientWidth),"Artifact overflow");
  await page.keyboard.press("Escape");
  await command("artifacts");
  await field("Artifact").selectOption({index:1});
  await drawer.getByText(/PRIVATE-EDIT/).first().waitFor();
  const artifacts="/api/missions/desk/artifacts";
  assert.deepEqual(writes.slice(baseline),["/api/chat/stream",artifacts,artifacts,artifacts,artifacts+"/export"]);
  await drawer.getByText("Replay saved sources",{exact:true}).click();
  await drawer.getByText("Complete local replay",{exact:true}).waitFor();
  await menu.selectOption("context");
  await drawer.getByText("Conversation inspector",{exact:true}).waitFor();
  await drawer.getByText("Inspect turn",{exact:true}).first().click();
  await drawer.getByText("Current question",{exact:true}).first().waitFor();
  await menu.selectOption("budget");
  await field("Mission request allowance").waitFor();
  await menu.selectOption("trial");
  await drawer.getByText("Paired review trial",{exact:true}).waitFor();
  await drawer.getByText("Before you start",{exact:true}).click();
  await drawer.getByText(/same approval steps/).waitFor();
  assert(await drawer.evaluate(d=>d.querySelector(".desk-body").scrollWidth<=d.clientWidth),"Trial overflow");
  // Two scripted walkthroughs exercise the recording protocol. Scores below
  // are explicit test inputs and cannot be mistaken for independent labels.
  await menu.selectOption("cases");
  await field("Review disposition").selectOption("retain");
  await field("I reviewed this revision and its redacted receipt").check();
  await caseAction("reviewer","Approve revision","Revision 2 · approved");
  assert.equal(await cue.count(),0);
  const operator="Fixture walkthrough";
  async function mark(phase,next) {
    await drawer.getByRole("button",{name:"Return to timed trial"}).click();
    await field("Trial operator").fill(operator);
    await drawer.getByText("Mark "+phase+" complete",{exact:true}).click();
    await drawer.getByText(next,{exact:true}).waitFor();
  }
  for(const arm of ["baseline","workstation"]) {
    await menu.selectOption("trial");
    await field("Trial operator").fill(operator);
    if(arm==="baseline") await field("Trial mode").selectOption("fixture");
    else await field("Trial pair").selectOption({index:1});
    assert.equal(await field("Workflow").inputValue(),arm);
    await drawer.getByText("Start timed workflow",{exact:true}).click();
    await drawer.getByText("Mark lookup complete",{exact:true}).waitFor();
    await drawer.getByLabel("Trial progress").getByText("Lookup",{exact:true}).waitFor();
    if(arm==="baseline"){
      await menu.selectOption("cases");
      await drawer.getByText("Acquisition",{exact:true}).first().waitFor();
    }else{
      await menu.selectOption("inbox");
      await drawer.getByText("Sanitized handoff",{exact:true}).first().click();
      assert((await drawer.locator(".handoff-packet").first().innerText()).includes("sha256:"));
    }
    await mark("lookup","Mark revision complete");
    await menu.selectOption("artifacts");
    await field("Your name").fill(operator);
    await field("Artifact title").fill("Recorded review "+arm);
    await field("Section text").fill("Recorded **information**");
    await drawer.getByText("Preview section",{exact:true}).click();
    await drawer.locator(".draft-preview strong").filter({hasText:"information"}).waitFor();
    await field("Section text").fill("Recorded information");
    await drawer.locator(".draft-preview").getByText("Recorded information",{exact:true}).waitFor();
    let warned=false;
    page.once("dialog",async d=>{warned=d.type()==="confirm";await d.dismiss();});
    await drawer.getByRole("button",{name:"Return to timed trial"}).click();
    assert(warned,"Changing tools should protect the unsaved revision");
    assert.equal(await field("Section text").inputValue(),"Recorded information");
    await drawer.getByText("Save draft",{exact:true}).click();
    await field("Section").selectOption({index:1});
    await field("Your name").fill(operator);
    await field("Section text").fill("One acquisition recorded");
    await drawer.getByText("Save draft",{exact:true}).click();
    await drawer.getByText("Compare revisions",{exact:true}).waitFor();
    await mark("revision","Mark export complete");
    // Equal approval and export burden in both arms.
    await menu.selectOption("artifacts");
    await field("Artifact").selectOption({label:"Recorded review "+arm+" · r2 · Draft · "+operator});
    await field("Your name").fill("Fixture reviewer");
    await drawer.getByText("Review for approval",{exact:true}).click();
    await drawer.getByLabel("I reviewed the draft",{exact:false}).check();
    await drawer.getByText("Approve artifact",{exact:true}).click();
    await drawer.getByText("Revision 3 · current receipt",{exact:true}).click();
    await field("I reviewed this edition").check();
    const receiptDownload=page.waitForEvent("download");
    await drawer.getByText("Download artifact Markdown",{exact:true}).click();
    await receiptDownload;
    await mark("export","Record independent scores");
    await field("Independent reviewer").fill("Fixture reviewer");
    for(const key of ["Harmful edits","Missed conflicts","Unsupported claims"]) await field(key).fill("0");
    await drawer.getByText("Record independent scores",{exact:true}).click();
    await field("Trial pair").waitFor();
  }
  await drawer.getByText(/fixture · Matched/).waitFor();
  const results=page.waitForEvent("download");
  await drawer.getByText("Save all trial results",{exact:true}).click();
  const reportText=readFileSync(await (await results).path(),"utf8");
  assert(!/PRIVATE|Fixture reviewer|Fixture walkthrough|desk-incident/.test(reportText));
  const resultRows=JSON.parse(reportText)[0];
  assert.equal(resultRows.completed,2);
  assert(resultRows.trials.every(t=>t.mode==="fixture"&&Object.keys(t.times).length===3));
  console.log("Fixture timings only (ms)",resultRows.trials.map(t=>[t.arm,t.times]));
  await menu.selectOption("budget");
  await field("Mission request allowance").fill("0");
  await drawer.getByText("Apply request limit",{exact:true}).click();
  await drawer.getByText(/0 used since first limit · 0 remaining/).waitFor();
  assert.equal(writes.filter(p=>p==="/api/chat/stream").length,5);
  assert.deepEqual(errors, []);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+k");
  await page.setViewportSize({width:1440,height:950});
  await find.fill("api token");
  await find.press("Enter");
  const config=page.locator("#view-configuration");
  await config.getByRole("button",{name:"Add connection",exact:true}).waitFor();
  await page.keyboard.press("Control+f");
  const settingsSearch=config.getByRole("searchbox");
  assert(await settingsSearch.evaluate(n=>n===document.activeElement));
  await settingsSearch.fill("thinkng");
  await settingsSearch.press("Enter");
  assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute("aria-label")),"HAL connection");
  const halChoice=config.getByLabel("HAL connection",{exact:true});
  await halChoice.selectOption({label:"Local OpenAI-compatible Server (loopback)"});
  await settingsSearch.fill("thinking");
  await settingsSearch.press("Enter");
  assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute("aria-label")),"HAL reasoning effort");
  await config.getByLabel("HAL model ID").fill("local-synthetic");
  await config.getByLabel("SAL connection",{exact:true}).selectOption("shared");
  await config.getByLabel("SAL model ID").fill("alternate-synthetic");
  await config.getByLabel("Preset name").fill("Local pair");
  await config.getByRole("button",{name:"Save preset"}).click();
  await config.getByRole("button",{name:"Load Local pair"}).waitFor();
  await config.getByRole("button",{name:"Load Local pair"}).click();
  page.once("dialog",dialog=>dialog.accept());
  await config.getByRole("button",{name:"Apply models"}).click();
  await config.getByRole("status").filter({hasText:"Models applied"}).waitFor();
  assert.equal(await config.getByLabel("HAL model ID").inputValue(),"local-synthetic");
  assert.equal(await config.getByLabel("SAL model ID").inputValue(),"alternate-synthetic");
  await config.getByLabel("Modified settings").check();
  await config.getByText("AI models",{exact:true}).first().waitFor();
  assert.equal(await config.getByRole("button",{name:"General",exact:true}).count(),0);
  await config.getByLabel("Modified settings").uncheck();
  await config.getByRole("button",{name:"Usage & billing"}).first().click();
  await config.getByLabel("Request limit",{exact:true}).first().fill("0");
  await config.getByRole("button",{name:"Save limits"}).first().click();
  await config.getByRole("status").filter({hasText:"Limits saved"}).waitFor();
  assert.equal(await config.getByLabel("Request limit",{exact:true}).first().inputValue(),"0");
  await config.getByRole("button",{name:"Memory & context",exact:true}).first().click();
  await settingsSearch.fill("HAL generation limit");
  await settingsSearch.press("Enter");
  const cap=config.locator('[name="hal-generation-limit"]');
  assert(await cap.evaluate(n=>n===document.activeElement));
  assert.equal(await cap.inputValue(),"");
  assert.equal(await config.locator('[name="sal-generation-limit"]').inputValue(),"");
  await cap.fill("9800");
  const savedLimit=page.waitForResponse(r=>r.url().endsWith("/api/settings") && r.request().method()==="POST");
  await config.getByRole("button",{name:"Save budgets with preferences"}).click();
  assert.equal((await (await savedLimit).json()).settings.contextConfiguration.hal.generationLimit,9800);
  await config.getByRole("status").filter({hasText:"Preferences saved"}).waitFor();
  assert.equal(await cap.inputValue(),"9800");
  await cap.fill("");
  const clearedLimit=page.waitForResponse(r=>r.url().endsWith("/api/settings") && r.request().method()==="POST");
  await config.getByRole("button",{name:"Save budgets with preferences"}).click();
  assert.equal((await (await clearedLimit).json()).settings.contextConfiguration?.hal?.generationLimit,undefined);
  await page.setViewportSize({width:320,height:680});
  for(const name of ["Connections","Memory & context","General","AI models","Usage & billing"]){
    await config.getByRole("button",{name,exact:true}).first().click();
    assert(await config.evaluate(n=>n.scrollWidth<=n.clientWidth),name+" settings overflow");
  }
  await page.setViewportSize({width:1440,height:950});
  await page.locator('.nav-item[aria-label="Conversation"]').click();
  await page.getByRole("button",{name:"Switch chat model"}).click();
  const chooser=page.getByRole("dialog",{name:"Switch models"});
  await chooser.getByLabel("HAL connection",{exact:true}).selectOption("mock");
  await chooser.getByRole("button",{name:"Apply models"}).click();
  await page.getByText("MOCK OUTPUT",{exact:true}).waitFor();
  assert.equal(writes.filter(p=>p==="/api/chat/stream").length,5);
  assert.deepEqual(errors,[]);
  await page.getByRole("button",{name:"New",exact:true}).click();
  await input.fill("/diagnostics");
  await input.press("Control+Enter");
  const diag=page.getByRole("dialog",{name:"Local diagnostics"});
  const diagnosticButton=name=>diag.getByRole("button",{name,exact:true});
  await diagnosticButton("Refresh local summaries").click({timeout:3000});
  await diagnosticButton("Reject").click();
  await diagnosticButton("Caveman self-test").click();
  await diagnosticButton("Approve").click();
  await diag.getByText("Caveman self-test complete",{exact:true}).waitFor();
  await diag.getByText(caveman?/Integrity verified/:/Caveman unavailable/).first().waitFor();
  await diagnosticButton("Original").click();
  assert.match(await diag.locator("pre").first().textContent(),/WARN fixture/);
  await diagnosticButton("Differences").click();
  await page.setViewportSize({width:320,height:680});
  assert(await diag.evaluate(n=>n.scrollWidth<=n.clientWidth),"Diagnostics overflow");
  await diagnosticButton("Reviewed").click();
  await diagnosticButton("Share with HAL").click();
  await page.getByRole("button",{name:"Remove command output"}).click();
  assert.equal(writes.filter(p=>p==="/api/chat/stream").length,5);
  await page.setViewportSize({width:1440,height:950});
  console.log("Diagnostics passed · rejection, self-test, comparison and explicit attachment");
  await page.getByRole("button",{name:"Command output",exact:true}).click();
  const logDialog=page.getByRole("dialog",{name:"Command output"});
  if(caveman){
    const original="building...\n".repeat(200)+"Warning at src/a.ts:5\nError: missing file\n";
    await logDialog.getByLabel("Paste output").fill(original);
    await logDialog.getByLabel("Exit code").fill("2");
    await logDialog.getByRole("button",{name:"Preview with Caveman"}).click();
    await logDialog.getByText(/estimated units saved/).waitFor();
    assert.match(await logDialog.locator("pre").first().textContent(),/Error: missing file/);
    await logDialog.getByText("Original output",{exact:true}).click();
    assert.equal(await logDialog.locator("pre").last().textContent(),original);
    await page.setViewportSize({width:360,height:720});
    assert(await logDialog.evaluate(n=>n.scrollWidth<=n.clientWidth));
    await page.setViewportSize({width:1440,height:950});
    await logDialog.getByRole("button",{name:"Attach for one turn"}).click();
    assert.equal(writes.filter(p=>p==="/api/chat/stream").length,5);
    await page.getByRole("button",{name:"Remove command output"}).waitFor();
    const logRequest=page.waitForResponse(r=>r.url().endsWith("/api/chat/stream"));
    await input.fill("Summarize this build");
    await input.press("Control+Enter");
    const logResponse=await logRequest;
    assert.equal(logResponse.status(),200);
    assert(!logResponse.request().postData().includes("missing file"));
    assert((await logResponse.text()).includes('"observation":"turn"'));
    await page.getByRole("button",{name:"Remove command output"}).waitFor({state:"detached"});
    console.log("Caveman MCP passed · real local preview, recovery, scope, attachment and mock stream");
  }else{
    await logDialog.getByText(/Caveman MCP unavailable/).waitFor();
    await page.keyboard.press("Escape");
  }
  await page.keyboard.press("Control+k");
  await find.fill("Integrations");
  await find.press("Enter");
  await config.getByRole("heading",{name:"MCP inventory"}).waitFor();
  await config.getByRole("heading",{name:"Caveman MCP"}).waitFor();
  await config.getByRole("button",{name:"Check local binary"}).click();
  await config.getByText(caveman?/Local binary detected/:/Caveman MCP unavailable/).waitFor();
  await config.getByLabel("Cursor",{exact:true}).check();
  const confirmClick=async name=>{
    page.once("dialog",d=>d.accept());
    await config.getByRole("button",{name,exact:true}).first().click();
  };
  await config.getByRole("heading",{name:"Tool permissions"}).waitFor();
  await config.getByLabel("Tool mission").selectOption("desk");
  let pending=true;
  const responses=[];
  await page.route("**/api/mcp-desk/inbox",route=>route.fulfill({json:{ok:true,inbox:pending?[{
    id:"test-approval",agent:"hal",name:"odyssey_percentage",mission:"desk",args:{part:4,total:8},destination:"Fixture",expires:Date.now()+90000
  }]:[]}}));
  await page.route("**/api/mcp-desk",route=>{
    if(route.request().method()==="POST"&&route.request().postDataJSON().action==="decision"){
      responses.push(route.request().postDataJSON());
      pending=false;
      return route.fulfill({json:{ok:true,result:{accepted:true}}});
    }
    return route.fallback();
  });
  const approvals=page.getByRole("region",{name:"Tool approval inbox"});
  await approvals.getByRole("button",{name:"Allow once"}).click();
  await approvals.waitFor({state:"hidden"});
  assert.deepEqual(responses,[{action:"decision",confirm:true,id:"test-approval",allow:true}]);
  const percent=config.getByLabel("HAL · Percentage",{exact:true});
  await percent.selectOption("remember");
  await confirmClick("Save HAL · Percentage");
  await config.getByText("Permission saved.",{exact:true}).waitFor();
  assert.equal(await percent.inputValue(),"remember");
  assert.equal(await config.getByLabel("SAL · Percentage",{exact:true}).inputValue(),"off");
  await confirmClick("Revoke HAL · Percentage");
  await config.getByText("Permission revoked.",{exact:true}).waitFor();
  assert.equal(await percent.inputValue(),"off");
  await config.getByLabel("Cursor",{exact:true}).check();
  await confirmClick("Discover MCPs");
  await config.getByText("manual",{exact:true}).waitFor();
  assert(!/DO-NOT-EXECUTE|NEVER-DISPLAY/.test(await config.textContent()));
  await config.getByLabel("Public resource URIs").fill("docs://public/index");
  await confirmClick("Import inactive");
  await config.getByText("review required",{exact:true}).waitFor();
  await config.getByLabel("Reviewer name").fill("Example");
  await config.getByLabel("Review summary").fill("Checked the documentation resource and destination.");
  await confirmClick("Approve version");
  await confirmClick("Enable");
  await confirmClick("Disable");
  await config.getByRole("button",{name:"Enable",exact:true}).waitFor();
  desktopConfig("https://updated.example.org/mcp");
  await config.getByLabel("Cursor",{exact:true}).check();
  await confirmClick("Discover MCPs");
  await config.getByLabel("Public resource URIs").fill("docs://public/index");
  await confirmClick("Import inactive");
  await config.getByText("review required",{exact:true}).waitFor();
  await config.locator("summary").filter({hasText:/Configuration 1.0.0/}).click();
  await confirmClick("Restore 1.0.0");
  await config.getByRole("button",{name:"Enable",exact:true}).waitFor();
  await config.locator("summary").filter({hasText:"Edit allowed resources"}).click();
  assert.equal(await config.getByLabel("Allowed resource URIs").inputValue(),"docs://public/index");
  await config.getByLabel("Allowed resource URIs").fill("docs://public/guide");
  await confirmClick("Save resource list");
  await config.getByText("review required",{exact:true}).waitFor();
  await config.getByText("docs://public/guide",{exact:true}).waitFor();
  await page.setViewportSize({width:320,height:680});
  assert(await config.evaluate(n=>n.scrollWidth<=n.clientWidth),"Integration inventory overflow");
  const uploads=[];
  page.on("request",req=>{
    if(req.url()===origin+"/api/mcp-desk"&&req.method()==="POST")uploads.push(req.postData());
  });
  const choose=(name,data)=>config.getByLabel("Reference file").setInputFiles({
    name,mimeType:name.endsWith(".json")?"application/json":"text/markdown",buffer:Buffer.from(data)});
  const previewFile=()=>config.getByRole("button",{name:"Preview reference"}).click();
  const importButton=config.getByRole("button",{name:"Import as disabled"});
  const reviewAndToggle=async (box,markdown)=>{
    const button=name=>box.getByRole("button",{name,exact:true});
    const accept=async name=>{
      page.once("dialog",d=>d.accept());
      await button(name).click();
    };
    await box.waitFor();
    assert.equal(await button("Enable").count(),0);
    if(markdown){
      await button("Inspect Markdown").click();
      await box.getByText(markdown,{exact:true}).waitFor();
      assert.equal(await box.locator("pre b").count(),0);
    }
    if(markdown){
      await box.getByLabel("Reviewer name").fill("Example");
      await box.getByLabel("Review summary").fill("Withheld pending another inspection.");
      await accept("Reject version");
      await box.getByText("rejected",{exact:true}).waitFor();
      assert.equal(await button("Enable").count(),0);
      await button("Inspect Markdown").click();
    }
    await box.getByLabel("Reviewer name").fill("Example");
    await box.getByLabel("Review summary").fill("Reviewed the reference and limits.");
    await accept("Approve version");
    await accept("Enable");
    await accept("Disable");
    await button("Enable").waitFor();
  };
  await choose("configs.json",'{"mcpServers":{"x":{},"x":{}}}');
  await config.getByText(/Remove duplicate JSON fields/).waitFor();
  await choose("configs.json",JSON.stringify({mcpServers:{
    docs:{url:"https://reference.example.org/mcp"},other:{url:"https://unselected.example.org/mcp"},
    private:{url:"https://private.example.org/mcp",headers:{Authorization:"NEVER-UPLOAD"}},
    process:{command:"DO-NOT-LAUNCH"}}}));
  await config.getByText(/Skipped 2 unsupported/).waitFor();
  await previewFile();
  await importButton.waitFor();
  await config.getByLabel("Approved resource URIs").fill("docs://public/terms");
  assert.equal(await importButton.count(),0);
  await previewFile();
  await confirmClick("Import as disabled");
  await reviewAndToggle(config.locator("[data-reference-id]").filter({hasText:"https://reference.example.org/mcp"}));
  assert.equal(uploads.length,3);
  assert(!/NEVER-UPLOAD|DO-NOT-LAUNCH|unselected|private/.test(uploads.join("")));
  const markdown="Check <b>timestamps</b> before filing.";
  await choose("SKILL.md",markdown);
  await config.getByLabel("Skill name").fill("records");
  await config.getByLabel("Skill domain").selectOption("phishing-website-analysis");
  await previewFile();
  await importButton.waitFor();
  assert(await config.evaluate(n=>n.scrollWidth<=n.clientWidth),"Reference preview overflow");
  await confirmClick("Import as disabled");
  await reviewAndToggle(config.locator('[data-reference-id="skill.local-records"]'),markdown);
  assert(await config.evaluate(n=>n.scrollWidth<=n.clientWidth),"Imported skills overflow");
  assert.deepEqual(errors,[]);
  await page.keyboard.press("Control+k");
  await find.fill("diagnostic retention");
  await find.press("Enter");
  await config.getByLabel("Retain new receipts").selectOption("1");
  await config.getByRole("button",{name:"Save diagnostic preferences"}).click();
  await config.getByText("Diagnostic preferences saved.").waitFor();
  assert(await config.evaluate(n=>n.scrollWidth<=n.clientWidth),"Diagnostic settings overflow");
  assert.deepEqual(errors,[]);
  console.log("Workstation passed · local commands, scope, responsive layout, SAL, packages, revocation, stale rejection, redacted Markdown/PDF exact JSON, case handoff, immutable report replay, one-turn source participation, finding navigation, focus approval, saved answers, reviewed artifact history, MCP import, review, rollback, resource edits and local MCP and Markdown imports.");
  }
  }
} catch (error) {
  console.error(String(error).replace(/#token=\S+/g, "#redacted"));
  process.exitCode = 1;
} finally {
  await browser?.close();
  if (host.pid && host.exitCode === null && host.signalCode === null) {
    const exited = once(host, "exit");
    host.kill();
    await exited;
  }
  rmSync(dir, { recursive: true, force: true });
}
