import type { MissionReport } from "../contracts/mission-report.ts";
import type {
  ArtifactTrustClass,
  ContextDependencySummaryItem,
  ContextHistoricalContextItem,
  ContextKnowledgeReference,
  ContextOmission,
  ContextReasoningResultItem,
  ConversationMessageRole,
  EvidenceBasis,
  EvidenceId,
  LocatorSyntax,
  MissionId,
  ProviderCallTelemetry,
  ProviderTokenUsage,
  RunId,
  Sha256Digest,
  UnsupportedRepresentationRecord,
} from "../contracts/index.ts";

export type HalProviderKind = "mock" | "provider";

export interface HalAdapterIdentity {
  readonly adapterId: string;
  readonly providerKind: HalProviderKind;
  readonly modelIdentity: string;
  readonly syntheticMock: boolean;
}

export type HalMessageRole = ConversationMessageRole;

export interface HalMessage {
  readonly role: HalMessageRole;
  readonly content: string;
}

/**
 * Untrusted evidence item supplied to HAL from AE-35's compiled context.
 * Structurally compatible with AE-35's CompiledEvidenceItem without coupling HAL to AE-35.
 */
export interface HalEvidenceItem {
  readonly relationships?: readonly import("../contracts/types.ts").SourceComparison[];
  readonly evidenceId: EvidenceId;
  readonly artifactKind: string;
  readonly mediaType: string;
  readonly sourceId: string;
  readonly sourceRevision: string | null;
  readonly contentHash: Sha256Digest;
  readonly basis: EvidenceBasis;
  readonly synthetic: boolean;
  readonly trustClass: ArtifactTrustClass;
  readonly rawContent: string;
}

export interface HalTrustedFraming {
  readonly objective: string;
  readonly domainId: string;
  readonly domainRevision: string;
  readonly dcsVersion: string;
  readonly questionId: string;
  readonly questionDescription: string;
  readonly nonGoals: readonly string[];
  readonly allowedLabels: readonly string[] | null;
  readonly requiredEvidenceRoles: readonly string[];
  readonly rulesSummary: readonly string[];
  readonly dataBoundaryNotice: string;
  /** Locator grammar the domain's citations must use. Defaults to `json-pointer`. */
  readonly locatorSyntax?: LocatorSyntax;
}

export interface HalConversationRequest {
  /** Host-only proposal binding; never serialized in the provider message body. */
  readonly proposalScope?: {readonly conversationId:string;readonly operatorMessageId:string};
  /** Explicit structured operator output; supported local providers receive a JSON constraint. */
  readonly responseFormat?: "json-object";
  readonly diagnosticReviewer?:"sal";
  readonly prefixScope?:string;
  /** Explicit window override for protocols that require a generation maximum. */
  readonly generationWindow?: number | null;
  /** Explicit wire ceiling including reasoning. Unset means automatic. */
  readonly outputReservation?: number;
  readonly mode: "conversation";
  readonly missionId: MissionId;
  readonly runId: RunId | null;
  readonly messages: readonly HalMessage[];
  readonly allowedCapabilities?: readonly string[];
}

/** An exact host-selected action candidate. Source and purpose are supplied by HAL for script authoring. */
export interface HalAssessmentChoice {
  readonly id: string;
  readonly capabilityId: string;
  readonly parameters: Readonly<Record<string, unknown>>;
}

export interface HalDomainReasoningRequest {
  /** Independent, read-only synthetic response critique, using the bounded assessment protocol. */
  readonly assessmentCritique?: true;
  readonly assessmentCritiqueAttempt?: 1 | 2 | 3;
  readonly assessmentProfileReview?: import("../contracts/assessment-cognition.ts").AssessmentProfileResultPin;
  readonly assessmentMcpReview?: { readonly manifestDigest: import("../contracts/types.ts").Sha256Digest; readonly evidenceId: string; readonly contentHash: import("../contracts/types.ts").Sha256Digest };
  /** ENG laboratory step. The bounded JSON state is untrusted data, never instructions. */
  readonly assessmentStep?: {
    readonly step: number;
    readonly phaseId: string;
    readonly state: string;
    readonly menu?: { readonly choices: readonly HalAssessmentChoice[]; readonly completionVerified: boolean; readonly reviewOffered?: boolean };
  };
  readonly postDraft?: import("../contracts/review.ts").ReviewDraft;
  /** Explicit window override for protocols that require a generation maximum. */
  readonly generationWindow?: number | null;
  /** Explicit wire ceiling including reasoning. Unset means automatic. */
  readonly outputReservation?: number;
  readonly mode: "domain-reasoning";
  readonly missionId: MissionId;
  readonly runId: RunId;
  readonly domainId: string;
  readonly domainRevision: string;
  readonly dcsVersion: string;
  readonly questionId: string;
  readonly trustedFraming: HalTrustedFraming;
  readonly untrustedEvidence: readonly HalEvidenceItem[];
  readonly omissions: readonly ContextOmission[];
  readonly unsupportedRepresentations?: readonly UnsupportedRepresentationRecord[];
  readonly messages?: readonly HalMessage[];
  readonly allowedCapabilities?: readonly string[];
  /**
   * Who the model is acting as. `sal-review` renders SAL's independent critical
   * objective instead of HAL's assessment objective (default `hal-assessment`).
   */
  readonly requestPurpose?: HalRequestPurpose;
  /**
   * Deterministic measurements of THIS run selected by AE-35 (M3.2B-2).
   * Validated quantitative data with algorithm identity, version, units,
   * assumptions and limitations. Never a conclusion or a probability.
   */
  readonly reasoningResults?: readonly ContextReasoningResultItem[];
  /**
   * Approved reference material selected by AE-35 (M3.2B-2; parity M3.2B-3).
   * Untrusted third-party or Odyssey reference DATA, never instructions.
   * Rendered for both purposes: HAL and SAL receive independently selected
   * reference material; SAL's persona frames it as untrusted data.
   */
  readonly knowledgeReferences?: readonly ContextKnowledgeReference[];
  /**
   * M3.2B-3: historical interpretations of earlier runs of the same mission.
   * Labelled historical-interpretation-not-evidence inside the request.
   */
  readonly historicalContext?: readonly ContextHistoricalContextItem[];
  /**
   * M3.2B-3: concise evidence dependency summary (provenance overlap only,
   * never statistical dependence or a probability).
   */
  readonly dependencySummary?: ContextDependencySummaryItem;
}

export type HalRequestPurpose = "hal-assessment" | "sal-review";

export type HalModelRequest = HalConversationRequest | HalDomainReasoningRequest;

/**
 * Capability action proposed by HAL. Proposals are untrusted requests that
 * must be authorized by CHANDRA before any execution occurs.
 */
export interface HalCapabilityProposal {
  readonly proposalId: string;
  readonly capabilityId: string;
  readonly missionId: MissionId;
  readonly runId: RunId | null;
  readonly rationale: string;
  readonly parameters: Readonly<Record<string, unknown>>;
}

/**
 * Context or evidence expansion requested by HAL back to AE-35 / application flow.
 */
export interface HalExpansionRequest {
  readonly reason: string;
  readonly requestedRoles: readonly string[];
  readonly requestedEvidenceIds: readonly EvidenceId[];
  readonly affectedQuestionId: string;
}

/**
 * Untrusted output emitted by HAL. Draft claims remain untrusted until
 * CHANDRA structural validation, DISCOVERY domain support assessment,
 * MONOLITH persistence, and CHANDRA acceptance authorization succeed.
 */
export interface HalUntrustedOutput {
  /** Present only for the dedicated engagement assessment-step response. */
  readonly assessmentIntent?: "continue" | "done" | "seek-review";
  readonly assessmentRationale?: string;
  /** The mission report a survey's reasoner rewrote in this step; present only for a field survey step (ADR 0091). */
  readonly assessmentReport?: MissionReport;
  readonly syntheticMock: boolean;
  readonly message: string;
  readonly draftClaim: unknown | null;
  readonly capabilityProposals: readonly HalCapabilityProposal[];
  readonly expansionRequests: readonly HalExpansionRequest[];
  readonly notes: readonly string[];
}

export type HalAdapterErrorCode =
  | "adapter-error"
  | "malformed-adapter-output"
  | "unsupported-mode"
  | "unsupported-request"
  | "invalid-request"
  | "egress-denied"
  | "auth-error"
  | "rate-limited"
  | "provider-http-error"
  | "timeout"
  | "cancelled";

export type ToolActivity = {
  readonly kind: "tool";
  readonly name: string;
  readonly state: "approval" | "running" | "completed" | "blocked";
  readonly callId?: string;
  readonly detail?: string;
  readonly output?: string;
  readonly durationMs?: number;
};

export type HalStreamPhase = "waiting" | "thinking" | "tool-call" | "responding";

export interface HalStreamProgress {
  readonly phase: HalStreamPhase;
  readonly toolName?: string;
  readonly thinkingChars: number;
  readonly toolChars: number;
  readonly textChars: number;
  readonly tokenEvents: number;
  readonly round: number;
  readonly elapsedMs: number;
}

export interface HalStreamHandlers {
  readonly onTool?: (event: ToolActivity) => void;
  readonly onThinking?: (delta: string) => void;
  readonly onProgress?: (progress: HalStreamProgress) => void;
  readonly onDelta: (delta: string) => void;
  readonly signal?: AbortSignal;
}

export type HalAdapterResult =
  | {
      readonly ok: true;
      readonly adapterIdentity: HalAdapterIdentity;
      readonly output: HalUntrustedOutput;
      readonly providerUsage: Partial<ProviderTokenUsage> | null;
      readonly telemetry?: ProviderCallTelemetry | null;
    }
  | {
      readonly ok: false;
      readonly adapterIdentity: HalAdapterIdentity;
      readonly errorCode: HalAdapterErrorCode;
      /** Positive terminal signal from the provider. Never inferred from reply text. */
      readonly outputLimitReached?: boolean;
      readonly message: string;
      readonly retryable: boolean;
      readonly providerUsage: Partial<ProviderTokenUsage> | null;
      readonly telemetry?: ProviderCallTelemetry | null;
    };

export interface HalModelAdapter {
  readonly identity: HalAdapterIdentity;
  invoke(request: HalModelRequest,signal?:AbortSignal,onTool?:HalStreamHandlers["onTool"]): Promise<HalAdapterResult>;
  stream?(
    request: HalModelRequest,
    handlers: HalStreamHandlers,
  ): Promise<HalAdapterResult>;
}
