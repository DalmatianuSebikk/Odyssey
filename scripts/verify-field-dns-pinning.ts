import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ChandraSupervisor, createFieldWebPolicy } from "../src/chandra/index.ts";
import { fieldScopeEntries, parseFieldWebScope, resolveFieldWebTarget } from "../src/contracts/field-web.ts";
import { createFieldWebAcquirer, systemFieldWebTransport } from "../src/execution/field-web-executor.ts";

// The only real peers are temporary loopback services. The synthetic resolver
// returns numeric addresses and never performs a DNS lookup for the test names.
const [mode, output, directory] = process.argv.slice(2);
if (!output || (mode !== "--owned-loopback" && mode !== "--child")) throw new Error("Usage: verify-field-dns-pinning.ts --owned-loopback <result.json>");
if (mode === "--owned-loopback") {
  const dir = mkdtempSync(join(tmpdir(), "odyssey-pin-tls-"));
  const openssl = (args: string[]) => {
    const result = Bun.spawnSync({ cmd: ["openssl", ...args], cwd: dir, stdout: "pipe", stderr: "pipe" });
    if (result.exitCode !== 0) throw new Error(`Synthetic certificate generation failed: ${result.stderr.toString()}`);
  };
  try {
    openssl(["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "ca.key", "-out", "ca.pem", "-days", "1", "-subj", "/CN=Odyssey temporary fixture CA", "-addext", "basicConstraints=critical,CA:TRUE"]);
    openssl(["req", "-new", "-newkey", "rsa:2048", "-nodes", "-keyout", "server.key", "-out", "server.csr", "-subj", "/CN=pin.fixture.invalid"]);
    writeFileSync(join(dir, "leaf.ext"), "basicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:pin.fixture.invalid\n");
    openssl(["x509", "-req", "-in", "server.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial", "-out", "server.pem", "-days", "1", "-extfile", "leaf.ext"]);
    const result = Bun.spawnSync({ cmd: [process.execPath, "--no-env-file", "run", import.meta.path, "--child", output!, dir],
      env: { ...process.env, NODE_EXTRA_CA_CERTS: join(dir, "ca.pem"), HTTP_PROXY: "http://127.0.0.1:1", HTTPS_PROXY: "http://127.0.0.1:1", ALL_PROXY: "http://127.0.0.1:1", NO_PROXY: "" },
      stdout: "inherit", stderr: "inherit" });
    if (result.exitCode !== 0) throw new Error("Pinned local transport verification failed");
  } finally { rmSync(dir, { recursive: true, force: true }); }
} else {
  if (!directory) throw new Error("Missing generated fixture directory");
  const calls: { scheme: string; authority: string | null; path: string }[] = [];
  const handler = (scheme: string) => (request: Request) => {
    calls.push({ scheme, authority: request.headers.get("host"), path: new URL(request.url).pathname });
    return new Response("synthetic pinned peer", { headers: { "content-type": "text/plain" } });
  };
  const plain = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: handler("http") });
  const secure = Bun.serve({ hostname: "127.0.0.1", port: 0, tls: { key: readFileSync(join(directory, "server.key")), cert: readFileSync(join(directory, "server.pem")) }, fetch: handler("https") });
  try {
    const origin = `http://pin.fixture.invalid:${plain.port}`;
    const tlsOrigin = `https://pin.fixture.invalid:${secure.port}`;
    const mismatch = `https://mismatch.fixture.invalid:${secure.port}`;
    const scope = parseFieldWebScope({ origins: [origin, tlsOrigin, mismatch], excludePaths: [], respectRobots: true, allowPrivateAddresses: true });
    const supervisor = new ChandraSupervisor(createFieldWebPolicy({ missionId: "pin-fixture", targetHosts: scope.origins.map(url => new URL(url).host), allowedSchemes: ["http", "https"], allowPrivateAddresses: true }));
    const audits: { allowed: boolean; pinnedAddress: string; endpoint: string }[] = [];
    const gate: Parameters<typeof createFieldWebAcquirer>[1] = input => {
      const decision = supervisor.authorizeTargetEgress({ ...input, missionId: "pin-fixture", runId: null, now: new Date().toISOString() });
      audits.push({ allowed: decision.allowed, pinnedAddress: input.pinnedAddress, endpoint: input.endpoint });
      return decision;
    };
    const entries = fieldScopeEntries(scope);
    const run = (index: number, path: string, operation: "web.fetch" | "web.inspect", resolveHost: () => Promise<readonly string[]>) => {
      const target = resolveFieldWebTarget(scope, { ...entries[index]!, path, method: "GET" }, operation)!;
      return createFieldWebAcquirer(scope, gate, { ...systemFieldWebTransport(), resolveHost })(target, operation);
    };
    let resolutions = 0;
    const changing = async () => ++resolutions === 1 ? ["127.0.0.1"] : ["169.254.169.254"];
    const first = await run(0, "/", "web.fetch", changing);
    const rebound = await run(0, "/again", "web.fetch", changing);
    const mixed = await run(0, "/mixed", "web.fetch", async () => ["127.0.0.1", "::ffff:a9fe:a9fe"]);
    const trusted = await run(1, "/", "web.inspect", async () => ["127.0.0.1"]);
    const badName = await run(2, "/", "web.inspect", async () => ["127.0.0.1"]);
    const passed = first.acquisition.outcome === "observed" && rebound.acquisition.outcome === "dns-denied" && mixed.acquisition.outcome === "dns-denied" &&
      trusted.acquisition.outcome === "observed" && trusted.acquisition.tls?.authorized === true && badName.acquisition.outcome !== "observed" && badName.acquisition.tls?.authorized === false &&
      calls.length === 2 && calls[0]?.authority === new URL(origin).host && calls[1]?.authority === new URL(tlsOrigin).host &&
      audits.every(audit => audit.allowed && audit.pinnedAddress === "127.0.0.1") && resolutions === 2;
    const result = { bun: Bun.version, passed, resolutions, calls, audits, outcomes: [first, rebound, mixed, trusted, badName].map(({ acquisition }) => ({ outcome: acquisition.outcome,
      origin: acquisition.origin, detail: acquisition.detail, transport: acquisition.transport, addresses: acquisition.addresses, tls: acquisition.tls })) };
    writeFileSync(output!, JSON.stringify(result, null, 2) + "\n");
    console.log(JSON.stringify({ passed, calls, outcomes: result.outcomes.map(item => ({ outcome: item.outcome, detail: item.detail, tlsAuthorized: item.tls?.authorized })) }));
    if (!passed) throw new Error("Literal pin / hostname identity regression");
  } finally { plain.stop(true); secure.stop(true); }
}
