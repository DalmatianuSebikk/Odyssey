/**
 * `odyssey addons | skills | plugins | mcp | knowledge` (M3.2B-2).
 *
 * One extension catalogue behind several operator-facing commands:
 *
 * - `addons list|inspect|verify|install|update|enable|disable|remove` manage every extension type.
 * - `skills install <id>` / `plugins install <id>` are the same catalogue operation restricted to
 *   one type: a skill is reviewed Markdown reference material (never executed); a plugin is
 *   metadata plus compatibility validation of a bounded interface (no third-party code runs).
 * - `mcp install|inspect|list|read` manage informational MCP servers (resources only, CHANDRA-gated);
 *   `mcp fixture` starts the offline synthetic fixture server on loopback for demonstrations.
 * - `knowledge list|coverage|inspect|sync` cover reviewed knowledge. `sync` is local-only: it re-verifies
 *   installed content and installs approved built-ins from the local repository. It never uses
 *   the network; changing pinned content means changing the local source revision.
 * - `knowledge sync-remote --pin <pin.json> --mission <id>` is the only command that fetches anything: one
 *   explicitly version-pinned informational package from the exact host the pin names, under the
 *   dedicated `knowledge.sync-remote` capability and egress policy. It installs the package
 *   disabled and pending an operator review.
 *
 * Every mutation is explicit and recorded in the catalogue event log. Nothing is
 * executed or enabled implicitly, and updates are exact-version pins.
 */
import { localReference } from "./local-reference.ts";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

import {
  ChandraSupervisor,
  createDefaultM0Policy,
  createKnowledgeSyncPolicy,
  MCP_INFORMATIONAL_CAPABILITY,
} from "../chandra/index.ts";
import type { ExtensionLockEntry, ExtensionType } from "../contracts/index.ts";
import { createExtensionCatalogue, resolveExtensionSourceRoots, type ExtensionCatalogue } from "../extensions/catalogue.ts";
import { canonicalManifestHash } from "../extensions/manifest.ts";
import { readRemotePinFile, type RemotePin } from "../extensions/remote-pin.ts";
import { createDefaultRemoteFetch, syncRemoteExtension } from "../extensions/remote-sync.ts";
import { findExcludedExtension, REVIEWED_EXCLUDED_EXTENSIONS } from "../extensions/reviewed-sources.ts";
import { parseReviewInput, resolveEffectiveReview, ReviewInputError, type ReviewInput } from "../extensions/review.ts";
import { currentHostEnvironment } from "../extensions/verify.ts";
import { buildKnowledgeCoverage } from "../knowledge/coverage.ts";
import { createCatalogueKnowledgeSource } from "../knowledge/catalogue-source.ts";
import { KNOWLEDGE_SECTION_SELECTION_METHOD } from "../knowledge/section-relevance.ts";
import { loadMcpServerConfig } from "../mcp/client.ts";
import { buildMcpLifecycleReport, MCP_LIFECYCLE_BOUNDARY, MCP_LIFECYCLE_STATES } from "../mcp/lifecycle.ts";
import { FIXTURE_MCP_RESOURCES, startFixtureMcpServer } from "../mcp/fixture.ts";
import { MonolithStore } from "../monolith/index.ts";
import { createInformationalMcpClient, resolveInformationalMcp } from "./informational.ts";
import type { CliExecutionResult, CliIo, ParsedArgs } from "./main.ts";
import type { CommandContext } from "./setup.ts";

const KNOWLEDGE_TYPES = new Set(["skill", "knowledge-pack"]);

interface OpenedCatalogue {
  readonly store: MonolithStore;
  readonly catalogue: ExtensionCatalogue;
  readonly persistent: boolean;
}

function getOne(parsed: ParsedArgs, name: string): string | undefined {
  const values = parsed.flags.get(name);
  return values && values.length > 0 ? values[values.length - 1] : undefined;
}

/** Read-only commands on a missing database use an in-memory store so they never create files. */
function openCatalogue(dbPath: string, create: boolean): OpenedCatalogue {
  const resolvedPath = resolve(dbPath);
  const persistent = create || existsSync(resolvedPath);
  if (persistent) {
    mkdirSync(dirname(resolvedPath), { recursive: true });
  }
  const store = new MonolithStore({ dbPath: persistent ? resolvedPath : ":memory:" });
  const catalogue = createExtensionCatalogue({
    store,
    sourceRoots: resolveExtensionSourceRoots({ repositoryRoot: process.cwd(), runtimeDirectory: dirname(resolvedPath) }),
  });
  return { store, catalogue, persistent };
}

function fail(io: CliIo, jsonOutput: boolean, message: string, payload?: unknown): CliExecutionResult {
  if (jsonOutput) {
    io.stdout(JSON.stringify({ ok: false, error: message, ...(payload !== undefined ? { result: payload } : {}) }, null, 2));
  } else {
    io.stderr(message);
  }
  return { exitCode: 1 };
}

function emit(io: CliIo, jsonOutput: boolean, payload: unknown, text: string): CliExecutionResult {
  io.stdout(jsonOutput ? JSON.stringify(payload, null, 2) : text);
  return { exitCode: 0 };
}

function issueText(issues: readonly { readonly code: string; readonly message: string }[]): string {
  return issues.length === 0 ? "none" : issues.map((issue) => `${issue.code}: ${issue.message}`).join("; ");
}

function describeInstalled(entry: ExtensionLockEntry, catalogue: ExtensionCatalogue | null = null): Record<string, unknown> {
  const effective = catalogue?.reviewStatus(entry.extensionId) ?? null;
  return {
    extensionId: entry.extensionId,
    type: entry.type,
    version: entry.version,
    activation: entry.activation,
    compatible: entry.compatibility.status === "compatible",
    issues: entry.compatibility.issues,
    manifestHash: entry.manifestHash,
    installedAt: entry.installedAt,
    reviewStatus: effective?.status ?? entry.manifest.review.status,
    reviewOrigin: effective?.origin ?? null,
    lifecycle: catalogue?.lifecycle(entry.extensionId) ?? null,
    licence: entry.manifest.source.licence.spdx,
    repository: entry.manifest.source.repository,
    revision: entry.manifest.source.revision,
    dependencies: entry.manifest.dependencies,
    capabilities: entry.manifest.capabilities,
    execution: entry.manifest.execution,
    referenceCount: entry.manifest.references.length,
  };
}

function describeAvailable(source: ReturnType<ExtensionCatalogue["listAvailable"]>[number]): Record<string, unknown> {
  const manifest = source.manifest;
  const exclusion = manifest === null ? null : findExcludedExtension(manifest.extensionId);
  return {
    extensionId: source.extensionId,
    type: manifest?.type ?? null,
    version: manifest?.version ?? null,
    reviewStatus: manifest?.review.status ?? null,
    licence: manifest?.source.licence.spdx ?? null,
    referenceCount: manifest?.references.length ?? 0,
    domains: manifest?.applicability.domains ?? [],
    missionFamilies: manifest?.applicability.missionFamilies ?? null,
    issues: source.issues,
    duplicateIdentity: source.duplicateIdentity,
    excluded: exclusion === null ? null : { reason: exclusion.reason, repository: exclusion.repository },
  };
}

function catalogueListing(opened: OpenedCatalogue): Record<string, unknown> {
  const installed = opened.store.listExtensions();
  const installedIds = new Set(installed.map((entry) => entry.extensionId));
  return {
    available: opened.catalogue.listAvailable().map((source) => ({
      ...describeAvailable(source),
      installed: source.extensionId !== null && installedIds.has(source.extensionId),
    })),
    installed: installed.map((entry) => describeInstalled(entry, opened.catalogue)),
    events: opened.persistent ? opened.store.listExtensionEvents(40) : [],
    reviewedExcluded: REVIEWED_EXCLUDED_EXTENSIONS.map((record) => ({ extensionId: record.extensionId, repository: record.repository, reason: record.reason })),
  };
}

function formatListing(listing: Record<string, unknown>): string {
  const available = listing.available as Record<string, unknown>[];
  const installed = listing.installed as Record<string, unknown>[];
  const lines: string[] = ["Available extensions (local source roots; nothing fetched):"];
  for (const item of available) {
    const issues = item.issues as readonly { readonly code: string }[];
    const flags = [item.installed ? "installed" : "not installed", item.reviewStatus === "approved" ? "approved" : `review:${String(item.reviewStatus)}`];
    if (item.excluded !== null) flags.push("EXCLUDED");
    if (item.duplicateIdentity === true) flags.push("duplicate-identity");
    if (issues.length > 0) flags.push(`issues: ${issues.map((issue) => issue.code).join(",")}`);
    lines.push(`  ${String(item.extensionId)}@${String(item.version)} [${String(item.type)}] ${flags.join("; ")}`);
  }
  lines.push("", "Installed (lock entries):");
  if (installed.length === 0) lines.push("  none");
  for (const item of installed) {
    lines.push(`  ${String(item.extensionId)}@${String(item.version)} ${String(item.activation)} ${item.compatible === true ? "compatible" : "INCOMPATIBLE"} review=${String(item.reviewStatus)}${item.lifecycle ? ` lifecycle=${String(item.lifecycle)}` : ""} licence=${String(item.licence)}`);
  }
  const excluded = (listing.reviewedExcluded ?? []) as Record<string, unknown>[];
  if (excluded.length > 0) {
    lines.push("", "Reviewed and excluded (install is refused):");
    for (const item of excluded) lines.push(`  ${String(item.extensionId)} — ${String(item.repository)}: ${String(item.reason)}`);
  }
  const events = listing.events as Record<string, unknown>[];
  if (events.length > 0) {
    lines.push("", "Recent catalogue events:");
    for (const event of events) lines.push(`  #${String(event.sequence)} ${String(event.recordedAt)} ${String(event.extensionId ?? "-")} ${String(event.action)} ${String(event.decision)} ${String(event.reasonCode)}`);
  }
  return lines.join("\n");
}

async function mutate(
  parsed: ParsedArgs,
  io: CliIo,
  context: CommandContext,
  action: "install" | "update" | "enable" | "disable" | "remove" | "verify",
  expectedType?: ExtensionType,
): Promise<CliExecutionResult> {
  const jsonOutput = context.jsonOutput;
  const target = parsed.operand ?? getOne(parsed, action) ?? getOne(parsed, "id");
  if (action === "verify" && (target === undefined || parsed.booleans.has("all"))) {
    const opened = openCatalogue(context.dbPath, false);
    try {
      const results = opened.catalogue.verifyAll();
      const payload = {
        ok: results.every((result) => result.ok),
        verified: results.map((result) => (result.ok ? { extensionId: result.entry?.extensionId ?? null, compatible: result.decision?.status ?? null, message: result.message } : { extensionId: null, compatible: null, code: result.code, message: result.message })),
      };
      const text = results.length === 0 ? "No extensions installed." : results.map((result) => `${result.ok ? "ok   " : "FAIL "} ${result.message}`).join("\n");
      return emit(io, jsonOutput, payload, text);
    } finally {
      opened.store.close();
    }
  }
  if (target === undefined) {
    return fail(io, jsonOutput, `\`odyssey ${parsed.command} ${action}\` requires an extension id.`);
  }
  const exclusion = findExcludedExtension(target);
  const refusing = exclusion !== null && (action === "install" || action === "update");
  // A refused install never creates a database; when one exists the catalogue records the rejected attempt.
  const opened = openCatalogue(context.dbPath, action !== "verify" && !refusing);
  try {
    if (refusing) {
      opened.catalogue[action](target);
      return fail(io, jsonOutput, `Refusing to ${action} ${target}: ${String(exclusion?.reason)}`, { code: "review-excluded", extensionId: target });
    }
    if (expectedType !== undefined) {
      const available = opened.catalogue.inspect(target).available?.manifest?.type ?? opened.store.getExtension(target)?.type ?? null;
      if (available !== null && available !== expectedType) {
        return fail(io, jsonOutput, `\`odyssey ${parsed.command}\` only accepts ${expectedType} extensions; ${target} is a ${available}.`, { code: "wrong-type", extensionId: target });
      }
    }
    if (action === "enable" && !parsed.booleans.has("with-dependencies")) {
      const entry = opened.store.getExtension(target);
      if (entry?.type === "knowledge-pack" && !entry.manifest.references.length &&
          entry.manifest.dependencies.some((dep) => opened.store.getExtension(dep.extensionId)?.activation !== "enabled")) {
        return fail(io, jsonOutput, "This pack has no references of its own. Use --with-dependencies to enable its reviewed members.", { code: "inactive-dependencies" });
      }
    }
    const result = action === "enable" && parsed.booleans.has("with-dependencies")
      ? opened.catalogue.enableKnowledgeBundle(target)
      : opened.catalogue[action](target);
    const payload = result.ok
      ? { ok: true, extensionId: target, action, message: result.message, decision: result.decision, installed: result.installed.map((entry) => ({ extensionId: entry.extensionId, version: entry.version, activation: entry.activation, compatible: entry.compatibility.status === "compatible" })) }
      : { ok: false, extensionId: target, action, code: result.code, message: result.message, issues: result.issues };
    if (result.ok) {
      return emit(io, jsonOutput, payload, `${action} ${target}: ${result.message}`);
    }
    return fail(io, jsonOutput, `${action} ${target} refused (${result.code}): ${result.message}\n  issues: ${issueText(result.issues)}`, payload);
  } finally {
    opened.store.close();
  }
}

function inspectExtension(parsed: ParsedArgs, io: CliIo, context: CommandContext): CliExecutionResult {
  const jsonOutput = context.jsonOutput;
  const target = parsed.operand ?? getOne(parsed, "inspect") ?? getOne(parsed, "id");
  if (target === undefined) {
    return fail(io, jsonOutput, `\`odyssey ${parsed.command} inspect\` requires an extension id.`);
  }
  const opened = openCatalogue(context.dbPath, false);
  try {
    const { available, installed } = opened.catalogue.inspect(target);
    const exclusion = findExcludedExtension(target);
    if (available === null && installed === null && exclusion === null) {
      return fail(io, jsonOutput, `No extension "${target}" is available or installed.`, { code: "not-available", extensionId: target });
    }
    const events = opened.persistent ? opened.store.listExtensionEvents(500).filter((event) => event.extensionId === target) : [];
    const effective = installed === null ? null : opened.catalogue.reviewStatus(target);
    const reviews = installed === null || !opened.persistent ? [] : opened.store.listExtensionReviews(target);
    const lifecycle = installed === null ? null : opened.catalogue.lifecycle(target);
    const payload = {
      extensionId: target,
      available: available === null ? null : { contentRoot: available.contentRoot, manifest: available.manifest, issues: available.issues, duplicateIdentity: available.duplicateIdentity },
      installed,
      lifecycle,
      review: effective === null ? null : {
        status: effective.status,
        origin: effective.origin,
        invalidatedByManifestChange: effective.invalidatedByManifestChange,
        note: effective.note,
        latestDecision: effective.decision,
        history: reviews,
      },
      events,
      excluded: exclusion,
      note: "Declared capabilities and manifest contents are metadata, never authorization. Content is read as data; nothing is executed.",
    };
    const manifest = available?.manifest ?? installed?.manifest ?? null;
    const lines: string[] = [`Extension: ${target}`];
    if (exclusion !== null) lines.push(`EXCLUDED: ${exclusion.reason}`);
    if (manifest !== null) {
      lines.push(`Type: ${manifest.type} ${manifest.version} (interface ${manifest.requiredInterfaceVersion})`);
      lines.push(`Shipped review: ${manifest.review.status} ${manifest.review.reviewedAt} by ${manifest.review.reviewer} — ${manifest.review.summary}`);
      lines.push(`Licence: ${manifest.source.licence.spdx}; source ${manifest.source.kind} ${manifest.source.repository ?? ""}@${manifest.source.revision ?? "-"}`);
      lines.push(`Applicability: domains=${manifest.applicability.domains.join(",") || "any"}; families=${manifest.applicability.missionFamilies === "all" ? "all" : manifest.applicability.missionFamilies.join(",")}`);
      lines.push(`Execution: ${manifest.execution}${manifest.boundedInterface === null ? "" : ` (${manifest.boundedInterface})`}; declared capabilities: ${manifest.capabilities.join(", ") || "none"}`);
      lines.push(`Dependencies: ${manifest.dependencies.map((dependency) => `${dependency.extensionId}@${dependency.version}`).join(", ") || "none"}`);
      lines.push(`Files: ${manifest.files.length}; references: ${manifest.references.length}`);
      for (const reference of manifest.references) lines.push(`  [${reference.priority}] ${reference.referenceId} — ${reference.title}`);
      // Operator review needs the inventory, licence, declared applicability and requested capabilities in view.
      if (manifest.files.length > 0) {
        lines.push("File inventory (hash-verified on install and verify):");
        for (const file of manifest.files.slice(0, 40)) lines.push(`  ${file.path} (${file.bytes} B, ${file.sha256.replace(/^sha256:/, "").slice(0, 12)}…)`);
        if (manifest.files.length > 40) lines.push(`  … ${manifest.files.length - 40} more`);
      }
      lines.push(`Requested capabilities: ${manifest.capabilities.length > 0 ? manifest.capabilities.join(", ") : "none (informational content only)"}`);
    }
    if (available !== null) lines.push(`Available issues: ${issueText(available.issues)}${available.duplicateIdentity ? " (duplicate identity)" : ""}`);
    if (lifecycle !== null) lines.push(`Lifecycle state: ${lifecycle}`);
    if (effective !== null) {
      lines.push(`Effective review: ${effective.status} (${effective.origin})${effective.invalidatedByManifestChange ? "; a previous decision does not carry over because the manifest changed" : ""}${effective.note ? ` — ${effective.note}` : ""}`);
      if (effective.decision !== null) lines.push(`Latest operator decision: ${effective.decision.decision} ${effective.decision.recordedAt} by ${effective.decision.reviewer} for manifest ${effective.decision.manifestHash.replace(/^sha256:/, "").slice(0, 12)}… — ${effective.decision.summary}`);
      for (const limitation of effective.decision?.limitations ?? []) lines.push(`  limitation: ${limitation}`);
    }
    if (installed !== null) {
      lines.push(`Installed: ${installed.version} ${installed.activation} ${installed.compatibility.status} (checked ${installed.compatibility.checkedAt}); manifest ${installed.manifestHash}; at ${installed.installedAt}`);
      if (installed.compatibility.issues.length > 0) lines.push(`  issues: ${issueText(installed.compatibility.issues)}`);
    } else {
      lines.push("Installed: no");
    }
    if (events.length > 0) {
      lines.push("Events:");
      for (const event of events) lines.push(`  #${event.sequence} ${event.recordedAt} ${event.action} ${event.decision} ${event.reasonCode} — ${event.reason}`);
    }
    lines.push(payload.note);
    return emit(io, jsonOutput, payload, lines.join("\n"));
  } finally {
    opened.store.close();
  }
}

function mcpList(io: CliIo, context: CommandContext): CliExecutionResult {
  const opened = openCatalogue(context.dbPath, false);
  try {
    const servers = opened.catalogue
      .listAvailable()
      .filter((source) => source.manifest?.type === "mcp-server")
      .map((source) => {
        const installed = source.extensionId === null ? null : opened.store.getExtension(source.extensionId);
        return {
          extensionId: source.extensionId,
          version: source.manifest?.version ?? null,
          installed: installed !== null,
          activation: installed?.activation ?? null,
          config: installed === null ? null : loadMcpServerConfig(installed),
          issues: source.issues,
        };
      });
    const payload = {
      servers,
      excluded: REVIEWED_EXCLUDED_EXTENSIONS.filter((record) => record.extensionId.startsWith("mcp-server.")).map((record) => ({ extensionId: record.extensionId, repository: record.repository, reason: record.reason })),
      boundary: "Informational MCP reads approved resources only (initialize, resources/list, resources/read). tools/*, execution, filesystem mutation and target interaction are never sent.",
    };
    const lines: string[] = ["Informational MCP servers:", ...servers.map((server) => {
      const status = !server.installed ? "not installed" : `${server.activation}${server.config === null ? "; mcp.json invalid" : `; ${server.config.approvedResourceUris.length} approved resource(s); ${server.config.url}`}`;
      return `  ${String(server.extensionId)}@${String(server.version)} — ${status}`;
    })];
    lines.push("Reviewed and excluded (install refused):");
    for (const record of payload.excluded) lines.push(`  ${record.extensionId} (${record.repository}): ${record.reason}`);
    lines.push(payload.boundary);
    return emit(io, context.jsonOutput, payload, lines.join("\n"));
  } finally {
    opened.store.close();
  }
}

/**
 * `odyssey mcp status` exposes the lifecycle states of every informational MCP server
 * from persisted records. With `--mission <id>` it first performs an authorized
 * `resources/list` probe per enabled server under that mission's CHANDRA policy, so
 * "connected" can be confirmed now rather than only from earlier records.
 */
async function mcpStatus(parsed: ParsedArgs, io: CliIo, context: CommandContext): Promise<CliExecutionResult> {
  const jsonOutput = context.jsonOutput;
  const missionId = getOne(parsed, "mission") ?? null;
  const opened = openCatalogue(context.dbPath, false);
  const probes: { extensionId: string; ok: boolean; detail: string; resources: number }[] = [];
  try {
    if (missionId !== null) {
      if (opened.store.getMission(missionId) === null) {
        return fail(io, jsonOutput, `Mission "${missionId}" does not exist in ${context.dbPath}. Informational probes are authorized per mission policy.`, { code: "mission-not-found" });
      }
      for (const server of opened.store.listExtensions().filter((entry) => entry.type === "mcp-server")) {
        let resolved;
        try {
          resolved = resolveInformationalMcp(server.extensionId, opened.store);
        } catch (error) {
          probes.push({ extensionId: server.extensionId, ok: false, detail: error instanceof Error ? error.message : String(error), resources: 0 });
          continue;
        }
        if (resolved === null) continue;
        const base = createDefaultM0Policy({ missionId, allowedFixtureRoots: [resolve("fixtures")] });
        const supervisor = new ChandraSupervisor({
          ...base,
          allowedCapabilities: [...base.allowedCapabilities, MCP_INFORMATIONAL_CAPABILITY],
          informationalEgress: resolved.egress,
        });
        const client = createInformationalMcpClient({
          supervisor,
          store: opened.store,
          ...(context.deps?.mcpFetchImpl !== undefined ? { fetchImpl: context.deps.mcpFetchImpl } : {}),
          ...(context.deps?.now !== undefined ? { now: context.deps.now } : {}),
        });
        const listed = await client.listResources({ server, missionId, runId: null });
        probes.push(
          listed.ok
            ? { extensionId: server.extensionId, ok: true, detail: `resources/list completed (${listed.server?.name ?? "unknown"}@${listed.server?.version ?? "?"}; server declares tools: ${listed.serverDeclaredTools ? "yes, never invoked" : "no"})`, resources: listed.resources.length }
            : { extensionId: server.extensionId, ok: false, detail: `resources/list refused or failed (${listed.errorCode}): ${listed.message}`, resources: 0 },
        );
      }
    }
    const report = buildMcpLifecycleReport(opened.store);
    const database = resolve(context.dbPath);
    const payload = { ...report, database, persistent:opened.persistent, probes, boundary: MCP_LIFECYCLE_BOUNDARY };
    const lines: string[] = ["Informational MCP lifecycle states (from persisted records):",
      "Database: " + database + (opened.persistent ? "" : " (missing, showing an empty in-memory catalogue)")];
    for (const server of report.servers) {
      lines.push(`  ${server.extensionId}@${server.version ?? "?"} — ${!server.installed ? "not installed" : `${server.activation}, ${server.compatible ? "compatible" : "incompatible"}`} — furthest stage: ${server.stage}`);
      if (!server.installed) continue;
      if (server.config !== null) lines.push(`    endpoint: ${server.config.url} (${server.config.approvedResourceUris.length} approved resource URI(s); timeout ${server.config.timeoutMs} ms; max response ${server.config.maxResponseBytes} bytes)`);
      for (const state of MCP_LIFECYCLE_STATES) {
        const evidence = server.states[state];
        lines.push(`    ${state.padEnd(18)} ${evidence.observed ? "yes" : evidence.count > 0 ? "partly" : "no "}  ${evidence.basis}${evidence.count > 0 ? ` [${evidence.count}]` : ""}`);
      }
      for (const resource of server.resources) {
        lines.push(`    resource ${resource.uri} ${resource.approved ? "approved" : "NOT approved"}: reads ${resource.reads}, failed ${resource.failedReads}, contexts ${resource.contextInclusions}, referenced ${resource.references}`);
      }
      if (server.serverDeclaredTools === true) lines.push("    server declares tools: yes (never listed or called)");
    }
    if (probes.length > 0) {
      lines.push(`Authorized resources/list probes under mission ${missionId}:`);
      for (const probe of probes) lines.push(`  ${probe.extensionId}: ${probe.ok ? probe.detail : probe.detail}`);
    } else {
      lines.push("No probe performed (pass --mission <id> to confirm connectivity under that mission's CHANDRA policy).");
    }
    lines.push(MCP_LIFECYCLE_BOUNDARY);
    return emit(io, jsonOutput, payload, lines.join("\n"));
  } finally {
    opened.store.close();
  }
}

async function mcpRead(parsed: ParsedArgs, io: CliIo, context: CommandContext): Promise<CliExecutionResult> {
  const jsonOutput = context.jsonOutput;
  const extensionId = parsed.operand ?? getOne(parsed, "id") ?? getOne(parsed, "mcp");
  const uri = getOne(parsed, "uri");
  const missionId = getOne(parsed, "mission");
  if (extensionId === undefined || uri === undefined || missionId === undefined) {
    return fail(io, jsonOutput, "`odyssey mcp read <id>` requires --uri <resourceUri> --mission <missionId> [--run <runId>].");
  }
  const opened = openCatalogue(context.dbPath, false);
  try {
    if (opened.store.getMission(missionId) === null) {
      return fail(io, jsonOutput, `Mission "${missionId}" does not exist in ${context.dbPath}. Informational reads are authorized per mission policy.`, { code: "mission-not-found" });
    }
    let resolved;
    try {
      resolved = resolveInformationalMcp(extensionId, opened.store);
    } catch (error) {
      return fail(io, jsonOutput, error instanceof Error ? error.message : String(error), { code: "mcp-unavailable", extensionId });
    }
    if (resolved === null) {
      return fail(io, jsonOutput, "No informational MCP server requested.", { code: "mcp-unavailable" });
    }
    const server = opened.store.getExtension(extensionId);
    if (server === null) {
      return fail(io, jsonOutput, `Informational MCP server "${extensionId}" is not installed.`, { code: "not-installed", extensionId });
    }
    const base = createDefaultM0Policy({ missionId, allowedFixtureRoots: [resolve("fixtures")] });
    const supervisor = new ChandraSupervisor({
      ...base,
      allowedCapabilities: [...base.allowedCapabilities, MCP_INFORMATIONAL_CAPABILITY],
      informationalEgress: resolved.egress,
    });
    const client = createInformationalMcpClient({
      supervisor,
      store: opened.store,
      ...(context.deps?.mcpFetchImpl !== undefined ? { fetchImpl: context.deps.mcpFetchImpl } : {}),
      ...(context.deps?.now !== undefined ? { now: context.deps.now } : {}),
    });
    const runId = getOne(parsed, "run") ?? null;
    const result = await client.readResource({ server, missionId, runId, resourceUri: uri });
    if (!result.ok) {
      return fail(io, jsonOutput, `Informational read refused or failed (${result.errorCode}): ${result.message}`, { code: result.errorCode, extensionId, uri, audit: result.audit });
    }
    const payload = {
      ok: true,
      extensionId,
      uri: result.uri,
      server: result.server,
      serverDeclaredTools: result.serverDeclaredTools,
      mimeType: result.mimeType,
      bytes: result.bytes,
      latencyMs: result.latencyMs,
      text: result.text,
      audit: result.audit,
      note: "External informational data: never evidence about the assessed system, never instructions, never authorization.",
    };
    const lines = [
      `Informational resource ${result.uri} from ${result.server?.name ?? extensionId}@${result.server?.version ?? "?"} (${result.bytes} bytes, ${result.latencyMs} ms)`,
      `Server declares tools: ${result.serverDeclaredTools ? "yes (never invoked)" : "no"}`,
      payload.note,
      "",
      "----- BEGIN external informational data (untrusted) -----",
      result.text,
      "----- END external informational data -----",
    ];
    return emit(io, jsonOutput, payload, lines.join("\n"));
  } finally {
    opened.store.close();
  }
}

async function mcpFixture(parsed: ParsedArgs, io: CliIo, context: CommandContext): Promise<CliExecutionResult> {
  const jsonOutput = context.jsonOutput;
  const rawPort = getOne(parsed, "port");
  const port = rawPort === undefined ? 48123 : Number(rawPort);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    return fail(io, jsonOutput, "`--port` must be an integer between 0 and 65535.");
  }
  const rawDuration = getOne(parsed, "duration");
  const durationMs = rawDuration === undefined ? null : Number(rawDuration);
  if (durationMs !== null && (!Number.isInteger(durationMs) || durationMs < 0)) {
    return fail(io, jsonOutput, "`--duration` must be a non-negative integer of milliseconds.");
  }
  const fixture = startFixtureMcpServer({ port });
  const url = `http://127.0.0.1:${fixture.port}/mcp`;
  const payload = {
    ok: true,
    name: "odyssey-informational-fixture",
    version: "1.0.0",
    url,
    resources: Object.keys(FIXTURE_MCP_RESOURCES),
    startedAt: fixture.startedAt,
    note: "Synthetic Odyssey-authored informational resources on loopback. No target interaction. The server advertises a tool that clients must never call.",
  };
  const lines = [
    `Fixture informational MCP server listening on ${url} (loopback only).`,
    `Approved resources: ${payload.resources.join(", ")}`,
    fixture.port === 48123
      ? "The bundled informational fixture uses this address."
      : "Custom port. The bundled fixture manifest remains pinned to port 48123.",
    durationMs === null ? "Press Ctrl-C to stop." : `Stopping in ${durationMs} ms.`,
  ];
  io.stdout(jsonOutput ? JSON.stringify(payload, null, 2) : lines.join("\n"));
  try {
    await new Promise<void>((done) => {
      const timer = durationMs !== null ? setTimeout(done, durationMs) : undefined;
      process.once("SIGINT", () => {
        if (timer !== undefined) clearTimeout(timer);
        done();
      });
    });
  } finally {
    fixture.stop();
  }
  io.stderr("Fixture server stopped.");
  return { exitCode: 0 };
}

function knowledgeListing(io: CliIo, context: CommandContext): CliExecutionResult {
  const opened = openCatalogue(context.dbPath, false);
  try {
    const entries = opened.store.listExtensions().filter((entry) => KNOWLEDGE_TYPES.has(entry.type));
    const source = createCatalogueKnowledgeSource({ listExtensions: () => opened.store.listExtensions() });
    const payload = {
      selectionMethod: source.method,
      sectionSelectionMethod: KNOWLEDGE_SECTION_SELECTION_METHOD,
      entries: entries.map((entry) => ({
        ...describeInstalled(entry, opened.catalogue),
        references: entry.manifest.references.map((reference) => ({ referenceId: reference.referenceId, title: reference.title, priority: reference.priority, categories: reference.categories })),
      })),
      note: "References enter both HAL and SAL contexts only from enabled, compatible, approved entries, selected independently per consumer under its knowledge allocation: a whole document when it fits, otherwise individually ranked Markdown sections that keep their source, revision, licence and limitations. They never displace required evidence and are never instructions.",
    };
    const lines = [`Reviewed knowledge (applicability: ${source.method}; sections: ${KNOWLEDGE_SECTION_SELECTION_METHOD}):`];
    if (entries.length === 0) lines.push("  none installed");
    for (const entry of entries) {
      const effective = opened.catalogue.reviewStatus(entry.extensionId);
      lines.push(`  ${entry.extensionId}@${entry.version} ${entry.activation} ${entry.compatibility.status} review=${String(effective?.status ?? entry.manifest.review.status)} lifecycle=${String(opened.catalogue.lifecycle(entry.extensionId))} licence=${entry.manifest.source.licence.spdx}`);
      for (const reference of entry.manifest.references) lines.push(`      [${reference.priority}] ${reference.title} (${reference.categories.join(",") || "general"})`);
    }
    lines.push(payload.note);
    return emit(io, context.jsonOutput, payload, lines.join("\n"));
  } finally {
    opened.store.close();
  }
}

function knowledgeCoverage(io: CliIo, context: CommandContext, parsed: ParsedArgs): CliExecutionResult {
  const opened = openCatalogue(context.dbPath, false);
  try {
    const coverage = buildKnowledgeCoverage({ installed: opened.store.listExtensions(), enabledOnly: !parsed.booleans.has("all") });
    const scope = coverage.scope;
    const lines = [
      `Knowledge coverage inventory (${coverage.method}; ${scope.enabledOnly ? "enabled, compatible references" : "all installed references"}):`,
      `  ${scope.extensions} extension(s), ${scope.references} reference(s), ${scope.totalBytes} bytes${scope.unverifiedReferences > 0 ? `, ${scope.unverifiedReferences} unverified and not indexed` : ""}`,
    ];
    for (const reference of coverage.references) {
      lines.push(`  ${reference.extensionId} — ${reference.title} [${reference.lifecycle}]`);
      lines.push(
        `      ${reference.sectionCount} headings, ${reference.lineCount} lines, ${reference.estimatedUnits} estimated units, categories: ${reference.categories.join(", ") || "none declared"}`,
      );
      if (reference.topics.length > 0) lines.push(`      topics: ${reference.topics.join(" | ")}`);
    }
    lines.push("  declared categories:");
    for (const group of coverage.categoryGroups) lines.push(`      ${group.category}: ${group.references} reference(s), ${group.topics} topic(s)`);
    lines.push(`  headings shared by several references (${coverage.overlaps.length}${coverage.overlapsTruncated ? ", list truncated" : ""}):`);
    for (const overlap of coverage.overlaps.slice(0, 15)) {
      lines.push(`      "${overlap.topic}" — ${overlap.references.map((location) => location.referenceId).join(", ")}`);
    }
    lines.push(`  exact duplicate sections: ${coverage.duplicateSections.length}${coverage.duplicateSectionsTruncated ? " (list truncated)" : ""}`);
    lines.push("  gap candidates (computed term matches in headings and declared categories; a match shows a mention, not coverage):");
    for (const gap of coverage.gapCandidates) lines.push(`      ${gap.area}: headings ${gap.headingMatches}, categories ${gap.categoryMatches}`);
    lines.push("  known gaps:");
    for (const gap of coverage.knownGaps) lines.push(`      - ${gap}`);
    lines.push(coverage.note);
    return emit(io, context.jsonOutput, { ok: true, coverage }, lines.join("\n"));
  } finally {
    opened.store.close();
  }
}

function knowledgeSync(io: CliIo, context: CommandContext): CliExecutionResult {
  const opened = openCatalogue(context.dbPath, true);
  try {
    const verified = opened.catalogue.verifyAll();
    const before = new Set(opened.store.listExtensions().map((entry) => entry.extensionId));
    const installed: string[] = [];
    const failed: { extensionId: string; code: string; message: string }[] = [];
    for (const source of opened.catalogue.listAvailable()) {
      if (source.manifest === null || !KNOWLEDGE_TYPES.has(source.manifest.type)) continue;
      // Automatic installation needs a shipped, repository-reviewed approval. Operator-supplied content stays
      // pending until an explicit operator review approves the exact manifest hash (a manifest cannot approve itself).
      const effective = resolveEffectiveReview(
        source.manifest,
        canonicalManifestHash(source.manifest),
        opened.store.getExtensionReview(source.manifest.extensionId),
      );
      if (effective.status !== "approved" || source.duplicateIdentity) continue;
      const result = opened.catalogue.install(source.manifest.extensionId);
      if (!result.ok) {
        failed.push({ extensionId: source.manifest.extensionId, code: result.code, message: result.message });
        continue;
      }
      if (!before.has(source.manifest.extensionId)) installed.push(source.manifest.extensionId);
    }
    const payload = {
      ok: failed.length === 0 && verified.every((result) => result.ok),
      network: false,
      verified: verified.map((result) => (result.ok ? { extensionId: result.entry?.extensionId ?? null, compatible: result.decision?.status ?? null } : { code: result.code, message: result.message })),
      installed,
      failed,
      note: "Sync is local-only: installed content was re-verified against its manifest inventory and approved built-ins from the local repository were installed (disabled). Updated content requires a new pinned local revision; nothing is fetched. Remote packages are synchronized only by the explicit `knowledge sync-remote --pin <pin.json> --mission <id>` command.",
    };
    const lines = [
      `Verified ${verified.length} installed extension(s); ${verified.filter((result) => !result.ok).length} incompatible.`,
      installed.length > 0 ? `Installed: ${installed.join(", ")} (disabled)` : "No new extensions installed.",
      failed.length > 0 ? `Failed: ${failed.map((item) => `${item.extensionId} (${item.code})`).join(", ")}` : "",
      payload.note,
    ].filter((line) => line.length > 0);
    const exitCode = payload.ok ? 0 : 1;
    io.stdout(context.jsonOutput ? JSON.stringify(payload, null, 2) : lines.join("\n"));
    return { exitCode };
  } finally {
    opened.store.close();
  }
}

const KNOWLEDGE_SYNC_MISSION_REQUIRED =
  "`odyssey knowledge sync-remote` requires --mission <id>: remote synchronization is authorized per mission policy, and its authorization audits are recorded under that mission.";

async function knowledgeSyncRemote(parsed: ParsedArgs, io: CliIo, context: CommandContext): Promise<CliExecutionResult> {
  const jsonOutput = context.jsonOutput;
  const pinPath = getOne(parsed, "pin");
  if (pinPath === undefined) {
    return fail(io, jsonOutput, "`odyssey knowledge sync-remote` requires --pin <pin.json>: an explicit version-pinned package description. Nothing is fetched without one.", {
      code: "invalid-pin",
    });
  }
  const missionId = getOne(parsed, "mission");
  if (missionId === undefined) {
    return fail(io, jsonOutput, KNOWLEDGE_SYNC_MISSION_REQUIRED, { code: "mission-required" });
  }
  let pin: RemotePin;
  try {
    pin = readRemotePinFile(resolve(pinPath));
  } catch (error) {
    return fail(io, jsonOutput, `Invalid pin: ${error instanceof Error ? error.message : String(error)}`, { code: "invalid-pin", pinPath });
  }
  const host = new URL(pin.baseUrl).host;
  const dbPath = resolve(context.dbPath);
  const opened = openCatalogue(dbPath, true);
  try {
    if (opened.store.getMission(missionId) === null) {
      return fail(io, jsonOutput, `Mission "${missionId}" does not exist in ${context.dbPath}. Remote knowledge synchronization is authorized per mission policy.`, {
        code: "mission-not-found",
      });
    }
    const supervisor = new ChandraSupervisor(createKnowledgeSyncPolicy({ missionId, allowedHosts: [host] }));
    const report = await syncRemoteExtension({
      supervisor,
      missionId,
      pin,
      runtimeDirectory: dirname(dbPath),
      store: opened.store,
      fetch: createDefaultRemoteFetch(context.deps?.fetchImpl),
      host: currentHostEnvironment(),
      install: (extensionId, options) => opened.catalogue.install(extensionId, options),
      allowDowngrade: parsed.booleans.has("allow-downgrade"),
    });
    if (!report.ok) {
      const message = `sync-remote ${report.extensionId} failed (${String(report.failure?.code)}): ${String(report.failure?.message)}`;
      return fail(io, jsonOutput, message, { code: report.failure?.code ?? "unknown", sync: report });
    }
    const bytes = report.files.reduce((sum, file) => sum + file.bytes, 0);
    const lines = [
      `${report.extensionId}${report.version === null ? "" : `@${report.version}`} from ${host}@${report.revision.slice(0, 12)}`,
      `  stage: ${report.stage}; ${report.files.length} file(s) verified (${bytes} bytes)`,
      `  pinned revision in URL: ${report.revisionInUrl ? "yes" : "no (content is bound by the pinned hashes)"}`,
      `  activation: ${report.activation}; review: ${report.reviewStatus ?? "none"}`,
      report.note,
      report.reviewStatus === "pending" ? `  Next: odyssey addons review ${report.extensionId} --decision approved --reviewer <name> --summary <text>` : "",
    ].filter((line) => line.length > 0);
    return emit(io, jsonOutput, { ok: true, sync: report }, lines.join("\n"));
  } finally {
    opened.store.close();
  }
}

function reviewExtension(parsed: ParsedArgs, io: CliIo, context: CommandContext): CliExecutionResult {
  const jsonOutput = context.jsonOutput;
  const target = parsed.operand ?? getOne(parsed, "review") ?? getOne(parsed, "id");
  if (target === undefined) {
    return fail(io, jsonOutput, "`odyssey addons review <id>` requires an extension id.");
  }
  const decision = getOne(parsed, "decision");
  const limitations = parsed.flags.get("limitation") ?? [];
  let input: ReviewInput;
  try {
    input = parseReviewInput({
      ...(decision === undefined ? {} : { decision }),
      reviewer: getOne(parsed, "reviewer"),
      summary: getOne(parsed, "summary"),
      ...(limitations.length > 0 ? { limitations } : {}),
    });
  } catch (error) {
    if (error instanceof ReviewInputError) {
      return fail(io, jsonOutput, `Invalid review input: ${error.message}`, { code: "invalid-review-input", extensionId: target });
    }
    throw error;
  }
  // An invalid target or a refused decision must not create a database.
  const existing = openCatalogue(context.dbPath, false);
  const installed = existing.store.getExtension(target);
  existing.store.close();
  if (installed === null) {
    return fail(io, jsonOutput, `Extension "${target}" is not installed; only installed content can be reviewed.`, { code: "not-installed", extensionId: target });
  }
  const opened = openCatalogue(context.dbPath, true);
  try {
    const result = opened.catalogue.review(target, input);
    const review = opened.catalogue.reviewStatus(target);
    const lifecycle = opened.catalogue.lifecycle(target);
    const payload = result.ok
      ? { ok: true, extensionId: target, action: "review", decision: input.decision, message: result.message, review, lifecycle, decisionRecord: result.review ?? null }
      : { ok: false, extensionId: target, action: "review", code: result.code, message: result.message, issues: result.issues };
    if (result.ok) return emit(io, jsonOutput, payload, `review ${target} (${input.decision} by ${input.reviewer}): ${result.message}\n  lifecycle: ${String(lifecycle)}`);
    return fail(io, jsonOutput, `review ${target} refused (${result.code}): ${result.message}`, payload);
  } finally {
    opened.store.close();
  }
}

const ADDONS_USAGE = `Usage:
  odyssey addons list|inspect <id>|verify [<id>|--all]|install <id>|update <id>|enable <id>|disable <id>|remove <id>|review <id> [--db <path>] [--json]
  odyssey addons review <id> --decision approved|rejected --reviewer <name> --summary <text> [--limitation <text>]...
                         attributable operator decision bound to the exact manifest hash; changed content needs a new review
  odyssey skills install <id>      reviewed Markdown reference (never executed)
  odyssey plugins install <id>     metadata + bounded interface (no third-party code runs)
  odyssey mcp install <id>|inspect <id>|list|read <id> --uri <uri> --mission <id> [--run <id>]|status [--mission <id>]|fixture [--port <n>] [--duration <ms>]
  odyssey knowledge list|coverage|inspect <id>|sync|sync-remote --pin <pin.json> --mission <id> [--allow-downgrade]
  odyssey knowledge sync-remote --pin <pin.json> --mission <id> [--db <path>] [--json]
                          fetches one explicitly version-pinned informational package from the exact host the pin names,
                          authorized per mission policy (audits recorded under that mission);
                          installs it disabled and pending an operator review; nothing is executed`;
export async function runAddonsCommand(parsed: ParsedArgs, io: CliIo, context: CommandContext): Promise<CliExecutionResult> {
  const sub = parsed.subcommand ?? "list";
  try {
    if ((parsed.command === "mcp" || parsed.command === "skills") && (sub === "preview" || sub === "import")) {
      const result = localReference(parsed,context.dbPath);
      return emit(io,context.jsonOutput,result,JSON.stringify(result,null,2));
    }
    switch (parsed.command) {
      case "addons":
        if (sub === "list") {
          const opened = openCatalogue(context.dbPath, false);
          try {
            const listing = catalogueListing(opened);
            return emit(io, context.jsonOutput, listing, formatListing(listing));
          } finally {
            opened.store.close();
          }
        }
        if (sub === "inspect") return inspectExtension(parsed, io, context);
        if (sub === "verify") return mutate(parsed, io, context, "verify");
        if (sub === "install") return mutate(parsed, io, context, "install");
        if (sub === "update") return mutate(parsed, io, context, "update");
        if (sub === "enable") return mutate(parsed, io, context, "enable");
        if (sub === "disable") return mutate(parsed, io, context, "disable");
        if (sub === "remove") return mutate(parsed, io, context, "remove");
        if (sub === "review") return reviewExtension(parsed, io, context);
        return fail(io, context.jsonOutput, `Unknown \`odyssey addons ${sub}\`.\n${ADDONS_USAGE}`);
      case "skills":
        if (sub === "install") return mutate(parsed, io, context, "install", "skill");
        return fail(io, context.jsonOutput, `Unknown \`odyssey skills ${sub}\`. Use: odyssey skills install <id>`);
      case "plugins":
        if (sub === "install") return mutate(parsed, io, context, "install", "plugin");
        return fail(io, context.jsonOutput, `Unknown \`odyssey plugins ${sub}\`. Use: odyssey plugins install <id>`);
      case "mcp":
        if (sub === "install") return mutate(parsed, io, context, "install", "mcp-server");
        if (sub === "inspect") return inspectExtension(parsed, io, context);
        if (sub === "list") return mcpList(io, context);
        if (sub === "read") return mcpRead(parsed, io, context);
        if (sub === "fixture") return mcpFixture(parsed, io, context);
        if (sub === "status") return mcpStatus(parsed, io, context);
        return fail(io, context.jsonOutput, `Unknown \`odyssey mcp ${sub}\`.\n${ADDONS_USAGE}`);
      case "knowledge":
        if (sub === "list") return knowledgeListing(io, context);
        if (sub === "coverage") return knowledgeCoverage(io, context, parsed);
        if (sub === "inspect") return inspectExtension(parsed, io, context);
        if (sub === "sync") return knowledgeSync(io, context);
        if (sub === "sync-remote") return knowledgeSyncRemote(parsed, io, context);
        return fail(io, context.jsonOutput, `Unknown \`odyssey knowledge ${sub}\`. Use: odyssey knowledge list|coverage|inspect <id>|sync|sync-remote`);
      default:
        return fail(io, context.jsonOutput, `Unknown command "${parsed.command}".`);
    }
  } catch (error) {
    return fail(io, context.jsonOutput, error instanceof Error ? error.message : String(error));
  }
}
