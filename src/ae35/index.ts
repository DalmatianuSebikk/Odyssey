export {
  AE35_ESTIMATOR_METHOD,
  estimateStructuredUnits,
  estimateTextUnits,
} from "./estimator.ts";

export {
  ANTHROPIC_OVERLAP_SEMANTICS,
  OPENAI_OVERLAP_SEMANTICS,
  UNKNOWN_PROVIDER_OVERLAP_SEMANTICS,
  aggregateUsageRecords,
  createUnknownProviderUsage,
  createUsageRecord,
  normalizeProviderUsage,
  type AggregatedUsageSummary,
  type RawProviderUsageInput,
} from "./usage.ts";

export {
  AE35_KNOWLEDGE_SELECTION_METHOD,
  compileContext,
  compileConversationContext,
  toContextReasoningResultItem,
  type CompiledContextRequest,
  type CompiledConversationMessage,
  type CompiledDomainContext,
  type CompiledUntrustedEvidenceItem,
  type ContextCompilationMetrics,
  type ContextCompileInput,
  type ContextCompileResult,
  type ConversationContextCompileInput,
  type ConversationContextCompileResult,
  type ConversationContextMetrics,
} from "./compiler.ts";

// M3.2B-3 quality-first context budgets: profiles, custom allocations and
// provider-aware clamping (requested vs effective allocations).
export {
  AE35_BUDGET_METHOD,
  ContextBudgetError,
  parseConsumerContextConfig,
  parseContextBudgetConfiguration,
  recommendContextProfile,
  resolveContextBudget,
  generationOptions,
  type ResolveContextBudgetInput,
} from "./budget.ts";

export { planCollectionRead, type CollectionRead } from "./collection.ts";
export {
  detectSmartPipeProfile,
  smartPipeOutput,
  type SmartPipeOptions,
  type SmartPipeProfile,
  type SmartPipeResult,
} from "./smart-pipe.ts";
export {
  ConversationMemoryDistiller,
  parseDistilledMemoryReply,
  type ConversationMemoryDistillerOptions,
  type MemoryDistillJob,
  type ParsedDistilledMemory,
} from "./memory-distiller.ts";
export { extractTurnDigest } from "./working-context.ts";
