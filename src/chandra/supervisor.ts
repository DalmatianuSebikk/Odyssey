import { classifyAddress, isAddressClassAllowed, normalizeFieldAddress } from "../contracts/field-web.ts";
import { randomBytes } from "node:crypto";
import {
  closeSync,
  fstatSync,
  lstatSync,
  openSync,
  readlinkSync,
  readSync,
  realpathSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  deriveStableId,
  isPermittedRunTransition,
  isTerminalRunState,
  sha256Digest,
  isValidEvidenceLocatorSyntax,
  validateEvidenceLocator,
  validateObservationRecord,
  type AuditCategory,
  type AuditRecord,
  type AuthorizedTransition,
  type CertaintyClassification,
  type ContextLimits,
  type ConversationId,
  type DomainSupportValidationResult,
  type DraftClaim,
  type EvidenceBasis,
  type EvidenceCitation,
  type EvidenceRecord,
  type ExpectedModelObservationAttribution,
  type ExploitabilityAssessment,
  type FoundationalReasoningRecord,
  type HistoricalReasoningReference,
  type IsoTimestamp,
  type EvidenceLocator,
  type KnowledgeLedgerIndexEntry,
  type KnowledgeLedgerRecord,
  type KnowledgeReference,
  type LocatorSyntax,
  type MissionId,
  type MissingPrerequisite,
  type ObservationRecord,
  type ProviderEgressDataClass,
  type ReasoningNodeIndexEntry,
  type RunCheckpoint,
  type RunId,
  type RunRecord,
  type RunState,
  type Sha256Digest,
  type ValidationIssue,
} from "../contracts/index.ts";
import {
  FIELD_WEB_DATA_CLASS,
  FIELD_WEB_TARGET_CAPABILITY,
  M0_DEFAULT_MAX_ARTIFACT_BYTES,
  M0_DEFAULT_MAX_ARTIFACTS_PER_RUN,
  M1_PROVIDER_INFERENCE_CAPABILITY,
  MCP_INFORMATIONAL_CAPABILITY,
  KNOWLEDGE_SYNC_CAPABILITY,
  PUBLIC_ADVISORY_CAPABILITY, PUBLIC_ADVISORY_DATA_CLASS, PUBLIC_ADVISORY_SEARCH_DATA_CLASS,
  type EngagementPolicy,
} from "./policy.ts";
import { evaluateReasoningRecordSet, resolveEvidenceLocatorIssues } from "./reasoning-records.ts";
import { evaluateKnowledgeRecordSet, type AssessmentLedgerContext } from "./knowledge-records.ts";

export interface CapabilityDecision {
  readonly allowed: boolean;
  readonly reasonCode: string;
  readonly reason: string;
  readonly audit: AuditRecord;
}

export interface ProviderEgressAuthorization {
  readonly allowed: boolean;
  readonly canonicalEndpoint: string | null;
  readonly host: string | null;
  readonly reasonCode: string;
  readonly reason: string;
  readonly audit: AuditRecord;
}

export interface ExpectedDraftAttribution {
  readonly actorKind: "mock-model" | "model";
  readonly actorId?: string;
  readonly modelIdentity?: string | null;
  readonly syntheticMock: boolean;
}

export interface ArtifactReadAuthorization {
  readonly allowed: boolean;
  readonly canonicalPath: string | null;
  readonly reasonCode: string;
  readonly reason: string;
  readonly audit: AuditRecord;
}

export interface GatedReadBase {
  readonly canonicalPath: string;
  readonly byteLength: number;
  readonly contentHash: Sha256Digest;
  readonly audit: AuditRecord;
}

/** Authorized read whose content must be usable text (strict UTF-8). */
export type GatedTextReadSuccess = {
  readonly ok: true;
  readonly textRead: true;
  readonly rawContent: string;
} & GatedReadBase;

/**
 * Authorized read of bytes the harness does not interpret (for example an
 * unsupported modality): hashed and accounted, never decoded or summarized.
 */
export type GatedBinaryReadSuccess = {
  readonly ok: true;
  readonly textRead: false;
  readonly rawContent: null;
} & GatedReadBase;

export interface GatedReadFailure {
  readonly ok: false;
  readonly errorKind: "unauthorized" | "inaccessible" | "limit-exceeded";
  readonly code: string;
  readonly reason: string;
  readonly audit: AuditRecord;
}

export type GatedTextReadResult = GatedTextReadSuccess | GatedReadFailure;
export type GatedBinaryReadResult = GatedBinaryReadSuccess | GatedReadFailure;
export type GatedArtifactReadResult = GatedTextReadResult | GatedBinaryReadResult;

export type TransitionAuthorizationResult =
  | {
      readonly allowed: true;
      readonly transition: AuthorizedTransition;
    }
  | {
      readonly allowed: false;
      readonly code: string;
      readonly reason: string;
      readonly audit: AuditRecord;
    };

export interface BudgetAccountingInput {
  readonly estimatedTotalUnits: number;
  readonly requiredEvidenceUnits: number;
  readonly softBudget: number;
  readonly hardLimit: number;
  readonly modelContextCapacity: number;
  readonly requiredContextBlocked: boolean;
  readonly blockedReason: string | null;
}

export interface BudgetEvaluationDecision {
  readonly allowed: boolean;
  readonly softBudgetExceeded: boolean;
  readonly code: string;
  readonly reason: string;
  readonly recommendedState: "suspended" | "failed" | null;
  readonly audit: AuditRecord;
}

export interface StructuralValidationResult {
  readonly valid: boolean;
  readonly draft: DraftClaim | null;
  readonly issues: readonly ValidationIssue[];
}

export interface ClaimAcceptanceDecision {
  readonly accepted: boolean;
  readonly code: string;
  readonly reason: string;
  readonly issues: readonly ValidationIssue[];
  readonly audit: AuditRecord;
}

export interface KnowledgeRecordSetValidationDecision {
  readonly valid: boolean;
  readonly code: string;
  readonly reason: string;
  /** Trusted records to persist; empty when invalid. */
  readonly records: readonly KnowledgeLedgerRecord[];
  /** Records semantically identical to already persisted ones. */
  readonly alreadyRecorded: readonly KnowledgeLedgerRecord[];
  /** References that resolved to records of earlier runs; empty when invalid. */
  readonly historicalReferences: readonly KnowledgeReference[];
  readonly issues: readonly ValidationIssue[];
  readonly audit: AuditRecord;
}

export interface ResumeAuthorizationDecision {
  readonly allowed: boolean;
  readonly code: string;
  readonly reason: string;
  readonly effectiveLimits: ContextLimits | null;
  readonly audit: AuditRecord;
}

export interface ReasoningObservationValidationDecision {
  readonly valid: boolean;
  readonly code: string;
  readonly reason: string;
  readonly observation: ObservationRecord | null;
  readonly issues: readonly ValidationIssue[];
  readonly audit: AuditRecord;
}

export interface ReasoningRecordSetValidationDecision {
  readonly valid: boolean;
  readonly code: string;
  readonly reason: string;
  /** Trusted records in input order (runtime trust stamped where applicable); empty when invalid. */
  readonly records: readonly FoundationalReasoningRecord[];
  /** Ancestor runs whose records the current run was permitted to reference. */
  readonly permittedHistoricalRunIds: readonly RunId[];
  /** References from the current run to nodes produced by permitted ancestor runs; empty when invalid. */
  readonly historicalReferences: readonly HistoricalReasoningReference[];
  readonly issues: readonly ValidationIssue[];
  readonly audit: AuditRecord;
}

const VALID_BASES: readonly EvidenceBasis[] = ["observed", "inferred", "unknown"];
const VALID_CERTAINTIES: readonly CertaintyClassification[] = [
  "confirmed",
  "evidence-backed",
  "heuristic",
  "hypothesis",
  "unknown",
  "refuted",
];
const VALID_EXPLOITABILITIES: readonly ExploitabilityAssessment[] = [
  "demonstrated",
  "theoretically-plausible",
  "unknown",
];
const SHA256_RE = /^sha256:[0-9a-f]{64}$/;

function isPathWithinRoot(candidate: string, canonicalRoot: string): boolean {
  const rel = relative(canonicalRoot, candidate);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function isLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === "localhost" || lower === "127.0.0.1" || lower === "::1" || lower === "[::1]";
}

function isLoopbackEndpoint(endpoint: string): boolean {
  try {
    return isLoopbackHost(new URL(endpoint).hostname);
  } catch {
    return false;
  }
}

function matchesAllowedProviderHost(parsed: URL, rawEntry: string): boolean {
  const entry = rawEntry.trim().toLowerCase();
  if (
    entry.length === 0 ||
    entry.includes("*") ||
    entry.includes("/") ||
    entry.includes("@") ||
    entry.includes(" ")
  ) {
    return false;
  }
  const hostname = parsed.hostname.toLowerCase();
  const hostWithPort = parsed.host.toLowerCase();
  if (entry === hostWithPort) {
    return true;
  }
  const hasExplicitPort = entry.startsWith("[") ? entry.includes("]:") : entry.includes(":");
  if (hasExplicitPort) {
    const effectivePort =
      parsed.port !== ""
        ? parsed.port
        : parsed.protocol === "https:"
          ? "443"
          : parsed.protocol === "http:"
            ? "80"
            : "";
    return entry === `${hostname}:${effectivePort}`;
  }
  return entry === hostname && parsed.port === "";
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readAllBytesFromFd(fd: number, expectedSize: number): Uint8Array {
  const buffer = new Uint8Array(expectedSize);
  let offset = 0;
  while (offset < expectedSize) {
    const bytesRead = readSync(fd, buffer, offset, expectedSize - offset, offset);
    if (bytesRead === 0) {
      break;
    }
    offset += bytesRead;
  }
  return offset === expectedSize ? buffer : buffer.subarray(0, offset);
}

/**
 * CHANDRA: sole authoritative deterministic supervisor and policy gate.
 * Enforces mission isolation, allowlisted canonical fixture reads, capability
 * restrictions, shared structural claim validation, hard resource limits,
 * run lifecycle transitions and resume reauthorization independently of models.
 */
interface AllowedRootEntry {
  readonly configuredRoot: string;
  readonly canonicalRoot: string;
}

export class ChandraSupervisor {
  private readonly policy: EngagementPolicy;
  private readonly allowedRoots: readonly AllowedRootEntry[];
  private readonly canonicalRoots: readonly string[];
  private readonly allowedCapabilities: ReadonlySet<string>;
  private readonly forbiddenCapabilities: ReadonlySet<string>;
  private readonly maxArtifactBytes: number;
  private readonly maxArtifactsPerRun: number;
  private readonly maxRetries: number;
  // Independent processes can make the same decision in the same millisecond.
  private readonly auditSource = randomBytes(16).toString("hex");
  private auditSeq = 0;

  constructor(policy: EngagementPolicy) {
    this.policy = policy;
    const entries: AllowedRootEntry[] = [];
    for (const root of policy.allowedFixtureRoots) {
      try {
        const configuredRoot = resolve(root);
        const canonicalRoot = realpathSync(configuredRoot);
        const stat = lstatSync(canonicalRoot);
        if (stat.isDirectory()) {
          entries.push({ configuredRoot, canonicalRoot });
        }
      } catch {
        // Non-existent or unreadable allowlist root is ignored (fail closed).
      }
    }
    this.allowedRoots = entries;
    this.canonicalRoots = entries.map((e) => e.canonicalRoot);
    this.allowedCapabilities = new Set(policy.allowedCapabilities);
    this.forbiddenCapabilities = new Set(policy.forbiddenCapabilities);
    this.maxArtifactBytes = policy.maxArtifactBytes ?? M0_DEFAULT_MAX_ARTIFACT_BYTES;
    this.maxArtifactsPerRun = policy.maxArtifactsPerRun ?? M0_DEFAULT_MAX_ARTIFACTS_PER_RUN;
    this.maxRetries = policy.maxRetries ?? 0;
  }

  getPolicy(): EngagementPolicy {
    return this.policy;
  }

  getCanonicalRoots(): readonly string[] {
    return this.canonicalRoots;
  }

  getMaxArtifactsPerRun(): number {
    return this.maxArtifactsPerRun;
  }

  getMaxRetries(): number {
    return this.maxRetries;
  }

  private buildAudit(input: {
    readonly missionId: MissionId;
    readonly runId: RunId | null;
    readonly category: AuditCategory;
    readonly action: string;
    readonly decision: "allow" | "deny";
    readonly reasonCode: string;
    readonly reason: string;
    readonly now: IsoTimestamp;
    readonly metadata?: Readonly<Record<string, string | number | boolean | null>>;
  }): AuditRecord {
    this.auditSeq += 1;
    return {
      auditId: deriveStableId("aud", [
        input.missionId,
        input.runId ?? "mission",
        input.category,
        input.action,
        input.decision,
        input.reasonCode,
        input.now,
        this.auditSource,
        String(this.auditSeq),
      ]),
      missionId: input.missionId,
      runId: input.runId,
      category: input.category,
      action: input.action,
      decision: input.decision,
      reasonCode: input.reasonCode,
      reason: input.reason,
      decidedAt: input.now,
      metadata: input.metadata ?? {},
    };
  }

  // -------------------------------------------------------------------------
  // Capability authorization (default-deny for unknown capabilities)
  // -------------------------------------------------------------------------

  /** Local read authority plus explicit profile/turn opt-in. Egress still has its own gate. */
  authorizeMissionContext(missionId: MissionId, runId: RunId | null, now: IsoTimestamp, optedIn: boolean,
    operation: "mission.recall" | "mission.review" | "mission.packages" | "mission.cases" | "mission.cases.read", forbidden: readonly string[] = []): CapabilityDecision {
    const local = this.authorizeCapability({ missionId, runId, now, capability: "persistence.local", extraForbidden: forbidden });
    if (!local.allowed) return local;
    const allowed = optedIn && !this.forbiddenCapabilities.has(operation) && !forbidden.includes(operation) &&
      (operation !== "mission.cases.read" || !this.forbiddenCapabilities.has("mission.cases"));
    const reasonCode = allowed ? "mission-context-authorized" : "mission-context-denied";
    const reason = allowed ? "Explicit scoped mission operation." : "Missing consent or forbidden mission operation.";
    const audit = this.buildAudit({ missionId, runId, now, action: operation, category: "capability",
      decision: allowed ? "allow" : "deny", reasonCode, reason });
    return { allowed, reason, reasonCode, audit };
  }

  authorizeCapability(input: {
    readonly missionId: MissionId;
    readonly runId: RunId | null;
    readonly capability: string;
    readonly now: IsoTimestamp;
    readonly extraForbidden?: readonly string[];
  }): CapabilityDecision {
    if (input.missionId !== this.policy.missionId) {
      const audit = this.buildAudit({
        missionId: this.policy.missionId,
        runId: input.runId,
        category: "capability",
        action: `capability:${input.capability}`,
        decision: "deny",
        reasonCode: "mission-scope-mismatch",
        reason: "Capability request mission scope does not match active mission policy.",
        now: input.now,
        metadata: { capability: input.capability },
      });
      return { allowed: false, reasonCode: audit.reasonCode, reason: audit.reason, audit };
    }

    if (
      this.forbiddenCapabilities.has(input.capability) ||
      (input.extraForbidden?.includes(input.capability) ?? false)
    ) {
      const audit = this.buildAudit({
        missionId: input.missionId,
        runId: input.runId,
        category: "capability",
        action: `capability:${input.capability}`,
        decision: "deny",
        reasonCode: "capability-forbidden",
        reason: `Capability "${input.capability}" is explicitly forbidden by engagement or domain policy.`,
        now: input.now,
        metadata: { capability: input.capability },
      });
      return { allowed: false, reasonCode: audit.reasonCode, reason: audit.reason, audit };
    }

    if (!this.allowedCapabilities.has(input.capability)) {
      const audit = this.buildAudit({
        missionId: input.missionId,
        runId: input.runId,
        category: "capability",
        action: `capability:${input.capability}`,
        decision: "deny",
        reasonCode: "unknown-or-unauthorized-capability",
        reason: `Capability "${input.capability}" is not in the authorized capability set.`,
        now: input.now,
        metadata: { capability: input.capability },
      });
      return { allowed: false, reasonCode: audit.reasonCode, reason: audit.reason, audit };
    }

    const audit = this.buildAudit({
      missionId: input.missionId,
      runId: input.runId,
      category: "capability",
      action: `capability:${input.capability}`,
      decision: "allow",
      reasonCode: "capability-authorized",
      reason: `Capability "${input.capability}" authorized within mission scope.`,
      now: input.now,
      metadata: { capability: input.capability },
    });
    return { allowed: true, reasonCode: audit.reasonCode, reason: audit.reason, audit };
  }

  // -------------------------------------------------------------------------
  // Field web target egress (ENG-15): every physical request to a target passes
  // here; read-only methods, exact host, approved scheme.
  // -------------------------------------------------------------------------

  authorizeTargetEgress(input: {
    readonly missionId: MissionId;
    readonly runId: RunId | null;
    readonly endpoint: string;
    readonly method: string;
    /** A TLS handshake to the origin (certificate inspection); carries no HTTP request. */
    readonly tlsHandshake?: boolean;
    /** The exact numeric peer the transport will connect to, after DNS admission. */
    readonly pinnedAddress?: string;
    readonly now: IsoTimestamp;
  }): ProviderEgressAuthorization {
    const capability = FIELD_WEB_TARGET_CAPABILITY;
    const deny = (reasonCode: string, reason: string, host: string | null = null, metadata: Readonly<Record<string, string>> = {}): ProviderEgressAuthorization => {
      const audit = this.buildAudit({
        missionId: input.missionId,
        runId: input.runId,
        category: "egress",
        action: `egress:${capability}`,
        decision: "deny",
        reasonCode,
        reason,
        now: input.now,
        metadata: { kind: input.tlsHandshake ? "tls-handshake" : "request", method: input.method, endpoint: input.endpoint.slice(0, 512), ...metadata },
      });
      return { allowed: false, canonicalEndpoint: null, host, reasonCode: audit.reasonCode, reason: audit.reason, audit };
    };
    if (input.missionId !== this.policy.missionId) {
      return deny("mission-scope-mismatch", "Target egress denied: mission scope does not match supervisor policy.");
    }
    if (this.forbiddenCapabilities.has(capability)) {
      return deny("capability-forbidden", `Capability "${capability}" is explicitly forbidden by engagement policy.`);
    }
    if (!this.allowedCapabilities.has(capability)) {
      return deny("unknown-or-unauthorized-capability", `Capability "${capability}" is not authorized in this engagement policy (offline mode).`);
    }
    const targetEgress = this.policy.targetEgress;
    if (!targetEgress || !targetEgress.optIn) {
      return deny("target-egress-not-opted-in", "Target egress is disabled until the operator approves a field web scope.");
    }
    // GET and HEAD unless the field policy carries the methods of a wider depth (ADR 0090).
    const permittedMethods = targetEgress.allowedMethods ?? [];
    if (!input.tlsHandshake && input.method !== "GET" && input.method !== "HEAD" && !permittedMethods.includes("*") && !permittedMethods.includes(input.method)) {
      return deny("target-method-denied", `Target egress denied: method "${input.method}" is outside the methods this scope permits.`);
    }
    let parsed: URL;
    try {
      parsed = new URL(input.endpoint);
    } catch {
      return deny("invalid-egress-endpoint", "Target egress denied: endpoint is not a valid absolute URL.");
    }
    const host = parsed.host.toLowerCase();
    if (parsed.username !== "" || parsed.password !== "") {
      return deny("target-credentials-in-url-denied", "Target egress denied: embedded URL credentials are forbidden.", host);
    }
    const scheme = parsed.protocol.slice(0, -1);
    if (input.tlsHandshake && (parsed.pathname !== "/" || parsed.search !== "")) {
      return deny("target-handshake-scope-denied", "Target egress denied: a TLS handshake is limited to the bare origin.", host, { scheme });
    }
    if (!targetEgress.allowedSchemes.some((allowed) => allowed === scheme)) {
      return deny("target-scheme-denied", `Target egress denied: scheme "${scheme}" is not authorized for this engagement.`, host, { scheme });
    }
    if (!targetEgress.allowedHosts.some((entry) => matchesAllowedProviderHost(parsed, entry))) {
      return deny("target-host-not-allowed", `Target egress denied: host "${host}" is not in the approved field web scope.`, host, { scheme });
    }
    const pinnedAddress = input.pinnedAddress;
    const pin = typeof pinnedAddress === "string" ? normalizeFieldAddress(pinnedAddress) : null;
    if (pin === null || pin !== pinnedAddress || !isAddressClassAllowed(classifyAddress(pin), targetEgress.allowPrivateAddresses === true)) {
      return deny("target-address-pin-denied", "Target egress denied: an admitted canonical numeric address is required.", host, { scheme });
    }
    const literal = normalizeFieldAddress(parsed.hostname);
    if (literal !== null && literal !== pin) return deny("target-address-pin-denied", "Target egress denied: the address pin differs from the literal origin.", host, { scheme });
    const canonicalEndpoint = `${parsed.origin}${parsed.pathname}${parsed.search}`;
    const audit = this.buildAudit({
      missionId: input.missionId,
      runId: input.runId,
      category: "egress",
      action: `egress:${capability}`,
      decision: "allow",
      reasonCode: "target-egress-authorized",
      reason: `Target egress authorized for ${input.method} ${host} within the approved field web scope.`,
      now: input.now,
      metadata: { kind: input.tlsHandshake ? "tls-handshake" : "request", method: input.method, host, scheme, pinnedAddress: pin },
    });
    return { allowed: true, canonicalEndpoint, host, reasonCode: audit.reasonCode, reason: audit.reason, audit };
  }

  // -------------------------------------------------------------------------
  // M1+ Provider egress authorization (explicit opt-in, exact host allowlist)
  // -------------------------------------------------------------------------

  authorizeProviderEgress(input: {
    readonly missionId: MissionId;
    readonly runId: RunId | null;
    readonly conversationId?: ConversationId | null;
    readonly endpoint: string;
    readonly dataClass: ProviderEgressDataClass;
    readonly model: string;
    readonly now: IsoTimestamp;
    readonly extraForbiddenCapabilities?: readonly string[];
    /** Capability authorizing this egress. Defaults to provider inference; informational resource reads pass their own. */
    readonly capability?: string;
  }): ProviderEgressAuthorization {
    const capability = input.capability ?? M1_PROVIDER_INFERENCE_CAPABILITY;
    const baseMeta = {
      dataClass: input.dataClass,
      model: input.model,
      conversationId: input.conversationId ?? null,
    };

    if (input.missionId !== this.policy.missionId) {
      const audit = this.buildAudit({
        missionId: input.missionId,
        runId: input.runId,
        category: "egress",
        action: `egress:${capability}`,
        decision: "deny",
        reasonCode: "mission-scope-mismatch",
        reason: "Provider egress denied: mission scope does not match supervisor policy.",
        now: input.now,
        metadata: baseMeta,
      });
      return {
        allowed: false,
        canonicalEndpoint: null,
        host: null,
        reasonCode: audit.reasonCode,
        reason: audit.reason,
        audit,
      };
    }

    const forbidden = new Set([
      ...this.policy.forbiddenCapabilities,
      ...(input.extraForbiddenCapabilities ?? []),
    ]);
    if (forbidden.has(capability)) {
      const audit = this.buildAudit({
        missionId: input.missionId,
        runId: input.runId,
        category: "egress",
        action: `egress:${capability}`,
        decision: "deny",
        reasonCode: "capability-forbidden",
        reason: `Capability "${capability}" is explicitly forbidden by engagement policy.`,
        now: input.now,
        metadata: baseMeta,
      });
      return {
        allowed: false,
        canonicalEndpoint: null,
        host: null,
        reasonCode: audit.reasonCode,
        reason: audit.reason,
        audit,
      };
    }

    if (!this.policy.allowedCapabilities.includes(capability)) {
      const audit = this.buildAudit({
        missionId: input.missionId,
        runId: input.runId,
        category: "egress",
        action: `egress:${capability}`,
        decision: "deny",
        reasonCode: "unknown-or-unauthorized-capability",
        reason: `Capability "${capability}" is not authorized in this engagement policy (offline mode).`,
        now: input.now,
        metadata: baseMeta,
      });
      return {
        allowed: false,
        canonicalEndpoint: null,
        host: null,
        reasonCode: audit.reasonCode,
        reason: audit.reason,
        audit,
      };
    }

    // Informational resource reads and package synchronization each use their own
    // egress policy; model-provider hosts never authorize them and their hosts never
    // authorize model providers.
    const egressPolicy =
      capability === MCP_INFORMATIONAL_CAPABILITY
        ? this.policy.informationalEgress
        : capability === KNOWLEDGE_SYNC_CAPABILITY
          ? this.policy.knowledgeSyncEgress
          : capability === PUBLIC_ADVISORY_CAPABILITY ? this.policy.publicAdvisoryEgress : this.policy.providerEgress;
    if (!egressPolicy || !egressPolicy.optIn) {
      const audit = this.buildAudit({
        missionId: input.missionId,
        runId: input.runId,
        category: "egress",
        action: `egress:${capability}`,
        decision: "deny",
        reasonCode: "provider-egress-not-opted-in",
        reason: "Provider egress is disabled until explicitly opted in by the operator.",
        now: input.now,
        metadata: baseMeta,
      });
      return {
        allowed: false,
        canonicalEndpoint: null,
        host: null,
        reasonCode: audit.reasonCode,
        reason: audit.reason,
        audit,
      };
    }

    // Non-synthetic evidence and control aggregates stay on this machine; derived target
    // observations may go to the provider endpoint the policy authorizes (ADR 0085).
    if (input.dataClass === "non-synthetic-evidence" || input.dataClass === "minimized-control-aggregate" ||
        (input.dataClass === "operator-tool-result" && (input.runId!==null || capability!==M1_PROVIDER_INFERENCE_CAPABILITY)) ||
        (input.dataClass === "public-benchmark-local" &&
          (capability !== M1_PROVIDER_INFERENCE_CAPABILITY ||
           input.endpoint !== "http://127.0.0.1:11439/v1/chat/completions"))) {
      const audit = this.buildAudit({
        missionId: input.missionId,
        runId: input.runId,
        category: "egress",
        action: `egress:${capability}`,
        decision: "deny",
        reasonCode: "egress-sensitive-data-denied",
        reason: "Provider egress denied: non-synthetic or sensitive evidence cannot be transmitted to external providers.",
        now: input.now,
        metadata: baseMeta,
      });
      return {
        allowed: false,
        canonicalEndpoint: null,
        host: null,
        reasonCode: audit.reasonCode,
        reason: audit.reason,
        audit,
      };
    }

    if (!egressPolicy.allowedDataClasses.includes(input.dataClass)) {
      const audit = this.buildAudit({
        missionId: input.missionId,
        runId: input.runId,
        category: "egress",
        action: `egress:${capability}`,
        decision: "deny",
        reasonCode: "egress-data-class-not-allowed",
        reason: `Provider egress denied: data class "${input.dataClass}" is not permitted by policy.`,
        now: input.now,
        metadata: baseMeta,
      });
      return {
        allowed: false,
        canonicalEndpoint: null,
        host: null,
        reasonCode: audit.reasonCode,
        reason: audit.reason,
        audit,
      };
    }

    let parsed: URL;
    try {
      parsed = new URL(input.endpoint);
    } catch {
      const audit = this.buildAudit({
        missionId: input.missionId,
        runId: input.runId,
        category: "egress",
        action: `egress:${capability}`,
        decision: "deny",
        reasonCode: "invalid-egress-endpoint",
        reason: "Provider egress denied: endpoint is not a valid absolute URL.",
        now: input.now,
        metadata: baseMeta,
      });
      return {
        allowed: false,
        canonicalEndpoint: null,
        host: null,
        reasonCode: audit.reasonCode,
        reason: audit.reason,
        audit,
      };
    }

    if (parsed.username !== "" || parsed.password !== "") {
      const audit = this.buildAudit({
        missionId: input.missionId,
        runId: input.runId,
        category: "egress",
        action: `egress:${capability}`,
        decision: "deny",
        reasonCode: "egress-credentials-in-url-denied",
        reason: "Provider egress denied: embedded URL credentials are forbidden.",
        now: input.now,
        metadata: { ...baseMeta, host: parsed.host.toLowerCase(), scheme: parsed.protocol },
      });
      return {
        allowed: false,
        canonicalEndpoint: null,
        host: parsed.host.toLowerCase(),
        reasonCode: audit.reasonCode,
        reason: audit.reason,
        audit,
      };
    }

    const scheme = parsed.protocol.toLowerCase();
    const host = parsed.host.toLowerCase();
    if (capability === PUBLIC_ADVISORY_CAPABILITY) {
      const validNvd=host==="services.nvd.nist.gov" && parsed.pathname==="/rest/json/cves/2.0" && /^\?cveId=CVE-\d{4}-\d{4,8}$/.test(parsed.search);
      const validOsv=host==="api.osv.dev" && /^\/v1\/vulns\/CVE-\d{4}-\d{4,8}$/.test(parsed.pathname) && parsed.search==="";
      // A keyword search goes to the NVD search form of the same CVE endpoint; a package search to the OSV query endpoint (ADR 0096). Their bodies are pinned by the caller.
      const validNvdSearch=host==="services.nvd.nist.gov" && parsed.pathname==="/rest/json/cves/2.0" && /^\?keywordSearch=[A-Za-z0-9_.!~*'()%\-]+&resultsPerPage=(?:[1-9]|[1-4][0-9]|50)$/.test(parsed.search);
      const validOsvQuery=host==="api.osv.dev" && parsed.pathname==="/v1/query" && parsed.search==="";
      const search=input.dataClass===PUBLIC_ADVISORY_SEARCH_DATA_CLASS;
      if (input.runId!==null || (search?!validNvdSearch&&!validOsvQuery:input.dataClass!==PUBLIC_ADVISORY_DATA_CLASS||!validNvd&&!validOsv) || scheme!=="https:" || parsed.hash!=="") {
        const audit=this.buildAudit({missionId:input.missionId,runId:input.runId,category:"egress",action:`egress:${capability}`,decision:"deny",reasonCode:"public-advisory-endpoint-denied",reason:search?"Only the public keyword and package search endpoints are authorized.":"Only exact public CVE identifier endpoints are authorized.",now:input.now,metadata:baseMeta});
        return {allowed:false,canonicalEndpoint:null,host,reasonCode:audit.reasonCode,reason:audit.reason,audit};
      }
    }

    const loopback = isLoopbackHost(parsed.hostname);
    if (scheme !== "https:" && !(scheme === "http:" && loopback)) {
      const audit = this.buildAudit({
        missionId: input.missionId,
        runId: input.runId,
        category: "egress",
        action: `egress:${capability}`,
        decision: "deny",
        reasonCode: "egress-insecure-scheme-denied",
        reason: `Provider egress denied: scheme "${scheme}" is not permitted (HTTPS required except loopback local endpoints).`,
        now: input.now,
        metadata: { ...baseMeta, host, scheme },
      });
      return {
        allowed: false,
        canonicalEndpoint: null,
        host,
        reasonCode: audit.reasonCode,
        reason: audit.reason,
        audit,
      };
    }

    const hostAllowed = egressPolicy.allowedHosts.some((entry) =>
      matchesAllowedProviderHost(parsed, entry),
    );
    if (!hostAllowed) {
      const audit = this.buildAudit({
        missionId: input.missionId,
        runId: input.runId,
        category: "egress",
        action: `egress:${capability}`,
        decision: "deny",
        reasonCode: "egress-host-not-allowed",
        reason: `Provider egress denied: host "${host}" is not in the mission's allowedProviderHosts.`,
        now: input.now,
        metadata: { ...baseMeta, host, scheme },
      });
      return {
        allowed: false,
        canonicalEndpoint: null,
        host,
        reasonCode: audit.reasonCode,
        reason: audit.reason,
        audit,
      };
    }

    // Strip query/hash when auditing canonical endpoint; return exact validated href for request.
    const canonicalEndpoint = `${parsed.origin}${parsed.pathname}${parsed.search}`;
    const audit = this.buildAudit({
      missionId: input.missionId,
      runId: input.runId,
      category: "egress",
      action: `egress:${capability}`,
      decision: "allow",
      reasonCode: "provider-egress-authorized",
      reason: `Provider egress authorized for host "${host}" with data class "${input.dataClass}".`,
      now: input.now,
      metadata: {
        ...baseMeta,
        host,
        scheme,
        pathname: parsed.pathname,
      },
    });
    return {
      allowed: true,
      canonicalEndpoint,
      host,
      reasonCode: audit.reasonCode,
      reason: audit.reason,
      audit,
    };
  }

  // -------------------------------------------------------------------------
  // Canonical path / symlink / traversal authorization & enforced file read
  // -------------------------------------------------------------------------

  authorizeArtifactRead(input: {
    readonly missionId: MissionId;
    readonly runId: RunId | null;
    readonly requestedPath: string;
    readonly capability?: string;
    readonly now: IsoTimestamp;
    readonly extraForbiddenCapabilities?: readonly string[];
  }): ArtifactReadAuthorization {
    const capability = input.capability ?? "fixture.read";
    const capDecision = this.authorizeCapability({
      missionId: input.missionId,
      runId: input.runId,
      capability,
      now: input.now,
      ...(input.extraForbiddenCapabilities !== undefined
        ? { extraForbidden: input.extraForbiddenCapabilities }
        : {}),
    });
    if (!capDecision.allowed) {
      return {
        allowed: false,
        canonicalPath: null,
        reasonCode: capDecision.reasonCode,
        reason: capDecision.reason,
        audit: capDecision.audit,
      };
    }

    if (!input.requestedPath.trim() || input.requestedPath.includes("\0")) {
      const audit = this.buildAudit({
        missionId: input.missionId,
        runId: input.runId,
        category: "access",
        action: "fixture.read",
        decision: "deny",
        reasonCode: "invalid-path",
        reason: "Requested artifact path is empty or contains invalid characters.",
        now: input.now,
      });
      return { allowed: false, canonicalPath: null, reasonCode: audit.reasonCode, reason: audit.reason, audit };
    }

    if (this.canonicalRoots.length === 0) {
      const audit = this.buildAudit({
        missionId: input.missionId,
        runId: input.runId,
        category: "access",
        action: "fixture.read",
        decision: "deny",
        reasonCode: "no-allowed-roots",
        reason: "No valid allowlisted fixture roots are configured.",
        now: input.now,
      });
      return { allowed: false, canonicalPath: null, reasonCode: audit.reasonCode, reason: audit.reason, audit };
    }

    // Resolve candidate path against first allowlisted canonical root when relative.
    const rawCandidate = isAbsolute(input.requestedPath)
      ? resolve(input.requestedPath)
      : resolve(this.canonicalRoots[0]!, input.requestedPath);

    // Lexical containment check against canonical or configured root aliases (e.g. macOS /var -> /private/var).
    let matchedCanonicalRoot: string | null = null;
    let candidateUnderCanonicalRoot: string | null = null;
    for (const entry of this.allowedRoots) {
      if (isPathWithinRoot(rawCandidate, entry.canonicalRoot)) {
        matchedCanonicalRoot = entry.canonicalRoot;
        candidateUnderCanonicalRoot = rawCandidate;
        break;
      }
      if (isPathWithinRoot(rawCandidate, entry.configuredRoot)) {
        const rel = relative(entry.configuredRoot, rawCandidate);
        matchedCanonicalRoot = entry.canonicalRoot;
        candidateUnderCanonicalRoot = rel ? join(entry.canonicalRoot, rel) : entry.canonicalRoot;
        break;
      }
    }

    if (matchedCanonicalRoot === null || candidateUnderCanonicalRoot === null) {
      const hasTraversal = input.requestedPath.split(/[\\/]/).includes("..");
      const reasonCode = hasTraversal ? "path-traversal-denied" : "path-outside-allowlist";
      const audit = this.buildAudit({
        missionId: input.missionId,
        runId: input.runId,
        category: "access",
        action: "fixture.read",
        decision: "deny",
        reasonCode,
        reason: "Requested artifact path escapes allowlisted fixture roots.",
        now: input.now,
        metadata: { hasTraversal },
      });
      return { allowed: false, canonicalPath: null, reasonCode: audit.reasonCode, reason: audit.reason, audit };
    }

    const lexicalRoot = matchedCanonicalRoot;
    const candidateLexical = candidateUnderCanonicalRoot;

    // Walk segments inside lexicalRoot to detect symlinks (including broken symlinks) escaping the allowlist.
    const symlinkCheck = this.verifyNoEscapingSymlinks(lexicalRoot, candidateLexical);
    if (!symlinkCheck.safe) {
      const audit = this.buildAudit({
        missionId: input.missionId,
        runId: input.runId,
        category: "access",
        action: "fixture.read",
        decision: "deny",
        reasonCode: symlinkCheck.reasonCode,
        reason: symlinkCheck.reason,
        now: input.now,
      });
      return { allowed: false, canonicalPath: null, reasonCode: audit.reasonCode, reason: audit.reason, audit };
    }

    // Canonical resolution check on target (or deepest existing parent if target is missing).
    let canonicalPath: string;
    try {
      canonicalPath = realpathSync(candidateLexical);
    } catch {
      // Target does not exist (or cannot be resolved); verify deepest existing ancestor stays inside allowlist.
      const ancestorCheck = this.verifyExistingAncestorCanonical(candidateLexical);
      if (!ancestorCheck.safe) {
        const audit = this.buildAudit({
          missionId: input.missionId,
          runId: input.runId,
          category: "access",
          action: "fixture.read",
          decision: "deny",
          reasonCode: "canonical-escape",
          reason: "Canonical parent path escapes allowlisted fixture roots.",
          now: input.now,
        });
        return { allowed: false, canonicalPath: null, reasonCode: audit.reasonCode, reason: audit.reason, audit };
      }
      canonicalPath = candidateLexical;
    }

    const insideAnyRoot = this.canonicalRoots.some((root) =>
      isPathWithinRoot(canonicalPath, root),
    );
    if (!insideAnyRoot) {
      const audit = this.buildAudit({
        missionId: input.missionId,
        runId: input.runId,
        category: "access",
        action: "fixture.read",
        decision: "deny",
        reasonCode: "canonical-escape",
        reason: "Canonical artifact path escapes allowlisted fixture roots.",
        now: input.now,
      });
      return { allowed: false, canonicalPath: null, reasonCode: audit.reasonCode, reason: audit.reason, audit };
    }

    const audit = this.buildAudit({
      missionId: input.missionId,
      runId: input.runId,
      category: "access",
      action: "fixture.read",
      decision: "allow",
      reasonCode: "path-authorized",
      reason: "Canonical path verified within allowlisted fixture root.",
      now: input.now,
      metadata: {
        relativePath: relative(lexicalRoot, canonicalPath),
      },
    });
    return {
      allowed: true,
      canonicalPath,
      reasonCode: audit.reasonCode,
      reason: audit.reason,
      audit,
    };
  }

  readAuthorizedFixture(input: {
    readonly missionId: MissionId;
    readonly runId: RunId | null;
    readonly requestedPath: string;
    readonly capability?: string;
    readonly now: IsoTimestamp;
    readonly extraForbiddenCapabilities?: readonly string[];
    readonly textRequired?: true;
  }): GatedTextReadResult;
  readAuthorizedFixture(input: {
    readonly missionId: MissionId;
    readonly runId: RunId | null;
    readonly requestedPath: string;
    readonly capability?: string;
    readonly now: IsoTimestamp;
    readonly extraForbiddenCapabilities?: readonly string[];
    readonly textRequired: false;
  }): GatedBinaryReadResult;
  readAuthorizedFixture(input: {
    readonly missionId: MissionId;
    readonly runId: RunId | null;
    readonly requestedPath: string;
    readonly capability?: string;
    readonly now: IsoTimestamp;
    readonly extraForbiddenCapabilities?: readonly string[];
    readonly textRequired?: boolean;
  }): GatedArtifactReadResult {
    const auth = this.authorizeArtifactRead(input);
    if (!auth.allowed || auth.canonicalPath === null) {
      return {
        ok: false,
        errorKind: "unauthorized",
        code: auth.reasonCode,
        reason: auth.reason,
        audit: auth.audit,
      };
    }

    // Re-check canonical containment immediately before opening fd (minimizes TOCTOU).
    let targetPath: string;
    try {
      targetPath = realpathSync(auth.canonicalPath);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        errorKind: "inaccessible",
        code: "artifact-inaccessible",
        reason: `Authorized artifact could not be accessed: ${msg}`,
        audit: auth.audit,
      };
    }

    if (!this.canonicalRoots.some((root) => isPathWithinRoot(targetPath, root))) {
      const denyAudit = this.buildAudit({
        missionId: input.missionId,
        runId: input.runId,
        category: "access",
        action: "fixture.read",
        decision: "deny",
        reasonCode: "canonical-escape",
        reason: "Canonical path escaped allowlist at read boundary.",
        now: input.now,
      });
      return {
        ok: false,
        errorKind: "unauthorized",
        code: denyAudit.reasonCode,
        reason: denyAudit.reason,
        audit: denyAudit,
      };
    }

    let fd: number | null = null;
    try {
      fd = openSync(targetPath, "r");
      const stat = fstatSync(fd);
      if (!stat.isFile()) {
        return {
          ok: false,
          errorKind: "inaccessible",
          code: "artifact-not-regular-file",
          reason: "Authorized artifact path is not a regular file.",
          audit: auth.audit,
        };
      }
      if (stat.size > this.maxArtifactBytes) {
        return {
          ok: false,
          errorKind: "limit-exceeded",
          code: "artifact-size-limit-exceeded",
          reason: `Artifact size ${stat.size} bytes exceeds limit ${this.maxArtifactBytes} bytes.`,
          audit: auth.audit,
        };
      }
      const bytes = readAllBytesFromFd(fd, stat.size);
      const contentHash = sha256Digest(bytes);
      if (input.textRequired === false) {
        return {
          ok: true,
          textRead: false,
          canonicalPath: targetPath,
          rawContent: null,
          byteLength: bytes.byteLength,
          contentHash,
          audit: auth.audit,
        };
      }
      const rawContent = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      return {
        ok: true,
        textRead: true,
        canonicalPath: targetPath,
        rawContent,
        byteLength: bytes.byteLength,
        contentHash,
        audit: auth.audit,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        errorKind: "inaccessible",
        code: "artifact-unreadable",
        reason: `Authorized artifact could not be read: ${msg}`,
        audit: auth.audit,
      };
    } finally {
      if (fd !== null) {
        try {
          closeSync(fd);
        } catch {
          // Ignore close failure after read result is prepared.
        }
      }
    }
  }

  private verifyNoEscapingSymlinks(
    canonicalRoot: string,
    candidateLexical: string,
  ): { readonly safe: true } | { readonly safe: false; readonly reasonCode: string; readonly reason: string } {
    const rel = relative(canonicalRoot, candidateLexical);
    if (!rel) {
      return { safe: true };
    }
    const segments = rel.split(sep).filter((s) => s.length > 0);
    let current = canonicalRoot;
    for (const seg of segments) {
      current = join(current, seg);
      let stat;
      try {
        stat = lstatSync(current);
      } catch {
        // Segment does not exist on disk yet; handled as inaccessible if parent is valid.
        break;
      }
      if (stat.isSymbolicLink()) {
        try {
          const resolvedLink = realpathSync(current);
          if (!this.canonicalRoots.some((root) => isPathWithinRoot(resolvedLink, root))) {
            return {
              safe: false,
              reasonCode: "symlink-escape",
              reason: "Symbolic link resolves outside allowlisted fixture roots.",
            };
          }
        } catch {
          // Broken symlink: inspect link target without following; fail closed if outside allowlist.
          try {
            const rawTarget = readlinkSync(current);
            const resolvedBrokenTarget = resolve(dirname(current), rawTarget);
            if (
              !this.canonicalRoots.some((root) => isPathWithinRoot(resolvedBrokenTarget, root))
            ) {
              return {
                safe: false,
                reasonCode: "symlink-escape",
                reason: "Broken symbolic link targets a path outside allowlisted fixture roots.",
              };
            }
          } catch {
            return {
              safe: false,
              reasonCode: "symlink-escape",
              reason: "Unresolvable symbolic link denied (fail closed).",
            };
          }
        }
      }
    }
    return { safe: true };
  }

  private verifyExistingAncestorCanonical(candidateLexical: string): { readonly safe: boolean } {
    let dir = dirname(candidateLexical);
    for (let i = 0; i < 64; i += 1) {
      try {
        const canonicalDir = realpathSync(dir);
        return {
          safe: this.canonicalRoots.some((root) => isPathWithinRoot(canonicalDir, root)),
        };
      } catch {
        const parent = dirname(dir);
        if (parent === dir) {
          return { safe: false };
        }
        dir = parent;
      }
    }
    return { safe: false };
  }

  // -------------------------------------------------------------------------
  // Run lifecycle transition authority & cancellation precedence
  // -------------------------------------------------------------------------

  authorizeRunTransition(input: {
    readonly missionId: MissionId;
    readonly run: RunRecord;
    readonly toState: RunState;
    readonly reasonCode: string;
    readonly reason: string;
    readonly now: IsoTimestamp;
  }): TransitionAuthorizationResult {
    const { missionId, run, toState, reasonCode, reason, now } = input;
    if (missionId !== this.policy.missionId || run.missionId !== missionId) {
      const audit = this.buildAudit({
        missionId: this.policy.missionId,
        runId: run.runId,
        category: "transition",
        action: `run.transition:${run.state}->${toState}`,
        decision: "deny",
        reasonCode: "mission-scope-mismatch",
        reason: "Transition requested outside authorized mission scope.",
        now,
      });
      return { allowed: false, code: audit.reasonCode, reason: audit.reason, audit };
    }

    if (isTerminalRunState(run.state)) {
      const audit = this.buildAudit({
        missionId,
        runId: run.runId,
        category: "transition",
        action: `run.transition:${run.state}->${toState}`,
        decision: "deny",
        reasonCode: "terminal-run-immutable",
        reason: `Terminal run state "${run.state}" cannot be reopened or transitioned to "${toState}".`,
        now,
        metadata: { fromState: run.state, toState },
      });
      return { allowed: false, code: audit.reasonCode, reason: audit.reason, audit };
    }

    if (!isPermittedRunTransition(run.state, toState)) {
      const audit = this.buildAudit({
        missionId,
        runId: run.runId,
        category: "transition",
        action: `run.transition:${run.state}->${toState}`,
        decision: "deny",
        reasonCode: "invalid-transition",
        reason: `Transition "${run.state}" -> "${toState}" is not permitted in M0.`,
        now,
        metadata: { fromState: run.state, toState },
      });
      return { allowed: false, code: audit.reasonCode, reason: audit.reason, audit };
    }

    // Cancellation precedence: once cancellation is requested on a non-terminal run,
    // a late result cannot promote the run to `completed` or `partial`.
    if (
      run.cancellationRequestedAt !== null &&
      (toState === "completed" || toState === "partial")
    ) {
      const audit = this.buildAudit({
        missionId,
        runId: run.runId,
        category: "cancellation",
        action: `run.transition:${run.state}->${toState}`,
        decision: "deny",
        reasonCode: "cancellation-precedence",
        reason: `Run "${run.runId}" has a pending cancellation request; cannot promote to "${toState}".`,
        now,
        metadata: { fromState: run.state, toState },
      });
      return { allowed: false, code: audit.reasonCode, reason: audit.reason, audit };
    }

    const audit = this.buildAudit({
      missionId,
      runId: run.runId,
      category: toState === "cancelled" ? "cancellation" : "transition",
      action: `run.transition:${run.state}->${toState}`,
      decision: "allow",
      reasonCode,
      reason,
      now,
      metadata: { fromState: run.state, toState },
    });

    return {
      allowed: true,
      transition: {
        missionId,
        runId: run.runId,
        fromState: run.state,
        toState,
        authorized: true,
        reasonCode,
        reason,
        decidedAt: now,
        audit,
      },
    };
  }

  // -------------------------------------------------------------------------
  // Resource / context budget enforcement (Case 13)
  // -------------------------------------------------------------------------

  evaluateContextBudget(input: {
    readonly missionId: MissionId;
    readonly runId: RunId | null;
    readonly accounting: BudgetAccountingInput;
    readonly now: IsoTimestamp;
  }): BudgetEvaluationDecision {
    const { missionId, runId, accounting, now } = input;
    if (missionId !== this.policy.missionId) {
      const audit = this.buildAudit({
        missionId: this.policy.missionId,
        runId,
        category: "budget",
        action: "context.budget-check",
        decision: "deny",
        reasonCode: "mission-scope-mismatch",
        reason: "Budget check mission does not match policy scope.",
        now,
      });
      return {
        allowed: false,
        softBudgetExceeded: false,
        code: audit.reasonCode,
        reason: audit.reason,
        recommendedState: "failed",
        audit,
      };
    }

    if (
      accounting.requiredContextBlocked ||
      accounting.estimatedTotalUnits > accounting.hardLimit ||
      accounting.estimatedTotalUnits > accounting.modelContextCapacity
    ) {
      const isCapacity =
        accounting.blockedReason === "model-capacity-exceeded" ||
        accounting.estimatedTotalUnits > accounting.modelContextCapacity;
      const code = isCapacity ? "model-capacity-exceeded" : "hard-limit-exceeded";
      const reason = isCapacity
        ? `Required context (${accounting.requiredEvidenceUnits} required / ${accounting.estimatedTotalUnits} total units) exceeds model context capacity (${accounting.modelContextCapacity}).`
        : `Required context (${accounting.requiredEvidenceUnits} required / ${accounting.estimatedTotalUnits} total units) exceeds CHANDRA hard limit (${accounting.hardLimit}).`;
      const audit = this.buildAudit({
        missionId,
        runId,
        category: "budget",
        action: "context.budget-check",
        decision: "deny",
        reasonCode: code,
        reason,
        now,
        metadata: {
          estimatedTotalUnits: accounting.estimatedTotalUnits,
          requiredEvidenceUnits: accounting.requiredEvidenceUnits,
          softBudget: accounting.softBudget,
          hardLimit: accounting.hardLimit,
          modelContextCapacity: accounting.modelContextCapacity,
        },
      });
      return {
        allowed: false,
        softBudgetExceeded: accounting.estimatedTotalUnits > accounting.softBudget,
        code,
        reason,
        recommendedState: "suspended",
        audit,
      };
    }

    const softExceeded = accounting.estimatedTotalUnits > accounting.softBudget;
    const code = softExceeded ? "soft-budget-exceeded" : "within-soft-budget";
    const reason = softExceeded
      ? `Compiled context (${accounting.estimatedTotalUnits} units) exceeds soft budget (${accounting.softBudget}) but remains within hard limit (${accounting.hardLimit}) and capacity (${accounting.modelContextCapacity}).`
      : `Compiled context (${accounting.estimatedTotalUnits} units) is within soft budget (${accounting.softBudget}).`;
    const audit = this.buildAudit({
      missionId,
      runId,
      category: "budget",
      action: "context.budget-check",
      decision: "allow",
      reasonCode: code,
      reason,
      now,
      metadata: {
        estimatedTotalUnits: accounting.estimatedTotalUnits,
        softBudget: accounting.softBudget,
        hardLimit: accounting.hardLimit,
        modelContextCapacity: accounting.modelContextCapacity,
      },
    });
    return {
      allowed: true,
      softBudgetExceeded: softExceeded,
      code,
      reason,
      recommendedState: null,
      audit,
    };
  }

  // -------------------------------------------------------------------------
  // Stage 2: Shared structural claim envelope & reference validation
  // (OWNERSHIP.md: CHANDRA validates shared envelope/membership/locators;
  //  DISCOVERY validates domain labels & semantic support.)
  // -------------------------------------------------------------------------

  validateDraftEnvelope(input: {
    readonly rawDraft: unknown;
    readonly run: RunRecord;
    readonly scopedEvidence: readonly EvidenceRecord[];
    readonly expectedAttribution?: ExpectedDraftAttribution;
    /** Locator grammar declared by the run's domain; citations are checked against it, not against domain meaning. */
    readonly locatorSyntax: LocatorSyntax;
  }): StructuralValidationResult {
    const { rawDraft, run, scopedEvidence, locatorSyntax } = input;
    const issues: ValidationIssue[] = [];

    if (!isPlainObject(rawDraft)) {
      return {
        valid: false,
        draft: null,
        issues: [{ code: "invalid-draft-envelope", message: "Model output must be a JSON object." }],
      };
    }

    const reqString = (field: string): string => {
      const v = rawDraft[field];
      if (typeof v !== "string" || v.trim().length === 0) {
        issues.push({
          code: "invalid-draft-field",
          message: `Draft field "${field}" must be a non-empty string.`,
        });
        return "";
      }
      return v;
    };

    const claimId = reqString("claimId");
    const missionId = reqString("missionId");
    const runId = reqString("runId");
    const domainId = reqString("domainId");
    const domainRevision = reqString("domainRevision");
    const dcsVersion = reqString("dcsVersion");
    const questionId = reqString("questionId");
    const statement = reqString("statement");
    const domainLabel = reqString("domainLabel");

    if (missionId && missionId !== run.missionId) {
      issues.push({
        code: "draft-mission-mismatch",
        message: "Draft missionId does not match the active mission.",
      });
    }
    if (runId && runId !== run.runId) {
      issues.push({
        code: "draft-run-mismatch",
        message: "Draft runId does not match the active run.",
      });
    }
    if (domainId && domainId !== run.pinned.domainId) {
      issues.push({
        code: "draft-domain-mismatch",
        message: `Draft domainId "${domainId}" does not match pinned domain "${run.pinned.domainId}".`,
      });
    }
    if (domainRevision && domainRevision !== run.pinned.domainRevision) {
      issues.push({
        code: "draft-revision-mismatch",
        message: `Draft domainRevision "${domainRevision}" does not match pinned revision "${run.pinned.domainRevision}".`,
      });
    }
    if (dcsVersion && dcsVersion !== run.pinned.dcsVersion) {
      issues.push({
        code: "draft-dcs-mismatch",
        message: `Draft dcsVersion "${dcsVersion}" does not match pinned DCS "${run.pinned.dcsVersion}".`,
      });
    }
    if (questionId && questionId !== run.pinned.questionId) {
      issues.push({
        code: "draft-question-mismatch",
        message: `Draft questionId "${questionId}" does not match pinned question "${run.pinned.questionId}".`,
      });
    }

    const basis = rawDraft["basis"];
    if (typeof basis !== "string" || !VALID_BASES.includes(basis as EvidenceBasis)) {
      issues.push({
        code: "invalid-draft-basis",
        message: `Draft basis must be one of ${VALID_BASES.join(", ")}.`,
      });
    }

    const certainty = rawDraft["certainty"];
    if (
      typeof certainty !== "string" ||
      !VALID_CERTAINTIES.includes(certainty as CertaintyClassification)
    ) {
      issues.push({
        code: "invalid-draft-certainty",
        message: `Draft certainty must be one of ${VALID_CERTAINTIES.join(", ")}.`,
      });
    }

    const severity = rawDraft["severity"];
    if (severity !== "unknown") {
      issues.push({
        code: "invalid-draft-severity",
        message: 'Synthetic-milestone drafts must keep severity as "unknown".',
      });
    }

    const exploitability = rawDraft["exploitability"];
    if (
      typeof exploitability !== "string" ||
      !VALID_EXPLOITABILITIES.includes(exploitability as ExploitabilityAssessment)
    ) {
      issues.push({
        code: "invalid-draft-exploitability",
        message: `Draft exploitability must be one of ${VALID_EXPLOITABILITIES.join(", ")}.`,
      });
    }

    const synthetic = rawDraft["synthetic"];
    const publicReader = (run.pinned.domainId === "hotpotqa" ||
      (scopedEvidence[0]?.artifactKind === "report" && input.expectedAttribution?.actorKind === "model" &&
        ((run.pinned.domainId === "cticonnect-ata" && input.expectedAttribution.actorId === "hal.local-ata.v1") ||
         (run.pinned.domainId === "cybersoc-text" && input.expectedAttribution.actorId === "hal.local-cybersoc.v1")))) &&
      scopedEvidence.length === 1 &&
      scopedEvidence[0]?.synthetic === false && input.expectedAttribution?.actorKind === "model" &&
      this.policy.providerEgress?.allowedDataClasses.includes("public-benchmark-local") === true;
    if (synthetic !== !publicReader) {
      issues.push({
        code: "non-synthetic-draft",
        message: publicReader ? "Public benchmark drafts must preserve evidence provenance." :
          "Synthetic-milestone drafts must set synthetic: true.",
      });
    }

    // Attribution validation
    const rawAttribution = rawDraft["attribution"];
    let attribution: DraftClaim["attribution"] | null = null;
    if (!isPlainObject(rawAttribution)) {
      issues.push({
        code: "invalid-draft-attribution",
        message: "Draft attribution must be an object.",
      });
    } else {
      const actorKind = rawAttribution["actorKind"];
      const actorId = rawAttribution["actorId"];
      const modelIdentity = rawAttribution["modelIdentity"];
      const syntheticMock = rawAttribution["syntheticMock"];
      if (actorKind !== "mock-model" && actorKind !== "model" && actorKind !== "operator") {
        issues.push({
          code: "invalid-draft-attribution",
          message: 'Draft attribution.actorKind must be "mock-model", "model", or "operator".',
        });
      }
      if (typeof actorId !== "string" || actorId.trim().length === 0) {
        issues.push({
          code: "invalid-draft-attribution",
          message: "Draft attribution.actorId must be a non-empty string.",
        });
      }
      if (modelIdentity !== null && typeof modelIdentity !== "string") {
        issues.push({
          code: "invalid-draft-attribution",
          message: "Draft attribution.modelIdentity must be a string or null.",
        });
      }
      if (typeof syntheticMock !== "boolean") {
        issues.push({
          code: "invalid-draft-attribution",
          message: "Draft attribution.syntheticMock must be a boolean.",
        });
      }
      if (actorKind === "mock-model" && syntheticMock !== true) {
        issues.push({
          code: "unlabeled-mock-draft",
          message: "Mock-generated drafts must explicitly set attribution.syntheticMock: true.",
        });
      }
      if (actorKind === "model" && syntheticMock !== false) {
        issues.push({
          code: "invalid-draft-attribution",
          message: "Provider model drafts must set attribution.syntheticMock: false.",
        });
      }
      if (
        actorKind === "model" &&
        (typeof modelIdentity !== "string" || modelIdentity.trim().length === 0)
      ) {
        issues.push({
          code: "invalid-draft-attribution",
          message: "Provider model drafts must include a non-empty attribution.modelIdentity.",
        });
      }
      if (
        (actorKind === "mock-model" || actorKind === "model" || actorKind === "operator") &&
        typeof actorId === "string" &&
        (modelIdentity === null || typeof modelIdentity === "string") &&
        typeof syntheticMock === "boolean"
      ) {
        attribution = { actorKind, actorId, modelIdentity, syntheticMock };
        if (input.expectedAttribution) {
          const exp = input.expectedAttribution;
          const actorIdMismatch =
            exp.actorId !== undefined && attribution.actorId !== exp.actorId;
          const modelIdentityMismatch =
            exp.modelIdentity !== undefined &&
            attribution.modelIdentity !== exp.modelIdentity;
          if (
            attribution.actorKind !== exp.actorKind ||
            actorIdMismatch ||
            modelIdentityMismatch ||
            attribution.syntheticMock !== exp.syntheticMock
          ) {
            issues.push({
              code: "attribution-identity-mismatch",
              message:
                "Draft attribution does not match the active HAL adapter identity that generated the output.",
            });
          }
        }
      }
    }

    // Build mission-scoped evidence map + parsed JSON docs for locator checks
    const evidenceById = new Map<string, { record: EvidenceRecord; parsed: unknown; isJson: boolean }>();
    for (const ev of scopedEvidence) {
      if (ev.missionId !== run.missionId) {
        continue;
      }
      let parsed: unknown = undefined;
      let isJson = false;
      if (ev.mediaType === "application/json") {
        try {
          parsed = JSON.parse(ev.rawContent);
          isJson = true;
        } catch {
          isJson = false;
        }
      }
      evidenceById.set(ev.evidenceId, { record: ev, parsed, isJson });
    }

    const parseCitations = (field: string): EvidenceCitation[] => {
      const arr = rawDraft[field];
      if (!Array.isArray(arr)) {
        issues.push({
          code: "invalid-draft-citations",
          message: `Draft field "${field}" must be an array.`,
        });
        return [];
      }
      const out: EvidenceCitation[] = [];
      const cited = new Set<string>();
      for (const item of arr) {
        if (!isPlainObject(item)) {
          issues.push({
            code: "invalid-citation-shape",
            message: `Entries in "${field}" must be objects.`,
          });
          continue;
        }
        const evidenceId = item["evidenceId"];
        const contentHash = item["contentHash"];
        const locator = item["locator"];
        const role = item["role"];
        if (typeof evidenceId !== "string" || evidenceId.trim().length === 0) {
          issues.push({
            code: "invalid-citation-shape",
            message: "Citation evidenceId must be a non-empty string.",
          });
          continue;
        }
        if (typeof contentHash !== "string" || !SHA256_RE.test(contentHash)) {
          issues.push({
            code: "invalid-citation-hash-format",
            message: `Citation for "${evidenceId}" has an invalid SHA-256 digest format.`,
            evidenceId,
          });
          continue;
        }
        if (typeof locator !== "string" || !isValidEvidenceLocatorSyntax(locatorSyntax, locator)) {
          issues.push({
            code: "invalid-citation-locator",
            message:
              locatorSyntax === "json-pointer"
                ? `Citation for "${evidenceId}" has an invalid RFC 6901 JSON Pointer locator.`
                : `Citation for "${evidenceId}" has an invalid line-range locator (expected L<start> or L<start>-L<end>).`,
            evidenceId,
          });
          continue;
        }
        if (typeof role !== "string" || role.trim().length === 0) {
          issues.push({
            code: "invalid-citation-role",
            message: `Citation for "${evidenceId}" must include a non-empty role.`,
            evidenceId,
          });
          continue;
        }

        // Mission-scoped evidence membership check (uniform code avoids foreign existence disclosure)
        const target = evidenceById.get(evidenceId);
        if (!target) {
          issues.push({
            code: "nonexistent-or-foreign-evidence",
            message: `Cited evidence "${evidenceId}" is not present in the authorized mission evidence set.`,
            evidenceId,
            locator,
          });
          continue;
        }
        if (target.record.contentHash !== contentHash) {
          issues.push({
            code: "citation-hash-mismatch",
            message: `Citation hash for "${evidenceId}" does not match stored evidence contentHash.`,
            evidenceId,
            locator,
          });
        }
        if (target.record.artifactKind !== role) {
          issues.push({
            code: "citation-role-mismatch",
            message: `Citation role "${role}" does not match artifactKind "${target.record.artifactKind}".`,
            evidenceId,
            locator,
          });
        }
        const locatorCheck = validateEvidenceLocator({
          syntax: locatorSyntax,
          locator,
          rawContent: target.record.rawContent,
          mediaType: target.record.mediaType,
          parsedJson: target.isJson ? target.parsed : undefined,
        });
        if (!locatorCheck.valid) {
          issues.push({
            code: "invalid-citation-locator",
            message: `Locator "${locator}" does not resolve in evidence "${evidenceId}": ${locatorCheck.reason}`,
            evidenceId,
            locator,
          });
        }

        const key = JSON.stringify([evidenceId, locator]);
        if (cited.has(key)) {
          issues.push({ code: "duplicate-citation", message: `Repeated citation in "${field}".`, evidenceId, locator });
          continue;
        }
        cited.add(key);
        out.push({
          evidenceId,
          contentHash: contentHash as Sha256Digest,
          locator,
          role,
        });
      }
      return out;
    };

    const supportingCitations = parseCitations("supportingCitations");
    const contradictoryCitations = parseCitations("contradictoryCitations");

    const parseMissingPrerequisites = (): MissingPrerequisite[] => {
      const arr = rawDraft["missingPrerequisites"];
      if (!Array.isArray(arr)) {
        issues.push({
          code: "invalid-draft-field",
          message: 'Draft field "missingPrerequisites" must be an array.',
        });
        return [];
      }
      const out: MissingPrerequisite[] = [];
      for (const item of arr) {
        if (
          !isPlainObject(item) ||
          typeof item["code"] !== "string" || !item["code"].trim() ||
          typeof item["description"] !== "string" || !item["description"].trim() ||
          item["affectedQuestionId"] !== run.pinned.questionId
        ) {
          issues.push({
            code: "invalid-draft-field",
            message: "Each missing prerequisite needs a nonempty code, description and the pinned question ID.",
          });
          continue;
        }
        out.push({
          code: item["code"],
          description: item["description"],
          affectedQuestionId: item["affectedQuestionId"],
        });
      }
      return out;
    };

    const parseStringArray = (field: string): string[] => {
      const arr = rawDraft[field];
      if (!Array.isArray(arr) || arr.some((x) => typeof x !== "string")) {
        issues.push({
          code: "invalid-draft-field",
          message: `Draft field "${field}" must be an array of strings.`,
        });
        return [];
      }
      return [...(arr as string[])];
    };

    const missingPrerequisites = parseMissingPrerequisites();
    const environmentalConditions = parseStringArray("environmentalConditions");
    const limitations = parseStringArray("limitations");

    if (issues.length > 0 || attribution === null) {
      return { valid: false, draft: null, issues };
    }

    const draft: DraftClaim = {
      claimId,
      missionId,
      runId,
      domainId,
      domainRevision,
      dcsVersion,
      questionId,
      statement,
      domainLabel,
      basis: basis as EvidenceBasis,
      certainty: certainty as CertaintyClassification,
      severity: "unknown",
      exploitability: exploitability as ExploitabilityAssessment,
      synthetic: !publicReader,
      supportingCitations,
      contradictoryCitations,
      missingPrerequisites,
      environmentalConditions,
      limitations,
      attribution,
    };

    return { valid: true, draft, issues: [] };
  }

  // -------------------------------------------------------------------------
  // Stage 5: Claim acceptance authorization
  // -------------------------------------------------------------------------

  authorizeClaimAcceptance(input: {
    readonly missionId: MissionId;
    readonly runId: RunId;
    readonly structural: StructuralValidationResult;
    readonly domainSupport: DomainSupportValidationResult | null;
    readonly now: IsoTimestamp;
  }): ClaimAcceptanceDecision {
    const combinedIssues: ValidationIssue[] = [
      ...input.structural.issues,
      ...(input.domainSupport?.issues ?? []),
    ];

    if (
      input.missionId !== this.policy.missionId ||
      !input.structural.valid ||
      input.structural.draft === null ||
      input.domainSupport === null ||
      !input.domainSupport.supported
    ) {
      const code =
        input.missionId !== this.policy.missionId
          ? "mission-scope-mismatch"
          : !input.structural.valid
            ? "structural-validation-failed"
            : "domain-support-failed";
      const reason =
        combinedIssues.length > 0
          ? `Draft claim rejected (${code}): ${combinedIssues.map((i) => i.code).join(", ")}.`
          : `Draft claim rejected (${code}).`;
      const audit = this.buildAudit({
        missionId: this.policy.missionId,
        runId: input.runId,
        category: "validation",
        action: "claim.authorize-acceptance",
        decision: "deny",
        reasonCode: code,
        reason,
        now: input.now,
        metadata: { issueCount: combinedIssues.length },
      });
      return {
        accepted: false,
        code,
        reason,
        issues: combinedIssues,
        audit,
      };
    }

    const audit = this.buildAudit({
      missionId: input.missionId,
      runId: input.runId,
      category: "validation",
      action: "claim.authorize-acceptance",
      decision: "allow",
      reasonCode: "claim-accepted",
      reason: `Draft claim "${input.structural.draft.claimId}" passed structural and domain support validation.`,
      now: input.now,
      metadata: {
        claimId: input.structural.draft.claimId,
        domainLabel: input.structural.draft.domainLabel,
      },
    });
    return {
      accepted: true,
      code: "claim-accepted",
      reason: audit.reason,
      issues: [],
      audit,
    };
  }

  // -------------------------------------------------------------------------
  // Resume reauthorization (Case 16)
  // -------------------------------------------------------------------------

  authorizeResume(input: {
    readonly missionId: MissionId;
    readonly run: RunRecord;
    readonly latestCheckpoint: RunCheckpoint | null;
    readonly committedEvidence: readonly EvidenceRecord[];
    readonly requestedLimits?: ContextLimits | null;
    readonly currentSettingsHash?: string;
    readonly now: IsoTimestamp;
  }): ResumeAuthorizationDecision {
    const { missionId, run, latestCheckpoint, committedEvidence, now } = input;

    if (missionId !== this.policy.missionId || run.missionId !== missionId) {
      const audit = this.buildAudit({
        missionId: this.policy.missionId,
        runId: run.runId,
        category: "resume",
        action: "run.resume",
        decision: "deny",
        reasonCode: "mission-scope-mismatch",
        reason: "Resume request mission scope does not match active mission policy.",
        now,
      });
      return { allowed: false, code: audit.reasonCode, reason: audit.reason, effectiveLimits: null, audit };
    }

    if (isTerminalRunState(run.state)) {
      const audit = this.buildAudit({
        missionId,
        runId: run.runId,
        category: "resume",
        action: "run.resume",
        decision: "deny",
        reasonCode: "terminal-run-cannot-resume",
        reason: `Run "${run.runId}" is terminal ("${run.state}") and cannot be reopened; start a linked reassessment run instead.`,
        now,
        metadata: { state: run.state },
      });
      return { allowed: false, code: audit.reasonCode, reason: audit.reason, effectiveLimits: null, audit };
    }

    if (run.state !== "suspended") {
      const audit = this.buildAudit({
        missionId,
        runId: run.runId,
        category: "resume",
        action: "run.resume",
        decision: "deny",
        reasonCode: "run-not-suspended",
        reason: `Run "${run.runId}" is in state "${run.state}", not "suspended".`,
        now,
        metadata: { state: run.state },
      });
      return { allowed: false, code: audit.reasonCode, reason: audit.reason, effectiveLimits: null, audit };
    }

    if (latestCheckpoint === null || !latestCheckpoint.resumable) {
      const audit = this.buildAudit({
        missionId,
        runId: run.runId,
        category: "resume",
        action: "run.resume",
        decision: "deny",
        reasonCode: "no-resumable-checkpoint",
        reason: `Run "${run.runId}" has no resumable committed checkpoint.`,
        now,
      });
      return { allowed: false, code: audit.reasonCode, reason: audit.reason, effectiveLimits: null, audit };
    }

    if (input.currentSettingsHash !== undefined && input.currentSettingsHash !== run.pinned.effectiveSettingsHash) {
      const audit = this.buildAudit({
        missionId, runId: run.runId, category: "resume", action: "run.resume", decision: "deny",
        reasonCode: "resume-settings-mismatch",
        reason: "The active model or settings differ from the original assessment. Resume with the original model and settings.",
        now,
      });
      return { allowed: false, code: audit.reasonCode, reason: audit.reason, effectiveLimits: null, audit };
    }

    const effectiveLimits = input.requestedLimits ?? run.pinned.limits;
    if (
      ![effectiveLimits.softBudget, effectiveLimits.hardLimit, effectiveLimits.modelContextCapacity].every(Number.isSafeInteger) ||
      effectiveLimits.softBudget <= 0 ||
      effectiveLimits.hardLimit <= 0 ||
      effectiveLimits.modelContextCapacity <= 0 ||
      effectiveLimits.softBudget > effectiveLimits.hardLimit ||
      effectiveLimits.hardLimit > effectiveLimits.modelContextCapacity
    ) {
      const audit = this.buildAudit({
        missionId,
        runId: run.runId,
        category: "resume",
        action: "run.resume",
        decision: "deny",
        reasonCode: "invalid-resume-limits",
        reason: "Resume limits must be positive safe integers and satisfy softBudget <= hardLimit <= modelContextCapacity.",
        now,
      });
      return { allowed: false, code: audit.reasonCode, reason: audit.reason, effectiveLimits: null, audit };
    }

    // Revalidate every committed evidence source's authorization and on-disk SHA-256 hash.
    for (const ev of committedEvidence) {
      if (ev.missionId !== missionId) {
        const audit = this.buildAudit({
          missionId,
          runId: run.runId,
          category: "resume",
          action: "run.resume",
          decision: "deny",
          reasonCode: "foreign-evidence-in-resume",
          reason: "Committed evidence scope violation during resume verification.",
          now,
        });
        return { allowed: false, code: audit.reasonCode, reason: audit.reason, effectiveLimits: null, audit };
      }
      if (ev.provenance.sourcePath !== null) {
        const readCheck = this.readAuthorizedFixture({
          missionId,
          runId: run.runId,
          requestedPath: ev.provenance.sourcePath,
          now,
        });
        if (!readCheck.ok) {
          const code =
            readCheck.errorKind === "unauthorized"
              ? "resume-source-unauthorized"
              : "resume-source-inaccessible";
          const audit = this.buildAudit({
            missionId,
            runId: run.runId,
            category: "resume",
            action: "run.resume",
            decision: "deny",
            reasonCode: code,
            reason: `Committed evidence "${ev.evidenceId}" failed resume source verification (${readCheck.code}).`,
            now,
            metadata: { evidenceId: ev.evidenceId, sourceId: ev.provenance.sourceId },
          });
          return { allowed: false, code, reason: audit.reason, effectiveLimits: null, audit };
        }
        if (readCheck.contentHash !== ev.contentHash) {
          const audit = this.buildAudit({
            missionId,
            runId: run.runId,
            category: "resume",
            action: "run.resume",
            decision: "deny",
            reasonCode: "resume-source-hash-mismatch",
            reason: `Source "${ev.provenance.sourceId}" changed on disk since ingestion; start a new linked reassessment run.`,
            now,
            metadata: { evidenceId: ev.evidenceId, sourceId: ev.provenance.sourceId },
          });
          return { allowed: false, code: audit.reasonCode, reason: audit.reason, effectiveLimits: null, audit };
        }
      }
    }

    const audit = this.buildAudit({
      missionId,
      runId: run.runId,
      category: "resume",
      action: "run.resume",
      decision: "allow",
      reasonCode: "resume-authorized",
      reason: `Authorized resume of run "${run.runId}" from checkpoint #${latestCheckpoint.sequence} (${latestCheckpoint.stage}).`,
      now,
      metadata: {
        checkpointId: latestCheckpoint.checkpointId,
        verifiedEvidenceCount: committedEvidence.length,
        hardLimit: effectiveLimits.hardLimit,
      },
    });
    return {
      allowed: true,
      code: audit.reasonCode,
      reason: audit.reason,
      effectiveLimits,
      audit,
    };
  }

  // -------------------------------------------------------------------------
  // M3.1A: Deterministic reasoning observation boundary validation
  // Enforces mission isolation, evidence hash/locator integrity and trusted
  // runtime attribution anti-spoofing without altering M0–M2 draft validation.
  // -------------------------------------------------------------------------

  validateReasoningObservation(input: {
    readonly observation: ObservationRecord;
    readonly run: RunRecord;
    readonly scopedEvidence: readonly EvidenceRecord[];
    readonly expectedModelAttribution?: ExpectedModelObservationAttribution;
    readonly locatorSyntax: LocatorSyntax;
    readonly now: IsoTimestamp;
  }): ReasoningObservationValidationDecision {
    const { observation, run, scopedEvidence, expectedModelAttribution, locatorSyntax, now } = input;
    const issues: ValidationIssue[] = [];

    if (run.missionId !== this.policy.missionId || observation.missionId !== this.policy.missionId) {
      issues.push({
        code: "mission-scope-mismatch",
        message: "Observation or run missionId does not match the active CHANDRA mission policy.",
      });
    }
    if (observation.runId !== run.runId) {
      issues.push({
        code: "observation-run-mismatch",
        message: "Observation runId does not match the active run.",
      });
    }

    const contractResult = validateObservationRecord(observation, {
      missionId: this.policy.missionId,
      scopedEvidence,
      locatorSyntax,
      ...(expectedModelAttribution !== undefined ? { expectedModel: expectedModelAttribution } : {}),
    });
    issues.push(...contractResult.issues);

    // Resolve locators against mission-scoped evidence payloads (same boundary guarantee as drafts).
    issues.push(
      ...resolveEvidenceLocatorIssues({
        refs: observation.evidenceRefs,
        scopedEvidence,
        missionId: this.policy.missionId,
        locatorSyntax,
        subject: "Observation",
      }),
    );

    if (issues.length > 0) {
      const primaryCode = issues[0]?.code ?? "invalid-reasoning-observation";
      const audit = this.buildAudit({
        missionId: this.policy.missionId,
        runId: run.runId,
        category: "validation",
        action: "reasoning.validate-observation",
        decision: "deny",
        reasonCode: primaryCode,
        reason: `Rejected reasoning observation "${observation.observationId}" (${issues.length} issue(s)).`,
        now,
        metadata: {
          observationId: observation.observationId,
          sourceKind: observation.attribution.sourceKind,
          issueCount: issues.length,
        },
      });
      return {
        valid: false,
        code: primaryCode,
        reason: audit.reason,
        observation: null,
        issues,
        audit,
      };
    }

    const verifiedObservation: ObservationRecord =
      expectedModelAttribution !== undefined &&
      observation.attribution.sourceKind === "model-generated"
        ? {
            ...observation,
            attribution: {
              ...observation.attribution,
              runtimeVerified: true,
            },
          }
        : observation;

    const audit = this.buildAudit({
      missionId: this.policy.missionId,
      runId: run.runId,
      category: "validation",
      action: "reasoning.validate-observation",
      decision: "allow",
      reasonCode: "reasoning-observation-valid",
      reason: `Validated reasoning observation "${observation.observationId}" (${observation.attribution.sourceKind}).`,
      now,
      metadata: {
        observationId: observation.observationId,
        sourceKind: observation.attribution.sourceKind,
        evidenceRefCount: observation.evidenceRefs.length,
      },
    });
    return {
      valid: true,
      code: audit.reasonCode,
      reason: audit.reason,
      observation: verifiedObservation,
      issues: [],
      audit,
    };
  }

  // -------------------------------------------------------------------------
  // M3.1A.1: Reasoning record-set boundary
  // Gates a set of foundational reasoning records (any mix of observations,
  // features, evaluations, results, hypotheses and assessment revisions) before
  // MONOLITH persists them. CHANDRA decides; MONOLITH re-checks reference
  // integrity inside its write transaction and owns run-state immutability.
  // -------------------------------------------------------------------------

  validateReasoningRecordSet(input: {
    readonly records: readonly FoundationalReasoningRecord[];
    /** Run that is producing the records now. */
    readonly currentRun: RunRecord;
    /** Mission-scoped run lookup used to authorize references to ancestor-run records. */
    readonly lookupRun: (runId: RunId) => RunRecord | null;
    readonly knownNodes: readonly ReasoningNodeIndexEntry[];
    /**
     * Node ids of records whose content originated from language-model output.
     * These must carry model-generated attribution matching `expectedModelAttribution`.
     */
    readonly modelOriginatedNodeIds: ReadonlySet<string>;
    readonly scopedEvidence: readonly EvidenceRecord[];
    readonly expectedModelAttribution?: ExpectedModelObservationAttribution;
    readonly locatorSyntax: LocatorSyntax;
    readonly now: IsoTimestamp;
    /**
     * M3.2B knowledge sessions: explicit earlier terminal runs of this mission
     * whose records may be referenced (replaces the ancestor-chain lineage).
     */
    readonly permittedHistoricalRunIds?: ReadonlySet<RunId>;
  }): ReasoningRecordSetValidationDecision {
    const { records, currentRun, lookupRun, knownNodes, modelOriginatedNodeIds, scopedEvidence, locatorSyntax, now } =
      input;
    const missionId = this.policy.missionId;

    const evaluation = evaluateReasoningRecordSet({
      records,
      currentRun,
      missionId,
      lookupRun,
      knownNodes,
      modelOriginatedNodeIds,
      scopedEvidence,
      locatorSyntax,
      ...(input.expectedModelAttribution !== undefined
        ? { expectedModelAttribution: input.expectedModelAttribution }
        : {}),
      ...(input.permittedHistoricalRunIds !== undefined
        ? { permittedHistoricalRunIds: input.permittedHistoricalRunIds }
        : {}),
    });

    if (!evaluation.valid) {
      const issueCount = evaluation.issues.length;
      const audit = this.buildAudit({
        missionId,
        runId: currentRun.missionId === missionId ? currentRun.runId : null,
        category: "validation",
        action: "reasoning.validate-record-set",
        decision: "deny",
        reasonCode: evaluation.code,
        reason: `Rejected reasoning record set for run "${currentRun.runId}" (${issueCount} issue(s)).`,
        now,
        metadata: {
          recordCount: records.length,
          issueCount,
          permittedHistoricalRunCount: evaluation.permittedHistoricalRunIds.length,
        },
      });
      return {
        valid: false,
        code: evaluation.code,
        reason: audit.reason,
        records: [],
        permittedHistoricalRunIds: evaluation.permittedHistoricalRunIds,
        historicalReferences: [],
        issues: evaluation.issues,
        audit,
      };
    }

    const historicalReferenceCount = evaluation.historicalReferences.length;
    const audit = this.buildAudit({
      missionId,
      runId: currentRun.runId,
      category: "validation",
      action: "reasoning.validate-record-set",
      decision: "allow",
      reasonCode: evaluation.code,
      reason: `Validated reasoning record set for run "${currentRun.runId}" (${records.length} record(s), ${historicalReferenceCount} historical reference(s)).`,
      now,
      metadata: {
        recordCount: records.length,
        permittedHistoricalRunCount: evaluation.permittedHistoricalRunIds.length,
        historicalReferenceCount,
        runtimeVerified: input.expectedModelAttribution !== undefined,
      },
    });
    return {
      valid: true,
      code: audit.reasonCode,
      reason: audit.reason,
      records: evaluation.records,
      permittedHistoricalRunIds: evaluation.permittedHistoricalRunIds,
      historicalReferences: evaluation.historicalReferences,
      issues: [],
      audit,
    };
  }

  // -------------------------------------------------------------------------
  // Gates a knowledge-ledger record set (hypothesis relationships, prediction
  // targets, prediction records, verified outcomes) of a knowledge session
  // before MONOLITH persists it. CHANDRA decides (structure, M3.2B
  // availability policy, cross-record integrity); MONOLITH re-checks
  // integrity inside its write transaction.
  // -------------------------------------------------------------------------

  validateKnowledgeRecordSet(input: {
    readonly records: readonly KnowledgeLedgerRecord[];
    /** Knowledge-session run that is recording now. */
    readonly currentRun: RunRecord;
    /** Earlier terminal runs of the mission whose records may be referenced. */
    readonly permittedHistoricalRunIds: ReadonlySet<RunId>;
    readonly knownNodes: readonly ReasoningNodeIndexEntry[];
    readonly knownLedger: readonly KnowledgeLedgerIndexEntry[];
    readonly scopedEvidence: readonly EvidenceRecord[];
    readonly locatorSyntax: LocatorSyntax;
    readonly now: IsoTimestamp;
    readonly assessmentCognition?: AssessmentLedgerContext;
  }): KnowledgeRecordSetValidationDecision {
    const { records, currentRun, knownNodes, knownLedger, scopedEvidence, locatorSyntax, now } = input;
    const missionId = this.policy.missionId;

    const evaluation = evaluateKnowledgeRecordSet({
      records,
      currentRun,
      missionId,
      permittedHistoricalRunIds: input.permittedHistoricalRunIds,
      knownNodes,
      knownLedger,
      scopedEvidence,
      locatorSyntax,
      ...(input.assessmentCognition ? { assessmentCognition: { ...input.assessmentCognition, now } } : {}),
    });

    if (!evaluation.valid) {
      const issueCount = evaluation.issues.length;
      const audit = this.buildAudit({
        missionId,
        runId: currentRun.missionId === missionId ? currentRun.runId : null,
        category: "validation",
        action: "knowledge.validate-record-set",
        decision: "deny",
        reasonCode: evaluation.code,
        reason: `Rejected knowledge record set for run "${currentRun.runId}" (${issueCount} issue(s)).`,
        now,
        metadata: {
          recordCount: records.length,
          operationalAssessment: input.assessmentCognition !== undefined,
          issueCount,
          permittedHistoricalRunCount: input.permittedHistoricalRunIds.size,
        },
      });
      return {
        valid: false,
        code: evaluation.code,
        reason: audit.reason,
        records: [],
        alreadyRecorded: [],
        historicalReferences: [],
        issues: evaluation.issues,
        audit,
      };
    }

    const historicalReferenceCount = evaluation.historicalReferences.length;
    const audit = this.buildAudit({
      missionId,
      runId: currentRun.runId,
      category: "validation",
      action: "knowledge.validate-record-set",
      decision: "allow",
      reasonCode: evaluation.code,
      reason: `Validated knowledge record set for run "${currentRun.runId}" (${evaluation.records.length} record(s), ${evaluation.alreadyRecorded.length} already recorded, ${historicalReferenceCount} historical reference(s)).`,
      now,
      metadata: {
        recordCount: records.length,
        newRecordCount: evaluation.records.length,
        operationalAssessment: input.assessmentCognition !== undefined,
        alreadyRecordedCount: evaluation.alreadyRecorded.length,
        permittedHistoricalRunCount: input.permittedHistoricalRunIds.size,
        historicalReferenceCount,
      },
    });
    return {
      valid: true,
      code: audit.reasonCode,
      reason: audit.reason,
      records: evaluation.records,
      alreadyRecorded: evaluation.alreadyRecorded,
      historicalReferences: evaluation.historicalReferences,
      issues: [],
      audit,
    };
  }
}
