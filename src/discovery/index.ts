import { CVE_APPLICABILITY_CAPABILITY } from "./cve-applicability/index.ts";
import { PHISHING_CAPABILITY } from "./phishing/index.ts";
import { CODE_REVIEW_CAPABILITY } from "./source-code-review/index.ts";
import { DEMO_HEURISTICS, HeuristicRegistry } from "../reasoning/index.ts";
import type {
  DomainCapability,
  DomainReasoningDerivation,
  DomainReasoningDerivationInput,
  DomainReasoningProducer,
} from "./types.ts";

export type { DomainHeuristicKnowledge, HeuristicMaturity } from "./types.ts";
export type {
  ArtifactStructureInspection,
  DomainCapability,
  DomainPinRequest,
  DomainReasoningDerivation,
  DomainReasoningDerivationInput,
  DomainReasoningProducer,
  MockDraftSynthesisInput,
  MockDraftSynthesisResult,
  RepresentationClassification,
} from "./types.ts";

export * from "./cve-applicability/index.ts";
export * from "./phishing/index.ts";
export * from "./source-code-review/index.ts";
// The dedicated engagement workflow owns operational domain entry and authorization.
export * from "./web-engagement/index.ts";

/**
 * Static domain registry (no dynamic plugin loading or filesystem scanning).
 * Exposes registered DomainCapability modules by domainId for application composition.
 */
export class StaticDomainRegistry {
  private readonly capabilities: ReadonlyMap<string, DomainCapability>;

  constructor(capabilities: readonly DomainCapability[]) {
    const map = new Map<string, DomainCapability>();
    for (const cap of capabilities) {
      const id = cap.declaration.domainId;
      if (map.has(id)) {
        throw new Error(`Duplicate domain registration for "${id}".`);
      }
      map.set(id, cap);
    }
    this.capabilities = map;
  }

  get(domainId: string): DomainCapability | null {
    return this.capabilities.get(domainId) ?? null;
  }

  listDomainIds(): readonly string[] {
    return [...this.capabilities.keys()].sort();
  }

  listCapabilities(): readonly DomainCapability[] {
    return [...this.capabilities.values()];
  }
}

export function createDefaultDomainRegistry(): StaticDomainRegistry {
  return new StaticDomainRegistry([CVE_APPLICABILITY_CAPABILITY, PHISHING_CAPABILITY, CODE_REVIEW_CAPABILITY]);
}

/**
 * Composition root of the reasoning registry (M3.1E). Registers the heuristics of every
 * integrated domain producer first, then the offline demonstration definitions. The
 * harness (evaluation) and the web read model (inspection) share one instance.
 */
export function createReasoningRegistry(
  domains: StaticDomainRegistry = createDefaultDomainRegistry(),
): HeuristicRegistry {
  const registry = new HeuristicRegistry();
  for (const capability of domains.listCapabilities()) {
    const producer = capability.reasoningProducer;
    if (!producer) continue;
    for (const heuristic of producer.heuristics) registry.register(heuristic);
  }
  for (const heuristic of DEMO_HEURISTICS) registry.register(heuristic);
  return registry;
}
