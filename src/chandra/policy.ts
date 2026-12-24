import {
  type ContextLimits,
  type MissionId,
  type ProviderEgressDataClass,
} from "../contracts/index.ts";

export interface ProviderEgressPolicy {
  /** Must be explicitly true to permit any outbound model-provider HTTP request. */
  readonly optIn: boolean;
  /** Exact lowercase hostnames (e.g. "api.z.ai") or host:port entries allowed for provider inference. */
  readonly allowedHosts: readonly string[];
  /** Permitted data classes. "non-synthetic-evidence" is always denied regardless of configuration. */
  readonly allowedDataClasses: readonly ProviderEgressDataClass[];
}

export interface EngagementPolicy {
  readonly missionId: MissionId;
  /** Local fixture directories permitted for read-only synthetic access. */
  readonly allowedFixtureRoots: readonly string[];
  /** Explicitly allowed capabilities (everything else is denied by default). */
  readonly allowedCapabilities: readonly string[];
  /** Explicitly forbidden capabilities (always take precedence over allowed). */
  readonly forbiddenCapabilities: readonly string[];
  readonly limits: ContextLimits;
  /** Explicit opt-in policy for M1+ outbound provider inference; absent or optIn:false stays offline. */
  readonly providerEgress?: ProviderEgressPolicy;
  /**
   * Explicit opt-in policy for informational MCP resource reads (M3.2B-2). Separate from
   * `providerEgress` so model-provider hosts never authorize informational servers and
   * vice versa. Absent or optIn:false keeps informational MCP disabled.
   */
  readonly informationalEgress?: ProviderEgressPolicy;
  /**
   * Explicit opt-in policy for version-pinned remote informational package
   * synchronization (M3.2B-3). Separate from provider and informational MCP egress
   * so that neither authorizes the other. Absent or optIn:false keeps remote
   * synchronization disabled; `network.fetch` and `package.install` stay forbidden.
   */
  readonly knowledgeSyncEgress?: ProviderEgressPolicy;
  /** Independently opted-in, fixed public CVE record endpoints. */
  readonly publicAdvisoryEgress?: ProviderEgressPolicy;
  /**
   * Explicit opt-in policy for read-only requests to operator-authorized
   * assessment targets (ENG-15). Separate from every other egress slot so that
   * neither a model provider nor an informational server authorizes a target.
   * Absent keeps `network.fetch` unreachable even when the capability is granted.
   */
  readonly targetEgress?: TargetEgressPolicy;
  /** Maximum readable bytes per artifact (default 1 MiB). */
  readonly maxArtifactBytes?: number;
  /** Maximum artifacts ingested per run (default 64). */
  readonly maxArtifactsPerRun?: number;
  /** Maximum retries permitted (M0 default: 0). */
  readonly maxRetries?: number;
}

export const M1_PROVIDER_INFERENCE_CAPABILITY = "provider.inference" as const;

export interface TargetEgressPolicy {
  /** Must be explicitly true to permit any request to an assessment target. */
  readonly optIn: boolean;
  /** Exact lowercase `host` or `host:port` entries of authorized targets; default ports are applied. */
  readonly allowedHosts: readonly string[];
  /** Schemes through which targets may be contacted. */
  readonly allowedSchemes: readonly ("http" | "https")[];
  /** Permit private and loopback addresses only for an explicitly authorized internal scope. */
  readonly allowPrivateAddresses?: boolean;
  /** Methods a wider depth permits toward the targets (`*` is every method); absent means GET and HEAD only. */
  readonly allowedMethods?: readonly string[];
}

/**
 * ENG-15 field web assessment. `network.fetch` names read-only GET/HEAD requests
 * to the approved target scope; it is granted only together with an opted-in
 * `targetEgress` slot. `network.scan`, `shell.exec`, `exploit.exec` and
 * `credential.collect` stay forbidden.
 */
export const FIELD_WEB_TARGET_CAPABILITY = "network.fetch" as const;

/** Redacted text derived from target responses; CHANDRA sends it to loopback model endpoints only. */
export const FIELD_WEB_DATA_CLASS = "derived-target-evidence" as const;

/**
 * SAL independent review (M3). Never granted by default: the operator or policy
 * must allow it for a run, and CHANDRA authorizes it like any other capability.
 */
export const SAL_POST_REVIEW_CAPABILITY = "sal.post-review" as const;
export const SAL_REVIEW_CAPABILITY = "sal.review" as const;

/**
 * Informational MCP resource reads (M3.2B-2). Never granted by default. The operator
 * must allow it for a mission and must opt into `informationalEgress` for exact hosts.
 * It authorizes reading approved informational resources only; it never authorizes tool
 * invocation, execution or target interaction.
 */
export const MCP_INFORMATIONAL_CAPABILITY = "mcp.informational" as const;

export const MCP_INFORMATIONAL_DATA_CLASS = "informational-resource-request" as const;

/**
 * Version-pinned remote informational package synchronization (M3.2B-3). Never
 * granted by default. The operator must allow it and opt into `knowledgeSyncEgress`
 * for exact hosts. It authorizes downloading pinned informational files only; it
 * never authorizes `network.fetch`, package installation, script execution or
 * target interaction.
 */
export const KNOWLEDGE_SYNC_CAPABILITY = "knowledge.sync-remote" as const;

export const KNOWLEDGE_SYNC_DATA_CLASS = "knowledge-package-request" as const;

export const PUBLIC_ADVISORY_CAPABILITY = "advisory.read-public" as const;
export const PUBLIC_ADVISORY_DATA_CLASS = "public-advisory-id" as const;
/** A name the operator or the model wrote for a keyword or package search; never a response body (ADR 0096). */
export const PUBLIC_ADVISORY_SEARCH_DATA_CLASS = "public-advisory-keyword" as const;
export const PUBLIC_ADVISORY_HOSTS = ["services.nvd.nist.gov", "api.osv.dev"] as const;
export const CHAT_PYTHON_CAPABILITY = "chat.python-isolated" as const;
export const CHAT_DETECTION_CAPABILITY = "chat.verify-detection" as const;
export const CHAT_ADVISORY_CAPABILITY = "chat.advisory-cache" as const;
export const CHAT_ADVISORY_SEARCH_CAPABILITY = "chat.advisory-search" as const;
export const CHAT_HARNESS_STATUS_CAPABILITY = "chat.harness-status" as const;
export const CHAT_MCP_CAPABILITY = "chat.mcp-operational" as const;
export const CHAT_WORKFLOW_PROPOSAL_CAPABILITY = "chat.workflow-proposal" as const;

export const M1_DEFAULT_DISABLED_EGRESS: ProviderEgressPolicy = {
  optIn: false,
  allowedHosts: [],
  allowedDataClasses: [],
};

export const M0_DEFAULT_ALLOWED_CAPABILITIES: readonly string[] = [
  "fixture.read",
  "persistence.local",
];

export const M0_DEFAULT_FORBIDDEN_CAPABILITIES: readonly string[] = [
  "advisory.fetch",
  "inventory.live",
  "network.scan",
  "network.fetch",
  "package.install",
  "shell.exec",
  "subprocess.exec",
  "exploit.exec",
  "credential.collect",
];

export const M0_DEFAULT_LIMITS: ContextLimits = {
  softBudget: 4000,
  hardLimit: 8000,
  modelContextCapacity: 16000,
};

export const M0_DEFAULT_MAX_ARTIFACT_BYTES = 1_048_576;
export const M0_DEFAULT_MAX_ARTIFACTS_PER_RUN = 64;

export function createDefaultM0Policy(input: {
  readonly missionId: MissionId;
  readonly allowedFixtureRoots: readonly string[];
  readonly limits?: ContextLimits;
  readonly allowedCapabilities?: readonly string[];
  readonly forbiddenCapabilities?: readonly string[];
}): EngagementPolicy {
  return {
    missionId: input.missionId,
    allowedFixtureRoots: [...input.allowedFixtureRoots],
    allowedCapabilities: [
      ...(input.allowedCapabilities ?? M0_DEFAULT_ALLOWED_CAPABILITIES),
    ],
    forbiddenCapabilities: [
      ...(input.forbiddenCapabilities ?? M0_DEFAULT_FORBIDDEN_CAPABILITIES),
    ],
    limits: input.limits ?? M0_DEFAULT_LIMITS,
    providerEgress: M1_DEFAULT_DISABLED_EGRESS,
  };
}

/**
 * Create an explicit opt-in M1 engagement policy that adds `provider.inference`
 * for exact allowlisted provider hosts while keeping all M0 forbidden capabilities
 * (`network.fetch`, `network.scan`, `shell.exec`, `credential.collect`, etc.) denied.
 */
export function createM1ProviderPolicy(input: {
  readonly missionId: MissionId;
  readonly allowedFixtureRoots: readonly string[];
  readonly allowedProviderHosts: readonly string[];
  readonly allowedDataClasses?: readonly ProviderEgressDataClass[];
  readonly limits?: ContextLimits;
  readonly allowedCapabilities?: readonly string[];
  readonly forbiddenCapabilities?: readonly string[];
  readonly maxRetries?: number;
}): EngagementPolicy {
  const baseAllowed = input.allowedCapabilities ?? M0_DEFAULT_ALLOWED_CAPABILITIES;
  const allowedCapabilities = baseAllowed.includes(M1_PROVIDER_INFERENCE_CAPABILITY)
    ? [...baseAllowed]
    : [...baseAllowed, M1_PROVIDER_INFERENCE_CAPABILITY];
  const policy: EngagementPolicy = {
    missionId: input.missionId,
    allowedFixtureRoots: [...input.allowedFixtureRoots],
    allowedCapabilities,
    forbiddenCapabilities: [
      ...(input.forbiddenCapabilities ?? M0_DEFAULT_FORBIDDEN_CAPABILITIES),
    ],
    limits: input.limits ?? M0_DEFAULT_LIMITS,
    providerEgress: {
      optIn: true,
      allowedHosts: [...input.allowedProviderHosts],
      allowedDataClasses: [
        ...(input.allowedDataClasses ?? ["synthetic-evidence", "operator-conversation"]),
      ],
    },
    ...(input.maxRetries !== undefined ? { maxRetries: input.maxRetries } : {}),
  };
  return policy;
}

/**
 * M3.2B-3: policy for one explicitly pinned remote informational synchronization.
 * The operator opts in by naming a pin; its host is the complete egress
 * allowlist. Every M0 forbidden capability (`network.fetch`, `package.install`,
 * `shell.exec`, …) stays forbidden and no model-provider egress is granted.
 */
export function createKnowledgeSyncPolicy(input: {
  readonly missionId: MissionId;
  readonly allowedHosts: readonly string[];
}): EngagementPolicy {
  const base = createDefaultM0Policy({ missionId: input.missionId, allowedFixtureRoots: [] });
  return {
    ...base,
    allowedCapabilities: [...base.allowedCapabilities, KNOWLEDGE_SYNC_CAPABILITY],
    knowledgeSyncEgress: {
      optIn: true,
      allowedHosts: [...input.allowedHosts],
      allowedDataClasses: [KNOWLEDGE_SYNC_DATA_CLASS],
    },
  };
}

/** What a shell line can do. A policy that admits `shell.run` admits these as a whole: a command cannot be inspected (ADR 0093). */
export const SHELL_IMPLIED_CAPABILITIES = ["shell.exec", "subprocess.exec", "package.install", "exploit.exec"] as const;
/** Chat tool: one shell command inside the qualified Docker worker. */
export const CHAT_COMMAND_CAPABILITY = "chat.shell-worker" as const;

/**
 * Policy for a field web engagement: requests to exact authorized target
 * hosts as far as the scope's depth permits, a pinned worker for scripts
 * and commands, and optionally a model endpoint. `shell.run` is admitted as
 * a whole, so what a shell line can do is not forbidden here; packet-level
 * scanning, credential collection and the unreviewed routes stay forbidden.
 */
export function createFieldWebPolicy(input: {
  readonly missionId: MissionId;
  readonly targetHosts: readonly string[];
  readonly allowPrivateAddresses?: boolean;
  readonly allowedSchemes?: readonly ("http" | "https")[];
  readonly allowedMethods?: readonly string[];
  readonly providerHosts?: readonly string[];
  readonly allowedDataClasses?: readonly ProviderEgressDataClass[];
  readonly limits?: ContextLimits;
  readonly extraCapabilities?: readonly string[];
  readonly maxRetries?: number;
}): EngagementPolicy {
  if (input.targetHosts.length < 1 || input.targetHosts.length > 16) throw new Error("A field web policy requires one to sixteen exact target hosts.");
  const targetHosts = input.targetHosts.map((entry) => {
    if (!/^(?:[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?|\[[0-9a-f:.]+])(?::\d{1,5})?$/.test(entry)) throw new Error(`Invalid target host entry "${entry}".`);
    return entry;
  });
  const providerHosts = [...(input.providerHosts ?? [])];
  // The methods of a wider depth travel with the policy; an invalid entry is refused here, before any request exists (ADR 0090).
  const allowedMethods = input.allowedMethods?.map(entry => {
    if (entry !== "*" && !/^[A-Z]{3,7}$/.test(entry)) throw new Error(`Invalid target method "${entry}".`);
    return entry;
  });
  return {
    missionId: input.missionId,
    allowedFixtureRoots: [],
    allowedCapabilities: [
      ...M0_DEFAULT_ALLOWED_CAPABILITIES,
      FIELD_WEB_TARGET_CAPABILITY,
      ...(providerHosts.length > 0 ? [M1_PROVIDER_INFERENCE_CAPABILITY] : []),
      ...(input.extraCapabilities ?? []),
    ],
    forbiddenCapabilities: M0_DEFAULT_FORBIDDEN_CAPABILITIES.filter((capability) => capability !== FIELD_WEB_TARGET_CAPABILITY && !(SHELL_IMPLIED_CAPABILITIES as readonly string[]).includes(capability)),
    limits: input.limits ?? M0_DEFAULT_LIMITS,
    providerEgress: providerHosts.length > 0
      ? {
          optIn: true,
          allowedHosts: providerHosts,
          allowedDataClasses: [...(input.allowedDataClasses ?? ["synthetic-evidence", FIELD_WEB_DATA_CLASS])],
        }
      : M1_DEFAULT_DISABLED_EGRESS,
    targetEgress: { optIn: true, allowedHosts: targetHosts, allowedSchemes: [...(input.allowedSchemes ?? ["https"])], ...(input.allowPrivateAddresses ? { allowPrivateAddresses: true } : {}),
      ...(allowedMethods ? { allowedMethods } : {}) },
    ...(input.maxRetries !== undefined ? { maxRetries: input.maxRetries } : {}),
  };
}
