import { hashCanonicalValue, sha256Digest, type RunRecord, type Sha256Digest } from "../../src/contracts/index.ts";
import { parseAssessmentPlan, parseEngagementRevision } from "../../src/contracts/engagement.ts";
import { assessmentActionDigest, parseAssessmentAction } from "../../src/contracts/assessment-action.ts";
import {
  FIELD_WEB_EVIDENCE_MAX_BYTES, FIELD_WEB_JOB_RESERVATION_BYTES, FIELD_WEB_PYTHON_CAPABILITIES, FIELD_WEB_SERVICE, FIELD_WEB_USER_AGENT, fieldDepthMethods, fieldScopeEntries,
  parseFieldWebAcquisition, parseFieldWebScope, type FieldDepth, type FieldWebAcquisition, type FieldWebCapability, type FieldWebHeader, type FieldWebMethod,
  type FieldWebScope,
} from "../../src/contracts/field-web.ts";
import { ChandraSupervisor, createFieldWebPolicy } from "../../src/chandra/index.ts";
import type { EvidenceRecord } from "../../src/contracts/types.ts";
import type { MonolithStore } from "../../src/monolith/index.ts";

export const FIELD_NOW = "2026-12-22T10:00:00.000Z";
export const FIELD_UNTIL = "2026-12-22T12:00:00.000Z";
export const FIELD_ORIGIN = "https://target.example";

export interface FieldSetup {
  readonly supervisor: ChandraSupervisor;
  readonly engagement: ReturnType<typeof parseEngagementRevision>;
  readonly plan: ReturnType<typeof parseAssessmentPlan>;
  readonly run: RunRecord;
  readonly scope: FieldWebScope;
  readonly entries: readonly { readonly fixtureId: string; readonly contentHash: string }[];
}

export function setupFieldEngagement(store: MonolithStore, options: {
  origins?: readonly string[];
  objective?: string;
  excludePaths?: readonly string[];
  allowPrivateAddresses?: boolean;
  automation?: "action" | "phase";
  /** Depth recorded on the scope; absent keeps the revision read-only. CHANDRA permits the same methods. */
  depth?: FieldDepth;
  /** Digest of a reviewed qualified worker: pins isolated Python into the engagement, the phase and the run. */
  python?: Sha256Digest;
  /** The survey reasons on the operator's configured HAL provider instead of an installed local model. */
  configuredProvider?: boolean;
  /** Also admits the survey's shell command capability; implies `python` (ADR 0093). */
  shell?: Sha256Digest;
} = {}): FieldSetup {
  const worker = options.shell ?? options.python;
  const execution = [...(worker ? ["python.run"] : []), ...(options.shell ? ["shell.run"] : [])];
  const scope = parseFieldWebScope({
    origins: [...(options.origins ?? [FIELD_ORIGIN])], excludePaths: [...(options.excludePaths ?? [])],
    respectRobots: true, allowPrivateAddresses: options.allowPrivateAddresses ?? false, ...(options.depth ? { depth: options.depth } : {}),
  });
  store.createMission({ missionId: "m", title: "Field engagement", objective: options.objective ?? "Assess target", createdAt: FIELD_NOW, updatedAt: FIELD_NOW });
  const supervisor = new ChandraSupervisor(createFieldWebPolicy({
    missionId: "m",
    targetHosts: scope.origins.map(origin => new URL(origin).host), allowPrivateAddresses: scope.allowPrivateAddresses,
    allowedSchemes: [...new Set(scope.origins.map(origin => new URL(origin).protocol.slice(0, -1) as "http" | "https"))],
    ...(options.depth ? { allowedMethods: fieldDepthMethods(options.depth) } : {}),
    providerHosts: ["127.0.0.1:11434"],
    extraCapabilities: execution,
  }));
  const entries = fieldScopeEntries(scope);
  const capabilities = ["web.fetch", "web.inspect", ...(worker ? FIELD_WEB_PYTHON_CAPABILITIES : []), ...(options.shell ? ["shell.run"] : [])];
  const engagement = store.engagements.appendEngagement(parseEngagementRevision({
    schemaVersion: "engagement-v1", missionId: "m", engagementId: "e", revision: 1, previousDigest: null,
    recordedAt: FIELD_NOW, operatorIdentity: "operator", kind: "penetration-testing", objective: options.objective ?? "Assess target",
    authorization: { reference: "written-test-authorization", validFrom: FIELD_NOW, validUntil: FIELD_UNTIL },
    profile: "field-web", fieldScope: scope, fixtures: entries, allowedCapabilities: capabilities,
    ...(worker ? { workerEnvironmentDigest: worker } : {}),
    automation: options.automation ?? "action",
    limits: { actions: 6, bytes: 6 * FIELD_WEB_JOB_RESERVATION_BYTES, steps: 8, wallMs: 600000 },
    ...(options.configuredProvider ? { providerData: "configured-provider" } : { providerData: "local-only", localModel: "test-model" }),
  }));
  const plan = store.engagements.appendPlan(parseAssessmentPlan({
    schemaVersion: "assessment-plan-v1", missionId: "m", engagementId: "e", engagementDigest: engagement.digest,
    planId: "p", revision: 1, previousDigest: null, recordedAt: FIELD_NOW,
    phases: [{ phaseId: "surface", objective: "Map the surface", fixtureIds: entries.map(entry => entry.fixtureId),
      capabilities, maxActions: 6 }],
  }));
  const run: RunRecord = store.createRun({
    runId: "r", missionId: "m", parentRunId: null, state: "pending",
    pinned: { domainId: "field-web", domainRevision: "1.0", dcsVersion: "1.0", questionId: "field-web-surface",
      limits: supervisor.getPolicy().limits, allowedCapabilities: ["network.fetch", "persistence.local", ...execution],
      effectiveSettingsHash: hashCanonicalValue({ engagement: engagement.digest, plan: plan.digest }) },
    createdAt: FIELD_NOW, updatedAt: FIELD_NOW, completedAt: null, failure: null,
    cancellationRequestedAt: null, cancellationReason: null,
  });
  const gate = supervisor.authorizeRunTransition({ missionId: "m", run, toState: "running",
    reasonCode: "engagement-start", reason: "Field test", now: FIELD_NOW });
  if (!gate.allowed) throw new Error(gate.reason);
  store.commitAuthorizedTransition({ transition: gate.transition });
  return { supervisor, engagement, plan, run, scope, entries };
}

/** A shell line the survey's model proposes inside the engagement's pinned worker. */
export function shellAction(setup: FieldSetup, command: string, patch: { actionId?: string } = {}) {
  const environmentDigest = setup.engagement.workerEnvironmentDigest;
  if (!environmentDigest) throw new Error("The engagement pins no worker.");
  return parseAssessmentAction({
    actionId: patch.actionId ?? "shell", missionId: "m", runId: "r", engagementDigest: setup.engagement.digest,
    planDigest: setup.plan.digest, phaseId: "surface", actorRole: "hal", actorId: "hal-a",
    capabilityId: "shell.run", capabilityVersion: "1", parameters: { command, environmentDigest }, rationale: "Run a tool inside the worker",
  });
}

export function fieldAction(setup: FieldSetup, patch: {
  actionId?: string; path?: string; method?: FieldWebMethod; contentType?: string; body?: string; headers?: readonly FieldWebHeader[];
  capabilityId?: FieldWebCapability; fixtureIndex?: number; phaseId?: string;
} = {}) {
  const entry = setup.entries[patch.fixtureIndex ?? 0]!;
  const capabilityId = patch.capabilityId ?? "web.fetch";
  return parseAssessmentAction({
    actionId: patch.actionId ?? "a", missionId: "m", runId: "r", engagementDigest: setup.engagement.digest,
    planDigest: setup.plan.digest, phaseId: patch.phaseId ?? "surface", actorRole: "hal", actorId: "hal-a",
    capabilityId, capabilityVersion: "1",
    parameters: { fixtureId: entry.fixtureId, contentHash: entry.contentHash, path: patch.path ?? "/", method: patch.method ?? "GET",
      ...(patch.body !== undefined ? { contentType: patch.contentType, body: patch.body } : {}), ...(patch.headers ? { headers: patch.headers } : {}) },
    rationale: "Map the authorized surface",
  });
}

const FIELD_TLS = { version: "TLSv1.3", cipher: "TLS_AES_128_GCM_SHA256", authorized: true, authorizationError: null,
  subject: "CN=target.example", issuer: "CN=Public CA", validFrom: "Jan  1 00:00:00 2026 GMT", validTo: "Jan  1 00:00:00 2027 GMT",
  daysRemaining: 10, subjectAltNames: ["DNS:target.example"] } as const;

/** A valid observed acquisition with deterministic checks applied, as the workflow would persist it. */
export function fieldAcquisition(patch: Partial<FieldWebAcquisition> = {}, scope = parseFieldWebScope({
  origins: [FIELD_ORIGIN], excludePaths: [], respectRobots: true, allowPrivateAddresses: false })): FieldWebAcquisition {
  const text = patch.text ?? "Welcome to the target";
  const bytes = new TextEncoder().encode(text).length;
  return parseFieldWebAcquisition({
    schemaVersion: "field-web-acquisition-v1", serviceId: FIELD_WEB_SERVICE, scopeId: "scope-0", origin: FIELD_ORIGIN,
    path: "/", method: "GET", operation: "web.fetch", outcome: "observed", detail: null, status: 200,
    contentType: "text/html; charset=utf-8", headers: [{ name: "strict-transport-security", value: "max-age=31536000" }],
    cookies: [], redirectTarget: null, redirectInScope: null, tls: FIELD_TLS, addresses: ["93.184.216.34"], addressClass: "public",
    title: "Target", text, redactions: 0, sensitive: false, links: [], forms: [], scripts: [], technologies: [],
    checks: [{ id: "hsts", status: "pass", detail: "max-age=31536000" }], bodyBytes: bytes, bodyTruncated: false,
    originalDigest: sha256Digest(text), originalBytes: bytes, timingMs: 12,
    transport: { kind: "http-client", requestCount: 1, redirectFollowed: false, userAgent: FIELD_WEB_USER_AGENT },
    ...patch,
  });
}

export function fieldEvidence(setup: FieldSetup, action: ReturnType<typeof fieldAction>, acquisition: FieldWebAcquisition,
  patch: { evidenceId?: string; ingestedAt?: string } = {}): EvidenceRecord {
  const rawContent = JSON.stringify(acquisition);
  return {
    missionId: "m", runId: "r", evidenceId: patch.evidenceId ?? `ev-${action.actionId}`, artifactKind: "response",
    mediaType: "application/json", basis: "observed", synthetic: false, trustClass: "untrusted-artifact",
    byteLength: new TextEncoder().encode(rawContent).length, rawContent, contentHash: sha256Digest(rawContent),
    provenance: { sourceId: acquisition.scopeId, sourceRevision: assessmentActionDigest(action), sourcePath: null,
      acquisitionMethod: acquisition.operation === "web.inspect" ? "field-web-inspect" : "field-web-fetch",
      capturedAt: patch.ingestedAt ?? FIELD_NOW, ingestedAt: patch.ingestedAt ?? FIELD_NOW, derivationLinks: [], relationships: [] },
  } as EvidenceRecord;
}

export const FIELD_RESERVATION_BYTES = FIELD_WEB_EVIDENCE_MAX_BYTES;
