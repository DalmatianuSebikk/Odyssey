/**
 * Shared informational MCP access resolution for the CLI (M3.2B-2).
 *
 * One place decides what an operator's `--mcp <extensionId>` means for a mission:
 * the server must be installed, enabled, compatible and carry a valid `mcp.json`. The
 * egress policy derived from it is exact-host only and the data class is fixed. Nothing
 * is granted silently; a missing or disabled server is an explicit error.
 */
import { MCP_INFORMATIONAL_DATA_CLASS } from "../chandra/policy.ts";
import type { ChandraSupervisor } from "../chandra/index.ts";
import type { MonolithStore } from "../monolith/index.ts";
import { InformationalMcpClient, loadMcpServerConfig, type McpServerConfig } from "../mcp/client.ts";

export interface InformationalEgressGrant {
  readonly optIn: true;
  readonly allowedHosts: readonly string[];
  readonly allowedDataClasses: readonly ["informational-resource-request"];
}

export interface ResolvedInformationalMcp {
  readonly extensionId: string;
  readonly config: McpServerConfig;
  readonly egress: InformationalEgressGrant;
}

/** Returns null when no server was requested; throws a clear operator-facing error otherwise. */
export function resolveInformationalMcp(extensionId: string | null, store: MonolithStore): ResolvedInformationalMcp | null {
  if (extensionId === null) {
    return null;
  }
  const server = store.getExtension(extensionId);
  if (server === null) {
    throw new Error(
      `Informational MCP server "${extensionId}" is not installed. Install it first with \`odyssey addons install ${extensionId}\`.`,
    );
  }
  if (server.type !== "mcp-server") {
    throw new Error(`Extension "${extensionId}" is a ${server.type}, not an informational MCP server.`);
  }
  if (server.activation !== "enabled") {
    throw new Error(
      `Informational MCP server "${extensionId}" is disabled. Enable it explicitly with \`odyssey addons enable ${extensionId}\`.`,
    );
  }
  if (server.compatibility.status !== "compatible") {
    const detail = server.compatibility.issues.map((issue) => issue.message).join("; ");
    throw new Error(`Informational MCP server "${extensionId}" is not compatible: ${detail}`);
  }
  const config = loadMcpServerConfig(server);
  if (config === null) {
    throw new Error(`Informational MCP server "${extensionId}" has a missing or invalid mcp.json.`);
  }
  let host: string;
  try {
    host = new URL(config.url).host.toLowerCase();
  } catch {
    throw new Error(`Informational MCP server "${extensionId}" declares an invalid URL in mcp.json.`);
  }
  return {
    extensionId,
    config,
    egress: { optIn: true, allowedHosts: [host], allowedDataClasses: [MCP_INFORMATIONAL_DATA_CLASS] },
  };
}

export interface InformationalClientOptions {
  readonly supervisor: ChandraSupervisor;
  readonly store: MonolithStore;
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => string;
}

/** The client is always gated by the supplied supervisor: CHANDRA decides every request. */
export function createInformationalMcpClient(options: InformationalClientOptions): InformationalMcpClient {
  return new InformationalMcpClient({
    supervisor: options.supervisor,
    store: options.store,
    ...(options.fetchImpl !== undefined ? { fetchImpl: options.fetchImpl } : {}),
    ...(options.now !== undefined ? { now: options.now } : {}),
  });
}
