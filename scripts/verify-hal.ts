/** Pinned offline verification. Only synthetic captures, built-in reviewed references,
 * a fresh in-memory store per arm and a deterministic adapter. No provider flags. */
import { readdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChandraSupervisor, createDefaultM0Policy } from "../src/chandra/index.ts";
import { M0_DEFAULT_LIMITS } from "../src/chandra/policy.ts";
import { hashCanonicalValue, resolveJsonPointer, sha256Digest } from "../src/contracts/index.ts";
import { createDefaultDomainRegistry, createReasoningRegistry } from "../src/discovery/index.ts";
import { gradeCapture, parseEvaluationDataset, runEvaluation, type CaptureKey } from "../src/evaluation/index.ts";
import { createExtensionCatalogue, ODYSSEY_VERSION } from "../src/extensions/index.ts";
import type { HalDomainReasoningRequest } from "../src/hal/index.ts";
import { createDefaultMockHalAdapter } from "../src/harness/index.ts";
import { createCatalogueKnowledgeSource } from "../src/knowledge/index.ts";
import { MonolithStore } from "../src/monolith/index.ts";

const native = "knowledge-pack.odyssey-native";
const terminology = "skill.owasp-security-terminology";
const references = [
  native + "#phishing-signal-evaluation.md",
  native + "#finding-support-discipline.md",
  terminology + "#Security_Terminology_Cheat_Sheet.md",
];
const fixtureHash = "sha256:f36281e7e24fe1e16a272ac2adeb7cdaa216d7ad1f1f50f8b6e236f20bee44ae";
const now = () => "2026-12-16T00:00:00.000Z";
const schema = "odyssey-hal-verification-v1";
const profile = "balanced";
const objective = "Evaluate the claimed identity using only the supplied synthetic records.";

interface Sample {
  id: string;
  url: string | null;
  claim: string | null;
  records: [string, string[]][];
  key: CaptureKey;
}

function prepare(root: string) {
  const bytes = readFileSync("evaluation/datasets/hal-knowledge-v1.json");
  if (sha256Digest(bytes) !== fixtureHash) throw new Error("Frozen fixture changed. Review and version the key.");
  const samples: Sample[] = JSON.parse(bytes.toString());
  return samples.map(({ id, url, claim, records, key }, index) => {
    // Whitelist fields. Neither private keys nor case identifiers become artifact data.
    function artifact(sourceId: string, artifactKind: string, value: object) {
      const path = `${index}-${sourceId}.json`;
      const content = JSON.stringify({ synthetic: true, ...value });
      writeFileSync(join(root, path), content, { flag: "wx" });
      return { file: { sourceId, path, artifactKind, mediaType: "application/json" }, hash: sha256Digest(content) };
    }
    const files = [
      artifact("page", "page", {
        schema: "m2-dom-capture-v1", pageId: "capture", url, capturedAt: null, title: null,
        brandMentions: claim ? [claim] : [], forms: [], links: [], textExcerpt: null, screenshotRef: null,
      }),
      ...records.map(([brand, legitimateHosts], i) => artifact("r" + (i + 1), "brand-reference", {
        schema: "m2-brand-reference-v1", brand, legitimateHosts, notes: null,
      })),
    ];
    return { id, files, key };
  });
}

type Samples = ReturnType<typeof prepare>;
type Arm = "primary" | "empty" | "swapped";

async function execute(root: string, samples: Samples, arm: Arm) {
  const enabled = arm !== "empty";
  const repeats = arm === "primary" ? 2 : 1;
  const dataset = parseEvaluationDataset({
    schema: "odyssey-evaluation-dataset-v1", datasetId: "hal-knowledge", version: "1.0.0",
    synthetic: true, title: "Offline identity evidence", provenance: "Frozen development cases",
    licensing: "Odyssey synthetic fixtures", domainId: "phishing-website-analysis",
    domainRevision: "0.1", dcsVersion: "0.1", questionId: "impersonation", missionFamily: "blue-teaming",
    objective, labelSemantics: { positive: ["supported-suspicion"], negative: ["no-supported-suspicion"] },
    cases: samples.map(({ id, files, key }) => ({
      caseId: id, split: "development", artifacts: files.map(item => item.file),
      expectedLabel: arm !== "swapped" ? key.label :
        key.label === "supported-suspicion" ? "no-supported-suspicion" : "supported-suspicion",
    })),
  }, { root });
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    const catalogue = createExtensionCatalogue({ store, now });
    if (enabled) {
      for (const id of [native, terminology]) {
        const installed = catalogue.install(id);
        if (!installed.ok || catalogue.reviewStatus(id)?.status !== "approved" || !catalogue.enable(id).ok) {
          throw new Error("Reviewed built-in unavailable: " + id);
        }
      }
    }
    const entries = store.listExtensions();
    const registry = createDefaultDomainRegistry();
    const halAdapter = createDefaultMockHalAdapter(registry);
    const { report, requestRecords } = await runEvaluation({
      dataset, conditions: ["c"], split: "development", repeats, evaluationId: "offline-verification",
      odysseyVersion: ODYSSEY_VERSION,
      knowledge: entries.map(({ extensionId, version, manifestHash }) => ({ extensionId, version, manifestHash })),
      world: {
        store, registry, heuristicRegistry: createReasoningRegistry(registry), now,
        knowledgeSource: enabled ? createCatalogueKnowledgeSource({ listExtensions: () => entries }) : null,
        contextConfiguration: { hal: { profile } }, providerContextWindowTokens: {},
        legacyLimits: M0_DEFAULT_LIMITS,
        runtimeFor: missionId => ({
          supervisor: new ChandraSupervisor(createDefaultM0Policy({ missionId, allowedFixtureRoots: [root] })),
          halAdapter,
        }),
      },
    });
    if (!report.synthetic || report.model?.providerKind !== "mock" || report.results.length !== samples.length * repeats) {
      throw new Error("Unexpected adapter or incomplete schedule");
    }
    const attempts = report.results.map(result => {
      const sample = samples.find(item => item.id === result.caseId);
      if (!sample) throw new Error("Unscheduled case");
      const record = requestRecords[result.requestRecordIndexes[0] ?? -1];
      const request = record?.body as HalDomainReasoningRequest | undefined;
      const issues: string[] = [];
      if (result.requestRecordIndexes.length !== 1 || request?.mode !== "domain-reasoning" ||
          request.requestPurpose === "sal-review" || request.runId !== result.runId ||
          record?.caseId !== sample.id || record.repeat !== result.repeat) issues.push("request");
      const sources = request?.untrustedEvidence ?? [];
      const evidenceRetained = sources.length === sample.files.length && sample.files.every(({ file, hash }) =>
        sources.some(source => source.sourceId === file.sourceId && source.artifactKind === file.artifactKind &&
          source.contentHash === hash && sha256Digest(source.rawContent) === hash));
      if (!evidenceRetained) issues.push("evidence");
      const refs = request?.knowledgeReferences ?? [];
      const referencesDelivered = refs.length === references.length && references.every(id => refs.some(ref => ref.referenceId === id)) &&
        refs.every(ref => references.includes(ref.referenceId) && ref.referenceId.startsWith(ref.extensionId + "#") &&
          ref.content.trim() && sha256Digest(ref.content) === (ref.section?.contentHash ?? ref.contentHash));
      if (enabled ? !referencesDelivered : refs.length !== 0) issues.push("references");
      const body = JSON.stringify(request ?? null);
      if (samples.some(item => body.includes(item.id)) || body.includes('"expectedLabel"')) issues.push("private-fields");

      const assessments = request ? store.listAcceptedResults(request.missionId, request.runId) : [];
      const accepted = assessments[0] ?? null;
      const rejected = request ? store.listRejectedResults(request.missionId, request.runId) : [];
      const draft = accepted?.draft ?? null;
      const rawDraftMatched = !!draft && hashCanonicalValue(accepted?.rawOutput ?? null) === hashCanonicalValue(draft);
      if (!rawDraftMatched) issues.push("raw-draft");
      const rule = request?.reasoningResults?.find(item => item.algorithmId === "phishing-website-analysis.suspicion");
      const ruleAbstained = rule?.status === "missing-observations" && rule.evidenceState === null;
      const ruleDecided = rule?.status === "computed" && rule.evidenceState?.state ===
        (sample.key.label === "supported-suspicion" ? "supported" : "contradicted");
      if (sample.key.label === "inconclusive" ? !ruleAbstained : !ruleDecided) issues.push("rule-context");
      if (assessments.length !== 1 || accepted?.domainSupport?.expectedLabel !== sample.key.label ||
          result.status !== "answered" || !accepted?.domainSupport?.supported || rejected.length ||
          draft?.domainLabel !== result.decisionLabel || result.modelLabel !== result.decisionLabel) issues.push("validation");
      issues.push(...gradeCapture(sample.key, sources, draft));
      if (draft) {
        for (const cite of [...draft.supportingCitations, ...draft.contradictoryCitations]) {
          const source = sources.find(item => item.evidenceId === cite.evidenceId);
          if (!source || typeof cite.locator !== "string" ||
              !resolveJsonPointer(JSON.parse(source.rawContent), cite.locator).found) issues.push("locator");
        }
      }
      return { caseId: sample.id, repeat: result.repeat, request, accepted, rejected, result,
        referencesDelivered, evidenceRetained, rawDraftMatched, ruleAbstained, ruleDecided, issues };
    });
    return { report, attempts };
  } finally { store.close(); }
}

function sourceDigest() {
  const files = ["scripts/verify-hal.ts", "package.json"];
  function visit(path: string) {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const file = join(path, entry.name);
      if (entry.isDirectory()) visit(file);
      if (entry.isFile() && entry.name.endsWith(".ts")) files.push(file);
    }
  }
  visit("src");
  return hashCanonicalValue(files.sort().map(file => [file, sha256Digest(readFileSync(file))]));
}

type Attempt = Awaited<ReturnType<typeof execute>>["attempts"][number];

function schedule(rows: Attempt[], samples: readonly {id: string}[], repeats: number) {
  const indexed = new Map(rows.map(row => [row.caseId + "/" + row.repeat, row]));
  if (indexed.size !== samples.length * repeats || indexed.size !== rows.length) throw new Error("Duplicate or incomplete schedule");
  return (id: string, repeat: number) => {
    const row = indexed.get(id + "/" + repeat);
    if (!row) throw new Error("Missing scheduled attempt: " + id + "/" + repeat);
    return row;
  };
}

async function verify(root: string) {
  const samples = prepare(root);
  const primary = await execute(root, samples, "primary");
  const empty = await execute(root, samples, "empty");
  const swapped = await execute(root, samples, "swapped");
  const main = schedule(primary.attempts, samples, 2);
  const without = schedule(empty.attempts, samples, 1);
  const changed = schedule(swapped.attempts, samples, 1);
  const controls = samples.map(({ id }) => {
    const first = main(id, 1);
    const second = main(id, 2);
    const control = without(id, 1);
    const swap = changed(id, 1);
    const originalHash = hashCanonicalValue(first.request ?? null);
    const swappedHash = hashCanonicalValue(swap.request ?? null);
    return {
      caseId: id, originalHash, swappedHash,
      unchanged: !!first.request && originalHash === swappedHash && swap.issues.length === 0,
      isolated: control.issues.length === 0 && !!control.request && !control.request.knowledgeReferences?.length,
      sameAnswer: !!first.accepted?.draft &&
        hashCanonicalValue(first.accepted.draft) === hashCanonicalValue(control.accepted?.draft ?? null),
      controlHash: hashCanonicalValue(control.request ?? null),
      stable: first.issues.length === 0 && second.issues.length === 0 &&
        first.accepted?.draft?.statement === second.accepted?.draft?.statement &&
        hashCanonicalValue(first.request?.knowledgeReferences ?? []) === hashCanonicalValue(second.request?.knowledgeReferences ?? []),
      controlIssues: control.issues, swapIssues: swap.issues,
    };
  });
  const { attempts, report } = primary;
  const summary = {
    scheduled: samples.length * 2, passed: attempts.filter(row => row.issues.length === 0).length,
    referencesDelivered: attempts.filter(row => row.referencesDelivered).length,
    evidenceRetained: attempts.filter(row => row.evidenceRetained).length,
    ruleVerdicts: attempts.filter(row => row.ruleDecided).length,
    ruleAbstentions: attempts.filter(row => row.ruleAbstained).length,
    rawDraftsMatched: attempts.filter(row => row.rawDraftMatched).length,
    sameAnswerWithoutKnowledge: controls.filter(item => item.sameAnswer).length,
    controlWithoutReferences: controls.filter(item => item.isolated).length,
    unchangedAfterLabelSwap: controls.filter(item => item.unchanged).length,
    stableCases: controls.filter(item => item.stable).length,
  };
  const participation = report.participation;
  const ok = summary.passed === summary.scheduled && controls.every(item => item.unchanged && item.isolated && item.stable) &&
    participation?.references === summary.scheduled && participation.informational === 0 && participation.sal === 0 &&
    participation.calculations === 0 && empty.report.participation?.references === 0 &&
    swapped.report.metrics[0]?.labelCorrect === 0;
  return { schema, synthetic: true, profile, fixtureHash, sourceHash: sourceDigest(), bun: Bun.version,
    version: ODYSSEY_VERSION, ok, summary, controls, attempts, report };
}

type Audit = Awaited<ReturnType<typeof verify>>;

function compare(path: string, current: Audit) {
  const previous: Audit = JSON.parse(readFileSync(path, "utf8"));
  if (previous.schema !== schema || previous.synthetic !== true || previous.profile !== profile ||
      previous.fixtureHash !== fixtureHash || previous.report.dataset.contentHash !== current.report.dataset.contentHash ||
      previous.report.model?.modelIdentity !== current.report.model?.modelIdentity || !previous.ok) {
    throw new Error("Expected a passing baseline with the same fixture, schema, profile and mock adapter.");
  }
  const lookup = schedule(previous.attempts, current.controls.map(row => ({ id: row.caseId })), 2);
  const requestChanges: string[] = [];
  const outputChanges: string[] = [];
  const regressions: string[] = [];
  for (const row of current.attempts) {
    const prior = lookup(row.caseId, row.repeat);
    const id = row.caseId + "/" + row.repeat;
    if (prior.issues.length || !prior.request || !prior.accepted?.draft) throw new Error("Incomplete baseline: " + id);
    if (hashCanonicalValue(prior.request) !== hashCanonicalValue(row.request ?? null)) requestChanges.push(id);
    if (hashCanonicalValue(prior.accepted) !== hashCanonicalValue(row.accepted)) outputChanges.push(id);
    if (row.issues.length) regressions.push(id);
  }
  return { from: previous.version, to: current.version, sourceChanged: previous.sourceHash !== current.sourceHash,
    knowledgeChanged: hashCanonicalValue(previous.report.knowledge) !== hashCanonicalValue(current.report.knowledge),
    requestChanges, outputChanges, regressions };
}

async function main(args: string[]) {
  const options = new Map<string, string>();
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i];
    const value = args[i + 1];
    if ((flag !== "--out" && flag !== "--compare") || options.has(flag) || !value || value.startsWith("--")) {
      throw new Error("Only --out <new-file> and --compare <prior-audit> are supported.");
    }
    options.set(flag, value);
  }
  const root = mkdtempSync(join(tmpdir(), "odyssey-offline-"));
  try {
    const audit = await verify(root);
    const path = options.get("--compare");
    const comparison = path ? compare(path, audit) : null;
    const drift = comparison && (comparison.requestChanges.length > 0 || comparison.outputChanges.length > 0 ||
      comparison.knowledgeChanged);
    const ok = audit.ok && !drift;
    const out = options.get("--out");
    if (out) writeFileSync(out, JSON.stringify({ ...audit, ok, comparison }, null, 2) + "\n", { flag: "wx" });
    console.log("HAL + knowledge · synthetic mechanics only · zero provider calls");
    console.log(ok ? "PASS" : "FAIL", audit.summary);
    if (comparison) console.log(audit.summary.scheduled + " paired attempts", comparison);
    if (drift) {
      console.error("Baseline drift. Review the changed requests, drafts or knowledge before adopting a new baseline.");
      process.exitCode = 1;
    }
    if (!audit.ok) {
      for (const row of audit.attempts) if (row.issues.length) console.error(row.caseId, row.repeat, row.issues);
      for (const row of audit.controls) if (!row.unchanged || !row.isolated || !row.stable) console.error(row);
      process.exitCode = 1;
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
}

await main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
