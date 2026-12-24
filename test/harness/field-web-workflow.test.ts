import {sha256Digest, deriveStableId} from "../../src/contracts/index.ts";
import { describe, expect, test } from "bun:test";
import { FIELD_WEB_MAX_OFFERS, FIELD_WEB_MENU_MAX_CHOICES, compileFieldStep, fieldMenu, fieldMethodTopics, fieldPhaseVerified, fieldWebOffers, type FieldPythonState,
  type FieldWebOffer } from "../../src/harness/field-web-workflow.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { assessmentActionDigest, type WebAssessmentAction } from "../../src/contracts/assessment-action.ts";
import { authorizeAssessmentAction } from "../../src/chandra/assessment-policy.ts";
import { FIELD_WEB_PROBE_PATHS, FIELD_WEB_WORDLIST, fieldScopeEntries, parseFieldWebScope } from "../../src/contracts/field-web.ts";
import { parseScriptRevision } from "../../src/contracts/assessment-workspace.ts";
import type { AssessmentPhase } from "../../src/contracts/engagement.ts";
import type { AuditRecord } from "../../src/contracts/types.ts";
import type { AssessmentActionReceipt, AssessmentStepRecord } from "../../src/monolith/engagement.ts";
import type { FieldWebAcquisition } from "../../src/contracts/field-web.ts";
import { createExtensionCatalogue, resolveExtensionSourceRoots } from "../../src/extensions/catalogue.ts";
import type { HalAssessmentChoice, HalDomainReasoningRequest } from "../../src/hal/types.ts";
import {
  FIELD_NOW, FIELD_ORIGIN, FIELD_RESERVATION_BYTES, FIELD_UNTIL, fieldAcquisition, fieldAction, fieldEvidence, setupFieldEngagement,
} from "../helpers/field-engagement.ts";

const TOKEN = "field-lease";

type Setup = ReturnType<typeof setupFieldEngagement>;
type Options = Parameters<typeof setupFieldEngagement>[1];

function withSetup<T>(options: Options, run: (setup: Setup) => T): T {
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    return run(setupFieldEngagement(store, options));
  } finally {
    store.close();
  }
}

function receipt(setup: Setup, options: Parameters<typeof fieldAction>[1], status: AssessmentActionReceipt["status"], evidenceId: string | null): AssessmentActionReceipt {
  const action = fieldAction(setup, options);
  return { action, actionDigest: assessmentActionDigest(action), approvalId: "approval", reservedBytes: FIELD_RESERVATION_BYTES, reservedAt: FIELD_NOW,
    status, evidenceId, completedAt: status === "reserved" ? null : FIELD_NOW, reason: null };
}

const labels = (offers: readonly FieldWebOffer[]) => offers.map(offer => `${offer.capabilityId} ${offer.parameters.path} ${offer.robots}`);
const PROBES = FIELD_WEB_PROBE_PATHS.map(path => `web.fetch ${path} allowed`);
const WORDLIST = FIELD_WEB_WORDLIST.map(path => `web.fetch ${path} allowed`);
const DISCOVERY = "Common path from the discovery list.";
const PAGE = (count: number, start = 0) => Array.from({ length: count }, (_, index) => `/page-${index + start}`);

describe("field web offers", () => {
  test("offers the root, robots.txt, sitemap.xml and the standard probes for every origin before any discovery", () => withSetup(undefined, setup => {
    const offers = fieldWebOffers({ scope: setup.scope, entries: setup.entries, phase: setup.plan.phases[0]!, receipts: [], acquisitions: [] });
    const count = 3 + FIELD_WEB_PROBE_PATHS.length + FIELD_WEB_WORDLIST.length;
    expect(labels(offers)).toEqual(["web.inspect / allowed", "web.fetch /robots.txt allowed", "web.fetch /sitemap.xml allowed", ...PROBES, ...WORDLIST]);
    expect(offers.map(offer => offer.id)).toEqual(Array.from({ length: count }, (_, index) => `offer-${index}`));
    expect(offers[0]!.parameters).toEqual({ fixtureId: "scope-0", contentHash: setup.entries[0]!.contentHash, path: "/", method: "GET" });
    expect(offers[0]!.reason).toBe("Origin root: TLS and header posture.");
    expect(offers.slice(3, 3 + FIELD_WEB_PROBE_PATHS.length).map(offer => offer.reason)).toEqual(FIELD_WEB_PROBE_PATHS.map(() => "Standard sensitive location."));
    expect(offers.slice(3 + FIELD_WEB_PROBE_PATHS.length).map(offer => offer.reason)).toEqual(FIELD_WEB_WORDLIST.map(() => DISCOVERY));
    expect(offers.every(offer => offer.robots === "allowed")).toBe(true);
  }));

  test("falls back to fetching the root when the phase does not allow web.inspect", () => withSetup(undefined, setup => {
    const phase = { ...setup.plan.phases[0]!, capabilities: ["web.fetch"] } as AssessmentPhase;
    const offers = fieldWebOffers({ scope: setup.scope, entries: setup.entries, phase, receipts: [], acquisitions: [] });
    expect(labels(offers)).toEqual(["web.fetch / allowed", "web.fetch /robots.txt allowed", "web.fetch /sitemap.xml allowed", ...PROBES, ...WORDLIST]);
  }));

  test("keeps excluded probes out and marks probes an observed robots.txt disallows", () => withSetup({ excludePaths: ["/.git/"] }, setup => {
    const robots = fieldAcquisition({ path: "/robots.txt", text: "User-agent: *\nDisallow: /.env\n" });
    const receipts = [receipt(setup, { actionId: "robots", path: "/robots.txt" }, "succeeded", "ev-robots")];
    const offers = fieldWebOffers({ scope: setup.scope, entries: setup.entries, phase: setup.plan.phases[0]!, receipts, acquisitions: [robots] });
    expect(labels(offers)).toEqual(["web.inspect / allowed", "web.fetch /sitemap.xml allowed", "web.fetch /.env disallowed", "web.fetch /.htaccess allowed", "web.fetch /.DS_Store allowed", ...WORDLIST]);
    expect(offers.some(offer => offer.parameters.path === "/.git/HEAD")).toBe(false);
  }));

  test("offers discovered in-scope links, skips excluded or foreign links and marks robots-disallowed paths", () => withSetup({ excludePaths: ["/private"] }, setup => {
    const root = fieldAcquisition({ links: [
      { target: FIELD_ORIGIN + "/about", inScope: true, excluded: false },
      { target: FIELD_ORIGIN + "/private/x", inScope: false, excluded: true },
      { target: "https://other.example/x", inScope: false, excluded: false },
      { target: FIELD_ORIGIN + "/contact?x=1", inScope: true, excluded: false },
    ]});
    const robots = fieldAcquisition({ path: "/robots.txt", text: "User-agent: *\nDisallow: /private\nDisallow: /contact\n" });
    const receipts = [
      receipt(setup, { actionId: "root", capabilityId: "web.inspect" }, "succeeded", "ev-root"),
      receipt(setup, { actionId: "robots", path: "/robots.txt" }, "succeeded", "ev-robots"),
    ];
    const offers = fieldWebOffers({ scope: setup.scope, entries: setup.entries, phase: setup.plan.phases[0]!, receipts, acquisitions: [root, robots] });
    expect(labels(offers)).toEqual(["web.fetch /sitemap.xml allowed", ...PROBES, "web.fetch /about allowed", "web.fetch /contact?x=1 disallowed", ...WORDLIST]);
    expect(offers[5]!.reason).toBe("In-scope link found on /.");
    expect(offers[6]!.reason).toBe("In-scope link found on /.");
  }));

  test("stops offering a target after two attempts and never re-offers an acquired one", () => withSetup(undefined, setup => {
    const root = fieldAcquisition({ links: [{ target: FIELD_ORIGIN + "/about", inScope: true, excluded: false }, { target: FIELD_ORIGIN + "/team", inScope: true, excluded: false },
      { target: FIELD_ORIGIN + "/docs", inScope: true, excluded: false }] });
    const receipts = [
      receipt(setup, { actionId: "root", capabilityId: "web.inspect" }, "succeeded", "ev-root"),
      receipt(setup, { actionId: "robots", path: "/robots.txt" }, "succeeded", "ev-robots"),
      receipt(setup, { actionId: "about-1", path: "/about" }, "failed", "ev-about-1"),
      receipt(setup, { actionId: "about-2", path: "/about" }, "failed", "ev-about-2"),
      receipt(setup, { actionId: "team-1", path: "/team" }, "failed", "ev-team-1"),
      receipt(setup, { actionId: "docs", path: "/docs" }, "succeeded", "ev-docs"),
    ];
    const offers = fieldWebOffers({ scope: setup.scope, entries: setup.entries, phase: setup.plan.phases[0]!, receipts, acquisitions: [root] });
    // The discovery list skips a path the survey already acquired.
    expect(offers.map(offer => offer.parameters.path)).toEqual(["/sitemap.xml", ...FIELD_WEB_PROBE_PATHS, "/team", ...FIELD_WEB_WORDLIST.filter(path => path !== "/docs")]);
  }));

  test("caps the offer list so a link-heavy page cannot widen the menu without bound", () => withSetup(undefined, setup => {
    const root = fieldAcquisition({ links: Array.from({ length: 60 }, (_, index) => ({ target: `${FIELD_ORIGIN}/page-${index}`, inScope: true, excluded: false })) });
    const receipts = [
      receipt(setup, { actionId: "root", capabilityId: "web.inspect" }, "succeeded", "ev-root"),
      receipt(setup, { actionId: "robots", path: "/robots.txt" }, "succeeded", "ev-robots"),
    ];
    const offers = fieldWebOffers({ scope: setup.scope, entries: setup.entries, phase: setup.plan.phases[0]!, receipts, acquisitions: [root] });
    expect(offers).toHaveLength(FIELD_WEB_MAX_OFFERS);
    const links = FIELD_WEB_MAX_OFFERS - 1 - FIELD_WEB_PROBE_PATHS.length;
    expect(offers.map(offer => offer.parameters.path)).toEqual(["/sitemap.xml", ...FIELD_WEB_PROBE_PATHS, ...PAGE(links)]);
    expect(offers.slice(1 + FIELD_WEB_PROBE_PATHS.length).every(offer => offer.reason === "In-scope link found on /.")).toBe(true);
  }));

  test("four origins fill the offers with roots, robots and sitemaps before any probe appears", () => withSetup({ origins: ["https://a.example", "https://b.example", "https://c.example", "https://d.example"] }, setup => {
    const input = { scope: setup.scope, entries: setup.entries, phase: setup.plan.phases[0]!, acquisitions: [] };
    const fresh = fieldWebOffers({ ...input, receipts: [] });
    const four = (paths: readonly string[]) => paths.flatMap(path => [path, path, path, path]);
    expect(fresh).toHaveLength(FIELD_WEB_MAX_OFFERS);
    // Every origin's root, robots and sitemap come before any probe, in that order for each path.
    expect(fresh.slice(0, 12).map(offer => offer.parameters.path)).toEqual(four(["/", "/robots.txt", "/sitemap.xml"]));
    expect(fresh.slice(0, 4).every(offer => offer.capabilityId === "web.inspect")).toBe(true);
    expect(fresh.slice(12, 28).map(offer => offer.parameters.path)).toEqual(four([...FIELD_WEB_PROBE_PATHS]));
    // The menu keeps up to 64 offers (ADR 0095): after the probes the discovery wordlist fills the rest.
    expect(fresh.slice(28)).toHaveLength(FIELD_WEB_MAX_OFFERS - 28);
    expect(fresh.slice(28).map(offer => offer.parameters.path)).toEqual(four(FIELD_WEB_WORDLIST.slice(0, (FIELD_WEB_MAX_OFFERS - 28) / 4)));
    const roots = setup.entries.map((_, index) => receipt(setup, { actionId: `root-${index}`, fixtureIndex: index }, "succeeded", `ev-root-${index}`));
    const after = fieldWebOffers({ ...input, receipts: roots });
    expect(after).toHaveLength(FIELD_WEB_MAX_OFFERS);
    expect(after.slice(0, 8).map(offer => offer.parameters.path)).toEqual(four(["/robots.txt", "/sitemap.xml"]));
    expect(after.slice(8, 24).map(offer => offer.parameters.path)).toEqual(four([...FIELD_WEB_PROBE_PATHS]));
    expect(after.slice(24)).toHaveLength(FIELD_WEB_MAX_OFFERS - 24);
    expect(after.slice(24).map(offer => offer.parameters.path)).toEqual(four(FIELD_WEB_WORDLIST.slice(0, (FIELD_WEB_MAX_OFFERS - 24) / 4)));
  }));
});

describe("field phase verification", () => {
  test("requires every scope entry to be acquired or attempted twice", () => withSetup({ origins: ["https://a.example", "https://b.example"] }, setup => {
    const phase = setup.plan.phases[0]!;
    const a1 = receipt(setup, { actionId: "a1", path: "/robots.txt" }, "failed", "ev-a1");
    const a2 = receipt(setup, { actionId: "a2" }, "failed", "ev-a2");
    const b1 = receipt(setup, { actionId: "b1", fixtureIndex: 1 }, "succeeded", "ev-b1");
    expect(fieldPhaseVerified(phase, [])).toBe(false);
    expect(fieldPhaseVerified(phase, [a1, b1])).toBe(false);
    expect(fieldPhaseVerified(phase, [a1, a2, b1])).toBe(true);
  }));

  test("ignores actions of another phase", () => withSetup(undefined, setup => {
    const base = receipt(setup, { actionId: "x" }, "failed", null);
    const later: AssessmentActionReceipt = { ...base, action: { ...(base.action as WebAssessmentAction), phaseId: "later" } as AssessmentActionReceipt["action"] };
    expect(fieldPhaseVerified(setup.plan.phases[0]!, [later, later])).toBe(false);
  }));
});

test("field routing uses API and CVE methods for its objective, withholding local-artifact methods", () => {
  const topics = fieldMethodTopics([], "Review API authorization and CVE patch applicability; binary firmware and digital forensics are separate investigations.");
  expect(topics).toContain("method-api-authorization");
  expect(topics).toContain("method-cve-research");
  expect(topics).not.toContain("method-binary-firmware");
  expect(topics).not.toContain("method-digital-forensics");
  expect(topics[0]).toBe("method-web-reconnaissance");
  const observed = fieldMethodTopics([fieldAcquisition({ path: "/api/records", status: 401, contentType: "application/json" })], "Survey surface");
  expect(observed).toContain("method-api-authorization");
  const version = fieldMethodTopics([fieldAcquisition({checks:[{id:"version-disclosure",status:"info",detail:"Widget vendor build observed"}]})],"Survey surface");
  expect(version).toContain("method-cve-research");
});

function prepared(python?: ReturnType<typeof sha256Digest>) {
  const store = new MonolithStore({ dbPath: ":memory:" });
  const setup = setupFieldEngagement(store, python ? { python } : undefined);
  store.engagements.approvePlan("m", "e", setup.plan.digest, "operator", FIELD_NOW, FIELD_UNTIL);
  store.engagements.acquireLease("m", "e", "r", setup.plan.digest, TOKEN, FIELD_NOW, 180000);
  return { store, setup };
}

function committed(store: MonolithStore, setup: Setup, options: Parameters<typeof fieldAction>[1], acquisition: FieldWebAcquisition) {
  const action = fieldAction(setup, options);
  store.engagements.approveAction("m", "e", action, "operator", FIELD_NOW, FIELD_UNTIL);
  const gate = authorizeAssessmentAction({ supervisor: setup.supervisor, engagement: setup.engagement, plan: setup.plan, action, actor: { role: "hal", id: "hal-a" }, now: FIELD_NOW });
  store.engagements.reserveAction("m", "e", action, gate, FIELD_RESERVATION_BYTES, FIELD_NOW, TOKEN);
  return store.engagements.commitFieldWebEvidence("m", "e", action.actionId, fieldEvidence(setup, action, acquisition), FIELD_NOW,
    record => store.ingestEvidence("m", "r", record).record, TOKEN);
}

describe("field step compilation", () => {
  test("compiles a field step with its state, boundary notice and the acquired evidence as untrusted data", () => {
    const { store, setup } = prepared();
    try {
      committed(store, setup, { actionId: "root" }, fieldAcquisition({ checks: [{ id: "hsts", status: "fail", detail: "Missing Strict-Transport-Security." }] }));
      const step = { sequence: 2, phaseId: "surface" } as AssessmentStepRecord;
      const { request } = compileFieldStep({ store, run: setup.run, engagement: setup.engagement, plan: setup.plan, step, now: FIELD_NOW });
      expect(request.assessmentStep).toBeDefined();
      const state = JSON.parse(request.assessmentStep!.state) as Record<string, unknown>;
      expect(state.mode).toBe("field-web");
      expect(state.verified).toBe(true);
      expect((state.offers as FieldWebOffer[]).map(offer => offer.parameters.path)).toEqual(["/robots.txt", "/sitemap.xml", ...FIELD_WEB_PROBE_PATHS, ...FIELD_WEB_WORDLIST]);
      expect((state.scopeEntries as { fixtureId: string }[]).map(entry => entry.fixtureId)).toEqual(["scope-0"]);
      const fetched = state.fetched as { path: string; method: string; capabilityId: string; outcome: string; status: number; title: string; sensitive: boolean; failedChecks: string[]; evidenceId: string }[];
      expect(fetched).toEqual([{ path: "/", method: "GET", capabilityId: "web.fetch", outcome: "observed", status: 200, title: "Target", sensitive: false, failedChecks: ["hsts"], evidenceId: "ev-root" }]);
      expect(request.untrustedEvidence).toHaveLength(1);
      expect(request.untrustedEvidence[0]!.synthetic).toBe(false);
      expect(request.untrustedEvidence[0]!.basis).toBe("observed");
      expect(request.allowedCapabilities).toEqual(["web.fetch"]);
      expect(request.assessmentStep!.menu?.completionVerified).toBe(true);
      // One standing request choice per declared origin precedes the offers (ADR 0095).
      expect(request.assessmentStep!.menu?.choices.map(choice => choice.id)).toEqual(["request-0", ...Array.from({ length: 2 + FIELD_WEB_PROBE_PATHS.length + FIELD_WEB_WORDLIST.length }, (_, index) => `offer-${index}`)]);
      expect(request.trustedFraming.dataBoundaryNotice.startsWith("FIELD-WEB:")).toBe(true);
      expect(request.trustedFraming.requiredEvidenceRoles).toEqual(["response"]);
    } finally { store.close(); }
  });

  test("records a raised review and its open concern in the next step state", () => {
    const { store, setup } = prepared();
    try {
      store.engagements.beginStep("m", "e", "r", "surface", TOKEN, FIELD_NOW);
      store.engagements.recordStepProposal("m", "r", 1, TOKEN, FIELD_NOW, { intent: "seek-review", rationale: "Missing HSTS on the root page.", actorId: "hal-a",
        proposal: null, action: null });
      store.engagements.requireConcern("m", "e", "r", 1, TOKEN, FIELD_NOW, "review", "Missing HSTS on the root page.");
      const { request } = compileFieldStep({ store, run: setup.run, engagement: setup.engagement, plan: setup.plan, step: { sequence: 2, phaseId: "surface" } as AssessmentStepRecord, now: FIELD_NOW });
      const state = JSON.parse(request.assessmentStep!.state) as { raisedReviews: unknown[]; previousSteps: unknown[]; verified: boolean };
      expect(state.raisedReviews).toEqual([{ sequence: 1, status: "awaiting-approval", rationale: "Missing HSTS on the root page.", concern: "open" }]);
      expect(state.previousSteps).toHaveLength(1);
      expect(state.verified).toBe(false);
    } finally { store.close(); }
  });

  test("delivers the API authorization specialist before general observation methods for a scoped objective", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const setup = setupFieldEngagement(store, { objective: "Review API authorization and object access in scope. Also consider fuzzing, malware analysis, cloud IAM policy, network topology and mobile application review." });
    store.engagements.approvePlan("m", "e", setup.plan.digest, "operator", FIELD_NOW, FIELD_UNTIL);
    store.engagements.acquireLease("m", "e", "r", setup.plan.digest, TOKEN, FIELD_NOW, 180000);
    try {
      const catalogue = createExtensionCatalogue({ store, sourceRoots: resolveExtensionSourceRoots({ repositoryRoot: process.cwd() }) });
      for (const id of ["knowledge-pack.odyssey-web-assessment", "knowledge-pack.odyssey-specialist-analysis", "knowledge-pack.odyssey-extended-analysis"]) {
        expect(catalogue.install(id).ok && catalogue.enable(id).ok).toBe(true);
      }
      const { request } = compileFieldStep({ store, run: setup.run, engagement: setup.engagement, plan: setup.plan, step: { sequence: 1, phaseId: "surface" } as AssessmentStepRecord, now: FIELD_NOW });
      const ids = (request.knowledgeReferences ?? []).map(reference => reference.referenceId);
      expect(ids.slice(0, 2)).toEqual([
        "knowledge-pack.odyssey-web-assessment#web-reconnaissance-method.md", "knowledge-pack.odyssey-specialist-analysis#api-authorization-review.md",
      ]);
      expect(ids).not.toContain("knowledge-pack.odyssey-web-assessment#api-and-client-structure.md");
      expect(ids.some(id=>id.startsWith("knowledge-pack.odyssey-extended-analysis"))).toBe(false);
    } finally { store.close(); }
  });

  test("field steps include only matching cached public CVE evidence and never gain advisory egress",()=>{
    const store=new MonolithStore({dbPath:":memory:"});
    const id="CVE-2099-1234";
    const setup=setupFieldEngagement(store,{objective:`Review ${id} applicability.`});
    store.engagements.approvePlan("m","e",setup.plan.digest,"operator",FIELD_NOW,FIELD_UNTIL);
    store.engagements.acquireLease("m","e","r",setup.plan.digest,TOKEN,FIELD_NOW,180000);
    try{
      const raw=JSON.stringify({vulnerabilities:[{cve:{id,descriptions:[{lang:"en",value:"Synthetic fix version 1.2.3"}]}}]});
      store.savePublicAdvisory(id,"nvd",FIELD_NOW,sha256Digest(raw),raw);
      const {request}=compileFieldStep({store,run:setup.run,engagement:setup.engagement,plan:setup.plan,step:{sequence:1,phaseId:"surface"} as AssessmentStepRecord,now:FIELD_NOW});
      expect(request.knowledgeReferences?.some(ref=>ref.referenceId===`public-advisory:nvd:${id}`)).toBe(true);
      expect(request.allowedCapabilities).toEqual(["web.fetch","web.inspect"]);
      expect(setup.supervisor.getPolicy().publicAdvisoryEgress).toBeUndefined();
    }finally{store.close();}
  });

  test("delivers the enabled web assessment method to the step and withholds it when disabled", () => {
    const { store, setup } = prepared();
    try {
      const step = { sequence: 1, phaseId: "surface" } as AssessmentStepRecord;
      const compile = () => compileFieldStep({ store, run: setup.run, engagement: setup.engagement, plan: setup.plan, step, now: FIELD_NOW }).request;
      const ofPack = (pack: string) => (request: HalDomainReasoningRequest) => (request.knowledgeReferences ?? []).filter(reference => reference.extensionId === pack);
      // Nothing is loaded until the operator enables the pack.
      expect(ofPack("knowledge-pack.odyssey-web-assessment")(compile())).toEqual([]);

      const catalogue = createExtensionCatalogue({ store, sourceRoots: resolveExtensionSourceRoots({ repositoryRoot: process.cwd() }) });
      for (const entry of catalogue.listAvailable()) {
        if (entry.extensionId === null) continue;
        catalogue.install(entry.extensionId);
        if (entry.extensionId === "knowledge-pack.odyssey-web-assessment") catalogue.enable(entry.extensionId);
      }
      const selected = ofPack("knowledge-pack.odyssey-web-assessment")(compile());
      expect(selected.map(reference => reference.referenceId.split("#")[1])).toEqual(["web-reconnaissance-method.md"]);
      committed(store, setup, { actionId: "root" }, fieldAcquisition({ checks: [{ id: "hsts", status: "fail", detail: "Missing Strict-Transport-Security." }] }));
      const next = compileFieldStep({ store, run: setup.run, engagement: setup.engagement, plan: setup.plan,
        step: { sequence: 2, phaseId: "surface" } as AssessmentStepRecord, now: FIELD_NOW });
      expect(ofPack("knowledge-pack.odyssey-web-assessment")(next.request).map(reference => reference.referenceId.split("#")[1])).toEqual([
        "web-reconnaissance-method.md", "tls-and-header-posture.md",
      ]);
      expect(next.provenance.knowledgeSelection?.omitted.some(item => item.referenceId.endsWith("injection-and-input-observation.md"))).toBe(true);
      // Activation and topic relevance are independent.
      expect(catalogue.enable("knowledge-pack.odyssey-defensive-web-baseline").ok).toBe(true);
      expect(ofPack("knowledge-pack.odyssey-defensive-web-baseline")(compile())).toEqual([]);

      catalogue.disable("knowledge-pack.odyssey-web-assessment");
      expect(ofPack("knowledge-pack.odyssey-web-assessment")(compile())).toEqual([]);
    } finally { store.close(); }
  });
});

describe("field step menu", () => {
  const WORKER = sha256Digest("field-worker");
  const evidence = { evidenceId: "ev-root", contentHash: sha256Digest("acquisition"), path: "/", method: "GET", status: 200 };
  const pin = { evidenceId: evidence.evidenceId, runId: "r", contentHash: evidence.contentHash };
  type Saved = FieldPythonState["scripts"][number];
  const saved = (overrides: Partial<Saved> = {}): Saved => ({ scriptId: "response-analysis", revision: 1, digest: sha256Digest("script"), source: "print(1)", inputs: [pin], runs: 0, ...overrides });
  const python = (scripts: readonly Saved[]): FieldPythonState => ({ workerEnvironmentDigest: WORKER, evidence: [evidence], scripts, feedback: null, attemptedSources: [] });
  const freshOffers = () => withSetup(undefined, setup => fieldWebOffers({ scope: setup.scope, entries: setup.entries, phase: setup.plan.phases[0]!, receipts: [], acquisitions: [] }));
  const ids = (menu: { choices: readonly HalAssessmentChoice[] }) => menu.choices.map(choice => choice.id);

  test("compiles a first field step with every open offer as a menu choice and completion unverified", () => {
    const { store, setup } = prepared();
    try {
      const { request } = compileFieldStep({ store, run: setup.run, engagement: setup.engagement, plan: setup.plan, step: { sequence: 1, phaseId: "surface" } as AssessmentStepRecord, now: FIELD_NOW });
      expect(request.assessmentStep!.menu?.choices.map(choice => choice.id)).toEqual(["request-0", ...Array.from({ length: freshOffers().length }, (_, index) => `offer-${index}`)]);
      expect(request.assessmentStep!.menu?.completionVerified).toBe(false);
      expect(request.allowedCapabilities).toEqual(["web.fetch", "web.inspect"]);
      // The first offer is the root of the first origin, right after the standing request choice.
      expect(request.assessmentStep!.menu?.choices[1]).toEqual({ id: "offer-0", capabilityId: "web.inspect",
        parameters: { fixtureId: "scope-0", contentHash: setup.entries[0]!.contentHash, path: "/", method: "GET" } });
    } finally { store.close(); }
  });

  test("keeps an action an observed robots rule disallows selectable, marked advisory", () => withSetup({ excludePaths: ["/.git/"] }, setup => {
    const robots = fieldAcquisition({ path: "/robots.txt", text: "User-agent: *\nDisallow: /.env\n" });
    const receipts = [receipt(setup, { actionId: "robots", path: "/robots.txt" }, "succeeded", "ev-robots")];
    const offers = fieldWebOffers({ scope: setup.scope, entries: setup.entries, phase: setup.plan.phases[0]!, receipts, acquisitions: [robots] });
    expect(labels(offers)).toContain("web.fetch /.env disallowed");
    // Advisory since ADR 0090: the marker travels in the step state and the prompt; nothing is hidden.
    const menu = fieldMenu({ runId: "r", offers, python: null, verified: false });
    expect(menu.choices.map(choice => choice.parameters.path)).toEqual(["/", "/sitemap.xml", "/.env", "/.htaccess", "/.DS_Store", ...FIELD_WEB_WORDLIST]);
    expect(offers.map(offer => offer.robots)[2]).toBe("disallowed");
    expect(offers.filter(offer => offer.robots === "disallowed").map(offer => offer.parameters.path)).toEqual(["/.env"]);
    // An operator who turned the rules off sees no marker at all.
    const relaxed = fieldWebOffers({ scope: { ...setup.scope, respectRobots: false }, entries: setup.entries, phase: setup.plan.phases[0]!, receipts, acquisitions: [robots] });
    expect(relaxed.every(offer => offer.robots === "allowed")).toBe(true);
  }));

  test("offers the forms of an acquired page only to a depth that permits their method", () => withSetup(undefined, setup => {
    const page = fieldAcquisition({ path: "/login", forms: [
      { method: "POST", action: FIELD_ORIGIN + "/login", fields: ["user", "password"] },
      { method: "GET", action: FIELD_ORIGIN + "/search", fields: ["q"] },
      { method: "DELETE", action: FIELD_ORIGIN + "/account", fields: ["id"] },
      { method: "POST", action: "https://other.example/login", fields: ["user"] },
      { method: "POST", action: FIELD_ORIGIN + "/private/x", fields: [] },
    ]});
    const input = (depth?: "read-only" | "active" | "full") => ({ scope: { ...setup.scope, ...(depth ? { depth } : {}) }, entries: setup.entries, phase: setup.plan.phases[0]!, receipts: [], acquisitions: [page] });
    const forms = (depth?: "read-only" | "active" | "full") => fieldWebOffers(input(depth)).filter(offer => offer.reason.startsWith("Form on"));
    // A revision without a depth is read-only: nothing is submitted, so no form is offered.
    expect(forms()).toEqual([]);
    expect(forms("read-only")).toEqual([]);
    expect(forms("active").map(offer => offer.parameters.method)).toEqual(["POST"]);
    // Full also permits the DELETE form. A GET form has no body to submit, a foreign origin is out of scope and a form without fields is nothing to offer.
    expect(forms("full").map(offer => offer.parameters.method)).toEqual(["POST", "DELETE"]);
    // The JSON endpoint probes are POSTs, so they follow the same rule and come last.
    const probes = (depth: "active" | "full") => fieldWebOffers(input(depth)).filter(offer => offer.reason.startsWith("JSON endpoint"));
    expect(probes("active").map(offer => offer.parameters.path)).toEqual(["/api/login", "/api/v1/login", "/api/token", "/graphql"]);
    expect(probes("active")[0]!.parameters).toMatchObject({ method: "POST", contentType: "application/json", body: "{}" });
    expect(fieldWebOffers(input("read-only")).some(offer => offer.reason.startsWith("JSON endpoint"))).toBe(false);
    // A form that was submitted is not offered again, whatever field values were sent.
    const sent = receipt(setup, { actionId: "form", path: "/login", method: "POST", contentType: "application/x-www-form-urlencoded", body: "user=alice&password=" }, "succeeded", "ev-form");
    expect(fieldWebOffers({ ...input("active"), receipts: [sent] }).filter(offer => offer.reason.startsWith("Form on"))).toEqual([]);
    // A submission that failed is offered again, up to the attempt limit.
    const failed = receipt(setup, { actionId: "form", path: "/login", method: "POST", contentType: "application/x-www-form-urlencoded", body: "user=alice&password=" }, "failed", null);
    expect(fieldWebOffers({ ...input("active"), receipts: [failed] }).filter(offer => offer.reason.startsWith("Form on"))).toHaveLength(1);
    // Roots come first, then robots and sitemap, then the form, then the probes; the form carries every field empty for the model to fill.
    const active = fieldWebOffers(input("active"));
    expect(active.map(offer => offer.reason.startsWith("Form on") ? "form" : offer.parameters.path)).toEqual(["/", "/robots.txt", "/sitemap.xml", "form", ...FIELD_WEB_PROBE_PATHS, ...FIELD_WEB_WORDLIST,
      "/api/login", "/api/v1/login", "/api/token", "/graphql"]);
    expect(active[3]!.reason).toBe("Form on /login (POST, 2 fields): submit its fields empty.");
    expect(active[3]!.parameters).toEqual({ fixtureId: "scope-0", contentHash: setup.entries[0]!.contentHash, path: "/login", method: "POST", contentType: "application/x-www-form-urlencoded", body: "user=&password=" });
  }));

  test("puts script choices first: create pins every committed acquisition, then the web offers follow", () => {
    const menu = fieldMenu({ runId: "r", offers: freshOffers(), python: python([]), verified: false });
    expect(ids(menu)).toEqual(["create", ...freshOffers().map((_, index) => `offer-${index}`)]);
    expect(menu.choices[0]).toEqual({ id: "create", capabilityId: "script.create", parameters: { scriptId: "response-analysis", revision: 1, previousDigest: null, inputs: [pin] } });
    expect(menu.completionVerified).toBe(false);
  });

  test("offers a run for a saved script that never ran and a repair for an attempted one, verified or not", () => {
    const unattempted = fieldMenu({ runId: "r", offers: freshOffers(), python: python([saved()]), verified: false });
    expect(unattempted.choices[0]).toEqual({ id: "run-1", capabilityId: "python.run", parameters: { scriptId: "response-analysis", scriptDigest: sha256Digest("script"), environmentDigest: WORKER } });
    expect(unattempted.choices.map(choice => choice.id)).not.toContain("create");

    const attempted = (verified: boolean) => fieldMenu({ runId: "r", offers: freshOffers(), python: python([saved({ runs: 2 })]), verified });
    expect(attempted(false).choices[0]).toEqual({ id: "repair-1", capabilityId: "script.revise",
      parameters: { scriptId: "response-analysis", revision: 2, previousDigest: sha256Digest("script"), inputs: [pin] } });
    expect(attempted(false).choices.map(choice => choice.capabilityId)).not.toContain("python.run");
    expect(attempted(true).choices[0]?.id).toBe("repair-1");
    expect(attempted(true).completionVerified).toBe(true);
    expect(attempted(false).completionVerified).toBe(false);
    // A saved program that never ran keeps done unoffered, even when every origin is verified.
    expect(fieldMenu({ runId: "r", offers: freshOffers(), python: python([saved()]), verified: true }).completionVerified).toBe(false);
    expect(fieldMenu({ runId: "r", offers: freshOffers(), python: python([]), verified: true }).completionVerified).toBe(true);

    // Revisions are not capped: the step and action budgets bound a script that keeps failing.
    // A script that ran once may run once more; after its second run only a repair is offered (ADR 0091).
    const scriptIds = (menu: { choices: readonly { id: string }[] }) => menu.choices.map(choice => choice.id).filter(id => !id.startsWith("offer-"));
    const retried = fieldMenu({ runId: "r", offers: freshOffers(), python: python([saved({ revision: 3, runs: 1 })]), verified: false });
    expect(scriptIds(retried)).toEqual(["rerun-1", "repair-1"]);
    expect(retried.choices[1]).toEqual({ id: "repair-1", capabilityId: "script.revise", parameters: { scriptId: "response-analysis", revision: 4, previousDigest: sha256Digest("script"), inputs: [pin] } });
    expect(scriptIds(fieldMenu({ runId: "r", offers: freshOffers(), python: python([saved({ revision: 2, runs: 2 })]), verified: false }))).toEqual(["repair-1"]);
    expect(fieldMenu({ runId: "r", offers: freshOffers(), python: null, verified: false }).choices.every(choice => choice.id.startsWith("offer-"))).toBe(true);
  });

  test("never offers more choices than the menu cap and offers no script without a committed acquisition", () => {
    const many = withSetup({ origins: ["https://a.example", "https://b.example", "https://c.example", "https://d.example"] }, setup =>
      [...fieldWebOffers({ scope: setup.scope, entries: setup.entries, phase: setup.plan.phases[0]!, receipts: [], acquisitions: [] }), ...freshOffers(), ...freshOffers(), ...freshOffers()]);
    expect(many.length).toBeGreaterThan(FIELD_WEB_MENU_MAX_CHOICES);
    expect(fieldMenu({ runId: "r", offers: many, python: python([saved(), saved({ scriptId: "second", digest: sha256Digest("second") })]), verified: false }).choices).toHaveLength(FIELD_WEB_MENU_MAX_CHOICES);
    expect(fieldMenu({ runId: "r", offers: freshOffers(), python: { ...python([]), evidence: [] }, verified: false }).choices.map(choice => choice.id)).not.toContain("create");
  });

  test("a saved script source is an attempted source for the next authoring step", () => {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const setup = setupFieldEngagement(store, { python: WORKER });
    store.engagements.approvePlan("m", "e", setup.plan.digest, "operator", FIELD_NOW, FIELD_UNTIL);
    store.engagements.acquireLease("m", "e", "r", setup.plan.digest, TOKEN, FIELD_NOW, 180000);
    try {
      committed(store, setup, { actionId: "root" }, fieldAcquisition());
      const record = store.listEvidence("m", "r").find(item => item.artifactKind === "response")!;
      const revision = parseScriptRevision({ missionId: "m", engagementId: "e", runId: "r", engagementDigest: setup.engagement.digest, planDigest: setup.plan.digest,
        phaseId: "surface", scriptId: "response-analysis", revision: 1, previousDigest: null, authorRole: "hal", authorId: "hal-a", purpose: "Count the committed acquisitions",
        source: "print(1)", inputs: [{ evidenceId: record.evidenceId, runId: "r", contentHash: record.contentHash }], recordedAt: FIELD_NOW });
      const audit: AuditRecord = { auditId: deriveStableId("aud", ["script", revision.digest]), missionId: "m", runId: "r", category: "capability",
        action: "assessment:script.create", decision: "allow", reasonCode: "script-saved", reason: "Saved inside the approved phase.", decidedAt: FIELD_NOW,
        metadata: { scriptDigest: revision.digest, engagementDigest: setup.engagement.digest, planDigest: setup.plan.digest } };
      store.engagements.appendScriptRevision(revision, audit, TOKEN);
      const { request } = compileFieldStep({ store, run: setup.run, engagement: setup.engagement, plan: setup.plan, step: { sequence: 2, phaseId: "surface" } as AssessmentStepRecord, now: FIELD_NOW });
      const state = JSON.parse(request.assessmentStep!.state) as { python: FieldPythonState; attemptedSources: string[] };
      expect(state.python.attemptedSources).toEqual([revision.sourceDigest]);
      expect(state.attemptedSources).toEqual([revision.sourceDigest]);
      expect(request.allowedCapabilities).toEqual(["python.run", "web.fetch"]);
      // The run budget holds the whole menu after one acquisition; the script choice comes first.
      expect(request.assessmentStep!.menu?.choices.map(choice => choice.id)).toEqual(["request-0", "run-1", ...Array.from({ length: 2 + FIELD_WEB_PROBE_PATHS.length + FIELD_WEB_WORDLIST.length }, (_, index) => `offer-${index}`)]);
    } finally { store.close(); }
  });
});

describe("field step menu with a required analysis", () => {
  const { setup } = prepared();
  const offers = fieldWebOffers({ scope: setup.scope, entries: setup.entries, phase: setup.plan.phases[0]!, receipts: [], acquisitions: [] });

  test("never offers review and withholds completion until the required analysis has run", () => {
    const pending = fieldMenu({ runId: "r", offers, python: null, verified: true, requiredAnalysis: true, analysisSatisfied: false });
    expect(pending.reviewOffered).toBe(false);
    expect(pending.completionVerified).toBe(false);
    const satisfied = fieldMenu({ runId: "r", offers, python: null, verified: true, requiredAnalysis: true, analysisSatisfied: true });
    // A started survey never pauses for operator review (ADR 0091): the request is refused by HAL.
    expect(satisfied.reviewOffered).toBe(false);
    expect(satisfied.completionVerified).toBe(true);
    expect(fieldMenu({ runId: "r", offers, python: null, verified: true }).reviewOffered).toBe(false);
  });
});

test("a field menu holds 64 offers behind one standing request choice per declared origin", () => {
  const scope = parseFieldWebScope({ origins: ["https://a.example", "https://b.example", "https://c.example", "https://d.example"], excludePaths: [], respectRobots: true, allowPrivateAddresses: false });
  const entries = fieldScopeEntries(scope);
  expect(FIELD_WEB_MAX_OFFERS).toBe(64);
  expect(FIELD_WEB_MENU_MAX_CHOICES).toBeGreaterThan(FIELD_WEB_MAX_OFFERS);
  const requests = fieldMenu({ runId: "r", offers: [], python: null, verified: false, requests: entries });
  expect(requests.choices.map(choice => choice.id)).toEqual(["request-0", "request-1", "request-2", "request-3"]);
  expect(requests.choices.map(choice => choice.parameters.fixtureId)).toEqual(entries.map(entry => entry.fixtureId));
  expect(requests.choices.every(choice => choice.capabilityId === "web.fetch" && choice.parameters.path === "/" && choice.parameters.method === "GET")).toBe(true);
  // Standing choices are never crowded out: the offers fill what is left up to the menu bound.
  const many = Array.from({ length: 80 }, (_, index) => ({ id: `offer-${index}`, capabilityId: "web.fetch" as const,
    parameters: { fixtureId: entries[0]!.fixtureId, contentHash: entries[0]!.contentHash, path: `/p${index}`, method: "GET" }, reason: "Discovered link.", robots: "allowed" as const }));
  const full = fieldMenu({ runId: "r", offers: many, python: null, verified: false, requests: entries });
  expect(full.choices).toHaveLength(FIELD_WEB_MENU_MAX_CHOICES);
  expect(full.choices.slice(0, 4).map(choice => choice.id)).toEqual(["request-0", "request-1", "request-2", "request-3"]);
  expect(full.choices.filter(choice => choice.id.startsWith("offer-"))).toHaveLength(FIELD_WEB_MENU_MAX_CHOICES - 4);
  // Without declared origins no request choice exists.
  expect(fieldMenu({ runId: "r", offers: [], python: null, verified: false }).choices).toEqual([]);
});
