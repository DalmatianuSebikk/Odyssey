import type { ChandraSupervisor } from "../chandra/index.ts";
import type {
  AuditRecord,
  ConversationId,
  IsoTimestamp,
} from "../contracts/index.ts";
import {
  HalRuntime,
  ProviderHalAdapter,
  createFetchHalTransport,
  type HalHttpRequest,
  type HalTransport,
  type HalTransportDecision,
  type ProviderProfile,
} from "../hal/index.ts";
import type { MonolithStore } from "../monolith/index.ts";

interface AssessmentProviderScope {
  readonly missionId: string;
  readonly engagementId: string;
  readonly runId: string;
  readonly token: string;
  readonly consumer: "hal" | "sal";
  readonly store: MonolithStore;
  readonly now: () => IsoTimestamp;
}

// Keep the scheduler token in host-only signal state. It is never serialized into a model request.
const assessmentProviderScopes = new WeakMap<AbortSignal, AssessmentProviderScope>();
export function bindAssessmentProviderSignal(signal: AbortSignal, scope: AssessmentProviderScope): void {
  assessmentProviderScopes.set(signal, scope);
}

/** Called only by the owned local model inventory adapter. A missing scope is permitted for isolated adapter tests. */
export function pinAssessmentProviderModel(signal: AbortSignal | undefined, model: string, digest: string): boolean {
  const scope = signal ? assessmentProviderScopes.get(signal) : undefined;
  if (!scope) return true;
  return scope.store.engagements.pinProviderModel({ ...scope, model, digest, now: scope.now() });
}

function reserveAttempt(input: { store?: MonolithStore; reserve?: () => boolean }, request: HalHttpRequest, audit: AuditRecord, now: IsoTimestamp) {
  const { missionId, runId, operation, model } = request.metadata;
  const scope = request.signal ? assessmentProviderScopes.get(request.signal) : undefined;
  let providerDenied = false;
  let assessmentDenied = false;
  const reserve = () => {
    providerDenied = input.reserve !== undefined && !input.reserve();
    if (providerDenied) return false;
    if (scope) {
      assessmentDenied = !input.store || input.store !== scope.store || missionId !== scope.missionId || runId !== scope.runId ||
        !input.store.engagements.reserveProviderAttempt({ ...scope, operation, model, now, audit });
    } else if (runId && input.store?.engagements.isScheduledAssessmentRun(missionId, runId)) assessmentDenied = true;
    return !assessmentDenied;
  };
  if (input.store ? input.store.reserveRequest(missionId, reserve) : reserve()) return null;
  return assessmentDenied ? "Assessment provider reservation, authorization or scheduler lease unavailable." :
    providerDenied ? "Provider allowance exhausted." : "Mission request allowance exhausted or replay active.";
}

function defaultNow(): IsoTimestamp {
  return new Date().toISOString();
}

function recordAuditIfMissionExists(store: MonolithStore | undefined, audit: AuditRecord): void {
  if (!store) {
    return;
  }
  try {
    if (store.getMission(audit.missionId) !== null) {
      store.recordAudit(audit);
    }
  } catch {
    // Do not mask the primary egress decision if audit persistence cannot run for an uncreated mission.
  }
}

/**
 * Wrap any HalTransport (live fetch or injected test transport) with mandatory
 * CHANDRA deterministic egress authorization.
 *
 * The inner transport is NEVER called when CHANDRA denies egress.
 */
export function wrapTransportWithChandraGate(input: {
  readonly supervisor: ChandraSupervisor;
  readonly transport: HalTransport;
  readonly store?: MonolithStore;
  readonly now?: () => IsoTimestamp;
  readonly onAudit?: (audit: AuditRecord) => void;
  readonly reserve?:()=>boolean;
}): HalTransport {
  const now = input.now ?? defaultNow;

  return async (request: HalHttpRequest): Promise<HalTransportDecision> => {
    const startMs = Date.now();
    if (input.store?.replayOnly(request.metadata.missionId))
      return {ok:false,errorCode:"egress-denied",message:"Frozen replay.",retryable:false,latencyMs:0};
    const auth = input.supervisor.authorizeProviderEgress({
      missionId: request.metadata.missionId,
      runId: request.metadata.runId,
      conversationId: request.metadata.conversationId,
      endpoint: request.url,
      dataClass: request.metadata.dataClass,
      model: request.metadata.model,
      now: now(),
    });
    input.onAudit?.(auth.audit);
    recordAuditIfMissionExists(input.store, auth.audit);

    if (!auth.allowed || auth.canonicalEndpoint === null) {
      return {
        ok: false,
        errorCode: "egress-denied",
        message: `${auth.reasonCode}: ${auth.reason}`,
        retryable: false,
        latencyMs: Date.now() - startMs,
      };
    }

    if(request.signal?.aborted)return {ok:false,errorCode:"cancelled",message:"Cancelled.",retryable:false,latencyMs:0};
    const denial=reserveAttempt(input,request,auth.audit,now());
    if(denial)return {ok:false,errorCode:"egress-denied",message:denial,retryable:false,latencyMs:Date.now()-startMs};
    return input.transport({
      ...request,
      url: auth.canonicalEndpoint,
    });
  };
}

/**
 * Create a live fetch-backed HalTransport enforced by CHANDRA egress policy
 * (explicit opt-in, exact host allowlist, HTTPS/loopback, no redirects,
 * non-synthetic data denial, structured egress audits).
 */
export function createChandraGatedHalTransport(input: {
  readonly supervisor: ChandraSupervisor;
  readonly store?: MonolithStore;
  readonly now?: () => IsoTimestamp;
  readonly fetchImpl?: typeof fetch;
  readonly onAudit?: (audit: AuditRecord) => void;
  readonly reserve?:()=>boolean;
}): HalTransport {
  const now = input.now ?? defaultNow;
  return createFetchHalTransport({
    authorizeEgress: (request) => {
      if (input.store?.replayOnly(request.metadata.missionId))
        return {allowed:false,canonicalEndpoint:null,reasonCode:"frozen-replay",reason:"Frozen replay."};
      const auth = input.supervisor.authorizeProviderEgress({
        missionId: request.metadata.missionId,
        runId: request.metadata.runId,
        conversationId: request.metadata.conversationId,
        endpoint: request.url,
        dataClass: request.metadata.dataClass,
        model: request.metadata.model,
        now: now(),
      });
      input.onAudit?.(auth.audit);
      recordAuditIfMissionExists(input.store, auth.audit);
      if(auth.allowed && auth.canonicalEndpoint && !request.signal?.aborted){
        const denial=reserveAttempt(input,request,auth.audit,now());
        if(denial)return {allowed:false,canonicalEndpoint:null,reasonCode:"request-allowance",reason:denial};
      }
      return {
        allowed: auth.allowed,
        canonicalEndpoint: auth.canonicalEndpoint,
        reasonCode: auth.reasonCode,
        reason: auth.reason,
      };
    },
    ...(input.fetchImpl !== undefined ? { fetchImpl: input.fetchImpl } : {}),
  });
}

/** Injectable network dependencies for a CHANDRA-gated transport. */
export interface GatedTransportDeps {
  /** Injected raw transport (tests). Still gated by CHANDRA before every call. */
  readonly transport?: HalTransport;
  /** Injected fetch implementation for the live-fetch transport. */
  readonly fetchImpl?: typeof fetch;
}

/**
 * The single place that chooses between an injected raw transport and the live
 * fetch transport. Both paths are gated by CHANDRA; callers never build an
 * ungated transport themselves.
 */
export function createGatedHalTransport(
  input: GatedTransportDeps & {
    readonly supervisor: ChandraSupervisor;
    readonly store?: MonolithStore;
    readonly now?: () => IsoTimestamp;
    readonly onAudit?: (audit: AuditRecord) => void;
    readonly reserve?:()=>boolean;
  },
): HalTransport {
  const common = {
    supervisor: input.supervisor,
    ...(input.reserve?{reserve:input.reserve}:{}),
    ...(input.store !== undefined ? { store: input.store } : {}),
    ...(input.now !== undefined ? { now: input.now } : {}),
    ...(input.onAudit !== undefined ? { onAudit: input.onAudit } : {}),
  };
  return input.transport !== undefined
    ? wrapTransportWithChandraGate({ ...common, transport: input.transport })
    : createChandraGatedHalTransport({
        ...common,
        ...(input.fetchImpl !== undefined ? { fetchImpl: input.fetchImpl } : {}),
      });
}

export interface CreateProviderHalRuntimeInput {
  readonly utilities?:import("../mcp/utilities.ts").UtilitySelector;
  readonly credential?:()=>Promise<string|null>;
  readonly profile: ProviderProfile;
  readonly supervisor: ChandraSupervisor;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly store?: MonolithStore;
  /** Optional raw transport (still wrapped in CHANDRA egress gate before invocation). */
  readonly transport?: HalTransport;
  readonly fetchImpl?: typeof fetch;
  readonly conversationId?: ConversationId | null;
  readonly now?: () => IsoTimestamp;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly onAudit?: (audit: AuditRecord) => void;
  readonly reserve?:()=>boolean;
}

/**
 * Construct a real-provider HalRuntime whose outbound transport is deterministically
 * gated by CHANDRA. Contains zero domain-specific logic.
 */
export function createProviderHalRuntime(input: CreateProviderHalRuntimeInput): {
  readonly runtime: HalRuntime;
  readonly adapter: ProviderHalAdapter;
  readonly transport: HalTransport;
} {
  const gatedTransport = createGatedHalTransport({
    supervisor: input.supervisor,
    ...(input.reserve?{reserve:input.reserve}:{}),
    ...(input.transport !== undefined ? { transport: input.transport } : {}),
    ...(input.fetchImpl !== undefined ? { fetchImpl: input.fetchImpl } : {}),
    ...(input.store !== undefined ? { store: input.store } : {}),
    ...(input.now !== undefined ? { now: input.now } : {}),
    ...(input.onAudit !== undefined ? { onAudit: input.onAudit } : {}),
  });

  const adapter = new ProviderHalAdapter({
    ...(input.utilities?{utilities:input.utilities}:{}),
    profile: input.profile,
    transport: gatedTransport,
    env: input.env,
    ...(input.credential?{credential:input.credential}:{}),
    ...(input.conversationId !== undefined ? { conversationId: input.conversationId } : {}),
    ...(input.sleep !== undefined ? { sleep: input.sleep } : {}),
    ...(input.transport === undefined && input.fetchImpl === undefined ? { minToolRoundGapMs: 1200 } : {}),
  });
  const runtime = new HalRuntime(adapter);
  return { runtime, adapter, transport: gatedTransport };
}
