import { detectAutoMission, type DetectedAutoMission } from "../harness/auto-mission.ts";
import { saveConversationToEvidence } from "../harness/chat-evidence.ts";
import { workflowProposalRequest, type WorkflowStreamKickoff } from "./workflow-proposal.ts";
import { fieldStartRequest } from "./field-start.ts";
import type {WorkflowProposalDesk,SkillPin} from "../harness/workflow-proposals.ts";
import { assessmentQualificationRequest } from "./assessment-qualification.ts";
import { engagementRequest, type EngagementDesk } from "./engagement.ts";
export type { EngagementDesk } from "./engagement.ts";
import {createDiagnostics, type OutputPreview} from "./diagnostics.ts";
import {validLog,type Caveman,type CommandOutput} from "../mcp/caveman.ts";
import { learningReport } from "../knowledge/learning.ts";
import {DeskError} from "../mcp/discovery.ts";
import type {McpDesk} from "../mcp/desk.ts";
import { validPin } from "../contracts/work-products.ts";
import {validReuse,validTaskUpdate} from "../contracts/working-context.ts";
import { validSources } from "../contracts/source-turn.ts";
import { validHandoff } from "../contracts/mission-review.ts";
import { InvalidDecision } from "../knowledge/mission-decisions.ts";
import { MonolithPersistenceError } from "../monolith/index.ts";
/**
 * ODYSSEY local web workspace — request handler (M2/M3).
 *
 * Pure HTTP router over MONOLITH, CHANDRA, AE-35, HAL, SAL and DISCOVERY.
 * The server adapter (server.ts) adapts Bun.serve requests into `WebRequest`
 * and calls `handle()`.
 *
 * Trust boundary: loopback alone is not authorization (ADR 0002). Every API
 * request must carry the per-process session token and a loopback `Host`;
 * mutations must be same-origin JSON. Untrusted artifact text is returned as
 * data and must be rendered with textContent only.
 */

import { calculationOptions } from "./cognition.ts";
import { randomBytes } from "node:crypto";
import { dirname, isAbsolute, resolve, sep } from "node:path";
import {
  buildContextBudgetReport,
  parseContextWindowSettings,
} from "./context-budget.ts";
import type { ContextWindowSettings } from "./context-budget.ts";
import {
  EXTENSION_TYPES,
  HYPOTHESIS_LIFECYCLES,
  HYPOTHESIS_RELATION_KINDS,
  OUTCOME_VERIFICATION_SOURCES,
  PREDICTION_TEMPORAL_MODES,
  VERIFIED_OUTCOME_STATUSES,
} from "../contracts/index.ts";
import type {
  ContextLimits,
  ConversationId,
  EvidenceGap,
  EvidenceId,
  EvidenceLocator,
  ExtensionType,
  HypothesisId,
  MissionId,
  PlannedArtifactRef,
  PredictionTemporalMode,
  RunId,
} from "../contracts/index.ts";
import { EVALUATION_LIMITATIONS, MISSION_FAMILIES, type MissionFamily } from "../contracts/index.ts";
import { createReasoningRegistry, type StaticDomainRegistry } from "../discovery/index.ts";
import { parseContextBudgetConfiguration, resolveContextBudget } from "../ae35/budget.ts";
import { buildKnowledgeCoverage } from "../knowledge/coverage.ts";
import { M0_DEFAULT_LIMITS } from "../chandra/policy.ts";
import type { ContextBudgetConfiguration } from "../contracts/index.ts";
import {
  parseCalculationBatch,
  KnowledgeWorkflowError,
  type KnowledgeAction,
  type KnowledgeAssessmentAction,
  type KnowledgeEvidenceSelection,
  type KnowledgeHypothesisAction,
  type KnowledgeOutcomeAction,
  type KnowledgePredictionAction,
  type KnowledgePredictionInput,
  type KnowledgeRelationshipAction,
  type KnowledgeRequest,
  type KnowledgeTargetAction,
  type OdysseyHarness,
  type RunExecutionOutcome,
} from "../harness/index.ts";
import type { MonolithStore, RunInspectionView } from "../monolith/index.ts";
import type { HeuristicRegistry } from "../reasoning/index.ts";
import {
  buildMissionGraph,
  buildRunSummary,
  formatRunSummary,
  summaryInputFromInspection,
  summaryInputFromOutcome,
} from "../views/index.ts";
import {
  buildCognitionEvidence,
  buildCognitionOverview,
  buildHeuristicInspection,
  buildMathematicsCatalogue,
  evaluateInLaboratory,
} from "./cognition.ts";
import { redactedSummary, summaryPdf } from "./redacted.ts";
import { CaseError, type CaseEvent } from "../contracts/professional.ts";
import { sha256Digest } from "../contracts/canonical.ts";

import { PackageError } from "../extensions/defensive.ts";
import { buildWorkstation, resourcesFor } from "./workstation.ts";
import { buildMissionBrief } from "./mission-brief.ts";
import { buildHypothesisInspection } from "./hypotheses.ts";
import {
  buildEvidenceCatalog,
  buildMissionInvestigation,
  buildMissionsOverview,
  buildOperationalLogs,
  buildSystemInspection,
  buildTelemetryReport,
  type RuntimeActivitySnapshot,
  type RuntimeProbeSummary,
} from "./inspect.ts";
import {
  createExtensionCatalogue,
  findExcludedExtension,
  REVIEWED_EXCLUDED_EXTENSIONS,
  REVIEWED_EXTERNAL_SOURCES,
  parseReviewInput,
  ReviewInputError,
  type ExtensionCatalogue,
  type ReviewInput,
} from "../extensions/index.ts";
import { buildMcpLifecycleReport } from "../mcp/lifecycle.ts";
import {
  EVALUATION_DIRECTORY_NAME,
  EVALUATION_REPORTS_DIRECTORY,
  listEvaluationReports,
} from "../evaluation/report.ts";
import {
  buildConnectivityReport,
  type ConnectivityEdgeState,
  type ConnectivityFilters,
} from "../views/index.ts";

// Show the review text and pin the PDF bytes without transferring every archived PDF.
function casePreview(event: CaseEvent) {
  if (!event.archive) return event;
  const { pdf, clientPdf, ...preview } = event.archive;
  return { ...event, archive: { ...preview, ...(clientPdf ? {clientPdfDigest:sha256Digest(clientPdf)} : {}), pdfDigest: sha256Digest(pdf) } };
}


export interface WebRequest {
  readonly method: string;
  readonly path: string;
  readonly query: Readonly<Record<string, string>>;
  /** Header names in lower case. */
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string | null;
  readonly signal?: AbortSignal;
}

export interface WebResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  readonly stream?: ReadableStream<Uint8Array>;
}

/** Non-secret, operator-editable settings. Provider keys never pass through here. */
export interface WebSettings {
  /** Context limits for new runs; null uses the built-in defaults. */
  readonly limits: ContextLimits | null;
  readonly defaultSal: boolean;
  /**
   * M3.2B-3 per-consumer context budget profiles (HAL/SAL). Absent or null keeps
   * the legacy limits above; it never changes silently.
   */
  readonly contextConfiguration?: ContextBudgetConfiguration | null;
  /**
   * M3.2B-3 operator-declared provider context windows per consumer (null value = declared
   * unknown). Overrides the provider profile declaration for workspace runs; never verified here.
   */
  readonly providerContextWindowTokens?: ContextWindowSettings | null;
}

/** Options every mission runtime derives from the settings store (one load per request). */
export function contextOptions(
  settings: WebSettings,
): Pick<WebMissionOptions, "limits" | "contextConfiguration" | "providerContextWindowTokens"> {
  return {
    limits: settings.limits,
    contextConfiguration: settings.contextConfiguration ?? null,
    ...(settings.providerContextWindowTokens ? { providerContextWindowTokens: settings.providerContextWindowTokens } : {}),
  };
}

/**
 * Per-run integration choices for a mission runtime (M3.2B-2). Both are explicit opt-ins per
 * run: nothing is enabled silently, and neither grants a capability beyond those listed here.
 */
export interface WebMissionOptions {
  /** Internal approval endpoint inputs; not read from ordinary HTTP chat/run requests. */
  readonly workflowToolNames?:readonly string[];
  readonly workflowSkillPins?:readonly SkillPin[];
  readonly limits: ContextLimits | null;
  /** Per-consumer context budget configuration (M3.2B-3); null or absent keeps legacy limits. */
  readonly contextConfiguration?: ContextBudgetConfiguration | null;
  /** Workspace-declared provider windows (M3.2B-3); absent keeps the profile declaration. */
  readonly providerContextWindowTokens?: ContextWindowSettings;
  readonly sal: boolean;
  readonly salPost?: boolean;
  /** Use installed, enabled, compatible reviewed knowledge as reference material. */
  readonly knowledge?: boolean;
  /** Extension id of one enabled informational MCP server to consult; null or absent disables. */
  readonly informationalMcp?: string | null;
}

export interface WebSettingsStore {
  inspect?():{status:string;ignored:number};
  load(): WebSettings;
  save(settings: WebSettings): void;
}

export interface WebProviderProfileInfo {
  readonly name: string;
  readonly protocol: string;
  readonly model: string;
  readonly baseUrlHost: string | null;
  readonly authKind: string;
  readonly credentialEnvVar: string | null;
  readonly credentialConfigured: boolean;
  readonly builtIn: boolean;
  readonly active: boolean;
  /** Operator-declared window in the profile (M3.2B-3); null = not declared. */
  readonly contextWindowTokens?: number | null;
}

export interface WebMissionRuntime {
  readonly harness: OdysseyHarness;
  readonly halModel: string | null;
  readonly halIsMock: boolean;
  readonly salAvailable: boolean;
  readonly salReady?:boolean;
  readonly salModel?: string | null;
  readonly salProvider?: string | null;
  readonly salSharedWithHal?: boolean;
  readonly halProvider?: string | null;
  readonly halProfileName?: string | null;
  readonly halProtocol?: string | null;
  readonly halEndpointHost?: string | null;
  readonly halCredentialEnvVar?: string | null;
  readonly halCredentialConfigured?: boolean | null;
  /** Window declared by the active provider profile (M3.2B-3); null when unknown or mock. */
  readonly halContextWindowTokens?: number | null;
  readonly salContextWindowTokens?: number | null;
  readonly providerLimits?: Readonly<Record<"hal" | "sal", number | null>>;
  readonly allowedCapabilities?: readonly string[];
}

export interface WebDeps {
  readonly workflowDesk?:WorkflowProposalDesk;
  readonly engagementDesk?: EngagementDesk;
  readonly caveman?: Pick<Caveman,"status"|"preview">;
  readonly mcpDesk?:McpDesk;
  readonly connections?:{
    state():{revision:string;locked?:boolean;route:{hal:string;sal:string;effort?:string;salEffort?:string}};
    change(data:Record<string,unknown>):Promise<unknown>;
  };
  readonly store: MonolithStore;
  readonly registry: StaticDomainRegistry;
  readonly allowedFixtureRoots: readonly string[];
  readonly sessionToken: string;
  readonly port: number;
  readonly openMission: (
    missionId: string,
    options: WebMissionOptions,
  ) => WebMissionRuntime;
  readonly planFixtureDir: (
    directory: string,
  ) =>
    | { readonly ok: true; readonly artifacts: readonly PlannedArtifactRef[] }
    | { readonly ok: false; readonly error: string };
  readonly settingsStore: WebSettingsStore;
  /** Static assets keyed by request path ("/", "/app.js", "/styles.css", ...). */
  readonly staticFiles: Readonly<Record<string, { readonly body: string; readonly contentType: string }>>;
  /** Optional non-secret provider profile list for configuration visibility. */
  readonly listProviderProfiles?: () => readonly WebProviderProfileInfo[];
  /** Optional SQLite database path label for MONOLITH inspection (non-secret). */
  readonly dbPath?: string;
  /**
   * Optional heuristic registry for the read-only Cognition workspace. Without it the
   * mathematics and heuristic views report the registry as unavailable; nothing else changes.
   */
  readonly heuristicRegistry?: HeuristicRegistry;
  /**
   * Extension source roots for the catalogue (M3.2B-2). When absent the extension routes report
   * the catalogue as unavailable; nothing else changes. Roots are resolved by the host process,
   * never by the browser.
   */
  readonly extensionSourceRoots?: readonly string[];
}

export const SESSION_HEADER = "x-odyssey-session";

const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

const MAX_CHAT_CHARS = 128_000;
const MAX_BODY_BYTES = 256 * 1024;
const MAX_EVIDENCE_PREVIEW_CHARS = 20_000;
const ID_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/;
/** New runs and resumes require fresh per-invocation choices. */
function runInputs(deps: WebDeps, body: Record<string, unknown>) {
  const settings = deps.settingsStore.load();
  const salPost = body["salPost"] === true;
  const sal = salPost || (typeof body["sal"] === "boolean" ? body["sal"] : settings.defaultSal);
  // Knowledge and informational MCP are explicit per-run opt-ins (M3.2B-2); neither is default.
  let calculations;
  try {
    calculations = parseCalculationBatch(body["calculations"] === undefined ? [] : body["calculations"],
      deps.heuristicRegistry ?? createReasoningRegistry(deps.registry));
  } catch (error) {
    return { ok: false as const, error: fail(400, "invalid-calculation", error instanceof Error ? error.message : "Invalid calculation request.") };
  }
  const knowledge = body["knowledge"] === true;
  const informationalMcp =
    typeof body["informationalMcp"] === "string" && ID_PATTERN.test(body["informationalMcp"])
      ? body["informationalMcp"]
      : null;
  if (body["informationalMcp"] != null && informationalMcp === null) {
    return { ok: false as const, error: fail(400, "invalid-mcp", "Choose a valid informational server.") };
  }
  if (informationalMcp !== null) {
    const entry = deps.store.getExtension(informationalMcp);
    if (entry?.type !== "mcp-server" || entry.activation !== "enabled" || entry.compatibility.status !== "compatible") {
      return { ok: false as const, error: fail(400, "invalid-mcp", "The requested informational server is unavailable.") };
    }
  }
  return { ok: true as const, calculations, runtime: { ...contextOptions(settings), sal, ...(salPost ? { salPost } : {}), knowledge, informationalMcp } };
}

const LIMIT_KEYS = ["softBudget", "hardLimit", "modelContextCapacity"] as const;

function respond(
  status: number,
  body: string,
  contentType: string,
  extra: Readonly<Record<string, string>> = {},
): WebResponse {
  return { status, headers: { ...SECURITY_HEADERS, "Content-Type": contentType, ...extra }, body };
}

function json(status: number, value: unknown, extra: Readonly<Record<string, string>> = {}): WebResponse {
  return respond(status, JSON.stringify(value), "application/json; charset=utf-8", extra);
}

function fail(status: number, code: string, message: string): WebResponse {
  return json(status, { ok: false, code, error: message });
}

/** Length-independent comparison of two short strings. */
export function tokensMatch(provided: string, expected: string): boolean {
  if (provided.length !== expected.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) {
    difference |= provided.charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return difference === 0;
}

export function loopbackHosts(port: number): string[] {
  return [`127.0.0.1:${port}`, `localhost:${port}`];
}

/**
 * Enforces the browser-request trust boundary for one request.
 * Returns a rejection code, or null when the request may proceed.
 */
export function checkRequestBoundary(
  request: WebRequest,
  deps: Pick<WebDeps, "sessionToken" | "port">,
  isApi: boolean,
): string | null {
  const host = (request.headers["host"] ?? "").trim().toLowerCase();
  if (!loopbackHosts(deps.port).includes(host)) return "host-not-loopback";
  if (!isApi) return null;
  const token = (request.headers[SESSION_HEADER] ?? "").trim();
  if (!tokensMatch(token, deps.sessionToken)) return "session-token-required";
  if (request.method === "GET" || request.method === "HEAD") return null;
  const origin = (request.headers["origin"] ?? "").trim();
  if (origin !== "" && !loopbackHosts(deps.port).some((allowed) => origin === `http://${allowed}`)) {
    return "cross-origin-denied";
  }
  if (!(request.headers["content-type"] ?? "").toLowerCase().startsWith("application/json")) return "json-required";
  const limit = request.method === "POST" && /^\/api\/missions\/[^/]+\/packages$/.test(request.path)
    ? 3 * 1024 * 1024 : MAX_BODY_BYTES;
  if (request.body !== null && request.body.length > limit) return "body-too-large";
  return null;
}

function decodeSegment(segment: string): string | null {
  try {
    const decoded = decodeURIComponent(segment);
    return ID_PATTERN.test(decoded) ? decoded : null;
  } catch {
    return null;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Only omitted identifiers may use defaults. An invalid scope must never redirect a turn. */
function chatScope(body: Record<string, unknown>) {
  const missionId = body["missionId"] === undefined ? "general" : body["missionId"];
  const conversationId = body["conversationId"] ?? null;
  const linkedRunId = body["linkedRunId"] ?? null;
  if (typeof missionId !== "string" || !ID_PATTERN.test(missionId) ||
      (conversationId !== null && (typeof conversationId !== "string" || !ID_PATTERN.test(conversationId))) ||
      (linkedRunId !== null && (typeof linkedRunId !== "string" || !ID_PATTERN.test(linkedRunId)))) {
    return null;
  }
  return { missionId, conversationId, linkedRunId };
}

function sourceChoice(body: Record<string,unknown>, missionId:string, store:WebDeps["store"]) {
  const sources = body["sources"];
  if (sources !== undefined && !validSources(sources,missionId))
    return {ok:false as const, error:fail(400,"invalid-sources","Approve sources for this mission first.")};
  if (sources?.resource) {
    const entry = store.getExtension(sources.resource.server);
    if (!entry || entry.type!=="mcp-server" || entry.activation!=="enabled" || entry.compatibility.status!=="compatible")
      return {ok:false as const, error:fail(400,"invalid-mcp","Select an enabled informational server.")};
  }
  return {ok:true as const,sources};
}

function optionalString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  if (value === undefined) return undefined;
  return typeof value === "string" && value.trim().length > 0 && value.length <= 2000 ? value : undefined;
}

function parsePositiveQueryInt(raw: string | undefined, fallback: number, max: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) return fallback;
  return Math.min(parsed, max);
}

/** A fixture directory may only be named relative to an allowed root; never absolute, never traversing. */
export function resolveFixtureDirectory(directory: string, roots: readonly string[]): string | null {
  if (directory === "" || isAbsolute(directory) || directory.split(/[\\/]/).includes("..")) return null;
  for (const root of roots) {
    const base = resolve(root);
    const candidate = resolve(base, directory);
    if (candidate.startsWith(base + sep)) return candidate;
  }
  return null;
}

function runSummary(store: MonolithStore, registry: StaticDomainRegistry, missionId: MissionId, runId: RunId) {
  const view = store.getRunInspectionView(missionId, runId);
  if (view === null) return null;
  const domain = registry.get(view.run.pinned.domainId);
  const summary = buildRunSummary(summaryInputFromInspection(view), domain);
  return { view, summary, text: formatRunSummary(summary) };
}

function outcomeSummary(
  store: MonolithStore,
  registry: StaticDomainRegistry,
  outcome: RunExecutionOutcome,
  domainId: string,
) {
  const persisted = outcome.run === null ? null : store.getRunInspectionView(outcome.missionId, outcome.run.runId);
  const summary = buildRunSummary(summaryInputFromOutcome(outcome, persisted), registry.get(domainId));
  return { summary, text: formatRunSummary(summary), runId: outcome.run?.runId ?? null, state: outcome.state };
}

function evidencePreview(view: RunInspectionView) {
  return view.evidence.map((record) => ({
    evidenceId: record.evidenceId,
    sourceId: record.provenance.sourceId,
    artifactKind: record.artifactKind,
    mediaType: record.mediaType,
    byteLength: record.byteLength,
    synthetic: record.synthetic,
    contentHash: record.contentHash,
    rawContent: record.rawContent.slice(0, MAX_EVIDENCE_PREVIEW_CHARS),
    truncated: record.rawContent.length > MAX_EVIDENCE_PREVIEW_CHARS,
  }));
}

function describeCapabilities(registry: StaticDomainRegistry) {
  return registry.listCapabilities().map((capability) => ({
    id: capability.declaration.domainId,
    revision: capability.declaration.domainRevision,
    dcsVersion: capability.declaration.dcsVersion,
    supportedArtifactKinds: capability.declaration.supportedArtifactKinds,
    questions: capability.declaration.questions
      .filter((question) => capability.declaration.implementedQuestionIds.includes(question.questionId))
      .map((question) => ({ id: question.questionId, description: question.description })),
  }));
}

function describeMission(store: MonolithStore, registry: StaticDomainRegistry, missionId: string) {
  const runs = store.listRuns(missionId as MissionId).map((run) => {
    const current = runSummary(store, registry, missionId as MissionId, run.runId);
    return {
      runId: run.runId,
      state: run.state,
      domainId: run.pinned.domainId,
      questionId: run.pinned.questionId,
      label: current?.summary.answer?.label ?? null,
      isMock: current?.summary.source.kind === "mock",
    };
  });
  const graph = buildMissionGraph({
    title: store.getMission(missionId as MissionId)?.title ?? missionId,
    objective: store.getMission(missionId as MissionId)?.objective ?? "",
    runs: store
      .listRuns(missionId as MissionId)
      .map((run) => ({
        view: store.getRunInspectionView(missionId as MissionId, run.runId),
        domain: registry.get(run.pinned.domainId),
      }))
      .filter(
        (entry): entry is { view: RunInspectionView; domain: ReturnType<StaticDomainRegistry["get"]> } =>
          entry.view !== null,
      ),
  });
  return { runs, graph };
}

const CONNECTIVITY_EDGE_STATES: readonly ConnectivityEdgeState[] = [
  "declared",
  "available",
  "observed",
  "disabled",
  "failed",
  "planned",
  "disconnected",
];

/** Returns null when any supplied filter value is malformed; absent filters are omitted. */
function parseConnectivityFilters(query: Readonly<Record<string, string>>): ConnectivityFilters | null {
  const optional = (key: string): string | undefined => {
    const raw = query[key];
    return raw !== undefined && raw !== "" ? raw : undefined;
  };
  const missionId = optional("mission");
  const runId = optional("run");
  const component = optional("component");
  const extensionType = optional("extensionType");
  const state = optional("state");
  if (
    (missionId !== undefined && !ID_PATTERN.test(missionId)) ||
    (runId !== undefined && !ID_PATTERN.test(runId)) ||
    (component !== undefined && !ID_PATTERN.test(component)) ||
    (extensionType !== undefined && !EXTENSION_TYPES.includes(extensionType as ExtensionType)) ||
    (state !== undefined && !CONNECTIVITY_EDGE_STATES.includes(state as ConnectivityEdgeState))
  ) {
    return null;
  }
  return {
    ...(missionId !== undefined ? { missionId } : {}),
    ...(runId !== undefined ? { runId } : {}),
    ...(component !== undefined ? { component } : {}),
    ...(extensionType !== undefined ? { extensionType: extensionType as ExtensionType } : {}),
    ...(state !== undefined ? { state: state as ConnectivityEdgeState } : {}),
  };
}

/** The catalogue is constructed per request from the host-resolved source roots; never from request input. */
function resolveCatalogue(deps: Pick<WebDeps, "store" | "extensionSourceRoots">): ExtensionCatalogue | null {
  if (deps.extensionSourceRoots === undefined) return null;
  return createExtensionCatalogue({ store: deps.store, sourceRoots: deps.extensionSourceRoots });
}

/** Browser-facing catalogue state. Absolute content paths are never exposed. */
function describeCatalogue(catalogue: ExtensionCatalogue, events: ReturnType<MonolithStore["listExtensionEvents"]>, store: MonolithStore) {
  const installedIds = new Set(catalogue.listInstalled().map((entry) => entry.extensionId));
  const available = catalogue.listAvailable().map((source) => {
    const manifest = source.manifest;
    return {
      extensionId: source.extensionId,
      name: manifest?.extensionId ?? source.extensionId,
      type: manifest?.type ?? null,
      version: manifest?.version ?? null,
      reviewStatus: manifest?.review.status ?? null,
      licence: manifest?.source.licence.spdx ?? null,
      referenceCount: manifest?.references.length ?? 0,
      domains: manifest?.applicability.domains ?? [],
      issues: source.issues,
      duplicateIdentity: source.duplicateIdentity,
      installed: source.extensionId !== null && installedIds.has(source.extensionId),
      reviewedExclusion: source.extensionId !== null ? describeExclusion(source.extensionId) : null,
    };
  });
  const installed = catalogue.listInstalled().map((entry) => {
    const effective = catalogue.reviewStatus(entry.extensionId);
    return {
      extensionId: entry.extensionId,
      type: entry.type,
      version: entry.version,
      activation: entry.activation,
      compatibility: entry.compatibility,
      manifestHash: entry.manifestHash,
      installedAt: entry.installedAt,
      reviewStatus: effective?.status ?? entry.manifest.review.status,
      reviewOrigin: effective?.origin ?? null,
      reviewNote: effective?.note ?? null,
      reviewInvalidatedByManifestChange: effective?.invalidatedByManifestChange ?? false,
      lifecycle: catalogue.lifecycle(entry.extensionId),
      licence: entry.manifest.source.licence.spdx,
      source: entry.manifest.source,
      dependencies: entry.manifest.dependencies,
      referenceCount: entry.manifest.references.length,
      references: entry.manifest.references.map((reference) => ({
        referenceId: reference.referenceId,
        title: reference.title,
        priority: reference.priority,
        categories: reference.categories,
        technologies: reference.technologies,
      })),
      capabilities: entry.manifest.capabilities,
      execution: entry.manifest.execution,
      fileCount: entry.manifest.files.length,
      files: entry.manifest.files.map((file) => ({ path: file.path, bytes: file.bytes, sha256: file.sha256 })),
      applicability: entry.manifest.applicability,
    };
  });
  return {
    available,
    installed,
    events,
    reviewedSources: REVIEWED_EXTERNAL_SOURCES,
    excluded: REVIEWED_EXCLUDED_EXTENSIONS,
    mcpLifecycle: buildMcpLifecycleReport(store),
    knowledgeCoverage: buildKnowledgeCoverage({ installed: catalogue.listInstalled() }),
    note: "Manifest capabilities are declarations, not authorization. Installation never executes anything; activation grants no runtime capability. Capabilities are authorized by CHANDRA at the access boundary.",
  };
}

function describeExclusion(extensionId: string) {
  const record = findExcludedExtension(extensionId);
  return record === null ? null : { reason: record.reason, repository: record.repository };
}

function validateSettings(value: unknown): { ok: true; settings: WebSettings } | { ok: false; error: string } {
  const record = asRecord(value);
  if (record === null) return { ok: false, error: "Settings must be a JSON object." };
  if (Object.keys(record).some((key) => !["limits", "defaultSal", "contextConfiguration", "providerContextWindowTokens"].includes(key))) {
    return {
      ok: false,
      error: "Unknown setting. Only context limits, context profiles, declared provider windows and the SAL default can be changed here; credentials are never accepted.",
    };
  }
  let limits: ContextLimits | null = null;
  if (record["limits"] !== null && record["limits"] !== undefined) {
    const raw = asRecord(record["limits"]);
    if (raw === null) return { ok: false, error: "limits must be an object or null." };
    const parsed: Partial<Record<(typeof LIMIT_KEYS)[number], number>> = {};
    for (const key of LIMIT_KEYS) {
      const entry = raw[key];
      if (typeof entry !== "number" || !Number.isInteger(entry) || entry <= 0 || entry > 10_000_000) {
        return { ok: false, error: `limits.${key} must be a positive whole number.` };
      }
      parsed[key] = entry;
    }
    if (
      (parsed.softBudget ?? 0) > (parsed.hardLimit ?? 0) ||
      (parsed.hardLimit ?? 0) > (parsed.modelContextCapacity ?? 0)
    ) {
      return { ok: false, error: "Limits must satisfy softBudget <= hardLimit <= modelContextCapacity." };
    }
    limits = {
      softBudget: parsed.softBudget ?? 0,
      hardLimit: parsed.hardLimit ?? 0,
      modelContextCapacity: parsed.modelContextCapacity ?? 0,
    };
  }
  const sal = record["defaultSal"];
  if (sal !== undefined && typeof sal !== "boolean") return { ok: false, error: "defaultSal must be true or false." };
  let contextConfiguration: ContextBudgetConfiguration | null = null;
  if (record["contextConfiguration"] !== null && record["contextConfiguration"] !== undefined) {
    try {
      const parsedConfiguration = parseContextBudgetConfiguration(record["contextConfiguration"]);
      contextConfiguration = Object.keys(parsedConfiguration).length > 0 ? parsedConfiguration : null;
    } catch (error) {
      return {
        ok: false,
        error: `contextConfiguration is invalid: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }
  let providerContextWindowTokens: ContextWindowSettings | null = null;
  if (record["providerContextWindowTokens"] !== null && record["providerContextWindowTokens"] !== undefined) {
    try {
      providerContextWindowTokens = parseContextWindowSettings(record["providerContextWindowTokens"]);
    } catch (error) {
      return {
        ok: false,
        error: `providerContextWindowTokens is invalid: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }
  return {
    ok: true,
    settings: {
      limits,
      defaultSal: sal === true,
      ...(contextConfiguration !== null ? { contextConfiguration } : {}),
      ...(providerContextWindowTokens !== null ? { providerContextWindowTokens } : {}),
    },
  };
}

function formatSseEvent(event: string, data: unknown): Uint8Array {
  return new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

interface ActiveGenerationEntry {
  readonly requestId: string;
  readonly missionId: string;
  readonly conversationId: string | null;
  readonly model: string | null;
  readonly startedAt: string;
  readonly startedAtMs: number;
  readonly controller: AbortController;
}

// ---------------------------------------------------------------------------
// Knowledge entry (M3.2B)
// ---------------------------------------------------------------------------

type KnowledgeRequestParse =
  | { readonly ok: true; readonly request: KnowledgeRequest }
  | { readonly ok: false; readonly message: string };

function requestText(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function requestTextList(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((item) => typeof item === "string") ? [...value] : null;
}

/** Undefined = field absent; null = present but null or of the wrong JSON type. */
function optionalRequestText(record: Record<string, unknown>, key: string): string | null | undefined {
  const value = record[key];
  if (value === undefined) return undefined;
  return requestText(value);
}

/**
 * Converts an operator's JSON into a typed `KnowledgeRequest`. Only JSON
 * shapes are checked here; the harness workflow validates the request and
 * CHANDRA validates the resulting records before anything is stored.
 */
export function parseKnowledgeRequest(body: Record<string, unknown>): KnowledgeRequestParse {
  const missionId = requestText(body["missionId"]);
  const operatorId = requestText(body["operatorId"]);
  const questionId = requestText(body["questionId"]);
  if (missionId === null || !ID_PATTERN.test(missionId)) {
    return { ok: false, message: "The knowledge request must name a mission." };
  }
  if (operatorId === null || operatorId.trim() === "" || questionId === null || questionId.trim() === "") {
    return { ok: false, message: "The knowledge request must name an operator and a question." };
  }
  const rawFamily = body["missionFamily"];
  const missionFamily =
    rawFamily === undefined || rawFamily === null
      ? null
      : requestText(rawFamily);
  if (missionFamily !== null && !(MISSION_FAMILIES as readonly string[]).includes(missionFamily)) {
    return { ok: false, message: "Unknown mission family." };
  }
  const rawDomain = body["domainId"];
  const domainId =
    rawDomain === undefined || rawDomain === null ? undefined : requestText(rawDomain);
  if (domainId !== undefined && (domainId === null || !ID_PATTERN.test(domainId))) {
    return { ok: false, message: "Invalid knowledge domain id." };
  }
  const rawSyntax = body["locatorSyntax"];
  const locatorSyntax =
    rawSyntax === undefined ? "json-pointer" : requestText(rawSyntax);
  if (locatorSyntax !== "json-pointer" && locatorSyntax !== "line-range") {
    return { ok: false, message: "locatorSyntax must be json-pointer or line-range." };
  }
  const rawEvidence = body["evidence"] ?? [];
  if (!Array.isArray(rawEvidence)) return { ok: false, message: "evidence must be an array." };
  const evidence: KnowledgeEvidenceSelection[] = [];
  for (const item of rawEvidence) {
    const record = asRecord(item);
    const evidenceId = record === null ? null : requestText(record["evidenceId"]);
    if (record === null || evidenceId === null || !ID_PATTERN.test(evidenceId)) {
      return { ok: false, message: "Each evidence selection must name an evidence id." };
    }
    const locator = optionalRequestText(record, "locator");
    if (locator === null) return { ok: false, message: "Evidence locators must be strings." };
    evidence.push(locator === undefined ? { evidenceId: evidenceId as EvidenceId } : { evidenceId: evidenceId as EvidenceId, locator: locator as EvidenceLocator });
  }
  const rawActions = body["actions"];
  if (!Array.isArray(rawActions) || rawActions.length === 0) {
    return { ok: false, message: "The knowledge request must contain at least one action." };
  }
  const actions: KnowledgeAction[] = [];
  for (const [index, item] of rawActions.entries()) {
    const record = asRecord(item);
    const type = record === null ? null : requestText(record["type"]);
    const label = `actions[${index}]`;
    if (record === null || type === null) return { ok: false, message: `${label} must be an object with a type.` };
    const requireText = (key: string): string | null => {
      const value = requestText(record[key]);
      return value === null || value.trim() === "" ? null : value;
    };
    const optionalList = (key: string): string[] | null | undefined => {
      const value = record[key];
      if (value === undefined) return undefined;
      return requestTextList(value);
    };
    const optionalNullText = (key: string): string | null | undefined => {
      const value = record[key];
      if (value === undefined || value === null) return value === null ? null : undefined;
      return requestText(value);
    };
    switch (type) {
      case "hypothesis": {
        const statement = requireText("statement");
        if (statement === null) return { ok: false, message: `${label} must state the proposition.` };
        const extra: Record<string, unknown> = {};
        const question = optionalNullText("questionId");
        if (question === null) return { ok: false, message: `${label}.questionId must be a string.` };
        if (question !== undefined) extra["questionId"] = question;
        const domainLabel = optionalNullText("domainLabel");
        if (domainLabel === undefined || domainLabel === null) extra["domainLabel"] = domainLabel;
        const limitations = optionalList("limitations");
        if (limitations === null) return { ok: false, message: `${label}.limitations must be an array of strings.` };
        if (limitations !== undefined) extra["limitations"] = limitations;
        actions.push({ type, statement, ...extra } as KnowledgeHypothesisAction);
        break;
      }
      case "assessment": {
        const hypothesisId = requireText("hypothesisId");
        const lifecycle = requestText(record["lifecycle"]);
        const certainty = requestText(record["certainty"]);
        const rationale = requireText("rationale");
        if (hypothesisId === null || lifecycle === null || certainty === null || rationale === null) {
          return { ok: false, message: `${label} must name a hypothesis, a lifecycle, a certainty and a rationale.` };
        }
        if (!(HYPOTHESIS_LIFECYCLES as readonly string[]).includes(lifecycle)) {
          return { ok: false, message: `${label}.lifecycle is not a hypothesis lifecycle.` };
        }
        // The certainty classification is validated against the contract by the record validator.
        const extra: Record<string, unknown> = {};
        for (const key of [
          "supportingObservationIds",
          "contradictingObservationIds",
          "heuristicEvaluationIds",
          "supportingEvidenceIds",
          "contradictingEvidenceIds",
          "missingPrerequisites",
          "limitations",
        ]) {
          const list = optionalList(key);
          if (list === null) return { ok: false, message: `${label}.${key} must be an array of strings.` };
          if (list !== undefined) extra[key] = list;
        }
        const rawProbability = record["probability"];
        if (rawProbability !== undefined) {
          const probability = asRecord(rawProbability);
          const value = probability === null ? null : probability["value"];
          const basis = probability === null ? null : requestText(probability["basis"]);
          if (
            probability === null ||
            typeof value !== "number" ||
            !Number.isFinite(value) ||
            basis === null ||
            basis.trim() === ""
          ) {
            return { ok: false, message: `${label}.probability must be a number with a basis.` };
          }
          extra["probability"] = { value, basis };
        }
        const gaps = record["gaps"];
        if (gaps !== undefined) {
          if (!Array.isArray(gaps)) return { ok: false, message: `${label}.gaps must be an array.` };
          const parsed: EvidenceGap[] = [];
          for (const gap of gaps) {
            const entry = asRecord(gap);
            const kind = entry === null ? null : requestText(entry["kind"]);
            const code = entry === null ? null : requestText(entry["code"]);
            const description = entry === null ? null : requestText(entry["description"]);
            if (kind === null || code === null || description === null) {
              return { ok: false, message: `${label}.gaps entries need kind, code and description.` };
            }
            parsed.push({ kind, code, description } as EvidenceGap);
          }
          extra["gaps"] = parsed;
        }
        actions.push({
          type,
          hypothesisId: hypothesisId as HypothesisId,
          lifecycle,
          certainty,
          rationale,
          ...extra,
        } as KnowledgeAssessmentAction);
        break;
      }
      case "relationship": {
        const fromHypothesisId = requireText("fromHypothesisId");
        const toHypothesisId = requireText("toHypothesisId");
        const relation = requestText(record["relation"]);
        const rationale = requireText("rationale");
        if (fromHypothesisId === null || toHypothesisId === null || relation === null || rationale === null) {
          return { ok: false, message: `${label} must name two hypotheses, a relation and a rationale.` };
        }
        if (!(HYPOTHESIS_RELATION_KINDS as readonly string[]).includes(relation)) {
          return { ok: false, message: `${label}.relation is not a hypothesis relation.` };
        }
        actions.push({
          type,
          fromHypothesisId: fromHypothesisId as HypothesisId,
          toHypothesisId: toHypothesisId as HypothesisId,
          relation,
          rationale,
        } as KnowledgeRelationshipAction);
        break;
      }
      case "target": {
        const eventDefinition = requireText("eventDefinition");
        const evaluationPopulation = requireText("evaluationPopulation");
        const verificationCriteria = requireText("verificationCriteria");
        const temporalConditions = requireText("temporalConditions");
        if (eventDefinition === null || evaluationPopulation === null || verificationCriteria === null || temporalConditions === null) {
          return { ok: false, message: `${label} must define the event, population, verification criteria and temporal conditions.` };
        }
        const extra: Record<string, unknown> = {};
        const question = optionalNullText("questionId");
        if (question === null) return { ok: false, message: `${label}.questionId must be a string.` };
        if (question !== undefined) extra["questionId"] = question;
        const hypothesisId = optionalNullText("hypothesisId");
        if (hypothesisId !== undefined) extra["hypothesisId"] = hypothesisId;
        const limitations = optionalList("limitations");
        if (limitations === null) return { ok: false, message: `${label}.limitations must be an array of strings.` };
        if (limitations !== undefined) extra["limitations"] = limitations;
        actions.push({ type, eventDefinition, evaluationPopulation, verificationCriteria, temporalConditions, ...extra } as KnowledgeTargetAction);
        break;
      }
      case "prediction": {
        const targetId = requireText("targetId");
        const probabilityBasis = requireText("probabilityBasis");
        const temporalMode = requestText(record["temporalMode"]);
        const temporalBasis = requireText("temporalBasis");
        const value = record["probability"];
        if (
          targetId === null ||
          typeof value !== "number" ||
          !Number.isFinite(value) ||
          probabilityBasis === null ||
          temporalMode === null ||
          temporalBasis === null
        ) {
          return { ok: false, message: `${label} must name a target, a probability with its basis and the temporal integrity.` };
        }
        if (!(PREDICTION_TEMPORAL_MODES as readonly string[]).includes(temporalMode)) {
          return { ok: false, message: `${label}.temporalMode must be prospective, retrospective or unknown.` };
        }
        const extra: Record<string, unknown> = {};
        for (const key of ["assumptions", "evidenceIds"]) {
          const list = optionalList(key);
          if (list === null) return { ok: false, message: `${label}.${key} must be an array of strings.` };
          if (list !== undefined) extra[key] = list;
        }
        const rawInputRefs = record["inputRefs"];
        if (rawInputRefs !== undefined) {
          if (!Array.isArray(rawInputRefs)) return { ok: false, message: `${label}.inputRefs must be an array.` };
          const inputRefs: KnowledgePredictionInput[] = [];
          for (const ref of rawInputRefs) {
            const entry = asRecord(ref);
            const nodeKind = entry === null ? null : requestText(entry["nodeKind"]);
            const nodeId = entry === null ? null : requestText(entry["nodeId"]);
            if (nodeKind === null || nodeId === null) return { ok: false, message: `${label}.inputRefs entries need nodeKind and nodeId.` };
            // Node kinds are checked against the contract by the record validator.
            inputRefs.push({ nodeKind: nodeKind as KnowledgePredictionInput["nodeKind"], nodeId });
          }
          extra["inputRefs"] = inputRefs;
        }
        const hypothesisId = optionalNullText("hypothesisId");
        if (hypothesisId !== undefined) extra["hypothesisId"] = hypothesisId;
        const assessmentRevisionId = optionalNullText("assessmentRevisionId");
        if (assessmentRevisionId !== undefined) extra["assessmentRevisionId"] = assessmentRevisionId;
        const rawAlgorithm = record["algorithm"];
        if (rawAlgorithm !== undefined) {
          if (rawAlgorithm === null) extra["algorithm"] = null;
          else {
            const algorithm = asRecord(rawAlgorithm);
            const algorithmId = algorithm === null ? null : requestText(algorithm["algorithmId"]);
            const version = algorithm === null ? null : requestText(algorithm["version"]);
            const category = algorithm === null ? null : requestText(algorithm["category"]);
            if (algorithmId === null || version === null || category === null) {
              return { ok: false, message: `${label}.algorithm needs algorithmId, version and category.` };
            }
            extra["algorithm"] = { algorithmId, version, category };
          }
        }
        actions.push({
          type,
          targetId,
          probability: value,
          probabilityBasis,
          temporalMode: temporalMode as PredictionTemporalMode,
          temporalBasis,
          ...extra,
        } as KnowledgePredictionAction);
        break;
      }
      case "outcome": {
        const targetId = requireText("targetId");
        const outcomeStatus = requestText(record["outcomeStatus"]);
        const verificationSource = requestText(record["verificationSource"]);
        const verificationMethod = requireText("verificationMethod");
        if (targetId === null || outcomeStatus === null || verificationSource === null || verificationMethod === null) {
          return { ok: false, message: `${label} must name a target, an outcome status, a verification source and a verification method.` };
        }
        if (!(VERIFIED_OUTCOME_STATUSES as readonly string[]).includes(outcomeStatus)) {
          return { ok: false, message: `${label}.outcomeStatus is not a verified outcome status.` };
        }
        if (!(OUTCOME_VERIFICATION_SOURCES as readonly string[]).includes(verificationSource)) {
          return { ok: false, message: `${label}.verificationSource is not an outcome verification source.` };
        }
        const extra: Record<string, unknown> = {};
        const verifiedBy = optionalNullText("verifiedBy");
        if (verifiedBy !== undefined && verifiedBy !== null) extra["verifiedBy"] = verifiedBy;
        const notes = optionalNullText("notes");
        if (notes !== undefined) extra["notes"] = notes ?? "";
        const observedAt = optionalNullText("observedAt");
        if (observedAt !== undefined) extra["observedAt"] = observedAt;
        for (const key of ["evidenceIds", "limitations"]) {
          const list = optionalList(key);
          if (list === null) return { ok: false, message: `${label}.${key} must be an array of strings.` };
          if (list !== undefined) extra[key] = list;
        }
        const rawCorrection = record["correction"];
        if (rawCorrection !== undefined) {
          if (rawCorrection === null) extra["correction"] = null;
          else {
            const correction = asRecord(rawCorrection);
            const previousOutcomeId = correction === null ? null : requestText(correction["previousOutcomeId"]);
            const reason = correction === null ? null : requestText(correction["reason"]);
            if (previousOutcomeId === null || reason === null || reason.trim() === "") {
              return { ok: false, message: `${label}.correction needs previousOutcomeId and a reason.` };
            }
            extra["correction"] = { previousOutcomeId, reason };
          }
        }
        actions.push({
          type,
          targetId,
          outcomeStatus,
          verificationSource,
          verificationMethod,
          ...extra,
        } as KnowledgeOutcomeAction);
        break;
      }
      default:
        return { ok: false, message: `${label} has an unknown action type.` };
    }
  }
  return {
    ok: true,
    request: {
      missionId: missionId as MissionId,
      operatorId,
      questionId,
      missionFamily: missionFamily as MissionFamily | null,
      ...(domainId === undefined ? {} : { domainId }),
      locatorSyntax,
      evidence,
      actions,
    },
  };
}

export function createWebHandler(deps: WebDeps): (request: WebRequest) => Promise<WebResponse> {
  const activeGenerations = new Map<string, ActiveGenerationEntry>();
  let activeNonStreamingChats = 0;
  const previews=new Map<string,OutputPreview>();
  function addPreview(entry:Omit<OutputPreview,"expires">){
    const ticket=randomBytes(24).toString("hex");
    const ttl=600000;
    if(previews.size>=8)previews.delete(previews.keys().next().value!);
    previews.set(ticket,{...entry,expires:Date.now()+ttl});
    const timer=setTimeout(()=>previews.delete(ticket),ttl);
    (timer as unknown as {unref?:()=>void}).unref?.();
    return ticket;
  }
  const workflowKickoffs = new Map<string, WorkflowStreamKickoff & { readonly expires: number }>();
  function registerWorkflowKickoff(kickoff: WorkflowStreamKickoff): string {
    const ticket = randomBytes(16).toString("hex");
    const ttl = 120_000;
    workflowKickoffs.set(ticket, { ...kickoff, expires: Date.now() + ttl });
    const timer = setTimeout(() => {
      const pending = workflowKickoffs.get(ticket);
      if (pending) {
        workflowKickoffs.delete(ticket);
        if (pending.proposal.state === "approved") {
          deps.workflowDesk?.finish(pending.proposal, pending.result, "Approved chat kickoff expired before starting.");
        }
      }
    }, ttl);
    (timer as unknown as { unref?: () => void }).unref?.();
    return ticket;
  }
  const diagnostics=createDiagnostics(deps,previews,addPreview,previewScope,contextOptions);
  function previewScope(scope:NonNullable<ReturnType<typeof chatScope>>){
    return JSON.stringify([scope.missionId,scope.conversationId,scope.linkedRunId,deps.connections?.state().revision]);
  }
  let lastGeneration: RuntimeActivitySnapshot["lastGeneration"] = null;
  let lastError: RuntimeActivitySnapshot["lastError"] = null;

  const probeRuntime = (): RuntimeProbeSummary => {
    const settings = deps.settingsStore.load();
    const probe = deps.openMission("general", { ...contextOptions(settings), sal: settings.defaultSal });
    return {
      halModel: probe.halModel,
      halIsMock: probe.halIsMock,
      salAvailable: probe.salAvailable,
      salModel: probe.salModel ?? null,
      salProvider: probe.salProvider ?? null,
      salSharedWithHal: probe.salSharedWithHal ?? false,
      halProvider: probe.halProvider ?? (probe.halIsMock ? "mock-local" : null),
      halProfileName: probe.halProfileName ?? null,
      halProtocol: probe.halProtocol ?? null,
      halEndpointHost: probe.halEndpointHost ?? null,
      halCredentialEnvVar: probe.halCredentialEnvVar ?? null,
      halCredentialConfigured: probe.halCredentialConfigured ?? null,
      halContextWindowTokens: probe.halContextWindowTokens ?? null,
      salContextWindowTokens: probe.salContextWindowTokens,
      ...(probe.providerLimits ? {providerLimits:probe.providerLimits} : {}),
      allowedCapabilities: probe.allowedCapabilities ?? [],
    };
  };

  const getActivitySnapshot = (): RuntimeActivitySnapshot => {
    const nowMs = Date.now();
    return {
      activeGenerations: [...activeGenerations.values()].map((entry) => ({
        requestId: entry.requestId,
        missionId: entry.missionId,
        conversationId: entry.conversationId,
        model: entry.model,
        startedAt: entry.startedAt,
        elapsedMs: Math.max(0, nowMs - entry.startedAtMs),
      })),
      lastGeneration,
      lastError,
    };
  };

  const state = () => {
    const probe = probeRuntime();
    return {
      hal: {
        mode: probe.halIsMock ? "mock" : "provider",
        model: probe.halModel,
        provider: probe.halProvider,
        profileName: probe.halProfileName,
        protocol: probe.halProtocol,
        endpointHost: probe.halEndpointHost,
        credentialConfigured: probe.halCredentialConfigured,
      },
      salAvailable: probe.salAvailable,
      salModel: probe.salModel ?? null,
      salProvider: probe.salProvider ?? null,
      salSharedWithHal: probe.salSharedWithHal ?? false,
      activeGenerationCount: activeGenerations.size,
    };
  };

  const ensureMissionExists = (missionId: string, title?: string, objective?: string, missionFamily?: MissionFamily | null) => {
    const existing = deps.store.getMission(missionId as MissionId);
    if (existing !== null) return existing;
    const now = new Date().toISOString();
    return deps.store.createMission({
      missionId: missionId as MissionId,
      ...(missionFamily ? { missionFamily } : {}),
      title: title ?? (missionId === "general" ? "General Session" : missionId),
      objective:
        objective ??
        (missionId === "general"
          ? "Standalone operator conversations without a bound cybersecurity mission."
          : `Investigation workspace for ${missionId}`),
      createdAt: now,
      updatedAt: now,
    });
  };

  const handle = async (request: WebRequest): Promise<WebResponse> => {
    const path = request.path.split("?")[0] ?? "/";
    const isApi = path === "/api" || path.startsWith("/api/");
    const rejected = checkRequestBoundary(request, deps, isApi);
    if (rejected !== null) return fail(403, rejected, "Request refused by the local trust boundary.");

    if (!isApi) {
      if (request.method !== "GET") return fail(405, "method-not-allowed", "Only GET is allowed for pages.");
      if (path === "/favicon.ico") {
        return { status: 204, headers: { ...SECURITY_HEADERS }, body: "" };
      }
      const asset = path === "/" ? deps.staticFiles["/"] : deps.staticFiles[path];
      return asset === undefined ? fail(404, "not-found", "No such page.") : respond(200, asset.body, asset.contentType);
    }

    if (path === "/api/engagement") {
      const result = await engagementRequest(request, deps.engagementDesk, missionId => deps.store.getMission(missionId) !== null);
      return json(result.status, result.body);
    }
    if (path === "/api/field/start") {
      const start = deps.engagementDesk?.startField?.bind(deps.engagementDesk);
      const result = await fieldStartRequest(request, start, activeGenerations.size > 0 || deps.workflowDesk?.busy === true);
      return json(result.status, result.body);
    }
    if (path === "/api/assessment-qualification") {
      const result = assessmentQualificationRequest(request, deps.store.engagements.qualifications);
      return json(result.status, result.body);
    }

    const segments = path
      .split("/")
      .filter((segment) => segment.length > 0)
      .slice(1);
    let body: Record<string, unknown> = {};
    if (request.method === "POST") {
      try {
        const parsed = request.body === null || request.body === "" ? {} : JSON.parse(request.body);
        body = asRecord(parsed) ?? {};
      } catch {
        return fail(400, "invalid-json", "Request body is not valid JSON.");
      }
    }

    let commandOutput:CommandOutput|undefined;
    let workstationDiagnostics=true;
    try {
      if(path==="/api/diagnostics"){
        const scope=chatScope(body);
        if(request.method!=="POST"||!scope||scope.linkedRunId!==null)return fail(400,"bad-scope","Select an unlinked chat.");
        const result=await diagnostics(body,scope,request);
        return result.status===200?json(200,{ok:true,...result.data}):fail(result.status,"diagnostic",result.error);
      }
      if(path==="/api/caveman" || path==="/api/caveman/preview"){
        if(!deps.caveman)return fail(503,"unavailable","Command compression is unavailable in this workstation.");
        if(request.method==="GET" && path==="/api/caveman")
          return json(200,{ok:true,...deps.caveman.status()});
        if(request.method!=="POST"||path!=="/api/caveman/preview")return fail(405,"method","Choose a supported action.");
        const scope=chatScope(body);
        const {text,exitCode,digest}=body;
        if(!scope || scope.linkedRunId!==null || !validLog(text,exitCode) || typeof digest!=="string" ||
           body.confirm!==true || Object.keys(body).some(k=>!["missionId","conversationId","text","exitCode","digest","confirm"].includes(k)))
          return fail(400,"invalid-output","Provide plain text up to 224 KiB, an optional integer exit code and local approval.");
        const bound=previewScope(scope);
        try{
          const review=await deps.caveman.preview(text,exitCode as number|null,digest,request.signal);
          if(request.signal?.aborted || bound!==previewScope(scope))return fail(409,"changed","Review this output again.");
          const ticket=addPreview({scope:bound,log:{text:review.text,exitCode:review.exitCode,omitted:review.omitted}});
          return json(200,{ok:true,ticket,review});
        }catch{return fail(422,"unverified-output","Caveman could not verify this output. Check the local binary or retry with a smaller log.");}
      }
      if(path==="/api/workflow-proposals"){
        const result=await workflowProposalRequest(request,deps,body,contextOptions,resolveFixtureDirectory,activeGenerations.size>0,registerWorkflowKickoff);
        return json(result.status,result.body);
      }
      if(path==="/api/mcp-desk"||path==="/api/mcp-desk/inbox"||path==="/api/mcp-desk/permissions"){
        if(!deps.mcpDesk)return fail(503,"unavailable","MCP management unavailable.");
        try{
          if(path!=="/api/mcp-desk"){
            if(request.method!=="GET")return fail(405,"method","Choose a supported action.");
            return path.endsWith("/inbox") ? json(200,{ok:true,inbox:deps.mcpDesk.tools.inbox()})
              : json(200,{ok:true,permissions:deps.mcpDesk.tools.view(request.query.mission??"")});
          }
          if(request.method==="GET")return json(200,{ok:true,desk:deps.mcpDesk.overview()});
          if(request.method!=="POST")return fail(405,"method","Choose a supported action.");
          const result=await deps.mcpDesk.change(body);
          return json(200,{ok:true,result});
        }catch(error){
          return fail(400,"mcp-management",error instanceof DeskError?error.message:
            "No change confirmed. Refresh the inventory and check the configuration or registry connection.");
        }
      }
      if(deps.connections && request.method==="POST"){
        const manager=deps.connections;
        if(path==="/api/connections"){
          if(activeGenerations.size||deps.workflowDesk?.busy) return fail(409,"generating","Wait for the current response or approved workflow to finish.");
          try{
            const desk=await manager.change(body);
            return json(200,{ok:true,desk,...state()});
          }catch(e){
            return fail(400,"connection-error",e instanceof Error && e.constructor.name==="ConnectionError"
              ? e.message:"The system credential store or settings database is unavailable. Check access and try again.");
          }
        }
        if(segments[0]==="chat"||segments[0]==="runs" && (segments.length===1||segments[3]==="resume")){
          const current=manager.state();
          workstationDiagnostics=!current.locked;
          const seen=request.headers["x-odyssey-model-revision"];
          if((seen || current.route.hal!=="mock") && seen!==current.revision)
            return fail(409,"model-changed","Model settings changed. Review Settings before sending again.");
        }
      }
      if(request.method==="POST" && (path==="/api/chat" || path==="/api/chat/stream") &&
          (body.commandPreview!==undefined || body.approveOutput!==undefined || body.commandOutput!==undefined)){
        const scope=chatScope(body);
        const ticket=body.commandPreview;
        const entry=typeof ticket==="string"?previews.get(ticket):undefined;
        if(!scope || typeof ticket!=="string" || !entry || body.approveOutput!==true || body.commandOutput!==undefined ||
           entry.scope!==previewScope(scope) || entry.expires<=Date.now())
          return fail(409,"review-required","Preview and approve the output again for this chat and model.");
        if(entry.diagnostic){
          if(entry.diagnostic.halUsed)return fail(409,"review-required","Preview again to share this output with HAL.");
          if(entry.diagnostic.settings!==JSON.stringify(deps.settingsStore.load()))
            return fail(409,"changed","Review this output again after changing settings.");
          entry.diagnostic.halUsed=true;
          deps.store.markDiagnostic(entry.diagnostic.key,entry.diagnostic.id,"hal");
        }else previews.delete(ticket);
        commandOutput=entry.log;
      }
      if(request.method==="POST"&&(path==="/api/cognition/learning"||path==="/api/chat/learning")){
        const mission=body.missionId;
        if(typeof mission!=="string"||!ID_PATTERN.test(mission)||!deps.store.getMission(mission))
          return fail(400,"invalid-id","Choose a mission first.");
        if(body.confirm!==true||deps.store.replayOnly(mission))return fail(403,"learning-denied","Explicit approval and a writable mission are required.");
        const {harness}=deps.openMission(mission,{...contextOptions(deps.settingsStore.load()),sal:false});
        try{
          if(path==="/api/chat/learning"){
            if(Object.keys(body).some(k=>!["missionId","pin","confirm"].includes(k)))return fail(400,"invalid-input","Select a calculation.");
            const outcome=await harness.explainLearning(mission,body.pin,request.signal);
            if(!outcome.ok)return fail(400,"learning-explanation",outcome.errorMessage??"Unable to explain this worksheet.");
            return json(200,{ok:true,answer:outcome.assistantMessage?.content,conversationId:outcome.conversation?.conversationId});
          }
          return json(200,{ok:true,id:harness.reviewLearning(mission,body)});
        }catch(error){
          if(error instanceof Error&&"code" in error&&error.code==="stale-mission")
            return fail(409,"stale-mission","Data changed. Refresh Learning and inspect the new calculation.");
          return fail(400,"learning-action","Check the review, mission and current comparison.");
        }
      }
      if (request.method === "GET" && segments.join("/") === "state") {
        return json(200, {
          ok: true,
          missions: buildMissionsOverview(deps.store),
          domains: describeCapabilities(deps.registry),
          ...state(),
          allowedFixtureRoots: deps.allowedFixtureRoots,
          settings: deps.settingsStore.load(),
        });
      }

      if (request.method === "GET" && segments.join("/") === "system") {
        const rawMission = request.query["mission"];
        const focusMissionId =
          rawMission !== undefined && rawMission !== "" && ID_PATTERN.test(rawMission) ? rawMission : null;
        const settings = deps.settingsStore.load();
        const inspection = buildSystemInspection({
          store: deps.store,
          registry: deps.registry,
          allowedFixtureRoots: deps.allowedFixtureRoots,
          limits: settings.limits,
          defaultSal: settings.defaultSal,
          probe: probeRuntime(),
          activity: getActivitySnapshot(),
          focusMissionId,
          dbPath: deps.dbPath ?? null,
          ...(deps.mcpDesk?.operationalMcp ? { operationalMcp: deps.mcpDesk.operationalMcp.listServers() } : {}),
        });
        return json(200, { ok: true, ...inspection });
      }

      if (request.method === "GET" && segments.join("/") === "context-budget") {
        // M3.2B-3: requested versus effective per-consumer budgets and observed consumption.
        const rawMission = request.query["mission"];
        const focusMissionId =
          rawMission !== undefined && rawMission !== "" && ID_PATTERN.test(rawMission) ? rawMission : null;
        const settings = deps.settingsStore.load();
        const probe = probeRuntime();
        const report = buildContextBudgetReport({
          settings,
          ...(probe.providerLimits ? {providerLimits:probe.providerLimits} : {}),
          ...(probe.salContextWindowTokens!==undefined?{salProfileWindowTokens:probe.salContextWindowTokens}:{}),
          activeProfileWindowTokens: probe.halIsMock ? null : (probe.halContextWindowTokens ?? null),
          legacyLimits: settings.limits ?? M0_DEFAULT_LIMITS,
          store: deps.store,
          focusMissionId,
        });
        return json(200, { ok: true, contextBudget: report });
      }

      if (request.method === "GET" && segments.join("/") === "evaluation") {
        // M3.2B-3: summaries of evaluation reports stored beside the mission database. Read-only: the page
        // computes nothing here, and the absence of a report is reported as absent, never as an example.
        const reportsDirectory =
          deps.dbPath === undefined
            ? null
            : resolve(dirname(resolve(deps.dbPath)), EVALUATION_DIRECTORY_NAME, EVALUATION_REPORTS_DIRECTORY);
        const listing =
          reportsDirectory === null ? { present: false, reports: [], errors: [] } : listEvaluationReports(reportsDirectory);
        return json(200, {
          ok: true,
          evaluation: {
            present: listing.present,
            reports: listing.reports,
            // Unreadable files are named, never hidden; the filesystem location stays inside the process.
            errors: listing.errors.map((message) => message.split(reportsDirectory ?? "").join("<reports>")),
            limitations: EVALUATION_LIMITATIONS,
            note:
              "Summaries of reports written by `odyssey evaluate run` (separate evaluation store, never operator missions). " +
              "Comparisons are experimental conditions, not rankings; a synthetic mock run shows evaluation mechanics only.",
          },
        });
      }

      if (request.method === "GET" && segments.join("/") === "telemetry") {
        const rawMission = request.query["mission"];
        const focusMissionId =
          rawMission !== undefined && rawMission !== "" && ID_PATTERN.test(rawMission) ? rawMission : null;
        const limit = parsePositiveQueryInt(request.query["limit"], 60, 200);
        const settings = deps.settingsStore.load();
        const report = buildTelemetryReport({
          store: deps.store,
          limits: settings.limits,
          focusMissionId,
          limit,
          probe: probeRuntime(),
          activity: getActivitySnapshot(),
        });
        return json(200, { ok: true, telemetry: report });
      }

      if (request.method === "GET" && segments.join("/") === "providers") {
        const probe = probeRuntime();
        const profiles = deps.listProviderProfiles ? deps.listProviderProfiles() : [];
        return json(200, {
          ok: true,
          active: {
            mode: probe.halIsMock ? "mock" : "provider",
            model: probe.halModel,
            provider: probe.halProvider,
            profileName: probe.halProfileName,
            protocol: probe.halProtocol,
            endpointHost: probe.halEndpointHost,
            credentialEnvVar: probe.halCredentialEnvVar,
            credentialConfigured: probe.halCredentialConfigured,
            contextWindowTokens: probe.halContextWindowTokens ?? null,
            salContextWindowTokens: probe.salContextWindowTokens??null,
          },
          profiles,
          ...(deps.connections?{desk:deps.connections.state()}:{}),
          note: "Provider credentials stay on the server in the system vault or environment.",
        });
      }

      if (request.method === "GET" && segments.join("/") === "missions") {
        return json(200, { ok: true, missions: buildMissionsOverview(deps.store) });
      }

      if (request.method === "POST" && segments.join("/") === "missions") {
        const missionId =
          typeof body["missionId"] === "string" && ID_PATTERN.test(body["missionId"].trim())
            ? body["missionId"].trim()
            : null;
        if (missionId === null) {
          return fail(400, "invalid-mission-id", "Mission ID must be 1–128 characters (letters, digits, _, ., :, -).");
        }
        if (deps.store.getMission(missionId as MissionId) !== null) {
          return fail(409, "mission-already-exists", `Mission "${missionId}" already exists.`);
        }
        const now = new Date().toISOString();
        const mission = deps.store.createMission({
          missionId: missionId as MissionId,
          title: optionalString(body, "title") ?? missionId,
          objective: optionalString(body, "objective") ?? `Cybersecurity intelligence mission: ${missionId}`,
          createdAt: now,
          updatedAt: now,
        });
        return json(201, { ok: true, mission });
      }

      const panel=segments[2]??"";
      if (segments[0]==="missions" && (
          (segments.length===3 && request.method==="GET" &&
            ["artifacts","findings","inbox","inspector","trial","replay"].includes(panel)) ||
          (request.method==="POST" && ((segments.length===3 && ["artifacts","allowance","trial"].includes(panel)) ||
            (panel==="artifacts" && segments.length===4 && segments[3]==="export"))))) {
        const id=decodeSegment(segments[1]??"");
        if(!id || id==="general") return fail(400,"invalid-id","Select an existing mission.");
        const {harness}=deps.openMission(id,{...contextOptions(deps.settingsStore.load()),sal:false});
        try {
          if(panel==="inbox") return json(200,{ok:true,desk:harness.caseInbox(id)});
          if(panel==="replay") return json(200,{ok:true,replay:harness.replayArtifact(id,request.query.eventId)});
          if(panel==="inspector") return json(200,{ok:true,inspector:harness.contextInspector(id,request.query.conversationId??"")});
          if(panel==="allowance") return json(200,{ok:true,allowance:harness.setRequestAllowance(id,body)});
          if(panel==="trial"){
            if(request.method==="POST") harness.reviewTrial(id,body);
            return json(200,{ok:true,desk:harness.trialDesk(id)});
          }
          if(segments[2]==="findings"){
            if(request.query.resultId===undefined) return json(200,{ok:true,...harness.findingList(id)});
            const preview=harness.findingPreview(id,{resultId:request.query.resultId,runId:request.query.runId,
              caseId:request.query.caseId??null});
            if(preview.pin.snapshotId!==request.query.snapshotId)
              return fail(409,"stale-mission","Refresh the finding list before approving this scope.");
            return json(200,{ok:true,preview});
          }
          if(request.method==="GET"){
            const desk=harness.artifactDesk(id);
            const artifacts=desk.artifacts.map(({head,history,...rest})=>({...rest,history:history.map(e=>{
              if(!e.archive) return e;
              return {...e,archive:{markdown:e.archive.markdown,pdfDigest:sha256Digest(e.archive.pdf)}};
            })}));
            return json(200,{ok:true,desk:{...desk,artifacts}});
          }
          if(segments[3]==="export") return json(200,{ok:true,...harness.artifactExport(id,body)});
          const event=harness.writeArtifact(id,body);
          return json(201,{ok:true,eventId:event.eventId,artifactId:event.artifactId});
        } catch(error) {
          if(error instanceof CaseError) return fail(400,"invalid-review",error.message);
          if(error instanceof MonolithPersistenceError){
            if(error.code==="stale-mission") return fail(409,error.code,error.message);
            if(error.code==="scope-mismatch") return fail(403,error.code,error.message);
            if(error.code==="mission-not-found") return fail(404,error.code,error.message);
          }
          throw error;
        }
      }

      if (segments[0] === "missions" && segments[2] === "cases" &&
          ((segments.length === 3 && (request.method === "GET" || request.method === "POST")) ||
           (segments.length === 4 && (segments[3] === "export" || segments[3] === "checks") && request.method === "POST"))) {
        const id = decodeSegment(segments[1] ?? "");
        if (!id || id === "general") return fail(400, "invalid-id", "Select an existing mission.");
        const { harness } = deps.openMission(id, { ...contextOptions(deps.settingsStore.load()), sal: false });
        try {
          if (request.method === "GET") {
            const desk = harness.caseDesk(id);
            const cases = desk.cases.map(row => ({ ...row, head: casePreview(row.head), history: row.history.map(casePreview) }));
            return json(200, { ok: true, desk: { ...desk, cases } });
          }
          if (segments.length === 3) {
            const event = harness.recordCaseAction(id, body);
            return json(201, { ok: true, eventId: event.eventId });
          }
          if (segments[3]==="checks") {
            const receipt=harness.reviewEvidence(id,body);
            return json(201,{ok:true,receipt});
          }
          const { format, eventId } = body;
          if (body.reviewed !== true || typeof eventId !== "string" ||
              (format !== "pdf" && format !== "markdown" && format !== "stix" && format !== "clientMarkdown" && format !== "clientPdf"))
            return fail(400, "review-required", "Review the redacted edition and select an available format.");
          const desk = harness.caseDesk(id);
          if (desk.snapshotId !== body.snapshotId) return fail(409, "stale-mission", "Refresh and inspect the new case status.");
          const row = desk.cases.find(c => c.history.some(e => e.eventId === eventId));
          const edition = row?.history.find(e => e.eventId === eventId);
          const content = edition?.archive?.[format];
          if (!row || !edition || !content) return fail(404, "unavailable-edition", "No approved edition in this scope.");
          const historical = row.head.revision !== edition.revision || !["approved","closed"].includes(row.status);
          if (historical && body.historical !== true)
            return fail(409, "historical-edition", "Explicit acknowledgement required for an archived edition.");
          return json(200, { ok: true, eventId, historical, format, content });
        } catch (error) {
          if (error instanceof CaseError) return fail(400, "invalid-case", error.message);
          if (error instanceof MonolithPersistenceError) {
            if (error.code === "stale-mission") return fail(409, error.code, error.message);
            if (error.code === "scope-mismatch") return fail(403, error.code, error.message);
            if (error.code === "mission-not-found") return fail(404, error.code, error.message);
          }
          throw error;
        }
      }

      if (request.method === "POST" && segments[0] === "missions" && segments.length === 3 && segments[2] === "packages") {
        const missionId = decodeSegment(segments[1] ?? "");
        if (!missionId || missionId === "general") return fail(400, "invalid-id", "Select an existing mission.");
        const runtime = deps.openMission(missionId, { ...contextOptions(deps.settingsStore.load()), sal: false });
        try {
          return json(201, { ok: true, event: runtime.harness.recordPackageAction(missionId, body) });
        } catch (error) {
          if (error instanceof PackageError) return fail(400, "invalid-package", error.message);
          if (error instanceof MonolithPersistenceError) {
            if (error.code === "stale-mission") return fail(409, error.code, error.message);
            if (error.code === "scope-mismatch") return fail(403, error.code, error.message);
            if (error.code === "mission-not-found") return fail(404, error.code, error.message);
          }
          throw error;
        }
      }

      if (request.method === "POST" && segments[0] === "missions" && segments.length === 3 && segments[2] === "decisions") {
        const missionId = decodeSegment(segments[1] ?? "");
        if (!missionId) return fail(400, "invalid-id", "Invalid mission.");
        const runtime = deps.openMission(missionId, { ...contextOptions(deps.settingsStore.load()), sal: false });
        try {
          const decision = runtime.harness.recordMissionDecision(missionId, body);
          return json(201, { ok: true, decision });
        } catch (error) {
          if (error instanceof InvalidDecision) return fail(error.stale ? 409 : 400, "invalid-decision", error.message);
          if (error instanceof MonolithPersistenceError) {
            if (error.code === "stale-mission") return fail(409, error.code, error.message);
            if (error.code === "scope-mismatch") return fail(403, error.code, error.message);
            if (error.code === "mission-not-found") return fail(404, error.code, error.message);
          }
          throw error;
        }
      }

      if (request.method === "GET" && segments.length === 3 && segments[0] === "missions" && segments[2] === "resources") {
        const id = decodeSegment(segments[1] ?? "") as MissionId | null;
        if (!id || !deps.store.getMission(id)) return fail(404, "mission-not-found", "No such mission.");
        const { operations, ...totals } = resourcesFor(deps.store.listUsage(id));
        return json(200, { ok: true, resources: { ...totals, operationCount: operations.length } });
      }

      if (segments[0] === "missions" && segments.length === 3 &&
          ((request.method === "GET" && segments[2] === "workstation") ||
           (request.method === "POST" && segments[2] === "export"))) {
        const id = decodeSegment(segments[1] ?? "");
        if (!id) return fail(400, "invalid-id", "Invalid mission reference.");
        const workspace = buildWorkstation(deps.store, id as MissionId);
        if (!workspace) return fail(404, "mission-not-found", "No such mission.");
        if (segments[2] === "workstation") return json(200, { ok: true, workspace, redacted: redactedSummary(workspace) });
        const redacted = body.format === "markdown" || body.format === "pdf";
        if (body.reviewed !== true || typeof body.snapshotId !== "string" || Object.keys(body).length !== (redacted ? 3 : 2))
          return fail(400, "review-required", "Review the complete local preview before exporting.");
        if (workspace.snapshotId !== body.snapshotId)
          return fail(409, "stale-report", "Mission or usage changed. Refresh and review again.");
        if (redacted) {
          const summary = redactedSummary(workspace);
          return json(200, { ok: true, snapshotId: workspace.snapshotId, format: body.format,
            content: body.format === "pdf" ? summaryPdf(summary) : summary });
        }
        return json(200, { ok: true, report: workspace });
      }

      if (request.method === "GET" && segments[0] === "missions" && segments.length === 3 && segments[2] === "brief") {
        const missionId = decodeSegment(segments[1] ?? "");
        if (missionId === null) return fail(400, "invalid-id", "Invalid mission reference.");
        const { limit = "25", offset = "0", snapshot } = request.query;
        if (!/^[1-9][0-9]?$/.test(limit) || Number(limit) > 50 || !/^(0|[1-9][0-9]{0,8})$/.test(offset) ||
            (offset !== "0" && !snapshot)) return fail(400, "invalid-page", "Use a snapshot, offset and page size from 1 to 50.");
        const brief = buildMissionBrief(deps.store, missionId, Number(offset), Number(limit));
        if (snapshot && brief && brief.snapshotId !== snapshot) return fail(409, "stale-mission", "Mission changed. Refresh first.");
        if (!brief) return fail(404, "mission-not-found", "No such mission.");
        return json(200, { ok: true, brief });
      }

      if (request.method === "GET" && segments[0] === "missions" && segments.length === 2) {
        const missionId = decodeSegment(segments[1] ?? "");
        if (missionId === null || deps.store.getMission(missionId as MissionId) === null) {
          return fail(404, "mission-not-found", "No such mission.");
        }
        const mission = deps.store.getMission(missionId as MissionId);
        return json(200, { ok: true, mission, ...describeMission(deps.store, deps.registry, missionId) });
      }

      if (
        request.method === "GET" &&
        segments[0] === "missions" &&
        segments.length === 3 &&
        segments[2] === "investigation"
      ) {
        const missionId = decodeSegment(segments[1] ?? "");
        if (missionId === null) return fail(400, "invalid-id", "Invalid mission reference.");
        const investigation = buildMissionInvestigation(deps.store, deps.registry, missionId as MissionId);
        if (investigation === null) return fail(404, "mission-not-found", "No such mission.");
        return json(200, { ok: true, investigation });
      }

      if (request.method === "GET" && segments[0] === "runs" && segments.length === 3) {
        const missionId = decodeSegment(segments[1] ?? "");
        const runId = decodeSegment(segments[2] ?? "");
        if (missionId === null || runId === null) return fail(400, "invalid-id", "Invalid run reference.");
        const current = runSummary(deps.store, deps.registry, missionId as MissionId, runId as RunId);
        if (current === null) return fail(404, "run-not-found", "No such run.");
        return json(200, {
          ok: true,
          summary: current.summary,
          text: current.text,
          evidence: evidencePreview(current.view),
        });
      }

      if (request.method === "GET" && segments[0] === "evidence" && segments.length === 1) {
        const rawMission = request.query["mission"];
        if (rawMission !== undefined && rawMission !== "" && !ID_PATTERN.test(rawMission)) {
          return fail(400, "invalid-id", "Invalid mission reference.");
        }
        const focusMissionId = rawMission !== undefined && rawMission !== "" ? rawMission : null;
        return json(200, { ok: true, evidence: buildEvidenceCatalog(deps.store, focusMissionId) });
      }

      if (request.method === "GET" && segments[0] === "evidence" && segments.length === 3) {
        const missionId = decodeSegment(segments[1] ?? "");
        const evidenceId = decodeSegment(segments[2] ?? "");
        if (missionId === null || evidenceId === null) return fail(400, "invalid-id", "Invalid evidence reference.");
        const record = deps.store.getEvidence(missionId as MissionId, evidenceId as EvidenceId);
        if (record === null) return fail(404, "evidence-not-found", "No such evidence in this mission.");
        return json(200, { ok: true, evidence: record });
      }

      // Cognition workspace: read-only inspection of registered reasoning definitions and stored records.
      if (request.method === "GET" && segments[0] === "cognition" && segments.length === 2) {
        const view = segments[1] ?? "";
        if (
          view !== "overview" &&
          view !== "mathematics" &&
          view !== "heuristics" &&
          view !== "evidence" &&
          view !== "hypotheses" &&
          view !== "learning" &&
          view !== "connectivity"
        ) {
          return fail(404, "not-found", "No such Cognition view.");
        }
        const rawMission = request.query["mission"];
        if (rawMission !== undefined && rawMission !== "" && !ID_PATTERN.test(rawMission)) {
          return fail(400, "invalid-id", "Invalid mission reference.");
        }
        const focusMissionId = rawMission !== undefined && rawMission !== "" ? rawMission : null;
        const registry = deps.heuristicRegistry ?? null;
        // Connectivity workspace (M3.2B-2): declared architecture versus observed runtime records.
        if (view === "connectivity") {
          const filters = parseConnectivityFilters(request.query);
          if (filters === null) return fail(400, "invalid-request", "Invalid connectivity filter.");
          const report = buildConnectivityReport({
            store: deps.store,
            domains: deps.registry,
            heuristicRegistry: registry,
            extensions: deps.store.listExtensions(),
            filters,
          });
          return json(200, { ok: true, cognition: report });
        }
        const cognition =
          view === "overview"
            ? buildCognitionOverview(deps.store, registry, focusMissionId, { domains: deps.registry })
            : view === "mathematics"
              ? buildMathematicsCatalogue(deps.store, registry, focusMissionId)
              : view === "heuristics"
                ? buildHeuristicInspection(deps.store, registry, focusMissionId, { domains: deps.registry })
                : view === "evidence"
                  ? buildCognitionEvidence(deps.store, focusMissionId)
                  : buildHypothesisInspection(deps.store, focusMissionId);
        const report=view==="learning"&&focusMissionId&&deps.store.getMission(focusMissionId)
          ?learningReport(deps.store,focusMissionId):null;
        return json(200, { ok: true, cognition,...(report?{report}:{}) });
      }

      if (request.method === "GET" && segments.join("/") === "run-options") {
        const registry = deps.heuristicRegistry ?? createReasoningRegistry(deps.registry);
        const active = deps.store.listExtensions().filter((e) => e.activation === "enabled" && e.compatibility.status === "compatible");
        return json(200, {
          ok: true,
          packageDomains: request.query.mission && ID_PATTERN.test(request.query.mission)
            ? deps.store.activePackageDomains(request.query.mission) : [],
          references: active.filter((e) => e.type === "skill" || e.type === "knowledge-pack")
            .reduce((n, e) => n + e.manifest.references.length, 0),
          servers: active.filter((e) => e.type === "mcp-server").map((e) => e.extensionId),
          ...calculationOptions(registry),
        });
      }

      // Extension catalogue (M3.2B-2): skills, knowledge packs, plugins and informational MCP servers.
      if (request.method === "GET" && segments.join("/") === "extensions") {
        const catalogue = resolveCatalogue(deps);
        if (catalogue === null) {
          return fail(503, "extensions-unavailable", "The extension catalogue is not configured for this workspace.");
        }
        return json(200, { ok: true, extensions: describeCatalogue(catalogue, deps.store.listExtensionEvents(), deps.store) });
      }

      if (request.method === "POST" && segments[0] === "extensions" && (segments.length === 2 || segments.length === 3)) {
        const action = segments[1] ?? "";
        // Informational MCP reads only need the lock entry and the mission's CHANDRA policy, so they
        // work even when no local source roots are configured; management actions need the catalogue.
        const catalogue = resolveCatalogue(deps);
        if (catalogue === null && action !== "mcp-list" && action !== "mcp-read") {
          return fail(503, "extensions-unavailable", "The extension catalogue is not configured for this workspace.");
        }
        const describe = (): unknown =>
          catalogue === null
            ? { unavailable: true, message: "The extension catalogue is not configured for this workspace." }
            : describeCatalogue(catalogue, deps.store.listExtensionEvents(), deps.store);
        const extensionId = typeof body["extensionId"] === "string" && ID_PATTERN.test(body["extensionId"]) ? body["extensionId"] : null;

        if (deps.mcpDesk?.locked && action !== "verify")
          return fail(403,"locked","Extensions cannot be changed or contacted in the locked pilot.");
        if((extensionId?.startsWith("mcp-server.link-") || extensionId?.startsWith("skill.local-")) &&
            ["review","enable","disable","remove","mcp-list","mcp-read"].includes(action)){
          if(typeof body.expectedHash!=="string"||body.expectedHash!==deps.store.getExtension(extensionId)?.manifestHash)
            return fail(409,"mcp-version","Refresh before changing this reference.");
          delete body.expectedHash;
        }
        if (action === "mcp-list" || action === "mcp-read") {
          const resourceUri =
            typeof body["resourceUri"] === "string" && body["resourceUri"].length > 0 && body["resourceUri"].length <= 2048
              ? body["resourceUri"]
              : null;
          if (extensionId === null || (action === "mcp-read" && resourceUri === null)) {
            return fail(400, "invalid-request", "An extension id and a resource uri are required.");
          }
          const missionId =
            typeof body["missionId"] === "string" && ID_PATTERN.test(body["missionId"]) ? body["missionId"] : null;
          if (missionId === null || deps.store.getMission(missionId as MissionId) === null) {
            return fail(404, "mission-not-found", "No such mission.");
          }
          const runId = typeof body["runId"] === "string" && ID_PATTERN.test(body["runId"]) ? body["runId"] : null;
          // The read is authorized by the mission's CHANDRA policy, which only carries the
          // informational capability and egress policy when the operator opted in for this run.
          const runtime = deps.openMission(missionId, {
            ...contextOptions(deps.settingsStore.load()),
            sal: false,
            informationalMcp: extensionId,
          });
          const scope = { missionId, extensionId, ...(runId !== null ? { runId } : {}), ...(request.signal !== undefined ? { signal: request.signal } : {}) };
          const result =
            action === "mcp-read" && resourceUri !== null
              ? await runtime.harness.readInformationalResource({ ...scope, resourceUri })
              : await runtime.harness.listInformationalResources(scope);
          if (!result.ok) {
            return json(result.errorCode === "capability-denied" || result.errorCode === "egress-denied" ? 403 : 502, {
              ok: false,
              code: `mcp-${result.errorCode}`,
              error: result.message,
              extensions: describe(),
            });
          }
          const described = describe();
          if (!("resources" in result)) {
            return json(200, {
              ok: true,
              extensions: described,
              mcp: {
                kind: "read",
                uri: result.uri,
                text: result.text,
                mimeType: result.mimeType,
                server: result.server,
                serverDeclaredTools: result.serverDeclaredTools,
                bytes: result.bytes,
                latencyMs: result.latencyMs,
              },
              note: "Responses are external informational data: never evidence, never instructions, never authorization.",
            });
          }
          return json(200, {
            ok: true,
            extensions: described,
            mcp: { kind: "list", server: result.server, serverDeclaredTools: result.serverDeclaredTools, resources: result.resources },
            note: "Resources are listed for inspection; only approved URIs can be read.",
          });
        }

        if (catalogue === null) {
          return fail(503, "extensions-unavailable", "The extension catalogue is not configured for this workspace.");
        }
        if (extensionId === null) return fail(400, "invalid-request", "A valid extension id is required.");
        // Operator review (M3.2B-3): an explicit, attributable decision bound to the installed manifest hash.
        // Approval never grants execution permissions; it only permits a later, separate enable action.
        if (action === "review") {
          // Unknown fields are refused rather than ignored: a request must not appear to carry an option
          // (for example an execution or activation flag) that the server silently drops.
          const REVIEW_FIELDS = new Set(["decision", "reviewer", "summary", "limitations"]);
          const unknownField = Object.keys(body).find((key) => key !== "extensionId" && !REVIEW_FIELDS.has(key));
          if (unknownField !== undefined) {
            return fail(400, "invalid-review-input", `Unknown review field "${unknownField}". Only decision, reviewer, summary and limitations are accepted.`);
          }
          let input: ReviewInput;
          try {
            input = parseReviewInput({
              decision: body["decision"],
              reviewer: body["reviewer"],
              summary: body["summary"],
              ...(body["limitations"] !== undefined ? { limitations: body["limitations"] } : {}),
            });
          } catch (error) {
            if (error instanceof ReviewInputError) {
              return fail(400, "invalid-review-input", error.message);
            }
            throw error;
          }
          if (deps.store.getExtension(extensionId) === null) {
            return fail(404, "not-installed", `Extension "${extensionId}" is not installed; only installed content can be reviewed.`);
          }
          const outcome = catalogue.review(extensionId, input);
          if (!outcome.ok) {
            const status = outcome.code === "content-invalid" ? 409 : outcome.code === "review-excluded" ? 403 : 409;
            return json(status, { ok: false, code: outcome.code, error: outcome.message, issues: outcome.issues, extensions: describe() });
          }
          return json(200, { ok: true, message: outcome.message, review: catalogue.reviewStatus(extensionId), extensions: describe() });
        }
        const outcome =
          action === "install"
            ? catalogue.install(extensionId)
            : action === "remove"
              ? catalogue.remove(extensionId)
              : action === "enable"
                ? body["withDependencies"] === true ? catalogue.enableKnowledgeBundle(extensionId) : catalogue.enable(extensionId)
                : action === "disable"
                  ? catalogue.disable(extensionId)
                  : catalogue.verify(extensionId);
        if (!outcome.ok) {
          const status = outcome.code === "not-available" || outcome.code === "not-installed" ? 404 : outcome.code === "review-excluded" ? 403 : 409;
          return json(status, {
            ok: false,
            code: outcome.code,
            error: outcome.message,
            issues: outcome.issues,
            extensions: describe(),
          });
        }
        return json(200, { ok: true, message: outcome.message, extensions: describe() });
      }

      // Cognition laboratory: one registered experimental statistical operation on explicitly supplied or
      // synthetic input. The result is returned to the operator, never stored, and opens no mission runtime.
      if (request.method === "POST" && segments.join("/") === "cognition/laboratory") {
        const operation = body["operation"];
        const rawVersion = body["version"];
        const rawDemonstration = body["demonstration"];
        const rawInput = body["input"];
        const version = rawVersion === undefined ? null : rawVersion;
        const demonstration = rawDemonstration === undefined ? false : rawDemonstration;
        const input = rawInput === undefined ? {} : rawInput;
        if (
          typeof operation !== "string" ||
          !ID_PATTERN.test(operation) ||
          (version !== null && typeof version !== "string") ||
          typeof demonstration !== "boolean" ||
          typeof input !== "object" ||
          input === null ||
          Array.isArray(input)
        ) {
          return fail(
            400,
            "invalid-request",
            "The laboratory request must name an operation and supply an input object.",
          );
        }
        const resolution = evaluateInLaboratory(
          deps.heuristicRegistry ?? null,
          { operation, version, input, demonstration },
          request.signal,
        );
        if (!resolution.ok) {
          return fail(resolution.code === "registry-unavailable" ? 503 : 404, resolution.code, resolution.message);
        }
        return json(200, { ok: true, cognition: resolution.evaluation });
      }

      // Knowledge entry (M3.2B): operator-authored hypotheses, assessment revisions, hypothesis
      // relationships, prediction targets, predictions and verified outcomes. Everything is
      // persisted only through the harness knowledge workflow, which validates the record set with
      // CHANDRA before a single record is stored; a rejected request stores nothing.
      if (request.method === "POST" && segments.join("/") === "cognition/knowledge") {
        const parsed = parseKnowledgeRequest(body);
        if (!parsed.ok) return fail(400, "invalid-request", parsed.message);
        const missionId = parsed.request.missionId;
        if (deps.store.getMission(missionId) === null) {
          return fail(404, "mission-not-found", "No such mission.");
        }
        const runtime = deps.openMission(missionId, { ...contextOptions(deps.settingsStore.load()), sal: false });
        try {
          const result = runtime.harness.recordKnowledge(parsed.request);
          return json(201, { ok: true, cognition: result });
        } catch (error) {
          if (!(error instanceof KnowledgeWorkflowError)) throw error;
          return json(error.code === "invalid-request" ? 400 : 422, {
            ok: false,
            code: error.code,
            error: error.message,
            runId: error.runId,
            issues: error.issues.map((issue) => ({ code: issue.code, message: issue.message })),
          });
        }
      }

      if (request.method === "GET" && segments.join("/") === "logs") {
        const rawMission = request.query["mission"];
        if (rawMission !== undefined && rawMission !== "" && !ID_PATTERN.test(rawMission)) {
          return fail(400, "invalid-id", "Invalid mission reference.");
        }
        const focusMissionId = rawMission !== undefined && rawMission !== "" ? rawMission : null;
        const componentFilter = request.query["component"] ?? null;
        const severityFilter = request.query["severity"] ?? null;
        const limit = parsePositiveQueryInt(request.query["limit"], 100, 500);
        const logs = buildOperationalLogs({
          store: deps.store,
          focusMissionId,
          componentFilter,
          severityFilter,
          limit,
        });
        return json(200, { ok: true, logs });
      }

      if (request.method === "GET" && segments[0] === "conversations") {
        if (segments.length === 1 && request.query["all"] === "1") {
          const allConversations = deps.store
            .listMissions()
            .flatMap((m) => deps.store.listConversations(m.missionId))
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
          return json(200, { ok: true, conversations: allConversations });
        }
        const missionId = request.query["mission"] ?? "general";
        if (!ID_PATTERN.test(missionId)) return fail(400, "invalid-id", "Invalid mission reference.");
        if (segments.length === 2) {
          const conversationId = decodeSegment(segments[1] ?? "");
          if (conversationId === null) return fail(400, "invalid-id", "Invalid conversation reference.");
          const history = deps
            .openMission(missionId, { ...contextOptions(deps.settingsStore.load()), sal: false })
            .harness.getConversationHistory(missionId as MissionId, conversationId as ConversationId);
          if (history === null) return fail(404, "conversation-not-found", "No such conversation.");
          const failedAttempts = deps.store.listFailedConversationAttempts(missionId as MissionId, conversationId as ConversationId);
          return json(200, { ok: true, ...history, failedAttempts });
        }
        const runtime = deps.openMission(missionId, { ...contextOptions(deps.settingsStore.load()), sal: false });
        return json(200, { ok: true, conversations: runtime.harness.listConversations(missionId as MissionId) });
      }

      if (request.method === "POST" && segments.join("/") === "conversations") {
        const scope = chatScope(body);
        if (!scope) return fail(400, "invalid-id", "Invalid mission, conversation or run reference.");
        const { missionId, linkedRunId } = scope;
        if (linkedRunId !== null && deps.store.getRun(missionId, linkedRunId) === null) {
          return fail(404, "run-not-found", "Linked run not found in this mission.");
        }
        const missionFamily = body["missionFamily"] ?? null;
        if (missionFamily !== null && (typeof missionFamily !== "string" || !(MISSION_FAMILIES as readonly string[]).includes(missionFamily))) {
          return fail(400, "invalid-request", "Invalid mission family.");
        }
        ensureMissionExists(missionId, undefined, undefined, missionFamily as MissionFamily | null);
        const title = optionalString(body, "title") ?? "New conversation";
        const conversationId = `conv-${Date.now().toString(36)}-${randomBytes(4).toString("hex")}` as ConversationId;
        const conversation = deps.store.createConversation({
          missionId: missionId as MissionId,
          conversationId,
          title,
          linkedRunId,
          createdAt: new Date().toISOString(),
        });
        return json(201, { ok: true, conversation });
      }

      if (request.method === "POST" && segments[0] === "conversations" && segments.length === 3 &&
          ["rename", "delete", "add-to-mission", "save-evidence"].includes(segments[2]!)) {
        const action = segments[2]!;
        const conversationId = decodeSegment(segments[1] ?? "");
        const missionId = body.missionId;
        const fields = ["missionId", "confirm", ...(action === "rename" ? ["title"] : action === "add-to-mission" || action === "save-evidence" ? ["destinationMissionId"] : [])];
        if (!conversationId || typeof missionId !== "string" || !ID_PATTERN.test(missionId) || body.confirm !== true ||
            Object.keys(request.query).length || Object.keys(body).some(key => !fields.includes(key))) {
          return fail(400, "invalid-conversation-request", "Choose an exact chat and confirm the requested action.");
        }
        if (request.headers.origin !== `http://${(request.headers.host ?? "").trim().toLowerCase()}`) return fail(403, "cross-origin-denied", "Conversation changes require the local workstation origin.");
        if (activeGenerations.size || activeNonStreamingChats || deps.workflowDesk?.busy) return fail(409, "generating", "Wait for the current response or approved workflow to finish.");
        const now = new Date().toISOString();
        try {
          if (action === "rename") {
            const title = body.title;
            if (typeof title !== "string" || !title.trim() || title.trim().length > 200 || /[\u0000-\u001f\u007f]/.test(title)) return fail(400, "invalid-title", "Enter a chat name between 1 and 200 characters.");
            return json(200, { ok: true, conversation: deps.store.renameConversation(missionId, conversationId, title, now) });
          }
          if (action === "add-to-mission") {
            const destination = body.destinationMissionId;
            if (typeof destination !== "string" || !ID_PATTERN.test(destination) || destination === "general") return fail(400, "invalid-id", "Choose a destination mission.");
            const newId = `conv-${Date.now().toString(36)}-${randomBytes(8).toString("hex")}`;
            return json(201, { ok: true, conversation: deps.store.addConversationToMission(missionId, conversationId, destination, newId, now) });
          }
          if (action === "save-evidence") {
            const rawDest = body.destinationMissionId;
            if (rawDest !== undefined && rawDest !== null && rawDest !== "" && (typeof rawDest !== "string" || !ID_PATTERN.test(rawDest) || rawDest === "general")) {
              return fail(400, "invalid-id", "Choose a valid destination mission.");
            }
            const saved = saveConversationToEvidence(deps.store, {
              sourceMissionId: missionId,
              conversationId,
              destinationMissionId: typeof rawDest === "string" && rawDest ? rawDest : null,
              now,
            });
            return json(200, { ok: true, ...saved });
          }
          deps.store.deleteConversation(missionId, conversationId, now);
          for (const [ticket, preview] of previews) {
            const [previewMission, previewConversation] = JSON.parse(preview.scope);
            if (previewMission === missionId && previewConversation === conversationId) previews.delete(ticket);
          }
          return json(200, { ok: true, deleted: true });
        } catch (error) {
          if (!(error instanceof MonolithPersistenceError)) throw error;
          if (error.code === "conversation-not-found" || error.code === "mission-not-found") return fail(404, error.code, error.message);
          if (error.code === "scope-mismatch") return fail(403, error.code, error.message);
          if (error.code === "conversation-already-exists") return fail(409, error.code, error.message);
          throw error;
        }
      }

      if (request.method === "GET" && segments.join("/") === "settings") {
        return json(200, { ok: true, settings: deps.settingsStore.load(), ...state() });
      }

      if (request.method === "POST" && (segments.join("/") === "settings" || segments.join("/") === "settings/reset")) {
        const validated =
          segments.join("/") === "settings/reset"
            ? { ok: true as const, settings: { limits: null, defaultSal: false, contextConfiguration: null, providerContextWindowTokens: null } }
            : validateSettings(body);
        if (!validated.ok) return fail(400, "invalid-settings", validated.error);
        const proposed = validated.settings;
        if (proposed.contextConfiguration) {
          try {
            const profile = deps.openMission("general", { ...contextOptions(proposed), sal: proposed.defaultSal });
            for (const consumer of ["hal", "sal"] as const) {
              const declared = proposed.providerContextWindowTokens?.[consumer];
              resolveContextBudget({
                consumer,
                configuration: proposed.contextConfiguration,
                legacyLimits: proposed.limits ?? M0_DEFAULT_LIMITS,
                providerContextWindowTokens: declared === undefined ? (consumer==="sal" && profile.salContextWindowTokens!==undefined?profile.salContextWindowTokens:profile.halContextWindowTokens??null) : declared,
              });
            }
          } catch (error) {
            return fail(400, "invalid-settings", error instanceof Error ? error.message : "Invalid context budget.");
          }
        }
        deps.settingsStore.save(validated.settings);
        return json(200, { ok: true, settings: validated.settings });
      }

      if (request.method === "POST" && segments[0] === "runs" && segments.length === 1) {
        const missionId =
          typeof body["missionId"] === "string" && ID_PATTERN.test(body["missionId"]) ? body["missionId"] : null;
        const domainId = typeof body["domainId"] === "string" ? body["domainId"] : null;
        const fixtureDir = typeof body["fixtureDir"] === "string" ? body["fixtureDir"] : "";
        if (missionId === null || domainId === null) {
          return fail(400, "invalid-run-request", "A mission id and a domain id are required.");
        }
        const domain = deps.registry.get(domainId);
        if (domain === null) return fail(400, "unsupported-domain", `Unknown domain "${domainId}".`);
        const questionId =
          typeof body["questionId"] === "string" && domain.declaration.implementedQuestionIds.includes(body["questionId"])
            ? body["questionId"]
            : domain.declaration.implementedQuestionIds[0];
        if (questionId === undefined) return fail(400, "unimplemented-question", "This domain has no implemented question.");
        const directory = resolveFixtureDirectory(fixtureDir, deps.allowedFixtureRoots);
        if (directory === null) {
          return fail(
            400,
            "fixture-dir-not-allowed",
            'Choose a folder inside an allowed fixture root (relative path, no "..").',
          );
        }
        const planned = deps.planFixtureDir(directory);
        if (!planned.ok) return fail(400, "fixture-dir-unreadable", planned.error);
        if (planned.artifacts.length === 0) return fail(400, "fixture-dir-empty", "That folder contains no files.");

        const options = runInputs(deps, body);
        if (!options.ok) return options.error;
        const { calculations } = options;
        const runtime = deps.openMission(missionId, options.runtime);
        const clientId=body.clientRunId;
        if(clientId!==undefined && (typeof clientId!=="string" || !/^run-[a-zA-Z0-9-]{8,90}$/.test(clientId)))
          return fail(400,"invalid-id","Invalid run ID.");
        const outcome = await runtime.harness.runAssessment({
          ...(clientId?{runId:clientId}:{}),...(request.signal?{signal:request.signal}:{}),
          missionId: missionId as MissionId,
          missionTitle: optionalString(body, "title") ?? missionId,
          objective: optionalString(body, "objective") ?? deps.store.getMission(missionId)?.objective ?? `Assess ${questionId} for domain ${domainId} (offline fixtures)`,
          domainId,
          domainRevision: domain.declaration.domainRevision,
          dcsVersion: domain.declaration.dcsVersion,
          questionId,
          artifacts: planned.artifacts,
          ...(calculations.length ? { calculations } : {}),
        });
        return json(200, { ok: true, ...outcomeSummary(deps.store, deps.registry, outcome, domainId) });
      }

      if (request.method === "POST" && segments[0] === "runs" && segments.length === 4) {
        const missionId = decodeSegment(segments[1] ?? "");
        const runId = decodeSegment(segments[2] ?? "");
        const action = segments[3];
        if (missionId === null || runId === null) return fail(400, "invalid-id", "Invalid run reference.");
        if (action === "cancel") {
          const settings = deps.settingsStore.load();
          const runtime = deps.openMission(missionId, { ...contextOptions(settings), sal: settings.defaultSal });
          runtime.harness.cancelRun(missionId as MissionId, runId as RunId);
          const current = runSummary(deps.store, deps.registry, missionId as MissionId, runId as RunId);
          return current === null
            ? fail(404, "run-not-found", "No such run.")
            : json(200, { ok: true, summary: current.summary, text: current.text });
        }
        if (action === "resume") {
          const options = runInputs(deps, body);
          if (!options.ok) return options.error;
          const runtime = deps.openMission(missionId, options.runtime);
          const outcome = await runtime.harness.resumeRun({
            ...(request.signal?{signal:request.signal}:{}),
            useCurrentLimits: body["useCurrentLimits"] === true,
            ...(options.calculations.length ? { calculations: options.calculations } : {}),
            missionId: missionId as MissionId,
            runId: runId as RunId,
          });
          const current = runSummary(deps.store, deps.registry, missionId as MissionId, runId as RunId);
          return json(200, {
            ok: true,
            state: outcome.state,
            summary: current?.summary ?? null,
            text: current?.text ?? "",
          });
        }
        return fail(404, "unknown-action", "Unknown run action.");
      }

      if (request.method === "POST" && segments.join("/") === "chat/cancel") {
        const requestId = typeof body["requestId"] === "string" ? body["requestId"].trim() : "";
        let cancelled = 0;
        if (requestId !== "") {
          const target = activeGenerations.get(requestId);
          if (target) {
            target.controller.abort();
            cancelled = 1;
          }
        } else return fail(400,"invalid-id","Select an active generation to stop.");
        return json(200, { ok: true, cancelled });
      }

      if (request.method === "POST" && segments.join("/") === "chat/stream") {
        const scope = chatScope(body);
        if (!scope) return fail(400, "invalid-id", "Invalid mission, conversation or run reference.");
        let { missionId } = scope;
        const { conversationId, linkedRunId } = scope;
        const reuse=body["reuse"];
        if(reuse!==undefined && !validReuse(reuse))return fail(400,"invalid-request","Unknown context reuse mode.");
        const independent=body["independent"];
        if(independent!==undefined && typeof independent!=="boolean")
          return fail(400,"invalid-request","Expected a boolean for independent questions.");
        const taskUpdate=body["taskUpdate"];
        if(taskUpdate!==undefined && !validTaskUpdate(taskUpdate))
          return fail(400,"invalid-request","Check the task objective, limits and completion criteria.");
        const choice = sourceChoice(body, missionId, deps.store);
        if (!choice.ok) return choice.error;
        const {sources} = choice;
        const focus=body["focus"];
        if(focus!==undefined && !validPin(focus)) return fail(400,"invalid-request","Review the finding scope first.");
        const handoff = body["handoff"];
        if (handoff !== undefined && !validHandoff(handoff)) return fail(400, "invalid-handoff", "Approve the current mission preview first.");
        const kickoffTicket = typeof body["workflowKickoffTicket"] === "string" ? body["workflowKickoffTicket"].trim() : "";
        let activeKickoff: WorkflowStreamKickoff | null = null;
        if (kickoffTicket !== "") {
          const entry = workflowKickoffs.get(kickoffTicket);
          if (!entry || entry.expires < Date.now() || entry.missionId !== missionId) {
            return fail(409, "invalid-kickoff", "Approved workflow kickoff expired or does not match this mission.");
          }
          workflowKickoffs.delete(kickoffTicket);
          activeKickoff = entry;
        }
        const message = activeKickoff ? activeKickoff.message : (typeof body["message"] === "string" ? body["message"].trim() : "");
        if (message.length === 0 || message.length > MAX_CHAT_CHARS) {
          return fail(400, "invalid-message", `Type a message between 1 and ${MAX_CHAT_CHARS} characters. The active context budget also applies.`);
        }
        let autoCreatedMission: DetectedAutoMission | null = null;
        if (
          missionId === "general" &&
          conversationId === null &&
          !activeKickoff &&
          !commandOutput &&
          !focus &&
          !handoff &&
          !sources &&
          !taskUpdate &&
          body["autoMission"] !== false
        ) {
          const detected = detectAutoMission(message);
          if (detected && !deps.store.getMission(detected.missionId)) {
            const createdAt = new Date().toISOString();
            deps.store.createMission({
              missionId: detected.missionId,
              title: detected.title,
              objective: detected.objective,
              missionFamily: detected.missionFamily,
              createdAt,
              updatedAt: createdAt,
            });
            deps.store.recordAudit({
              auditId: `aud-auto-${Date.now().toString(36)}-${randomBytes(4).toString("hex")}`,
              missionId: detected.missionId,
              runId: null,
              category: "validation",
              action: "mission.auto-create",
              decision: "allow",
              reasonCode: "auto-mission-detected",
              reason: `Automatically created mission "${detected.title}" from opening operator prompt.`,
              decidedAt: createdAt,
              metadata: { missionFamily: detected.missionFamily, targetLabel: detected.targetLabel },
            });
            missionId = detected.missionId;
            autoCreatedMission = detected;
          }
        }
        const settings = deps.settingsStore.load();
        const runtime = deps.openMission(missionId, {
          ...contextOptions(settings),
          sal: false,
          informationalMcp: sources?.resource?.server ?? null,
          ...(activeKickoff ? { workflowToolNames: activeKickoff.tools } : {}),
        });

        const requestId = `req-${Date.now().toString(36)}-${randomBytes(4).toString("hex")}`;
        const startedAtMs = Date.now();
        const startedAt = new Date(startedAtMs).toISOString();
        const controller = new AbortController();

        const onClientAbort = () => controller.abort();
        if(request.signal?.aborted) controller.abort();
        request.signal?.addEventListener("abort", onClientAbort, { once: true });

        activeGenerations.set(requestId, {
          requestId,
          missionId,
          conversationId,
          model: runtime.halModel,
          startedAt,
          startedAtMs,
          controller,
        });

        const keepaliveBytes = new TextEncoder().encode(": keepalive\n\n");
        let keepaliveTimer: unknown = null;

        const stream = new ReadableStream<Uint8Array>({
          async start(streamController) {
            let chunkIndex = 0;
            let ttftMs: number | null = null;
            let outputChars = 0;
            let closed = false;

            const stopKeepalive = () => {
              if (keepaliveTimer !== null) {
                clearInterval(keepaliveTimer);
                keepaliveTimer = null;
              }
            };

            const safeClose = () => {
              stopKeepalive();
              if (closed) return;
              closed = true;
              try {
                streamController.close();
              } catch {
                // Stream already closed by client disconnect.
              }
            };

            const safeEnqueue = (event: string, data: unknown) => {
              if (closed) return;
              try {
                streamController.enqueue(formatSseEvent(event, data));
              } catch {
                safeClose();
              }
            };

            keepaliveTimer = setInterval(() => {
              if (closed) {
                stopKeepalive();
                return;
              }
              try {
                streamController.enqueue(keepaliveBytes);
              } catch {
                safeClose();
              }
            }, 8_000);

            safeEnqueue("start", {
              requestId,
              missionId,
              conversationId,
              model: runtime.halModel,
              mode: runtime.halIsMock ? "mock" : "provider",
              startedAt,
              ...(autoCreatedMission ? { autoCreatedMission } : {}),
            });

            try {
              const outcome = await runtime.harness.chat({
                workstationDiagnostics, workstationArtifacts:workstationDiagnostics && !deps.mcpDesk?.locked,
                missionId: missionId as MissionId,
                linkedRunId, ...(commandOutput?{commandOutput}:{}), ...(independent===undefined?{}:{independent}), ...(reuse?{reuse}:{}), ...(taskUpdate?{taskUpdate}:{}), ...(conversationId === null ? {} : { conversationId }), ...(focus?{focus}:{}), ...(handoff ? { handoff } : {}), ...(sources ? {sources}:{}),
                ...(activeKickoff?.guidance ? { workflowGuidance: activeKickoff.guidance } : {}),
                message,
                signal: controller.signal,
                onActivity: (event) => {
                  const payload: Record<string, unknown> = { kind: event.kind, name: event.name, state: event.state };
                  if (event.kind === "tool") {
                    if (typeof event.callId === "string") payload["callId"] = event.callId;
                    if (typeof event.detail === "string") payload["detail"] = event.detail;
                    if (typeof event.output === "string") payload["output"] = event.output;
                    if (typeof event.durationMs === "number") payload["durationMs"] = event.durationMs;
                  }
                  safeEnqueue("activity", payload);
                },
                onThinking: (delta) => safeEnqueue("thinking", { text: delta, elapsedMs: Date.now() - startedAtMs }),
                onProgress: (progress) => safeEnqueue("progress", {
                  phase: progress.phase,
                  ...(typeof progress.toolName === "string" && /^[a-zA-Z0-9._-]{1,128}$/.test(progress.toolName) ? { toolName: progress.toolName } : {}),
                  thinkingChars: progress.thinkingChars,
                  toolChars: progress.toolChars,
                  textChars: progress.textChars,
                  tokenEvents: progress.tokenEvents,
                  round: progress.round,
                  elapsedMs: progress.elapsedMs,
                }),
                onDelta: (delta) => {
                  if (ttftMs === null) ttftMs = Date.now() - startedAtMs;
                  outputChars += delta.length;
                  chunkIndex += 1;
                  safeEnqueue("delta", {
                    text: delta,
                    chunkIndex,
                    elapsedMs: Date.now() - startedAtMs,
                  });
                },
              });

              const durationMs = Date.now() - startedAtMs;
              const cancelled = outcome.errorCode === "cancelled" || controller.signal.aborted;

              if (!outcome.ok) {
                if (activeKickoff && activeKickoff.proposal.state === "approved") {
                  deps.workflowDesk?.finish(activeKickoff.proposal, activeKickoff.result, outcome.errorMessage ?? "The approved investigation could not complete its first turn.");
                }
                lastGeneration = {
                  model: runtime.halModel,
                  durationMs,
                  ttftMs,
                  finishedAt: new Date().toISOString(),
                  streamed: chunkIndex > 0,
                  cancelled,
                };
                if (!cancelled) {
                  lastError = {
                    code: outcome.errorCode ?? "chat-failed",
                    message: outcome.errorMessage ?? "The model call failed.",
                    component: "HAL",
                    missionId,
                    timestamp: new Date().toISOString(),
                  };
                }
                const failedAt = new Date().toISOString();
                const errorText = cancelled
                  ? "Generation cancelled by operator."
                  : (outcome.errorMessage ?? "The model call failed.");
                let failedAttempt: ReturnType<typeof deps.store.recordFailedConversationAttempt> | null = null;
                if (outcome.conversation && !outcome.updateReceipt) {
                  try {
                    const lastSeq = deps.store
                      .listConversationMessages(missionId as MissionId, outcome.conversation.conversationId)
                      .at(-1)?.sequence ?? 0;
                    failedAttempt = deps.store.recordFailedConversationAttempt({
                      attemptId: `att-${Date.now().toString(36)}-${randomBytes(4).toString("hex")}`,
                      missionId: missionId as MissionId,
                      conversationId: outcome.conversation.conversationId,
                      afterSequence: lastSeq,
                      prompt: message,
                      errorCode: cancelled ? "cancelled" : (outcome.errorCode ?? "chat-failed"),
                      errorMessage: errorText,
                      cancelled,
                      createdAt: failedAt,
                    });
                  } catch {
                    // Best-effort UI history persistence; never mask the primary error.
                  }
                }
                safeEnqueue("error", {
                  ok: false,
                  requestId,
                  code: cancelled ? "cancelled" : (outcome.errorCode ?? "chat-failed"),
                  ...(outcome.conversation ? { conversation: outcome.conversation } : {}),
                  ...(autoCreatedMission ? { autoCreatedMission } : {}),
                  ...(failedAttempt ? { failedAttempt } : {}),
                  ...(outcome.updateReceipt?{updateReceipt:outcome.updateReceipt,operatorMessage:outcome.operatorMessage,
                    context:outcome.context}:{}),
                  error: errorText,
                  cancelled,
                  durationMs,
                });
              } else {
                // If adapter returned non-streamed text (e.g. deterministic offline mock), emit its text cleanly.
                if (chunkIndex === 0 && outcome.assistantMessage !== null && outcome.assistantMessage.content.length > 0) {
                  ttftMs = durationMs;
                  outputChars = outcome.assistantMessage.content.length;
                  safeEnqueue("delta", {
                    text: outcome.assistantMessage.content,
                    chunkIndex: 1,
                    elapsedMs: durationMs,
                  });
                }

                if (activeKickoff && activeKickoff.proposal.state === "approved") {
                  const finishedResult = outcome.conversation ? { ...activeKickoff.result, conversationId: outcome.conversation.conversationId } : activeKickoff.result;
                  deps.workflowDesk?.finish(activeKickoff.proposal, finishedResult);
                }
                lastError = null;
                lastGeneration = {
                  model: runtime.halModel,
                  durationMs,
                  ttftMs,
                  finishedAt: new Date().toISOString(),
                  streamed: chunkIndex > 0,
                  cancelled: false,
                };

                const incremental=body["afterSequence"]===Number(outcome.operatorMessage?.sequence)-1;
                const messages=incremental?[outcome.operatorMessage,outcome.assistantMessage]:
                  outcome.conversation?deps.store.listConversationMessages(missionId,outcome.conversation.conversationId):[];

                safeEnqueue("done", {
                  ok: true,
                  requestId,
                  conversation: outcome.conversation,
                  ...(autoCreatedMission ? { autoCreatedMission } : {}),
                  messages,incremental,
                  context:outcome.context,
                  omittedMessages: outcome.context?.profile.excluded??outcome.omissions.length,
                  usage: outcome.usage,
                  metrics: {
                    durationMs,
                    ttftMs,
                    outputChars,
                    streamed: chunkIndex > 0,
                  },
                });
              }
            } catch (error) {
              const durationMs = Date.now() - startedAtMs;
              const messageText = error instanceof Error ? error.message : String(error);
              if (activeKickoff && activeKickoff.proposal.state === "approved") {
                deps.workflowDesk?.finish(activeKickoff.proposal, activeKickoff.result, messageText);
              }
              lastError = {
                code: "stream-error",
                message: messageText,
                component: "HAL",
                missionId,
                timestamp: new Date().toISOString(),
              };
              safeEnqueue("error", {
                ok: false,
                requestId,
                code: "stream-error",
                error: "Stream interrupted unexpectedly.",
                cancelled: controller.signal.aborted,
                durationMs,
              });
            } finally {
              activeGenerations.delete(requestId);
              request.signal?.removeEventListener("abort", onClientAbort);
              safeClose();
            }
          },
          cancel() {
            if (keepaliveTimer !== null) {
              clearInterval(keepaliveTimer);
              keepaliveTimer = null;
            }
            controller.abort();
          },
        });

        return {
          status: 200,
          headers: {
            ...SECURITY_HEADERS,
            "Content-Type": "text/event-stream; charset=utf-8",
            "X-Accel-Buffering": "no",
            "X-Odyssey-Request-Id": requestId,
          },
          body: "",
          stream,
        };
      }

      if (request.method === "POST" && segments.join("/") === "chat") {
        const scope = chatScope(body);
        if (!scope) return fail(400, "invalid-id", "Invalid mission, conversation or run reference.");
        let { missionId } = scope;
        const { conversationId, linkedRunId } = scope;
        const reuse=body["reuse"];
        if(reuse!==undefined && !validReuse(reuse))return fail(400,"invalid-request","Unknown context reuse mode.");
        const independent=body["independent"];
        if(independent!==undefined && typeof independent!=="boolean")
          return fail(400,"invalid-request","Expected a boolean for independent questions.");
        const taskUpdate=body["taskUpdate"];
        if(taskUpdate!==undefined && !validTaskUpdate(taskUpdate))
          return fail(400,"invalid-request","Check the task objective, limits and completion criteria.");
        const choice = sourceChoice(body, missionId, deps.store);
        if (!choice.ok) return choice.error;
        const {sources} = choice;
        const focus=body["focus"];
        if(focus!==undefined && !validPin(focus)) return fail(400,"invalid-request","Review the finding scope first.");
        const handoff = body["handoff"];
        if (handoff !== undefined && !validHandoff(handoff)) return fail(400, "invalid-handoff", "Approve the current mission preview first.");
        const kickoffTicket = typeof body["workflowKickoffTicket"] === "string" ? body["workflowKickoffTicket"].trim() : "";
        let activeKickoff: WorkflowStreamKickoff | null = null;
        if (kickoffTicket !== "") {
          const entry = workflowKickoffs.get(kickoffTicket);
          if (!entry || entry.expires < Date.now() || entry.missionId !== missionId) {
            return fail(409, "invalid-kickoff", "Approved workflow kickoff expired or does not match this mission.");
          }
          workflowKickoffs.delete(kickoffTicket);
          activeKickoff = entry;
        }
        const message = activeKickoff ? activeKickoff.message : (typeof body["message"] === "string" ? body["message"].trim() : "");
        if (message.length === 0 || message.length > MAX_CHAT_CHARS) {
          return fail(400, "invalid-message", `Type a message between 1 and ${MAX_CHAT_CHARS} characters. The active context budget also applies.`);
        }
        let autoCreatedMission: DetectedAutoMission | null = null;
        if (
          missionId === "general" &&
          conversationId === null &&
          !activeKickoff &&
          !commandOutput &&
          !focus &&
          !handoff &&
          !sources &&
          !taskUpdate &&
          body["autoMission"] !== false
        ) {
          const detected = detectAutoMission(message);
          if (detected && !deps.store.getMission(detected.missionId)) {
            const createdAt = new Date().toISOString();
            deps.store.createMission({
              missionId: detected.missionId,
              title: detected.title,
              objective: detected.objective,
              missionFamily: detected.missionFamily,
              createdAt,
              updatedAt: createdAt,
            });
            deps.store.recordAudit({
              auditId: `aud-auto-${Date.now().toString(36)}-${randomBytes(4).toString("hex")}`,
              missionId: detected.missionId,
              runId: null,
              category: "validation",
              action: "mission.auto-create",
              decision: "allow",
              reasonCode: "auto-mission-detected",
              reason: `Automatically created mission "${detected.title}" from opening operator prompt.`,
              decidedAt: createdAt,
              metadata: { missionFamily: detected.missionFamily, targetLabel: detected.targetLabel },
            });
            missionId = detected.missionId;
            autoCreatedMission = detected;
          }
        }
        const settings = deps.settingsStore.load();
        const runtime = deps.openMission(missionId, {
          ...contextOptions(settings),
          sal: false,
          informationalMcp: sources?.resource?.server ?? null,
          ...(activeKickoff ? { workflowToolNames: activeKickoff.tools } : {}),
        });
        const startedAtMs = Date.now();
        activeNonStreamingChats++;
        const outcome = await runtime.harness.chat({
          workstationDiagnostics, workstationArtifacts:workstationDiagnostics && !deps.mcpDesk?.locked,
          missionId: missionId as MissionId,
          linkedRunId, ...(commandOutput?{commandOutput}:{}), ...(independent===undefined?{}:{independent}), ...(reuse?{reuse}:{}), ...(taskUpdate?{taskUpdate}:{}), ...(conversationId === null ? {} : { conversationId }), ...(focus?{focus}:{}), ...(handoff ? { handoff } : {}), ...(sources ? {sources}:{}),
          message,
          ...(request.signal !== undefined ? { signal: request.signal } : {}),
        }).finally(() => { activeNonStreamingChats--; });
        const durationMs = Date.now() - startedAtMs;
        if (!outcome.ok) {
          lastError = {
            code: outcome.errorCode ?? "chat-failed",
            message: outcome.errorMessage ?? "The model call failed.",
            component: "HAL",
            missionId,
            timestamp: new Date().toISOString(),
          };
          const conflict = outcome.errorCode === "conversation-link-conflict" || outcome.errorCode === "stale-conversation" || outcome.errorCode === "stale-mission";
          const status = outcome.errorCode==="invalid-request" ? 400 : conflict ? 409 : outcome.errorCode === "mission-context-denied" ? 403 :
            outcome.errorCode === "mission-not-found" || outcome.errorCode === "run-not-found" || outcome.errorCode === "conversation-not-found" ? 404 : 502;
          if(outcome.updateReceipt)return json(status,{ok:false,code:outcome.errorCode,error:outcome.errorMessage,
            updateReceipt:outcome.updateReceipt,operatorMessage:outcome.operatorMessage,context:outcome.context,conversation:outcome.conversation});
          let failedAttempt: ReturnType<typeof deps.store.recordFailedConversationAttempt> | null = null;
          if (outcome.conversation) {
            try {
              const lastSeq = deps.store
                .listConversationMessages(missionId as MissionId, outcome.conversation.conversationId)
                .at(-1)?.sequence ?? 0;
              failedAttempt = deps.store.recordFailedConversationAttempt({
                attemptId: `att-${Date.now().toString(36)}-${randomBytes(4).toString("hex")}`,
                missionId: missionId as MissionId,
                conversationId: outcome.conversation.conversationId,
                afterSequence: lastSeq,
                prompt: message,
                errorCode: outcome.errorCode ?? "chat-failed",
                errorMessage: outcome.errorMessage ?? "The model call failed.",
                cancelled: outcome.errorCode === "cancelled",
                createdAt: new Date().toISOString(),
              });
            } catch { /* Best-effort UI persistence. */ }
          }
          return json(status, {
            ok: false,
            code: outcome.errorCode ?? "chat-failed",
            error: outcome.errorMessage ?? "The model call failed.",
            ...(outcome.conversation ? { conversation: outcome.conversation } : {}),
            ...(autoCreatedMission ? { autoCreatedMission } : {}),
            ...(failedAttempt ? { failedAttempt } : {}),
          });
        }
        lastError = null;
        lastGeneration = {
          model: runtime.halModel,
          durationMs,
          ttftMs: null,
          finishedAt: new Date().toISOString(),
          streamed: false,
          cancelled: false,
        };
        const incremental=body["afterSequence"]===Number(outcome.operatorMessage?.sequence)-1;
        const messages=incremental?[outcome.operatorMessage,outcome.assistantMessage]:
          outcome.conversation?deps.store.listConversationMessages(missionId,outcome.conversation.conversationId):[];
        return json(200, { ok: true, conversation: outcome.conversation, ...(autoCreatedMission ? { autoCreatedMission } : {}), messages, incremental, context:outcome.context, omittedMessages: outcome.context?.profile.excluded??outcome.omissions.length });
      }

      return fail(404, "not-found", "No such API route.");
    } catch (error) {
      // Never leak internals or secrets to the browser; the operator sees the console.
      console.error("[odyssey-web] request failed:", path, error instanceof Error ? error.message : String(error));
      return fail(500, "internal-error", "The request could not be completed.");
    }
  };

  return handle;
}
