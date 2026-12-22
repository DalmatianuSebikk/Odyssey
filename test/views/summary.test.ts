import { describe, expect, test } from "bun:test";
import {
  OPENAI_OVERLAP_SEMANTICS,
  createUsageRecord,
} from "../../src/ae35/index.ts";
import type { UsageRecord, ValidationIssue } from "../../src/contracts/index.ts";
import type { RunSummaryInput } from "../../src/views/index.ts";
import { buildRunSummary, formatRunSummary } from "../../src/views/index.ts";
import { NOW, draft, evidence, idFor, result, run } from "../helpers/views.ts";

const VERSION_CITATION = { evidenceId: idFor("inventory.json"), contentHash: "sha256:committed-hash", locator: "/component/version", role: "inventory" } as const;

function baseInput(overrides: Partial<RunSummaryInput> = {}): RunSummaryInput {
  return {
    missionId: "mission-views",
    missionTitle: "Demo mission",
    missionObjective: "Offline demo assessment.",
    run: run("completed"),
    state: "completed",
    acceptedResult: result(draft("affected", [VERSION_CITATION])),
    rejectedResults: [],
    evidence: [evidence("inventory.json", '{"component":{"product":"gateway-parser","version":"1.4.2"}}')],
    unsupportedRepresentations: [],
    omissions: [],
    usage: [],
    failure: null,
    resumable: false,
    ...overrides,
  };
}

describe("operator run summary view", () => {
  test("humanizes JSON-pointer citations and labels mock output without hashes", () => {
    const view = buildRunSummary(baseInput());

    expect(view.state).toBe("completed");
    expect(view.stateNote).toBe("Finished.");
    expect(view.source).toEqual({ kind: "mock", model: "odyssey-mock-deterministic-v1" });
    expect(view.answer?.label).toBe("affected");
    expect(view.why).toEqual([
      {
        evidenceId: idFor("inventory.json"),
        file: "inventory.json",
        kind: "inventory",
        path: "Component › Version",
        value: "1.4.2",
      },
    ]);
    // No provider operation happened, so there is no usage to report at all.
    expect(view.cost).toBeNull();

    const text = formatRunSummary(view);
    expect(text).toContain("State:    completed — Finished.");
    expect(text).toContain("  AFFECTED");
    expect(text).toContain("1. inventory.json › Component › Version = 1.4.2");
    expect(text).toContain("Synthetic mock — NOT a real model's judgement");
    expect(text).toContain("No real model calls — no token usage to report.");
    expect(text).not.toContain("sha256:");
    expect(text).not.toContain("ev_");
  });

  test("renders line-range citations as line numbers with the cited text", () => {
    const source = evidence(
      "handler.py",
      "def handle(request):\n    data = request.body\n    run_query(data)\n",
      { artifactKind: "source-file", mediaType: "text/x-python" },
    );
    const accepted = result(
      draft("unguarded-path", [
        { evidenceId: source.evidenceId, contentHash: source.contentHash, locator: "L2-L3", role: "source-file" },
      ]),
    );

    const view = buildRunSummary(
      baseInput({
        evidence: [source],
        acceptedResult: accepted,
      }),
    );

    expect(view.why[0]).toEqual({
      evidenceId: source.evidenceId,
      file: "handler.py",
      kind: "source-file",
      path: "Lines 2–3",
      value: "data = request.body run_query(data)",
    });
    expect(formatRunSummary(view)).toContain("handler.py › Lines 2–3 =");
  });

  test("keeps unreported provider token counts unknown instead of zero", () => {
    const usage: UsageRecord[] = [
      createUsageRecord({
        missionId: "mission-views",
        runId: "run-views",
        operation: "hal.domain-reasoning",
        rawSource: "hal-provider",
        adapterId: "hal-provider:openai-compatible:zai-coding",
        modelIdentity: "glm-5.4",
        syntheticMock: false,
        estimatedInputUnits: 1085,
        estimatedOutputUnits: null,
        providerUsage: {
          input: 2873,
          cacheRead: 120,
          output: 5248,
          overlapSemantics: OPENAI_OVERLAP_SEMANTICS,
        },
        recordedAt: NOW,
        telemetry: {
          requestCount: 2,
          latencyMs: 43439,
          httpStatus: 200,
          providerRequestId: "req_views",
          streamed: false,
          rawUsage: null,
        },
      }),
    ];
    const accepted = result(draft("affected", [VERSION_CITATION]), {
      adapterId: "hal-provider:openai-compatible:zai-coding",
      modelIdentity: "glm-5.4",
      syntheticMock: false,
      draft: draft("affected", [VERSION_CITATION], {
        attribution: { actorKind: "model", actorId: "hal-provider:openai-compatible:zai-coding", modelIdentity: "glm-5.4", syntheticMock: false },
      }),
    });

    const view = buildRunSummary(baseInput({ acceptedResult: accepted, usage }));

    expect(view.source).toEqual({ kind: "model", model: "glm-5.4" });
    expect(view.cost).toEqual({
      model: "glm-5.4",
      calls: 2,
      latencyMs: 43439,
      inputTokens: 2873,
      cachedTokens: 120,
      outputTokens: 5248,
      reasoningTokens: null,
    });
    const text = formatRunSummary(view);
    expect(text).toContain("Model: glm-5.4 | Requests: 2 | Time: 43.4 s");
    expect(text).toContain("Tokens in: 2873 (120 from cache) | out: 5248");
    expect(text).toContain("unknown");
    expect(text).toContain("Source: Model"); // real model, not presented as a mock
  });

  test("reports the request count as unknown when a call has no telemetry", () => {
    const usage: UsageRecord[] = [
      createUsageRecord({
        missionId: "mission-views",
        runId: "run-views",
        operation: "hal.domain-reasoning",
        rawSource: "hal-provider",
        adapterId: "hal-provider:openai-compatible:zai-coding",
        modelIdentity: "glm-5.4",
        syntheticMock: false,
        estimatedInputUnits: 1085,
        estimatedOutputUnits: null,
        recordedAt: NOW,
      }),
    ];

    const view = buildRunSummary(baseInput({ usage }));

    expect(view.cost?.calls).toBeNull();
    expect(view.cost?.inputTokens).toBeNull();
    expect(formatRunSummary(view)).toContain("Requests: unknown");
  });

  test("separates rejected model output and failure from the answer", () => {
    const issues: ValidationIssue[] = [
      { code: "missing-required-citation", message: "Draft omits a required supporting citation.", locator: "/component/version" },
    ];
    const rejected = result(draft("affected", []), {
      resultId: "res_rejected",
      status: "rejected",
      structuralIssues: issues,
    });
    const failure = {
      code: "draft-rejected",
      message: "Model output failed validation.",
      stage: "validation",
      retryable: false,
      resumable: false,
      occurredAt: NOW,
    };

    const view = buildRunSummary(
      baseInput({
        run: { ...run("failed"), failure },
        state: "failed",
        acceptedResult: null,
        rejectedResults: [rejected],
        failure,
      }),
    );

    expect(view.answer).toBeNull();
    expect(view.source.kind).toBe("none");
    expect(view.rejected).toEqual(issues);
    expect(view.failure?.code).toBe("draft-rejected");

    const text = formatRunSummary(view);
    expect(text).toContain("State:    failed — Stopped by an error.");
    expect(text).not.toContain("Why — evidence behind the answer");
    expect(text).toContain("Model output that was rejected (not an answer)");
    expect(text).toContain("missing-required-citation");
    expect(text).toContain("What went wrong");
    expect(text).toContain("Model output failed validation.");
    expect(text).toContain("Can be resumed: no");
  });

  test("lists artifacts that were not used and why", () => {
    const view = buildRunSummary(
      baseInput({
        unsupportedRepresentations: [
          { sourceId: "screenshots/login.png", artifactKind: "screenshot", mediaType: "image/png", reason: "Images are not interpreted.", requiredByQuestion: false },
        ],
        omissions: [{ evidenceId: idFor("background-notes.json"), sourceId: "background-notes.json", artifactKind: "background-notes", reason: "Outside the context budget.", affectedQuestionId: "demo-question" }],
      }),
    );

    expect(view.notUsed).toHaveLength(2);
    expect(view.notUsed[0]).toContain("background-notes.json");
    expect(view.notUsed[1]).toContain("login.png");
    expect(view.notUsed[1]).toContain("Images are not interpreted.");
    expect(formatRunSummary(view)).toContain("Not used");
  });

  test("an unpersisted run is reported as not saved", () => {
    const view = buildRunSummary(
      baseInput({ run: null, state: "unpersisted", acceptedResult: null, evidence: [] }),
    );

    expect(view.runId).toBeNull();
    expect(view.stateNote).toBe("Not saved — nothing was recorded.");
    expect(view.evidenceCount).toBe(0);
  });
});
