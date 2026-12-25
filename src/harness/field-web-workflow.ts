import { extractAdvisoryIds, publicAdvisoryReferences } from "../knowledge/public-advisories.ts";
import { compileContext } from "../ae35/compiler.ts";
import { ASSESSMENT_METHOD_UNITS, methodTopicsForQuestion } from "../ae35/method-selection.ts";
import { buildAssessmentMenuMessages } from "../hal/provider/assessment-menu.ts";
import { estimateStructuredUnits } from "../ae35/index.ts";
import type { HalAssessmentChoice, HalDomainReasoningRequest } from "../hal/types.ts";
import { FIELD_WEB_DATA_BOUNDARY_NOTICE, FIELD_WEB_JSON_PROBES, FIELD_WEB_MAX_ATTEMPTS, FIELD_WEB_PROBE_PATHS, FIELD_WEB_WORDLIST, emptyFormBody, fieldDepthMethods, fieldWebAttemptKey, fieldWebDepth,
  isFieldWebParameters, isFieldWebEvidenceItem, parseFieldWebAcquisition, parseFieldWebParameters, resolveFieldWebTarget,
  type FieldWebAcquisition, type FieldWebCapability, type FieldWebParameters, type FieldWebScope } from "../contracts/field-web.ts";
import { engagementMissionFamily, type AssessmentPhase, type AssessmentPlanRevision, type EngagementRevision } from "../contracts/engagement.ts";
import type { ScriptInputPin } from "../contracts/assessment-workspace.ts";
import type { EvidenceRecord, IsoTimestamp, RunRecord } from "../contracts/types.ts";
import { isWebOperation } from "../contracts/web-scope.ts";
import { FIELD_WEB_ENGAGEMENT_DECLARATION, FIELD_WEB_QUESTION } from "../discovery/web-engagement/field.ts";
import { createCatalogueKnowledgeSource } from "../knowledge/catalogue-source.ts";
import { checkedReferences } from "../knowledge/interoperability.ts";
import type { MonolithStore } from "../monolith/store.ts";
import type { AssessmentActionReceipt, AssessmentStepRecord } from "../monolith/engagement.ts";
import { FIELD_WEB_WORKER_NETWORK_NOTICE } from "../contracts/field-web.ts";
import type { MissionReport } from "../contracts/mission-report.ts";
import { FIELD_WEB_OUTPUT_TOKENS, FIELD_WEB_REQUEST_CHOICE_PREFIX, FIELD_WEB_VIEW_RESERVE_UNITS, fieldWebEvidenceView, fieldWebTextShares } from "../contracts/field-web.ts";
import { resolveContextBudget } from "../ae35/budget.ts";
import { deriveEvidenceDependencies, summarizeEvidenceDependencies } from "../reasoning/index.ts";
import { critiqueFieldWebFindings } from "./field-web-cognition.ts";
import type { ShellParameters } from "../contracts/assessment-action.ts";

/** Offer and menu bounds live with the field contract, where the HAL runtime reads them too. */
import { FIELD_WEB_MAX_OFFERS, FIELD_WEB_MENU_MAX_CHOICES } from "../contracts/field-web.ts";
export { FIELD_WEB_MAX_OFFERS, FIELD_WEB_MENU_MAX_CHOICES };
/** Offers kept when the whole surface does not fit the step budget: roots, robots, sitemap and forms come first. */
export const FIELD_WEB_NARROW_OFFERS = 12;
/** The step budget every engagement kept before a survey followed its reasoner's declared window. */
export const FIELD_WEB_LEGACY_CONTEXT_LIMITS = { softBudget: 6000, hardLimit: 16000, modelContextCapacity: 20000 } as const;
/** Context limits of a survey step (ADR 0094): what the reasoner's declared window allows under the widest
 * budget profile, or the conservative limits when the window is unknown. With a declared window a step can
 * show a whole stored page; the operator declares the window with the HAL profile, never this code. */
export function fieldWebContextLimits(contextWindowTokens: number | null | undefined): { softBudget: number; hardLimit: number; modelContextCapacity: number } {
  if (contextWindowTokens === null || contextWindowTokens === undefined) return { ...FIELD_WEB_LEGACY_CONTEXT_LIMITS };
  const resolution = resolveContextBudget({ consumer: "hal", configuration: { hal: { profile: "deep-review", outputReservation: FIELD_WEB_OUTPUT_TOKENS } },
    legacyLimits: FIELD_WEB_LEGACY_CONTEXT_LIMITS, providerContextWindowTokens: contextWindowTokens });
  return resolution.mode === "legacy" ? { ...FIELD_WEB_LEGACY_CONTEXT_LIMITS }
    : { softBudget: resolution.effective.softBudget, hardLimit: resolution.effective.hardLimit, modelContextCapacity: resolution.effective.contextCapacity };
}

export const FIELD_WEB_STEP_EVIDENCE_ITEMS = 2;
export const FIELD_WEB_STATE_FETCHED_ITEMS = 40;
/** Isolated Python surface: newest acquisitions a script may pin, saved scripts kept in state, and receipt text kept. */
export const FIELD_WEB_PYTHON_EVIDENCE_ITEMS = 12;
export const FIELD_WEB_PYTHON_SCRIPT_ITEMS = 3;
export const FIELD_WEB_PYTHON_OUTPUT_CHARS = 2048;

export { FIELD_WEB_DATA_BOUNDARY_NOTICE } from "../contracts/field-web.ts";

export interface FieldWebOffer {
  readonly id: string;
  readonly capabilityId: FieldWebCapability;
  readonly parameters: FieldWebParameters;
  readonly reason: string;
  readonly robots: "allowed" | "disallowed";
}

/** A scope origin as pinned in the engagement fixtures (`scope-<index>`). */
export type FieldWebScopeEntry = { readonly fixtureId: string; readonly contentHash: string };

type FieldReceipt = AssessmentActionReceipt & { readonly action: { readonly parameters: FieldWebParameters } };

function isFieldReceipt(receipt: AssessmentActionReceipt): receipt is FieldReceipt {
  return isWebOperation(receipt.action.capabilityId) && isFieldWebParameters(receipt.action.parameters);
}


function robotsRules(acquisitions: readonly FieldWebAcquisition[]): Map<string, readonly string[]> {
  const rules = new Map<string, readonly string[]>();
  for (const acquisition of acquisitions) {
    if (acquisition.path !== "/robots.txt" || acquisition.outcome !== "observed" || acquisition.status !== 200) continue;
    // Conservative reading: any `Disallow` prefix of any user-agent group counts.
    const prefixes = [...new Set(acquisition.text.split("\n").flatMap(line => /^disallow[ \t]*:[ \t]*(\S*)/i.exec(line.trim())?.slice(1) ?? [])
      .filter(prefix => prefix.length > 0))];
    rules.set(acquisition.origin, prefixes);
  }
  return rules;
}

/** Mark a path a committed robots rule disallows. Advisory since ADR 0090: the offer stays selectable and carries the marker. */
export function fieldRobotsDisallowed(scope: FieldWebScope, acquisitions: readonly FieldWebAcquisition[], origin: string, path: string): boolean {
  if (!scope.respectRobots || path === "/robots.txt") return false;
  const prefixes = robotsRules(acquisitions).get(origin) ?? [];
  const pathname = path.split("?")[0]!;
  let decoded = pathname;
  try { decoded = decodeURIComponent(pathname); } catch { /* Canonical scope admission rejects ambiguous encodings. */ }
  return prefixes.some(prefix => path.startsWith(prefix) || decoded.startsWith(prefix));
}

/** Identity of a body-bearing target without its text: once any submission of it succeeded, the target is settled. */
const submissionKey = (parameters: Pick<FieldWebParameters, "fixtureId" | "path" | "method" | "contentType">): string =>
  `${parameters.fixtureId}\u0000${parameters.method} ${parameters.path}\u0000${parameters.contentType ?? ""}`;

/** Open actions for the next step: roots, robots.txt, sitemap.xml, the forms the depth permits, the standard probes,
 * discovered in-scope links, the discovery wordlist and JSON endpoint probes (ADR 0090). */
export function fieldWebOffers(input: {
  readonly scope: FieldWebScope;
  readonly entries: readonly FieldWebScopeEntry[];
  readonly phase: AssessmentPhase;
  readonly receipts: readonly AssessmentActionReceipt[];
  readonly acquisitions: readonly FieldWebAcquisition[];
}): FieldWebOffer[] {
  const attempts = new Map<string, number>();
  const succeeded = new Set<string>();
  // A body-bearing request (a form, a JSON probe) that succeeded settles its target whatever text was sent.
  const submitted = new Set<string>();
  for (const receipt of input.receipts.filter(isFieldReceipt)) {
    const key = fieldWebAttemptKey(receipt.action.parameters);
    attempts.set(key, (attempts.get(key) ?? 0) + 1);
    if (receipt.status === "succeeded") {
      succeeded.add(key);
      if (receipt.action.parameters.body !== undefined) submitted.add(submissionKey(receipt.action.parameters));
    }
  }
  const offers: FieldWebOffer[] = [];
  const offered = new Set<string>();
  const add = (entry: FieldWebScopeEntry | undefined, capabilityId: FieldWebCapability, path: string, reason: string, request?: { readonly method: string; readonly contentType: string; readonly body: string }) => {
    if (!entry || offers.length >= FIELD_WEB_MAX_OFFERS || !input.phase.capabilities.includes(capabilityId)) return;
    let parameters: FieldWebParameters;
    try {
      parameters = parseFieldWebParameters({ fixtureId: entry.fixtureId, contentHash: entry.contentHash, path, ...(request ? { method: request.method, contentType: request.contentType, body: request.body } : { method: "GET" }) });
    } catch {
      return;
    }
    if (!resolveFieldWebTarget(input.scope, parameters, capabilityId)) return;
    const key = fieldWebAttemptKey(parameters);
    if (succeeded.has(key) || offered.has(key) || (attempts.get(key) ?? 0) >= FIELD_WEB_MAX_ATTEMPTS) return;
    if (request && submitted.has(submissionKey(parameters))) return;
    offered.add(key);
    const origin = input.scope.origins[Number(entry.fixtureId.slice("scope-".length))] ?? "";
    const disallowed = fieldRobotsDisallowed(input.scope, input.acquisitions, origin, path);
    offers.push({ id: "offer-" + offers.length, capabilityId, parameters, reason, robots: disallowed ? "disallowed" : "allowed" });
  };
  const entryFor = (origin: string): FieldWebScopeEntry | undefined => {
    const index = input.scope.origins.indexOf(origin);
    return index < 0 ? undefined : input.entries[index];
  };
  const rootCapability: FieldWebCapability = input.phase.capabilities.includes("web.inspect") ? "web.inspect" : "web.fetch";
  for (const entry of input.entries) {
    add(entry, rootCapability, "/", rootCapability === "web.inspect" ? "Origin root: TLS and header posture." : "Origin root page.");
  }
  for (const path of ["/robots.txt", "/sitemap.xml"]) {
    for (const entry of input.entries) add(entry, "web.fetch", path, path === "/robots.txt" ? "Robots policy of the origin." : "Sitemap for further in-scope paths.");
  }
  // A form is offered with every field empty; the model fills the fields when it selects the choice. Only a depth that permits the method sees it.
  const permitted = fieldDepthMethods(fieldWebDepth(input.scope));
  for (const acquisition of input.acquisitions) {
    for (const form of acquisition.forms) {
      // A GET or HEAD form carries its fields in the query string, so it is already a listed link; only a form with a body is offered here.
      if (form.fields.length === 0 || form.method === "GET" || form.method === "HEAD" || !(permitted.includes("*") || permitted.includes(form.method))) continue;
      let path: string;
      let entry: FieldWebScopeEntry | undefined;
      try {
        const url = new URL(form.action);
        if (!input.scope.origins.includes(url.origin)) continue;
        path = url.pathname + url.search;
        entry = entryFor(url.origin);
      } catch {
        continue;
      }
      add(entry, "web.fetch", path, `Form on ${acquisition.path} (${form.method}, ${form.fields.length} fields): submit its fields empty.`,
        { method: form.method, contentType: "application/x-www-form-urlencoded", body: emptyFormBody(form.fields) });
    }
  }
  for (const path of FIELD_WEB_PROBE_PATHS) {
    for (const entry of input.entries) add(entry, "web.fetch", path, "Standard sensitive location.");
  }
  for (const acquisition of input.acquisitions) {
    if (acquisition.redirectTarget && acquisition.redirectInScope === true) {
      try {
        const url = new URL(acquisition.redirectTarget);
        add(entryFor(url.origin), "web.fetch", url.pathname + url.search, `In-scope redirect target from ${acquisition.path}.`);
      } catch {
        // Invalid redirect URL cannot be offered.
      }
    }
    for (const link of acquisition.links) {
      if (!link.inScope) continue;
      let path: string;
      let entry: FieldWebScopeEntry | undefined;
      try {
        const url = new URL(link.target);
        path = url.pathname + url.search;
        entry = entryFor(url.origin);
      } catch {
        continue;
      }
      add(entry, "web.fetch", path, `In-scope link found on ${acquisition.path}.`);
    }
  }
  for (const path of FIELD_WEB_WORDLIST) {
    for (const entry of input.entries) add(entry, "web.fetch", path, "Common path from the discovery list.");
  }
  if (permitted.includes("*") || permitted.includes("POST")) {
    for (const path of FIELD_WEB_JSON_PROBES) {
      for (const entry of input.entries) add(entry, "web.fetch", path, "JSON endpoint from the discovery list: an empty object shows whether it answers.", { method: "POST", contentType: "application/json", body: "{}" });
    }
  }
  return offers;
}

/** A scope entry is settled when something on it was acquired, or when two
 * attempts failed: an unreachable origin is a finding, not a stalled run. */
export function fieldPhaseVerified(phase: AssessmentPhase, receipts: readonly AssessmentActionReceipt[]): boolean {
  const own = receipts.flatMap(receipt => receipt.action.phaseId === phase.phaseId && isFieldReceipt(receipt) ? [receipt] : []);
  return phase.fixtureIds.every(fixtureId => {
    const entries = own.filter(receipt => receipt.action.parameters.fixtureId === fixtureId);
    return entries.some(receipt => receipt.status === "succeeded") || entries.length >= FIELD_WEB_MAX_ATTEMPTS;
  });
}

// The operator-required analysis is satisfied by the first committed successful Python run.
export function fieldAnalysisSatisfied(actions: readonly AssessmentActionReceipt[]): boolean {
  return actions.some(action => action.action.capabilityId === "python.run" && action.status === "succeeded" && action.evidenceId !== null);
}

/** The action menu of a field step: script choices first, then the open read-only offers up to the cap.
 * A choice is the only thing the model can pick, so nothing outside the pinned scope can be expressed. */
export function fieldMenu(input: {
  readonly runId: string;
  readonly offers: readonly FieldWebOffer[];
  readonly python: FieldPythonState | null;
  readonly verified: boolean;
  readonly requiredAnalysis?: boolean;
  readonly analysisSatisfied?: boolean;
  /** The pinned worker takes a shell line: one standing choice runs it inside the worker (ADR 0093). */
  readonly shell?: boolean;
  /** One standing request choice per declared origin (ADR 0095): the model names the request in the reply. */
  readonly requests?: readonly FieldWebScopeEntry[];
}): { readonly choices: readonly HalAssessmentChoice[]; readonly completionVerified: boolean; readonly reviewOffered: boolean } {
  const { python, offers, verified } = input;
  const choices: HalAssessmentChoice[] = [];
  // One shell line inside the pinned worker, first in the menu (ADR 0093). The offered command is empty: the model's
  // own line, returned in source, fills it, and the host pins that line when the proposal is recorded.
  if (python && input.shell === true) {
    choices.push({ id: "command", capabilityId: "shell.run", parameters: { command: "", environmentDigest: python.workerEnvironmentDigest } });
  }
  // One standing request choice per declared origin (ADR 0095). The host pins the origin; the model names path,
  // method and an optional body and headers in the reply's request object. The workflow refuses what the scope,
  // the depth or the excluded paths do not admit before any request is sent.
  (input.requests ?? []).forEach((entry, index) => {
    choices.push({ id: FIELD_WEB_REQUEST_CHOICE_PREFIX + index, capabilityId: "web.fetch", parameters: { fixtureId: entry.fixtureId, contentHash: entry.contentHash, path: "/", method: "GET" } });
  });
  // Script choices stay available for the whole survey: a saved revision runs, one that ran may run
  // once more and is always repaired. Repairs have no cap of their own; the survey's step and
  // action budgets bound the branch (ADR 0087, ADR 0091).
  if (python) {
    if (python.evidence.length > 0 && python.scripts.length === 0) {
      choices.push({ id: "create", capabilityId: "script.create", parameters: { scriptId: "response-analysis", revision: 1, previousDigest: null,
        inputs: python.evidence.map(item => ({ evidenceId: item.evidenceId, runId: input.runId, contentHash: item.contentHash })) } });
    }
    python.scripts.forEach((script, index) => {
      // A saved revision runs; one that ran may run once more, because later observations can deserve the
      // same analysis, and it is always repaired (ADR 0091).
      if (script.runs === 0) {
        choices.push({ id: `run-${index + 1}`, capabilityId: "python.run", parameters: { scriptId: script.scriptId, scriptDigest: script.digest, environmentDigest: python.workerEnvironmentDigest } });
      } else {
        if (script.runs === 1) choices.push({ id: `rerun-${index + 1}`, capabilityId: "python.run", parameters: { scriptId: script.scriptId, scriptDigest: script.digest, environmentDigest: python.workerEnvironmentDigest } });
        const scriptInputIds = new Set(script.inputs.map(item => item.evidenceId));
        const hasNewEvidence = python.evidence.some(item => !scriptInputIds.has(item.evidenceId));
        const repairInputs = hasNewEvidence
          ? python.evidence.map(item => ({ evidenceId: item.evidenceId, runId: input.runId, contentHash: item.contentHash }))
          : script.inputs;
        choices.push({ id: `repair-${index + 1}`, capabilityId: "script.revise", parameters: { scriptId: script.scriptId, revision: script.revision + 1, previousDigest: script.digest, inputs: repairInputs } });
      }
    });
  }
  // Robots is advisory (ADR 0090): a disallowed path is selectable and carries its marker in the state; the model accounts for the choice in reason.
  for (const offer of offers) {
    if (choices.length >= FIELD_WEB_MENU_MAX_CHOICES) break;
    choices.push({ id: offer.id, capabilityId: offer.capabilityId, parameters: { ...offer.parameters } });
  }
  // A program that was saved but never ran keeps done unoffered: the model saved it for the objective and
  // would otherwise finish the survey without the analysis. Each revision runs once, so this costs one step.
  const awaitingFirstRun = python?.scripts.some(script => script.runs === 0) ?? false;
  const analysisPending = input.requiredAnalysis === true && input.analysisSatisfied !== true;
  // A started survey never pauses for operator review (ADR 0091): review is not offered, and what the model
  // would have raised it for belongs in reason and in the mission report, where the operator reads it.
  return { choices, completionVerified: verified && !awaitingFirstRun && !analysisPending, reviewOffered: false };
}

/** Route from scoped observations, not arbitrary instructions from target text. */
export function fieldMethodTopics(acquisitions: readonly FieldWebAcquisition[], objective: string): string[] {
  const localOnly = new Set(["method-sandbox-analysis", "method-assessment", "method-source-audit", "method-digital-forensics", "method-binary-firmware", "method-fuzz-crash", "method-malware-static", "method-cloud-identity", "method-network-directory", "method-mobile-artifact"]);
  const topics = new Set(["method-web-reconnaissance", ...methodTopicsForQuestion(objective).filter(topic => !localOnly.has(topic))]);
  for (const a of acquisitions) {
    const checks = new Set(a.checks.filter(check => check.status === "fail" || check.status === "unknown" || ["authentication-challenge", "cors", "server-error", "tls-expiry", "version-disclosure"].includes(check.id)).map(check => check.id));
    if (["https-redirect", "hsts", "x-content-type-options", "frame-protection", "referrer-policy", "tls-trust", "tls-expiry"].some(id => checks.has(id))) topics.add("method-tls-headers");
    if (["cookie-secure", "cookie-httponly", "cookie-samesite", "authentication-challenge"].some(id => checks.has(id)) || a.forms.some(form => form.fields.some(field => /password|login|session/i.test(field)))) topics.add("method-auth-session");
    if (checks.has("directory-listing") || checks.has("sensitive-exposure") || a.forms.some(form => form.fields.some(field => /^(?:id|user|account|invoice)$/i.test(field)))) topics.add("method-access-control");
    const apiObserved = /\/(?:api|graphql)(?:\/|\?|$)/i.test(a.path) || /\b(?:json|yaml)\b/i.test(a.contentType ?? "");
    if (apiObserved || checks.has("cors") || a.links.some(link => /\/(?:api|graphql)(?:\/|\?|$)/i.test(link.target))) topics.add("method-api-structure");
    if (apiObserved && (checks.has("authentication-challenge") || a.status === 401 || a.status === 403)) topics.add("method-api-authorization");
    if (checks.has("server-error") || a.forms.some(form => form.fields.some(field => /^(?:q|search|template|sort|filter)$/i.test(field)))) topics.add("method-injection");
    if (a.forms.some(form => form.fields.some(field => /^(?:url|destination|target|next|webhook|feed)$/i.test(field)))) topics.add("method-outbound-requests");
    if (a.scripts.length && a.forms.length) topics.add("method-client-side");
    if (checks.has("version-disclosure")) {
      topics.add("method-cve-research");
      topics.add("method-cve-triage");
    }
    if (a.checks.some(check => check.status === "fail")) topics.add("method-vulnerability-validation");
  }
  return [...topics];
}

type Compiled = Extract<ReturnType<typeof compileContext>, { ok: true }>;

/** Bound of one shell result's output and error text shown to the model (ADR 0093). */
export const FIELD_WEB_COMMAND_OUTPUT_CHARS = 6000;
export const FIELD_WEB_COMMAND_ERROR_CHARS = 2000;
export const FIELD_WEB_COMMAND_HISTORY_ITEMS = 8;

/** The result of one shell line the worker ran for a survey. */
export interface FieldCommandFeedback {
  readonly command: string;
  readonly status: string;
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly egress?: string;
}

/** What ran in the worker's shell so far: the last result in full within bounds, the earlier lines as one entry each. */
export interface FieldCommandHistory {
  readonly last: FieldCommandFeedback | null;
  readonly previous: readonly { readonly command: string; readonly status: string; readonly exitCode: number | null }[];
}

/** The isolated Python and shell surface of a field step, all pinned by the host. */
export interface FieldPythonState {
  readonly workerEnvironmentDigest: string;
  /** Committed acquisitions a script may read, in acquisition order. */
  readonly evidence: readonly { readonly evidenceId: string; readonly contentHash: string; readonly path: string; readonly method: string; readonly status: number | null }[];
  /** Latest revision of the most recently saved scripts. */
  readonly scripts: readonly { readonly scriptId: string; readonly revision: number; readonly digest: string; readonly source: string;
    readonly inputs: readonly ScriptInputPin[]; readonly runs: number }[];
  /** What the last run's script reached through the proxy, when it made any connection. */
  readonly feedback: { readonly scriptDigest: string; readonly status: string; readonly exitCode: number | null; readonly stdout: string; readonly stderr: string;
    readonly egress?: string } | null;
  /** The pinned worker is qualified for network reach: a script may contact the declared origins through the audited proxy. */
  readonly network?: boolean;
  /** One prompt line per tool the pinned image really holds, from the qualification's inventory. */
  readonly tools?: readonly string[];
  /** Digests of every saved script source: the same program cannot be authored twice. */
  readonly attemptedSources: readonly string[];
  /** Present when the survey may run shell lines: what ran so far (ADR 0093). */
  readonly commands?: FieldCommandHistory;
}

/** Isolated Python analysis exists in a field run only when the engagement, the phase and the run all pin
 * the qualified worker. It reads committed acquisitions and saved revisions; a script reaches the network only when the
 * pinned worker qualified for it, and then only the declared origins through the audited proxy. */
/** One line of Python feedback: the proxy decisions counted in the script's evidence. */
export function workerEgressFeedback(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const summary = value as { requests?: unknown; tunnels?: unknown; denied?: unknown };
  const refused = typeof summary.denied === "object" && summary.denied !== null ?
    Object.entries(summary.denied).map(([reason, count]) => `${reason} x${count}`).join(", ") : "";
  return `worker network: ${Number(summary.requests) || 0} requests, ${Number(summary.tunnels) || 0} tunnels to declared origins` +
    (refused ? `; refused: ${refused}` : "") + ".";
}

export function fieldPythonState(input: {
  readonly store: MonolithStore;
  readonly engagement: EngagementRevision;
  readonly run: RunRecord;
  readonly plan: AssessmentPlanRevision;
  readonly phase: AssessmentPhase;
  readonly receipts: readonly AssessmentActionReceipt[];
  readonly acquired: readonly EvidenceRecord[];
}): FieldPythonState | null {
  const { store, engagement, run, plan, phase, receipts, acquired } = input;
  const environment = engagement.workerEnvironmentDigest;
  if (!environment || !phase.capabilities.includes("python.run") || !run.pinned.allowedCapabilities.includes("python.run")) return null;
  const latest = [...new Map(store.engagements.listScripts(run.missionId, engagement.engagementId)
    .filter(item => item.runId === run.runId && item.planDigest === plan.digest && item.phaseId === phase.phaseId)
    .map(item => [item.scriptId, item])).values()];
  const pythonRuns = receipts.filter((receipt): receipt is AssessmentActionReceipt & { readonly action: { readonly parameters: { readonly scriptDigest: string } } } =>
    receipt.action.capabilityId === "python.run");
  const last = pythonRuns.filter(receipt => receipt.evidenceId !== null).at(-1);
  const result = last?.evidenceId ? store.listEvidence(run.missionId, run.runId).find(item => item.evidenceId === last.evidenceId && item.artifactKind === "python-result") : undefined;
  let feedback: FieldPythonState["feedback"] = null;
  if (last && result) {
    try {
      const actual = JSON.parse(result.rawContent) as { status?: unknown; exitCode?: unknown; stdout?: unknown; stderr?: unknown; egress?: unknown };
      feedback = { scriptDigest: last.action.parameters.scriptDigest, status: typeof actual.status === "string" ? actual.status : "unknown",
        exitCode: typeof actual.exitCode === "number" ? actual.exitCode : null,
        stdout: typeof actual.stdout === "string" ? actual.stdout.slice(0, FIELD_WEB_PYTHON_OUTPUT_CHARS) : "",
        stderr: typeof actual.stderr === "string" ? actual.stderr.slice(-FIELD_WEB_PYTHON_OUTPUT_CHARS) : "",
        ...(workerEgressFeedback(actual.egress) ? { egress: workerEgressFeedback(actual.egress)! } : {}) };
    } catch { /* An unreadable receipt is reported through its step record; no output is projected. */ }
  }
  let commands: FieldCommandHistory | undefined;
  if (phase.capabilities.includes("shell.run") && run.pinned.allowedCapabilities.includes("shell.run")) {
    const shellReceipts = receipts.filter((receipt): receipt is AssessmentActionReceipt & { readonly action: { readonly parameters: ShellParameters } } =>
      receipt.action.capabilityId === "shell.run");
    const results = new Map(store.listEvidence(run.missionId, run.runId).filter(item => item.artifactKind === "field-command-result")
      .map(item => [item.evidenceId, item] as const));
    const exitOf = (receipt: AssessmentActionReceipt & { readonly action: { readonly parameters: ShellParameters } }): number | null => {
      const record = receipt.evidenceId === null ? undefined : results.get(receipt.evidenceId);
      if (!record) return null;
      try { const value = JSON.parse(record.rawContent) as { exitCode?: unknown }; return typeof value.exitCode === "number" ? value.exitCode : null; } catch { return null; }
    };
    const withResult = shellReceipts.filter(receipt => receipt.evidenceId !== null && results.has(receipt.evidenceId));
    const lastReceipt = withResult.at(-1);
    const lastRecord = lastReceipt && lastReceipt.evidenceId !== null ? results.get(lastReceipt.evidenceId) : undefined;
    let last: FieldCommandFeedback | null = null;
    if (lastReceipt && lastRecord) {
      try {
        const actual = JSON.parse(lastRecord.rawContent) as { status?: unknown; exitCode?: unknown; stdout?: unknown; stderr?: unknown; egress?: unknown };
        last = { command: lastReceipt.action.parameters.command.slice(0, 400), status: typeof actual.status === "string" ? actual.status : "unknown",
          exitCode: typeof actual.exitCode === "number" ? actual.exitCode : null,
          stdout: typeof actual.stdout === "string" ? actual.stdout.slice(0, FIELD_WEB_COMMAND_OUTPUT_CHARS) : "",
          stderr: typeof actual.stderr === "string" ? actual.stderr.slice(-FIELD_WEB_COMMAND_ERROR_CHARS) : "",
          ...(workerEgressFeedback(actual.egress) ? { egress: workerEgressFeedback(actual.egress)! } : {}) };
      } catch { /* An unreadable result is reported through its step record; no output is projected. */ }
    }
    // The earlier lines, oldest first, most recent last.
    const previous = shellReceipts.filter(receipt => receipt !== lastReceipt).slice(-FIELD_WEB_COMMAND_HISTORY_ITEMS)
      .map(receipt => ({ command: receipt.action.parameters.command.slice(0, 200), status: receipt.status, exitCode: exitOf(receipt) }));
    commands = { last, previous };
  }
  return {
    workerEnvironmentDigest: environment,
    evidence: acquired.slice(-FIELD_WEB_PYTHON_EVIDENCE_ITEMS).map(item => {
      const acquisition = parseFieldWebAcquisition(JSON.parse(item.rawContent));
      return { evidenceId: item.evidenceId, contentHash: item.contentHash, path: acquisition.path, method: acquisition.method, status: acquisition.status };
    }),
    scripts: latest.slice(-FIELD_WEB_PYTHON_SCRIPT_ITEMS).map(item => ({ scriptId: item.scriptId, revision: item.revision, digest: item.digest,
      source: item.source.slice(0, FIELD_WEB_PYTHON_OUTPUT_CHARS), inputs: item.inputs, runs: pythonRuns.filter(receipt => receipt.action.parameters.scriptDigest === item.digest).length })),
    feedback,
    attemptedSources: latest.map(item => item.sourceDigest),
    ...(commands ? { commands } : {}),
  };
}

/** Build the next field web step request: bounded state, selected knowledge and
 * the latest acquisitions as untrusted evidence, inside the run's context budget. */
export function compileFieldStep(input: {
  readonly store: MonolithStore;
  readonly run: RunRecord;
  readonly engagement: EngagementRevision;
  readonly plan: AssessmentPlanRevision;
  readonly step: AssessmentStepRecord;
  readonly now: IsoTimestamp;
  /** The pinned worker qualified for network reach; the step then states the proxy rules to the model. */
  readonly network?: boolean;
  /** Prompt lines for the tools the pinned image holds; shown when Python is offered. */
  readonly tools?: readonly string[];
  /** The mission report the model wrote last; the next step continues from it (ADR 0091). */
  readonly report?: MissionReport;
}): { readonly request: HalDomainReasoningRequest; readonly provenance: Compiled["provenance"]; readonly usage: Compiled["usage"] } {
  const { store, run, engagement, plan, step, now, network, tools, report } = input;
  const scope = engagement.fieldScope;
  const phase = plan.phases.find(item => item.phaseId === step.phaseId);
  if (!scope || !phase) throw new Error("Field web step has no scope or phase.");
  const missionId = run.missionId;
  const engagementId = engagement.engagementId;
  const receipts = store.engagements.listActions(missionId, engagementId)
    .filter(receipt => receipt.action.runId === run.runId && receipt.action.planDigest === plan.digest);
  const phaseReceipts = receipts.filter(receipt => receipt.action.phaseId === phase.phaseId && isFieldReceipt(receipt));
  const previousSteps = store.engagements.listSteps(missionId, run.runId).filter(item => item.sequence < step.sequence);
  const concerns = store.engagements.listConcerns(missionId, engagementId);
  const evidenceById = new Map(store.listEvidence(missionId, run.runId).filter(isFieldWebEvidenceItem).map(item => [item.evidenceId, item] as const));
  const acquisitionOf = (receipt: AssessmentActionReceipt): FieldWebAcquisition | null => {
    const item = receipt.evidenceId === null ? undefined : evidenceById.get(receipt.evidenceId);
    return item ? parseFieldWebAcquisition(JSON.parse(item.rawContent)) : null;
  };
  const acquired = phaseReceipts.flatMap(receipt => receipt.status === "succeeded" && receipt.evidenceId !== null ? [evidenceById.get(receipt.evidenceId)] : [])
    .filter((item): item is NonNullable<typeof item> => item !== undefined);
  const offers = fieldWebOffers({ scope, entries: engagement.fixtures, phase, receipts: phaseReceipts,
    acquisitions: acquired.map(item => parseFieldWebAcquisition(JSON.parse(item.rawContent))) });
  const python = fieldPythonState({ store, engagement, run, plan, phase, receipts, acquired });
  // The shell choice exists only when the engagement, the phase and the run all admit it (ADR 0093).
  const shell = python !== null && phase.capabilities.includes("shell.run") && run.pinned.allowedCapabilities.includes("shell.run");
  // The request choices exist when the phase admits web.fetch (ADR 0095).
  const requests = phase.capabilities.includes("web.fetch") ? engagement.fixtures : [];
  const verified = fieldPhaseVerified(phase, receipts);
  const analysisSatisfied = fieldAnalysisSatisfied(receipts);
  // The compact variant drops older pins that no saved script reads and shortens
  // receipt text when the full surface would exceed the step budget. The menu is
  // built from the same surface the state carries, so every choice validates against it.
  const pythonFor = (compact: boolean): FieldPythonState | null => python && {
    workerEnvironmentDigest: python.workerEnvironmentDigest,
    evidence: compact ? python.evidence.filter((item, index) => index >= python.evidence.length - 4 || python.scripts.some(script => script.inputs.some(pin => pin.evidenceId === item.evidenceId))) : python.evidence,
    scripts: python.scripts.map(script => compact ? { ...script, source: script.source.slice(0, 256) } : script),
    feedback: python.feedback && (compact ? { ...python.feedback, stdout: python.feedback.stdout.slice(0, 256), stderr: python.feedback.stderr.slice(-256) } : python.feedback),
    attemptedSources: python.attemptedSources,
    ...(network && python ? { network: true } : {}),
    ...(tools && tools.length > 0 ? { tools } : {}),
    ...(python.commands ? { commands: python.commands.last && compact
      ? { ...python.commands, last: { ...python.commands.last, stdout: python.commands.last.stdout.slice(0, 600), stderr: python.commands.last.stderr.slice(-300) } }
      : python.commands } : {}),
  };
  const allRunEvidence = store.listEvidence(missionId, run.runId);
  const runReasoningRecords = store.listReasoningRecords(missionId, run.runId);
  const dependencySummary = runReasoningRecords.length > 0
    ? summarizeEvidenceDependencies({
        evidence: allRunEvidence.map(item => ({ evidenceId: item.evidenceId, contentHash: item.contentHash, sourceId: item.provenance.sourceId })),
        report: deriveEvidenceDependencies(missionId, runReasoningRecords),
        maxExamples: 4,
      })
    : undefined;
  const salCritique = critiqueFieldWebFindings({ evidence: allRunEvidence, report: report ?? null, now });
  const surfaceLedger = store.summarizeMissionSurface(missionId, 8);
  const stateFor = (surface: FieldPythonState | null, offerLimit: number) => JSON.stringify({
    requiredAnalysis: engagement.requiredAnalysis === true,
    analysisSatisfied,
    mode: "field-web",
    scope: { origins: scope.origins, excludePaths: scope.excludePaths, respectRobots: scope.respectRobots, depth: fieldWebDepth(scope) },
    scopeEntries: engagement.fixtures.map(fixture => ({ fixtureId: fixture.fixtureId, contentHash: fixture.contentHash })),
    offers: offers.slice(0, offerLimit),
    fetched: receipts.filter(isFieldReceipt).slice(-FIELD_WEB_STATE_FETCHED_ITEMS).map(receipt => {
      const acquisition = acquisitionOf(receipt);
      return { path: receipt.action.parameters.path, method: receipt.action.parameters.method, capabilityId: receipt.action.capabilityId,
        outcome: acquisition?.outcome ?? "unavailable", status: acquisition?.status ?? null, title: acquisition?.title?.slice(0, 80) ?? null,
        sensitive: acquisition?.sensitive ?? false, failedChecks: acquisition?.checks.filter(check => check.status === "fail").map(check => check.id) ?? [],
        evidenceId: receipt.evidenceId };
    }),
    previousSteps: previousSteps.slice(-5).map(item => ({ sequence: item.sequence, status: item.status, intent: item.intent, reason: item.reason?.slice(0, 300) ?? null })),
    raisedReviews: previousSteps.filter(item => item.intent === "seek-review").slice(-8).map(item => ({ sequence: item.sequence, status: item.status,
      rationale: item.rationale?.slice(0, 500) ?? "", concern: concerns.find(concern => concern.step === item.sequence && concern.kind === "review")?.state ?? "none" })),
    verified,
    attemptedSources: surface?.attemptedSources ?? [],
    ...(surfaceLedger.urls.total > 0 || surfaceLedger.forms.total > 0 || surfaceLedger.inputs.total > 0 || surfaceLedger.exclusions.length > 0
      ? { surfaceLedger: { urls: surfaceLedger.urls, forms: surfaceLedger.forms, inputs: surfaceLedger.inputs, apiEndpoints: surfaceLedger.apiEndpoints, totalRemaining: surfaceLedger.totalRemaining, exclusions: surfaceLedger.exclusions.slice(0, 8), nextUntested: surfaceLedger.nextUntested.slice(0, 6) } }
      : {}),
    ...(salCritique.observationsCount > 0
      ? { salCritique: { verdict: salCritique.verdict, unverifiedReportClaims: salCritique.unverifiedReportClaims.slice(0, 4), rejectedFalsePositives: salCritique.rejectedFalsePositives.slice(0, 4), untestedAttackSurface: salCritique.untestedAttackSurface.slice(0, 4), brierCalibrationProxy: salCritique.brierCalibrationProxy, bayesianBrierLoss: salCritique.bayesianBrierLoss } }
      : {}),
    ...(surface ? { python: surface } : {}),
    ...(report ? { report } : {}),
  });
  const source = createCatalogueKnowledgeSource({ listExtensions: () => store.listExtensions() });
  const checked = checkedReferences(source.selectReferences({ missionId, missionFamily: engagementMissionFamily(engagement),
    domainId: FIELD_WEB_ENGAGEMENT_DECLARATION.domainId, questionId: FIELD_WEB_QUESTION.questionId, consumer: "hal",
    objective: engagement.objective, questionDescription: phase.objective }));
  if (checked.drift) throw new Error("Knowledge reference drift detected; knowledge was withheld.");
  const observed = acquired.filter(item => parseFieldWebAcquisition(JSON.parse(item.rawContent)).outcome === "observed");
  const compile = (evidence: typeof observed, includeCognition = true): Compiled | null => {
    // The stored record keeps the whole derived text for scripts and commands; a step shows what its
    // context budget holds, newest view first, and marks the cut (ADR 0094).
    const stored = evidence.map(item => parseFieldWebAcquisition(JSON.parse(item.rawContent)));
    const textBudget = Math.max(0, Math.min(run.pinned.limits.hardLimit, run.pinned.limits.modelContextCapacity) - FIELD_WEB_VIEW_RESERVE_UNITS) * 4;
    const shares = fieldWebTextShares(stored.map(acquisition => new TextEncoder().encode(acquisition.text).length), textBudget);
    const views = evidence.map((item, index) => fieldWebEvidenceView(item, stored[index]!, shares[index]!));
    const ids=extractAdvisoryIds(`${engagement.objective} ${evidence.map(item=>item.rawContent).join(" ")}`);
    const advisories=publicAdvisoryReferences(store,ids);
    const topics=fieldMethodTopics(stored, engagement.objective);
    const cognitionRecords = includeCognition ? runReasoningRecords : [];
    const mathBudget = includeCognition && cognitionRecords.length > 0 ? Math.min(1200, Math.floor(run.pinned.limits.softBudget * 0.2)) : 0;
    const depBudget = includeCognition && dependencySummary ? Math.min(600, Math.floor(run.pinned.limits.softBudget * 0.1)) : 0;
    const compiled = compileContext({ missionId, runId: run.runId, domainDeclaration: FIELD_WEB_ENGAGEMENT_DECLARATION, question: FIELD_WEB_QUESTION,
      limits: run.pinned.limits, evidence: views, unsupportedRepresentations: [], reasoningRecords: cognitionRecords, knowledgeReferences: [...checked.documents,...advisories],
      knowledgeSourceNotes: checked.notes, knowledgeTopics: [
        ...(!checked.documents.some(reference => reference.referenceId === "knowledge-pack.odyssey-web-assessment#web-reconnaissance-method.md") ? ["method-assessment"] : []),
        ...topics.slice(0,1),
        ...(advisories.length?["method-cve-advisory"]:[]),
        ...topics.slice(1),
      ],
      allocations: { knowledge: ASSESSMENT_METHOD_UNITS, mathematical: mathBudget, informational: 0, historical: 0, dependencies: depBudget },
      ...(includeCognition && dependencySummary ? { dependencySummary } : {}),
      consumer: "hal", missionFamily: engagementMissionFamily(engagement),
      assessmentObjective: engagement.objective, attemptId: "step-" + step.sequence, compiledAt: now });
    return compiled.ok ? compiled : null;
  };
  const requestFor = (compiled: Compiled, compact: boolean, offerLimit: number): HalDomainReasoningRequest => {
    const observations=compiled.request.untrustedEvidence.map(item=>parseFieldWebAcquisition(JSON.parse(item.rawContent)));
    const surface = pythonFor(compact);
    const menu = fieldMenu({ runId: run.runId, offers: offers.slice(0, offerLimit), python: surface, verified, requiredAnalysis: engagement.requiredAnalysis === true, analysisSatisfied, shell, requests });
    const rules=[...compiled.request.trustedFraming];
    if(compiled.request.knowledgeReferences?.some(ref=>ref.extensionId==="knowledge-pack.odyssey-public-advisory-cache")){
      rules.push("Use the cached public advisory as reference data: mention its CVE ID and stated fix or affected-range fact when available. Record target applicability as unknown without matching inventory and patch evidence.");
    }
    if (observations.some(item=>item.status===401 || item.status===403 || item.checks.some(check=>check.id==="authentication-challenge" && check.status!=="pass"))) {
      rules.push("Account for the observed authentication challenge or access denial in your rationale even if continuing. The response alone does not establish protected data access or an authorization bypass.");
    }
    if (observations.some(item=>item.checks.some(check=>check.id==="version-disclosure" && check.status!=="pass"))) {
      rules.push("Account for the observed product or version information in your rationale. CVE applicability remains unknown until matching installed build and advisory or patch evidence are available.");
    }
    return {
    mode: "domain-reasoning", missionId, runId: run.runId,
    domainId: run.pinned.domainId, domainRevision: run.pinned.domainRevision, dcsVersion: run.pinned.dcsVersion, questionId: run.pinned.questionId,
    assessmentStep: { step: step.sequence, phaseId: phase.phaseId, state: stateFor(surface, offerLimit), menu },
    trustedFraming: { objective: engagement.objective, domainId: run.pinned.domainId, domainRevision: run.pinned.domainRevision,
      dcsVersion: run.pinned.dcsVersion, questionId: run.pinned.questionId, questionDescription: phase.objective,
      nonGoals: compiled.request.domain.nonGoals, allowedLabels: null, requiredEvidenceRoles: ["response"],
      rulesSummary: rules, dataBoundaryNotice: FIELD_WEB_DATA_BOUNDARY_NOTICE },
    untrustedEvidence: compiled.request.untrustedEvidence.map(item => ({ ...item, basis: "observed" as const })),
    omissions: compiled.request.omissions,
    // AE-35 selected the approved method references and cognition records for this step;
    // forward them into the model request so HAL actually receives math, dependency & SAL signals.
    knowledgeReferences: compiled.request.knowledgeReferences ?? [],
    ...(compiled.request.reasoningResults?.length ? { reasoningResults: compiled.request.reasoningResults } : {}),
    ...(compiled.request.dependencySummary ? { dependencySummary: compiled.request.dependencySummary } : {}),
    // The menu is the whole action surface: only capabilities with an offered choice are allowed.
    allowedCapabilities: [...new Set(menu.choices.map(choice => choice.capabilityId))].sort(),
    };
  };
  // Widest surface first; a narrow menu keeps the leading offers when the step budget cannot hold all of them (ADR 0090).
  const fits = ([compiled, compact, offerLimit]: readonly [Compiled | null, boolean, number]) => {
    if (!compiled || compiled.metrics.requiredContextBlocked) return false;
    return estimateStructuredUnits(buildAssessmentMenuMessages(requestFor(compiled, compact, offerLimit))) <= Math.min(run.pinned.limits.hardLimit, run.pinned.limits.modelContextCapacity);
  };
  const latest = compile(observed.slice(-FIELD_WEB_STEP_EVIDENCE_ITEMS), true);
  const single = compile(observed.slice(-1), true);
  const singleCompact = compile(observed.slice(-1), false);
  const chosen = ([[latest, false, offers.length], [latest, true, offers.length], [latest, false, FIELD_WEB_NARROW_OFFERS], [single, false, offers.length],
    [single, true, offers.length], [single, true, FIELD_WEB_NARROW_OFFERS], [singleCompact, true, FIELD_WEB_NARROW_OFFERS]] as const).find(fits);
  if (!chosen?.[0]) throw new Error("Field web step context exceeds the run budget.");
  return { request: requestFor(chosen[0], chosen[1], chosen[2]), provenance: chosen[0].provenance, usage: chosen[0].usage };
}
