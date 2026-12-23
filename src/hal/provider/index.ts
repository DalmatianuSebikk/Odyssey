export {
  BUILTIN_PROVIDER_PROFILES,
  DEFAULT_PROVIDER_MAX_RETRIES,
  DEFAULT_PROVIDER_TIMEOUT_MS,
  HalConfigError,
  MAX_PROVIDER_RETRIES,
  MAX_PROVIDER_TIMEOUT_MS,
  PROVIDER_IDLE_TIMEOUT_MS,
  MIN_PROVIDER_TIMEOUT_MS,
  buildEffectiveProviderSnapshot,
  extractProviderHost,
  listAvailableProfiles,
  loadHalConfigFile,
  parseHalConfigJson,
  resolveProfileCredential,
  resolveProviderProfile,
  validateProviderProfile,
  type EffectiveProviderSettingsSnapshot,
  type HalConfigFile,
  type ProviderProfile,
  type ProviderProfileOverrides,
} from "./profile.ts";

export {
  parseSseStream,
  type SseEvent,
  type SseParseStats,
} from "./sse.ts";

export {
  MAX_PROVIDER_RESPONSE_BYTES,
  createFetchHalTransport,
  executeWithRetries,
  readBoundedResponseText,
  type EgressGateDecision,
  type HalHttpRequest,
  type HalHttpRequestMetadata,
  type HalHttpResponse,
  type HalTransport,
  type HalTransportDecision,
  type RetryExecutionResult,
} from "./transport.ts";

export {
  OPENAI_COMPATIBLE_OVERLAP_SEMANTICS,
  buildOpenAiChatBody,
  buildOpenAiChatUrl,
  buildOpenAiModelsUrl,
  extractOpenAiUsage,
  parseOpenAiChatResponse,
  parseOpenAiChatStream,
  parseOpenAiModelsResponse,
  type DiscoveredProviderModel,
  type ParsedProviderTextResponse,
} from "./openai-compatible.ts";

export {
  ANTHROPIC_API_VERSION,
  ANTHROPIC_COMPATIBLE_OVERLAP_SEMANTICS,
  buildAnthropicMessagesBody,
  buildAnthropicMessagesUrl,
  buildAnthropicModelsUrl,
  extractAnthropicUsage,
  parseAnthropicMessagesResponse,
  parseAnthropicMessagesStream,
  parseAnthropicModelsResponse,
} from "./anthropic.ts";

export {
  buildDomainReasoningMessages,
  parseDomainReasoningResponse,
} from "./prompt.ts";

export {
  ProviderHalAdapter,
  listProviderModels,
  type ProviderHalAdapterOptions,
  type ProviderModelDiscoveryResult,
} from "./adapter.ts";
