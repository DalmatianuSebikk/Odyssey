/**
 * Read-only detection of what is installed on this machine.
 *
 * The inventory answers "what is here?" for the operator. It is not a capability grant:
 * nothing it finds becomes executable by a mission, and the PATH scan executes nothing.
 * `odyssey doctor --probe-host` additionally asks the host Python, the local Docker daemon
 * and the loopback Ollama server to identify themselves. Nothing is installed, started,
 * updated or removed here.
 */
import { existsSync, readdirSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";

export const HOST_TOOL_GROUPS = ["runtime", "container", "model", "web", "network", "code", "cloud", "red-team", "binary", "mobile"] as const;
export type HostToolGroup = (typeof HOST_TOOL_GROUPS)[number];

export interface HostToolSpec {
  readonly name: string;
  readonly group: HostToolGroup;
  readonly purpose: string;
}

const tool = (name: string, group: HostToolGroup, purpose: string): HostToolSpec => ({ name, group, purpose });

/** Command names Odyssey may one day qualify for isolated tool runs. Detection only. */
export const HOST_TOOLS: readonly HostToolSpec[] = Object.freeze([
  tool("bun", "runtime", "Odyssey runtime"),
  tool("python3", "runtime", "installer and verification scripts"),
  tool("docker", "container", "isolated worker images"),
  tool("ollama", "model", "installed local models"),
  tool("nuclei", "web", "template-based web checks"),
  tool("ffuf", "web", "content discovery"),
  tool("httpx", "web", "HTTP probing"),
  tool("katana", "web", "crawling"),
  tool("subfinder", "web", "subdomain discovery"),
  tool("gau", "web", "known URL collection"),
  tool("arjun", "web", "parameter discovery"),
  tool("wafw00f", "web", "WAF identification"),
  tool("dalfox", "web", "XSS analysis"),
  tool("sqlmap", "web", "SQL injection detection"),
  tool("zap", "web", "web proxy and scanner"),
  tool("zap.sh", "web", "web proxy and scanner"),
  tool("mitmdump", "web", "traffic inspection"),
  tool("dnsx", "network", "DNS resolution"),
  tool("naabu", "network", "port scanning"),
  tool("nmap", "network", "port and service scanning"),
  tool("masscan", "network", "large-scale port scanning"),
  tool("tlsx", "network", "certificate inspection"),
  tool("semgrep", "code", "static analysis"),
  tool("codeql", "code", "semantic code analysis"),
  tool("trivy", "code", "dependency, image and configuration scanning"),
  tool("grype", "code", "vulnerability scanning"),
  tool("syft", "code", "software bill of materials"),
  tool("osv-scanner", "code", "open-source vulnerability scanning"),
  tool("gitleaks", "code", "secret detection"),
  tool("trufflehog", "code", "secret detection"),
  tool("cve-bin-tool", "binary", "binary vulnerability scanning"),
  tool("aws", "cloud", "AWS command line"),
  tool("az", "cloud", "Azure command line"),
  tool("gcloud", "cloud", "Google Cloud command line"),
  tool("prowler", "cloud", "cloud security assessment"),
  tool("scoutsuite", "cloud", "cloud security assessment"),
  tool("bloodhound", "red-team", "Active Directory analysis"),
  tool("netexec", "red-team", "network protocol assessment"),
  tool("nxc", "red-team", "network protocol assessment"),
  tool("impacket-smbclient", "red-team", "SMB client"),
  tool("certipy", "red-team", "AD certificate services"),
  tool("Responder", "red-team", "LLMNR, NBT-NS and mDNS analysis"),
  tool("mitm6", "red-team", "DNS analysis"),
  tool("kerbrute", "red-team", "Kerberos enumeration"),
  tool("enum4linux-ng", "red-team", "SMB enumeration"),
  tool("evil-winrm", "red-team", "WinRM client"),
  tool("ligolo-ng", "red-team", "tunnelling"),
  tool("msfconsole", "red-team", "Metasploit console"),
  tool("ghidraRun", "binary", "Ghidra desktop"),
  tool("analyzeHeadless", "binary", "Ghidra headless analysis"),
  tool("radare2", "binary", "reverse engineering"),
  tool("r2", "binary", "reverse engineering"),
  tool("jadx", "mobile", "Android decompilation"),
  tool("mobsf", "mobile", "mobile security testing"),
  tool("frida", "mobile", "dynamic instrumentation"),
]);

const PATH_DELIMITER = process.platform === "win32" ? ";" : ":";

export interface HostToolFinding extends HostToolSpec {
  /** Absolute path of the first executable match on the PATH, or null. */
  readonly path: string | null;
}

export interface HostOllamaModel {
  readonly name: string;
  readonly sizeBytes: number | null;
}

export interface HostProbes {
  readonly python: { readonly path: string | null; readonly version: string | null };
  readonly docker: {
    readonly status: "available" | "unavailable";
    readonly serverVersion: string | null;
    readonly imageCount: number | null;
    readonly images: readonly string[];
  };
  readonly ollama: { readonly status: "available" | "unavailable"; readonly models: readonly HostOllamaModel[] };
}

export interface HostInventory {
  readonly schemaVersion: "host-inventory-v1";
  readonly platform: string;
  readonly arch: string | null;
  readonly tools: readonly HostToolFinding[];
  /** File names under ~/.cybermes/bin (available for operator-configured operational MCP). */
  readonly cybermesBinaries: readonly string[];
  /** Present only after `odyssey doctor --probe-host`. */
  readonly probes: HostProbes | null;
}

/** `Stats.mode` exists at runtime but is absent from the Bun type definitions. */
function isExecutableFile(path: string): boolean {
  try {
    const stats = statSync(path) as unknown as { isFile(): boolean; mode?: number };
    return stats.isFile() && (stats.mode === undefined || (stats.mode & 0o111) !== 0);
  } catch {
    return false;
  }
}

/** First executable match per tool, in PATH order. Empty and relative PATH entries are ignored. */
export function scanHostTools(
  pathEnv: string | undefined,
  isExecutable: (path: string) => boolean = isExecutableFile,
  tools: readonly HostToolSpec[] = HOST_TOOLS,
): HostToolFinding[] {
  const directories = (pathEnv ?? "")
    .split(PATH_DELIMITER)
    .filter((entry) => entry !== "" && isAbsolute(entry));
  return tools.map((spec) => ({ ...spec, path: directories.map((directory) => join(directory, spec.name)).find(isExecutable) ?? null }));
}

export function listCybermesBinaries(directory: string = join(homedir(), ".cybermes", "bin")): readonly string[] {
  try {
    return readdirSync(directory).filter((name) => /^cybermes-mcp-/.test(name)).sort();
  } catch {
    return [];
  }
}

export function buildHostInventory(
  env: Readonly<Record<string, string | undefined>> = process.env,
  options: { readonly isExecutable?: (path: string) => boolean; readonly cybermesDirectory?: string } = {},
): HostInventory {
  return {
    schemaVersion: "host-inventory-v1",
    platform: process.platform,
    arch: (process as unknown as { readonly arch?: string }).arch ?? null,
    tools: scanHostTools(env.PATH, options.isExecutable),
    cybermesBinaries: listCybermesBinaries(options.cybermesDirectory),
    probes: null,
  };
}

export interface HostCommandOutcome {
  readonly cause: "completed" | "timed-out" | "output-limit" | "not-found" | "failed";
  readonly exitCode: number | null;
  readonly stdout: string;
}

/** Runs one fixed argv (never a shell) with a deadline and an output cap. */
export type HostCommandRunner = (
  argv: readonly string[],
  limits: { readonly timeoutMs: number; readonly maxBytes: number },
) => Promise<HostCommandOutcome>;

export const HOST_COMMAND_TIMEOUT_MS = 10_000;
export const HOST_COMMAND_MAX_BYTES = 64 * 1024;
export const HOST_MAX_LISTED = 64;

export const runHostCommand: HostCommandRunner = async (argv, limits) => {
  let child: { exited: Promise<number>; stdout: ReadableStream<Uint8Array>; kill(signal: number): void };
  try {
    child = Bun.spawn({
      cmd: [...argv],
      cwd: tmpdir(),
      env: { PATH: process.env.PATH ?? "", HOME: "/var/empty", LANG: "C" },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
    });
  } catch {
    return { cause: "not-found", exitCode: null, stdout: "" };
  }
  let cause: HostCommandOutcome["cause"] = "completed";
  const stop = (why: HostCommandOutcome["cause"]): void => {
    if (cause === "completed") cause = why;
    try {
      child.kill(9);
    } catch {
      /* already exited */
    }
  };
  const timer = setTimeout(() => stop("timed-out"), limits.timeoutMs);
  try {
    const reader = child.stdout.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      const data = part.value ?? new Uint8Array(0);
      const admitted = data.subarray(0, Math.max(0, limits.maxBytes - total));
      total += admitted.length;
      if (admitted.length > 0) chunks.push(admitted);
      if (admitted.length !== data.length) stop("output-limit");
    }
    const exitCode = await child.exited;
    if (cause === "completed" && exitCode !== 0) cause = "failed";
    const output = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.length; }
    return { cause, exitCode, stdout: new TextDecoder("utf-8").decode(output) };
  } catch {
    stop("failed");
    return { cause, exitCode: null, stdout: "" };
  } finally {
    clearTimeout(timer);
  }
};

/** Where the probes find their programs: Docker Desktop's private binary first, then the PATH. */
export function resolveHostProbePaths(
  inventory: HostInventory,
  home: string = homedir(),
): { readonly pythonPath: string | null; readonly dockerPath: string | null; readonly dockerSocket: string | null } {
  const dockerDesktop = "/Applications/Docker.app/Contents/Resources/bin/docker";
  const dockerPath =
    process.platform === "darwin" && isExecutableFile(dockerDesktop)
      ? dockerDesktop
      : (inventory.tools.find((entry) => entry.name === "docker")?.path ?? null);
  const sockets = [join(home, ".docker", "run", "docker.sock"), "/var/run/docker.sock"];
  return {
    pythonPath: inventory.tools.find((entry) => entry.name === "python3")?.path ?? null,
    dockerPath,
    dockerSocket: sockets.find((candidate) => existsSync(candidate)) ?? null,
  };
}

function lines(text: string): string[] {
  return text.split("\n").map((line) => line.trim()).filter((line) => line !== "");
}

export async function probeHostServices(
  run: HostCommandRunner,
  paths: { readonly pythonPath: string | null; readonly dockerPath: string | null; readonly dockerSocket: string | null },
  listOllama: () => Promise<readonly HostOllamaModel[]>,
): Promise<HostProbes> {
  const limits = { timeoutMs: HOST_COMMAND_TIMEOUT_MS, maxBytes: HOST_COMMAND_MAX_BYTES };
  let python: HostProbes["python"] = { path: paths.pythonPath, version: null };
  if (paths.pythonPath !== null) {
    const result = await run([paths.pythonPath, "--version"], limits);
    const version = result.cause === "completed" && result.exitCode === 0 ? /Python (\d+\.\d+\.\d+)/.exec(result.stdout) : null;
    python = { path: paths.pythonPath, version: version?.[1] ?? null };
  }
  let docker: HostProbes["docker"] = { status: "unavailable", serverVersion: null, imageCount: null, images: [] };
  if (paths.dockerPath !== null) {
    const dockerArgs = [...(paths.dockerSocket !== null ? ["--host", `unix://${paths.dockerSocket}`] : [])];
    const version = await run([paths.dockerPath, ...dockerArgs, "version", "--format", "{{.Server.Version}}"], limits);
    const serverVersion = version.cause === "completed" && version.exitCode === 0 ? version.stdout.trim() : "";
    if (/^\d+\.\d+\.\d+/.test(serverVersion)) {
      const images = await run([paths.dockerPath, ...dockerArgs, "image", "ls", "--format", "{{.Repository}}:{{.Tag}}"], limits);
      const listed = images.cause === "completed" && images.exitCode === 0 ? lines(images.stdout) : [];
      docker = { status: "available", serverVersion: serverVersion, imageCount: listed.length, images: listed.slice(0, HOST_MAX_LISTED) };
    }
  }
  let ollama: HostProbes["ollama"] = { status: "unavailable", models: [] };
  try {
    const models = await listOllama();
    ollama = {
      status: "available",
      models: models
        .filter((model) => typeof model.name === "string" && model.name !== "")
        .slice(0, HOST_MAX_LISTED)
        .map((model) => ({ name: model.name, sizeBytes: model.sizeBytes })),
    };
  } catch {
    /* reported as unavailable; the probe never degrades the health verdict */
  }
  return { python, docker, ollama };
}
