import {WorkflowProposalDesk,pinnedWorkflowKnowledge,validateSkillPins,type SkillPin} from "../harness/workflow-proposals.ts";
import { teamCommand } from "./team.ts";
import { hasOfflineAssessmentOptions, isOfflineAssessmentCommand, runOfflineAssessmentCommand } from "./offline-assessment.ts";
import { hasQualificationOptions, isQualificationCommand, runQualificationCommand } from "./assessment-qualification.ts";
import { runEngagementDemo } from "./engagement.ts";
import { EngagementDesk, FIELD_WEB_ENGAGEMENT_ID, type ConfiguredFieldProvider } from "../harness/engagement-desk.ts";
import { fileFieldOriginalStore } from "../execution/field-web-originals.ts";
import type { ProfileGovernanceKind } from "../contracts/assessment-profile.ts";
import {utilityCapability,type UtilityDesk} from "../mcp/utilities.ts";
import {OperationalTools,operationalProviderProfile,publicAdvisoryPolicy,verifyDetectionCases,operationalCapabilityReport} from "../mcp/operational-tools.ts";
import {DockerPythonWorker,type PythonWorker} from "../execution/python-worker.ts";
import {reviewedToolWorker} from "../execution/tool-registry.ts";
import {PUBLIC_ADVISORY_CAPABILITY,CHAT_ADVISORY_CAPABILITY} from "../chandra/policy.ts";
import {lookupPublicAdvisory,advisoryIdPattern,type AdvisorySource} from "../knowledge/public-advisories.ts";
import {strictJson} from "../extensions/defensive-import.ts";
import {Caveman} from "../mcp/caveman.ts";
import {McpDesk} from "../mcp/desk.ts";
import {OperationalMcpRegistry} from "../mcp/operational-registry.ts";
import {homedir} from "node:os";
import {ConnectionDesk,type ProviderBinding} from "./connections.ts";
import { writeFileSync, readFileSync } from "node:fs";
import { readWebSettings, loadWebSettings, resolveFixtureDirectory, startOdysseyWeb, type WebSettings, type WebSettingsStore } from "../web/index.ts";
import { mkdirSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { aggregateUsageRecords, ConversationMemoryDistiller, parseContextBudgetConfiguration } from "../ae35/index.ts";
import {
  ChandraSupervisor,
  M0_DEFAULT_LIMITS,
  SAL_REVIEW_CAPABILITY,
  SAL_POST_REVIEW_CAPABILITY,
  createDefaultM0Policy,
  createM1ProviderPolicy,
} from "../chandra/index.ts";
import type {
  ContextBudgetConfiguration,
  ContextCustomization,
  ContextLimits,
  ContextProfileId,
  ConsumerContextConfig,
  HalProtocol,
  Sha256Digest,
  PlannedArtifactRef,
} from "../contracts/index.ts";
import { MISSION_FAMILIES, type MissionFamily } from "../contracts/index.ts";
import { DEFAULT_FIELD_DEPTH, FIELD_WEB_DEPTHS, FIELD_WEB_MAX_ACTIONS, normalizeFieldWebOrigin, type FieldDepth } from "../contracts/field-web.ts";
import { createDefaultDomainRegistry, createReasoningRegistry, StaticDomainRegistry } from "../discovery/index.ts";
import {
  buildEffectiveProviderSnapshot,
  extractProviderHost,
  listAvailableProfiles,
  listProviderModels,
  loadHalConfigFile,
  resolveProviderProfile,
  type EffectiveProviderSettingsSnapshot,
  type HalConfigFile,
  type HalRuntime,
  type HalTransport,
  type ProviderProfile,
} from "../hal/index.ts";
import {
  OdysseyHarness,
  createGatedHalTransport,
  createProviderHalRuntime,
  type CalculationRequest,
  type RunExecutionOutcome,
} from "../harness/index.ts";
import { MonolithStore } from "../monolith/index.ts";
import { createAdapterSalCritic, SalReviewQueueWorker, type SalCritic } from "../sal/index.ts";
import { MCP_INFORMATIONAL_CAPABILITY } from "../chandra/policy.ts";
import { createCatalogueKnowledgeSource, type CatalogueKnowledgeSource } from "../knowledge/catalogue-source.ts";
import { createMcpInformationalSource, type InformationalResponseSource } from "../knowledge/informational-source.ts";
import { resolveExtensionSourceRoots } from "../extensions/catalogue.ts";
import { serveOdysseyMcpStdio } from "../mcp/odyssey-server.ts";
import { ensureDockerRunning } from "../execution/docker-autostart.ts";
import {
  connectClients,
  disconnectClients,
  discoverConnectClients,
  formatConnectStatus,
  resolveOdysseyMcpLaunch,
} from "./connect.ts";
import { maybeCheckForUpdatesOnStartup, runUpdate } from "./update.ts";
import { ODYSSEY_VERSION } from "../extensions/verify.ts";
import { createInformationalMcpClient, resolveInformationalMcp } from "./informational.ts";
import { runAddonsCommand } from "./addons.ts";
import { readInvestigationInput } from "./investigate.ts";
import { CALCULATE_USAGE, parseCalculationRequests, runCalculateCommand } from "./calculate.ts";
import { scienceCommand } from "./science.ts";
import { EVALUATE_USAGE, runEvaluateCommand } from "./evaluate.ts";
import { runDoctorCommand, runSetupCommand } from "./setup.ts";
import { probeHostServices, resolveHostProbePaths, runHostCommand, type HostCommandRunner, type HostOllamaModel } from "./host-inventory.ts";
import { readBoundedResponseText } from "../hal/provider/transport.ts";
import { ACTIVE_DATABASE_FILENAME, defaultDatabasePath, LEGACY_DATABASE_FILENAME, prepareDefaultDatabase } from "./database.ts";
import {
  buildMissionGraph,
  buildRunSummary,
  formatMissionGraph,
  formatRunSummary,
  summaryInputFromInspection,
  summaryInputFromOutcome,
} from "../views/index.ts";
import type { MissionGraphRunInput } from "../views/index.ts";
import {
  formatCancelOutcome,
  formatChatTurnFooter,
  formatConversationHistory,
  formatConversationList,
  formatConversationOutcome,
  formatDomains,
  formatHalProfilesView,
  formatHalTestOutcome,
  formatInspectionView,
  formatMissions,
  formatModelsOutcome,
  formatRunOutcome,
  formatUsageReport,
} from "./format.ts";

export interface CliIo {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  readonly writeRaw?: (text: string) => void;
}

export interface CliRuntimeDeps {
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Injected raw transport for offline tests. Still gated by CHANDRA. */
  readonly transport?: HalTransport;
  /** Injected fetch for the live-fetch transport (tests pass a tripwire). */
  readonly fetchImpl?: typeof fetch;
  /** Injected fetch for informational MCP servers (tests pass the in-process fixture). */
  readonly mcpFetchImpl?: typeof fetch;
  readonly now?: () => string;
  readonly sleep?: (ms: number) => Promise<void>;
  /** Injected fixed-argv runner for `odyssey doctor --probe-host` (tests never spawn). */
  readonly hostCommand?: HostCommandRunner;
  readonly chatWorker?: (image:Sha256Digest)=>Promise<PythonWorker>;
  readonly discoverChatWorker?: ()=>Promise<PythonWorker|undefined>;
  readonly advisoryFetchImpl?:typeof fetch;
}

/**
 * Single place that maps CLI runtime deps onto a CHANDRA-gated transport.
 * Every provider command must build its transport here.
 */
function buildGatedTransport(
  supervisor: ChandraSupervisor,
  deps?: CliRuntimeDeps,
): HalTransport {
  return createGatedHalTransport({
    supervisor,
    ...(deps?.transport !== undefined ? { transport: deps.transport } : {}),
    ...(deps?.fetchImpl !== undefined ? { fetchImpl: deps.fetchImpl } : {}),
    ...(deps?.now !== undefined ? { now: deps.now } : {}),
  });
}

/** Model names of the loopback Ollama server for `odyssey doctor --probe-host`, read through the
 * CHANDRA-gated transport like every other provider request. No prompt is sent. */
async function listHostOllamaModels(deps?: CliRuntimeDeps): Promise<readonly HostOllamaModel[]> {
  const missionId = "doctor";
  const policy = createM1ProviderPolicy({
    missionId,
    allowedFixtureRoots: [resolve("fixtures")],
    allowedProviderHosts: ["127.0.0.1:11434"],
    allowedDataClasses: ["operator-conversation"],
  });
  const transport = buildGatedTransport(new ChandraSupervisor(policy), deps);
  const result = await transport({
    url: "http://127.0.0.1:11434/api/tags", method: "GET", headers: {}, body: null, timeoutMs: 10000,
    metadata: { missionId, runId: null, conversationId: null, dataClass: "operator-conversation", model: "inventory", operation: "host-inventory-ollama" },
  });
  if (!result.ok || result.response.status !== 200) throw new Error("Ollama inventory unavailable.");
  const inventory = JSON.parse(await readBoundedResponseText(result.response, 128 * 1024)) as { models?: unknown };
  if (!Array.isArray(inventory.models)) return [];
  return inventory.models.flatMap((item) => {
    if (typeof item !== "object" || item === null) return [];
    const entry = item as Record<string, unknown>;
    return typeof entry.name === "string" && entry.name !== ""
      ? [{ name: entry.name, sizeBytes: typeof entry.size === "number" && Number.isSafeInteger(entry.size) && entry.size > 0 ? entry.size : null }]
      : [];
  });
}

/** The HAL profile the operator configured. A field survey without an installed local model sends derived,
 * redacted target observations to it (ADR 0085); CHANDRA authorizes exactly that host at every dispatch. */
function configuredFieldProvider(parsed: ParsedArgs, deps?: CliRuntimeDeps): ConfiguredFieldProvider {
  let profile: ProviderProfile;
  try {
    const selection = resolveCliHalSelection(parsed, "provider-required");
    if (selection.mode !== "provider") throw new Error("No HAL provider profile selected.");
    profile = selection.profile;
  } catch (error) {
    throw new Error(`${error instanceof Error ? error.message : String(error)} A field web assessment reasons on that profile, or on an installed --local-model.`);
  }
  return { profile, env: deps?.env ?? process.env, ...(deps?.transport ? { transport: deps.transport } : {}) };
}

/** Concise operator view of a finished (or suspended/failed) run. */
function formatRunOutcomeSummary(
  outcome: RunExecutionOutcome,
  store: MonolithStore,
  registry: StaticDomainRegistry,
): string {
  const persisted =
    outcome.run === null ? null : store.getRunInspectionView(outcome.missionId, outcome.run.runId);
  const domainId = outcome.run?.pinned.domainId ?? null;
  return formatRunSummary(
    buildRunSummary(
      summaryInputFromOutcome(outcome, persisted),
      domainId === null ? null : registry.get(domainId),
    ),
  );
}

export interface CliExecutionResult {
  readonly exitCode: number;
}

const DEFAULT_HAL_CONFIG_PATH = ".odyssey/hal.json";

const USAGE_TEXT = `ODYSSEY — Independent Cybersecurity Intelligence Harness (local CLI)

Usage:
  odyssey domains [--json]
  odyssey run --mission <id> --domain <domainId> [--question <id>] [options] [--verbose] [--json]
  odyssey resume --db <path> --mission <id> --run <runId> [options] [--verbose] [--json]
  odyssey inspect --db <path> --mission <id> --run <runId> [--verbose] [--json]
  odyssey graph --db <path> --mission <id> [--json]
  odyssey serve --db <path> [--port <n>] [--allow-root <dir>] [provider flags] [--sal] [--chat-tools] [--chat-worker-image <sha256>] [--online-advisories] [--no-docker] [--no-update-check] [--chat-tool-steps <1-8>]
  odyssey mcp-server [--db <path>] [--enable-worker] [--online-advisories] [--no-docker]
  odyssey connect [claude|claude-desktop|codex|gemini|cursor|antigravity|opencode|all|status] [--offline] [--no-worker] [--no-advisories] [--db <path>] [--json]
  odyssey disconnect [clients...|all] [--json]
  odyssey update [--check] [--repo <url>] [--ref <branch>] [--skip-worker] [--json]
  odyssey cancel --db <path> --mission <id> --run <runId> [--reason <text>] [--json]
  odyssey missions --db <path> [--json]
  odyssey engagement preflight --scope-file <path> [--json]
  odyssey engagement qualify --scope-file <path> --scope-digest <sha256> --operator <name> --confirm-scope [--db <path>]
  odyssey engagement qualification-status --qualification <id> [--db <path>]
  odyssey engagement revoke-qualification --qualification <id> --receipt-digest <sha256> --operator <name> [--db <path>]
  odyssey engagement offline-admit --db <path> --qualification <id> --receipt-digest <sha256> --operator <id> --reviewer <id> --authorization-file <path> --confirm-admission
  odyssey engagement offline-import --db <path> --qualification <id> --admission-digest <sha256> --operator <id> --artifact <id> --artifact-file <path>
  odyssey engagement offline-assess --db <path> --qualification <id> --admission-digest <sha256> --operator <id>
  odyssey engagement offline-status --db <path> --qualification <id> --operator <id>
  odyssey engagement offline-model-protocol
  odyssey engagement offline-lab-plan --lab-spec-file <file> --lab-spec-file-digest <sha256>
  odyssey engagement offline-lab-acquire|offline-model-review|offline-model-run|offline-tool-qualify|offline-tool-review|offline-autonomous (see docs/milestones/ENG-10-14.md)
  odyssey engagement offline-tool-verify --db <path> --qualification <id> --admission-digest <sha256> --result-digest <sha256> --operator <id> --worker-image <sha256> [--tool-kind python|command|mcp] --confirm-offline-tool
  odyssey engagement offline-benchmark [--json]
  odyssey engagement offline-readiness --db <path> --qualification <id> --operator <id> [--review-file <path> --review-file-digest <sha256>]
  odyssey engagement offline-forecast|offline-recover-read|offline-review|offline-report|offline-retest|offline-purge|offline-retention-sweep|offline-recover-tool (see docs/milestones/ENG-09.md)
  odyssey engagement demo --db <path> --mission <newId> --operator <name> --confirm-lab [--worker-image <sha256>] [--local-model <id>] [--web-lab] [--terminal-lab] [--cognitive-lab] [--mcp-lab] [--account-lab|--control-lab] [--kind <governance>] [--local-reviewer <id>] [--json]
  odyssey engagement create --db <path> --mission <newId> --operator <name> --confirm-lab [--worker-image <sha256>] [--local-model <id>] [--web-lab] [--terminal-lab] [--cognitive-lab] [--mcp-lab] [--account-lab|--control-lab] [--kind <governance>] [--local-reviewer <id>] [--automation action|phase]
  odyssey engagement start --db <path> <origin>[,<origin>...] [--depth read-only|active|full] [--mission <newId>] [--objective <text>] [--local-model <id> | --hal-profile <id>] [--require-analysis] [--exclude-path <path>]... [--ignore-robots] [--max-actions <n>]
  (naming the origin starts the survey at once on the configured model; later commands take --engagement field)
  odyssey engagement advance|pause|resume|stop --mission <id> --engagement <id> [--operator <name>]
  odyssey engagement approve --mission <id> --engagement <id> --concern <id> --operator <name>
  odyssey engagement status --db <path> --mission <id> --engagement <id> [--json]
  odyssey engagement report --db <path> --mission <id> --engagement <id> [--report-digest <sha256>]
  (field web engagements use --engagement field; their report is projected from the evidence on every call)
  odyssey engagement revoke-tool --db <path> --mission <id> --engagement <id> --operator <name> --tool-digest <sha256>
  odyssey engagement recover-account --db <path> --mission <id> --engagement <id> --operator <name>
  odyssey engagement review-report --db <path> --mission <id> --engagement <id> --operator <name> --report-digest <sha256>
  odyssey engagement verify-report --db <path> --mission <id> --engagement field --operator <name> --report-digest <sha256> --confirm-verify
  (reconciles the stored field report totals inside the reviewed local Docker worker; no target request is made)
  odyssey engagement revoke-account --db <path> --mission <id> --engagement <id> --operator <name> --grant-digest <sha256>
  odyssey engagement remediate --db <path> --mission <id> --engagement <id> --operator <name> --report-digest <sha256> --owner <identity> --mitigation <text> [--due-date YYYY-MM-DD]
  odyssey engagement retest --db <path> --mission <id> --engagement <originalId> --operator <name> --remediation <id> --confirm-lab [--automation action|phase] [--variant initial|remediated]
  Account governance: penetration-testing, bug-bounty, red-teaming.
  Control governance: penetration-testing, blue-teaming, purple-teaming.
  odyssey chat --message <text> [--mission <id>] [--conversation <id>] [options]
  odyssey chat --investigate <operation> --records <file.json> [--mission <id>] [--json]
  odyssey chat --message <text> --hal-profile local-openai --chat-tools [--chat-worker-image <sha256>] [--online-advisories] [--chat-tool-steps <1-8>]
  odyssey intelligence --cve <CVE-ID> [--source nvd|osv] [--online-advisories] [--db <path>]
  odyssey intelligence --detection-file <file.json> [--json]
  odyssey chat --list [--mission <id>] [--db <path>] [--json]
  odyssey chat --show <conversationId> [--mission <id>] [--db <path>] [--json]
  odyssey hal [status|profiles|test] [options]
  odyssey calculate list [--mission <id>] | run --mission <id> --algorithm <id>[@<version>] --input <json>|@<file> [options]
  odyssey evaluate run --dataset <file> [options] | show --report <file> | list [--out <dir>]
  odyssey models --hal-profile <id> [options]
  odyssey usage --db <path> [--mission <id>] [--run <runId>] [--conversation <id>] [--json]
  odyssey converse --mission <id> --message <text> [--json]
  odyssey setup [--runtime-dir <dir>] [--enable-knowledge | --select-knowledge <id>] [--enable-mcp <id>]
               [--hal-profile <id> | --provider-model <id> --provider-base-url <url> --provider-protocol <p> --provider-api-key-env <ENV>]
               [--provider-context-window <tokens>] [--context-profile <id>] [--hal-context-profile <id>] [--sal-context-profile <id>]
               [--remote-pin <pin.json> --mission <id>] [--json]        (offline, idempotent; existing config is never overwritten)
  odyssey team keygen <new-private-key> | init <new-directory> <policy.json>
  odyssey team sign <private-key> <draft.json> | submit <directory> <packet.json>
  odyssey doctor [--runtime-dir <dir>] [--json] [--probe-host]
      Lists (never runs) the security tools on the PATH. --probe-host additionally asks the
      host Python, the local Docker daemon and the loopback Ollama server to identify themselves.
  odyssey addons list|inspect <id>|verify [id]|install <id>|update <id>|enable <id>|disable <id>|remove <id> [--json]
  odyssey addons review <id> --decision approved|rejected --reviewer <name> --summary <text> [--limitation <text>] [--db <path>] [--json]
  odyssey skills preview|import <file.md> --name <slug> --domain <id> [--digest <preview-digest>] [--db <path>]
  odyssey mcp preview|import <file.json> --name <entry> [--uri <public-uri>] [--digest <preview-digest>] [--db <path>]
  odyssey mcp status [--db <path>] [--json]
  odyssey skills install <id>        (reviewed Markdown reference; never executed)
  odyssey plugins install <id>       (metadata + bounded interface; no third-party code runs)
  odyssey mcp install <id>|inspect <id>|list|fixture [--port <n> --duration <ms>]|read <id> --uri <uri> --mission <id>
  odyssey knowledge list|coverage|inspect <id>|sync|sync-remote --pin <pin.json> --mission <id> [--allow-downgrade] [--db <path>] [--json]

Run / Resume options:
  --db <path>                  SQLite database path (default: .odyssey/odyssey-v7.sqlite)
  --mission <id>               Mission identifier (required for run/resume/inspect/cancel/graph)
  --objective <text>           Mission objective
  --family <red-teaming|penetration-testing|blue-teaming|purple-teaming>
                               Mission family (optional; omitted leaves the mission unspecified)
  --domain <id>                DISCOVERY domain ID (e.g. cve-research-applicability)
  --revision <rev>             Pinned domain revision (default: registered revision)
  --dcs <ver>                  Pinned DCS version (default: registered DCS version)
  --question <id>              Pinned question ID (default: first implemented question)
  --allow-root <dir>           Allowlisted local fixture root (repeatable; default: fixtures)
  --artifact <spec>            Artifact spec "<kind>:<path>" or "<kind>:<path>:<mediaType>" (repeatable)
  --fixture-dir <dir>          Directory of local fixtures (filenames mapped to artifact kinds; read via CHANDRA)
  --soft-budget <n>            Context soft budget units (default: ${M0_DEFAULT_LIMITS.softBudget})
  --hard-limit <n>             Context hard limit units (default: ${M0_DEFAULT_LIMITS.hardLimit})
  --model-capacity <n>         Model context capacity units (default: ${M0_DEFAULT_LIMITS.modelContextCapacity})
  --run-id <id>                Explicit run identifier
  --parent-run <id>            Link as reassessment of a terminal run in the same mission
  --sal-post                   Include independent SAL and allow one additional review for gaps or disagreement
  --sal                        Opt in to an independent SAL review of the evidence before HAL drafts a claim
                               (pinned per run; needs a real model profile, otherwise recorded as unavailable)

  --with-dependencies          Enable the reviewed dependencies of a knowledge pack with addons enable
  --knowledge                  Opt in to reviewed reference knowledge in the HAL and SAL contexts (enabled, compatible,
                                approved skills/packs only; AE-35 budgets it; reference data, never instructions)
  --mcp <extensionId>          Opt in to one installed, enabled informational MCP server for this mission
                                (pins mcp.informational + exact-host informational egress; resources/read only)

Context budget options (run, resume, serve; M3.2B-3):
  --context-profile <id>       Context budget profile for HAL and SAL: economy | balanced | research | deep-review | custom
  --hal-context-profile <id>   Context profile for HAL only (overrides --context-profile for HAL)
  --sal-context-profile <id>   Context profile for SAL only (overrides --context-profile for SAL)
  --context-custom <json>      Custom allocation overrides, e.g. '{"knowledge":24000}' (keys: knowledge, mathematical,
                                informational, historical, dependencies, softBudget, hardLimit, contextCapacity)
  --provider-context-window <n>  Operator-verified model context window in tokens ("unknown" = explicit fallback);
                                never inferred by ODYSSEY; unknown windows use a documented conservative fallback
  --explicit-reference <id>    Force-include an approved reference, e.g. "skill.<id>#<path>" (repeatable; still budgeted)

Evaluation options (evaluate; M3.2B-3; offline and mock-backed by default):
${EVALUATE_USAGE}

Mathematical calculation options (run, resume; M3.2B-3):
  --calculate <json>            Registered calculation(s) to compute for the run and supply to HAL and SAL as
                                validated data, e.g. '{"algorithmId":"odyssey.information.frequency-distribution",
                                "input":[...]}' or an array of such objects (at most 16); statistical
                                operations also need "parameterSource": {"kind":"operator-supplied","source":...}

${CALCULATE_USAGE}

Installation options (setup; M3.2B-3; every step is optional and offline unless --remote-pin is given):
  --runtime-dir <dir>          Runtime directory for the database and configuration files (default: directory of --db)
  --enable-knowledge           Activate every approved built-in skill and knowledge pack
  --select-knowledge <id>             Select one reviewed skill or pack to install and activate with its dependencies (repeatable)
  --enable-mcp <id>            Activate an approved informational MCP server (each run still needs --mcp <id> and egress policy)
  --hal-profile <id>           Create hal.json with a built-in provider profile as default (zai-coding, zai-coding-anthropic,
                                openai, local-openai); never overwrites an existing file
  --provider-model <id>        Custom provider profile written to hal.json; also needs --provider-base-url and --provider-protocol
  --provider-base-url <url>    Custom provider API base URL
  --provider-protocol <p>      openai-compatible | anthropic
  --provider-api-key-env <ENV> Environment variable name holding the credential (never the key itself)
  --provider-label <text>      Label of the custom profile
  --provider-context-window <n>  Operator-declared context window of the provider profile (never inferred)
  --context-profile <id>       Context profile for HAL and SAL in the workstation (economy, balanced, research, deep-review)
  --hal-context-profile <id>   Context profile for HAL only (overrides --context-profile for HAL)
  --sal-context-profile <id>   Context profile for SAL only (overrides --context-profile for SAL)
  --remote-pin <pin.json>      One explicitly pinned remote informational package (needs --mission; lands disabled, pending review)
  --mission <id>               Existing mission whose policy authorizes the remote synchronization

M1 Opt-In HAL Provider options (run, resume, chat, hal, models):
  --hal-profile <id>           Provider profile ("mock", "zai-coding", "zai-coding-anthropic", "openai", "local-openai", or custom)
  --hal-config <path>          Non-secret HAL profile config JSON (default if present: ${DEFAULT_HAL_CONFIG_PATH})
  --model <id>                 Override model ID (e.g. glm-5.4, gpt-4.1-mini)
  --base-url <url>             Override API base URL (e.g. https://api.z.ai/api/coding/paas/v4)
  --protocol <proto>           Wire protocol: openai-compatible | anthropic
  --api-key-env <ENV>          Environment variable name holding the API key (never pass raw keys)
  --allow-host <host>          Explicitly restrict CHANDRA provider host allowlist (repeatable)
  --max-tokens <n>             Max output tokens requested from provider
  --temperature <n>            Sampling temperature (>= 0)
  --reasoning-effort <level>   Optional provider reasoning_effort parameter
  --thinking-enabled           Include thinking: { type: "enabled" } in provider request body

Chat options:
  --conversation <id>          Resume an existing persisted conversation
  --title <text>               Conversation title when creating a new conversation
  --run <runId>                Link conversation to a run in the same mission (injects read-only run summary)
  --no-stream                  Disable incremental stdout streaming for chat replies

General options:
  --json                       Emit structured JSON output
  --verbose                    Show full technical detail (IDs, hashes, locators, limits, audit) for run/resume/inspect
  --version                    Show the Odyssey product version
  --help                       Show this help text

Exit codes:
  0  Completed / succeeded (including accepted cancel requests)
  2  Suspended (resumable checkpoint persisted, e.g. context hard limit reached)
  1  Failed / cancelled run / rejected cancel / invalid arguments
`;

export interface ParsedArgs {
  readonly command: string | null;
  readonly subcommand: string | null;
  /** Single optional positional operand after a subcommand (e.g. the extension id in `addons install <id>`). */
  readonly operand: string | null;
  /** Positional arguments for commands that accept a list of targets (e.g. `connect claude codex`). */
  readonly positionals?: readonly string[];
  readonly flags: ReadonlyMap<string, readonly string[]>;
  readonly booleans: ReadonlySet<string>;
}

/** Commands whose second positional token selects a subcommand. */
const SUBCOMMAND_COMMANDS = new Set([
  "engagement",
  "hal",
  "addons",
  "mcp",
  "knowledge",
  "skills",
  "plugins",
  "calculate",
  "evaluate",
]);

const BOOLEAN_FLAGS = new Set([
  "help",
  "version",
  "chat-tools",
  "online-advisories",
  "enable-worker",
  "no-docker",
  "no-update-check",
  "check",
  "skip-worker",
  "offline",
  "no-worker",
  "no-advisories",
  "status",
  "json",
  "probe-host",
  "verbose",
  "sal",
  "sal-post",
  "list",
  "no-stream",
  "thinking-enabled",
  "knowledge",
  "enable-knowledge",
  "with-dependencies",
  "allow-downgrade",
  "all",
  "confirm-provider-calls",
  "confirm-lab",
  "confirm-verify",
  "require-analysis",
  "ignore-robots",
  "confirm-scope",
  "confirm-admission",
  "confirm-review",
  "confirm-retest",
  "confirm-purge",
  "confirm-offline-tool",
  "confirm-model-route",
  "confirm-lab-acquisition",
  "confirm-model-run",
  "confirm-model-recovery",
  "confirm-tool-route",
  "confirm-autonomous",
  "web-lab",
  "terminal-lab",
  "cognitive-lab",
  "mcp-lab",
  "account-lab",
  "control-lab",
]);

function parseArgv(argv: readonly string[]): ParsedArgs {
  const command = argv.length > 0 && !argv[0]!.startsWith("-") ? argv[0]! : null;
  let start = command === null ? 0 : 1;
  let subcommand: string | null = null;
  let operand: string | null = null;
  if (
    command !== null &&
    SUBCOMMAND_COMMANDS.has(command) &&
    argv.length > 1 &&
    !argv[1]!.startsWith("-")
  ) {
    subcommand = argv[1]!;
    start = 2;
    if (argv.length > 2 && !argv[2]!.startsWith("-")) {
      operand = argv[2]!;
      start = 3;
    }
  }

  const flags = new Map<string, string[]>();
  const booleans = new Set<string>();
  const positionals: string[] = [];
  const allowPositionals = command === "connect" || command === "disconnect";

  for (let i = start; i < argv.length; i += 1) {
    const token = argv[i]!;
    if (token === "--help" || token === "-h") {
      booleans.add("help");
      continue;
    }
    if (token.startsWith("--")) {
      const name = token.slice(2);
      if (BOOLEAN_FLAGS.has(name)) {
        booleans.add(name);
        continue;
      }
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) {
        throw new Error(`Flag "--${name}" requires a value.`);
      }
      const existing = flags.get(name) ?? [];
      existing.push(next);
      flags.set(name, existing);
      i += 1;
      continue;
    }
    if (allowPositionals) {
      positionals.push(token);
      continue;
    }
    throw new Error(`Unexpected positional argument "${token}".`);
  }

  return {
    command,
    subcommand,
    operand,
    ...(positionals.length > 0 ? { positionals } : {}),
    flags,
    booleans,
  };
}

function getOne(parsed: ParsedArgs, name: string): string | undefined {
  const vals = parsed.flags.get(name);
  return vals && vals.length > 0 ? vals[vals.length - 1] : undefined;
}

function getAll(parsed: ParsedArgs, name: string): readonly string[] {
  return parsed.flags.get(name) ?? [];
}

function parsePositiveInt(raw: string | undefined, flagName: string): number | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new Error(`Flag "--${flagName}" must be a positive integer (received "${raw}").`);
  }
  return n;
}

function parseNonNegativeNumber(
  raw: string | undefined,
  flagName: string,
): number | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) {
    throw new Error(`Flag "--${flagName}" must be a non-negative number (received "${raw}").`);
  }
  return n;
}

function parseProtocolFlag(raw: string | undefined): HalProtocol | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (raw === "openai-compatible" || raw === "anthropic") {
    return raw;
  }
  throw new Error(
    `Flag "--protocol" must be "openai-compatible" or "anthropic" (received "${raw}").`,
  );
}

interface LoadedHalConfig {
  readonly configPath: string | null;
  readonly config: HalConfigFile | null;
}

function loadOptionalHalConfig(explicitPath: string | undefined): LoadedHalConfig {
  if (explicitPath !== undefined) {
    const resolved = resolve(explicitPath);
    return {
      configPath: resolved,
      config: loadHalConfigFile(resolved),
    };
  }
  const defaultResolved = resolve(DEFAULT_HAL_CONFIG_PATH);
  try {
    statSync(defaultResolved);
  } catch {
    return { configPath: null, config: null };
  }
  return {
    configPath: defaultResolved,
    config: loadHalConfigFile(defaultResolved),
  };
}

export type CliHalSelection =
  | {
      readonly mode: "mock";
      readonly configPath: string | null;
      readonly config: HalConfigFile | null;
    }
  | {
      readonly mode: "provider";
      readonly configPath: string | null;
      readonly config: HalConfigFile | null;
      readonly profile: ProviderProfile;
      readonly snapshot: EffectiveProviderSettingsSnapshot;
      readonly allowedProviderHosts: readonly string[];
    };

function resolveCliHalSelection(
  parsed: ParsedArgs,
  purpose: "assessment" | "chat" | "provider-required",
): CliHalSelection {
  const explicitConfigPath = getOne(parsed, "hal-config");
  const loaded = loadOptionalHalConfig(explicitConfigPath);
  const explicitProfile = getOne(parsed, "hal-profile");
  const modelOverride = getOne(parsed, "model");
  const baseUrlOverride = getOne(parsed, "base-url");
  const protocolOverride = parseProtocolFlag(getOne(parsed, "protocol"));
  const apiKeyEnvOverride = getOne(parsed, "api-key-env");
  const maxTokens = parsePositiveInt(getOne(parsed, "max-tokens"), "max-tokens");
  const temperature = parseNonNegativeNumber(getOne(parsed, "temperature"), "temperature");
  const reasoningEffort = getOne(parsed, "reasoning-effort");
  const thinkingEnabled = parsed.booleans.has("thinking-enabled");

  if (explicitProfile === "mock") {
    if (purpose === "provider-required") {
      throw new Error(
        'This command requires a real provider profile (e.g. "--hal-profile zai-coding" or "--hal-profile openai"), not "mock".',
      );
    }
    return { mode: "mock", configPath: loaded.configPath, config: loaded.config };
  }

  const hasInlineProviderFlag =
    explicitProfile !== undefined ||
    baseUrlOverride !== undefined ||
    protocolOverride !== undefined;

  let useProvider = false;
  if (hasInlineProviderFlag) {
    useProvider = true;
  } else if (purpose === "assessment") {
    // Assessment commands stay strictly offline M0 by default unless the operator
    // explicitly passes --hal-profile / --base-url / --protocol or --hal-config with defaultProfile.
    useProvider =
      explicitConfigPath !== undefined &&
      loaded.config?.defaultProfile !== undefined &&
      loaded.config.defaultProfile !== "mock";
  } else if (purpose === "chat") {
    useProvider =
      loaded.config?.defaultProfile !== undefined &&
      loaded.config.defaultProfile !== "mock";
  } else {
    useProvider = true;
  }

  if (!useProvider) {
    return { mode: "mock", configPath: loaded.configPath, config: loaded.config };
  }

  const selectedProfileId =
    explicitProfile ??
    (loaded.config?.defaultProfile && loaded.config.defaultProfile !== "mock"
      ? loaded.config.defaultProfile
      : baseUrlOverride !== undefined
        ? "custom"
        : undefined);

  if (selectedProfileId === undefined) {
    throw new Error(
      'No HAL provider profile selected. Pass `--hal-profile <zai-coding|zai-coding-anthropic|openai|local-openai>` or set `defaultProfile` in `.odyssey/hal.json`.',
    );
  }

  const extraBody: Record<string, unknown> = {};
  if (maxTokens !== undefined) {
    extraBody.max_tokens = maxTokens;
  }
  if (temperature !== undefined) {
    extraBody.temperature = temperature;
  }
  if (reasoningEffort !== undefined) {
    extraBody.reasoning_effort = reasoningEffort;
  }
  if (thinkingEnabled) {
    extraBody.thinking = { type: "enabled" };
  }

  const profile =
    selectedProfileId === "custom" &&
    baseUrlOverride !== undefined &&
    loaded.config?.profiles?.custom === undefined
      ? (() => {
          if (modelOverride === undefined) {
            throw new Error(
              'Using `--base-url` without a named `--hal-profile` also requires `--model <id>`.',
            );
          }
          return resolveProviderProfile({
            config: loaded.config,
            overrides: {
              protocol: protocolOverride ?? "openai-compatible",
              baseUrl: baseUrlOverride,
              model: modelOverride,
              apiKeyEnv: apiKeyEnvOverride ?? null,
              ...(Object.keys(extraBody).length > 0 ? { extraBody } : {}),
            },
          });
        })()
      : resolveProviderProfile({
          profileId: selectedProfileId,
          config: loaded.config,
          overrides: {
            ...(modelOverride !== undefined ? { model: modelOverride } : {}),
            ...(baseUrlOverride !== undefined ? { baseUrl: baseUrlOverride } : {}),
            ...(protocolOverride !== undefined ? { protocol: protocolOverride } : {}),
            ...(apiKeyEnvOverride !== undefined ? { apiKeyEnv: apiKeyEnvOverride } : {}),
            ...(Object.keys(extraBody).length > 0 ? { extraBody } : {}),
          },
        });

  const allowHosts = getAll(parsed, "allow-host");
  const allowedProviderHosts =
    allowHosts.length > 0 ? allowHosts : [extractProviderHost(profile.baseUrl)];

  return {
    mode: "provider",
    configPath: loaded.configPath,
    config: loaded.config,
    profile,
    snapshot: buildEffectiveProviderSnapshot(profile),
    allowedProviderHosts,
  };
}

async function configuredOperations(parsed:ParsedArgs,store:MonolithStore,deps?:CliRuntimeDeps,mcpRegistry?:OperationalMcpRegistry){
  const enabled=parsed.booleans.has("chat-tools");const image=getOne(parsed,"chat-worker-image");const online=parsed.booleans.has("online-advisories");
  const maxSteps=parsePositiveInt(getOne(parsed,"chat-tool-steps"),"chat-tool-steps");
  if(maxSteps!==undefined&&maxSteps>16)throw Error("Chat tool steps must be between 1 and 16.");
  const workstation=parsed.command==="serve"&&getOne(parsed,"hal-profile")!=="mock";
  if(!enabled&&!workstation){if(image||online||maxSteps!==undefined)throw Error("Use --chat-tools to grant standalone chat operational tools.");return parsed.command==="serve"?undefined:new OperationalTools(store,{online:false,awarenessOnly:true});}
  if(image&&!/^sha256:[0-9a-f]{64}$/.test(image))throw Error("Chat Python requires an immutable local worker image SHA-256 ID.");
  const discover=deps?.discoverChatWorker??(deps?async()=>undefined:DockerPythonWorker.discover);
  const worker=image?await (deps?.chatWorker??DockerPythonWorker.qualify)(image as Sha256Digest):workstation?await discover():undefined;
  const registry=mcpRegistry??(!deps?new OperationalMcpRegistry({runtimeDir:dirname(resolve(getOne(parsed,"db")??".odyssey/odyssey-v7.sqlite")),desktop:{home:homedir(),platform:process.platform,env:process.env},store}):undefined);
  return new OperationalTools(store,{online,...(maxSteps!==undefined?{maxSteps}:{}),...(workstation?{defaultAsk:true}:{}),...(worker?{worker}:{}),...(registry?{mcpRegistry:registry}:{}),...(deps?.advisoryFetchImpl?{fetchImpl:deps.advisoryFetchImpl}:deps?.fetchImpl?{fetchImpl:deps.fetchImpl}:{})});
}

function toolProfile(binding:ProviderBinding|null){
  if(!binding)return null;
  return {...binding.profile,...(binding.connectionId?{connectionId:binding.connectionId}:{})};
}

export function buildPolicyAndRuntime(params: {
  readonly tools?:UtilityDesk;
  readonly operations?:OperationalTools;
  readonly workflowSkillPins?:readonly SkillPin[];
  readonly missionId: string;
  readonly allowedFixtureRoots: readonly string[];
  readonly limits?: ContextLimits;
  readonly selection: CliHalSelection;
  readonly bindings?:{hal:ProviderBinding|null;sal:ProviderBinding|null};
  readonly store: MonolithStore;
  readonly deps?: CliRuntimeDeps;
  /** Operator opt-in to SAL. Pins the `sal.review` capability on the run; a critic exists only for real providers. */
  readonly sal?: boolean;
  readonly salPost?: boolean;
  /** Operator opt-in to reviewed reference knowledge in the HAL context. AE-35 budgets it; it is data, never instruction. */
  readonly knowledge?: boolean;
  /** Informational MCP server to consult for this mission. Pins `mcp.informational` plus exact-host informational egress. */
  readonly informationalMcp?: string | null;
}): {
  readonly supervisor: ChandraSupervisor;
  readonly halRuntime?: HalRuntime;
  readonly salCritic?: SalCritic;
  readonly knowledgeSource?: CatalogueKnowledgeSource;
  readonly informationalSource?: InformationalResponseSource;
  readonly operationalStatus: () => string;
} {
  const mcp = resolveInformationalMcp(params.informationalMcp ?? null, params.store);
  const utilities=params.selection.mode==="provider"&&params.tools?.available(params.missionId)?params.tools:null;
  const configured=params.operations??params.tools?.operations;
  const operations=params.selection.mode==="provider"&&operationalProviderProfile(params.selection.profile)?configured:null;
  const operationalStatus=()=>operationalCapabilityReport(params.selection.mode==="provider"?params.selection.profile:null,configured,
    name=>params.tools?params.tools.operationalMode(params.missionId,name):params.operations?"explicit":"off");
  const extraCapabilities = [
    ...(utilities?[utilityCapability]:[]),
    ...(operations?.capabilities()??[]),
    ...(params.sal || params.salPost ? [SAL_REVIEW_CAPABILITY] : []),
    ...(params.salPost ? [SAL_POST_REVIEW_CAPABILITY] : []),
    ...(mcp !== null ? [MCP_INFORMATIONAL_CAPABILITY] : []),
  ];
  const policyAdditions = {...(mcp !== null ? { informationalEgress: mcp.egress } : {}),...(operations?.options.online?{publicAdvisoryEgress:publicAdvisoryPolicy}:{})};
  const knowledgeSource = params.workflowSkillPins?.length?pinnedWorkflowKnowledge(params.store,params.workflowSkillPins):params.knowledge
    ? createCatalogueKnowledgeSource({ listExtensions: () => params.store.listExtensions() })
    : undefined;
  /** Sources are attached after the supervisor exists: the MCP client is CHANDRA-gated by this mission's policy. */
  const attachSources = <T extends { readonly supervisor: ChandraSupervisor }>(runtime: T) => ({
    ...runtime,
    ...(knowledgeSource !== undefined ? { knowledgeSource } : {}),
    ...(mcp !== null
      ? {
          informationalSource: createMcpInformationalSource({
            client: createInformationalMcpClient({
              supervisor: runtime.supervisor,
              store: params.store,
              ...(params.deps?.mcpFetchImpl !== undefined ? { fetchImpl: params.deps.mcpFetchImpl } : {}),
              ...(params.deps?.now !== undefined ? { now: params.deps.now } : {}),
            }),
            listExtensions: () => params.store.listExtensions(),
            extensionIds: [mcp.extensionId],
          }),
        }
      : {}),
  });

  if (params.selection.mode === "mock") {
    const base = createDefaultM0Policy({
      missionId: params.missionId,
      allowedFixtureRoots: params.allowedFixtureRoots,
      ...(params.limits !== undefined ? { limits: params.limits } : {}),
    });
    // There is deliberately no mock critic: the review is recorded as unavailable, never simulated.
    // Capability additions are appended to the defaults: no default permission is ever removed or widened.
    const policy = {
      ...base,
      ...policyAdditions,
      allowedCapabilities: [...base.allowedCapabilities, ...extraCapabilities],
    };
    return attachSources({
      supervisor: new ChandraSupervisor(policy),
      operationalStatus,
    });
  }

  const base = createM1ProviderPolicy({
    missionId: params.missionId,
    allowedFixtureRoots: params.allowedFixtureRoots,
    ...(params.limits !== undefined ? { limits: params.limits } : {}),
    allowedProviderHosts: [...new Set([...params.selection.allowedProviderHosts,
      ...(params.bindings?.sal && (params.sal||params.salPost)?[params.bindings.sal.host]:[])])],
    allowedDataClasses: ["synthetic-evidence", "operator-conversation", ...(operations?["operator-tool-result" as const]:[])],
  });
  const policy = {
    ...base,
    ...policyAdditions,
    allowedCapabilities: [...base.allowedCapabilities, ...extraCapabilities],
  };
  const supervisor = new ChandraSupervisor(policy);
  const profile=params.selection.profile;
  const makeAdapter=(binding?:ProviderBinding|null,agent:"hal"|"sal"="hal")=>createProviderHalRuntime({
    ...(utilities?{utilities:utilities.bind(params.missionId,agent,toolProfile(binding??null)??profile,supervisor)}:operations&&params.operations&&agent==="hal"?{utilities:operations.bindExplicit(profile,supervisor,params.missionId)}:{}),
    profile,...binding,
    supervisor,
    store: params.store,
    env: params.deps?.env ?? process.env,
    ...(params.deps?.transport !== undefined ? { transport: params.deps.transport } : {}),
    ...(params.deps?.fetchImpl !== undefined ? { fetchImpl: params.deps.fetchImpl } : {}),
    ...(params.deps?.sleep !== undefined ? { sleep: params.deps.sleep } : {}),
    ...(params.deps?.now !== undefined ? { now: params.deps.now } : {}),
  });
  const {runtime:halRuntime,adapter}=makeAdapter(params.bindings?.hal);
  const review=params.bindings?.sal;
  const salCritic = (params.sal || params.salPost) && review!==null
    ? createAdapterSalCritic(review || utilities ? makeAdapter(review??params.bindings?.hal,"sal").adapter : adapter) : undefined;
  return attachSources({
    supervisor,
    halRuntime,
    operationalStatus,
    ...(salCritic !== undefined ? { salCritic } : {}),
  });
}

function inferMediaTypeFromPath(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".json")) return "application/json";
  if (lower.endsWith(".txt") || lower.endsWith(".md")) return "text/plain";
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html";
  if (lower.endsWith(".py")) return "text/x-python";
  if (lower.endsWith(".js")) return "text/javascript";
  if (lower.endsWith(".png")) return "image/png";
  return "application/octet-stream";
}

function inferArtifactKindFromFilename(
  filename: string,
  supportedArtifactKinds: readonly string[],
): string {
  const lower = filename.toLowerCase();
  const dot = lower.lastIndexOf(".");
  const stem = dot > 0 ? lower.slice(0, dot) : lower;
  const sortedKinds = [...supportedArtifactKinds].sort((a, b) => b.length - a.length);
  for (const kind of sortedKinds) {
    const k = kind.toLowerCase();
    if (stem === k || stem.startsWith(`${k}-`) || stem.startsWith(`${k}_`) || stem.includes(k)) {
      return kind;
    }
  }
  for (const kind of sortedKinds) {
    const tokens = kind.toLowerCase().split("-").filter((t) => t.length >= 4);
    if (tokens.some((tok) => stem === tok || stem.startsWith(`${tok}-`) || stem.startsWith(`${tok}_`))) {
      return kind;
    }
  }
  return stem;
}

/**
 * Parses `--artifact <kind>:<path>[:<mediaType>]` safely without corrupting
 * absolute paths or colons inside media types.
 */
function parseArtifactSpec(spec: string): PlannedArtifactRef {
  const firstColon = spec.indexOf(":");
  if (firstColon <= 0) {
    throw new Error(
      `Invalid --artifact spec "${spec}". Expected "<kind>:<path>" or "<kind>:<path>:<mediaType>".`,
    );
  }
  const artifactKind = spec.slice(0, firstColon).trim();
  const rest = spec.slice(firstColon + 1);
  if (artifactKind.length === 0 || rest.length === 0) {
    throw new Error(`Invalid --artifact spec "${spec}".`);
  }

  // Optional trailing ":type/subtype" media type suffix.
  const mediaMatch = /^(.*):([a-z0-9.+-]+\/[a-z0-9.+-]+)$/i.exec(rest);
  const rawPath = mediaMatch ? mediaMatch[1]! : rest;
  const mediaType = mediaMatch ? mediaMatch[2]! : inferMediaTypeFromPath(rawPath);
  const hasTraversal = rawPath.split(/[\\/]/).includes("..");
  const normalizedPath = hasTraversal ? rawPath : resolve(rawPath);

  return {
    sourceId: basename(rawPath) || rawPath,
    sourcePath: normalizedPath,
    artifactKind,
    mediaType,
  };
}

function isWithinAnyRoot(target: string, roots: readonly string[]): boolean {
  for (const root of roots) {
    const rel = relative(root, target);
    if (rel === "" || (!rel.startsWith("..") && rel !== ".." && !rel.startsWith(sep))) {
      return true;
    }
  }
  return false;
}

/**
 * Enumerates regular files in a fixture directory as PlannedArtifactRefs without
 * reading any file contents (all reads remain gated by CHANDRA). Never lists
 * directories outside `allowedRoots` — out-of-scope directories are passed through
 * as a PlannedArtifactRef so CHANDRA denies and audits them without enumeration.
 */
function listFixtureDirArtifacts(
  dirPath: string,
  allowedRoots: readonly string[],
  supportedArtifactKinds: readonly string[],
): PlannedArtifactRef[] {
  const fallbackKind = supportedArtifactKinds[0] ?? "artifact";
  const resolvedDir = resolve(dirPath);
  const canonicalRoots: string[] = [];
  for (const root of allowedRoots) {
    try {
      canonicalRoots.push(realpathSync(root));
    } catch {
      canonicalRoots.push(resolve(root));
    }
  }

  let canonicalDir: string | null = null;
  try {
    canonicalDir = realpathSync(resolvedDir);
  } catch {
    canonicalDir = null;
  }

  if (
    !isWithinAnyRoot(resolvedDir, allowedRoots) ||
    (canonicalDir !== null && !isWithinAnyRoot(canonicalDir, canonicalRoots))
  ) {
    return [
      {
        sourceId: basename(resolvedDir) || dirPath,
        sourcePath: dirPath,
        artifactKind: fallbackKind,
        mediaType: "application/json",
      },
    ];
  }

  let entries: string[];
  try {
    entries = readdirSync(resolvedDir).sort();
  } catch {
    return [
      {
        sourceId: basename(resolvedDir) || dirPath,
        sourcePath: dirPath,
        artifactKind: fallbackKind,
        mediaType: "application/json",
      },
    ];
  }

  const artifacts: PlannedArtifactRef[] = [];
  for (const name of entries) {
    const full = join(resolvedDir, name);
    try {
      if (statSync(full).isDirectory()) {
        continue;
      }
    } catch {
      // Include broken symlinks/inaccessible entries so CHANDRA evaluates & audits them!
    }
    artifacts.push({
      sourceId: name,
      sourcePath: full,
      artifactKind: inferArtifactKindFromFilename(name, supportedArtifactKinds),
      mediaType: inferMediaTypeFromPath(name),
    });
  }
  return artifacts;
}

function ensureDbParentDir(dbPath: string): void {
  if (dbPath === ":memory:") {
    return;
  }
  mkdirSync(dirname(resolve(dbPath)), { recursive: true });
}

function buildLimitsFromArgs(
  parsed: ParsedArgs,
  base: ContextLimits,
): ContextLimits {
  const softBudget = parsePositiveInt(getOne(parsed, "soft-budget"), "soft-budget");
  const hardLimit = parsePositiveInt(getOne(parsed, "hard-limit"), "hard-limit");
  const modelContextCapacity = parsePositiveInt(
    getOne(parsed, "model-capacity"),
    "model-capacity",
  );
  return {
    softBudget: softBudget ?? base.softBudget,
    hardLimit: hardLimit ?? base.hardLimit,
    modelContextCapacity: modelContextCapacity ?? base.modelContextCapacity,
  };
}

/** M3.2B-3 context configuration derived from CLI flags (never changes defaults when no flag is given). */
export interface ContextRuntimeOptions {
  readonly contextConfiguration: ContextBudgetConfiguration | null;
  readonly providerContextWindowTokens: Partial<Record<"hal" | "sal", number | null>>;
  readonly explicitReferenceIds: readonly string[];
}

const CUSTOM_CONTEXT_KEYS = [
  "knowledge",
  "mathematical",
  "informational",
  "historical",
  "dependencies",
  "softBudget",
  "hardLimit",
  "contextCapacity",
] as const;

function parseContextCustomFlag(raw: string): ContextCustomization {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(
      `Flag "--context-custom" must be a JSON object of positive integer allocations (${CUSTOM_CONTEXT_KEYS.join(", ")}); received invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(
      `Flag "--context-custom" must be a JSON object of positive integer allocations (${CUSTOM_CONTEXT_KEYS.join(", ")}).`,
    );
  }
  const custom: Record<string, number> = {};
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!(CUSTOM_CONTEXT_KEYS as readonly string[]).includes(key)) {
      throw new Error(
        `Flag "--context-custom": unknown allocation "${key}" (expected one of ${CUSTOM_CONTEXT_KEYS.join(", ")}).`,
      );
    }
    if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
      throw new Error(`Flag "--context-custom": "${key}" must be a positive integer (received ${JSON.stringify(value)}).`);
    }
    custom[key] = value;
  }
  return custom;
}

function profileOutputLimit(profile: ProviderProfile | undefined): number | null {
  const cap = profile?.extraBody?.max_tokens ?? profile?.extraBody?.max_completion_tokens;
  return typeof cap === "number" && Number.isSafeInteger(cap) && cap > 0 ? cap : null;
}

function buildContextRuntimeFromArgs(
  parsed: ParsedArgs,
  selection: CliHalSelection,
): ContextRuntimeOptions {
  const both = getOne(parsed, "context-profile");
  const halProfile = getOne(parsed, "hal-context-profile") ?? both;
  const salProfile = getOne(parsed, "sal-context-profile") ?? both;
  const customRaw = getOne(parsed, "context-custom");
  const custom = customRaw !== undefined ? parseContextCustomFlag(customRaw) : undefined;

  const configuration: Partial<Record<"hal" | "sal", ConsumerContextConfig>> = {};
  const consumerConfig = (profile: string | undefined): ConsumerContextConfig => ({
    profile: (profile ?? "custom") as ContextProfileId | "custom",
    ...(custom !== undefined ? { custom } : {}),
  });
  if (halProfile !== undefined || custom !== undefined) {
    configuration.hal = consumerConfig(halProfile);
  }
  if (salProfile !== undefined || custom !== undefined) {
    configuration.sal = consumerConfig(salProfile);
  }
  // Reuse the strict configuration parser so an unknown profile id fails loudly.
  const parsedConfiguration = parseContextBudgetConfiguration(configuration);
  const contextConfiguration =
    Object.keys(parsedConfiguration).length > 0 ? parsedConfiguration : null;

  const windowFlag = getOne(parsed, "provider-context-window");
  let declaredWindow: number | null | undefined;
  if (windowFlag === "unknown") {
    declaredWindow = null;
  } else if (windowFlag !== undefined) {
    declaredWindow = parsePositiveInt(windowFlag, "provider-context-window");
  }
  const profileWindow =
    selection.mode === "provider" ? selection.snapshot.contextWindowTokens : null;
  // Workstation settings can activate a profile after CLI parsing.
  const window = declaredWindow !== undefined ? declaredWindow : profileWindow ?? undefined;
  const providerContextWindowTokens: Partial<Record<"hal" | "sal", number | null>> =
    window === undefined ? {} : { hal: window, sal: window };

  return {
    contextConfiguration,
    providerContextWindowTokens,
    explicitReferenceIds: getAll(parsed, "explicit-reference"),
  };
}

function contextRuntimeSpread(options: ContextRuntimeOptions): {
  readonly contextConfiguration?: ContextBudgetConfiguration;
  readonly providerContextWindowTokens?: Partial<Record<"hal" | "sal", number | null>>;
  readonly explicitReferenceIds?: readonly string[];
} {
  return {
    ...(options.contextConfiguration !== null ? { contextConfiguration: options.contextConfiguration } : {}),
    ...(Object.keys(options.providerContextWindowTokens).length > 0
      ? { providerContextWindowTokens: options.providerContextWindowTokens }
      : {}),
    ...(options.explicitReferenceIds.length > 0
      ? { explicitReferenceIds: options.explicitReferenceIds }
      : {}),
  };
}

/** `--calculate <json>` of run/resume: one request object or an array of them (see `odyssey calculate run`). */
function parseCalculateFlag(parsed: ParsedArgs, domains: ReturnType<typeof createDefaultDomainRegistry>): readonly CalculationRequest[] {
  const raw = getOne(parsed, "calculate");
  return raw === undefined ? [] : parseCalculationRequests(raw, createReasoningRegistry(domains));
}

/** `--port 0` asks the system for any free port; anything else must be a positive integer. */
function parsePortFlag(raw: string | undefined): number {
  if (raw === undefined || raw === "0") return 0;
  return parsePositiveInt(raw, "port") ?? 0;
}

/* Web-workspace settings are read by the shared reader in src/web/settings.ts (loadWebSettings),
 * the same code `odyssey setup` and `odyssey doctor` use. */

export async function runCli(
  argv: readonly string[],
  io: CliIo = {
    stdout: (text) => process.stdout.write(`${text}\n`),
    stderr: (text) => process.stderr.write(`${text}\n`),
    writeRaw: (text) => process.stdout.write(text),
  },
  deps?: CliRuntimeDeps,
): Promise<CliExecutionResult> {
  const writeRaw = io.writeRaw ?? ((text: string) => io.stdout(text));

  if (argv[0] === "team") {
    try {
      io.stdout(JSON.stringify(teamCommand(argv.slice(1))));
      return {exitCode:0};
    } catch {
      io.stderr("Team request refused. Check policy, signature, expiry, snapshot and role.");
      return {exitCode:1};
    }
  }
  let parsed: ParsedArgs;
  try {
    parsed = parseArgv(argv);
  } catch (error) {
    io.stderr(error instanceof Error ? error.message : String(error));
    io.stderr("Run `odyssey --help` for usage.");
    return { exitCode: 1 };
  }

  if (parsed.command === null && parsed.booleans.has("version")) {
    io.stdout(parsed.booleans.has("json") ? JSON.stringify({name:"odyssey",version:ODYSSEY_VERSION}) : `odyssey ${ODYSSEY_VERSION}`);
    return { exitCode: 0 };
  }

  if (parsed.booleans.has("help") || parsed.command === null) {
    io.stdout(USAGE_TEXT.trimEnd());
    return { exitCode: 0 };
  }

  if (parsed.command === "mcp-server") {
    const dbPath = parsed.flags.get("db")?.[0];
    const enableWorker = parsed.booleans.has("enable-worker");
    const onlineAdvisories = parsed.booleans.has("online-advisories");
    const autoStartDocker = !parsed.booleans.has("no-docker");
    await serveOdysseyMcpStdio({
      ...(dbPath ? { dbPath } : {}),
      enableWorker,
      onlineAdvisories,
      autoStartDocker,
    });
    return { exitCode: 0 };
  }

  if (parsed.command === "connect" || parsed.command === "disconnect") {
    const jsonOut = parsed.booleans.has("json");
    const targets = parsed.positionals ?? [];
    const envOpts = deps?.env ? { env: deps.env } : {};

    if (parsed.command === "connect" && (parsed.booleans.has("status") || (targets.length === 1 && targets[0] === "status"))) {
      const clients = discoverConnectClients(envOpts);
      io.stdout(jsonOut ? JSON.stringify({ clients }, null, 2) : formatConnectStatus(clients));
      return { exitCode: 0 };
    }

    if (parsed.command === "connect") {
      const offline = parsed.booleans.has("offline");
      const enableWorker = !offline && !parsed.booleans.has("no-worker");
      const onlineAdvisories = !offline && !parsed.booleans.has("no-advisories");
      const targetDb = getOne(parsed, "db") ?? defaultDatabasePath();
      const launch = resolveOdysseyMcpLaunch({
        dbPath: targetDb,
        enableWorker,
        onlineAdvisories,
        env: envOpts,
      });
      const result = connectClients({ requested: targets, launch, env: envOpts });
      if (!result.ok) {
        io.stderr(result.error);
        return { exitCode: 1 };
      }
      if (jsonOut) {
        io.stdout(JSON.stringify({ launch, outcomes: result.outcomes }, null, 2));
      } else if (result.outcomes.length === 0) {
        io.stdout("No supported AI clients were auto-detected. Pass an explicit client name, e.g.:\n  odyssey connect claude codex gemini\n");
      } else {
        const lines = result.outcomes.map((o) => `  [${o.status}] ${o.label} — ${o.detail}`);
        lines.push("");
        lines.push("Restart your AI client(s) to load Odyssey's 12 MCP tools.");
        io.stdout(lines.join("\n"));
      }
      const hadError = result.outcomes.some((o) => o.status === "error");
      return { exitCode: hadError ? 1 : 0 };
    }

    const result = disconnectClients({ requested: targets, env: envOpts });
    if (!result.ok) {
      io.stderr(result.error);
      return { exitCode: 1 };
    }
    if (jsonOut) {
      io.stdout(JSON.stringify({ outcomes: result.outcomes }, null, 2));
    } else if (result.outcomes.length === 0) {
      io.stdout("No connected Odyssey MCP entries were found.");
    } else {
      io.stdout(result.outcomes.map((o) => `  [${o.status}] ${o.label} — ${o.detail}`).join("\n"));
    }
    const hadError = result.outcomes.some((o) => o.status === "error");
    return { exitCode: hadError ? 1 : 0 };
  }

  if (parsed.command === "update") {
    const jsonOut = parsed.booleans.has("json");
    const checkOnly = parsed.booleans.has("check");
    const repoOverride = getOne(parsed, "repo");
    const refOverride = getOne(parsed, "ref");
    const skipWorker = parsed.booleans.has("skip-worker");
    const runtimeDir = dirname(resolve(getOne(parsed, "db") ?? defaultDatabasePath()));
    const result = await runUpdate({
      checkOnly,
      ...(repoOverride ? { repoOverride } : {}),
      ...(refOverride ? { refOverride } : {}),
      skipWorker,
      cachePath: join(runtimeDir, "update-check.json"),
      ...(deps?.env ? { env: deps.env } : {}),
    });
    if (jsonOut) {
      io.stdout(JSON.stringify(result, null, 2));
    } else {
      io.stdout(`${result.message}\n`);
    }
    return { exitCode: result.ok ? 0 : 1 };
  }

  const jsonOutput = parsed.booleans.has("json");
  const verboseOutput = parsed.booleans.has("verbose");
  const registry = createDefaultDomainRegistry();

  // 1. domains
  if (parsed.command === "domains") {
    const caps = registry.listCapabilities();
    if (jsonOutput) {
      io.stdout(
        JSON.stringify(
          { domains: caps.map((c) => c.declaration) },
          null,
          2,
        ),
      );
    } else {
      io.stdout(formatDomains(caps));
    }
    return { exitCode: 0 };
  }

  // 2. hal [status|profiles|test]
  if (parsed.command === "hal") {
    const sub = parsed.subcommand ?? "status";
    if (sub === "status" || sub === "profiles") {
      try {
        const loaded = loadOptionalHalConfig(getOne(parsed, "hal-config"));
        const profiles = listAvailableProfiles(loaded.config);
        const requestedProfile = getOne(parsed, "hal-profile") ?? loaded.config?.defaultProfile;
        let selectedSnapshot: EffectiveProviderSettingsSnapshot | null = null;
        if (requestedProfile !== undefined && requestedProfile !== "mock") {
          const selection = resolveCliHalSelection(parsed, "chat");
          if (selection.mode === "provider") {
            selectedSnapshot = selection.snapshot;
          }
        }
        const payload = {
          configPath: loaded.configPath,
          defaultProfile: loaded.config?.defaultProfile ?? null,
          profiles,
          selectedSnapshot,
        };
        if (jsonOutput) {
          io.stdout(JSON.stringify(payload, null, 2));
        } else {
          io.stdout(formatHalProfilesView(payload));
        }
        return { exitCode: 0 };
      } catch (error) {
        io.stderr(error instanceof Error ? error.message : String(error));
        return { exitCode: 1 };
      }
    }

    if (sub === "test") {
      let selection: CliHalSelection;
      try {
        selection = resolveCliHalSelection(parsed, "provider-required");
      } catch (error) {
        io.stderr(error instanceof Error ? error.message : String(error));
        return { exitCode: 1 };
      }
      if (selection.mode !== "provider") {
        io.stderr("`odyssey hal test` requires a real provider profile.");
        return { exitCode: 1 };
      }

      const missionId = getOne(parsed, "mission") ?? "hal-probe";
      const store = new MonolithStore({ dbPath: ":memory:" });
      try {
        const { supervisor, halRuntime } = buildPolicyAndRuntime({
          missionId,
          allowedFixtureRoots: [resolve("fixtures")],
          selection,
          store,
          ...(deps !== undefined ? { deps } : {}),
        });
        const harness = new OdysseyHarness({
          store,
          supervisor,
          registry,
          ...(halRuntime !== undefined ? { halRuntime } : {}),
          ...(deps?.now !== undefined ? { now: deps.now } : {}),
        });
        const outcome = await harness.chat({
          missionId,
          missionObjective: "HAL provider connectivity probe",
          message:
            getOne(parsed, "message") ??
            "Respond with OK and your model identifier in one brief sentence.",
        });
        const halUsage =
          outcome.usage.find((u) => u.operation === "hal.conversation") ?? null;
        const report = {
          ok: outcome.ok,
          snapshot: selection.snapshot,
          reply: outcome.assistantMessage?.content ?? null,
          errorCode: outcome.errorCode,
          errorMessage: outcome.errorMessage,
          usage: halUsage,
        };
        if (jsonOutput) {
          io.stdout(JSON.stringify(report, null, 2));
        } else {
          io.stdout(formatHalTestOutcome(report));
        }
        return { exitCode: outcome.ok ? 0 : 1 };
      } catch (error) {
        io.stderr(error instanceof Error ? error.message : String(error));
        return { exitCode: 1 };
      } finally {
        store.close();
      }
    }

    io.stderr(
      `Unknown \`odyssey hal\` subcommand "${sub}". Supported: status, profiles, test.`,
    );
    return { exitCode: 1 };
  }

  // 2b. calculate [list|run] — generic bounded mathematical calculations over the trusted registry (M3.2B-3).
  if (parsed.command === "calculate") {
    return runCalculateCommand(parsed, io, {
      jsonOutput,
      databasePath: () => getOne(parsed, "db") ?? prepareDefaultDatabase(),
      registry,
      heuristicRegistry: createReasoningRegistry(registry),
      ...(deps?.now !== undefined ? { now: deps.now } : {}),
    });
  }

  // 2c. evaluate [run|show|list] — offline evaluation foundation (M3.2B-3).
  if (parsed.command === "evaluate") {
    if (parsed.subcommand === "science" || parsed.subcommand === "replay-science")
      return { exitCode: await scienceCommand(parsed, io) };
    let selection: CliHalSelection;
    try {
      selection = resolveCliHalSelection(parsed, "assessment");
    } catch (error) {
      io.stderr(error instanceof Error ? error.message : String(error));
      return { exitCode: 1 };
    }
    const datasetRoot = getOne(parsed, "dataset-root");
    return {
      exitCode: await runEvaluateCommand(parsed, io, {
        jsonOutput,
        ...(deps ? { deps } : {}),
        ...(datasetRoot ? { datasetRoot: resolve(datasetRoot) } : {}),
        resolveContext: () => buildContextRuntimeFromArgs(parsed, selection),
        selection,
      }),
    };
  }

  // 3. models
  if (parsed.command === "models") {
    let selection: CliHalSelection;
    try {
      selection = resolveCliHalSelection(parsed, "provider-required");
    } catch (error) {
      io.stderr(error instanceof Error ? error.message : String(error));
      return { exitCode: 1 };
    }
    if (selection.mode !== "provider") {
      io.stderr("`odyssey models` requires a real provider profile.");
      return { exitCode: 1 };
    }

    const missionId = getOne(parsed, "mission") ?? "general";
    try {
      const policy = createM1ProviderPolicy({
        missionId,
        allowedFixtureRoots: [resolve("fixtures")],
        allowedProviderHosts: selection.allowedProviderHosts,
        allowedDataClasses: ["operator-conversation"],
      });
      const supervisor = new ChandraSupervisor(policy);
      const transport = buildGatedTransport(supervisor, deps);
      const result = await listProviderModels({
        profile: selection.profile,
        missionId,
        transport,
        env: deps?.env ?? process.env,
        ...(deps?.sleep !== undefined ? { sleep: deps.sleep } : {}),
      });
      if (jsonOutput) {
        io.stdout(
          JSON.stringify(
            {
              profile: selection.snapshot,
              result,
            },
            null,
            2,
          ),
        );
      } else {
        io.stdout(formatModelsOutcome(result, selection.profile));
      }
      return { exitCode: result.ok ? 0 : 1 };
    } catch (error) {
      io.stderr(error instanceof Error ? error.message : String(error));
      return { exitCode: 1 };
    }
  }

  // 4. converse (stateless M0 command preserved for compatibility)
  if (parsed.command === "converse") {
    const missionId = getOne(parsed, "mission");
    const message = getOne(parsed, "message");
    if (!missionId || !message) {
      io.stderr("`odyssey converse` requires `--mission <id>` and `--message <text>`.");
      return { exitCode: 1 };
    }
    const store = new MonolithStore({ dbPath: ":memory:" });
    try {
      const policy = createDefaultM0Policy({
        missionId,
        allowedFixtureRoots: [resolve("fixtures")],
      });
      const harness = new OdysseyHarness({
        store,
        supervisor: new ChandraSupervisor(policy),
        registry,
      });
      const outcome = await harness.converse({
        missionId,
        messages: [{ role: "operator", content: message }],
      });
      if (jsonOutput) {
        io.stdout(JSON.stringify(outcome, null, 2));
      } else {
        io.stdout(formatConversationOutcome(outcome));
      }
      return { exitCode: outcome.ok ? 0 : 1 };
    } finally {
      store.close();
    }
  }

  // Commands backed by MONOLITH SQLite storage:
  if (parsed.command === "engagement") {
    if (isOfflineAssessmentCommand(parsed.subcommand)) return await runOfflineAssessmentCommand(parsed, io, deps?.now ?? (() => new Date().toISOString()));
    if (isQualificationCommand(parsed.subcommand)) return runQualificationCommand(parsed, io, deps?.now ?? (() => new Date().toISOString()));
    if (hasQualificationOptions(parsed) || hasOfflineAssessmentOptions(parsed)) { io.stderr("Qualification options require a planning-only qualification command."); return { exitCode: 1 }; }
  }

  const extensionCommand = ["mcp","addons","skills","plugins","knowledge"].includes(parsed.command);
  if (extensionCommand && parsed.flags.has("runtime-dir")) {
    io.stderr("Extension commands require --db pointing to the existing database. --runtime-dir is unsupported.");
    return { exitCode: 1 };
  }
  const fileReference = (parsed.command === "mcp" || parsed.command === "skills") &&
    (parsed.subcommand === "preview" || parsed.subcommand === "import");
  const explicitDatabase = getOne(parsed, "db");
  let dbPath = explicitDatabase ?? defaultDatabasePath();
  if (!fileReference && explicitDatabase === undefined && (extensionCommand ||
      ["engagement", "chat", "intelligence", "usage", "missions", "inspect", "serve", "graph", "cancel", "resume", "run"].includes(parsed.command))) {
    try { dbPath = prepareDefaultDatabase(); }
    catch (error) { io.stderr(error instanceof Error ? error.message : String(error)); return { exitCode: 1 }; }
  }

  if (parsed.command === "engagement") {
    const missionFlag = getOne(parsed, "mission");
    const operator = getOne(parsed, "operator");
    const engagementFlag = getOne(parsed, "engagement");
    const workerImage = getOne(parsed, "worker-image");
    const localModel = getOne(parsed, "local-model");
    const accountLab = parsed.booleans.has("account-lab");
    const controlLab = parsed.booleans.has("control-lab");
    const kind = getOne(parsed, "kind");
    const mcpLab = accountLab || controlLab || parsed.booleans.has("mcp-lab");
    const cognitiveLab = mcpLab || parsed.booleans.has("cognitive-lab");
    const terminalLab = cognitiveLab || parsed.booleans.has("terminal-lab");
    const webLab = terminalLab || parsed.booleans.has("web-lab");
    const localReviewer = getOne(parsed, "local-reviewer");
    const selectedAutomation = getOne(parsed, "automation");
    const variant = getOne(parsed, "variant");
    const objective = getOne(parsed, "objective");
    const maxActionsText = getOne(parsed, "max-actions");
    const automation = selectedAutomation ?? "phase";
    const command = parsed.subcommand;
    // One command starts a survey: the origin the operator names is the authorization (ADR 0086).
    const start = command === "start";
    const depthText = getOne(parsed, "depth");
    try {
      // A survey runs on the phase its start approves. Exact-action approval has no operator path in
      // the CLI or the workstation, so offering it here would suspend the survey at its first action.
      if (start && selectedAutomation !== undefined) throw new Error("A survey runs on the phase approved at start: --automation does not apply to odyssey engagement start, and no operator path grants an exact-action approval.");
      if ((!missionFlag && !start) || (automation !== "action" && automation !== "phase") ||
          !["start", "demo", "create", "status", "advance", "approve", "pause", "resume", "stop", "report", "review-report", "revoke-tool", "revoke-account", "recover-account", "remediate", "retest", "verify-report"].includes(command ?? "")) {
        throw new Error("Provide an engagement subcommand and explicit mission ID.");
      }
      const mission = missionFlag ?? "";
      const create = command === "demo" || command === "create";
      const maxActions = maxActionsText === undefined ? undefined : Number(maxActionsText);
      if (maxActions !== undefined && (!Number.isInteger(maxActions) || maxActions < 1 || maxActions > FIELD_WEB_MAX_ACTIONS)) throw new Error(`--max-actions must be a whole number from 1 to ${FIELD_WEB_MAX_ACTIONS}.`);
      // Survey options belong to `start` alone; they never carry into a laboratory or an existing engagement.
      if (!start && (parsed.booleans.has("ignore-robots") || parsed.booleans.has("require-analysis") || getAll(parsed, "exclude-path").length > 0 ||
          objective !== undefined || depthText !== undefined || maxActions !== undefined || parsed.operand !== null)) {
        throw new Error("Survey options require `odyssey engagement start <origin>`.");
      }
      if (start && (workerImage || localReviewer || webLab || accountLab || controlLab || kind !== undefined || variant !== undefined || parsed.booleans.has("confirm-lab"))) {
        throw new Error("Laboratory options do not apply to a survey; a laboratory is created with `odyssey engagement create --confirm-lab`.");
      }
      const surveyOrigins = parsed.operand === null ? [] : parsed.operand.split(",").map(item => item.trim()).filter(item => item !== "");
      if (start && surveyOrigins.length === 0) throw new Error("Name the origin to survey: odyssey engagement start <origin>[,<origin>...].");
      if (depthText !== undefined && !(FIELD_WEB_DEPTHS as readonly string[]).includes(depthText)) throw new Error("--depth must be read-only, active or full.");
      const depth = depthText === undefined ? DEFAULT_FIELD_DEPTH : depthText as FieldDepth;
      // Normalized before anything is stored or requested, so the echoed origins are the exact ones the survey visits.
      const origins = surveyOrigins.map(normalizeFieldWebOrigin);
      if (new Set(origins).size !== origins.length) throw new Error("Duplicate field web origin.");
      if (create && (!operator || !parsed.booleans.has("confirm-lab"))) {
        throw new Error("Laboratory creation requires an explicit operator and --confirm-lab; existing operations require --engagement.");
      }
      if (accountLab && controlLab) throw new Error("Choose exactly one assessment profile.");
      if ((accountLab || controlLab) && !workerImage) throw new Error("A qualified worker image is required for the selected assessment profile.");
      if (!create && (accountLab || controlLab || kind !== undefined)) throw new Error("Assessment profile and governance are set during creation.");
      if (kind !== undefined && (!["penetration-testing", "bug-bounty", "red-teaming", "blue-teaming", "purple-teaming"].includes(kind) || (!accountLab && !controlLab))) throw new Error("Choose a governance kind for the selected qualified profile.");
      if (variant !== undefined && (command !== "retest" || !["initial", "remediated"].includes(variant))) throw new Error("Choose an initial or remediated synthetic fixture only for a linked retest.");
      if (command === "retest" && !parsed.booleans.has("confirm-lab")) throw new Error("Retest creation requires fresh --confirm-lab.");
      if (["approve", "pause", "resume", "stop", "review-report", "revoke-tool", "revoke-account", "recover-account", "remediate", "retest", "verify-report"].includes(command!) && !operator) throw new Error("An operator identity is required.");
      if (start && localModel !== undefined) {
        // With an installed local model, target-derived data only ever reaches this machine, so verify it before anything is created.
        let installed: readonly string[] = [];
        try { installed = (await listHostOllamaModels(deps)).map(model => model.name); }
        catch { throw new Error("The local Ollama server is unavailable, so the --local-model choice cannot be verified. Nothing was created; omit --local-model to reason on the configured HAL provider."); }
        if (!installed.includes(localModel ?? "")) throw new Error(`Model "${localModel}" is not installed in the local Ollama server. Nothing was created.`);
      }
      // Without --local-model the survey reasons on the HAL profile the operator configured (ADR 0085).
      // Start resolves it before anything is stored; later commands resolve it when a step is dispatched.
      const fieldProvider = start && localModel === undefined ? configuredFieldProvider(parsed, deps) : undefined;
      const store = new MonolithStore({ dbPath });
      try {
        // Isolated field Python joins the mission only when the reviewed local worker is present; nothing is installed for it.
        // The same reviewed worker reconciles the stored field report totals.
        const discovered = start || command === "verify-report"
          ? await (deps?.discoverChatWorker ?? (deps ? async () => undefined : DockerPythonWorker.discover))() : undefined;
        const fieldWorker = reviewedToolWorker(discovered);
        if (start) {
          // The exact origins are echoed before any request is made: a mistyped target is the operator's to catch.
          io.stderr(`Surveying ${origins.join(", ")} at the ${depth} depth.\n`);
          io.stderr(fieldWorker ? `Isolated Python analysis pinned to the qualified local worker ${fieldWorker.qualification.imageId}.\n`
            : "Isolated Python analysis unavailable: no reviewed local Docker worker. The mission proceeds without it.\n");
          if (parsed.booleans.has("require-analysis")) io.stderr("Isolated Python analysis is required before this survey can finish.\n");
        }
        const desk = new EngagementDesk(store, registry, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
          { originalStore: fileFieldOriginalStore(join(dirname(resolve(dbPath)), "field-evidence")), ...(fieldWorker ? { worker: fieldWorker } : {}),
            provider: () => fieldProvider ?? configuredFieldProvider(parsed, deps) });
        // An existing engagement is addressed by its id, or by the only one the mission has.
        const id = engagementFlag ?? desk.defaultEngagementId(mission);
        if (!create && !start && !id) throw new Error("Existing operations require --engagement.");
        let result: unknown;
        if (start) {
          result = await desk.startField({ origins, depth, ...(missionFlag ? { missionId: missionFlag } : {}), ...(localModel ? { localModel } : {}),
            ...(objective ? { objective } : {}), excludePaths: getAll(parsed, "exclude-path"), respectRobots: !parsed.booleans.has("ignore-robots"),
            requireAnalysis: parsed.booleans.has("require-analysis"), ...(maxActions !== undefined ? { maxActions } : {}) });
        }
        else if (command === "demo" && !workerImage && !localModel && !webLab && !localReviewer && !accountLab && !controlLab) result = await runEngagementDemo(store, mission, operator!, registry);
        else if (create) {
          result = await desk.create({ missionId: mission, operator: operator!, automation,
            ...(workerImage ? { workerImage } : {}), ...(localModel ? { localModel } : {}), ...(webLab ? { webLab: true } : {}), ...(terminalLab ? { terminalLab: true } : {}), ...(cognitiveLab ? { cognitiveLab: true } : {}), ...(mcpLab ? { mcpLab: true } : {}), ...(accountLab ? { accountLab: true } : {}), ...(controlLab ? { controlLab: true } : {}), ...(kind ? { kind: kind as ProfileGovernanceKind } : {}), ...(localReviewer ? { localReviewer } : {}) });
          if (command === "demo") result = await desk.advance(mission, "laboratory");
        } else if (command === "status") result = desk.status(mission, id!);
        else if (command === "report") {
          const status = desk.status(mission, id!);
          const digest = getOne(parsed, "report-digest");
          if (status.engagement.profile === "field-web") {
            // A field report is projected from the evidence on every call; no reviewed edition exists.
            if (digest !== undefined && digest !== status.fieldReport?.digest) throw new Error("Exact field web report digest is unavailable.");
            result = { report: status.fieldReport, progress: status.fieldProgress ?? null, preview: status.fieldReportPreview, reviewed: null, reviewedReports: [] };
          } else {
          const edition = digest ? status.reviewedReports.find(item => item.reportDigest === digest) : status.reviewedReport;
          if (digest && !edition) throw new Error("Exact reviewed report edition is unavailable.");
          if (!edition && !status.webReport) throw new Error("No web assessment report.");
          result = { report: edition?.report ?? status.webReport, preview: edition?.markdown ?? status.webReportPreview, reviewed: edition ?? null, reviewedReports: status.reviewedReports };
          }
        }
        else if (command === "revoke-tool") { const digest = getOne(parsed, "tool-digest"); if (!digest) throw new Error("Exact --tool-digest is required."); result = desk.revokeTool(mission, id!, digest, operator!); }
        else if (command === "revoke-account") {
          const digest = getOne(parsed, "grant-digest");
          if (!digest) throw new Error("Exact --grant-digest is required.");
          result = desk.revokeAccount(mission, id!, digest, operator!);
        }
        else if (command === "recover-account") result = await desk.recoverAccount(mission, id!, operator!);
        else if (command === "remediate") {
          const digest = getOne(parsed, "report-digest"), owner = getOne(parsed, "owner"), mitigation = getOne(parsed, "mitigation");
          if (!digest || !owner || !mitigation) throw new Error("Exact --report-digest, --owner and --mitigation are required.");
          result = desk.recordRemediation(mission, id!, digest, owner, mitigation, operator!, getOne(parsed, "due-date"));
        }
        else if (command === "retest") {
          const remediationId = getOne(parsed, "remediation");
          if (!remediationId) throw new Error("Exact --remediation ID is required.");
          result = await desk.createRetest(mission, id!, remediationId, operator!, selectedAutomation as "action" | "phase" | undefined, variant as "initial" | "remediated" | undefined);
        }
        else if (command === "verify-report") {
          // Operator-only: the isolated worker reconciles the stored field report totals; no target request is made.
          const digest = getOne(parsed, "report-digest");
          if (!digest) throw new Error("Exact --report-digest is required.");
          if (!parsed.booleans.has("confirm-verify")) throw new Error("Report totals verification requires explicit --confirm-verify.");
          if (desk.status(mission, id!).engagement.profile !== "field-web") throw new Error("Report totals verification applies to a field web engagement.");
          if (!fieldWorker) throw new Error("Report totals verification requires a reviewed qualified local Docker worker.");
          result = await desk.verifyFieldReport(mission, id!, digest, operator!);
        }
        else if (command === "review-report") { const digest = getOne(parsed, "report-digest"); if (!digest) throw new Error("Exact --report-digest is required."); result = desk.reviewReport(mission, id!, digest, operator!); }
        else if (command === "advance") result = await desk.advance(mission, id!);
        else if (command === "approve") {
          const concern = getOne(parsed, "concern");
          if (!concern) throw new Error("Exact --concern ID required.");
          result = await desk.approve(mission, id!, concern, operator!);
        } else result = await desk.control(mission, id!, command as "pause" | "resume" | "stop", operator!);
        io.stdout(JSON.stringify(result, null, 2));
        return { exitCode: 0 };
      } finally { store.close(); }
    } catch (error) {
      io.stderr(error instanceof Error ? error.message : String(error));
      return { exitCode: 1 };
    }
  }

  if(parsed.command==="intelligence"){
    const id=getOne(parsed,"cve"),detection=getOne(parsed,"detection-file"),source=getOne(parsed,"source")??"nvd";
    if((!id&&!detection)||(id&&detection)||id&&(!advisoryIdPattern.test(id)||(source!=="nvd"&&source!=="osv"))){io.stderr("Specify one exact --cve <CVE-ID> with --source nvd|osv, or --detection-file <file.json>.");return {exitCode:1};}
    try{
      if(detection){const info=statSync(detection);if(!info.isFile()||info.size>128*1024)throw Error("Detection case file must be bounded JSON.");io.stdout(JSON.stringify(verifyDetectionCases(strictJson(readFileSync(detection,"utf8"))),null,2));return {exitCode:0};}
      ensureDbParentDir(dbPath);const store=new MonolithStore({dbPath});
      try{
        const missionId="public-advisories";const now=new Date().toISOString();
        if(!store.getMission(missionId))store.createMission({missionId,title:"Public advisory cache",objective:"Read public CVE records by exact identifier.",createdAt:now,updatedAt:now});
        const base=createDefaultM0Policy({missionId,allowedFixtureRoots:[]});const online=parsed.booleans.has("online-advisories");
        const supervisor=new ChandraSupervisor({...base,allowedCapabilities:[...base.allowedCapabilities,CHAT_ADVISORY_CAPABILITY,...(online?[PUBLIC_ADVISORY_CAPABILITY]:[])],...(online?{publicAdvisoryEgress:publicAdvisoryPolicy}:{})});
        const result=await lookupPublicAdvisory({store,supervisor,missionId,id:id!,source:source as AdvisorySource,online,force:online,...(deps?.advisoryFetchImpl?{fetchImpl:deps.advisoryFetchImpl}:deps?.fetchImpl?{fetchImpl:deps.fetchImpl}:{})});
        io.stdout(JSON.stringify(result,null,2));return {exitCode:result.record?0:1};
      }finally{store.close();}
    }catch(error){io.stderr(error instanceof Error?error.message:String(error));return {exitCode:1};}
  }

  // 5. chat (persistent, streaming, domain-independent M1 conversation interface)
  if (parsed.command === "chat") {
    const listFlag = parsed.booleans.has("list");
    const showId = getOne(parsed, "show");
    const investigation = getOne(parsed, "investigate");
    const recordsPath = getOne(parsed, "records");
    if ((investigation !== undefined || recordsPath !== undefined) &&
      (!investigation || !recordsPath || listFlag || showId !== undefined || getOne(parsed,"message") !== undefined || getOne(parsed,"run") !== undefined)) {
      io.stderr("Use --investigate <operation> with --records <file.json> in a standalone chat.");
      return {exitCode:1};
    }
    let checkedInput: ReturnType<typeof readInvestigationInput> | undefined;
    if (investigation && recordsPath) {
      try { checkedInput=readInvestigationInput(investigation,recordsPath); }
      catch(error) { io.stderr(error instanceof Error ? error.message : String(error)); return {exitCode:1}; }
    }

    if (listFlag) {
      ensureDbParentDir(dbPath);
      const store = new MonolithStore({ dbPath });
      try {
        const missionFilter = getOne(parsed, "mission");
        const conversations =
          missionFilter !== undefined
            ? store.listConversations(missionFilter)
            : store
                .listMissions()
                .flatMap((m) => store.listConversations(m.missionId));
        if (jsonOutput) {
          io.stdout(
            JSON.stringify(
              { dbPath, missionId: missionFilter ?? null, conversations },
              null,
              2,
            ),
          );
        } else {
          io.stdout(formatConversationList(missionFilter ?? "all", conversations));
        }
        return { exitCode: 0 };
      } finally {
        store.close();
      }
    }

    if (showId !== undefined) {
      const missionId = getOne(parsed, "mission") ?? "general";
      ensureDbParentDir(dbPath);
      const store = new MonolithStore({ dbPath });
      try {
        const conversation = store.getConversation(missionId, showId);
        if (conversation === null) {
          const msg = `Conversation "${showId}" was not found in mission "${missionId}".`;
          if (jsonOutput) {
            io.stdout(JSON.stringify({ ok: false, error: msg }, null, 2));
          } else {
            io.stderr(msg);
          }
          return { exitCode: 1 };
        }
        const messages = store.listConversationMessages(missionId, showId);
        const usage = store.listUsage(missionId, { conversationId: showId });
        if (jsonOutput) {
          io.stdout(JSON.stringify({ conversation, messages, usage }, null, 2));
        } else {
          io.stdout(formatConversationHistory({ conversation, messages, usage }));
        }
        return { exitCode: 0 };
      } finally {
        store.close();
      }
    }

    const message = checkedInput?.message ?? getOne(parsed, "message");
    if (!message) {
      io.stderr(
        "`odyssey chat` requires `--message <text>`, `--list`, or `--show <conversationId>`.",
      );
      return { exitCode: 1 };
    }

    const missionId = getOne(parsed, "mission") ?? "general";
    const conversationId = getOne(parsed, "conversation");
    const title = getOne(parsed, "title");
    const linkedRunId = getOne(parsed, "run") ?? null;
    const objective = getOne(parsed, "objective");
    const streamEnabled = !checkedInput && !jsonOutput && !parsed.booleans.has("no-stream");

    let limits: ContextLimits;
    let selection: CliHalSelection;
    try {
      limits = buildLimitsFromArgs(parsed, M0_DEFAULT_LIMITS);
      selection = checkedInput ? {mode:"mock",configPath:null,config:null} : resolveCliHalSelection(parsed, "chat");
    } catch (error) {
      io.stderr(error instanceof Error ? error.message : String(error));
      return { exitCode: 1 };
    }

    ensureDbParentDir(dbPath);
    const store = new MonolithStore({ dbPath });
    try {
      if(parsed.booleans.has("chat-tools")&&(checkedInput||linkedRunId||selection.mode!=="provider"||!operationalProviderProfile(selection.profile)))throw Error("Standalone chat with a supported model provider is required for operational tools.");
      const operations=await configuredOperations(parsed,store,deps);
      const { supervisor, halRuntime, operationalStatus } = buildPolicyAndRuntime({
        ...(operations?{operations}:{}),
        missionId,
        allowedFixtureRoots: [resolve("fixtures")],
        limits,
        selection,
        store,
        ...(deps !== undefined ? { deps } : {}),
      });
      const harness = new OdysseyHarness({
        store,
        supervisor,
        registry,
        ...(halRuntime !== undefined ? { halRuntime } : {}),
        operationalStatus,
        ...contextRuntimeSpread(buildContextRuntimeFromArgs(parsed, selection)),
        ...(deps?.now !== undefined ? { now: deps.now } : {}),
      });

      let streamedAnyChunk = false;
      const outcome = await harness.chat({
        missionId,
        ...(conversationId !== undefined ? { conversationId } : {}),
        ...(title !== undefined ? { title } : {}),
        ...(objective !== undefined ? { missionObjective: objective } : {}),
        linkedRunId,
        message,
        ...(checkedInput ? {inlineRecords:checkedInput.inlineRecords} : {}),
        ...(streamEnabled
          ? {
              onDelta: (delta: string) => {
                if (delta.length > 0) {
                  streamedAnyChunk = true;
                  writeRaw(delta);
                }
              },
            }
          : {}),
      });

      if (jsonOutput) {
        io.stdout(JSON.stringify(outcome, null, 2));
      } else {
        if (streamedAnyChunk) {
          writeRaw("\n\n");
        }
        io.stdout(
          formatChatTurnFooter(outcome, { includeReply: !streamedAnyChunk }),
        );
      }
      return { exitCode: outcome.ok ? 0 : 1 };
    } catch (error) {
      io.stderr(error instanceof Error ? error.message : String(error));
      return { exitCode: 1 };
    } finally {
      store.close();
    }
  }

  // 6. usage (mission / run / conversation resource accounting)
  if (parsed.command === "usage") {
    const missionId = getOne(parsed, "mission");
    const runId = getOne(parsed, "run");
    const conversationId = getOne(parsed, "conversation");
    if ((runId !== undefined || conversationId !== undefined) && missionId === undefined) {
      io.stderr("`odyssey usage` with `--run` or `--conversation` requires `--mission <id>`.");
      return { exitCode: 1 };
    }
    ensureDbParentDir(dbPath);
    const store = new MonolithStore({ dbPath });
    try {
      const records =
        missionId !== undefined
          ? store.listUsage(missionId, {
              ...(runId !== undefined ? { runId } : {}),
              ...(conversationId !== undefined ? { conversationId } : {}),
            })
          : store
              .listMissions()
              .flatMap((m) => store.listUsage(m.missionId));
      const scopeParts = [
        missionId ? `mission=${missionId}` : "all missions",
        runId ? `run=${runId}` : null,
        conversationId ? `conversation=${conversationId}` : null,
      ].filter((x): x is string => x !== null);
      const scopeLabel = scopeParts.join(", ");
      if (jsonOutput) {
        io.stdout(
          JSON.stringify(
            {
              dbPath,
              scope: {
                missionId: missionId ?? null,
                runId: runId ?? null,
                conversationId: conversationId ?? null,
              },
              summary: aggregateUsageRecords(records),
              records,
            },
            null,
            2,
          ),
        );
      } else {
        io.stdout(formatUsageReport({ scopeLabel, records }));
      }
      return { exitCode: 0 };
    } finally {
      store.close();
    }
  }

  // 7. missions
  if (parsed.command === "missions") {
    ensureDbParentDir(dbPath);
    const store = new MonolithStore({ dbPath });
    try {
      const list = store.listMissions().map((mission) => ({
        mission,
        runs: store.listRuns(mission.missionId),
        conversations: store.listConversations(mission.missionId),
      }));
      if (jsonOutput) {
        io.stdout(JSON.stringify({ dbPath, missions: list }, null, 2));
      } else {
        io.stdout(formatMissions(list));
      }
      return { exitCode: 0 };
    } finally {
      store.close();
    }
  }

  // 8. inspect
  if (parsed.command === "inspect") {
    const missionId = getOne(parsed, "mission");
    const runId = getOne(parsed, "run");
    if (!missionId || !runId) {
      io.stderr("`odyssey inspect` requires `--mission <id>` and `--run <runId>`.");
      return { exitCode: 1 };
    }
    ensureDbParentDir(dbPath);
    const store = new MonolithStore({ dbPath });
    try {
      const view = store.getRunInspectionView(missionId, runId);
      if (view === null) {
        const msg = `Run "${runId}" was not found in mission "${missionId}".`;
        if (jsonOutput) {
          io.stdout(JSON.stringify({ ok: false, error: msg }, null, 2));
        } else {
          io.stderr(msg);
        }
        return { exitCode: 1 };
      }
      if (jsonOutput) {
        io.stdout(JSON.stringify(view, null, 2));
      } else if (verboseOutput) {
        io.stdout(formatInspectionView(view));
      } else {
        const domainId = view.run.pinned.domainId;
        io.stdout(
          formatRunSummary(buildRunSummary(summaryInputFromInspection(view), registry.get(domainId))),
        );
      }
      return { exitCode: 0 };
    } finally {
      store.close();
    }
  }

  // 8a. serve — local-only single-user web workspace (loopback only; every API call needs the session token).
  if (parsed.command === "serve") {
    const connectionsBase = explicitDatabase === undefined && basename(dbPath) === ACTIVE_DATABASE_FILENAME ? join(dirname(dbPath), LEGACY_DATABASE_FILENAME) : dbPath;
    ensureDbParentDir(dbPath);
    const store = new MonolithStore({ dbPath });
    const selection = resolveCliHalSelection(parsed, "assessment");
    // Fail fast on invalid context flags instead of failing later inside a mission request.
    try {
      buildContextRuntimeFromArgs(parsed, selection);
    } catch (error) {
      io.stderr(error instanceof Error ? error.message : String(error));
      return { exitCode: 1 };
    }
    const explicitRoots = getAll(parsed, "allow-root");
    const allowedFixtureRoots = explicitRoots.length > 0 ? explicitRoots.map((root) => resolve(root)) : [resolve("fixtures")];
    const settingsPath = resolve(dbPath, "..", "odyssey-web-settings.json");
    const settingsStore: WebSettingsStore = {
      inspect:()=>{
        const config=readWebSettings(settingsPath);
        return {status:config.status,ignored:config.status==="ok"?config.ignored.length:0};
      },
      load: () => loadWebSettings(settingsPath),
      save: (settings) => {
        writeFileSync(settingsPath, JSON.stringify(settings, null, 2));
      },
    };
    const startup=selection;
    const connections=new ConnectionDesk({
      file:dbPath===":memory:"?dbPath:connectionsBase+".connections.sqlite",
      locked:getOne(parsed,"hal-profile")==="mock",
      hosts:getAll(parsed,"allow-host"),env:deps?.env??process.env,
      profiles:listAvailableProfiles(startup.config),
      testConnection:async binding=>{
        const missionId="general";
        const supervisor=new ChandraSupervisor(createM1ProviderPolicy({
          missionId,allowedFixtureRoots,allowedProviderHosts:[binding.host],allowedDataClasses:["operator-conversation"],
        }));
        const transport=createGatedHalTransport({supervisor,store,reserve:binding.reserve,
          ...(deps?.transport?{transport:deps.transport}:{}),...(deps?.fetchImpl?{fetchImpl:deps.fetchImpl}:{})});
        const env=binding.credential?{ODYSSEY_KEYRING:(await binding.credential())??undefined}:deps?.env??process.env;
        const result=await listProviderModels({profile:{...binding.profile,maxRetries:0,timeoutMs:10000},missionId,transport,env});
        return result.ok && result.source==="provider-api";
      },
      ...(startup.mode==="provider"?{startup:startup.profile}:{}),
    });
    const heuristicRegistry = createReasoningRegistry(registry);
    const roots=resolveExtensionSourceRoots({repositoryRoot:process.cwd(),runtimeDirectory:dirname(resolve(dbPath))});
    const operationalMcp = !deps && getOne(parsed,"hal-profile")!=="mock"
      ? new OperationalMcpRegistry({runtimeDir:dirname(resolve(dbPath)),desktop:{home:homedir(),platform:process.platform,env:process.env},store})
      : undefined;
    if(!deps && getOne(parsed,"hal-profile")!=="mock" && !parsed.booleans.has("no-docker")){
      const dockerState=await ensureDockerRunning({
        autoStart:true,
        onProgress:line=>io.stderr(`${line}\n`),
      });
      if(!dockerState.running){
        io.stderr(`${dockerState.message}\n`);
      }
    }
    if(!deps && getOne(parsed,"hal-profile")!=="mock" && !parsed.booleans.has("offline") && !parsed.booleans.has("no-update-check")){
      void maybeCheckForUpdatesOnStartup({
        runtimeDir: dirname(resolve(dbPath)),
        onNotice: (line) => io.stderr(`${line}\n`),
      });
    }
    if(getOne(parsed,"hal-profile")!=="mock")io.stderr("Checking local Docker worker qualification…\n");
    const configured=await configuredOperations(parsed,store,deps,operationalMcp);
    if(configured)io.stderr(configured.options.worker?`Docker analysis worker ready (${configured.options.worker.qualification.imageId}).\n`:"Docker analysis worker unavailable; see /capabilities.\n");
    if(operationalMcp){
      const detected=operationalMcp.listServers();
      if(detected.length>0){
        const enabledNames=detected.filter(s=>s.enabled).map(s=>s.id);
        io.stderr(`Operational MCP servers detected: ${detected.map(s=>`${s.id}${s.enabled?" [enabled]":""}`).join(", ")}${enabledNames.length?"":" (enable in Settings → Integrations)"}.\n`);
        // Warm up enabled MCP tool schemas in the background so HAL gets exact signatures on Turn 1 without wasting an odyssey_mcp_list call.
        const needsWarmup=detected.some(s=>s.enabled&&(!s.cachedTools?.length||s.cachedTools.some(t=>t.params===undefined)));
        if(needsWarmup){
          void operationalMcp.probeAllEnabled({missionId:"general",runId:null,timeoutMs:8_000}).catch(()=>{});
        }
      }
    }
    const workflowDesk=configured?new WorkflowProposalDesk(store,registry,()=>connections.state().revision,
      ()=>configured.definitions().filter(tool=>!tool.readOnly&&!tool.draftOnly).map(tool=>tool.name),()=>configured.options.worker?.qualification.imageId):undefined;
    const operations=configured&&workflowDesk?new OperationalTools(store,{...configured.options,proposals:workflowDesk}):configured;
    const mcpDesk=new McpDesk({store,roots,...(operations?{operations}:{}),...(operationalMcp?{operationalMcp}:{}),profiles:()=>{
      const pair=connections.resolve();
      return {hal:toolProfile(pair.hal),sal:toolProfile(pair.sal)};
    },home:homedir(),platform:process.platform,env:process.env,
      runtime:dirname(resolve(dbPath)),locked:getOne(parsed,"hal-profile")==="mock",
      ...(deps?.fetchImpl?{fetchImpl:deps.fetchImpl}:{})});
    const server = await startOdysseyWeb({
      ...(workflowDesk?{workflowDesk}:{}),
      engagementDesk: new EngagementDesk(store, registry, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        { originalStore: fileFieldOriginalStore(join(dirname(resolve(dbPath)), "field-evidence")), ...(configured?.options.worker ? { worker: configured.options.worker } : {}),
          // A field survey without a local model reasons on the HAL connection active in this workstation.
          // A survey advances in slices here: the page asks for the next one and shows the mission report while it runs (ADR 0091).
          advanceSliceMs: 15_000,
          provider: () => { const hal = connections.resolve().hal; return hal ? { profile: hal.profile, env: deps?.env ?? process.env,
            ...(hal.credential ? { credential: hal.credential } : {}), ...(deps?.transport ? { transport: deps.transport } : {}) } : undefined; } }),
      ...(getOne(parsed,"hal-profile")==="mock"?{}:{caveman:new Caveman()}),
      mcpDesk,
      store,
      registry,
      allowedFixtureRoots,
      // One reasoning registry shared with the harness: the integrated source-code-review producer
      // definitions that mission runs evaluate, then the offline demonstration definitions. Cognition
      // inspects the same registry the runs use.
      heuristicRegistry,
      staticRoot: resolve("src/web/static"),
      connections,
      settingsStore,
      dbPath,
      // Extension catalogue sources: built-in `knowledge/` roots plus `<runtime dir>/extensions`.
      extensionSourceRoots:roots,
      listProviderProfiles: () => {
        const profiles = listAvailableProfiles(selection.config);
        const activeId=connections.resolve().hal?.profile.id??null;
        return profiles.map((p) => {
          let baseUrlHost: string | null = null;
          try {
            baseUrlHost = new URL(p.baseUrl).host;
          } catch {
            baseUrlHost = null;
          }
          const envVar = p.apiKeyEnv;
          const configured = envVar === null ? true : Boolean(process.env[envVar] && process.env[envVar]?.trim());
          return {
            name: p.id,
            protocol: p.protocol,
            model: p.model,
            baseUrlHost,
            authKind: envVar === null ? "none-local" : (p.authHeader ?? "Authorization"),
            credentialEnvVar: envVar,
            credentialConfigured: configured,
            builtIn: true,
            active: p.id === activeId,
            contextWindowTokens: p.contextWindowTokens ?? null,
          };
        });
      },
      log: (message) => io.stdout(`${message}\n`),
      openMission: (() => {
        let activeSalQueueState: { readonly critic: SalCritic | null; readonly sharedWithHal: boolean } = {
          critic: null,
          sharedWithHal: false,
        };
        let activeMemoryRuntime: import("../hal/runtime.ts").HalRuntime | null = null;
        const salQueueWorker = new SalReviewQueueWorker({
          store,
          getCritic: () => activeSalQueueState,
        });
        const memoryDistiller = new ConversationMemoryDistiller({
          store,
          getRuntime: () => activeMemoryRuntime,
        });
        return (missionId: string, options: Parameters<import("../web/api.ts").WebDeps["openMission"]>[1]) => {
          const bindings=connections.resolve();
          const {hal,sal}=bindings;
          const common={configPath:startup.configPath,config:startup.config};
          const selection:CliHalSelection=hal?{...common,mode:"provider",profile:hal.profile,
            snapshot:buildEffectiveProviderSnapshot(hal.profile),allowedProviderHosts:[hal.host]}:{...common,mode:"mock"};
          const approvedOperations=options.workflowToolNames!==undefined&&configured?new OperationalTools(store,{...configured.options,approvedToolNames:options.workflowToolNames}):undefined;
          const { supervisor, halRuntime, salCritic, knowledgeSource, informationalSource, operationalStatus } = buildPolicyAndRuntime({
            missionId,
            allowedFixtureRoots,
            ...(options.limits === null ? {} : { limits: options.limits }),
            selection,
            store,
            ...(deps ? { deps } : {}),
            bindings,
            ...(approvedOperations?{operations:approvedOperations}:{tools:mcpDesk.tools}),
            ...(options.workflowSkillPins?{workflowSkillPins:options.workflowSkillPins}:{}),
            sal: options.sal && (!hal||!!sal),
            salPost: !!options.salPost && (!hal||!!sal),
            knowledge: options.knowledge === true,
            informationalMcp: options.informationalMcp ?? null,
          });
          if (selection.mode === "provider" && halRuntime && !halRuntime.identity.syntheticMock) {
            activeMemoryRuntime = halRuntime;
          } else {
            activeMemoryRuntime = null;
          }
          const salSharedWithHalNow = !!sal && !!hal && sal.connectionId === hal.connectionId && sal.profile.model === hal.profile.model;
          if (salCritic) {
            activeSalQueueState = { critic: salCritic, sharedWithHal: salSharedWithHalNow };
          } else if (selection.mode === "provider" && sal && sal.ready && salSharedWithHalNow) {
            const bgRuntime = buildPolicyAndRuntime({
              missionId,
              allowedFixtureRoots,
              selection,
              store,
              ...(deps ? { deps } : {}),
              bindings,
              sal: true,
            });
            activeSalQueueState = { critic: bgRuntime.salCritic ?? null, sharedWithHal: true };
          } else if (selection.mode === "provider" && sal && sal.ready && !salSharedWithHalNow) {
            const bgRuntime = buildPolicyAndRuntime({
              missionId,
              allowedFixtureRoots,
              selection,
              store,
              ...(deps ? { deps } : {}),
              bindings,
              sal: true,
            });
            activeSalQueueState = { critic: bgRuntime.salCritic ?? null, sharedWithHal: false };
          } else {
            activeSalQueueState = { critic: null, sharedWithHal: false };
          }
        // M3.2B-3: per-consumer context budgets come from the workspace settings when configured there
        // (settings take precedence over serve flags); otherwise from the serve flags. Legacy limits apply
        // when neither is configured. The provider window is, in order, the workspace declaration, the
        // serve flag, or the profile's declared value — never inferred.
        const parsedRuntime = buildContextRuntimeFromArgs(parsed, selection);
        const contextRuntime = sal && getOne(parsed,"provider-context-window")===undefined
          ? {...parsedRuntime,providerContextWindowTokens:{...parsedRuntime.providerContextWindowTokens,sal:sal.profile.contextWindowTokens??null}}
          : parsedRuntime;
        const contextConfiguration =
          options.contextConfiguration ?? contextRuntime.contextConfiguration;
        const workspaceWindows = options.providerContextWindowTokens;
        const providerContextWindowTokens =
          workspaceWindows !== undefined && workspaceWindows !== null
            ? {
                hal: workspaceWindows.hal !== undefined ? workspaceWindows.hal : (contextRuntime.providerContextWindowTokens.hal ?? null),
                sal: workspaceWindows.sal !== undefined ? workspaceWindows.sal : (contextRuntime.providerContextWindowTokens.sal ?? null),
              }
            : contextRuntime.providerContextWindowTokens;
        const harness = new OdysseyHarness({
          store,
          supervisor,
          registry,
          heuristicRegistry,
          ...(halRuntime ? { halRuntime } : {}),
          operationalStatus,
          ...(options.workflowSkillPins?.length?{explicitReferenceIds:validateSkillPins(store,options.workflowSkillPins).flatMap(entry=>entry.manifest.references.map(ref=>ref.referenceId))}:{}),
          ...(salCritic ? { salCritic } : {}),
          salQueueWorker,
          memoryDistiller,
          ...(knowledgeSource ? { knowledgeSource } : {}),
          ...(informationalSource ? { informationalSource } : {}),
          ...(contextConfiguration !== null && contextConfiguration !== undefined ? { contextConfiguration } : {}),
          ...contextRuntimeSpread({
            ...contextRuntime,
            contextConfiguration: contextConfiguration ?? null,
            providerContextWindowTokens,
          }),
        });
        const endpointHost =
          selection.mode === "provider"
            ? (selection.allowedProviderHosts[0] ?? null)
            : null;
        const envVar = selection.mode === "provider" ? selection.profile.apiKeyEnv : null;
        const credConfigured = hal?.ready??false;
        const salConfigured = selection.mode === "provider" && !!sal && !!sal.ready;
        const salSharedWithHal = !!sal && !!hal && sal.connectionId === hal.connectionId && sal.profile.model === hal.profile.model;
        return {
          harness,
          halModel: halRuntime?.identity.modelIdentity ?? "odyssey-mock-deterministic-v1",
          halIsMock: selection.mode === "mock",
          salAvailable: salCritic !== undefined || salConfigured,
          salReady: (salCritic !== undefined || salConfigured) && !!sal?.ready,
          salModel: sal?.profile.model ?? null,
          salProvider: sal?.profile.label ?? null,
          salSharedWithHal,
          halProvider: selection.mode === "provider" ? selection.profile.label : "Offline deterministic mock",
          halProfileName: selection.mode === "provider" ? selection.profile.id : "mock",
          halProtocol: selection.mode === "provider" ? selection.profile.protocol : "mock",
          halEndpointHost: endpointHost,
          halCredentialEnvVar: hal?.credential?null:envVar,
          providerLimits: {hal:profileOutputLimit(hal?.profile),sal:profileOutputLimit(sal?.profile)},
          salContextWindowTokens:contextRuntime.providerContextWindowTokens.sal??null,
          halCredentialConfigured: credConfigured,
          halContextWindowTokens:contextRuntime.providerContextWindowTokens.hal??null,
          allowedCapabilities: supervisor.getPolicy().allowedCapabilities,
        };
        };
      })(),
      planFixtureDir: (directory) => {
        const kinds = registry.listCapabilities().flatMap((capability) => capability.declaration.supportedArtifactKinds);
        const listed = listFixtureDirArtifacts(resolveFixtureDirectory(directory, allowedFixtureRoots) ?? directory, allowedFixtureRoots, kinds);
        return listed.length === 0
          ? { ok: false, error: "That folder holds no evidence files that can be read." }
          : { ok: true, artifacts: listed };
      },
      port: parsePortFlag(getOne(parsed, "port")),
    });
    io.stderr(`Serving on ${server.url.replace(/#token=.*/, "")} (local only; the session token is in the link printed above).`);
    io.stdout(`Open: ${server.url}\n`);
    return { exitCode: 0 };
  }

  // 8b. graph — the mission's evidence graph (what was asked, read, concluded, and why)
  if (parsed.command === "graph") {
    const missionId = getOne(parsed, "mission");
    if (!missionId) {
      io.stderr("`odyssey graph` requires `--mission <id>`.");
      return { exitCode: 1 };
    }
    ensureDbParentDir(dbPath);
    const store = new MonolithStore({ dbPath });
    try {
      const mission = store.getMission(missionId);
      if (mission === null) {
        const msg = `Mission "${missionId}" was not found.`;
        if (jsonOutput) {
          io.stdout(JSON.stringify({ ok: false, error: msg }, null, 2));
        } else {
          io.stderr(msg);
        }
        return { exitCode: 1 };
      }
      const runs: MissionGraphRunInput[] = [];
      for (const run of store.listRuns(missionId)) {
        const view = store.getRunInspectionView(missionId, run.runId);
        if (view !== null) runs.push({ view, domain: registry.get(run.pinned.domainId) });
      }
      const graph = buildMissionGraph({ title: mission.title, objective: mission.objective, runs });
      if (jsonOutput) {
        io.stdout(JSON.stringify(graph, null, 2));
      } else {
        io.stdout(formatMissionGraph(graph).join("\n"));
      }
      return { exitCode: 0 };
    } finally {
      store.close();
    }
  }

  // 9. cancel
  if (parsed.command === "cancel") {
    const missionId = getOne(parsed, "mission");
    const runId = getOne(parsed, "run");
    if (!missionId || !runId) {
      io.stderr("`odyssey cancel` requires `--mission <id>` and `--run <runId>`.");
      return { exitCode: 1 };
    }
    const reason = getOne(parsed, "reason") ?? "Cancelled via ODYSSEY CLI.";
    ensureDbParentDir(dbPath);
    const store = new MonolithStore({ dbPath });
    try {
      const policy = createDefaultM0Policy({
        missionId,
        allowedFixtureRoots: [resolve("fixtures")],
      });
      const harness = new OdysseyHarness({
        store,
        supervisor: new ChandraSupervisor(policy),
        registry,
      });
      const outcome = harness.cancelRun(missionId, runId, reason);
      if (jsonOutput) {
        io.stdout(JSON.stringify(outcome, null, 2));
      } else {
        io.stdout(formatCancelOutcome(outcome));
      }
      return { exitCode: outcome.recorded ? 0 : 1 };
    } finally {
      store.close();
    }
  }

  // 10. resume
  if (parsed.command === "resume") {
    const missionId = getOne(parsed, "mission");
    const runId = getOne(parsed, "run");
    if (!missionId || !runId) {
      io.stderr("`odyssey resume` requires `--mission <id>` and `--run <runId>`.");
      return { exitCode: 1 };
    }
    let selection: CliHalSelection;
    let contextRuntime: ContextRuntimeOptions;
    let calculations: readonly CalculationRequest[];
    try {
      selection = resolveCliHalSelection(parsed, "assessment");
      contextRuntime = buildContextRuntimeFromArgs(parsed, selection);
      calculations = parseCalculateFlag(parsed, registry);
    } catch (error) {
      io.stderr(error instanceof Error ? error.message : String(error));
      return { exitCode: 1 };
    }

    const allowRoots = getAll(parsed, "allow-root");
    const allowedFixtureRoots =
      allowRoots.length > 0
        ? allowRoots.map((r) => resolve(r))
        : [resolve("fixtures")];

    ensureDbParentDir(dbPath);
    const store = new MonolithStore({ dbPath });
    try {
      const pinned = store.getRun(missionId, runId)?.pinned.limits ?? M0_DEFAULT_LIMITS;
      const updatedLimits = buildLimitsFromArgs(parsed, pinned);
      const { supervisor, halRuntime, salCritic, knowledgeSource, informationalSource } = buildPolicyAndRuntime({
        missionId,
        allowedFixtureRoots,
        limits: updatedLimits,
        selection,
        store,
        sal: parsed.booleans.has("sal") || parsed.booleans.has("sal-post"),
        salPost: parsed.booleans.has("sal-post"),
        knowledge: parsed.booleans.has("knowledge"),
        informationalMcp: getOne(parsed, "mcp") ?? null,
        ...(deps !== undefined ? { deps } : {}),
      });
      const harness = new OdysseyHarness({
        store,
        supervisor,
        registry,
        ...(halRuntime !== undefined ? { halRuntime } : {}),
        ...(salCritic !== undefined ? { salCritic } : {}),
        ...(knowledgeSource !== undefined ? { knowledgeSource } : {}),
        ...(informationalSource !== undefined ? { informationalSource } : {}),
        ...contextRuntimeSpread(contextRuntime),
        ...(deps?.now !== undefined ? { now: deps.now } : {}),
      });
      const outcome = await harness.resumeRun({
        missionId,
        runId,
        updatedLimits,
        ...(calculations.length > 0 ? { calculations } : {}),
      });
      if (jsonOutput) {
        io.stdout(JSON.stringify(outcome, null, 2));
      } else if (verboseOutput) {
        io.stdout(formatRunOutcome(outcome));
      } else {
        io.stdout(formatRunOutcomeSummary(outcome, store, registry));
      }
      if (outcome.ok) return { exitCode: 0 };
      if (outcome.state === "suspended") return { exitCode: 2 };
      return { exitCode: 1 };
    } catch (error) {
      io.stderr(error instanceof Error ? error.message : String(error));
      return { exitCode: 1 };
    } finally {
      store.close();
    }
  }

  // 11. run
  if (parsed.command === "run") {
    const missionId = getOne(parsed, "mission");
    const domainId = getOne(parsed, "domain");
    if (!missionId || !domainId) {
      io.stderr("`odyssey run` requires `--mission <id>` and `--domain <domainId>`.");
      return { exitCode: 1 };
    }

    const allowRoots = getAll(parsed, "allow-root");
    const allowedFixtureRoots =
      allowRoots.length > 0
        ? allowRoots.map((r) => resolve(r))
        : [resolve("fixtures")];

    const registered = registry.get(domainId);
    const supportedArtifactKinds = registered?.declaration.supportedArtifactKinds ?? [];

    let limits: ContextLimits;
    let selection: CliHalSelection;
    let contextRuntime: ContextRuntimeOptions;
    let artifacts: PlannedArtifactRef[] = [];
    let calculations: readonly CalculationRequest[] = [];
    try {
      limits = buildLimitsFromArgs(parsed, M0_DEFAULT_LIMITS);
      selection = resolveCliHalSelection(parsed, "assessment");
      contextRuntime = buildContextRuntimeFromArgs(parsed, selection);
      calculations = parseCalculateFlag(parsed, registry);
      for (const spec of getAll(parsed, "artifact")) {
        artifacts.push(parseArtifactSpec(spec));
      }
      for (const dir of getAll(parsed, "fixture-dir")) {
        artifacts.push(...listFixtureDirArtifacts(dir, allowedFixtureRoots, supportedArtifactKinds));
      }
    } catch (error) {
      io.stderr(error instanceof Error ? error.message : String(error));
      return { exitCode: 1 };
    }

    const domainRevision =
      getOne(parsed, "revision") ?? registered?.declaration.domainRevision ?? "0.0";
    const dcsVersion =
      getOne(parsed, "dcs") ?? registered?.declaration.dcsVersion ?? "0.1";
    const questionId =
      getOne(parsed, "question") ??
      registered?.declaration.implementedQuestionIds[0] ??
      "default";
    const objective =
      getOne(parsed, "objective") ??
      `Offline ${domainId}@${domainRevision} assessment (${questionId})`;
    const rawFamily = getOne(parsed, "family");
    const missionFamily =
      rawFamily === undefined
        ? null
        : (MISSION_FAMILIES as readonly string[]).includes(rawFamily)
          ? (rawFamily as MissionFamily)
          : "invalid";
    if (missionFamily === "invalid") {
      io.stderr("`odyssey run --family` must be one of: red-teaming, penetration-testing, blue-teaming, purple-teaming.");
      return { exitCode: 1 };
    }
    const runId = getOne(parsed, "run-id");
    const parentRunId = getOne(parsed, "parent-run") ?? null;

    ensureDbParentDir(dbPath);
    const store = new MonolithStore({ dbPath });
    try {
      const { supervisor, halRuntime, salCritic, knowledgeSource, informationalSource } = buildPolicyAndRuntime({
        missionId,
        allowedFixtureRoots,
        limits,
        selection,
        store,
        sal: parsed.booleans.has("sal") || parsed.booleans.has("sal-post"),
        salPost: parsed.booleans.has("sal-post"),
        knowledge: parsed.booleans.has("knowledge"),
        informationalMcp: getOne(parsed, "mcp") ?? null,
        ...(deps !== undefined ? { deps } : {}),
      });
      const harness = new OdysseyHarness({
        store,
        supervisor,
        registry,
        ...(halRuntime !== undefined ? { halRuntime } : {}),
        ...(salCritic !== undefined ? { salCritic } : {}),
        ...(knowledgeSource !== undefined ? { knowledgeSource } : {}),
        ...(informationalSource !== undefined ? { informationalSource } : {}),
        ...contextRuntimeSpread(contextRuntime),
        ...(deps?.now !== undefined ? { now: deps.now } : {}),
      });

      const outcome =
        parentRunId !== null
          ? await harness.reassessRun({
              missionId,
              parentRunId,
              ...(getOne(parsed, "objective") !== undefined ? { objective } : {}),
              artifacts,
              limits,
              ...(runId !== undefined ? { runId } : {}),
              ...(calculations.length > 0 ? { calculations } : {}),
            })
          : await harness.runAssessment({
              missionId,
              objective: getOne(parsed, "objective") ?? store.getMission(missionId)?.objective ?? objective,
              missionFamily,
              domainId,
              domainRevision,
              dcsVersion,
              questionId,
              artifacts,
              limits,
              ...(runId !== undefined ? { runId } : {}),
              ...(calculations.length > 0 ? { calculations } : {}),
            });

      if (jsonOutput) {
        io.stdout(JSON.stringify(outcome, null, 2));
      } else if (verboseOutput) {
        io.stdout(formatRunOutcome(outcome));
      } else {
        io.stdout(formatRunOutcomeSummary(outcome, store, registry));
      }

      if (outcome.ok) return { exitCode: 0 };
      if (outcome.state === "suspended") return { exitCode: 2 };
      return { exitCode: 1 };
    } catch (error) {
      io.stderr(error instanceof Error ? error.message : String(error));
      return { exitCode: 1 };
    } finally {
      store.close();
    }
  }

  // 12. setup / doctor — repeatable local installation and health report (offline, idempotent).
  const runtimeDbPath = dbPath;
  if (parsed.command === "setup") {
    return runSetupCommand({ parsed, io, context: { jsonOutput, ...(deps !== undefined ? { deps } : {}), dbPath: runtimeDbPath } });
  }
  if (parsed.command === "doctor") {
    return runDoctorCommand({
      parsed, io, context: { jsonOutput, ...(deps !== undefined ? { deps } : {}), dbPath: runtimeDbPath },
      // Only the explicit flag asks local services to identify themselves; nothing is started or contacted otherwise.
      ...(parsed.booleans.has("probe-host")
        ? { probes: async (inventory) => probeHostServices(deps?.hostCommand ?? runHostCommand, resolveHostProbePaths(inventory), () => listHostOllamaModels(deps)) }
        : {}),
    });
  }

  // 13. addons / skills / plugins / mcp / knowledge — the extension catalogue (versioned, pinned, verified).
  if (
    parsed.command === "addons" ||
    parsed.command === "skills" ||
    parsed.command === "plugins" ||
    parsed.command === "mcp" ||
    parsed.command === "knowledge"
  ) {
    return runAddonsCommand(parsed, io, { jsonOutput, ...(deps !== undefined ? { deps } : {}), dbPath: runtimeDbPath });
  }

  io.stderr(`Unknown command "${parsed.command}". Run \`odyssey --help\` for usage.`);
  return { exitCode: 1 };
}
