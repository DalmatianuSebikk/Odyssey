/** Offline HotpotQA transport and scoring verification. No operator data or provider adapter. */
import { lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChandraSupervisor, createDefaultM0Policy } from "../src/chandra/index.ts";
import { hashCanonicalValue, sha256Digest } from "../src/contracts/index.ts";
import { StaticDomainRegistry } from "../src/discovery/index.ts";
import { hotpotPacket, hotpotPrediction, type HotpotPacket, type HotpotFact } from "../src/evaluation/hotpot.ts";
import { createExtensionCatalogue, ODYSSEY_VERSION } from "../src/extensions/index.ts";
import {
  HalRuntime, buildDomainReasoningMessages, parseDomainReasoningResponse, buildAnthropicMessagesBody,
  buildOpenAiChatBody, type HalDomainReasoningRequest, type HalAdapterIdentity,
} from "../src/hal/index.ts";
import { OdysseyHarness, createDefaultMockHalAdapter } from "../src/harness/index.ts";
import { createCatalogueKnowledgeSource } from "../src/knowledge/index.ts";
import { MonolithStore } from "../src/monolith/index.ts";

import {
  domainId, questionId, primary, skill, expectedRefs, now, declaration, ensure, task, officialScores, loadDevelopment,
  type Scripted, type Gold, type Submission, type Scores, type ScoreResult,
} from "./hotpot-common.ts";

function inspect(request: HalDomainReasoningRequest, identity: HalAdapterIdentity, raw: string, enabled: boolean) {
  const sources = request.untrustedEvidence;
  const source = sources[0];
  ensure(sources.length === 1 && source && source.rawContent === raw && source.contentHash === sha256Digest(raw) &&
    source.trustClass === "untrusted-artifact" && !request.reasoningResults?.length, "Evidence displaced or altered");
  const refs = request.knowledgeReferences ?? [];
  const references = refs.map(ref => ref.referenceId);
  ensure(enabled ? references.length === expectedRefs.length && expectedRefs.every(id => references.includes(id)) :
    !references.length, "Unexpected knowledge selection");
  for (const ref of refs) {
    ensure(ref.content.trim() && sha256Digest(ref.content) === (ref.section?.contentHash ?? ref.contentHash),
      "Reference content does not match provenance");
  }
  const messages = buildDomainReasoningMessages(request, identity);
  const profile = { id: "offline", label: "Serialization only", baseUrl: "https://example.invalid",
    model: "synthetic", apiKeyEnv: null };
  const openai = buildOpenAiChatBody({ profile: { ...profile, protocol: "openai-compatible" }, messages, stream: false });
  const anthropic = buildAnthropicMessagesBody({ profile: { ...profile, protocol: "anthropic" }, messages, stream: false });
  for (const body of [openai, anthropic]) {
    const text = JSON.parse(body).messages.at(-1).content;
    ensure(text.includes(JSON.stringify(raw)) && refs.every(r => text.includes(JSON.stringify(r.content))),
      "Serialized evidence or reference missing");
    ensure(!/fixture-\d|supporting_facts|PRIVATE_GOLD/.test(body), "Private field in prompt");
  }
  return { evidenceVerified: true, references, requestHash: hashCanonicalValue(request),
    wireHashes: { openai: sha256Digest(openai), anthropic: sha256Digest(anthropic) } };
}

async function runCase(root: string, packet: HotpotPacket, index: number, reply: Scripted, enabled: boolean) {
  const missionId = "qa-" + index;
  const runId = missionId + "-run";
  const sourcePath = join(root, "passages.json");
  const raw = JSON.stringify(packet);
  writeFileSync(sourcePath, raw);
  const store = new MonolithStore({ dbPath: ":memory:" });
  try {
    if (enabled) {
      const catalogue = createExtensionCatalogue({ store, now });
      for (const id of [primary, skill]) {
        ensure(catalogue.install(id).ok && catalogue.reviewStatus(id)?.status === "approved" &&
          catalogue.enable(id).ok, "Unavailable built-in " + id);
      }
    }
    const entries = store.listExtensions();
    const registry = new StaticDomainRegistry([task(reply)]);
    const mock = createDefaultMockHalAdapter(registry);
    const traces: ReturnType<typeof inspect>[] = [];
    let rawReply = "";
    const halRuntime = new HalRuntime({
      identity: mock.identity,
      async invoke(request) {
        ensure(request.mode === "domain-reasoning" && request.requestPurpose !== "sal-review", "Wrong HAL path");
        traces.push(inspect(request, mock.identity, raw, enabled));
        const result = await mock.invoke(request);
        if (!result.ok && reply !== null) return result;
        rawReply = result.ok ? JSON.stringify(result.output) : "invalid scripted output";
        const parsed = parseDomainReasoningResponse(rawReply);
        if (!parsed.ok) return { ok: false, adapterIdentity: mock.identity, providerUsage: null,
          errorCode: "malformed-adapter-output", retryable: false, message: parsed.reason };
        return { ok: true, adapterIdentity: mock.identity, providerUsage: null,
          output: { ...parsed.output, syntheticMock: true } };
      },
    });
    const harness = new OdysseyHarness({
      store, registry, halRuntime, now,
      supervisor: new ChandraSupervisor(createDefaultM0Policy({ missionId, allowedFixtureRoots: [root] })),
      knowledgeSource: enabled ? createCatalogueKnowledgeSource({ listExtensions: () => entries }) : null,
      contextConfiguration: { hal: { profile: "balanced" } },
    });
    const outcome = await harness.runAssessment({
      missionId, runId, domainId, domainRevision: declaration.domainRevision, dcsVersion: declaration.dcsVersion,
      questionId, objective: "Answer the supplied reading question with sentence citations.",
      artifacts: [{ sourceId: "packet", artifactKind: "passages", mediaType: "application/json", sourcePath }],
    });
    const trace = traces[0];
    ensure(traces.length === 1 && trace && outcome.halInvoked && !outcome.persistenceFailure,
      "HAL trace incomplete for " + missionId + " " + JSON.stringify(outcome.failure));
    const accepted = store.listAcceptedResults(missionId, runId);
    const rejected = store.listRejectedResults(missionId, runId);
    const draft = accepted[0]?.draft;
    const source = store.listEvidence(missionId, runId)[0];
    ensure(source && source.rawContent === raw && accepted.length + rejected.length <= 1, "Invalid stored results");
    const status = draft ? "accepted" : rejected.length ? "rejected" : "failed";
    const prediction = draft ? hotpotPrediction(draft, source) : null;
    return { ...trace, status, rawReply, prediction, evidenceHash: source.contentHash,
      validation: outcome.validationIssues, failure: outcome.failure?.code ?? null,
      knowledge: entries.map(({ extensionId, version, manifestHash }) => ({ extensionId, version, manifestHash })) };
  } finally { store.close(); }
}

const fixturePin = "sha256:67fa7fb6ed48364f5c8ac62cc54b17479c56bcdd8e1d7487c9bb08c5e8b0b13c";
const replyPin = "sha256:10ff29d2ad7f718c415c70a3a3c3f08378489139e39861781764eae7397a3874";

// Hand calculations for these seven examples only. Never used to score a prediction.
const expected: Scores = {
  em: 2 / 7, f1: 8 / 21, prec: 3 / 7, recall: 5 / 14,
  sp_em: 2 / 7, sp_f1: 52 / 105, sp_prec: 11 / 21, sp_recall: 1 / 2,
  joint_em: 1 / 7, joint_f1: 47 / 147, joint_prec: 8 / 21, joint_recall: 2 / 7,
};

function score(root: string, gold: Gold[], predictions: Submission) {
  const perfect = {
    answer: Object.fromEntries(gold.map(row => [row._id, row.answer])),
    sp: Object.fromEntries(gold.map(row => [row._id, row.supporting_facts])),
  };
  const submissions = { primary: predictions, perfect, empty: { answer: {}, sp: {} },
    answersOnly: { answer: perfect.answer, sp: {} }, factsOnly: { answer: {}, sp: perfect.sp } };
  const { results, ...scorer } = officialScores(root, gold, submissions);
  const controls = ["perfect", "empty", "answersOnly", "factsOnly"];
  for (const name of ["primary", ...controls]) {
    const row = results[name];
    ensure(row && Object.keys(row.metrics).length === 12, "Incomplete official metrics");
    for (const [metric, value] of Object.entries(expected)) {
      const expectedControl = name === "perfect" ||
        (name === "answersOnly" && !metric.includes("_")) || (name === "factsOnly" && metric.startsWith("sp_"));
      const target = name === "primary" ? value : Number(expectedControl);
      const actual = row.metrics[metric];
      ensure(typeof actual === "number" && Math.abs(actual - target) < 1e-12,
        `Official scorer mismatch for ${name} ${metric}: expected ${target}, got ${actual}`);
    }
  }
  const main = results.primary!;
  ensure(main.warnings.length === 4 && ["fixture-6", "fixture-7"].every(id =>
    main.warnings.includes("missing answer " + id) && main.warnings.includes("missing sp fact " + id)),
    "Missing predictions did not stay in the scorer denominator");
  return { scorer: { ...scorer, revision: "3635853403a8735609ee997664e1528f4480762a", controls },
    metrics: main.metrics, warnings: main.warnings };
}

async function verify(root: string) {
  const raw = readFileSync("evaluation/hotpotqa/fixtures.json", "utf8");
  const script = readFileSync("evaluation/hotpotqa/responses.json", "utf8");
  ensure(sha256Digest(raw) === fixturePin && sha256Digest(script) === replyPin, "Synthetic fixture or script changed");
  const { cases, context } = JSON.parse(raw) as { cases: Omit<Gold, "context">[]; context: HotpotPacket["context"] };
  const gold = cases.map(row => ({ ...row, context }));
  const replies: Scripted[] = JSON.parse(script);
  ensure(gold.length === 7 && replies.length === gold.length && new Set(gold.map(row => row._id)).size === gold.length,
    "Invalid verification schedule");
  type Attempt = Awaited<ReturnType<typeof runCase>> & {
    id: string; emptyHash: string; changedGoldHash: string; replayHash: string;
  };
  const attempts: Attempt[] = [];
  const predictions: Submission = { answer: {}, sp: {} };
  for (const [index, item] of gold.entries()) {
    const reply = replies[index]!;
    const packet = hotpotPacket(item);
    const changed = hotpotPacket({ ...item, _id: "PRIVATE_GOLD", answer: "PRIVATE_GOLD",
      supporting_facts: [["PRIVATE_GOLD", 9]], level: "PRIVATE_GOLD" });
    const main = await runCase(root, packet, index, reply, true);
    const swap = await runCase(root, changed, index, reply, true);
    const empty = await runCase(root, packet, index, reply, false);
    const replay = await runCase(root, packet, index, reply, true);
    ensure(hashCanonicalValue(main) === hashCanonicalValue(swap), "Gold affected HAL or serialized messages");
    ensure(hashCanonicalValue(main) === hashCanonicalValue(replay), "Non-reproducible replay");
    ensure(empty.references.length === 0 && empty.evidenceHash === main.evidenceHash &&
      empty.requestHash !== main.requestHash && empty.status === main.status &&
      hashCanonicalValue(empty.prediction) === hashCanonicalValue(main.prediction), "Knowledge isolation failed");
    if (index === 5) {
      ensure(main.status === "rejected" && main.validation.some(v => v.code === "invalid-citation-locator"),
        "Expected rejection of an invalid sentence pointer");
    } else if (index === 6) {
      ensure(main.status === "failed" && main.failure === "malformed-adapter-output", "Malformed reply must fail");
    } else {
      ensure(main.status === "accepted" && main.prediction, "Missing scripted answer");
    }
    if (main.prediction) {
      predictions.answer[item._id] = main.prediction.answer;
      predictions.sp[item._id] = main.prediction.sp;
    }
    attempts.push({ id: item._id, ...main, emptyHash: empty.requestHash, changedGoldHash: swap.requestHash,
      replayHash: replay.requestHash });
  }
  const counts = (status: string) => attempts.filter(item => item.status === status).length;
  return { schema: "odyssey-hotpot-verification-v1", synthetic: true, ok: true, version: ODYSSEY_VERSION,
    fixturePin, replyPin, profile: "balanced", scheduled: gold.length, accepted: counts("accepted"),
    rejected: counts("rejected"), failed: counts("failed"), replayMatches: attempts.length,
    noKnowledgeControls: attempts.length, changedGoldControls: attempts.length, attempts, predictions,
    ...score(root, gold, predictions) };
}

// Compatibility check only. No public text, labels or identifiers go to HAL.
// Re-export addressable gold through Odyssey pointers, then score against untouched gold.
async function development(root: string, file: string) {
  const { rows, checksum } = loadDevelopment(file);
  const reachable: Submission = { answer: Object.create(null), sp: Object.create(null) };
  const largest = new Map<number, number>();
  const widths: Record<number, number> = {};
  const unresolved = [];
  let facts = 0;
  let exported = 0;
  for (const [index, item] of rows.entries()) {
    const packet = hotpotPacket(item);
    const rawContent = JSON.stringify(packet);
    const width = packet.context.length;
    largest.set(width, Math.max(largest.get(width) ?? 0, rawContent.length));
    widths[width] = (widths[width] ?? 0) + 1;
    const source = { rawContent, contentHash: sha256Digest(rawContent), evidenceId: "packet", artifactKind: "passages" };
    const supportingCitations = [];
    for (const [title, sentence] of item.supporting_facts) {
      facts++;
      const p = packet.context.findIndex(([name]) => name === title);
      const length = packet.context[p]?.[1].length ?? 0;
      if (!Number.isSafeInteger(sentence) || sentence < 0 || sentence >= length) {
        unresolved.push({ index, sentence, length });
        continue;
      }
      supportingCitations.push({ role: source.artifactKind, evidenceId: source.evidenceId, contentHash: source.contentHash,
        locator: `/context/${p}/1/${sentence}` as const });
    }
    const result = hotpotPrediction({ domainLabel: "response", statement: item.answer,
      supportingCitations, contradictoryCitations: [], missingPrerequisites: [] }, source);
    exported += result.sp.length;
    reachable.answer[item._id] = result.answer;
    reachable.sp[item._id] = result.sp;
  }
  ensure(exported + unresolved.length === facts, "Lost supporting facts");
  const { results } = officialScores(root, rows, { reachable });
  const control = results.reachable;
  ensure(control && control.warnings.length === 0 && control.metrics.em === 1 &&
    control.metrics.sp_em === 7404 / 7405 && control.metrics.joint_em === 7404 / 7405,
    "Unexpected document round-trip results");
  // Exercise the real harness with fictional packets matching the maximum JS string length at each width.
  const probes = [];
  for (const [width, length] of largest) {
    const packet: HotpotPacket = { question: "Which index is first?", context:
      Array.from({ length: width }, (_, i) => ["Title " + i, ["The number is " + i + "."]]) };
    packet.context[0]![1][0] += "x".repeat(length - JSON.stringify(packet).length);
    const probe = await runCase(root, packet, width, { text: "0", sentences: [[0, 0]] }, true);
    ensure(probe.status === "accepted", "Packet size probe failed");
    probes.push({ width, length, requestHash: probe.requestHash });
  }
  return { checksum, cases: rows.length, facts, exported, unresolved, widths, probes,
    description: "Gold round-trip only. Public content excluded from HAL. Synthetic length probes are not token estimates.",
    goldReplayMetrics: control.metrics };
}

async function main(args: string[]) {
  const options = new Map<string, string>();
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i], value = args[i + 1];
    ensure((key === "--out" || key === "--dev-check") && !options.has(key) && value && !value.startsWith("--"),
      "Only --out <new-file> and --dev-check <pinned-file> are supported");
    options.set(key, value);
  }
  const root = mkdtempSync(join(tmpdir(), "odyssey-hotpot-"));
  try {
    const dev = options.get("--dev-check");
    const out = options.get("--out");
    const compatibility = dev ? await development(root, dev) : null;
    const audit = await verify(root);
    if (out) writeFileSync(out, JSON.stringify({ ...audit, compatibility }, null, 2) + "\n", { flag: "wx" });
    if (compatibility) console.log("Development format only", compatibility.cases, "rows,",
      compatibility.exported, "of", compatibility.facts, "locators resolvable.", compatibility.unresolved);
    console.log("PASS · HotpotQA v1 official scorer · fictional cases and scripted replies · zero model calls");
    console.log("7 scheduled, 5 accepted, 1 rejected and 1 malformed as designed. All 21 controls matched.");
    console.log("All 12 metrics matched for the mixed batch and four scorer controls. No model quality measured.");
  } finally { rmSync(root, { recursive: true, force: true }); }
}

await main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
