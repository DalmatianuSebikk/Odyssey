import { buildWorkstation } from "../../src/web/workstation.ts";
/**
 * M3 integration: SAL selective independent review through the shared harness.
 * Offline only: the mock HAL drafts the claim, a fake critic (or a fake provider
 * transport) stands in for SAL. No network, no real keys.
 */

import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ChandraSupervisor, createDefaultM0Policy, createM1ProviderPolicy, SAL_REVIEW_CAPABILITY, type EngagementPolicy } from "../../src/chandra/index.ts";
import { runCli, type CliIo } from "../../src/cli/main.ts";
import type { MissionId, PlannedArtifactRef, RunId, UsageRecord } from "../../src/contracts/index.ts";
import { createDefaultDomainRegistry } from "../../src/discovery/index.ts";
import { assessCveApplicability } from "../../src/discovery/cve-applicability/index.ts";
import { resolveProviderProfile, type HalTransport } from "../../src/hal/index.ts";
import { OdysseyHarness, createDefaultMockHalRuntime, createProviderHalRuntime } from "../../src/harness/index.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { createAdapterSalCritic, type SalCritic, type SalReviewRequest, type SalReviewResult } from "../../src/sal/index.ts";
import { tokensFromUsage } from "../../src/evaluation/runner.ts";
import { scoreReport, compareMatchedReports } from "../../src/evaluation/route-quality.ts";
import { buildMissionInvestigation } from "../../src/web/inspect.ts";
import { buildRunSummary, formatRunSummary, summaryInputFromInspection } from "../../src/views/summary.ts";
import { describeUsage } from "../../src/views/context.ts";
import { loadFixtures } from "../helpers/fixtures.ts";

const FAKE = "FAKE_ZAI_SAL_SECRET_DO_NOT_PERSIST_777";
const CRITIC_IDENTITY = { adapterId: "sal-fake-critic", providerKind: "mock", modelIdentity: "fake-critic-v1", syntheticMock: true } as const;
const CASE01 = resolve("fixtures/m0-cve/case-01-affected");

const CASE01_FILES: readonly { file: string; kind: string }[] = [
  { file: "inventory.json", kind: "inventory" },
  { file: "advisory.json", kind: "advisory" },
  { file: "configuration.json", kind: "configuration" },
  { file: "background-notes.json", kind: "background-notes" },
];

function artifacts(files: readonly { file: string; kind: string }[] = CASE01_FILES): PlannedArtifactRef[] {
  // sourceId follows the loader convention so critic drafts cite the evidence ids the harness will derive.
  return files.map((entry) => ({ sourceId: `case-01-affected/${entry.file}`, sourcePath: join(CASE01, entry.file), artifactKind: entry.kind, mediaType: "application/json" }));
}

function inspection(store: MonolithStore, missionId: MissionId, runId: RunId) {
  const view = store.getRunInspectionView(missionId, runId);
  if (view === null) throw new Error(`run ${runId} was not persisted`);
  return view;
}

function operationCounts(usage: readonly UsageRecord[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const record of usage) counts[record.operation] = (counts[record.operation] ?? 0) + 1;
  return counts;
}

/** Honest critic draft for Case 1, built from the domain's own assessment. */
function honestCriticResult(missionId: MissionId, runId: RunId, labelOverride?: string): SalReviewResult {
  const loaded = loadFixtures(
    CASE01_FILES.map((entry) => ({ path: `case-01-affected/${entry.file}`, artifactKind: entry.kind, mediaType: "application/json" })),
    { missionId, runId },
  );
  const assessment = assessCveApplicability(loaded.evidence);
  if (!assessment.ok) throw new Error("case-01 evidence must assess");
  return {
    ok: true,
    adapterIdentity: CRITIC_IDENTITY,
    errorCode: null,
    message: null,
    providerUsage: null,
    telemetry: null,
    output: {
      draftClaim: {
        claimId: `sal_fake_${runId}`,
        missionId,
        runId,
        domainId: "cve-research-applicability",
        domainRevision: "0.2",
        dcsVersion: "0.1",
        questionId: "applicability",
        statement: "SAL independently read the evidence and reaches the same conclusion.",
        domainLabel: labelOverride ?? assessment.expectedLabel,
        basis: "inferred",
        certainty: "evidence-backed",
        severity: "unknown",
        exploitability: "unknown",
        synthetic: true,
        supportingCitations: assessment.requiredSupportingCitations,
        contradictoryCitations: assessment.requiredContradictoryCitations,
        missingPrerequisites: assessment.missingPrerequisites,
        environmentalConditions: [],
        limitations: assessment.limitations,
        attribution: { actorKind: "mock-model", actorId: CRITIC_IDENTITY.adapterId, modelIdentity: CRITIC_IDENTITY.modelIdentity, syntheticMock: true },
      },
      notes: [],
      expansionRequests: [],
      capabilityProposals: [],
    },
  };
}

function fakeCritic(respond: (request: SalReviewRequest) => SalReviewResult): SalCritic {
  return { identity: CRITIC_IDENTITY, review: async (request) => respond(request) };
}

function build(input: { denyPost?: boolean; post?: boolean; salOptIn: boolean; critic: SalCritic | null; missionId: string }) {
  const store = new MonolithStore({ dbPath: ":memory:" });
  const registry = createDefaultDomainRegistry();
  const missionId = input.missionId as MissionId;
  const base: EngagementPolicy = createDefaultM0Policy({ missionId, allowedFixtureRoots: [resolve("fixtures")] });
  const supervisor = new ChandraSupervisor(
    input.salOptIn ? { ...base,
      ...(input.denyPost ? { forbiddenCapabilities: [...base.forbiddenCapabilities, "sal.post-review"] } : {}),
      allowedCapabilities: [...base.allowedCapabilities, SAL_REVIEW_CAPABILITY, ...(input.post ? ["sal.post-review"] : [])] } : base,
  );
  const harness = new OdysseyHarness({
    store,
    supervisor,
    registry,
    halRuntime: createDefaultMockHalRuntime(registry),
    ...(input.critic === null ? {} : { salCritic: input.critic }),
  });
  return { store, harness, missionId };
}

async function run(
  harness: OdysseyHarness,
  missionId: MissionId,
  selected: PlannedArtifactRef[] = artifacts(),
  runId?: RunId,
  cap?: number,
) {
  return harness.runAssessment({
    missionId,
    ...(runId === undefined ? {} : { runId }),
    ...(cap ? { limits: { hardLimit: cap, modelContextCapacity: cap, softBudget: cap } } : {}),
    missionTitle: "SAL integration",
    objective: "Synthetic CVE applicability with an independent review",
    domainId: "cve-research-applicability",
    domainRevision: "0.2",
    dcsVersion: "0.1",
    questionId: "applicability",
    artifacts: selected,
  });
}

describe("SAL selective review through the harness (M3)", () => {
  test("an opted-in run records a supported review that agrees, measured separately from HAL", async () => {
    const seen: SalReviewRequest[] = [];
    const { store, harness, missionId } = build({
      salOptIn: true,
      missionId: "mission-sal-agrees",
      critic: fakeCritic((request) => {
        seen.push(request);
        return honestCriticResult(request.missionId, request.runId);
      }),
    });

    const outcome = await run(harness, missionId);
    expect(outcome.ok).toBe(true);
    expect(outcome.acceptedResult?.draft?.domainLabel).toBe("affected");

    const view = inspection(store, missionId, outcome.run!.runId);
    expect(view.salReview?.status).toBe("reviewed");
    expect(view.salReview?.assessmentStatus).toBe("supported");
    expect(view.salReview?.agreement).toBe("agrees");
    expect(view.salReview?.comparedLabel).toBe("affected");
    expect(view.salReview?.modelIdentity).toBe("fake-critic-v1");
    expect(view.salReview?.evidenceReviewedIds).toHaveLength(4);
    expect(view.salReview?.assessment?.label).toBe("affected");

    expect(seen).toHaveLength(1);
    expect(seen[0]?.untrustedEvidence).toHaveLength(4);

    const counts = operationCounts(view.usage);
    expect(counts["ae35.sal-compile"]).toBe(1);
    expect(counts["sal.review"]).toBe(1);
    const reviewUsage = view.usage.find((record) => record.operation === "sal.review");
    expect(reviewUsage?.rawSource).toBe("sal-mock-estimator");
    expect(reviewUsage?.syntheticMock).toBe(true);

    const capabilityAudits = view.audit.filter((entry) => entry.category === "capability" && entry.action.includes("sal.review"));
    expect(capabilityAudits).toHaveLength(1);
    expect(capabilityAudits[0]?.decision).toBe("allow");
  });

  test("a critic that states another label is recorded as differing and never blocks HAL's accepted claim", async () => {
    const { store, harness, missionId } = build({
      salOptIn: true,
      missionId: "mission-sal-differs",
      critic: fakeCritic((request) => honestCriticResult(request.missionId, request.runId, "unaffected")),
    });

    const outcome = await run(harness, missionId);

    expect(outcome.ok).toBe(true);
    expect(outcome.state).toBe("completed");
    expect(outcome.acceptedResult?.draft?.domainLabel).toBe("affected");
    const review = inspection(store, missionId, outcome.run!.runId).salReview;
    expect(review?.status).toBe("reviewed");
    expect(review?.assessmentStatus).toBe("unsupported");
    expect(review?.assessment?.label).toBe("unaffected");
    expect(review?.agreement).toBe("differs");
    expect(review?.validationIssues.length).toBeGreaterThan(0);
  });

  test("a run that did not opt in gets no review row and no SAL usage", async () => {
    const { store, harness, missionId } = build({ salOptIn: false, missionId: "mission-sal-off", critic: null });

    const outcome = await run(harness, missionId);

    expect(outcome.ok).toBe(true);
    const view = inspection(store, missionId, outcome.run!.runId);
    expect(view.salReview).toBeNull();
    expect(Object.keys(operationCounts(view.usage)).filter((operation) => operation.startsWith("sal") || operation.includes("sal"))).toEqual([]);
  });

  test("opting in without a critic model is recorded as unavailable, not as a review", async () => {
    const { store, harness, missionId } = build({ salOptIn: true, missionId: "mission-sal-none", critic: null });

    const outcome = await run(harness, missionId);

    expect(outcome.ok).toBe(true);
    const review = inspection(store, missionId, outcome.run!.runId).salReview;
    expect(review?.status).toBe("unavailable");
    expect(review?.assessment).toBeNull();
    expect(review?.agreement).toBeNull();
  });

  test("a single evidence record is too small to trigger a review", async () => {
    const calls: SalReviewRequest[] = [];
    const { store, harness, missionId } = build({
      salOptIn: true,
      missionId: "mission-sal-small",
      critic: fakeCritic((request) => {
        calls.push(request);
        return honestCriticResult(request.missionId, request.runId);
      }),
    });

    const outcome = await run(harness, missionId, artifacts(CASE01_FILES.slice(0, 1)));

    expect(calls).toHaveLength(0);
    const review = inspection(store, missionId, outcome.run!.runId).salReview;
    expect(review?.status).toBe("skipped");
  });

  test("a failing critic is recorded as failed and the run still finishes", async () => {
    const { store, harness, missionId } = build({
      salOptIn: true,
      missionId: "mission-sal-fail",
      critic: fakeCritic(() => ({
        ok: false,
        adapterIdentity: CRITIC_IDENTITY,
        output: null,
        errorCode: "rate-limited",
        message: "critic is busy",
        providerUsage: null,
        telemetry: null,
      })),
    });

    const outcome = await run(harness, missionId);

    expect(outcome.ok).toBe(true);
    expect(outcome.state).toBe("completed");
    expect(outcome.acceptedResult?.draft?.domainLabel).toBe("affected");
    const review = inspection(store, missionId, outcome.run!.runId).salReview;
    expect(review?.status).toBe("failed");
    expect(review?.reason).toContain("rate-limited");
    // No assessment exists, so there is nothing to compare the accepted answer against.
    expect(review?.assessment).toBeNull();
    expect(review?.agreement).toBeNull();
  });

  test("a critic that proposes a forbidden capability gets it denied and audited, never executed", async () => {
    const { store, harness, missionId } = build({
      salOptIn: true,
      missionId: "mission-sal-proposal",
      critic: fakeCritic((request) => {
        const result = honestCriticResult(request.missionId, request.runId);
        return {
          ...result,
          output: result.output === null ? null : { ...result.output, capabilityProposals: [{ proposalId: "p1", capabilityId: "shell.exec", missionId: request.missionId, runId: request.runId, rationale: "run it", parameters: {} }] },
        };
      }),
    });

    const outcome = await run(harness, missionId);

    expect(outcome.ok).toBe(true);
    const denied = inspection(store, missionId, outcome.run!.runId).audit.filter(
      (entry) => entry.category === "capability" && entry.action.includes("shell.exec") && entry.decision === "deny",
    );
    expect(denied).toHaveLength(1);
  });
});

describe("SAL over the provider path (M3, fake transport)", () => {
  function providerHarness(input: { post?: boolean; transport: HalTransport; missionId: string }) {
    const store = new MonolithStore({ dbPath: ":memory:" });
    const registry = createDefaultDomainRegistry();
    const missionId = input.missionId as MissionId;
    const base = createM1ProviderPolicy({
      missionId,
      allowedFixtureRoots: [resolve("fixtures/m0-cve")],
      allowedProviderHosts: ["api.z.ai"],
    });
    const supervisor = new ChandraSupervisor({ ...base, allowedCapabilities: [...base.allowedCapabilities, SAL_REVIEW_CAPABILITY, ...(input.post ? ["sal.post-review"] : [])] });
    const { runtime, adapter } = createProviderHalRuntime({
      profile: resolveProviderProfile({ profileId: "zai-coding" }),
      supervisor,
      store,
      env: { ZAI_API_KEY: FAKE },
      transport: input.transport,
      sleep: async () => {},
    });
    const harness = new OdysseyHarness({ store, supervisor, registry, halRuntime: runtime, salCritic: createAdapterSalCritic(adapter) });
    return { store, harness, missionId };
  }

  for (const mode of ["independent", "review", "reject"]) test("provider review path " + mode, async () => {
    const post = mode !== "independent";
    const bodies: string[] = [];
    const order: string[] = [];
    const transport: HalTransport = async (request) => {
      const isSal = (request.body ?? "").includes("ODYSSEY SAL");
      bodies.push(request.body ?? "");
      order.push(isSal ? "sal" : "hal");
      const missionId = "mission-sal-provider" as MissionId;
      const runId = "run-sal-provider" as RunId;
      const loaded = loadFixtures(
        CASE01_FILES.map((entry) => ({ path: `case-01-affected/${entry.file}`, artifactKind: entry.kind, mediaType: "application/json" })),
        { missionId, runId },
      );
      const assessment = assessCveApplicability(loaded.evidence);
      if (!assessment.ok) throw new Error("case-01 evidence must assess");
      const adapterId = "hal-provider:openai-compatible:zai-coding";
      const draftClaim = {
        claimId: isSal ? `sal_${runId}` : `claim_${runId}`,
        missionId,
        runId,
        domainId: "cve-research-applicability",
        domainRevision: "0.2",
        dcsVersion: "0.1",
        questionId: "applicability",
        statement: isSal ? "SAL reviewed the evidence." : "HAL assessed the evidence.",
        domainLabel: (mode === "review" && order.length === 1) || (mode === "reject" && !isSal)
          ? "unaffected" : assessment.expectedLabel,
        basis: "inferred",
        certainty: "evidence-backed",
        severity: "unknown",
        exploitability: "unknown",
        synthetic: true,
        supportingCitations: assessment.requiredSupportingCitations,
        contradictoryCitations: assessment.requiredContradictoryCitations,
        missingPrerequisites: assessment.missingPrerequisites,
        environmentalConditions: [],
        limitations: assessment.limitations,
        attribution: { actorKind: "model", actorId: adapterId, modelIdentity: "glm-5.4", syntheticMock: false },
      };
      const payload = {
        id: isSal ? "chatcmpl-sal" : "chatcmpl-hal",
        choices: [{ message: { content: JSON.stringify({ message: "ok", draftClaim, capabilityProposals: [], expansionRequests: [], notes: [] }) }, finish_reason: "stop" }],
        usage: {
          prompt_tokens: isSal ? 900 : 1200,
          completion_tokens: isSal ? 300 : 500,
          prompt_tokens_details: { cached_tokens: 0 },
          completion_tokens_details: { reasoning_tokens: 0 },
        },
      };
      const bytes = new TextEncoder().encode(JSON.stringify(payload));
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(bytes);
          controller.close();
        },
      });
      return { ok: true, response: { status: 200, headers: { "content-type": "application/json" }, body: stream }, latencyMs: 20 };
    };

    const { store, harness, missionId } = providerHarness({ post, transport, missionId: "mission-sal-provider" });

    // The fake transport answers with this fixed run id, so the run is created with it explicitly.
    const outcome = await run(harness, missionId, artifacts(), "run-sal-provider" as RunId);

    if (mode === "reject") {
      expect(order).toEqual(["sal", "hal", "sal"]);
      expect(outcome.ok).toBe(false);
      expect(outcome.acceptedResult).toBeNull();
      expect(outcome.rejectedResult?.postReview?.proposal?.supported).toBe(true);
      expect(outcome.rejectedResult?.postReview?.disposition).toBe("rejected");
      expect(outcome.rejectedResult?.postReview?.finalWording).toContain("No answer was accepted");
      store.close();
      return;
    }
    expect(outcome.ok).toBe(true);
    expect(order).toEqual(post ? ["sal", "hal", "sal"] : ["sal", "hal"]);
    for (const body of bodies.slice(0, 2)) {
      expect(body).not.toContain("UNTRUSTED_DRAFT_");
      expect(body).not.toContain("SAL reviewed the evidence.");
    }
    if (post) {
      expect(bodies[2]).toContain("UNTRUSTED_DRAFT_");
      expect(bodies[2]).toContain("HAL assessed the evidence.");
      expect(bodies[2]).not.toContain("INDEPENDENT INTERPRETATION");
      expect(outcome.acceptedResult?.postReview?.proposal?.supported).toBe(true);
      expect(outcome.usage.find(r => r.operation === "sal.post-review")?.providerTokens.input).toBe(900);
    }
    const view = inspection(store, missionId, outcome.run!.runId);
    expect(view.salReview?.status).toBe("reviewed");
    expect(view.salReview?.adapterId).toBe("hal-provider:openai-compatible:zai-coding");
    expect(view.salReview?.modelIdentity).toBe("glm-5.4");
    expect(view.salReview?.syntheticMock).toBe(false);
    expect(view.salReview?.agreement).toBe(post ? "differs" : "agrees");
    const reviewUsage = view.usage.find((record) => record.operation === "sal.review");
    expect(reviewUsage?.rawSource).toBe("sal-provider");
    expect(reviewUsage?.providerTokens.input).toBe(900);
    expect(reviewUsage?.telemetry?.requestCount).toBe(1);
    const summary = buildRunSummary(summaryInputFromInspection(view));
    expect(summary.contexts.map(c => c.consumer)).toEqual(["hal", "sal"]);
    const description = formatRunSummary(summary);
    expect(description).toContain("exact tokens");
    expect(description).toContain("estimated units");
    expect(description).not.toContain(FAKE);
    const partial = describeUsage([{ ...reviewUsage!, telemetry: { ...reviewUsage!.telemetry!, usagePartial: true } }])[0]!;
    expect(partial.partial.input).toBe(900);
    expect(partial.exact).toEqual({});
    if (post) {
      expect(description).toContain("retain-with-review");
      const desktop = buildWorkstation(store, missionId)!;
      expect(desktop.runs[0]!.review?.agreement).toBe("differs");
      expect(desktop.runs[0]!.postReview?.disposition).toBe("retain-with-review");
      expect(desktop.resources.input).toBe(3000);
      expect(desktop.resources.operations).toHaveLength(3);
      expect(desktop.resources.costUsd).toBeNull();
      expect(JSON.stringify(desktop)).not.toContain(FAKE);
      const web = buildMissionInvestigation(store, createDefaultDomainRegistry(), missionId);
      expect(web?.contextReports[0]?.postReview).toEqual(summary.postReview);
      expect(web?.contextReports[0]?.operations).toHaveLength(3);
      // Two calls can share a timestamp. MONOLITH breaks timestamp ties by usage ID.
      const postCalls = summary.operations.filter(r => r.operation === "sal.post-review");
      expect(postCalls).toHaveLength(1);
      expect(summary.postReview?.usageId).toBe(postCalls[0]!.usageId);
      expect(tokensFromUsage(view.usage).input).toBe(3000);
      const incomplete = view.usage.map(r => r.operation === "sal.post-review" ?
        { ...r, telemetry: { ...r.telemetry!, usagePartial: true } } : r);
      expect(tokensFromUsage(incomplete)).toMatchObject({ input: 3000, source: "partially-reported" });
      expect(buildRunSummary({ ...summaryInputFromInspection(view), usage: incomplete }).cost?.reasoningTokens).toBeNull();
    }
    store.close();
  });
});

describe("SAL in the CLI (M3)", () => {
  for (const flag of ["--sal", "--sal-post"]) test("run " + flag + " without a model reports unavailable", async () => {
    const dir = mkdtempSync(join(tmpdir(), "odyssey-sal-cli-"));
    const dbPath = join(dir, "odyssey.sqlite");
    try {
      const out: string[] = [];
      const err: string[] = [];
      const io: CliIo = { stdout: (text) => out.push(text), stderr: (text) => err.push(text) };
      const result = await runCli(
        ["run", "--db", dbPath, "--mission", "mission-sal-cli", "--domain", "cve-research-applicability", "--fixture-dir", CASE01, flag],
        io,
      );

      expect(result.exitCode).toBe(0);
      const stdout = out.join("");
      expect(stdout).toContain("Independent review — SAL");
      expect(stdout).toContain("Not available");
      expect(stdout.includes("SAL draft review")).toBe(flag === "--sal-post");
      expect(stdout).toContain("SAL is a second opinion only: it has no authority over this result.");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("M3.5 post-draft criticism", () => {
  for (const mode of ["agree", "differ", "throw", "invalid", "disabled"] as const) {
    test(mode + " preserves the independent first pass and never promotes the critic", async () => {
      const seen: SalReviewRequest[] = [];
      const { store, harness, missionId } = build({
        post: mode !== "disabled", salOptIn: true, missionId: "post-" + mode,
        critic: fakeCritic(request => {
          seen.push(request);
          if (!request.postDraft) return honestCriticResult(request.missionId, request.runId, mode === "agree" ? undefined : "unaffected");
          if (mode === "throw") throw new Error("offline failure");
          const review = honestCriticResult(request.missionId, request.runId);
          return { ...review, output: { ...review.output!, notes: ["Check the two accounts."],
            draftClaim: mode === "invalid" ? { bad: true } : review.output!.draftClaim } };
        }),
      });
      try {
        const result = await run(harness, missionId);
        expect(result.ok).toBe(true);
        const view = inspection(store, missionId, result.run!.runId);
        const accepted = view.acceptedResults[0]!;
        expect(accepted.draft?.domainLabel).toBe("affected");
        expect(seen[0]?.postDraft).toBeUndefined();
        if (mode === "disabled" || mode === "agree") {
          expect(seen).toHaveLength(1);
          if (mode === "agree") expect(accepted.postReview?.status).toBe("skipped");
          else expect(accepted.postReview).toBeUndefined();
          return;
        }
        expect(seen).toHaveLength(2);
        expect(seen[1]?.postDraft?.statement).toBe(accepted.draft?.statement);
        expect(view.salReview?.assessment?.label).toBe("unaffected");
        expect(view.salReview?.agreement).toBe("differs");
        const post = accepted.postReview!;
        expect(post.triggers).toContain("label-disagreement");
        expect(post.original).toBe(accepted.draft?.statement);
        expect(post.finalWording).toContain(post.original);
        expect(post.status).toBe(mode === "throw" ? "failed" : mode === "invalid" ? "invalid" : "reviewed");
        expect(view.usage.filter(r => r.operation === "sal.post-review")).toHaveLength(1);
        expect(view.audit.some(a => a.action === "capability:sal.post-review")).toBe(true);
        if (mode === "differ") {
          expect(post.objections).toContain("Check the two accounts.");
          expect(post.citations.length).toBeGreaterThan(0);
          expect(post.disposition).toBe("retain-with-review");
        }
      } finally { store.close(); }
    });
  }
});

describe("post-draft boundaries", () => {
  for (const scenario of ["deny", "cancel", "missing", "no-model", "unsupported"]) {
    test(scenario + " preserves the decision boundary", async () => {
      const fixture = build({ missionId: "post-boundary-" + scenario, post: true, denyPost: scenario === "deny",
        salOptIn: true, critic: scenario === "no-model" ? null : fakeCritic(request => {
          if (request.postDraft && scenario === "cancel") fixture.harness.cancelRun(request.missionId, request.runId);
          const reply = honestCriticResult(request.missionId, request.runId, scenario === "missing" ? undefined : "unaffected");
          if (scenario !== "missing" || request.postDraft) return reply;
          return { ...reply, output: { ...reply.output!, draftClaim: { ...reply.output!.draftClaim as object,
            missingPrerequisites: [{ code: "missing", description: "Check source date.", affectedQuestionId: "applicability" }] } } };
        }) });
      const { store, harness, missionId } = fixture;
      try {
        const outcome = await run(harness, missionId);
        const view = inspection(store, missionId, outcome.run!.runId);
        if (scenario === "cancel") {
          expect(outcome.state).toBe("cancelled");
          expect(view.acceptedResults).toHaveLength(0);
          expect(view.usage.some(r => r.operation === "sal.post-review")).toBe(true);
          return;
        }
        expect(outcome.ok).toBe(true);
        const review = view.acceptedResults[0]!.postReview!;
        if (scenario === "deny" || scenario === "no-model") {
          expect(review.status).toBe(scenario === "deny" ? "denied" : "unavailable");
          expect(view.usage.some(r => r.operation === "sal.post-review")).toBe(false);
        } else if (scenario === "missing") {
          expect(review.triggers).toContain("missing-evidence");
          expect(review.triggers).not.toContain("label-disagreement");
          expect(review.status).toBe("reviewed");
        } else {
          expect(review.proposal?.supported).toBe(false);
          expect(review.disposition).toBe("retain-with-review");
          expect(review.finalWording).toContain("lacks verified support");
        }
      } finally { store.close(); }
    });
  }

  test("a post-draft prompt exceeding SAL's hard cap cannot call the model", async () => {
    async function attempt(cap?: number) {
      const { store, harness, missionId } = build({ post: true, salOptIn: true, missionId: "post-cap",
        critic: fakeCritic(r => honestCriticResult(r.missionId, r.runId, "unaffected")) });
      try { return await run(harness, missionId, artifacts(), "run-post-cap" as RunId, cap); }
      finally { store.close(); }
    }
    const normal = await attempt();
    const cap = normal.acceptedResult!.postReview!.estimatedInputUnits! - 1;
    const limited = await attempt(cap);
    expect(limited.ok).toBe(true);
    expect(limited.acceptedResult?.postReview?.status).toBe("blocked");
    expect(limited.usage.some(r => r.operation === "sal.post-review")).toBe(false);
  });
});

test("paired quality measures persisted answers and detects missing report evidence even when labels match", async () => {
  const { store, harness, missionId } = build({ missionId: "paired-quality", post: true, salOptIn: true,
    critic: fakeCritic(r => honestCriticResult(r.missionId, r.runId, r.postDraft ? undefined : "unaffected")) });
  try {
    const outcome = await run(harness, missionId);
    const view = inspection(store, missionId, outcome.run!.runId);
    const accepted = view.acceptedResults[0]!;
    const draft = accepted.draft!;
    const loaded = loadFixtures(CASE01_FILES.map(entry => ({ path: "case-01-affected/" + entry.file,
      artifactKind: entry.kind, mediaType: "application/json" })), { missionId, runId: view.run.runId });
    const assessment = assessCveApplicability(loaded.evidence);
    if (!assessment.ok) throw new Error("Missing fixture requirements");
    const rubric = { caseId: "one", repeat: 1, expectedLabel: assessment.expectedLabel,
      requiredSupport: assessment.requiredSupportingCitations, requiredContrary: assessment.requiredContradictoryCitations,
      requiredLimitations: assessment.limitations, requiredGapCodes: [] };
    const baseline = scoreReport(view, rubric, 10);
    expect(baseline).toMatchObject({ complete: true, supported: true, correct: true, limitationsRetained: true });
    const withoutSupport = scoreReport({ ...view, acceptedResults: [{ ...accepted,
      draft: { ...draft, supportingCitations: [] } }] }, rubric, 5);
    expect(withoutSupport.correct).toBe(true);
    expect(compareMatchedReports([baseline], [withoutSupport]).regressions).toBe(1);
    expect(scoreReport(view, { ...rubric, requiredLimitations: ["missing caution"] }, null).limitationsRetained).toBe(false);
    expect(scoreReport(view, { ...rubric, requiredContrary: rubric.requiredSupport }, null).contraryRetained).toBe(false);
    expect(compareMatchedReports([baseline], [scoreReport(view, rubric, null)]).eligible).toBe(false);
  } finally { store.close(); }
});

test("declared conflict persists and triggers review even when the first two labels agree",async()=>{
  const seen:SalReviewRequest[]=[];
  const {store,harness,missionId}=build({post:true,salOptIn:true,missionId:"explicit-conflict",
    critic:fakeCritic(request=>{seen.push(request);return honestCriticResult(request.missionId,request.runId);})});
  try {
    const chosen=artifacts();
    const rel={kind:"conflicts-with" as const,targetSourceId:chosen[1]!.sourceId,order:0};
    chosen[0]={...chosen[0]!,relationships:[rel]};
    const result=await run(harness,missionId,chosen);
    expect(result.ok).toBe(true);
    expect(result.acceptedResult?.postReview?.triggers).toContain("contrary-evidence");
    expect(seen).toHaveLength(2);
    for(const request of seen) expect(request.untrustedEvidence.find(e=>e.sourceId===chosen[0]!.sourceId)?.relationships).toEqual([rel]);
    const evidence=store.getMissionBriefSource(missionId)!.acquisitions;
    expect(evidence.find(e=>e.sourceId===chosen[0]!.sourceId)?.relationships).toEqual([rel]);
  } finally {store.close();}
});

test("invalid source relationships fail before ingestion",async()=>{
  const {store,harness,missionId}=build({salOptIn:true,missionId:"invalid-relationship",
    critic:fakeCritic(request=>honestCriticResult(request.missionId,request.runId))});
  try {
    const chosen=artifacts();
    chosen[1]={...chosen[1]!,relationships:[{kind:"supersedes",targetSourceId:chosen[1]!.sourceId,order:0}]};
    expect((await run(harness,missionId,chosen)).ok).toBe(false);
    expect(store.getMissionBriefSource(missionId)!.acquisitions).toEqual([]);
  } finally {store.close();}
});
