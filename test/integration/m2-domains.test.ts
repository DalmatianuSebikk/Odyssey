/**
 * M2 domain-generalization integration tests.
 *
 * The phishing domain must run through the SAME shared architecture as the CVE
 * domain (CHANDRA gated reads, MONOLITH persistence, AE-35 compilation, HAL mock,
 * 5-stage claim validation, operator views). Strictly offline: no URL is visited,
 * no real model is called, no real key is read.
 */

import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { IsoTimestamp, MissionId, PlannedArtifactRef } from "../../src/contracts/index.ts";
import { ChandraSupervisor, createDefaultM0Policy } from "../../src/chandra/index.ts";
import {
  CVE_DCS_VERSION,
  CVE_DOMAIN_ID,
  CVE_DOMAIN_REVISION,
  PHISHING_DCS_VERSION,
  PHISHING_DOMAIN_ID,
  PHISHING_DOMAIN_REVISION,
  CODE_REVIEW_DCS_VERSION,
  CODE_REVIEW_DOMAIN_ID,
  CODE_REVIEW_DOMAIN_REVISION,
  createDefaultDomainRegistry,
} from "../../src/discovery/index.ts";
import { OdysseyHarness, createDefaultMockHalRuntime } from "../../src/harness/index.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { buildMissionGraph, formatMissionGraph } from "../../src/views/index.ts";

const PHISHING_ROOT = resolve("fixtures/m2-phishing");
const CVE_ROOT = resolve("fixtures/m0-cve");
const CLI_ENTRY = resolve("src/cli/index.ts");

function createHarness(missionId: string) {
  const store = new MonolithStore({ dbPath: ":memory:" });
  const supervisor = new ChandraSupervisor(
    createDefaultM0Policy({ missionId, allowedFixtureRoots: [resolve("fixtures")] }),
  );
  const registry = createDefaultDomainRegistry();
  const halRuntime = createDefaultMockHalRuntime(registry);
  let current = Date.parse("2026-12-12T12:00:00Z");
  const now = (): IsoTimestamp => {
    const iso = new Date(current).toISOString() as IsoTimestamp;
    current += 1000;
    return iso;
  };
  const harness = new OdysseyHarness({ store, supervisor, registry, halRuntime, now });
  return { store, harness, registry, missionId: missionId as MissionId };
}

function phishingArtifact(
  caseName: string,
  file: string,
  artifactKind: string,
  mediaType = "application/json",
): PlannedArtifactRef {
  return { sourceId: file, sourcePath: join(PHISHING_ROOT, caseName, file), artifactKind, mediaType };
}

function runPhishing(
  harness: OdysseyHarness,
  missionId: MissionId,
  questionId: "impersonation" | "collection-intent",
  artifacts: readonly PlannedArtifactRef[],
) {
  return harness.runAssessment({
    missionId,
    objective: "M2 integration test (offline synthetic captures)",
    domainId: PHISHING_DOMAIN_ID,
    domainRevision: PHISHING_DOMAIN_REVISION,
    dcsVersion: PHISHING_DCS_VERSION,
    questionId,
    artifacts,
  });
}

function inspection(store: MonolithStore, missionId: MissionId, runId: string) {
  const view = store.getRunInspectionView(missionId, runId as never);
  if (view === null) throw new Error(`run ${runId} was not persisted`);
  return view;
}

/** "<source file> <locator>" keys for every supporting citation of an accepted claim. */
function supportingCitationKeys(store: MonolithStore, missionId: MissionId, runId: string): string[] {
  const view = inspection(store, missionId, runId);
  const sources = new Map(view.evidence.map((record) => [record.evidenceId, record.provenance.sourceId]));
  return (view.acceptedResults.at(-1)?.draft?.supportingCitations ?? [])
    .map((citation) => `${sources.get(citation.evidenceId) ?? citation.evidenceId} ${citation.locator}`)
    .sort();
}

function runCli(args: readonly string[]) {
  const result = Bun.spawnSync({
    cmd: ["bun", "run", CLI_ENTRY, ...args],
    cwd: process.cwd(),
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    exitCode: result.exitCode,
    stdout: new TextDecoder().decode(result.stdout),
    stderr: new TextDecoder().decode(result.stderr),
  };
}

function withTempDb(run: (dbPath: string) => void): void {
  const workDir = mkdtempSync(join(tmpdir(), "odyssey-m2-cli-"));
  try {
    run(join(workDir, "odyssey.sqlite"));
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

describe("M2: a second domain runs through the shared architecture", () => {
  test("phishing impersonation mission completes offline with exact citations", async () => {
    const { store, harness, missionId } = createHarness("mission-m2-phishing");
    const outcome = await runPhishing(harness, missionId, "impersonation", [
      phishingArtifact("case-01-impersonation", "page.json", "page"),
      phishingArtifact("case-01-impersonation", "brand-reference.json", "brand-reference"),
    ]);

    expect(outcome.ok).toBe(true);
    expect(outcome.state).toBe("completed");
    const result = outcome.acceptedResult;
    expect(result?.syntheticMock).toBe(true);
    expect(result?.draft?.domainLabel).toBe("supported-suspicion");
    expect(result?.draft?.severity).toBe("unknown");
    expect(result?.draft?.exploitability).toBe("unknown");
    expect(supportingCitationKeys(store, missionId, outcome.run!.runId)).toEqual([
      "brand-reference.json /brand",
      "brand-reference.json /legitimateHosts",
      "page.json /brandMentions/0",
      "page.json /url",
    ]);

    // Every artifact read was explicitly authorized, and only offline capabilities were used.
    const view = inspection(store, missionId, outcome.run!.runId);
    const accessAudits = view.audit.filter((entry) => entry.category === "access");
    expect(accessAudits.length).toBeGreaterThanOrEqual(2);
    expect(accessAudits.every((entry) => entry.decision === "allow")).toBe(true);
    expect(view.audit.some((entry) => entry.action.includes("url.visit"))).toBe(false);
    expect(view.usage.every((record) => record.syntheticMock)).toBe(true);
  });

  test("an unsupported modality is recorded as uninterpreted, never substituted or dropped silently", async () => {
    const { store, harness, missionId } = createHarness("mission-m2-screenshot");
    const outcome = await runPhishing(harness, missionId, "impersonation", [
      phishingArtifact("case-09-mismatched-screenshot", "page.json", "page"),
      phishingArtifact("case-09-mismatched-screenshot", "brand-reference.json", "brand-reference"),
      phishingArtifact("case-09-mismatched-screenshot", "screenshot-page.png", "screenshot", "image/png"),
      phishingArtifact("case-09-mismatched-screenshot", "screenshot-orphan.png", "screenshot", "image/png"),
    ]);

    expect(outcome.ok).toBe(true);
    expect(outcome.state).toBe("completed");
    expect(outcome.acceptedResult?.draft?.domainLabel).toBe("supported-suspicion");

    const view = inspection(store, missionId, outcome.run!.runId);
    expect(view.evidence.map((record) => record.artifactKind).sort()).toEqual(["brand-reference", "page"]);
    expect(view.unsupportedRepresentations.map((record) => record.sourceId).sort()).toEqual([
      "screenshot-orphan.png",
      "screenshot-page.png",
    ]);
    expect(
      view.unsupportedRepresentations.every(
        (record) => record.mediaType === "image/png" && record.requiredByQuestion === false,
      ),
    ).toBe(true);

    const limitations = outcome.acceptedResult!.draft!.limitations as readonly string[];
    expect(
      limitations.some((line) =>
        line.includes('Screenshot "screenshot-page.png" (image/png) could not be interpreted'),
      ),
    ).toBe(true);
    expect(
      limitations.some((line) =>
        line.includes(
          'Page "page-acme-with-screenshot" references screenshot "screenshot-page", which was supplied but not interpreted',
        ),
      ),
    ).toBe(true);
  });

  test("a malformed artifact fails the run instead of producing an answer", async () => {
    const { harness, missionId } = createHarness("mission-m2-malformed");
    const outcome = await runPhishing(harness, missionId, "impersonation", [
      phishingArtifact("case-13-malformed", "page-broken.json", "page"),
      phishingArtifact("case-02-benign-login", "brand-reference.json", "brand-reference"),
    ]);

    expect(outcome.ok).toBe(false);
    expect(outcome.state).toBe("failed");
    expect(outcome.acceptedResult).toBeNull();
    expect(outcome.failure).not.toBeNull();
  });

  test("question pins are domain-specific: a CVE question on the phishing domain is unsupported", async () => {
    const { harness, missionId } = createHarness("mission-m2-pin");
    const outcome = await harness.runAssessment({
      missionId,
      objective: "M2 cross-domain pin test",
      domainId: PHISHING_DOMAIN_ID,
      domainRevision: PHISHING_DOMAIN_REVISION,
      dcsVersion: PHISHING_DCS_VERSION,
      questionId: "applicability",
      artifacts: [phishingArtifact("case-01-impersonation", "page.json", "page")],
    });

    expect(outcome.ok).toBe(false);
    expect(outcome.acceptedResult).toBeNull();
    expect(JSON.stringify(outcome.failure)).toContain("unsupported-question");
  });

  test("one mission can hold runs from different domains and the graph shows both answers", async () => {
    const { store, harness, missionId, registry } = createHarness("mission-m2-mixed");
    const phishing = await runPhishing(harness, missionId, "impersonation", [
      phishingArtifact("case-01-impersonation", "page.json", "page"),
      phishingArtifact("case-01-impersonation", "brand-reference.json", "brand-reference"),
    ]);
    const cve = await harness.runAssessment({
      missionId,
      objective: "M2 cross-domain mission",
      domainId: CVE_DOMAIN_ID,
      domainRevision: CVE_DOMAIN_REVISION,
      dcsVersion: CVE_DCS_VERSION,
      questionId: "applicability",
      artifacts: [
        {
          sourceId: "inventory.json",
          sourcePath: join(CVE_ROOT, "case-01-affected", "inventory.json"),
          artifactKind: "inventory",
          mediaType: "application/json",
        },
        {
          sourceId: "advisory.json",
          sourcePath: join(CVE_ROOT, "case-01-affected", "advisory.json"),
          artifactKind: "advisory",
          mediaType: "application/json",
        },
        {
          sourceId: "configuration.json",
          sourcePath: join(CVE_ROOT, "case-01-affected", "configuration.json"),
          artifactKind: "configuration",
          mediaType: "application/json",
        },
      ],
    });
    expect(phishing.ok && cve.ok).toBe(true);

    const graph = buildMissionGraph({
      title: "mixed",
      objective: "M2 cross-domain mission",
      runs: store
        .listRuns(missionId)
        .map((run) => ({ view: inspection(store, missionId, run.runId), domain: registry.get(run.pinned.domainId) })),
    });
    const claims = graph.nodes.filter((node) => node.type === "claim").map((node) => node.label).sort();
    expect(claims).toEqual(["affected", "supported-suspicion"]);
    const text = formatMissionGraph(graph).join("\n");
    expect(text).toContain("cve-research-applicability");
    expect(text).toContain("phishing-website-analysis");
    expect(text.includes("sha256:")).toBe(false);
  });
});

describe("M2: CLI exposes the second domain (fresh process, offline)", () => {
  test("domains lists both domains", () => {
    const out = runCli(["domains"]);
    expect(out.exitCode).toBe(0);
    expect(out.stdout).toContain("cve-research-applicability@0.2");
    expect(out.stdout).toContain("phishing-website-analysis@0.1");
  });

  test("run prints a clean summary; inspect and graph read the same persisted run", () => {
    withTempDb((dbPath) => {
      const run = runCli([
        "run",
        "--db",
        dbPath,
        "--mission",
        "mission-m2-cli",
        "--domain",
        "phishing-website-analysis",
        "--question",
        "impersonation",
        "--fixture-dir",
        join(PHISHING_ROOT, "case-01-impersonation"),
      ]);
      expect(run.exitCode).toBe(0);
      expect(run.stdout).toContain("State:    completed — Finished.");
      expect(run.stdout).toContain("SUPPORTED-SUSPICION");
      expect(run.stdout).toContain("page.json › Url");
      expect(run.stdout).toContain("Source: Synthetic mock — NOT a real model's judgement");
      expect(run.stdout.includes("sha256:")).toBe(false);
      const runId = /Run:\s+(run_[0-9a-f]+)/.exec(run.stdout)?.[1];
      expect(runId).toBeDefined();

      const inspect = runCli(["inspect", "--db", dbPath, "--mission", "mission-m2-cli", "--run", runId!]);
      expect(inspect.exitCode).toBe(0);
      expect(inspect.stdout).toContain("SUPPORTED-SUSPICION");

      const graph = runCli(["graph", "--db", dbPath, "--mission", "mission-m2-cli", "--json"]);
      expect(graph.exitCode).toBe(0);
      const parsed = JSON.parse(graph.stdout) as { nodes: { type: string }[] };
      const types = parsed.nodes.map((node) => node.type);
      expect(types).toContain("claim");
      expect(types).toContain("artifact");
      expect(types).toContain("run");
    });
  });

  test("graph marks PNG screenshots as uninterpreted", () => {
    withTempDb((dbPath) => {
      const run = runCli([
        "run",
        "--db",
        dbPath,
        "--mission",
        "mission-m2-cli-shot",
        "--domain",
        "phishing-website-analysis",
        "--question",
        "impersonation",
        "--fixture-dir",
        join(PHISHING_ROOT, "case-09-mismatched-screenshot"),
      ]);
      expect(run.exitCode).toBe(0);
      const graph = runCli(["graph", "--db", dbPath, "--mission", "mission-m2-cli-shot", "--json"]);
      const parsed = JSON.parse(graph.stdout) as { nodes: { type: string; summary: string }[] };
      const uninterpreted = parsed.nodes.filter((node) => node.type === "uninterpreted");
      expect(uninterpreted.length).toBe(2);
      expect(uninterpreted.every((node) => node.summary.includes("Could not be interpreted and was not used"))).toBe(true);
    });
  });

  test("an artifact outside the allow-list is denied before anything is read", () => {
    withTempDb((dbPath) => {
      const run = runCli([
        "run",
        "--db",
        dbPath,
        "--mission",
        "mission-m2-cli-denied",
        "--domain",
        "phishing-website-analysis",
        "--question",
        "impersonation",
        "--artifact",
        `page:${join(PHISHING_ROOT, "case-01-impersonation", "page.json")}`,
        "--allow-root",
        join(PHISHING_ROOT, "case-02-benign-login"),
      ]);
      expect(run.exitCode).not.toBe(0);
      expect(run.stdout).toContain("failed");
    });
  });
});

const CODE_REVIEW_ROOT = resolve("fixtures/m2-code-review");

function codeReviewArtifact(
  caseName: string,
  file: string,
  artifactKind: "review-contract" | "source-file",
  mediaType: string,
): PlannedArtifactRef {
  return { sourceId: file, sourcePath: join(CODE_REVIEW_ROOT, caseName, file), artifactKind, mediaType };
}

function runCodeReview(harness: OdysseyHarness, missionId: MissionId, artifacts: readonly PlannedArtifactRef[]) {
  return harness.runAssessment({
    missionId,
    objective: "M2 integration test (offline synthetic source review)",
    domainId: CODE_REVIEW_DOMAIN_ID,
    domainRevision: CODE_REVIEW_DOMAIN_REVISION,
    dcsVersion: CODE_REVIEW_DCS_VERSION,
    questionId: "trust-boundary-path",
    artifacts,
  });
}

describe("M2: a third domain (source-code review) reuses the same architecture", () => {
  test("an unguarded path is accepted with exact line citations and no execution capability", async () => {
    const { store, harness, missionId } = createHarness("mission-m2-code-review");
    const outcome = await runCodeReview(harness, missionId, [
      codeReviewArtifact("case-01-unguarded", "review-contract.json", "review-contract", "application/json"),
      codeReviewArtifact("case-01-unguarded", "source-file-app.py", "source-file", "text/x-python"),
    ]);

    expect(outcome.ok).toBe(true);
    expect(outcome.state).toBe("completed");
    const result = outcome.acceptedResult;
    expect(result?.draft?.domainLabel).toBe("unguarded-path");
    expect(result?.draft?.certainty).toBe("heuristic");
    expect(supportingCitationKeys(store, missionId, outcome.run!.runId)).toEqual([
      "review-contract.json L11-L13",
      "review-contract.json L14-L16",
      "review-contract.json L6-L10",
      "source-file-app.py L4",
      "source-file-app.py L5",
    ]);

    const view = inspection(store, missionId, outcome.run!.runId);
    const accessAudits = view.audit.filter((entry) => entry.category === "access");
    expect(accessAudits.every((entry) => entry.decision === "allow")).toBe(true);
    expect(view.audit.some((entry) => /shell\.exec|code\.evaluate|subprocess\.exec/.test(entry.action))).toBe(false);
  });

  test("a source file in an unsupported language limits the review instead of failing it", async () => {
    const { store, harness, missionId } = createHarness("mission-m2-code-review-js");
    const outcome = await runCodeReview(harness, missionId, [
      codeReviewArtifact("case-09-unsupported-language", "review-contract.json", "review-contract", "application/json"),
      codeReviewArtifact("case-09-unsupported-language", "source-file-app.js", "source-file", "text/javascript"),
    ]);

    expect(outcome.ok).toBe(true);
    expect(outcome.state).toBe("completed");
    expect(outcome.acceptedResult?.draft?.domainLabel).toBe("inconclusive");
    const view = inspection(store, missionId, outcome.run!.runId);
    expect(view.unsupportedRepresentations.map((record) => [record.sourceId, record.mediaType, record.requiredByQuestion])).toEqual([
      ["source-file-app.js", "text/javascript", false],
    ]);
    const accepted = view.acceptedResults.at(-1)?.draft;
    expect(accepted?.missingPrerequisites.map((p) => p.code)).toEqual(["unsupported-language"]);
    expect(accepted?.limitations.some((l) => l.includes("could not be interpreted and was not reviewed"))).toBe(true);
  });

  test("a malformed review contract fails the run instead of producing a label", async () => {
    const { harness, missionId } = createHarness("mission-m2-code-review-malformed");
    const outcome = await runCodeReview(harness, missionId, [
      codeReviewArtifact("case-11-malformed", "review-contract-broken.json", "review-contract", "application/json"),
    ]);
    expect(outcome.ok).toBe(false);
    expect(outcome.state).toBe("failed");
    expect(outcome.acceptedResult).toBeNull();
  });

  test("the CLI runs the review offline and prints human-readable line citations", () => {
    withTempDb((dbPath) => {
      const domains = runCli(["domains"]);
      expect(domains.stdout).toContain("source-code-review@0.1");

      const run = runCli([
        "run",
        "--db",
        dbPath,
        "--mission",
        "mission-m2-cli-code",
        "--domain",
        CODE_REVIEW_DOMAIN_ID,
        "--fixture-dir",
        join(CODE_REVIEW_ROOT, "case-01-unguarded"),
      ]);
      expect(run.exitCode).toBe(0);
      expect(run.stdout).toContain("State:    completed — Finished.");
      expect(run.stdout).toContain("UNGUARDED-PATH");
      expect(run.stdout).toContain("source-file-app.py › Line 4 = def handle_upload(user_input):");
      expect(run.stdout).toContain("source-file-app.py");
      expect(run.stdout.includes("sha256:")).toBe(false);

      const ambiguous = runCli([
        "run",
        "--db",
        dbPath,
        "--mission",
        "mission-m2-cli-code",
        "--domain",
        CODE_REVIEW_DOMAIN_ID,
        "--fixture-dir",
        join(CODE_REVIEW_ROOT, "case-02-conditional-guard"),
      ]);
      expect(ambiguous.exitCode).toBe(0);
      expect(ambiguous.stdout).toContain("AMBIGUOUS-PATH");

      const graph = runCli(["graph", "--db", dbPath, "--mission", "mission-m2-cli-code", "--json"]);
      const parsed = JSON.parse(graph.stdout) as { nodes: { type: string }[] };
      expect(parsed.nodes.map((node) => node.type)).toContain("claim");
    });
  });
});
