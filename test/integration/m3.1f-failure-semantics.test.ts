// M3.1F — validation failure semantics of the reasoning producer step. A rejected reasoning record
// set is never persisted and never reaches HAL or SAL in any form; optional computation failures
// stay distinguishable from record-validation failures, evidence-integrity conflicts and mandatory
// policy violations. The assessment itself is never blocked by the reasoning subsystem.
// M3.2B-2 narrows the original "nothing reaches the model" rule: only validated results and
// heuristic evaluations of the same run are compiled into the request as deterministic data.
import { describe, expect, test } from "bun:test";
import { join, resolve } from "node:path";
import type { HalRuntime } from "../../src/hal/index.ts";
import { ChandraSupervisor, createDefaultM0Policy } from "../../src/chandra/index.ts";
import {
  CODE_REVIEW_CAPABILITY,
  CODE_REVIEW_DCS_VERSION,
  CODE_REVIEW_DOMAIN_ID,
  CODE_REVIEW_DOMAIN_REVISION,
  CODE_REVIEW_REASONING_PRODUCER,
  StaticDomainRegistry,
  type DomainReasoningProducer,
} from "../../src/discovery/index.ts";
import { OdysseyHarness, createDefaultMockHalRuntime } from "../../src/harness/index.ts";
import { classifyReasoningRejection } from "../../src/harness/reasoning-producer.ts";
import { MonolithStore } from "../../src/monolith/index.ts";

const ROOT = resolve("fixtures/m2-code-review");
const CASE = join(ROOT, "case-01-unguarded");
const ARTIFACTS = [
  { sourceId: "review-contract.json", sourcePath: join(CASE, "review-contract.json"), artifactKind: "review-contract", mediaType: "application/json" },
  { sourceId: "source-file-app.py", sourcePath: join(CASE, "source-file-app.py"), artifactKind: "source-file", mediaType: "text/x-python" },
];

interface Rig {
  readonly store: MonolithStore;
  readonly harness: OdysseyHarness;
  readonly halRequests: readonly string[];
}

function createRig(missionId: string, producer?: DomainReasoningProducer): Rig {
  const store = new MonolithStore({ dbPath: ":memory:" });
  const domains =
    producer === undefined
      ? new StaticDomainRegistry([CODE_REVIEW_CAPABILITY])
      : new StaticDomainRegistry([{ ...CODE_REVIEW_CAPABILITY, reasoningProducer: producer }]);
  const base = createDefaultMockHalRuntime(domains);
  const halRequests: string[] = [];
  const halRuntime = new Proxy(base, {
    get(target, property, receiver) {
      if (property === "execute") {
        return (request: unknown) => {
          halRequests.push(JSON.stringify(request));
          return base.execute(request as never);
        };
      }
      return Reflect.get(target, property, receiver);
    },
  }) as HalRuntime;
  const harness = new OdysseyHarness({
    store,
    supervisor: new ChandraSupervisor(createDefaultM0Policy({ missionId, allowedFixtureRoots: [ROOT] })),
    registry: domains,
    halRuntime,
    now: () => "2026-12-14T00:00:00.000Z",
  });
  return { store, harness, halRequests };
}

async function run(rig: Rig, missionId: string) {
  const outcome = await rig.harness.runAssessment({
    missionId,
    objective: "Offline secure-code review",
    domainId: CODE_REVIEW_DOMAIN_ID,
    domainRevision: CODE_REVIEW_DOMAIN_REVISION,
    dcsVersion: CODE_REVIEW_DCS_VERSION,
    questionId: "trust-boundary-path",
    artifacts: ARTIFACTS,
  });
  expect(outcome.state).toBe("completed");
  expect(outcome.acceptedResult?.draft?.domainLabel ?? "none").toBe("unguarded-path");
  if (outcome.runId === null) throw new Error("completed run has no id");
  return { runId: outcome.runId, audits: rig.store.listAudit(missionId, outcome.runId) };
}

const DANGLING: DomainReasoningProducer = {
  ...CODE_REVIEW_REASONING_PRODUCER,
  derive: (input) => {
    const base = CODE_REVIEW_REASONING_PRODUCER.derive(input);
    const first = base.observations[0];
    if (first === undefined) return base;
    return {
      ...base,
      observations: [{ ...first, derivedFrom: [{ nodeKind: "evidence", nodeId: "ev_missing", relation: "derived-from" }] }, ...base.observations.slice(1)],
    };
  },
};

const THROWING: DomainReasoningProducer = {
  ...CODE_REVIEW_REASONING_PRODUCER,
  derive: () => {
    throw new Error("producer failure");
  },
};

describe("M3.1F validation failure semantics", () => {
  test("CHANDRA decision codes map to four distinguishable failure classes", () => {
    for (const code of ["mission-scope-mismatch", "attribution-source-spoofing", "missing-trusted-model-identity", "unknown-model-originated-record", "historical-lineage-truncated"]) {
      expect(classifyReasoningRejection(code)).toBe("mandatory-policy-violation");
    }
    for (const code of ["evidence-hash-mismatch", "evidence-not-in-scope", "evidence-attribution-conflict", "cross-mission-evidence-reference"]) {
      expect(classifyReasoningRejection(code)).toBe("evidence-integrity-conflict");
    }
    for (const code of ["dangling-reference", "derivation-cycle", "invalid-heuristic-record", "producing-run-mismatch"]) {
      expect(classifyReasoningRejection(code)).toBe("record-validation-failure");
    }
  });

  test("a rejected record set is not persisted, is audited with its class, and never blocks the assessment", async () => {
    const missionId = "m31f-rejected";
    const rig = createRig(missionId, DANGLING);
    const { runId, audits } = await run(rig, missionId);
    expect(rig.store.listReasoningRecords(missionId).length).toBe(0);
    const harnessAudits = audits.filter((audit) => audit.reasonCode === "reasoning-records-rejected");
    expect(harnessAudits.length).toBe(1);
    expect(harnessAudits[0]?.decision).toBe("deny");
    expect(harnessAudits[0]?.metadata.failureClass).toBe("record-validation-failure");
    expect(typeof harnessAudits[0]?.metadata.chandraCode).toBe("string");
    expect(harnessAudits[0]?.metadata.chandraCode).not.toBe("reasoning-record-set-valid");
    // CHANDRA's own deny decision is persisted as well.
    expect(audits.filter((audit) => audit.decision === "deny").length).toBeGreaterThanOrEqual(2);
    expect(rig.store.getRun(missionId, runId)?.state).toBe("completed");
  });

  test("an optional computation failure is audited as such, not as a validation rejection", async () => {
    const missionId = "m31f-throwing";
    const rig = createRig(missionId, THROWING);
    const { audits } = await run(rig, missionId);
    expect(rig.store.listReasoningRecords(missionId).length).toBe(0);
    const optional = audits.filter((audit) => audit.reasonCode === "optional-subsystem-failed");
    expect(optional.length).toBe(1);
    expect(optional[0]?.decision).toBe("deny");
    expect(audits.some((audit) => audit.reasonCode === "reasoning-records-rejected")).toBe(false);
  });

  test("raw reasoning records never reach HAL; validated results of the run arrive only as compiled deterministic data", async () => {
    // M3.2B-2: persisted results and heuristic evaluations of this run are compiled into the
    // HAL request as validated deterministic data. Observations and features never are.
    const recorded = createRig("m31f-hal-recorded", undefined);
    await run(recorded, "m31f-hal-recorded");
    expect(recorded.halRequests.length).toBeGreaterThan(0);
    for (const raw of recorded.halRequests) {
      for (const marker of ['"kind":"observation"', '"kind":"normalized-feature"']) {
        expect(raw.includes(marker)).toBe(false);
      }
      const request = JSON.parse(raw) as {
        reasoningResults?: readonly { readonly kind: string; readonly resultId: string }[];
        knowledgeReferences?: unknown;
      };
      expect(request.reasoningResults?.length ?? 0).toBeGreaterThan(0);
      for (const item of request.reasoningResults ?? []) {
        expect(item.kind === "reasoning-result" || item.kind === "heuristic-evaluation").toBe(true);
        expect(typeof item.resultId).toBe("string");
      }
      // No knowledge source is configured in this rig, so no reference material is compiled.
      expect(request.knowledgeReferences).toBeUndefined();
    }

    // A rejected record set is never persisted, so none of its records reach HAL in any form.
    const rejected = createRig("m31f-hal-rejected", DANGLING);
    await run(rejected, "m31f-hal-rejected");
    expect(rejected.halRequests.length).toBeGreaterThan(0);
    for (const raw of rejected.halRequests) {
      for (const marker of ['"kind":"observation"', '"kind":"normalized-feature"', '"kind":"heuristic-evaluation"', '"kind":"reasoning-result"']) {
        expect(raw.includes(marker)).toBe(false);
      }
      const request = JSON.parse(raw) as { reasoningResults?: readonly unknown[] };
      expect(request.reasoningResults ?? []).toHaveLength(0);
    }
    expect(new MonolithStore({ dbPath: ":memory:" }).listMissions().length).toBe(0);
  });
});
