import { describe, expect, test } from "bun:test";
import { EGRESS_PROXY_SOURCE, encodeWorkerEgressConfig, parseEgressAudit, type WorkerEgressPolicy } from "../../src/execution/egress-proxy.ts";
import { egressProxyContainerArguments, pythonWorkerContainerArguments, validateEgressProxyInspection,
  validatePythonWorkerInspection } from "../../src/execution/python-worker.ts";
import { sha256Digest } from "../../src/contracts/canonical.ts";

const POLICY: WorkerEgressPolicy = { origins: ["http://127.0.0.1:3000", "https://target.example"], methods: ["GET", "HEAD"],
  excludePaths: ["/admin"], requestsPerMinutePerOrigin: 120 };

describe("worker egress proxy policy", () => {
  test("the guest receives one validated JSON line and nothing invalid reaches Docker", () => {
    const line = encodeWorkerEgressConfig(POLICY, 90);
    expect(line.endsWith("\n")).toBe(true);
    expect(line.trim().split("\n")).toHaveLength(1);
    expect(JSON.parse(line)).toEqual({ origins: POLICY.origins, methods: ["GET", "HEAD"], excludePaths: ["/admin"], perMinute: 120,
      hostGateway: "host.docker.internal", lifetimeSeconds: 90, packages: [] });
    for (const invalid of [
      { ...POLICY, origins: [] },
      { ...POLICY, origins: ["http://user:secret@target.example"] },
      { ...POLICY, origins: ["http://target.example/path"] },
      { ...POLICY, origins: ["ftp://target.example"] },
      { ...POLICY, methods: [] },
      { ...POLICY, methods: ["GET\r\nX-Injected: yes"] },
      { ...POLICY, excludePaths: ["admin"] },
      { ...POLICY, excludePaths: ["/with space"] },
      { ...POLICY, requestsPerMinutePerOrigin: 0 },
      { ...POLICY, requestsPerMinutePerOrigin: 6001 },
    ]) expect(() => encodeWorkerEgressConfig(invalid, 90)).toThrow();
    expect(() => encodeWorkerEgressConfig(POLICY, 701)).toThrow();
    // Tool installation inside a survey job reaches the two fixed package indexes and nothing else.
    const packages = JSON.parse(encodeWorkerEgressConfig({ ...POLICY, packageSources: true }, 620));
    expect(packages.packages).toEqual(["pypi.org", "files.pythonhosted.org"]);
    expect(packages.lifetimeSeconds).toBe(620);
    expect(JSON.parse(encodeWorkerEgressConfig({ ...POLICY, allowPrivateAddresses: true }, 90)).allowPrivate).toBe(true);
    expect(() => encodeWorkerEgressConfig({ ...POLICY, packageSources: false as never }, 90)).toThrow();
    expect(() => encodeWorkerEgressConfig(POLICY, -1)).toThrow();
  });

  test("audit lines become bounded entries and anything else is dropped", () => {
    const row = (value: unknown) => JSON.stringify(value);
    const entries = parseEgressAudit([
      row({ kind: "http", method: "GET", origin: "http://127.0.0.1:3000", path: "/a", status: 200, requestBytes: 0, responseBytes: 12 }),
      "not json",
      row({ kind: "unknown" }),
      row({ kind: "denied", reason: "origin-not-declared", method: "GET", origin: "http://127.0.0.1:9", path: "/" }),
      row({ kind: "connect", origin: "https://target.example:443", requestBytes: 3, responseBytes: 4 }),
      row({ kind: "http", method: "GET", origin: "x".repeat(600), path: "/b", status: 500, requestBytes: 0, responseBytes: 0 }),
      "x".repeat(3000),
    ].join("\n") + "\n");
    expect(entries.map(entry => entry.kind)).toEqual(["http", "denied", "connect", "http"]);
    // A line without its own moment reads as the start of the job.
    expect(entries[0]).toEqual({ kind: "http", method: "GET", origin: "http://127.0.0.1:3000", path: "/a", status: 200, requestBytes: 0, responseBytes: 12, at: 0 });
    expect(entries[1]).toEqual({ kind: "denied", reason: "origin-not-declared", method: "GET", origin: "http://127.0.0.1:9", path: "/", at: 0 });
    expect(parseEgressAudit(row({ kind: "connect", origin: "https://target.example", requestBytes: 1, responseBytes: 2, at: 1.5 }))[0]?.at).toBe(1.5);
    expect((entries[3] as { origin: string }).origin.length).toBe(512);
    expect(parseEgressAudit("")).toEqual([]);
    expect(parseEgressAudit(Array.from({ length: 20000 }, () => row({ kind: "connect", origin: "https://a.example:443", requestBytes: 0, responseBytes: 0 })).join("\n"))).toHaveLength(16384);
  });
});

describe("worker egress containers", () => {
  const imageId = `sha256:${"a".repeat(64)}` as const;
  const token = "0123456789abcdef0123456789abcdef";
  const jobId = "egress-job-1";
  const network = "odyssey-egress-" + sha256Digest(jobId).slice(7, 27);

  function workerInspection(spec: ReturnType<typeof pythonWorkerContainerArguments>) {
    const mode = spec.network ?? "none";
    return { Id: "c".repeat(64), Image: imageId, Name: `/${spec.name}`, Path: "/usr/local/bin/python3", Args: spec.command,
      State: { Status: "created", Running: false }, Mounts: [], NetworkSettings: { Networks: { [mode]: {} } },
      Config: { User: "65534:65534", OpenStdin: true, Tty: false, WorkingDir: "/tmp", Labels: spec.labels, Volumes: null, Env: ["HOME=/tmp"] },
      HostConfig: { NetworkMode: mode, ReadonlyRootfs: true, Privileged: false, CapAdd: null, CapDrop: ["ALL"], SecurityOpt: ["no-new-privileges=true"],
        Binds: null, Mounts: null, VolumesFrom: null, Devices: [], DeviceRequests: null, DeviceCgroupRules: null, GroupAdd: null, PortBindings: {},
        PublishAllPorts: false, IpcMode: "none", PidMode: "", UTSMode: "", CgroupnsMode: "private", Runtime: "runc", PidsLimit: 512, Memory: 2147483648,
        MemorySwap: 2147483648, NanoCpus: 4000000000, Tmpfs: { "/tmp": "rw,noexec,nosuid,nodev,size=512m,mode=1777", "/odyssey-tools": "rw,nosuid,nodev,size=256m,mode=1777" }, LogConfig: { Type: "none", Config: {} },
        RestartPolicy: { Name: "no", MaximumRetryCount: 0 }, AutoRemove: true,
        Ulimits: [{ Name: "core", Soft: 0, Hard: 0 }, { Name: "nofile", Soft: 1024, Hard: 1024 }], MaskedPaths: ["/proc/kcore"], ReadonlyPaths: ["/proc/sys"] } };
  }

  function proxyInspection(spec: ReturnType<typeof egressProxyContainerArguments>, networks: readonly string[]) {
    return { Id: "d".repeat(64), Image: imageId, Name: `/${spec.name}`, Path: "/usr/local/bin/python3",
      Args: spec.argv.slice(spec.argv.indexOf(imageId) + 1), State: { Status: "created", Running: false }, Mounts: [],
      NetworkSettings: { Networks: Object.fromEntries(networks.map(name => [name, {}])) },
      Config: { User: "65534:65534", OpenStdin: true, Tty: false, Labels: spec.labels, Volumes: null, Env: [] },
      HostConfig: { ReadonlyRootfs: true, Privileged: false, CapAdd: null, CapDrop: ["ALL"],
        SecurityOpt: ["no-new-privileges=true"], Binds: null, Mounts: null, PortBindings: {}, PublishAllPorts: false, PidsLimit: 256,
        Memory: 134217728, MemorySwap: 134217728, LogConfig: { Type: "none" }, RestartPolicy: { Name: "no" }, AutoRemove: true,
        // Docker keeps the launch network as primary; attaching the bridge only adds membership.
        NetworkMode: spec.argv.find(arg => arg.startsWith("--network="))!.slice(10) } };
  }

  test("an egress job joins only the private network its own identity names", () => {
    const spec = pythonWorkerContainerArguments(imageId, jobId, token, network);
    expect(spec.network).toBe(network);
    expect(spec.argv).toContain(`--network=${network}`);
    expect(spec.argv).not.toContain("--network=none");
    // The guest itself waits for the proxy and routes model code through it.
    expect(spec.command.at(-1)).toContain("odyssey-egress");
    expect(spec.command.at(-1)).toContain('"HTTP_PROXY":"http://odyssey-egress:3128"');
    // A network that belongs to another job, or none, is refused before Docker is contacted.
    expect(() => pythonWorkerContainerArguments(imageId, jobId, token, "odyssey-egress-" + "0".repeat(20))).toThrow();
    // Direct network access for work with no declared scope is the default bridge, qualified separately.
    const bridge = pythonWorkerContainerArguments(imageId, jobId, token, "bridge");
    expect(bridge.argv).toContain("--network=bridge");
    expect(validatePythonWorkerInspection(workerInspection(bridge), bridge, imageId)).toBe("c".repeat(64));
    expect(() => pythonWorkerContainerArguments(imageId, jobId, token, "host")).toThrow();
    const offline = pythonWorkerContainerArguments(imageId, jobId, token);
    expect(offline.network).toBeUndefined();
    expect(offline.command.at(-1)).not.toContain("odyssey-egress");
    expect(validatePythonWorkerInspection(workerInspection(offline), offline, imageId)).toBe("c".repeat(64));
    const actual = workerInspection(spec);
    expect(validatePythonWorkerInspection(actual, spec, imageId)).toBe("c".repeat(64));
    // A second membership, or the wrong primary network, is drift and fails closed.
    actual.NetworkSettings.Networks = { [network]: {}, bridge: {} };
    expect(() => validatePythonWorkerInspection(actual, spec, imageId)).toThrow(/membership/);
    actual.NetworkSettings.Networks = { [network]: {} };
    actual.HostConfig.NetworkMode = "none";
    expect(() => validatePythonWorkerInspection(actual, spec, imageId)).toThrow(/isolation/);
    const plain = workerInspection(offline);
    plain.NetworkSettings.Networks = { none: {}, bridge: {} };
    expect(() => validatePythonWorkerInspection(plain, offline, imageId)).toThrow(/membership/);
  });

  test("the proxy container is checked against the same closed configuration", () => {
    const proxy = egressProxyContainerArguments(imageId, network);
    expect(proxy.name).toBe(`odyssey-egress-proxy-${sha256Digest(network).slice(7, 39)}`);
    expect(proxy.labels).toEqual({ "odyssey.egress": "proxy", "odyssey.egress.job": sha256Digest(jobId).slice(7, 27) });
    expect(proxy.argv).toContain(`--network=${network}`);
    expect(proxy.argv).toContain("--network-alias=odyssey-egress");
    expect(proxy.argv.some(arg => arg === "--internal")).toBe(false);
    // Only the bridge attachment changes; the launch arguments stay the primary network.
    const attached = proxyInspection(proxy, ["bridge", network]);
    expect(validateEgressProxyInspection(attached, proxy, imageId, [network, "bridge"])).toBe("d".repeat(64));
    expect(validateEgressProxyInspection(proxyInspection(proxy, [network]), proxy, imageId, [network])).toBe("d".repeat(64));
    expect(() => validateEgressProxyInspection(attached, proxy, imageId, [network])).toThrow(/membership/);
    attached.HostConfig.Privileged = true;
    expect(() => validateEgressProxyInspection(attached, proxy, imageId, [network, "bridge"])).toThrow(/isolation/);
    attached.HostConfig.Privileged = false;
    attached.HostConfig.NetworkMode = "bridge";
    expect(() => validateEgressProxyInspection(attached, proxy, imageId, [network, "bridge"])).toThrow(/isolation/);
    expect(() => validateEgressProxyInspection(proxyInspection(egressProxyContainerArguments(imageId, "odyssey-egress-" + "f".repeat(20)), [network]), proxy, imageId, [network])).toThrow(/identity/);
  });
});

const PROBE_CLIENT = "import socket,sys\ntry:\n    socket.create_connection(('127.0.0.1',int(sys.argv[1])),1).close()\nexcept OSError:\n    sys.exit(1)";

/** One raw proxy request sent by the host's own Python, answered as text until the proxy closes the connection. */
async function exchange(port: number, request: string): Promise<string> {
  const client = [
    "import socket,sys",
    "s=socket.create_connection(('127.0.0.1',int(sys.argv[1])),5)",
    "s.settimeout(10)",
    "s.sendall(sys.argv[2].encode('latin1'))",
    "out=b''",
    "try:",
    "    while True:",
    "        chunk=s.recv(65536)",
    "        if not chunk:break",
    "        out+=chunk",
    "except OSError:pass",
    "sys.stdout.buffer.write(out)",
  ].join("\n");
  const answer = Bun.spawn({ cmd: ["python3", "-I", "-S", "-c", client, String(port), request], stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  return await new Response(answer.stdout).text();
}

/** A bounded wait that does not depend on the runtime's timer typings. */
const pause = (ms: number) => new Promise<void>(resolve => { setTimeout(() => resolve(), ms); });

/** True once the guest proxy accepts a connection. */
async function listening(port: number): Promise<boolean> {
  const probe = Bun.spawn({ cmd: ["python3", "-I", "-S", "-c", PROBE_CLIENT, String(port)], stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  return await probe.exited === 0;
}

async function awaitGuest(port: number): Promise<void> {
  for (let attempt = 0; attempt < 200 && !(await listening(port)); attempt++) await pause(50);
}

describe("worker egress proxy guest", () => {
  const python = (() => { try { return Bun.spawnSync({ cmd: ["python3", "--version"], stdout: "pipe", stderr: "pipe" }).exitCode === 0; } catch { return false; } })();
  const spawnGuest = (port: number) => Bun.spawn({ cmd: ["python3", "-I", "-S", "-B", "-u", "-c", EGRESS_PROXY_SOURCE.replace("PORT=3128", `PORT=${port}`)],
    stdin: "pipe", stdout: "pipe", stderr: "pipe" });

  test("forwards what the policy declares and refuses everything else with a reason", async () => {
    if (!python) return;
    const allowedHits: string[] = [], undeclaredHits: string[] = [];
    const allowed = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: request => {
      allowedHits.push(`${request.method} ${request.url}`);
      return new Response(`hit ${request.method} ${request.url}`);
    } });
    const undeclared = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: request => {
      undeclaredHits.push(`${request.method} ${request.url}`);
      return new Response(`hit ${request.method} ${request.url}`);
    } });
    // A port that was free a moment ago; the guest proxy binds it.
    const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: request => new Response(request.url) });
    const port = probe.port;
    probe.stop();
    const origin = `http://127.0.0.1:${allowed.port}`, other = `http://127.0.0.1:${undeclared.port}`;
    const guest = spawnGuest(port);
    try {
      guest.stdin.write(JSON.stringify({ origins: [origin], methods: ["GET", "HEAD"], excludePaths: ["/secret"],
        perMinute: 60, hostGateway: "127.0.0.1", lifetimeSeconds: 30 }) + "\n");
      await guest.stdin.flush();
      await awaitGuest(port);
      const get = (target: string) => `GET ${target} HTTP/1.1\r\nHost: ${target.slice(7)}\r\nProxy-Connection: keep-alive\r\n\r\n`;
      expect(await exchange(port, get(`${origin}/hello?x=1`))).toMatch(/^HTTP\/1\.1 200[\s\S]*hit GET \/hello\?x=1/);
      const refused = await exchange(port, get(`${other}/x`));
      expect(refused).toMatch(/^HTTP\/1\.1 403/);
      expect(refused).toContain("X-Odyssey-Egress-Denied: origin-not-declared");
      expect(await exchange(port, get(`${origin}/secret/token`))).toContain("X-Odyssey-Egress-Denied: path-excluded");
      expect(await exchange(port, `POST ${origin}/hello HTTP/1.1\r\nHost: ${origin.slice(7)}\r\nContent-Length: 0\r\n\r\n`)).toContain("X-Odyssey-Egress-Denied: method-not-allowed");
      // A plain-HTTP origin is never a tunnel: that would hide the path and method from the policy.
      expect(await exchange(port, `CONNECT 127.0.0.1:${allowed.port} HTTP/1.1\r\nHost: 127.0.0.1:${allowed.port}\r\n\r\n`)).toContain("X-Odyssey-Egress-Denied: origin-not-declared");
      expect(await exchange(port, "GET /relative HTTP/1.1\r\nHost: localhost\r\n\r\n")).toContain("X-Odyssey-Egress-Denied: malformed");
      guest.stdin.end();
      const exitCode = await guest.exited;
      const stdout = await new Response(guest.stdout).text(), stderr = await new Response(guest.stderr).text();
      expect(exitCode).toBe(0);
      expect(stderr).toBe("");
      expect(allowedHits).toEqual(["GET /hello?x=1"]);
      expect(undeclaredHits).toEqual([]);
      const entries = parseEgressAudit(stdout);
      expect(entries.map(entry => entry.kind === "http" ? `http ${entry.status}` : entry.kind === "connect" ? "connect" : `denied ${entry.reason}`)).toEqual([
        "http 200", "denied origin-not-declared", "denied path-excluded", "denied method-not-allowed", "denied origin-not-declared", "denied malformed"]);
    } finally {
      guest.kill(9);
      allowed.stop(); undeclared.stop();
    }
  });

  test("the proxy stops when the host ends its input and never outlives its deadline", async () => {
    if (!python) return;
    const target = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: request => new Response(request.url) });
    const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: request => new Response(request.url) });
    const port = probe.port;
    probe.stop();
    const guest = spawnGuest(port);
    try {
      guest.stdin.write(JSON.stringify({ origins: [`http://127.0.0.1:${target.port}`], methods: ["GET"], excludePaths: [], perMinute: 60,
        hostGateway: "127.0.0.1", lifetimeSeconds: 60 }) + "\n");
      await guest.stdin.flush();
      await awaitGuest(port);
      let exited = false;
      void guest.exited.then(() => { exited = true; });
      await pause(400);
      expect(exited).toBe(false);
      guest.stdin.end();
      expect(await guest.exited).toBe(0);
      // The readiness probe leaves no audit line: an empty request is closed silently.
      expect(JSON.parse((await new Response(guest.stdout).text()).trim().split("\n")[0]!)).toEqual({ kind: "ready", at: expect.any(Number) });
    } finally {
      guest.kill(9);
      target.stop();
    }
  });

  test("a declared plain-HTTP origin becomes a tunnel only when every method is allowed", async () => {
    if (!python) return;
    const hits: string[] = [];
    const target = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: request => {
      hits.push(`${request.method} ${request.url}`);
      return new Response(`hit ${request.method} ${request.url}`, { headers: { connection: "close" } });
    } });
    const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: request => new Response(request.url) });
    const port = probe.port;
    probe.stop();
    const origin = `http://127.0.0.1:${target.port}`;
    const connect = `CONNECT 127.0.0.1:${target.port} HTTP/1.1\r\nHost: 127.0.0.1:${target.port}\r\n\r\n`;
    const inner = `GET /through-tunnel HTTP/1.1\r\nHost: 127.0.0.1:${target.port}\r\nConnection: close\r\n\r\n`;
    for (const [methods, tunnels] of [["GET", false], ["*", true]] as const) {
      hits.length = 0;
      const guest = spawnGuest(port);
      try {
        guest.stdin.write(JSON.stringify({ origins: [origin], methods: [methods], excludePaths: ["/secret"], perMinute: 60,
          hostGateway: "127.0.0.1", lifetimeSeconds: 30 }) + "\n");
        await guest.stdin.flush();
        await awaitGuest(port);
        const answer = await exchange(port, connect + inner);
        // A tunnel hides its method and path, so it is reserved for the depth that allows every method.
        if (tunnels) {
          expect(answer).toMatch(/^HTTP\/1\.1 200[\s\S]*hit GET http:\/\/127\.0\.0\.1:\d+\/through-tunnel/);
        } else {
          expect(answer).toContain("X-Odyssey-Egress-Denied: origin-not-declared");
        }
        guest.stdin.end();
        expect(await guest.exited).toBe(0);
        const entries = parseEgressAudit(await new Response(guest.stdout).text());
        expect(entries.some(entry => entry.kind === "connect" && entry.origin === origin)).toBe(tunnels);
      } finally {
        guest.kill(9);
      }
      expect(hits).toEqual(tunnels ? ["GET http://127.0.0.1:" + target.port + "/through-tunnel"] : []);
    }
    target.stop();
  });
});
