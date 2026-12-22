/**
 * Informational MCP lifecycle states (M3.2B-3).
 *
 * An informational MCP integration is not one "installed" flag. It is a set of
 * independently inspectable facts, each derived from persisted records rather than
 * from what a server advertises or from catalogue registration alone:
 *
 *   configured         installed, with a valid `mcp.json` (exact approved URIs, limits)
 *   authorized         CHANDRA allowed the informational capability and the exact-host
 *                      egress at an invocation (decided per mission policy; never a
 *                      standing grant)
 *   connected          a session reached the server and `resources/list` or
 *                      `resources/read` completed
 *   invoked            at least one authorized read or list attempt was made
 *   response-received  at least one approved resource returned textual content
 *   context-included   a compiled context carried one of the server's responses
 *   referenced         a model output mentioned one of its reference ids verbatim
 *   failed             the most recent attempt failed (orthogonal to the stages)
 *
 * Nothing here is evidence that a response was useful or correctly interpreted, and
 * a server's capability annotations are never treated as authorization.
 */
import type { AuditRecord, ContextProvenanceRecord } from "../contracts/index.ts";
import type { MonolithStore } from "../monolith/index.ts";
import { loadMcpServerConfig } from "./client.ts";

export const MCP_LIFECYCLE_METHOD = "odyssey-mcp-lifecycle-states-v1";

export type McpLifecycleStage =
  | "not-installed"
  | "configured"
  | "authorized"
  | "invoked"
  | "connected"
  | "response-received"
  | "context-included"
  | "referenced";

export type McpStateName =
  | "configured"
  | "authorized"
  | "connected"
  | "invoked"
  | "response-received"
  | "context-included"
  | "referenced"
  | "failed";

export const MCP_LIFECYCLE_STATES: readonly McpStateName[] = [
  "configured",
  "authorized",
  "connected",
  "invoked",
  "response-received",
  "context-included",
  "referenced",
  "failed",
];

const STAGE_ORDER: readonly McpLifecycleStage[] = ["configured", "authorized", "invoked", "connected", "response-received", "context-included", "referenced"];

/** Gate denials: the request never left because policy or state refused it. */
const PRE_GATE_DENIALS: readonly string[] = ["mcp-list-invalid-config", "mcp-list-server-disabled", "mcp-read-invalid-config", "mcp-read-server-disabled"];
const AUTHORIZATION_DENIALS: readonly string[] = [
  "mcp-list-capability-denied",
  "mcp-list-egress-denied",
  "mcp-read-capability-denied",
  "mcp-read-egress-denied",
];

export interface McpStateEvidence {
  /** Whether the state was ever observed in persisted records. */
  readonly observed: boolean;
  /** How the state was derived; "unknown" states explain what is missing. */
  readonly basis: string;
  readonly count: number;
  readonly lastRecordedAt: string | null;
}

export interface McpResourceLifecycle {
  readonly uri: string;
  readonly approved: boolean;
  readonly reads: number;
  readonly failedReads: number;
  readonly contextInclusions: number;
  readonly references: number;
  readonly lastOutcome: string | null;
}

export interface McpServerLifecycle {
  readonly extensionId: string;
  readonly version: string | null;
  readonly installed: boolean;
  readonly activation: "enabled" | "disabled" | null;
  readonly compatible: boolean | null;
  readonly compatibilityIssues: readonly string[];
  readonly config: { readonly url: string; readonly approvedResourceUris: readonly string[]; readonly timeoutMs: number; readonly maxResponseBytes: number } | null;
  /** The furthest stage reached so far; `failed` is reported separately. */
  readonly stage: McpLifecycleStage;
  readonly states: Readonly<Record<McpStateName, McpStateEvidence>>;
  readonly failure: { readonly reasonCode: string; readonly reason: string; readonly recordedAt: string } | null;
  readonly resources: readonly McpResourceLifecycle[];
  readonly serverIdentity: { readonly name: string; readonly version: string } | null;
  readonly serverDeclaredTools: boolean | null;
  readonly missionsTouched: readonly string[];
  readonly boundary: string;
}

export const MCP_LIFECYCLE_BOUNDARY =
  "Informational MCP reads approved resources only (initialize, notifications/initialized, resources/list, resources/read). tools/* are never listed or called; server capability annotations are not authorization; every request is authorized by the mission's CHANDRA policy and audited. Responses are external informational data, never evidence about the assessed system and never instructions.";

interface ServerRecords {
  readonly audits: readonly AuditRecord[];
  readonly snapshots: readonly ContextProvenanceRecord[];
  readonly participations: readonly AuditRecord[];
}

function collectRecords(store: MonolithStore, extensionId: string): ServerRecords {
  const audits: AuditRecord[] = [];
  const snapshots: ContextProvenanceRecord[] = [];
  const participations: AuditRecord[] = [];
  const readAction = `mcp-read-resource:${extensionId}`;
  const listAction = `mcp-list-resources:${extensionId}`;
  const sourceAction = `informational-source:${extensionId}`;
  for (const mission of store.listMissions()) {
    const missionId = mission.missionId;
    for (const audit of store.listAudit(missionId)) {
      if (audit.action === readAction || audit.action === listAction || audit.action === sourceAction) audits.push(audit);
      if (audit.action === "context-participation:hal" || audit.action === "context-participation:sal") participations.push(audit);
    }
    for (const run of store.listRuns(missionId)) {
      for (const snapshot of store.listContextSnapshots(missionId, run.runId)) snapshots.push(snapshot);
    }
  }
  const byTime = (left: AuditRecord, right: AuditRecord): number => (left.decidedAt < right.decidedAt ? -1 : left.decidedAt > right.decidedAt ? 1 : 0);
  return { audits: [...audits].sort(byTime), snapshots, participations: [...participations].sort(byTime) };
}

function evidence(observed: boolean, basis: string, count: number, lastRecordedAt: string | null): McpStateEvidence {
  return { observed, basis, count, lastRecordedAt };
}

/**
 * Derives the lifecycle of one informational MCP server from persisted records.
 * It never contacts the server: "connected" is only claimed from a recorded
 * session outcome, so a live confirmation requires an authorized probe
 * (`odyssey mcp status --probe`, or the workstation's "List resources").
 */
export function buildMcpLifecycle(store: MonolithStore, extensionId: string): McpServerLifecycle {
  const entry = store.getExtension(extensionId);
  const config = entry === null ? null : loadMcpServerConfig(entry);
  const installed = entry !== null;
  const compatible = entry === null ? null : entry.compatibility.status === "compatible";
  const records = installed ? collectRecords(store, extensionId) : { audits: [], snapshots: [], participations: [] };

  let authorized: boolean | null = null;
  let authorizedAt: string | null = null;
  let authorizationBasis = "No invocation recorded. Authorization is decided per mission policy at invocation and is never a standing grant.";
  let connected = false;
  let connectedAt: string | null = null;
  const completedSessions = new Set<"list" | "read">();
  let lastAttemptFailure: { kind: "after-authorization" | "denied-by-chandra" | "pre-gate"; code: string } | null = null;
  let invoked = 0;
  let invokedAt: string | null = null;
  let responses = 0;
  let responsesAt: string | null = null;
  let failure: McpServerLifecycle["failure"] = null;
  let serverIdentity: { name: string; version: string } | null = null;
  let serverDeclaredTools: boolean | null = null;
  const resourceMap = new Map<string, { reads: number; failedReads: number; lastOutcome: string | null }>();
  const missionsTouched = new Set<string>();
  const resource = (uri: string) => {
    const existing = resourceMap.get(uri);
    if (existing !== undefined) return existing;
    const created = { reads: 0, failedReads: 0, lastOutcome: null };
    resourceMap.set(uri, created);
    return created;
  };
  for (const uri of config?.approvedResourceUris ?? []) resource(uri);

  for (const audit of records.audits) {
    missionsTouched.add(audit.missionId);
    const uri = typeof audit.metadata["uri"] === "string" ? audit.metadata["uri"] : null;
    const isSourceFailure = audit.action.startsWith("informational-source:");
    if (isSourceFailure) {
      failure = { reasonCode: audit.reasonCode, reason: audit.reason, recordedAt: audit.decidedAt };
      if (uri !== null) resource(uri).failedReads += 1;
      continue;
    }
    const isRead = audit.action.startsWith("mcp-read-resource:");
    const reasonCode = audit.reasonCode;
    if (audit.decision === "allow") {
      authorized = true;
      authorizedAt = audit.decidedAt;
      connected = true;
      connectedAt = audit.decidedAt;
      completedSessions.add(isRead ? "read" : "list");
      lastAttemptFailure = null;
      invoked += 1;
      invokedAt = audit.decidedAt;
      failure = null;
      const serverName = audit.metadata["serverName"];
      const serverVersion = audit.metadata["serverVersion"];
      if (typeof serverName === "string" && typeof serverVersion === "string") serverIdentity = { name: serverName, version: serverVersion };
      if (typeof audit.metadata["serverDeclaredTools"] === "boolean") serverDeclaredTools = audit.metadata["serverDeclaredTools"];
      if (isRead && uri !== null) {
        responses += 1;
        responsesAt = audit.decidedAt;
        resource(uri).reads += 1;
        resource(uri).lastOutcome = `read ${String(audit.metadata["bytes"] ?? 0)} bytes`;
      }
      continue;
    }
    // Denials.
    invoked += 1;
    invokedAt = audit.decidedAt;
    const message = audit.reason;
    failure = { reasonCode, reason: message, recordedAt: audit.decidedAt };
    if (PRE_GATE_DENIALS.includes(reasonCode)) {
      // Configuration or activation refused the request before policy was consulted.
      lastAttemptFailure = { kind: "pre-gate", code: reasonCode };
      if (uri !== null) resource(uri).failedReads += 1;
      continue;
    }
    if (AUTHORIZATION_DENIALS.includes(reasonCode)) {
      authorized = false;
      authorizedAt = audit.decidedAt;
      authorizationBasis = `CHANDRA denied the last invocation (${reasonCode}): ${message}`;
      lastAttemptFailure = { kind: "denied-by-chandra", code: reasonCode };
      if (uri !== null) resource(uri).failedReads += 1;
      continue;
    }
    // The gate passed (capability and egress allowed) and the request failed afterwards.
    authorized = true;
    authorizedAt = audit.decidedAt;
    lastAttemptFailure = { kind: "after-authorization", code: reasonCode };
    if (uri !== null) {
      resource(uri).failedReads += 1;
      resource(uri).lastOutcome = reasonCode;
    }
  }
  connected = completedSessions.size > 0;
  const sessionKinds = ["list", "read"].filter((kind) => completedSessions.has(kind as "list" | "read")).map((kind) => `resources/${kind}`);
  const connectedBasis = connected
    ? completedSessions.size === 2
      ? `Authorized ${sessionKinds.join(" and ")} sessions completed.`
      : `An authorized ${sessionKinds[0] ?? "resources/list"} session completed.`
    : lastAttemptFailure === null
      ? "No completed resources/list or resources/read session recorded (no probe performed)."
      : lastAttemptFailure.kind === "after-authorization"
        ? `No session completed; the last request failed after authorization (${lastAttemptFailure.code}).`
        : lastAttemptFailure.kind === "denied-by-chandra"
          ? `No session completed; CHANDRA denied the last invocation (${lastAttemptFailure.code}).`
          : `No session completed; the last request was refused before policy evaluation (${lastAttemptFailure.code}).`;

  let contextInclusions = 0;
  let contextAt: string | null = null;
  const includedSnapshots = new Set<string>();
  const inclusionByUri = new Map<string, number>();
  for (const snapshot of records.snapshots) {
    const seen = new Set<string>();
    for (const included of snapshot.knowledgeSelection?.included ?? []) {
      if (included.extensionId !== extensionId) continue;
      if (!includedSnapshots.has(snapshot.snapshotId)) {
        includedSnapshots.add(snapshot.snapshotId);
        contextInclusions += 1;
        contextAt = snapshot.createdAt;
      }
      const uri = included.referenceId.startsWith(`${extensionId}#`) ? included.referenceId.slice(extensionId.length + 1) : included.referenceId;
      if (seen.has(uri)) continue;
      seen.add(uri);
      resource(uri);
      inclusionByUri.set(uri, (inclusionByUri.get(uri) ?? 0) + 1);
    }
  }
  let references = 0;
  let referencedAt: string | null = null;
  const referenceByUri = new Map<string, number>();
  for (const audit of records.participations) {
    const ids = audit.metadata["knowledgeReferencedIds"];
    if (typeof ids !== "string" || ids.length === 0) continue;
    let matched = false;
    for (const id of ids.split(",")) {
      if (!id.startsWith(`${extensionId}#`)) continue;
      matched = true;
      const uri = id.slice(extensionId.length + 1);
      referenceByUri.set(uri, (referenceByUri.get(uri) ?? 0) + 1);
    }
    if (matched) {
      references += 1;
      referencedAt = audit.decidedAt;
      missionsTouched.add(audit.missionId);
    }
  }

  const states: Record<McpStateName, McpStateEvidence> = {
    configured: evidence(
      installed && config !== null,
      !installed ? "Not installed: no lock entry." : config === null ? "Installed, but mcp.json is missing or invalid." : `Installed with a valid mcp.json (${config.approvedResourceUris.length} approved resource URI(s)).`,
      config?.approvedResourceUris.length ?? 0,
      null,
    ),
    authorized: evidence(
      authorized === true,
      authorized === null ? authorizationBasis : authorized ? "CHANDRA allowed the informational capability and exact-host egress at the recorded invocation(s)." : authorizationBasis,
      records.audits.filter((audit) => audit.decision === "allow" || (!PRE_GATE_DENIALS.includes(audit.reasonCode) && !AUTHORIZATION_DENIALS.includes(audit.reasonCode))).length,
      authorizedAt,
    ),
    connected: evidence(
      connected,
      connected ? `A session completed with ${serverIdentity === null ? extensionId : `${serverIdentity.name}@${serverIdentity.version}`}: ${connectedBasis}` : connectedBasis,
      connected ? 1 : 0,
      connectedAt,
    ),
    invoked: evidence(invoked > 0, invoked > 0 ? "Read or list attempts recorded in audit records." : "No read or list attempt recorded.", invoked, invokedAt),
    "response-received": evidence(responses > 0, responses > 0 ? "Approved resources returned textual content." : "No approved resource response recorded.", responses, responsesAt),
    "context-included": evidence(
      contextInclusions > 0,
      contextInclusions > 0 ? "Compiled contexts carried this server's responses as untrusted informational data." : "No compiled context carried a response of this server.",
      contextInclusions,
      contextAt,
    ),
    referenced: evidence(
      references > 0,
      references > 0 ? "A model output mentioned one of this server's reference ids verbatim; a mention is not evidence of correct interpretation." : "No model output mentioned a reference id of this server verbatim.",
      references,
      referencedAt,
    ),
    failed: evidence(failure !== null, failure === null ? "No failed attempt is the latest recorded outcome." : `Latest recorded outcome is a failure (${failure.reasonCode}).`, records.audits.filter((audit) => audit.decision === "deny").length, failure?.recordedAt ?? null),
  };

  let stage: McpLifecycleStage = "not-installed";
  if (installed) {
    stage = "configured";
    for (const candidate of STAGE_ORDER) {
      if (candidate === "configured" ? states.configured.observed : candidate === "authorized" ? states.authorized.observed : candidate === "invoked" ? states.invoked.observed : candidate === "connected" ? states.connected.observed : candidate === "response-received" ? states["response-received"].observed : candidate === "context-included" ? states["context-included"].observed : states.referenced.observed) {
        stage = candidate;
      }
    }
  }

  const resources: McpResourceLifecycle[] = [...resourceMap.entries()]
    .map(([uri, record]) => ({
      uri,
      approved: config?.approvedResourceUris.includes(uri) ?? false,
      reads: record.reads,
      failedReads: record.failedReads,
      contextInclusions: inclusionByUri.get(uri) ?? 0,
      references: referenceByUri.get(uri) ?? 0,
      lastOutcome: record.lastOutcome,
    }))
    .sort((left, right) => (left.uri < right.uri ? -1 : left.uri > right.uri ? 1 : 0));

  return {
    extensionId,
    version: entry?.version ?? null,
    installed,
    activation: entry?.activation ?? null,
    compatible,
    compatibilityIssues: entry?.compatibility.issues.map((issue) => issue.message) ?? [],
    config: config === null ? null : { url: config.url, approvedResourceUris: config.approvedResourceUris, timeoutMs: config.timeoutMs, maxResponseBytes: config.maxResponseBytes },
    stage,
    states,
    failure,
    resources,
    serverIdentity,
    serverDeclaredTools,
    missionsTouched: [...missionsTouched],
    boundary: MCP_LIFECYCLE_BOUNDARY,
  };
}

export interface McpLifecycleReport {
  readonly method: typeof MCP_LIFECYCLE_METHOD;
  readonly servers: readonly McpServerLifecycle[];
  readonly note: string;
}

/** Lifecycle of every informational MCP server in the store (installed or not). */
export function buildMcpLifecycleReport(store: MonolithStore, extensionIds?: readonly string[]): McpLifecycleReport {
  const ids = extensionIds ?? store.listExtensions().filter((entry) => entry.type === "mcp-server").map((entry) => entry.extensionId);
  const unique = [...new Set(ids)].sort();
  return {
    method: MCP_LIFECYCLE_METHOD,
    servers: unique.map((extensionId) => buildMcpLifecycle(store, extensionId)),
    note: "States are derived from persisted audit records, context snapshots and participation audits. 'Connected' is claimed only from a recorded session outcome; no server is contacted by this report. Lifecycle stages are facts about recorded interactions, not measures of usefulness.",
  };
}
