import {sha256Digest} from "../../src/contracts/index.ts";
import { describe, expect, test } from "bun:test";
import { FIELD_WEB_MAX_OFFERS, compileFieldStep, fieldMethodTopics, fieldPhaseVerified, fieldWebOffers, type FieldWebOffer } from "../../src/harness/field-web-workflow.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { assessmentActionDigest, type WebAssessmentAction } from "../../src/contracts/assessment-action.ts";
import { authorizeAssessmentAction } from "../../src/chandra/assessment-policy.ts";
import type { AssessmentPhase } from "../../src/contracts/engagement.ts";
import type { AssessmentActionReceipt, AssessmentStepRecord } from "../../src/monolith/engagement.ts";
import type { FieldWebAcquisition } from "../../src/contracts/field-web.ts";
import { createExtensionCatalogue, resolveExtensionSourceRoots } from "../../src/extensions/catalogue.ts";
import type { HalDomainReasoningRequest } from "../../src/hal/types.ts";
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

describe("field web offers", () => {
  test("offers the root, robots.txt and sitemap.xml for every origin before any discovery", () => withSetup(undefined, setup => {
    const offers = fieldWebOffers({ scope: setup.scope, entries: setup.entries, phase: setup.plan.phases[0]!, receipts: [], acquisitions: [] });
    expect(labels(offers)).toEqual(["web.inspect / allowed", "web.fetch /robots.txt allowed", "web.fetch /sitemap.xml allowed"]);
    expect(offers.map(offer => offer.id)).toEqual(["offer-0", "offer-1", "offer-2"]);
    expect(offers[0]!.parameters).toEqual({ fixtureId: "scope-0", contentHash: setup.entries[0]!.contentHash, path: "/", method: "GET" });
    expect(offers[0]!.reason).toBe("Origin root: TLS and header posture.");
  }));

  test("falls back to fetching the root when the phase does not allow web.inspect", () => withSetup(undefined, setup => {
    const phase = { ...setup.plan.phases[0]!, capabilities: ["web.fetch"] } as AssessmentPhase;
    const offers = fieldWebOffers({ scope: setup.scope, entries: setup.entries, phase, receipts: [], acquisitions: [] });
    expect(labels(offers)).toEqual(["web.fetch / allowed", "web.fetch /robots.txt allowed", "web.fetch /sitemap.xml allowed"]);
  }));

  test("offers discovered in-scope links, skips excluded or foreign links and marks robots-disallowed paths", () => withSetup({ excludePaths: ["/private"] }, setup => {
    const root = fieldAcquisition({ links: [
      { target: FIELD_ORIGIN + "/about", inScope: true, excluded: false },
      { target: FIELD_ORIGIN + "/private/x", inScope: false, excluded: true },
      { target: "https://other.example/x", inScope: false, excluded: false },
      { target: FIELD_ORIGIN + "/contact?x=1", inScope: true, excluded: false },
    ] });
    const robots = fieldAcquisition({ path: "/robots.txt", text: "User-agent: *\nDisallow: /private\nDisallow: /contact\n" });
    const receipts = [
      receipt(setup, { actionId: "root", capabilityId: "web.inspect" }, "succeeded", "ev-root"),
      receipt(setup, { actionId: "robots", path: "/robots.txt" }, "succeeded", "ev-robots"),
    ];
    const offers = fieldWebOffers({ scope: setup.scope, entries: setup.entries, phase: setup.plan.phases[0]!, receipts, acquisitions: [root, robots] });
    expect(labels(offers)).toEqual(["web.fetch /sitemap.xml allowed", "web.fetch /about allowed", "web.fetch /contact?x=1 disallowed"]);
    expect(offers[1]!.reason).toBe("In-scope link found on /.");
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
    expect(offers.map(offer => offer.parameters.path)).toEqual(["/sitemap.xml", "/team"]);
  }));

  test("caps the offer list so a link-heavy page cannot widen the menu without bound", () => withSetup(undefined, setup => {
    const root = fieldAcquisition({ links: Array.from({ length: 20 }, (_, index) => ({ target: `${FIELD_ORIGIN}/page-${index}`, inScope: true, excluded: false })) });
    const receipts = [
      receipt(setup, { actionId: "root", capabilityId: "web.inspect" }, "succeeded", "ev-root"),
      receipt(setup, { actionId: "robots", path: "/robots.txt" }, "succeeded", "ev-robots"),
    ];
    const offers = fieldWebOffers({ scope: setup.scope, entries: setup.entries, phase: setup.plan.phases[0]!, receipts, acquisitions: [root] });
    expect(offers).toHaveLength(FIELD_WEB_MAX_OFFERS);
    expect(offers.map(offer => offer.parameters.path)).toEqual(["/sitemap.xml", ...Array.from({ length: 11 }, (_, index) => `/page-${index}`)]);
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

describe("field step compilation", () => {
  function prepared() {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const setup = setupFieldEngagement(store);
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
      expect((state.offers as FieldWebOffer[]).map(offer => offer.parameters.path)).toEqual(["/robots.txt", "/sitemap.xml"]);
      expect((state.scopeEntries as { fixtureId: string }[]).map(entry => entry.fixtureId)).toEqual(["scope-0"]);
      const fetched = state.fetched as { path: string; method: string; capabilityId: string; outcome: string; status: number; title: string; sensitive: boolean; failedChecks: string[]; evidenceId: string }[];
      expect(fetched).toEqual([{ path: "/", method: "GET", capabilityId: "web.fetch", outcome: "observed", status: 200, title: "Target", sensitive: false, failedChecks: ["hsts"], evidenceId: "ev-root" }]);
      expect(request.untrustedEvidence).toHaveLength(1);
      expect(request.untrustedEvidence[0]!.synthetic).toBe(false);
      expect(request.untrustedEvidence[0]!.basis).toBe("observed");
      expect(request.allowedCapabilities).toEqual(["web.fetch", "web.inspect"]);
      expect(request.assessmentStep!.menu).toBeUndefined();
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

