/**
 * Informational response source (M3.2B-2).
 *
 * Reads the approved resources of enabled informational MCP servers through the
 * CHANDRA-gated client and turns each response into a knowledge reference of origin
 * `mcp-server`. AE-35 then budgets those references like any other reference material,
 * and the prompt labels them as external informational responses.
 *
 * Failures are outcomes, not exceptions: an unavailable server yields a failure outcome
 * that the harness records and that changes no run result.
 */
import type { ExtensionLockEntry, KnowledgeReferenceSource, KnowledgeSelectionRequest, RunId } from "../contracts/index.ts";
import { sha256Digest } from "../contracts/canonical.ts";
import type { InformationalMcpClient } from "../mcp/client.ts";
import { loadMcpServerConfig } from "../mcp/client.ts";

export type InformationalResponseOutcome =
  | { readonly ok: true; readonly source: KnowledgeReferenceSource }
  | { readonly ok: false; readonly extensionId: string; readonly uri: string | null; readonly reasonCode: string; readonly reason: string };

export interface InformationalRequest extends KnowledgeSelectionRequest {
  readonly runId: RunId;
  readonly signal?:AbortSignal;
}

export interface InformationalResponseSource {
  getResponses(request: InformationalRequest): Promise<readonly InformationalResponseOutcome[]>;
}

export interface McpInformationalSourceOptions {
  readonly client: InformationalMcpClient;
  readonly listExtensions: () => readonly ExtensionLockEntry[];
  /** Restrict to these server extension ids. All enabled servers when omitted. */
  readonly extensionIds?: readonly string[];
}

export function createMcpInformationalSource(options: McpInformationalSourceOptions): InformationalResponseSource {
  return {
    async getResponses(request) {
      const servers = options
        .listExtensions()
        .filter((entry) => entry.type === "mcp-server")
        .filter((entry) => options.extensionIds === undefined || options.extensionIds.includes(entry.extensionId))
        .sort((left, right) => (left.extensionId < right.extensionId ? -1 : 1));
      const outcomes: InformationalResponseOutcome[] = [];
      for (const server of servers) {
        if (server.activation !== "enabled" || server.compatibility.status !== "compatible") {
          outcomes.push({ ok: false, extensionId: server.extensionId, uri: null, reasonCode: "server-disabled", reason: `${server.extensionId} is not enabled or not compatible` });
          continue;
        }
        const config = loadMcpServerConfig(server);
        if (config === null) {
          outcomes.push({ ok: false, extensionId: server.extensionId, uri: null, reasonCode: "invalid-config", reason: "mcp.json is missing or invalid" });
          continue;
        }
        for (const uri of config.approvedResourceUris) {
          if(request.signal?.aborted) return outcomes;
          const read = await options.client.readResource({ ...(request.signal?{signal:request.signal}:{}), server, missionId: request.missionId, runId: request.runId, resourceUri: uri });
          if (!read.ok) {
            outcomes.push({ ok: false, extensionId: server.extensionId, uri, reasonCode: read.errorCode, reason: read.message });
            continue;
          }
          outcomes.push({
            ok: true,
            source: {
              referenceId: `${server.extensionId}#${uri}`,
              extensionId: server.extensionId,
              extensionType: "mcp-server",
              extensionVersion: server.version,
              title: `Informational resource ${uri}`,
              sourceId: config.url,
              sourceRevision: read.server?.version ?? null,
              licence: "NOASSERTION",
              contentHash: sha256Digest(read.text),
              content: read.text,
            },
          });
        }
      }
      return outcomes;
    },
  };
}
