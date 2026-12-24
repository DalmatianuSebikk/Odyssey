import { expect, test } from "bun:test";
import { createDefaultDomainRegistry } from "../../src/discovery/index.ts";
import type { FieldWebAcquirerFactory } from "../../src/execution/field-web-executor.ts";
import { OdysseyHarness } from "../../src/harness/index.ts";
import type { HalDomainReasoningRequest } from "../../src/hal/types.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { FIELD_WEB_WORDLIST, type FieldDepth } from "../../src/contracts/field-web.ts";
import { FIELD_NOW, FIELD_ORIGIN, FIELD_UNTIL, setupFieldEngagement } from "../helpers/field-engagement.ts";
import { FIELD_FORM_PAGE, fakeFieldWebTransport, fieldBase, fieldChoiceFor, fieldDone as done, fieldFactory, fieldMenuChoice, fieldRequestAction as requestAction,
  fieldSeekReview as seekReview, recordingOriginalStore, scriptedFieldModel, unvalidatedFieldModel, type FieldScript as Script } from "../helpers/field-rig.ts";

function rig(scripts: readonly Script[], options: { excludePaths?: readonly string[]; robotsText?: string; unvalidated?: boolean; depth?: FieldDepth; html?: string } = {}) {
  const store = new MonolithStore({ dbPath: ":memory:" });
  const setup = setupFieldEngagement(store, { automation: "phase", ...(options.excludePaths ? { excludePaths: options.excludePaths } : {}), ...(options.depth ? { depth: options.depth } : {}) });
  store.engagements.approvePlan("m", "e", setup.plan.digest, "operator", FIELD_NOW, FIELD_UNTIL);
  store.engagements.approvePhase("m", "e", setup.plan.digest, "surface", "operator", FIELD_NOW, FIELD_UNTIL);
  const { transport, fetches, requests } = fakeFieldWebTransport(options.robotsText, options.html);
  const { store: originalStore, originals } = recordingOriginalStore();
  const seen: HalDomainReasoningRequest[] = [];
  const hal = options.unvalidated ? unvalidatedFieldModel(scripts, seen) : scriptedFieldModel(scripts, seen).hal;
  const harness = new OdysseyHarness({ store, supervisor: setup.supervisor, registry: createDefaultDomainRegistry(), halRuntime: hal, now: () => FIELD_NOW,
    engagementFieldWebAcquirer: fieldFactory(transport), engagementFieldOriginalStore: originalStore });
  const drive = async (limit = 8) => {
    let run = harness.engagement.startRun("e");
    for (let i = 0; i < limit && run.state === "running"; i++) run = await harness.engagement.advance("e");
    return run;
  };
  return { store, setup, harness, fetches, requests, originals, seen, drive };
}

/** Selects the offered login form and fills its fields; extra parameters (a header, another body) ride along. */
const fillLoginForm = (extra: { user?: string; headers?: { name: string; value: string }[]; body?: string } = {}): Script => request => {
  const choice = fieldChoiceFor("/login")(request.assessmentStep!.menu!);
  const rationale = "Submit the login form with a test user.";
  return { ...fieldBase(), assessmentIntent: "continue", assessmentRationale: rationale,
    capabilityProposals: [{ proposalId: "proposal-form", capabilityId: "web.fetch", missionId: request.missionId, runId: request.runId, rationale,
      parameters: { ...choice.parameters, body: extra.body ?? `user=${extra.user ?? "admin"}&password=`, ...(extra.headers ? { headers: extra.headers } : {}) } }] };
};

test("field web loop requests only authorized targets, keeps originals apart and completes with observations", async () => {
  const { store, harness, fetches, originals, seen, drive } = rig([fieldMenuChoice(fieldChoiceFor("/")), fieldMenuChoice(fieldChoiceFor("/robots.txt")), done]);
  try {
    const run = await drive();
    expect(run.state).toBe("completed");
    expect(fetches).toEqual([FIELD_ORIGIN + "/", FIELD_ORIGIN + "/robots.txt"]);

    const evidence = store.listEvidence("m", run.runId);
    // The store lists evidence by identifier, not by acquisition order.
    expect(evidence.map(item => item.provenance.acquisitionMethod).sort()).toEqual(["field-web-fetch", "field-web-inspect"].sort());
    expect(evidence.every(item => item.synthetic === false && item.trustClass === "untrusted-artifact")).toBe(true);
    const records = store.listReasoningRecords("m", run.runId).filter(record => record.kind === "observation");
    expect(records.some(record => record.propositionKey.startsWith("engagement.field-web.scope-0."))).toBe(true);
    expect(records.every(record => record.synthetic === false)).toBe(true);

    expect(originals.map(item => item.digest)).toEqual(evidence.map(item => JSON.parse(item.rawContent).originalDigest as string));
    expect(originals.every(item => item.missionId === "m")).toBe(true);

    const steps = store.engagements.listSteps("m", run.runId);
    expect(steps.map(step => step.status)).toEqual(["completed", "completed", "completed"]);
    expect(store.engagements.listConcerns("m", "e")).toEqual([]);
    const audits = store.listAudit("m", run.runId).filter(audit => audit.action === "egress:network.fetch");
    expect(audits.length).toBeGreaterThanOrEqual(2);
    expect(audits.every(audit => audit.decision === "allow")).toBe(true);

    const states = seen.map(request => JSON.parse(request.assessmentStep!.state) as { mode: string; verified: boolean; offers: { capabilityId: string; parameters: { path: string } }[] });
    // The only origin is surveyed once its root succeeds, so the model may conclude from the second step on.
    expect(states.map(state => state.verified)).toEqual([false, true, true]);
    expect(states.every(state => state.mode === "field-web")).toBe(true);
    const labels = (state: { offers: { capabilityId: string; parameters: { path: string } }[] }) => state.offers.map(offer => offer.capabilityId + " " + offer.parameters.path);
    // The only origin is surveyed once its root succeeds, so the model may conclude from the second step on.
    expect(states.map(state => state.verified)).toEqual([false, true, true]);
    expect(states.every(state => state.mode === "field-web")).toBe(true);
    expect(labels(states[0]!)).toEqual(["web.inspect /", "web.fetch /robots.txt", "web.fetch /sitemap.xml",
      ...["/.env", "/.git/HEAD", "/.htaccess", "/.DS_Store"].map(path => "web.fetch " + path), ...FIELD_WEB_WORDLIST.map(path => "web.fetch " + path)]);
    expect(labels(states[1]!)).toEqual(["web.fetch /robots.txt", "web.fetch /sitemap.xml",
      ...["/.env", "/.git/HEAD", "/.htaccess", "/.DS_Store"].map(path => "web.fetch " + path), ...FIELD_WEB_WORDLIST.map(path => "web.fetch " + path)]);
    expect(seen[0]!.untrustedEvidence).toEqual([]);
    expect(seen[1]!.untrustedEvidence.map(item => item.synthetic)).toEqual([false]);
  } finally { store.close(); }
});

test("field action identities are unique even when the model repeats its proposal ID", async () => {
  const repeated = (script: Script): Script => (request, hash) => {
    const output = script(request, hash);
    return { ...output, capabilityProposals: output.capabilityProposals?.map(proposal => ({ ...proposal, proposalId: "same-model-id" })) };
  };
  const { store, fetches, drive } = rig([repeated(fieldMenuChoice(fieldChoiceFor("/"))), repeated(fieldMenuChoice(fieldChoiceFor("/robots.txt"))), done]);
  try {
    const run = await drive();
    expect(run.state).toBe("completed");
    expect(fetches).toEqual([FIELD_ORIGIN + "/", FIELD_ORIGIN + "/robots.txt"]);
    const steps = store.engagements.listSteps("m", run.runId).filter(step => step.action);
    expect(steps.map(step => step.proposal?.proposalId)).toEqual(["same-model-id", "same-model-id"]);
    expect(new Set(steps.map(step => step.action!.actionId)).size).toBe(2);
    expect(store.listEvidence("m", run.runId)).toHaveLength(2);
  } finally { store.close(); }
});

test("an unlisted proposal is refused before any request without ending the assessment", async () => {
  // The menu never offers an excluded path, so the model cannot even express it.
  const { store, fetches, drive } = rig([requestAction("web.fetch", "/private/secret"), fieldMenuChoice(fieldChoiceFor("/")), done], { excludePaths: ["/private/"] });
  try {
    const run = await drive();
    expect(run.state).toBe("completed");
    expect(fetches).toEqual([FIELD_ORIGIN + "/"]);
    const steps = store.engagements.listSteps("m", run.runId);
    expect(steps.map(step => step.status)).toEqual(["failed", "completed", "completed"]);
    expect(steps[0]!.reason).toMatch(/did not match an exact offered action/);
    expect(store.listEvidence("m", run.runId).length).toBe(1);
    expect(store.engagements.listConcerns("m", "e")).toEqual([]);
  } finally { store.close(); }
});

test("an out-of-scope proposal that skips HAL validation is refused by CHANDRA before any request", async () => {
  const { store, harness, fetches, drive } = rig([requestAction("web.fetch", "/private/secret"), fieldMenuChoice(fieldChoiceFor("/")), done], { excludePaths: ["/private/"], unvalidated: true });
  try {
    const run = await drive();
    expect(run.state).toBe("completed");
    expect(fetches).toEqual([FIELD_ORIGIN + "/"]);
    const steps = store.engagements.listSteps("m", run.runId);
    expect(steps.map(step => step.status)).toEqual(["failed", "completed", "completed"]);
    expect(steps[0]!.reason).toMatch(/scope/i);
    expect(store.listEvidence("m", run.runId).length).toBe(1);
    expect(store.engagements.listConcerns("m", "e")).toEqual([]);
    expect(store.listAudit("m", run.runId).some(audit => audit.decision === "deny" && audit.reasonCode === "assessment-web-scope-denied")).toBe(true);
  } finally { store.close(); }
});

test("excluded query and normalized paths never reach the field transport", async () => {
  const { store, fetches, drive } = rig([requestAction("web.fetch", "/private?view=1"), requestAction("web.fetch", "/public/../private"), requestAction("web.inspect", "/"), done], { excludePaths: ["/private"] });
  try {
    const run = await drive();
    expect(run.state).toBe("completed");
    expect(fetches).toEqual([FIELD_ORIGIN + "/"]);
    expect(store.engagements.listSteps("m", run.runId).slice(0, 2).every(step => step.status === "failed")).toBe(true);
    expect(store.listEvidence("m", run.runId)).toHaveLength(1);
  } finally { store.close(); }
});

test("an observed robots disallow rule is advisory: the request runs and the marker reaches the model", async () => {
  // Since ADR 0090 the rules advise instead of forbid: the choice stays offered, carries its marker in the step state and the host executes it.
  const { store, fetches, seen, drive } = rig([fieldMenuChoice(fieldChoiceFor("/")), fieldMenuChoice(fieldChoiceFor("/robots.txt")), fieldMenuChoice(fieldChoiceFor("/private/page")), done],
    { robotsText: "User-agent: *\nDisallow: /private\n", html: FIELD_FORM_PAGE });
  try {
    const run = await drive();
    expect(run.state).toBe("completed");
    expect(fetches).toEqual([FIELD_ORIGIN + "/", FIELD_ORIGIN + "/robots.txt", FIELD_ORIGIN + "/private/page"]);
    expect(store.listAudit("m", run.runId).some(audit => audit.reasonCode === "field-web-robots-disallowed")).toBe(false);
    expect(store.listAudit("m", run.runId).filter(audit => audit.category === "egress").every(audit => audit.decision === "allow")).toBe(true);
    expect(store.listEvidence("m", run.runId)).toHaveLength(3);
    const marker = (request: HalDomainReasoningRequest, path: string) =>
      (JSON.parse(request.assessmentStep!.state) as { offers: { robots: string; parameters: { path: string } }[] }).offers.find(offer => offer.parameters.path === path)?.robots;
    // Before the rule is observed nothing is marked; after it, the link carries the marker and stays selectable.
    expect(marker(seen[1]!, "/private/page")).toBe("allowed");
    expect(marker(seen[2]!, "/private/page")).toBe("disallowed");
    expect(marker(seen[2]!, "/about")).toBe("allowed");
    expect(seen[2]!.assessmentStep!.menu?.choices.some(choice => choice.parameters.path === "/private/page")).toBe(true);
  } finally { store.close(); }
});

test("a form on an acquired page is submitted with filled fields only to a depth that permits its method", async () => {
  const body = "user=admin&password=";
  // Read-only (a revision without a depth): the form is never offered and a proposal of it is refused before any request.
  const narrow = rig([fillLoginForm(), fieldMenuChoice(fieldChoiceFor("/")), done], { html: FIELD_FORM_PAGE });
  try {
    const run = await narrow.drive();
    expect(run.state).toBe("completed");
    expect(narrow.fetches).toEqual([FIELD_ORIGIN + "/"]);
    expect(narrow.store.engagements.listSteps("m", run.runId)[0]!.status).toBe("failed");
    // The discovery list still names /login as a plain GET; nothing carries a body.
    expect((JSON.parse(narrow.seen[0]!.assessmentStep!.state) as { offers: { reason: string; parameters: { body?: string } }[] }).offers.some(offer => offer.reason.startsWith("Form on") || offer.parameters.body !== undefined)).toBe(false);
  } finally { narrow.store.close(); }

  // Active: the login form is offered, submitted as a POST with its content type, and the receipt records what was sent.
  const active = rig([fieldMenuChoice(fieldChoiceFor("/")), fillLoginForm({ user: "admin" }), done], { html: FIELD_FORM_PAGE, depth: "active" });
  try {
    const run = await active.drive();
    expect(run.state).toBe("completed");
    expect(active.fetches).toEqual([FIELD_ORIGIN + "/", FIELD_ORIGIN + "/login"]);
    // The executor's own request headers ride along; the body and its content type are the action's.
    expect(active.requests[1]).toMatchObject({ url: FIELD_ORIGIN + "/login", method: "POST", body });
    expect(active.requests[1]!.headers["content-type"]).toBe("application/x-www-form-urlencoded");
    expect(active.requests[0]!.body).toBeNull();
    const receipt = JSON.parse(active.store.listEvidence("m", run.runId).find(item => JSON.parse(item.rawContent).path === "/login")!.rawContent);
    expect(receipt.method).toBe("POST");
    expect(receipt.request).toEqual({ contentType: "application/x-www-form-urlencoded", bodyBytes: new TextEncoder().encode(body).length, headers: [] });
    // A plain GET keeps no request receipt.
    expect(JSON.parse(active.store.listEvidence("m", run.runId).find(item => JSON.parse(item.rawContent).path === "/")!.rawContent).request).toBeUndefined();
    // A form that was submitted is not offered again, whatever field values were sent; the ledger still tells two different submissions apart.
    // (The discovery list also names /login as a plain GET; that offer stays.)
    const later = (JSON.parse(active.seen[2]!.assessmentStep!.state) as { offers: { parameters: { path: string; body?: string } }[] }).offers.filter(offer => offer.parameters.path === "/login" && offer.parameters.body !== undefined);
    expect(later).toEqual([]);
  } finally { active.store.close(); }

  // Full: an extra header travels with the body and is recorded; a reserved header is refused by the contract before any request.
  const full = rig([fieldMenuChoice(fieldChoiceFor("/")), fillLoginForm({ headers: [{ name: "x-test", value: "1" }] }), done], { html: FIELD_FORM_PAGE, depth: "full" });
  try {
    const run = await full.drive();
    expect(run.state).toBe("completed");
    expect(full.requests[1]!.method).toBe("POST");
    expect(full.requests[1]!.headers["x-test"]).toBe("1");
    const receipt = JSON.parse(full.store.listEvidence("m", run.runId).find(item => JSON.parse(item.rawContent).path === "/login")!.rawContent);
    expect(receipt.request.headers).toEqual([{ name: "x-test", value: "1" }]);
  } finally { full.store.close(); }
  const reserved = rig([fieldMenuChoice(fieldChoiceFor("/")), fillLoginForm({ headers: [{ name: "cookie", value: "sid=1" }] }), done], { html: FIELD_FORM_PAGE, depth: "full" });
  try {
    await reserved.drive();
    expect(reserved.fetches).toEqual([FIELD_ORIGIN + "/"]);
  } finally { reserved.store.close(); }
});

test("a sensitive file exposure is withheld from the model and parks the run for the operator", async () => {
  const { store, setup, harness, fetches, seen } = rig([fieldMenuChoice(fieldChoiceFor("/.env")), fieldMenuChoice(fieldChoiceFor("/")), done]);
  try {
    let run = harness.engagement.startRun("e");
    run = await harness.engagement.advance("e");
    expect(run.state).toBe("suspended");
    expect(fetches).toEqual([FIELD_ORIGIN + "/.env"]);
    const concern = store.engagements.listConcerns("m", "e")[0]!;
    expect(concern.kind).toBe("review");
    expect(concern.state).toBe("open");
    expect(concern.message).toContain("/.env");
    const evidence = store.listEvidence("m", run.runId);
    expect(evidence.length).toBe(1);
    expect(JSON.parse(evidence[0]!.rawContent).sensitive).toBe(true);
    expect(JSON.parse(evidence[0]!.rawContent).text).toBe("");
    expect(JSON.stringify(seen[0]!.untrustedEvidence)).not.toContain("AWS_SECRET");

    store.engagements.resolveConcern("m", "e", concern.concernId, "operator", FIELD_NOW);
    expect(store.engagements.listSteps("m", run.runId)[0]!.status).toBe("completed");
    await harness.engagement.control("e", "resume", "operator");
    let current = store.getRun("m", run.runId)!;
    for (let i = 0; i < 6 && current.state === "running"; i++) current = await harness.engagement.advance("e");
    expect(current.state).toBe("completed");
    expect(fetches).toEqual([FIELD_ORIGIN + "/.env", FIELD_ORIGIN + "/"]);
    expect(setup.plan.phases.length).toBe(1);
  } finally { store.close(); }
});

test("a model review request suspends the run until the operator answers it", async () => {
  const { store, harness, fetches, drive } = rig([seekReview("The login form posts without a visible CSRF token."), fieldMenuChoice(fieldChoiceFor("/")), done]);
  try {
    let run = await drive();
    expect(run.state).toBe("suspended");
    expect(fetches).toEqual([]);
    const concern = store.engagements.listConcerns("m", "e")[0]!;
    expect(concern.kind).toBe("review");
    expect(concern.message).toContain("CSRF");
    expect(store.engagements.listSteps("m", run.runId)[0]!.status).toBe("awaiting-approval");

    store.engagements.resolveConcern("m", "e", concern.concernId, "operator", FIELD_NOW);
    await harness.engagement.control("e", "resume", "operator");
    let current = store.getRun("m", run.runId)!;
    for (let i = 0; i < 6 && current.state === "running"; i++) current = await harness.engagement.advance("e");
    expect(current.state).toBe("completed");
    expect(fetches).toEqual([FIELD_ORIGIN + "/"]);
  } finally { store.close(); }
});
