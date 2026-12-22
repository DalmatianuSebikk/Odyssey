/**
 * M3.1C heuristic registry: versioned registration, duplicate and incompatible
 * definitions, structural validation and declared-dependency resolution.
 */

import { describe, expect, test } from "bun:test";
import { MISSION_FAMILIES, type HeuristicDefinition } from "../../src/contracts/index.ts";
import {
  DEMO_DIGEST_MATCH,
  DEMO_DOCUMENT_INTEGRITY,
  DEMO_SIZE_MATCH,
  HeuristicRegistry,
  HeuristicRegistryError,
  MEAN,
  Z_SCORE,
  createDemoHeuristicRegistry,
  type ComposedHeuristic,
  type DeterministicHeuristic,
  type MathPrimitive,
} from "../../src/reasoning/index.ts";

const DIGEST = { heuristicId: DEMO_DIGEST_MATCH.definition.heuristicId, version: DEMO_DIGEST_MATCH.definition.version };
const SIZE = { heuristicId: DEMO_SIZE_MATCH.definition.heuristicId, version: DEMO_SIZE_MATCH.definition.version };

function minimal(): DeterministicHeuristic {
  return {
    kind: "deterministic",
    evaluationMode: "deterministic-heuristic",
    definition: {
      kind: "heuristic-definition",
      heuristicId: "test.minimal",
      version: "1.0.0",
      name: "Minimal test heuristic",
      domainId: "cross-domain",
      missionFamilies: MISSION_FAMILIES,
      description: "Deterministic test heuristic.",
      requiredFeatureNames: ["a"],
      applicabilityConditions: [],
      assumptions: [],
      limitations: ["Test only."],
      outputSemantics: "No measurement; no probability.",
    },
    inputs: [{ featureName: "a", schemaVersion: "1", valueKind: "number" }],
    dependencies: [],
    propositions: [{ propositionKey: "test.minimal.p", description: "p" }],
    evaluate: () => ({ kind: "computed", measurement: null, interpretation: "ok", gaps: [] }),
  };
}

function variant(
  definition: Partial<HeuristicDefinition>,
  overrides: Partial<DeterministicHeuristic> = {},
): DeterministicHeuristic {
  const base = minimal();
  return { ...base, ...overrides, definition: { ...base.definition, ...definition } };
}

function composed(overrides: Partial<ComposedHeuristic> = {}): ComposedHeuristic {
  return {
    kind: "composed",
    operator: "and",
    evaluationMode: "deterministic-heuristic",
    definition: {
      ...minimal().definition,
      heuristicId: "test.composed",
      name: "Composed test heuristic",
      description: "Composed test heuristic.",
      requiredFeatureNames: [...DEMO_DOCUMENT_INTEGRITY.definition.requiredFeatureNames],
      outputSemantics: "Four-valued composition.",
    },
    inputs: [...DEMO_DOCUMENT_INTEGRITY.inputs],
    dependencies: [
      { kind: "heuristic", ...DIGEST },
      { kind: "heuristic", ...SIZE },
    ],
    propositions: [{ propositionKey: "test.composed.p", description: "p" }],
    components: [DIGEST, SIZE],
    ...overrides,
  };
}

/** Registers and returns the registry error code, or "no-error". */
function errorCode(register: () => unknown): string {
  try {
    register();
    return "no-error";
  } catch (error) {
    expect(error instanceof HeuristicRegistryError).toBe(true);
    return (error as HeuristicRegistryError).code;
  }
}

describe("heuristic registry", () => {
  test("registers versioned definitions and resolves them by reference or by object", () => {
    const registry = createDemoHeuristicRegistry();
    expect(registry.list().map((entry) => entry.heuristicId)).toEqual([
      "demo.document.digest-match",
      "demo.document.integrity",
      "demo.document.size-match",
      "demo.token.length-outlier",
    ]);
    expect(registry.has(DIGEST.heuristicId, DIGEST.version)).toBe(true);
    expect(registry.has(DIGEST.heuristicId, "2.0.0")).toBe(false);
    const resolved = registry.resolve({ ...SIZE });
    expect(/^sha256:[0-9a-f]{64}$/.test(resolved?.descriptorDigest ?? "")).toBe(true);
    expect(registry.resolve(DEMO_DIGEST_MATCH)?.heuristic).toBe(DEMO_DIGEST_MATCH);
    expect(registry.resolve({ heuristicId: "nope", version: "1.0.0" })).toBeNull();
  });

  test("re-registering an identical definition is idempotent", () => {
    const registry = createDemoHeuristicRegistry();
    expect(registry.register(DEMO_SIZE_MATCH)).toBe("already-registered");
    expect(registry.list()).toHaveLength(4);
  });

  test("the same identity with a different descriptor is a duplicate definition", () => {
    const registry = createDemoHeuristicRegistry();
    const changed: DeterministicHeuristic = {
      ...DEMO_SIZE_MATCH,
      definition: { ...DEMO_SIZE_MATCH.definition, description: "changed" },
    };
    expect(errorCode(() => registry.register(changed))).toBe("duplicate-definition");
    expect(registry.list()).toHaveLength(4);
  });

  test("different versions of one heuristic coexist", () => {
    const registry = new HeuristicRegistry();
    expect(registry.register(DEMO_SIZE_MATCH)).toBe("registered");
    const v2: DeterministicHeuristic = {
      ...DEMO_SIZE_MATCH,
      definition: { ...DEMO_SIZE_MATCH.definition, version: "2.0.0" },
    };
    expect(registry.register(v2)).toBe("registered");
    expect(registry.has(SIZE.heuristicId, "1.0.0")).toBe(true);
    expect(registry.has(SIZE.heuristicId, "2.0.0")).toBe(true);
  });

  test("a definition that fails the contract validator is rejected", () => {
    const registry = new HeuristicRegistry();
    expect(errorCode(() => registry.register(variant({ limitations: [] })))).toBe("invalid-definition");
    expect(errorCode(() => registry.register(variant({ missionFamilies: [] })))).toBe("invalid-definition");
    expect(registry.list()).toHaveLength(0);
  });

  test("structurally inconsistent heuristics are rejected", () => {
    const registry = new HeuristicRegistry();
    expect(errorCode(() => registry.register(variant({}, { inputs: [] })))).toBe("invalid-heuristic");
    expect(errorCode(() => registry.register(variant({ requiredFeatureNames: ["b"] })))).toBe("invalid-heuristic");
    expect(
      errorCode(() =>
        registry.register(
          variant({}, {
            propositions: [
              { propositionKey: "p", description: "d" },
              { propositionKey: "p", description: "d" },
            ],
          }),
        ),
      ),
    ).toBe("invalid-heuristic");
    expect(registry.list()).toHaveLength(0);
  });

  test("composed heuristics must be well formed", () => {
    const registry = createDemoHeuristicRegistry();
    expect(errorCode(() => registry.register(composed({ operator: "not" })))).toBe("invalid-heuristic");
    expect(errorCode(() => registry.register(composed({ components: [DIGEST, DIGEST] })))).toBe("invalid-heuristic");
    expect(
      errorCode(() => registry.register(composed({ dependencies: [{ kind: "heuristic", ...DIGEST }] }))),
    ).toBe("invalid-heuristic");
  });

  test("a composition may not exceed the component bound", () => {
    const registry = new HeuristicRegistry();
    const refs: { heuristicId: string; version: string }[] = [];
    for (let index = 0; index < 9; index += 1) {
      const heuristic = variant({ heuristicId: `test.min-${index}` });
      registry.register(heuristic);
      refs.push({ heuristicId: `test.min-${index}`, version: "1.0.0" });
    }
    const dependencies = refs.map((ref) => ({ kind: "heuristic" as const, ...ref }));
    expect(errorCode(() => registry.register(composed({ components: refs, dependencies })))).toBe("invalid-heuristic");
  });

  test("dependencies must resolve to registered primitives and heuristics", () => {
    const registry = new HeuristicRegistry();
    expect(
      errorCode(() =>
        registry.register(variant({}, { dependencies: [{ kind: "math-primitive", algorithmId: "nope", version: "1.0.0" }] })),
      ),
    ).toBe("unresolved-dependency");
    expect(
      errorCode(() =>
        registry.register(
          variant({}, { dependencies: [{ kind: "math-primitive", algorithmId: Z_SCORE.algorithm.algorithmId, version: "9.9.9" }] }),
        ),
      ),
    ).toBe("unresolved-dependency");
    expect(errorCode(() => registry.register(composed()))).toBe("unresolved-dependency");
    registry.register(DEMO_DIGEST_MATCH);
    registry.register(DEMO_SIZE_MATCH);
    expect(registry.register(composed())).toBe("registered");
  });

  test("the registry resolves dependencies against its configured primitive catalog", () => {
    const registry = new HeuristicRegistry({ mathPrimitives: [MEAN] });
    const depends = (primitive: MathPrimitive): DeterministicHeuristic =>
      variant({}, {
        dependencies: [
          { kind: "math-primitive", algorithmId: primitive.algorithm.algorithmId, version: primitive.algorithm.version },
        ],
      });
    expect(registry.register(depends(MEAN))).toBe("registered");
    expect(errorCode(() => registry.register(depends(Z_SCORE)))).toBe("unresolved-dependency");
  });
});
