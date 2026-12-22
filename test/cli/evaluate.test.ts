/**
 * M3.2B-3 `odyssey evaluate` through the CLI, in-process and offline. The mock
 * adapter answers every condition; the network tripwire stays armed, and the
 * provider guard is checked with an injected fetch that must never be called.
 */
import { describe, expect, test } from "bun:test";
import { calculationOptions } from "../../src/web/cognition.ts";
import { createDefaultDomainRegistry, createReasoningRegistry } from "../../src/discovery/index.ts";
import { MonolithStore } from "../../src/monolith/index.ts";
import { existsSync, writeFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli, type CliExecutionResult, type CliRuntimeDeps } from "../../src/cli/main.ts";

const DATASET = "evaluation/datasets/odyssey-synthetic-code-review-v1.json";
const TERMINOLOGY = "skill.owasp-security-terminology";

interface Captured {
  readonly result: CliExecutionResult;
  readonly stdout: string;
  readonly stderr: string;
}

async function cli(args: readonly string[], deps?: CliRuntimeDeps): Promise<Captured> {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const result = await runCli(
    args,
    {
      stdout: (text) => stdout.push(text),
      stderr: (text) => stderr.push(text),
      writeRaw: (text) => stdout.push(text),
    },
    deps,
  );
  return { result, stdout: stdout.join("\n"), stderr: stderr.join("\n") };
}

/** The JSON document of a CLI call: stdout for success, stderr for failures. */
function documentOf(captured: Captured): string {
  return captured.stdout.includes("{") ? captured.stdout : captured.stderr;
}

function parseJson<T>(text: string): T {
  const start = text.indexOf("{");
  if (start < 0) throw new Error(`no JSON object in CLI output: ${text.slice(0, 200)}`);
  return JSON.parse(text.slice(start)) as T;
}

interface ConditionMetrics {
  readonly condition: string;
  readonly cases: number;
  readonly answered: number;
  readonly unparseable: number;
  readonly completionRate: number;
  readonly labelAccuracy: number | null;
  readonly confusion: { readonly truePositive: number; readonly falsePositive: number; readonly trueNegative: number };
  readonly tokens: { readonly source: string; readonly input: number | null };
  readonly salReviews: Readonly<Record<string, number>> | null;
}

interface Report {
  readonly evaluationId: string;
  readonly synthetic: boolean;
  readonly dataset: { readonly datasetId: string; readonly version: string; readonly caseCount: number };
  readonly conditions: readonly { readonly id: string; readonly usesReviewedKnowledge: boolean }[];
  readonly knowledge: readonly { readonly extensionId: string; readonly version: string; readonly manifestHash: string }[];
  readonly exercised: { readonly knowledgeExtensions: number; readonly declaredCalculationCases: number; readonly salCriticConfigured: boolean };
  readonly participation?: { references: number; informational: number; calculations: number; sal: number };
  readonly metrics: readonly ConditionMetrics[];
  readonly notes: readonly string[];
  readonly requests?: { readonly file: string; readonly count: number };
}

interface RunPayload {
  readonly ok: true;
  readonly evaluationId: string;
  readonly report: Report;
  readonly reportPath: string;
  readonly requestsPath: string;
}

interface RequestRecord {
  readonly condition: string;
  readonly caseId: string;
  readonly purpose: string;
  /** The recorded model request exactly as the adapter received it. */
  readonly body: unknown;
}

function requestText(record: RequestRecord): string {
  return JSON.stringify(record.body);
}

function tempDir(label: string): string {
  return mkdtempSync(join(tmpdir(), `odyssey-evaluate-${label}-`));
}

describe("M3.2B-4 synthetic integration checks", () => {
  test("same directory, same timestamp, independent selections, all math operations, no live MCP", async () => {
    const out = tempDir("selection");
    const path = join(out, "integration.json");
    const fixture = "mcp-server.odyssey-informational-fixture";
    const native = "knowledge-pack.odyssey-native";
    const math = calculationOptions(createReasoningRegistry(createDefaultDomainRegistry()));
    const inputs = [math.primitives, math.statistics].map((group, i) => group.map((item) => ({
      algorithmId: item.algorithmId, version: item.version, input: item.example,
      ...(i === 1 ? { parameterSource: { kind: "operator-supplied", source: "Synthetic catalogue example" } } : {}),
    })));
    const data = {
      schema: "odyssey-evaluation-dataset-v1", datasetId: "integration-demo", version: "1.0.0",
      title: "Integration demo", provenance: "Local synthetic data", licensing: "Test", synthetic: true,
      domainId: "phishing-website-analysis", domainRevision: "0.1", dcsVersion: "0.1",
      questionId: "impersonation", missionFamily: "blue-teaming", objective: "Check the offline capture.",
      labelSemantics: { positive: ["supported-suspicion"], negative: ["no-supported-suspicion"] },
      cases: inputs.map((calculations, index) => ({
        caseId: `hidden-descriptor-${index}`, split: "development", expectedLabel: "no-supported-suspicion",
        artifacts: ["brand-reference", "page"].map((kind) => ({
          sourceId: kind + ".json", artifactKind: kind, mediaType: "application/json",
          path: `fixtures/m2-phishing/case-02-benign-login/${kind}.json`,
        })),
        calculations,
      })),
    };
    const args = ["evaluate", "run", "--dataset", path, "--conditions", "d", "--out", out,
      "--hal-context-profile", "research", "--sal-context-profile", "economy", "--provider-context-window", "80000", "--json"];
    const deps = { now: () => "2026-12-16T00:00:00.000Z" };
    try {
      writeFileSync(path, JSON.stringify(data));
      // The CLI uses the same registered versions and examples as the workstation.
      const dbPath = join(out, "operator.sqlite");
      for (const [index, batch] of inputs.entries()) {
        const mission = "math-batch-" + index;
        const result = await cli(["run", "--db", dbPath, "--mission", mission, "--domain", data.domainId,
          "--fixture-dir", "fixtures/m2-phishing/case-02-benign-login", "--calculate", JSON.stringify(batch),
          "--context-profile", "research", "--provider-context-window", "80000", "--json"]);
        expect(result.result.exitCode).toBe(0);
        const operator = new MonolithStore({dbPath});
        try {
          const records = operator.listReasoningRecords(mission, operator.listRuns(mission)[0]!.runId);
          for (const op of batch) {
            expect(records.some((r) => r.kind === "reasoning-result" && r.status === "computed" &&
              r.algorithm.algorithmId === op.algorithmId && r.algorithm.version === op.version)).toBe(true);
          }
        } finally { operator.close(); }
      }
      const first = await cli([...args, "--select-knowledge", native, "--select-knowledge", TERMINOLOGY, "--mcp", fixture], deps);
      expect(first.stderr).toBe("");
      const all = parseJson<RunPayload>(first.stdout);
      expect(all.report.participation).toEqual({ references: 2, informational: 2, calculations: 2, sal: 0 });
      const requests = JSON.parse(readFileSync(all.requestsPath, "utf8")).requests as RequestRecord[];
      expect(requests).toHaveLength(2);
      const store = new MonolithStore({dbPath: join(out, "evaluation.sqlite")});
      try {
        for (const [index, record] of requests.entries()) {
          const text = requestText(record);
          expect(text).not.toContain("hidden-descriptor");
          for (const id of [fixture, native, TERMINOLOGY]) expect(text).toContain(id);
          const { missionId, runId } = record.body as { missionId: string; runId: string };
          const records = store.listReasoningRecords(missionId, runId);
          for (const op of inputs[index] ?? []) {
            expect(records.some((r) => r.kind === "reasoning-result" && r.status === "computed" &&
              r.algorithm.algorithmId === op.algorithmId)).toBe(true);
          }
        }
      } finally { store.close(); }
      const second = parseJson<RunPayload>((await cli([...args, "--select-knowledge", TERMINOLOGY], deps)).stdout);
      expect(second.evaluationId === all.evaluationId).toBe(false);
      expect(all.report).toMatchObject({ contextConfiguration: { hal: {profile:"research"}, sal: {profile:"economy"} } });
      expect(second.report.knowledge.map((item) => item.extensionId)).toEqual([TERMINOLOGY]);
      const text = readFileSync(second.requestsPath, "utf8");
      expect(text).not.toContain(native);
      expect(text).not.toContain(fixture);
      const control = parseJson<RunPayload>((await cli(args, deps)).stdout);
      expect(control.report.participation?.references).toBe(0);
      expect(control.report.participation?.informational).toBe(0);
      expect((await cli([...args, "--mcp", "mcp-server.other"])).result.exitCode).toBe(1);
      expect((await cli([...args, "--select-knowledge", fixture])).result.exitCode).toBe(1);
      const pack = await cli([...args, "--select-knowledge", "knowledge-pack.reviewed-defensive-security"], deps);
      expect(pack.stderr).toBe("");
      const report = parseJson<RunPayload>(pack.stdout).report;
      expect(report.knowledge).toHaveLength(12);
      expect(report.knowledge.some((entry) => entry.extensionId === native)).toBe(false);
      expect(report.participation?.references).toBe(2);
    } finally { rmSync(out, { recursive: true, force: true }); }
  });
});

describe("odyssey evaluate (M3.2B-3)", () => {
  test("an offline mock evaluation writes a report, its captured requests and a separate evaluation store", async () => {
    const out = tempDir("run");
    try {
      const run = await cli(["evaluate", "run", "--dataset", DATASET, "--conditions", "c", "--select-knowledge", TERMINOLOGY, "--out", out, "--json"]);
      expect(run.result.exitCode).toBe(0);
      const payload = parseJson<RunPayload>(run.stdout);
      expect(payload.ok).toBe(true);
      const report = payload.report;
      expect(report.synthetic).toBe(true);
      expect(report.dataset.datasetId).toBe("odyssey-synthetic-code-review");
      expect(report.dataset.caseCount).toBe(13);
      // The mock derives drafts from the deterministic producer; the report says what that means.
      expect(report.notes.some((note) => note.includes("mechanics check"))).toBe(true);
      expect(report.exercised).toEqual({ knowledgeExtensions: 1, declaredCalculationCases: 0, salCriticConfigured: false });
      // The report names the exact reviewed knowledge it ran with, bound to the manifest hash.
      expect(report.knowledge).toHaveLength(1);
      expect(report.knowledge[0]?.extensionId).toBe(TERMINOLOGY);
      expect(report.knowledge[0]?.version).toBe("1.0.0");
      expect(report.knowledge[0]?.manifestHash).toMatch(/^sha256:[0-9a-f]{64}$/);
      expect(report.metrics).toHaveLength(1);
      const condition = report.metrics[0];
      if (condition === undefined) throw new Error("condition C metrics missing");
      expect(condition.condition).toBe("c");
      expect(condition.cases).toBe(13);
      expect(condition.answered).toBe(13);
      expect(condition.unparseable).toBe(0);
      expect(condition.completionRate).toBe(1);
      expect(condition.confusion.truePositive + condition.confusion.trueNegative).toBeGreaterThan(0);
      expect(condition.tokens.source).toBe("synthetic-mock");
      // No SAL critic exists in mock evaluation: every Odyssey run records the review as unavailable.
      expect(condition.salReviews).toEqual({ unavailable: 13 });

      // Report and captured requests live under --out, never inside an operator mission database.
      expect(existsSync(join(out, "reports", `${report.evaluationId}.json`))).toBe(true);
      expect(existsSync(join(out, "reports", `${report.evaluationId}.requests.json`))).toBe(true);
      expect(existsSync(join(out, "evaluation.sqlite"))).toBe(true);
      expect(payload.reportPath).toBe(join(out, "reports", `${report.evaluationId}.json`));
      expect(report.requests?.count).toBe(13);

      const requests = JSON.parse(readFileSync(payload.requestsPath, "utf8")) as { requests: readonly RequestRecord[] };
      expect(requests.requests).toHaveLength(13);
      for (const record of requests.requests) {
        expect(record.purpose).toBe("domain-reasoning");
        // Labels are read by the scorer only: no expected label reaches a serialized request.
        expect(requestText(record)).not.toContain("expectedLabel");
        expect(requestText(record)).not.toContain("expectedCategories");
      }
      expect(readdirSync(join(out, "reports")).sort()).toEqual([`${report.evaluationId}.json`, `${report.evaluationId}.requests.json`]);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });

  test("baseline conditions run without the Odyssey harness and record unparseable mock answers honestly", async () => {
    const out = tempDir("baseline");
    try {
      const run = await cli(["evaluate", "run", "--dataset", DATASET, "--conditions", "a,b", "--select-knowledge", TERMINOLOGY, "--out", out, "--json"]);
      expect(run.result.exitCode).toBe(0);
      const report = parseJson<RunPayload>(run.stdout).report;
      expect(report.metrics.map((condition) => condition.condition)).toEqual(["a", "b"]);
      for (const condition of report.metrics) {
        // The deterministic mock answers conversation mode with prose, which is not a decision.
        expect(condition.answered).toBe(0);
        expect(condition.unparseable).toBe(13);
        expect(condition.completionRate).toBe(0);
        expect(condition.labelAccuracy).toBeNull();
      }
      const requests = JSON.parse(readFileSync(join(out, "reports", `${report.evaluationId}.requests.json`), "utf8")) as {
        requests: readonly RequestRecord[];
      };
      expect(requests.requests).toHaveLength(26);
      for (const record of requests.requests) {
        expect(record.purpose).toBe("baseline-conversation");
        expect(requestText(record)).toContain("EVIDENCE_DATA_");
        expect(requestText(record)).not.toContain("expectedLabel");
      }
      const withReferences = requests.requests.filter((record) => record.condition === "b");
      expect(withReferences).toHaveLength(13);
      for (const record of withReferences) {
        expect(requestText(record)).toContain("REFERENCE_DATA_");
      }
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });

  test("provider flags never cause paid model calls without --confirm-provider-calls", async () => {
    const out = join(tempDir("guard"), "evaluation");
    let fetchCalls = 0;
    const fetchImpl: typeof fetch = async () => {
      fetchCalls += 1;
      return new Response("the evaluation guard must prevent any request", { status: 599 });
    };
    const run = await cli(["evaluate", "run", "--dataset", DATASET, "--hal-profile", "zai-coding", "--out", out, "--json"], { fetchImpl });
    expect(run.result.exitCode).toBe(1);
    const failure = parseJson<{ ok: false; error: string; result: { code: string } }>(documentOf(run));
    expect(failure.ok).toBe(false);
    expect(failure.result.code).toBe("provider-calls-not-confirmed");
    expect(failure.error).toContain("--confirm-provider-calls");
    expect(fetchCalls).toBe(0);
    // The guard runs before anything is created.
    expect(existsSync(out)).toBe(false);
  });

  test("malformed evaluation requests fail before any case runs", async () => {
    const root = tempDir("invalid");
    const out = join(root, "evaluation");
    const cases: readonly (readonly string[])[] = [
      ["evaluate", "run", "--dataset", DATASET, "--conditions", "b", "--out", out, "--json"],
      ["evaluate", "run", "--out", out, "--json"],
      ["evaluate", "run", "--dataset", DATASET, "--conditions", "x", "--out", out, "--json"],
      ["evaluate", "run", "--dataset", DATASET, "--repeats", "9", "--out", out, "--json"],
      ["evaluate", "run", "--dataset", "evaluation/datasets/does-not-exist.json", "--out", out, "--json"],
      ["evaluate", "frobnicate"],
    ];
    const expectations: readonly (readonly string[])[] = [
      ["knowledge-required"],
      ["invalid-request", "--dataset"],
      ["invalid-request", "condition"],
      ["invalid-request", "--repeats"],
      ["invalid-dataset"],
      ["subcommand"],
    ];
    for (const [index, args] of cases.entries()) {
      const run = await cli(args);
      expect(run.result.exitCode).toBe(1);
      const expected = expectations[index];
      if (expected === undefined) throw new Error("expectation missing");
      if (expected[0] === "subcommand") {
        expect(run.stderr).toContain("subcommand");
      } else {
        const output = documentOf(run);
        const failure = parseJson<{ result: { code: string } }>(output);
        expect(failure.result.code).toBe(expected[0]);
        expect(output).toContain(expected[1] ?? expected[0]);
      }
    }
    // Every request was refused before an output directory or evaluation store was created.
    expect(existsSync(out)).toBe(false);
    rmSync(root, { recursive: true, force: true });
  });

  test("show and list read persisted reports without recomputing anything", async () => {
    const out = tempDir("show");
    try {
      const run = await cli(["evaluate", "run", "--dataset", DATASET, "--conditions", "c", "--select-knowledge", TERMINOLOGY, "--out", out, "--json"]);
      expect(run.result.exitCode).toBe(0);
      const first = parseJson<RunPayload>(run.stdout);

      const showJson = await cli(["evaluate", "show", "--report", first.reportPath, "--json"]);
      expect(showJson.result.exitCode).toBe(0);
      expect(parseJson<{ ok: true; report: Report }>(showJson.stdout).report.evaluationId).toBe(first.evaluationId);
      const showText = await cli(["evaluate", "show", "--report", first.reportPath]);
      expect(showText.result.exitCode).toBe(0);
      expect(showText.stdout).toContain("SYNTHETIC MOCK RUN");
      expect(showText.stdout).toContain(first.evaluationId);

      const listJson = await cli(["evaluate", "list", "--out", out, "--json"]);
      expect(listJson.result.exitCode).toBe(0);
      const listing = parseJson<{ ok: true; present: boolean; reports: readonly { evaluationId: string; synthetic: boolean }[]; errors: readonly string[] }>(listJson.stdout);
      expect(listing.present).toBe(true);
      expect(listing.reports.map((report) => report.evaluationId)).toEqual([first.evaluationId]);
      expect(listing.reports[0]?.synthetic).toBe(true);
      expect(listing.errors).toEqual([]);
      const listText = await cli(["evaluate", "list", "--out", out]);
      expect(listText.stdout).toContain("SYNTHETIC MOCK");
      expect(listText.stdout).toContain("answered 13/13");

      const empty = await cli(["evaluate", "list", "--out", join(out, "nowhere")]);
      expect(empty.result.exitCode).toBe(0);
      expect(empty.stdout).toContain("No evaluation reports found");

      const missing = await cli(["evaluate", "show"]);
      expect(missing.result.exitCode).toBe(1);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});

test("mission-v1 CLI works offline, seals the planned schedule and replays independent reviews", async () => {
  const root = mkdtempSync(join(tmpdir(), "scientific-evaluation-"));
  const out = join(root, "study");
  const args = ["evaluate", "science", "--out", out, "--repeats", "1", "--split", "held-out", "--json"];
  const replay = ["evaluate", "replay-science", "--report", out, "--json"];
  try {
    for (const extra of [["--confirm-provider-calls"], ["--model", "hosted"], ["--repeats","3"]]) {
      expect((await cli([...args, ...extra])).result.exitCode).toBe(1);
      expect(existsSync(out)).toBe(false);
    }
    const result = await cli(args);
    expect(result.result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout).providerCalls).toBe(0);
    expect((await cli(args)).result.exitCode).toBe(1);
    const original = JSON.parse((await cli(replay)).stdout);
    expect(original.report).toEqual(JSON.parse(result.stdout));
    const queue = JSON.parse(readFileSync(join(out, "blind.json"), "utf8"));
    const votes = join(root, "votes.json");
    writeFileSync(votes, JSON.stringify(queue.flatMap((item: { id: string }) =>
      ["r1","r2"].map(reviewerId => ({ id: item.id, reviewerId, useful: true, supported: true, seconds: 5, reason: "Checked." })))));
    const after = await cli([...replay, "--votes", votes]);
    expect(after.result.exitCode).toBe(0);
    const report = JSON.parse(after.stdout).report;
    expect(report.blockers).not.toContain("pending-review");
    expect(report.models[0].arms[1].productivity.reviewSeconds).toBe(40);
    expect(report.qualified).toBe(false);
    writeFileSync(votes, '[{"id":1,"id":2}]');
    expect((await cli([...replay, "--votes", votes])).result.exitCode).toBe(1);
    writeFileSync(join(out, "attempts.jsonl"), "");
    expect((await cli(replay)).result.exitCode).toBe(1);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
