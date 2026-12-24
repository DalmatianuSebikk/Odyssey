/**
 * ODYSSEY local web workspace — runtime adapter (M2/M3).
 *
 * Binds to loopback ONLY and adapts the runtime's fetch callback to the pure
 * request handler in api.ts. A per-process random session token is printed in
 * the start URL; it is a browser capability for this process, not a credential.
 */

import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createWebHandler } from "./api.ts";
import type { WebDeps, WebResponse } from "./api.ts";

export interface OdysseyWebServer {
  readonly port: number;
  readonly url: string;
  readonly stop: () => void;
}

export interface OdysseyWebOptions extends Omit<WebDeps, "sessionToken" | "port" | "staticFiles"> {
  readonly port?: number;
  readonly staticRoot: string;
  readonly sessionToken?: string;
  readonly log?: (message: string) => void;
}

const OPTIONAL_STATIC_MODULES = [
  "mission.js",
  "engagement.js",
  "assessment-qualification.js",
  "workstation.js",
  "navigation.js",
  "turn-activity.js",
  "chat-stream.js",
  "settings.js",
  "mcp-desk.js",
  "local-reference.js",
  "learning.js",
  "tool-permissions.js",
  "workflow-proposals.js",
  "chat-actions.js",
  "cases.js",
  "findings.js",
  "caveman.js",
  "diagnostics.js",
  "artifacts.js",
  "artifact-pane.js",
  "artifact-renderers.js",
  "review-desk.js",
  "icons.js",
  "markdown.js",
  "charts.js",
  "inspector.js",
  "views.js",
  "cognition.js",
  "laboratory.js",
  "hypotheses.js",
  "connectivity.js",
  "extensions.js",
  "evaluation.js",
] as const;

export function loadStaticAssets(staticRoot: string): WebDeps["staticFiles"] {
  const assets: Record<string, { readonly body: string; readonly contentType: string }> = {
    "/": { body: readFileSync(`${staticRoot}/index.html`, "utf8"), contentType: "text/html; charset=utf-8" },
    "/app.js": { body: readFileSync(`${staticRoot}/app.js`, "utf8"), contentType: "text/javascript; charset=utf-8" },
    "/styles.css": { body: readFileSync(`${staticRoot}/styles.css`, "utf8"), contentType: "text/css; charset=utf-8" },
  };
  for (const file of OPTIONAL_STATIC_MODULES) {
    const fullPath = `${staticRoot}/${file}`;
    if (existsSync(fullPath)) {
      assets[`/${file}`] = {
        body: readFileSync(fullPath, "utf8"),
        contentType: "text/javascript; charset=utf-8",
      };
    }
  }
  return assets;
}

export function createSessionToken(): string {
  return randomBytes(24).toString("hex");
}

export async function startOdysseyWeb(options: OdysseyWebOptions): Promise<OdysseyWebServer> {
  const sessionToken = options.sessionToken ?? createSessionToken();
  const deps: WebDeps = {
    ...options,
    sessionToken,
    port: options.port ?? 0,
    staticFiles: loadStaticAssets(options.staticRoot),
  };
  const handle = createWebHandler(deps);

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: deps.port,
    development: false,
    idleTimeout: 255,
    async fetch(request) {
      const url = new URL(request.url);
      const query: Record<string, string> = {};
      for (const pair of url.search.replace(/^\?/, "").split("&")) {
        if (pair === "") continue;
        const equals = pair.indexOf("=");
        const key = equals === -1 ? pair : pair.slice(0, equals);
        const value = equals === -1 ? "" : pair.slice(equals + 1);
        query[decodeURIComponent(key)] = decodeURIComponent(value.replace(/\+/g, " "));
      }
      const headers: Record<string, string> = {};
      request.headers.forEach((value, key) => {
        headers[key.toLowerCase()] = value;
      });
      const method = request.method.toUpperCase();
      let body: string | null = null;
      if (method !== "GET" && method !== "HEAD") body = await request.text();
      const response: WebResponse = await handle({
        method,
        path: url.pathname,
        query,
        headers: { ...headers, host: headers["host"] ?? url.host },
        body,
        ...(request.signal !== undefined ? { signal: request.signal } : {}),
      });
      return new Response(
        method === "HEAD" ? null : (response.stream ?? response.body),
        { status: response.status, headers: response.headers },
      );
    },
  });

  // The real port is known only after bind (port 0 = ephemeral); the Host check must compare against it.
  (deps as { port: number }).port = server.port;
  const port = server.port;
  const url = `http://127.0.0.1:${port}/#token=${sessionToken}`;
  (options.log ?? ((message: string) => console.log(message)))(
    [
      `ODYSSEY web workspace (local only)`,
      `Open: ${url}`,
      `Session token is in the link; it works only for this process.`,
    ].join("\n"),
  );
  return { port, url, stop: () => void server.stop() };
}
