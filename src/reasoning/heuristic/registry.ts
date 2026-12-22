/**
 * M3.1C heuristic registry: versioned, dependency-checked registration of heuristic definitions.
 *
 * A heuristic can only be evaluated after it has been registered, so a `heuristicId@version`
 * always resolves to one known definition with resolved dependencies. Re-registering the same
 * descriptor is idempotent; re-registering the same id and version with a different descriptor
 * is rejected. History is never rewritten: a changed definition must use a new version.
 *
 * The registry is also the single trusted source for the versioned mathematics a computation may
 * run: the deterministic math primitives (since M3.1B) and the experimental statistical operations
 * (since M3.2A). Callers name an `id@version`; the registered implementation is what executes.
 */

import {
  hashCanonicalValue,
  validateHeuristicDefinition,
  type FeatureValueKind,
  type Sha256Digest,
  type ValidationIssue,
} from "../../contracts/index.ts";
import { MATH_PRIMITIVES, type MathPrimitive } from "../primitives.ts";
import { STATISTICAL_OPERATIONS, type StatisticalOperation } from "../statistical.ts";
import { COMPOSITION_OPERATORS, type CompositionOperator } from "./composition.ts";
import {
  DEFAULT_HEURISTIC_EVALUATION_LIMITS,
  type ComposedHeuristic,
  type DeterministicHeuristic,
  type Heuristic,
  type HeuristicComponentRef,
  type HeuristicInputSpec,
  type HeuristicRef,
} from "./types.ts";

export type HeuristicRegistryErrorCode =
  /** The registration object itself is malformed. */
  | "invalid-heuristic"
  /** The embedded `HeuristicDefinition` violates the reasoning contract. */
  | "invalid-definition"
  /** The same heuristicId and version were already registered with a different descriptor. */
  | "duplicate-definition"
  /** A declared dependency is not an available primitive or a registered heuristic. */
  | "unresolved-dependency"
  /** A lookup named a heuristic that is not registered. */
  | "unknown-heuristic";

export class HeuristicRegistryError extends Error {
  readonly code: HeuristicRegistryErrorCode;
  readonly issues: readonly ValidationIssue[];

  constructor(code: HeuristicRegistryErrorCode, message: string, issues: readonly ValidationIssue[] = []) {
    super(message);
    this.name = "HeuristicRegistryError";
    this.code = code;
    this.issues = issues;
  }
}

export interface RegisteredHeuristic {
  readonly heuristic: Heuristic;
  /** Digest of the canonical descriptor (everything but the evaluation method body). */
  readonly descriptorDigest: Sha256Digest;
}

/** Identity of a mathematical implementation the registry holds. */
export interface MathPrimitiveIdentity {
  readonly algorithmId: string;
  readonly version: string;
}

const VALUE_KINDS: readonly FeatureValueKind[] = ["boolean", "number", "string", "categorical", "null"];
const EVALUATION_MODES = ["deterministic-heuristic", "deterministic-symbolic"] as const;
const DEPENDENCY_KINDS = ["math-primitive", "heuristic"] as const;

function isPositiveLimit(value: unknown): boolean {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/** Structural checks of the registration object; the definition contract is checked separately. */
function structureIssues(heuristic: Heuristic): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const reject = (message: string): void => {
    issues.push({ code: "invalid-heuristic", message });
  };

  if (heuristic === null || typeof heuristic !== "object") {
    reject("A heuristic must be an object.");
    return issues;
  }
  const kind = (heuristic as { kind?: unknown }).kind;
  if (kind !== "deterministic" && kind !== "composed") {
    reject(`Heuristic.kind must be "deterministic" or "composed"; received ${String(kind)}.`);
    return issues;
  }
  if (heuristic.kind === "deterministic" && typeof heuristic.evaluate !== "function") {
    reject('A heuristic with kind "deterministic" must provide an evaluate(input, context) method.');
  }
  if (!(EVALUATION_MODES as readonly string[]).includes(heuristic.evaluationMode)) {
    reject(`Heuristic.evaluationMode must be one of ${EVALUATION_MODES.join(", ")}.`);
  }

  // Required input representations.
  const inputs = heuristic.inputs as readonly HeuristicInputSpec[];
  if (!Array.isArray(inputs) || inputs.length === 0) {
    reject("A heuristic must declare at least one required input representation.");
  } else {
    const names = new Set<string>();
    for (const spec of inputs) {
      if (
        spec === null ||
        typeof spec !== "object" ||
        typeof spec.featureName !== "string" ||
        spec.featureName.length === 0 ||
        typeof spec.schemaVersion !== "string" ||
        spec.schemaVersion.length === 0 ||
        !VALUE_KINDS.includes(spec.valueKind)
      ) {
        reject("Every input spec requires a featureName, a schemaVersion and a valid valueKind.");
        continue;
      }
      if (names.has(spec.featureName)) {
        reject(`Input feature name "${spec.featureName}" is declared more than once.`);
      }
      names.add(spec.featureName);
    }
    const required = new Set(heuristic.definition?.requiredFeatureNames ?? []);
    for (const name of names) {
      if (!required.has(name)) {
        reject(`Input "${name}" is not listed in the definition's requiredFeatureNames.`);
      }
    }
    for (const name of required) {
      if (!names.has(name)) {
        reject(`Required feature "${name}" has no input spec.`);
      }
    }
  }

  // Declared dependencies.
  const dependencies = heuristic.dependencies as readonly { kind: string; algorithmId?: string; heuristicId?: string; version: string }[];
  if (!Array.isArray(dependencies)) {
    reject("Heuristic.dependencies must be an array.");
  } else {
    const seen = new Set<string>();
    for (const dependency of dependencies) {
      if (
        dependency === null ||
        typeof dependency !== "object" ||
        !(DEPENDENCY_KINDS as readonly string[]).includes(dependency.kind)
      ) {
        reject("Every dependency must have kind \"math-primitive\" or \"heuristic\".");
        continue;
      }
      const targetId =
        dependency.kind === "math-primitive" ? dependency.algorithmId : dependency.heuristicId;
      if (
        typeof targetId !== "string" ||
        targetId.length === 0 ||
        typeof dependency.version !== "string" ||
        dependency.version.length === 0
      ) {
        reject("Every dependency requires a non-empty target id and version.");
        continue;
      }
      const key = `${dependency.kind}:${targetId}@${dependency.version}`;
      if (seen.has(key)) {
        reject(`Dependency "${key}" is declared more than once.`);
      }
      seen.add(key);
    }
  }

  // Propositions the heuristic may issue verdicts for.
  const propositions = heuristic.propositions as readonly { propositionKey: string; description: string }[];
  if (!Array.isArray(propositions)) {
    reject("Heuristic.propositions must be an array.");
  } else {
    const keys = new Set<string>();
    for (const proposition of propositions) {
      if (
        proposition === null ||
        typeof proposition !== "object" ||
        typeof proposition.propositionKey !== "string" ||
        proposition.propositionKey.length === 0 ||
        typeof proposition.description !== "string" ||
        proposition.description.length === 0
      ) {
        reject("Every proposition requires a non-empty propositionKey and description.");
        continue;
      }
      if (keys.has(proposition.propositionKey)) {
        reject(`Proposition "${proposition.propositionKey}" is declared more than once.`);
      }
      keys.add(proposition.propositionKey);
    }
  }

  if (heuristic.applicableDomainIds !== undefined && !Array.isArray(heuristic.applicableDomainIds)) {
    reject("Heuristic.applicableDomainIds must be an array when present.");
  }

  if (heuristic.kind === "deterministic") {
    const limits = (heuristic as DeterministicHeuristic).limits;
    if (limits !== undefined) {
      for (const field of ["maxInputFeatures", "maxPrimitiveCalls", "maxComponents"] as const) {
        const value = limits[field];
        if (value !== undefined && !isPositiveLimit(value)) {
          reject(`Declared limit ${field} must be a positive finite number.`);
        }
      }
      if (limits.primitiveLimits !== undefined) {
        for (const field of ["maxSamples", "maxStringLength", "maxPairwiseCells", "maxSetSize"] as const) {
          const value = limits.primitiveLimits[field];
          if (value !== undefined && !isPositiveLimit(value)) {
            reject(`Declared primitive limit ${field} must be a positive finite number.`);
          }
        }
      }
    }
  } else {
    const composed = heuristic as ComposedHeuristic;
    if (!(COMPOSITION_OPERATORS as readonly CompositionOperator[]).includes(composed.operator)) {
      reject(`Composed heuristic operator must be one of ${COMPOSITION_OPERATORS.join(", ")}.`);
    }
    const components = composed.components;
    if (!Array.isArray(components) || components.length === 0) {
      reject("A composed heuristic requires at least one component.");
    } else {
      if (components.length > DEFAULT_HEURISTIC_EVALUATION_LIMITS.maxComponents) {
        reject(
          `A composed heuristic allows at most ${DEFAULT_HEURISTIC_EVALUATION_LIMITS.maxComponents} components; received ${components.length}.`,
        );
      }
      if (composed.operator === "not" && components.length !== 1) {
        reject('A composed heuristic with operator "not" requires exactly one component.');
      }
      const seen = new Set<string>();
      for (const component of components) {
        if (
          component === null ||
          typeof component !== "object" ||
          typeof component.heuristicId !== "string" ||
          component.heuristicId.length === 0 ||
          typeof component.version !== "string" ||
          component.version.length === 0
        ) {
          reject("Every component requires a non-empty heuristicId and version.");
          continue;
        }
        const key = `${component.heuristicId}@${component.version}`;
        if (seen.has(key)) {
          reject(`Component "${key}" is listed more than once.`);
        }
        seen.add(key);
        const declared = (heuristic.dependencies as readonly { kind: string; heuristicId?: string; version: string }[]).some(
          (dependency) =>
            dependency.kind === "heuristic" &&
            dependency.heuristicId === component.heuristicId &&
            dependency.version === component.version,
        );
        if (!declared) {
          reject(`Component "${key}" must also be declared as a heuristic dependency.`);
        }
      }
    }
  }

  return issues;
}

/** Canonical descriptor: everything that identifies a definition except the method body. */
function descriptorOf(heuristic: Heuristic): unknown {
  const base = {
    definition: heuristic.definition,
    inputs: heuristic.inputs,
    dependencies: heuristic.dependencies,
    propositions: heuristic.propositions,
    applicableDomainIds: heuristic.applicableDomainIds ?? null,
    evaluationMode: heuristic.evaluationMode,
  };
  return heuristic.kind === "deterministic"
    ? { ...base, kind: heuristic.kind, limits: heuristic.limits ?? null }
    : {
        ...base,
        kind: heuristic.kind,
        operator: heuristic.operator,
        components: heuristic.components,
      };
}

function refOf(ref: HeuristicRef): HeuristicComponentRef {
  return "kind" in ref
    ? { heuristicId: ref.definition.heuristicId, version: ref.definition.version }
    : { heuristicId: ref.heuristicId, version: ref.version };
}

export class HeuristicRegistry {
  private readonly entries = new Map<string, RegisteredHeuristic>();
  private readonly mathPrimitives: readonly MathPrimitive[];
  private readonly statisticalOperations: readonly StatisticalOperation[];

  constructor(
    options: {
      mathPrimitives?: readonly MathPrimitive[];
      statisticalOperations?: readonly StatisticalOperation[];
    } = {},
  ) {
    this.mathPrimitives = options.mathPrimitives ?? MATH_PRIMITIVES;
    this.statisticalOperations = options.statisticalOperations ?? STATISTICAL_OPERATIONS;
  }

  /**
   * Register a heuristic. Dependencies must already be available, so composition graphs are
   * acyclic by construction. Returns "already-registered" when the identical descriptor repeats.
   */
  register(heuristic: Heuristic): "registered" | "already-registered" {
    const structure = structureIssues(heuristic);
    if (structure.length > 0) {
      throw new HeuristicRegistryError(
        "invalid-heuristic",
        `Heuristic "${heuristic?.definition?.heuristicId ?? "?"}" is malformed: ${structure.map((issue) => issue.message).join(" ")}`,
        structure,
      );
    }

    const definition = validateHeuristicDefinition(heuristic.definition);
    if (!definition.valid) {
      throw new HeuristicRegistryError(
        "invalid-definition",
        `Heuristic "${heuristic.definition.heuristicId}@${heuristic.definition.version}" has an invalid definition: ${definition.issues.map((issue) => `${issue.code} (${issue.message})`).join("; ")}`,
        definition.issues,
      );
    }

    for (const dependency of heuristic.dependencies) {
      if (dependency.kind === "math-primitive") {
        if (this.resolveMathPrimitive(dependency.algorithmId, dependency.version) === null) {
          throw new HeuristicRegistryError(
            "unresolved-dependency",
            `Heuristic "${heuristic.definition.heuristicId}@${heuristic.definition.version}" depends on unregistered mathematical primitive "${dependency.algorithmId}@${dependency.version}".`,
          );
        }
      } else if (!this.entries.has(`${dependency.heuristicId}@${dependency.version}`)) {
        throw new HeuristicRegistryError(
          "unresolved-dependency",
          `Heuristic "${heuristic.definition.heuristicId}@${heuristic.definition.version}" depends on unregistered heuristic "${dependency.heuristicId}@${dependency.version}".`,
        );
      }
    }

    const key = `${heuristic.definition.heuristicId}@${heuristic.definition.version}`;
    const descriptorDigest = hashCanonicalValue(descriptorOf(heuristic)) as Sha256Digest;
    const existing = this.entries.get(key);
    if (existing !== undefined) {
      if (existing.descriptorDigest !== descriptorDigest) {
        throw new HeuristicRegistryError(
          "duplicate-definition",
          `Heuristic "${key}" is already registered with a different descriptor; a changed definition requires a new version.`,
        );
      }
      return "already-registered";
    }
    this.entries.set(key, { heuristic, descriptorDigest });
    return "registered";
  }

  /** Resolve a reference to its registered definition; null when the id and version are unknown. */
  resolve(ref: HeuristicRef): RegisteredHeuristic | null {
    const { heuristicId, version } = refOf(ref);
    return this.entries.get(`${heuristicId}@${version}`) ?? null;
  }

  has(heuristicId: string, version: string): boolean {
    return this.entries.has(`${heuristicId}@${version}`);
  }

  /** Registered definitions, sorted by heuristicId then version. */
  list(): readonly HeuristicComponentRef[] {
    return [...this.entries.keys()]
      .map((key) => {
        const separator = key.lastIndexOf("@");
        return { heuristicId: key.slice(0, separator), version: key.slice(separator + 1) };
      })
      .sort((left, right) =>
        left.heuristicId === right.heuristicId
          ? left.version.localeCompare(right.version)
          : left.heuristicId.localeCompare(right.heuristicId),
      );
  }

  /**
   * Resolve a mathematical algorithm identity to the implementation this registry trusts.
   * An identity is a name: evaluation paths must run the returned object and never an
   * implementation a caller passes under that name. Null when the identity is not held.
   */
  resolveMathPrimitive(algorithmId: string, version: string): MathPrimitive | null {
    return (
      this.mathPrimitives.find(
        (primitive) =>
          primitive.algorithm.algorithmId === algorithmId && primitive.algorithm.version === version,
      ) ?? null
    );
  }

  /** Mathematical identities this registry trusts, in the order it holds them. */
  listMathPrimitives(): readonly MathPrimitiveIdentity[] {
    return this.mathPrimitives.map((primitive) => ({
      algorithmId: primitive.algorithm.algorithmId,
      version: primitive.algorithm.version,
    }));
  }

  /**
   * Resolve a statistical operation identity to the implementation this registry
   * trusts (M3.2A). As with primitives, an identity is a name: callers never
   * supply the implementation. Null when the identity is not held.
   */
  resolveStatisticalOperation(algorithmId: string, version: string): StatisticalOperation | null {
    return (
      this.statisticalOperations.find(
        (operation) => operation.algorithm.algorithmId === algorithmId && operation.algorithm.version === version,
      ) ?? null
    );
  }

  /** Statistical operation identities this registry trusts, in the order it holds them. */
  listStatisticalOperations(): readonly MathPrimitiveIdentity[] {
    return this.statisticalOperations.map((operation) => ({
      algorithmId: operation.algorithm.algorithmId,
      version: operation.algorithm.version,
    }));
  }
}
