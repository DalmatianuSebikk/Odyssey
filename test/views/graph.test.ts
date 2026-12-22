import { describe, expect, test } from "bun:test";
import type { EvidenceLocator, FailureDetail } from "../../src/contracts/index.ts";
import { buildMissionGraph, formatMissionGraph } from "../../src/views/index.ts";
import {
  MISSION,
  NOW,
  draft,
  evidence,
  idFor,
  result,
  run,
  unsupported,
  view,
} from "../helpers/views.ts";

const INVENTORY = '{"component":{"product":"gateway-parser","version":"1.4.2"}}';
const ADVISORY = '{"advisoryId":"SYN-CVE-2026-0001"}';

function citation(sourceId: string, locator: EvidenceLocator, role: string) {
  return { evidenceId: idFor(sourceId), contentHash: "sha256:committed-hash" as const, locator, role };
}

/** Index access that fails loudly instead of returning undefined. */
function at<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`missing item ${index}`);
  return item;
}

function graphOf(
  ...runs: readonly ReturnType<typeof view>[]
): ReturnType<typeof buildMissionGraph> {
  return buildMissionGraph({ title: MISSION.title, objective: MISSION.objective, runs: runs.map((item) => ({ view: item, domain: null })) });
}

describe("mission evidence graph view", () => {
  test("wires mission, run, artifacts and the accepted claim with cited details", () => {
    const inventory = evidence("inventory.json", INVENTORY);
    const advisory = evidence("advisory.json", ADVISORY, { artifactKind: "advisory" });
    const accepted = result(
      draft("affected", [citation("inventory.json", "/component/version", "inventory")], {
        contradictoryCitations: [citation("advisory.json", "/advisoryId", "advisory")],
      }),
    );

    const graph = graphOf(
      view(run("completed"), { evidence: [inventory, advisory], acceptedResults: [accepted] }),
    );

    expect(graph.nodes.map((node) => node.id)).toEqual([
      "mission",
      "run:run-views",
      `claim:${accepted.resultId}`,
      `artifact:${inventory.evidenceId}`,
      `artifact:${advisory.evidenceId}`,
    ]);
    expect(graph.edges).toEqual([
      { id: "asked:run-views", from: "mission", to: "run:run-views", type: "asked", detail: "demo-question" },
      { id: `read:run-views:${inventory.evidenceId}`, from: "run:run-views", to: `artifact:${inventory.evidenceId}`, type: "read", detail: null },
      { id: `read:run-views:${advisory.evidenceId}`, from: "run:run-views", to: `artifact:${advisory.evidenceId}`, type: "read", detail: null },
      { id: `produced:${accepted.resultId}`, from: "run:run-views", to: `claim:${accepted.resultId}`, type: "produced", detail: "affected" },
      {
        id: `supports:${accepted.resultId}:${inventory.evidenceId}:Component › Version`,
        from: `claim:${accepted.resultId}`,
        to: `artifact:${inventory.evidenceId}`,
        type: "supports",
        detail: "inventory.json › Component › Version = 1.4.2",
      },
      {
        id: `contradicts:${accepted.resultId}:${advisory.evidenceId}:Advisory Id`,
        from: `claim:${accepted.resultId}`,
        to: `artifact:${advisory.evidenceId}`,
        type: "contradicts",
        detail: "advisory.json › Advisory Id = SYN-CVE-2026-0001",
      },
    ]);

    const claim = at(graph.nodes, 2);
    expect(claim.label).toBe("affected");
    expect(claim.facts).toEqual([
      { label: "Confidence", value: "evidence-backed" },
      { label: "Severity", value: "unknown" },
      { label: "Exploitability", value: "unknown" },
      { label: "Source", value: "Synthetic mock — not a real model's judgement" },
      { label: "Evidence for", value: "1" },
      { label: "Evidence against", value: "1" },
    ]);
    expect(claim.notes).toContain("Synthetic mock output — not a real model's judgement");

    expect(at(graph.nodes, 3).facts).toEqual([
      { label: "Type", value: "Inventory" },
      { label: "Size", value: `${INVENTORY.length} bytes` },
      { label: "Read by", value: "run-views" },
      { label: "Component", value: '{"product":"gateway-parser","version":"1.4.2"}' },
    ]);
  });

  test("shows evidence shared by a reassessment once and attributes every run", () => {
    const inventory = evidence("inventory.json", INVENTORY);
    const first = run("completed", "run-first");
    const second = { ...run("completed", "run-second"), parentRunId: "run-first" };
    const secondResult = result(draft("unaffected", [citation("inventory.json", "/component/version", "inventory")]), {
      resultId: "res_second",
      runId: "run-second",
    });

    const graph = graphOf(
      view(first, { evidence: [inventory], acceptedResults: [result(draft("affected", []))] }),
      view(second, { evidence: [inventory], acceptedResults: [secondResult] }),
    );

    const shared = graph.nodes.filter((node) => node.type === "artifact");
    expect(shared).toHaveLength(1);
    expect(at(shared, 0).facts.map((fact) => `${fact.label}: ${fact.value}`)).toContain("Read by: run-first, run-second");
    expect(graph.nodes.filter((node) => node.type === "run").map((node) => node.id)).toEqual(["run:run-first", "run:run-second"]);
    expect(graph.nodes.filter((node) => node.type === "claim").map((node) => node.id)).toEqual(["claim:res_views", "claim:res_second"]);
    expect(graph.edges.filter((edge) => edge.type === "asked")).toHaveLength(2);
    expect(graph.edges.filter((edge) => edge.type === "read")).toHaveLength(2);
    expect(at(graph.nodes, 0).facts).toEqual([
      { label: "Runs", value: "2" },
      { label: "Evidence files", value: "1" },
      { label: "Answers so far", value: "affected, unaffected" },
    ]);
  });

  test("never turns rejected or missing answers into a claim node", () => {
    const failure: FailureDetail = {
      code: "required-artifact-unsupported",
      message: "A required file could not be interpreted.",
      stage: "ingest",
      retryable: false,
      resumable: false,
      occurredAt: NOW,
    };
    const rejected = result(draft("affected", []), {
      resultId: "res_rejected",
      runId: "run-failed",
      status: "rejected",
      structuralIssues: [{ code: "label-unsupported", message: "The cited evidence does not support this label." }],
    });
    const skipped = unsupported("advisory.txt");

    const graph = graphOf(
      view(
        { ...run("failed", "run-failed"), failure },
        { evidence: [evidence("inventory.json", INVENTORY)], unsupportedRepresentations: [skipped], rejectedResults: [rejected] },
      ),
    );

    expect(graph.nodes.map((node) => node.type)).toEqual(["mission", "run", "uninterpreted", "artifact"]);
    const runNode = at(graph.nodes, 1);
    expect(runNode.summary).toBe("Stopped by an error.");
    expect(runNode.notes).toEqual([
      "Stopped: A required file could not be interpreted.",
      "1 problem in model output that was rejected and is not an answer",
    ]);
    const skippedNode = at(graph.nodes, 2);
    expect(skippedNode.id).toBe("uninterpreted:run-failed:advisory.txt:advisory");
    expect(skippedNode.summary).toBe("Could not be interpreted and was not used: " + skipped.reason);
    expect(skippedNode.facts).toEqual([
      { label: "Type", value: "Advisory" },
      { label: "Format", value: "text/plain" },
      { label: "Needed for an answer", value: "yes — the run could not finish without it" },
    ]);
    expect(graph.edges.filter((edge) => edge.type === "skipped")).toEqual([
      { id: "skipped:uninterpreted:run-failed:advisory.txt:advisory", from: "run:run-failed", to: skippedNode.id, type: "skipped", detail: skipped.reason },
    ]);
  });

  test("uses only the latest accepted result of a run", () => {
    const older = result(draft("unknown", []), { resultId: "res_older" });
    const latest = result(draft("affected", []), { resultId: "res_latest" });

    const graph = graphOf(view(run("completed"), { acceptedResults: [older, latest] }));

    expect(graph.nodes.filter((node) => node.type === "claim").map((node) => node.id)).toEqual(["claim:res_latest"]);
    expect(graph.edges.filter((edge) => edge.type === "produced")).toHaveLength(1);
  });

  test("draws a readable outline without hashes or raw locators", () => {
    const inventory = evidence("inventory.json", INVENTORY);
    const accepted = result(draft("affected", [citation("inventory.json", "/component/version", "inventory")]));

    const lines = formatMissionGraph(
      graphOf(view(run("completed"), { evidence: [inventory], acceptedResults: [accepted] })),
    );
    const text = lines.join("\n");

    expect(lines[0]).toBe("ODYSSEY evidence graph");
    expect(text).toContain("Mission:  Demo mission");
    expect(text).toContain("    Answers so far: affected");
    expect(text).toContain("└─ Run run-views — Answered affected. Supplied component satisfies the synthetic condition.");
    expect(text).toContain("│     State: completed | Source: Synthetic mock — not a real model's judgement");
    expect(text).toContain(`read → inventory.json (Inventory artifact, ${INVENTORY.length} bytes)`);
    expect(text).toContain("answer: affected");
    expect(text).toContain("✓ inventory.json › Component › Version = 1.4.2");
    expect(text).not.toContain("sha256:");
    expect(text).not.toContain("/component/version");
    expect(text).not.toContain("res_views");

    const empty = formatMissionGraph(buildMissionGraph({ title: "Empty", objective: "Nothing yet.", runs: [] })).join("\n");
    expect(empty).toContain("● Empty");
    expect(empty).toContain("Answers so far: none yet");
    expect(empty).toContain("(no runs yet)");
  });

  test("is deterministic for identical persisted state", () => {
    const inventory = evidence("inventory.json", INVENTORY);
    const runView = view(run("completed"), { evidence: [inventory], acceptedResults: [result(draft("affected", []))] });

    expect(buildMissionGraph({ title: "T", objective: "O", runs: [{ view: runView, domain: null }] })).toEqual(
      buildMissionGraph({ title: "T", objective: "O", runs: [{ view: runView, domain: null }] }),
    );
  });
});
