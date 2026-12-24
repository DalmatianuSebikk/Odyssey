export type {
  HalAdapterErrorCode,
  HalAdapterIdentity,
  HalAdapterResult,
  HalCapabilityProposal,
  HalConversationRequest,
  HalDomainReasoningRequest,
  HalEvidenceItem,
  HalExpansionRequest,
  HalMessage,
  HalMessageRole,
  HalModelAdapter,
  HalModelRequest,
  HalProviderKind,
  HalStreamHandlers,
  HalStreamPhase,
  HalStreamProgress,
  HalTrustedFraming,
  HalUntrustedOutput,
} from "./types.ts";
export { HalRuntime } from "./runtime.ts";
export {
  MockHalAdapter,
  createMockHalAdapter,
  mockStrategyKey,
} from "./mock-adapter.ts";
export type {
  MockDomainStrategy,
  MockDomainStrategyResult,
  MockHalAdapterOptions,
} from "./mock-adapter.ts";
export * from "./provider/index.ts";
