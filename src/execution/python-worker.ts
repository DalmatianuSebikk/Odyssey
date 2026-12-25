import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { hashCanonicalValue, sha256Digest } from "../contracts/canonical.ts";
import type { IsoTimestamp, Sha256Digest } from "../contracts/types.ts";
import { EGRESS_CHILD_ENVIRONMENT, EGRESS_HOST_GATEWAY, EGRESS_PROXY_ALIAS, EGRESS_PROXY_PORT, EGRESS_PROXY_SOURCE, encodeWorkerEgressConfig,
  parseEgressAudit, type EgressAuditEntry, type WorkerEgressPolicy } from "./egress-proxy.ts";
import { WORKER_TOOLS } from "../contracts/worker-tools.ts";

export interface PythonWorkerQualification {
  readonly schemaVersion: "python-worker-v1";
  readonly imageId: Sha256Digest;
  readonly runtimeDigest: Sha256Digest;
  readonly environmentDigest: Sha256Digest;
  readonly qualifiedAt: IsoTimestamp;
  readonly pythonVersion: string;
  readonly checks: Readonly<Record<string, boolean>>;
  /** Informational only: a guest binary's identity never grants a capability. */
  /** Informational only: a guest binary's identity never grants a capability. A version is what the
   * qualified image really holds, or null when the tool is missing; a missing tool is never offered to a model. */
  readonly toolInventory?: Readonly<{ curlVersion: string | null; tools: Readonly<Record<string, string | null>> }>;
}

export interface PythonWorkerJob {
  /** Optional globally scoped host attempt identity for crash recovery. */
  readonly jobId?: string;
  readonly scriptDigest: Sha256Digest;
  readonly sourceDigest: Sha256Digest;
  readonly source: string;
  readonly inputs: readonly { readonly evidenceId: string; readonly contentHash: Sha256Digest; readonly rawContent: string }[];
  readonly timeoutMs: number;
  readonly maxOutputBytes: number;
  /** Target access. Present only for a job whose scope the operator declared; the job then runs inside a private
   *  network whose single exit is the allowlist proxy (see `egress-proxy.ts`). */
  readonly egress?: WorkerEgressPolicy;
  /** Direct network access on Docker's default bridge for a job with no declared scope (the operator's decision:
   *  the container is the boundary). The operator's own machine is reachable as `host.docker.internal`. */
  readonly network?: "bridge";
  /** A shell command line run inside the same confined container instead of Python source. */
  readonly command?: string;
  /** Optional persistent per-mission session key (bridge network only). Reuses one confined container
   *  for this mission so /tmp artifacts, cookies and /odyssey-tools packages persist across commands. */
  readonly sessionKey?: string;
}

export interface PythonWorkerResult {
  readonly status: "succeeded" | "failed" | "timed-out" | "cancelled" | "output-limit" | "worker-error";
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly durationMs: number;
  readonly cleanupVerified: boolean;
  /** What the allowlist proxy did for this job: one entry per request, tunnel and refusal. */
  readonly egress?: { readonly entries: readonly EgressAuditEntry[] };
  /** The network the job actually ran with. */
  readonly network?: "none" | "bridge" | "egress";
}

export interface PythonWorker {
  readonly qualification: PythonWorkerQualification;
  execute(job: PythonWorkerJob, signal?: AbortSignal, authorized?: () => boolean): Promise<PythonWorkerResult>;
  /** Only call for an exact, inactive, durable attempt after its lease expires. */
  recover?(jobId: string): Promise<boolean>;
}

const MAX_SOURCE_BYTES = 256 * 1024;
const MAX_PAYLOAD_BYTES = 16 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 64 * 1024;
const MAX_COMMAND_BYTES = 16 * 1024;
const MAX_TIMEOUT_MS = 600000;
// The plan's limits: raised, not removed. The container, not a lack of room, is the boundary.
const MEMORY = 2 * 1024 * 1024 * 1024;
const PROXY_MEMORY = 128 * 1024 * 1024;
const SCRATCH = 512 * 1024 * 1024;
const TOOLS_SCRATCH = 256 * 1024 * 1024;
const CONTROL_TIMEOUT_MS = 10000;
const TMPFS = "rw,noexec,nosuid,nodev,size=512m,mode=1777";
// A job may install its own tools here (executable, ephemeral, never a host mount).
const TOOLS_TMPFS = "rw,nosuid,nodev,size=256m,mode=1777";
const EGRESS_LABEL = "odyssey.egress";
const EGRESS_JOB_LABEL = "odyssey.egress.job";
const EGRESS_NETWORK_PREFIX = "odyssey-egress-";
/** The proxy must outlive any job: a job is bounded by its ten minute guest deadline plus attachment time. */
const EGRESS_PROXY_LIFETIME_SECONDS = 620;
const EGRESS_MAX_AUDIT_BYTES = 2 * 1024 * 1024;
const BIN = "/Applications/Docker.app/Contents/Resources/bin/docker";
const PYTHON = "/usr/local/bin/python3";
const WORKER_LABEL = "odyssey.python-worker";
const JOB_LABEL = "odyssey.python-worker.job";
const SESSION_LABEL = "odyssey.python-worker.session";
const OWNER_LABEL = "odyssey.python-worker.owner";
const SESSION_IDLE_MS = 15 * 60 * 1000;
const SESSION_MAX_CONTAINERS = 4;
const SESSION_KEEPER = String.raw`import signal,sys,time
signal.signal(signal.SIGTERM,lambda *_:sys.exit(0))
signal.signal(signal.SIGINT,lambda *_:sys.exit(0))
time.sleep(3600)`;
const IMAGE_ENV_KEYS = new Set(["PATH", "LANG", "LC_ALL", "PYTHON_VERSION", "PYTHON_SHA256", "GPG_KEY", "PYTHONUNBUFFERED", "PYTHONDONTWRITEBYTECODE", "HOME"]);
const safeClientEnvironment = Object.freeze({ HOME: "/var/empty", DOCKER_CONFIG: "/var/empty", PATH: "/usr/bin:/bin" });

// The actual child consumes only a JSON array on sys.stdin. Program text never
// enters Docker arguments, the host filesystem or a host interpreter.
const CHILD = String.raw`import io,json,sys
p=json.load(sys.stdin)
code=compile(p["source"],"<odyssey-script>","exec")
sys.stdin=io.TextIOWrapper(io.BytesIO(json.dumps(p["inputs"],ensure_ascii=False).encode("utf-8")),encoding="utf-8")
exec(code,{"__name__":"__main__","__file__":"<odyssey-script>"})`;

const SESSION_EXEC_RUNNER = String.raw`import json,os,subprocess,sys
p=json.load(sys.stdin)
env=dict(PATH="/usr/local/bin:/usr/bin:/bin:/odyssey-tools/bin",HOME="/tmp",TMPDIR="/tmp",PYTHONPATH="/odyssey-tools/py")
t=max(0.1,min(600.0,float(p["timeoutMs"])/1000.0))
# The child Python runs with -B (without -I/-S) so the image's pre-installed site-packages
# (requests, beautifulsoup4) and PYTHONPATH=/odyssey-tools/py both import cleanly on call #1,
# while SESSION_EXEC_RUNNER itself keeps -I -S -B (matching disposable worker semantics below).
cmd=["/bin/sh","-c",p["command"]] if "command" in p else ["/usr/local/bin/python3","-B","-c",__CHILD__]
stdin_data=None if "command" in p else json.dumps(p,ensure_ascii=False).encode("utf-8")
try:
    proc=subprocess.run(cmd,input=stdin_data,env=env,cwd="/tmp",timeout=t)
    sys.exit(proc.returncode)
except subprocess.TimeoutExpired:
    sys.exit(124)
`.replace("__CHILD__", JSON.stringify(CHILD));

// Trusted PID 1 checks its actual guest boundary before starting Python source.
// This also bounds the guest lifetime if the host CLI is killed. Exiting PID 1
// terminates remaining processes in this private PID namespace. Parent process
// dumpability is disabled before forking to keep the child out of its /proc fds.
const GUARD = String.raw`import os,socket,errno,resource
from pathlib import Path

def require(value):
    if not value:
        raise RuntimeError("worker boundary check failed")

__NETWORK_RULES__

def check_boundary():
    status=dict(line.split(":",1) for line in Path("/proc/self/status").read_text().splitlines() if ":" in line)
    require(os.getuid()==65534 and os.getgid()==65534 and os.getgroups()==[65534])
    require(all(int(status[k].strip(),16)==0 for k in ("CapInh","CapPrm","CapEff","CapBnd","CapAmb")))
    require(status["NoNewPrivs"].strip()=="1" and status["Seccomp"].strip()=="2")
    check_network()
    if hasattr(socket,"AF_VSOCK"):
        try:
            s=socket.socket(socket.AF_VSOCK,socket.SOCK_STREAM)
        except OSError as err:
            require(err.errno in (errno.EPERM, errno.EACCES, errno.EAFNOSUPPORT, errno.ENODEV))
        else:
            s.close()
            require(False)
    require(all(not os.path.exists(p) for p in ("/var/run/docker.sock","/run/docker.sock","/Users","/host")))
    root=os.statvfs("/")
    scratch=os.statvfs("/tmp")
    tools=os.statvfs("/odyssey-tools")
    require(bool(root.f_flag&os.ST_RDONLY))
    require((scratch.f_flag&(os.ST_NOSUID|os.ST_NODEV|os.ST_NOEXEC))==(os.ST_NOSUID|os.ST_NODEV|os.ST_NOEXEC))
    require(scratch.f_blocks*scratch.f_frsize<=536870912)
    require((tools.f_flag&(os.ST_NOSUID|os.ST_NODEV))==(os.ST_NOSUID|os.ST_NODEV) and not tools.f_flag&os.ST_RDONLY)
    require(tools.f_blocks*tools.f_frsize<=268435456)
    require(Path("/sys/fs/cgroup/memory.max").read_text().strip()=="2147483648")
    require(Path("/sys/fs/cgroup/memory.swap.max").read_text().strip()=="0")
    require(Path("/sys/fs/cgroup/pids.max").read_text().strip()=="512")
    quota,period=map(int,Path("/sys/fs/cgroup/cpu.max").read_text().split())
    require(0<quota<=4*period)
    require(resource.getrlimit(resource.RLIMIT_NOFILE)==(1024,1024) and resource.getrlimit(resource.RLIMIT_CORE)==(0,0))`;

// Offline jobs have no interface but loopback and no route at all. A bridge job has Docker's default network, with a
// default route, for work the operator started without a declared scope. An egress job owns one private internal network
// whose only other member is the allowlist proxy: exactly one subnet route and no default route, so the proxy is the
// single way out. The guest verifies either shape before any model source runs.
const NETWORK_RULES = {
  offline: String.raw`def check_network():
    require(len(Path("/proc/net/route").read_text().splitlines())==1)
    require(all(not (int(p.read_text().strip(),16)&1) for p in Path("/sys/class/net").glob("*/flags") if p.parent.name!="lo"))`,
  egress: String.raw`def check_network():
    routes=Path("/proc/net/route").read_text().splitlines()[1:]
    require(len(routes)==1 and routes[0].split()[1]!="00000000")
    require(sorted(p.parent.name for p in Path("/sys/class/net").glob("*/flags") if int(p.read_text().strip(),16)&1)==["eth0","lo"])`,
  bridge: String.raw`def check_network():
    routes=Path("/proc/net/route").read_text().splitlines()[1:]
    require(any(route.split()[1]=="00000000" for route in routes))
    require(sorted(p.parent.name for p in Path("/sys/class/net").glob("*/flags") if int(p.read_text().strip(),16)&1)==["eth0","lo"])`,
} as const;
type NetworkMode = "offline" | "bridge" | "egress";
const networkMode = (network: string | undefined): NetworkMode => network === undefined ? "offline" : network === "bridge" ? "bridge" : "egress";
const guardSource = (mode: NetworkMode): string => GUARD.replace("__NETWORK_RULES__", NETWORK_RULES[mode]);

// The model's child runs without -S so the image's pinned site-packages (requests, beautifulsoup4) import, with PYTHONPATH
// honored so a package the job installed into /odyssey-tools/py imports too, and with /odyssey-tools/bin on PATH; trusted PID 1 keeps -I -S.
const WATCHDOG_TEMPLATE = `__GUARD__
${String.raw`import ctypes,json,signal,socket,subprocess,sys,time
deadline=time.monotonic()+602
def deadline_exit(signum,frame):
    os._exit(124)
signal.signal(signal.SIGALRM,deadline_exit)
signal.setitimer(signal.ITIMER_REAL,5)
try:
    check_boundary()
    require(ctypes.CDLL(None,use_errno=True).prctl(4,0,0,0,0)==0)
    payload=sys.stdin.buffer.read(16777217)
    require(len(payload)<=16777216)
    job=json.loads(payload)
    require(type(job["timeoutMs"]) is int and 100<=job["timeoutMs"]<=600000)
    signal.setitimer(signal.ITIMER_REAL,max(0.001,min(deadline-time.monotonic(),job["timeoutMs"]/1000+2)))
__PROXY_WAIT__except Exception:
    print("Worker boundary rejected execution.",file=sys.stderr)
    sys.exit(125)
try:
    if "command" in job:
        result=subprocess.run(["/bin/sh","-c",job["command"]],stdin=subprocess.DEVNULL,cwd="/tmp",env=__CHILD_ENV__,
            timeout=job["timeoutMs"]/1000+1,check=False)
    else:
        result=subprocess.run([sys.executable,"-P","-s","-B","-u","-c",__CHILD_SOURCE__],input=payload,
            cwd="/tmp",env=__CHILD_ENV__,
            timeout=job["timeoutMs"]/1000+1,check=False)
except subprocess.TimeoutExpired:
    sys.exit(124)
except Exception:
    print("Worker child could not be started.",file=sys.stderr)
    sys.exit(125)
# Keep trusted worker sentinel statuses distinct from child exits.
code=result.returncode
sys.exit(1 if code in (124,125) else code if code>=0 else 128-code)`}`;
const CHILD_ENVIRONMENT ={ PATH: "/odyssey-tools/bin:/usr/local/bin:/usr/bin:/bin", LANG: "C.UTF-8", HOME: "/tmp", TMPDIR: "/tmp", PYTHONPATH: "/odyssey-tools/py" } as const;
// An egress job waits briefly for its proxy to listen before any model source runs.
const PROXY_WAIT = `    ready=time.monotonic()+3
    while True:
        try:
            socket.create_connection((${JSON.stringify(EGRESS_PROXY_ALIAS)},${EGRESS_PROXY_PORT}),timeout=0.5).close()
            break
        except OSError:
            if time.monotonic()>ready:
                print("Egress proxy is unavailable.",file=sys.stderr)
                sys.exit(125)
            time.sleep(0.05)
`;
/** The trusted guest PID 1 for one job. Every launch parameter is chosen here by the host. */
const watchdogSource = (network: string | undefined): string => {
  const mode = networkMode(network);
  return WATCHDOG_TEMPLATE.replace("__GUARD__", guardSource(mode))
    .replace("__PROXY_WAIT__", mode === "egress" ? PROXY_WAIT : "")
    .replaceAll("__CHILD_ENV__", JSON.stringify({ ...CHILD_ENVIRONMENT, ...(mode === "egress" ? EGRESS_CHILD_ENVIRONMENT : {}) }))
    .replace("__CHILD_SOURCE__", JSON.stringify(CHILD));
};

function check(ok: unknown, detail: string): asserts ok {
  if (!ok) throw new Error(detail);
}
function isDigest(value: unknown): value is Sha256Digest { return typeof value === "string" && /^sha256:[0-9a-f]{64}$/.test(value); }
function isJobId(value: unknown): value is string { return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(value); }
function validText(value: unknown,maxBytes: number): value is string {
  if (typeof value !== "string"||value.length>maxBytes) return false;
  const bytes=new TextEncoder().encode(value);
  return bytes.length<=maxBytes && new TextDecoder("utf-8",{fatal:true}).decode(bytes)===value;
}
function exact(value: unknown,keys: readonly string[]): value is Record<string,unknown> {
  return typeof value==="object" && value!==null && !Array.isArray(value) && Object.keys(value).every(key=>keys.includes(key));
}

/** Host-owned stdin framing. Model-authored source and inputs must match their digests. */
export function encodePythonWorkerJob(job: PythonWorkerJob): string {
  check(exact(job,["jobId","scriptDigest","sourceDigest","source","inputs","timeoutMs","maxOutputBytes","egress","network","command","sessionKey"]),"Invalid Python worker job fields.");
  if(job.egress!==undefined)encodeWorkerEgressConfig(job.egress,EGRESS_PROXY_LIFETIME_SECONDS);
  check(job.network===undefined||job.network==="bridge","Invalid Python worker network mode.");
  check(job.egress===undefined||job.network===undefined,"A job has one network: the declared-scope proxy or the default bridge.");
  check(job.sessionKey===undefined||(isJobId(job.sessionKey)&&job.network==="bridge"&&job.egress===undefined),"Session containers require bridge mode without egress proxy.");
  if(job.command!==undefined){
    check(validText(job.command,MAX_COMMAND_BYTES)&&job.command.length>0&&!job.command.includes("\u0000"),"Invalid Python worker command.");
    check(job.source===""&&job.inputs.length===0&&sha256Digest(job.command)===job.scriptDigest,"A command job pins its command line and carries no source or inputs.");
  }
  check(job.jobId===undefined || isJobId(job.jobId),"Invalid Python worker attempt identity.");
  check(isDigest(job.scriptDigest)&&isDigest(job.sourceDigest)&&validText(job.source,MAX_SOURCE_BYTES)&&
    (job.command!==undefined||job.source.length>0)&&sha256Digest(job.source)===job.sourceDigest,"Invalid Python worker source pin.");
  check(Number.isSafeInteger(job.timeoutMs)&&job.timeoutMs>=100&&job.timeoutMs<=MAX_TIMEOUT_MS&&
    Number.isSafeInteger(job.maxOutputBytes)&&job.maxOutputBytes>=1&&job.maxOutputBytes<=MAX_OUTPUT_BYTES,"Invalid Python worker limits.");
  check(Array.isArray(job.inputs)&&job.inputs.length<=64,"Invalid Python worker input count.");
  const ids=new Set<string>();
  let inputBytes=new TextEncoder().encode(job.source).length;
  for(const input of job.inputs){
    check(exact(input,["evidenceId","contentHash","rawContent"])&&isJobId(input.evidenceId)&&
      isDigest(input.contentHash)&&validText(input.rawContent,4*1024*1024)&&sha256Digest(input.rawContent)===input.contentHash&&
      !ids.has(input.evidenceId),"Invalid or duplicate Python worker evidence pin.");
    ids.add(input.evidenceId);
    inputBytes+=new TextEncoder().encode(input.rawContent).length;
    check(inputBytes<=MAX_PAYLOAD_BYTES,"Python worker input payload exceeds 16 MiB.");
  }
  const payload=JSON.stringify({source:job.source,inputs:job.inputs,timeoutMs:job.timeoutMs,...(job.command!==undefined?{command:job.command}:{})});
  check(new TextEncoder().encode(payload).length<=MAX_PAYLOAD_BYTES,"Python worker input payload exceeds 16 MiB.");
  return payload;
}

function containerIdentity(jobId: string) {
  check(isJobId(jobId),"Invalid Python worker attempt identity.");
  const pin=sha256Digest(jobId).slice(7);
  return {name:`odyssey-python-${pin.slice(0,40)}`,pin};
}

/** Name of the private network an egress job shares with nothing but its proxy. */
function egressNetworkName(jobId: string): string {
  return `${EGRESS_NETWORK_PREFIX}${containerIdentity(jobId).pin.slice(0,20)}`;
}

/** All Docker launch parameters are fixed by the host. No model values enter CLI flags. */
export function pythonWorkerContainerArguments(imageId: Sha256Digest,jobId: string,ownerToken: string,network?: string) {
  check(isDigest(imageId)&&/^[0-9a-f]{32}$/.test(ownerToken),"Invalid Python worker image or ownership token.");
  check(network===undefined||network==="bridge"||network===egressNetworkName(jobId),"Invalid Python worker network.");
  const {name,pin}=containerIdentity(jobId);
  const labels={ [WORKER_LABEL]:"v1",[JOB_LABEL]:pin,[OWNER_LABEL]:ownerToken };
  const command=["-I","-S","-B","-u","-c",watchdogSource(network)];
  // Keep host.docker.internal reachable on bridge so operator-started chat tools can test local
  // Mac apps and sibling Docker containers (e.g. OWASP Juice Shop on 127.0.0.1:3000 -> host.docker.internal:3000),
  // while still blocking cloud metadata hostnames.
  const bridgeGuards = network === "bridge"
    ? ["--add-host=metadata.google.internal:0.0.0.0"]
    : [];
  const argv=["container","create","-i","--rm",`--name=${name}`,
    ...Object.entries(labels).map(([key,value])=>`--label=${key}=${value}`),"--pull=never",`--network=${network??"none"}`,...bridgeGuards,"--read-only",
    "--cap-drop=ALL","--security-opt=no-new-privileges=true","--pids-limit=512","--memory=2g","--memory-swap=2g","--cpus=4",
    "--user=65534:65534",`--tmpfs=/tmp:${TMPFS}`,`--tmpfs=/odyssey-tools:${TOOLS_TMPFS}`,"--ipc=none","--cgroupns=private","--ulimit=nofile=1024:1024","--ulimit=core=0:0",
    "--log-driver=none","--no-healthcheck","--workdir=/tmp","--env=HOME=/tmp",`--entrypoint=${PYTHON}`,imageId,...command];
  return {name,labels,command,argv,network};
}

type ContainerSpec = ReturnType<typeof pythonWorkerContainerArguments>;
function asRecord(value: unknown): Record<string,unknown> {
  check(typeof value==="object"&&value!==null&&!Array.isArray(value),"Invalid Docker inspection object.");
  return value as Record<string,unknown>;
}
function same(actual: unknown, expected: unknown) { return hashCanonicalValue(actual??null)===hashCanonicalValue(expected??null); }
function empty(value: unknown) { return value===undefined||value===null||(Array.isArray(value)&&value.length===0)||
  (typeof value==="object"&&Object.keys(value).length===0); }
function safeEnvironment(value: unknown): boolean {
  if(!Array.isArray(value)||!value.every(v=>typeof v==="string"&&v.includes("=")&&IMAGE_ENV_KEYS.has(v.slice(0,v.indexOf("=")))))return false;
  const names=value.map((v:string)=>v.slice(0,v.indexOf("=")));
  return new Set(names).size===names.length;
}

/** The actual created container must match the expected closed configuration before start. */
export function validatePythonWorkerInspection(value: unknown, expected: ContainerSpec, imageId: Sha256Digest): string {
  const inspect=asRecord(value), config=asRecord(inspect.Config), host=asRecord(inspect.HostConfig), state=asRecord(inspect.State);
  const labels=asRecord(config.Labels);
  const limit=Array.isArray(host.Ulimits)?host.Ulimits.map(asRecord):[];
  check(typeof inspect.Id==="string"&&/^[0-9a-f]{64}$/.test(inspect.Id)&&inspect.Image===imageId&&
    inspect.Name===`/${expected.name}`&&inspect.Path===PYTHON&&same(inspect.Args,expected.command)&&
    state.Status==="created"&&state.Running===false&&config.User==="65534:65534"&&config.OpenStdin===true&&config.Tty===false&&
    config.WorkingDir==="/tmp"&&Object.entries(expected.labels).every(([key,v])=>labels[key]===v)&&
    empty(inspect.Mounts)&&empty(config.Volumes)&&safeEnvironment(config.Env)&&
    (config.Healthcheck===undefined||config.Healthcheck===null||same(asRecord(config.Healthcheck).Test,["NONE"])),"Docker worker identity/configuration mismatch.");
  check(host.NetworkMode===(expected.network??"none")&&host.ReadonlyRootfs===true&&host.Privileged===false&&empty(host.CapAdd)&&same(host.CapDrop,["ALL"])&&
    same(host.SecurityOpt,["no-new-privileges=true"])&&empty(host.Binds)&&empty(host.Mounts)&&empty(host.VolumesFrom)&&
    empty(host.Devices)&&empty(host.DeviceRequests)&&empty(host.DeviceCgroupRules)&&empty(host.GroupAdd)&&empty(host.PortBindings)&&
    host.PublishAllPorts===false&&host.IpcMode==="none"&&host.PidMode===""&&host.UTSMode===""&&host.CgroupnsMode==="private"&&
    host.Runtime==="runc"&&host.PidsLimit===512&&host.Memory===MEMORY&&host.MemorySwap===MEMORY&&host.NanoCpus===4000000000&&
    same(host.Tmpfs,{"/tmp":TMPFS,"/odyssey-tools":TOOLS_TMPFS})&&asRecord(host.LogConfig).Type==="none"&&asRecord(host.RestartPolicy).Name==="no"&&
    host.AutoRemove===true&&limit.length===2&&limit.some(x=>x.Name==="core"&&x.Soft===0&&x.Hard===0)&&
    limit.some(x=>x.Name==="nofile"&&x.Soft===1024&&x.Hard===1024)&&!empty(host.MaskedPaths)&&!empty(host.ReadonlyPaths),
    "Docker worker isolation configuration mismatch.");
  check(same(Object.keys(asRecord(asRecord(inspect.NetworkSettings).Networks)).sort(),[expected.network??"none"]),
    "Docker worker network membership mismatch.");
  return inspect.Id;
}

export interface EgressProxySpec { readonly name: string; readonly labels: Readonly<Record<string, string>>; readonly argv: readonly string[] }

/** The allowlist proxy of one egress job: the same pinned image, the host-owned proxy source, attached first to the
 *  job's private network and then to the default bridge for its own way out. */
export function egressProxyContainerArguments(imageId: Sha256Digest,network: string): EgressProxySpec {
  check(isDigest(imageId)&&/^odyssey-egress-[0-9a-f]{20}$/.test(network),"Invalid egress proxy image or network.");
  const pin=network.slice(EGRESS_NETWORK_PREFIX.length);
  const name=`odyssey-egress-proxy-${sha256Digest(network).slice(7,39)}`;
  const labels={ [EGRESS_LABEL]:"proxy",[EGRESS_JOB_LABEL]:pin };
  const argv=["container","create","-i","--rm",`--name=${name}`,
    ...Object.entries(labels).map(([key,value])=>`--label=${key}=${value}`),"--pull=never",`--network=${network}`,
    `--network-alias=${EGRESS_PROXY_ALIAS}`,"--read-only","--cap-drop=ALL","--security-opt=no-new-privileges=true",
    "--pids-limit=256","--memory=128m","--memory-swap=128m","--cpus=1","--user=65534:65534","--log-driver=none","--no-healthcheck",
    `--entrypoint=${PYTHON}`,imageId,"-I","-S","-B","-u","-c",EGRESS_PROXY_SOURCE];
  return {name,labels,argv};
}

/** The created proxy must match the expected closed configuration and belong to exactly the expected networks. */
export function validateEgressProxyInspection(value: unknown, expected: EgressProxySpec, imageId: Sha256Digest,
  networks: readonly string[]): string {
  const inspect=asRecord(value), config=asRecord(inspect.Config), host=asRecord(inspect.HostConfig), state=asRecord(inspect.State);
  check(typeof inspect.Id==="string"&&/^[0-9a-f]{64}$/.test(inspect.Id)&&inspect.Image===imageId&&inspect.Name===`/${expected.name}`&&
    inspect.Path===PYTHON&&same(inspect.Args,expected.argv.slice(expected.argv.indexOf(imageId)+1))&&
    state.Status==="created"&&state.Running===false&&config.User==="65534:65534"&&config.OpenStdin===true&&config.Tty===false&&
    Object.entries(expected.labels).every(([key,v])=>asRecord(config.Labels)[key]===v)&&
    empty(inspect.Mounts)&&empty(config.Volumes)&&safeEnvironment(config.Env),"Docker egress proxy identity/configuration mismatch.");
  // The launch arguments name the primary network; later attachments only add membership.
  check(host.NetworkMode===expected.argv.find(arg=>arg.startsWith("--network="))?.slice(10)&&host.ReadonlyRootfs===true&&host.Privileged===false&&empty(host.CapAdd)&&same(host.CapDrop,["ALL"])&&
    same(host.SecurityOpt,["no-new-privileges=true"])&&empty(host.Binds)&&empty(host.Mounts)&&empty(host.PortBindings)&&
    host.PublishAllPorts===false&&host.PidsLimit===256&&host.Memory===PROXY_MEMORY&&host.MemorySwap===PROXY_MEMORY&&
    asRecord(host.LogConfig).Type==="none"&&asRecord(host.RestartPolicy).Name==="no"&&host.AutoRemove===true,
    "Docker egress proxy isolation configuration mismatch.");
  check(same(Object.keys(asRecord(asRecord(inspect.NetworkSettings).Networks)).sort(),[...networks].sort()),
    "Docker egress proxy network membership mismatch.");
  return inspect.Id;
}

type CommandCause = "completed"|"timed-out"|"cancelled"|"output-limit"|"worker-error";
interface CommandResult {cause:CommandCause;exitCode:number|null;stdout:string;stderr:string}

class DockerClient {
  private readonly socket=`unix://${join(homedir(),".docker","run","docker.sock")}`;

  async command(args: readonly string[], input: string, timeoutMs: number, maxBytes: number, signal?: AbortSignal, holdInputOpen=false,
    holdUntil?:Promise<void>): Promise<CommandResult> {
    if(signal?.aborted)return {cause:"cancelled",exitCode:null,stdout:"",stderr:""};
    let child: {exited:Promise<number>;stdout:ReadableStream<Uint8Array>;stderr:ReadableStream<Uint8Array>;
      kill(signal:number):void;stdin:{write(value:string):number;flush():number|Promise<number>;end():void}};
    try {
      child=Bun.spawn({cmd:[BIN,"--host",this.socket,...args],cwd:"/private/tmp",env:safeClientEnvironment,
        stdin:"pipe",stdout:"pipe",stderr:"pipe"});
    } catch {return {cause:"worker-error",exitCode:null,stdout:"",stderr:""};}
    let cause:CommandCause="completed",bytes=0;
    const stop=(why:CommandCause)=>{
      if(cause!=="completed")return;
      cause=why;
      try{child.kill(9);}catch{/* already exited */}
    };
    const timer=setTimeout(()=>stop("timed-out"),timeoutMs);
    const abort=()=>stop("cancelled");
    signal?.addEventListener("abort",abort,{once:true});
    if(signal?.aborted)abort();
    async function read(stream:ReadableStream<Uint8Array>):Promise<string>{
      const reader=stream.getReader();
      const chunks:Uint8Array[]=[];
      let total=0;
      try{
        while(true){
          const part=await reader.read();
          if(part.done)break;
          const data=part.value!;
          const available=Math.max(0,maxBytes-bytes);
          const admitted=data.length<=available?data:data.slice(0,available);
          bytes+=admitted.length;total+=admitted.length;
          if(admitted.length)chunks.push(admitted);
          if(admitted.length!==data.length)stop("output-limit");
        }
      }catch{stop("worker-error");}
      finally{reader.releaseLock();}
      const out=new Uint8Array(total);let at=0;
      for(const chunk of chunks){out.set(chunk,at);at+=chunk.length;}
      // Byte-bounded truncation can split a multibyte UTF-8 sequence; decode lossily in that case
      // instead of discarding all captured stdout/stderr.
      try{return new TextDecoder("utf-8",{fatal:cause!=="output-limit"}).decode(out);}
      catch{stop("worker-error");return "";}
    }
    const streams=[read(child.stdout),read(child.stderr)] as const;
    const endInput=()=>{try{child.stdin.end();}catch{/* already exited */}};
    try {
      try { if(input){child.stdin.write(input);await child.stdin.flush();} if(!holdInputOpen)endInput(); }
      catch{/* process may reject input early; exit and bounded output remain authoritative */}
      if(holdInputOpen&&holdUntil)holdUntil.then(endInput,endInput);
      const [exitCode,stdout,stderr]=await Promise.all([child.exited,...streams]);
      return {cause,exitCode,stdout,stderr};
    }catch{stop("worker-error");return {cause,exitCode:null,stdout:"",stderr:""};}
    finally{
      if(holdInputOpen)endInput();
      clearTimeout(timer);signal?.removeEventListener("abort",abort);
    }
  }

  async control(args:readonly string[],signal?:AbortSignal):Promise<string>{
    const result=await this.command(args,"",CONTROL_TIMEOUT_MS,128*1024,signal);
    check(result.cause==="completed"&&result.exitCode===0,"Docker worker control operation failed.");
    return result.stdout;
  }

  async inspect(name:string,signal?:AbortSignal):Promise<Record<string,unknown>>{
    const parsed:unknown=JSON.parse(await this.control(["container","inspect",name],signal));
    check(Array.isArray(parsed)&&parsed.length===1,"Invalid Docker worker inspection response.");
    return asRecord(parsed[0]);
  }

  async runtime(imageId:Sha256Digest,signal?:AbortSignal):Promise<Sha256Digest>{
    check(process.platform==="darwin","Python worker requires a qualified Docker Desktop Linux VM on macOS.");
    const runtime=(await this.control(["info","--format","{{.OSType}}|{{.Architecture}}|{{.OperatingSystem}}|{{.ServerVersion}}|{{.ID}}|{{.KernelVersion}}|{{json .SecurityOptions}}"],signal)).trim();
    const [os,arch,system,version,daemon,kernel,security]=runtime.split("|");
    check(os==="linux"&&arch==="aarch64"&&system==="Docker Desktop"&&!!version&&!!daemon&&!!kernel&&typeof security==="string"&&security.includes("seccomp"),
      "No qualified local ARM64 Docker Desktop Linux VM is available.");
    const image:unknown=JSON.parse(await this.control(["image","inspect",imageId],signal));
    check(Array.isArray(image)&&image.length===1,"Pinned local Python image unavailable.");
    const metadata=asRecord(image[0]),config=asRecord(metadata.Config);
    check(metadata.Id===imageId&&metadata.Os==="linux"&&metadata.Architecture==="arm64"&&empty(config.Volumes)&&safeEnvironment(config.Env),
      "Pinned local Python image has an unsupported platform or configuration.");
    return hashCanonicalValue({runtime,imageId,dockerClient:sha256Digest(readFileSync(BIN))});
  }

  private async absent(name:string):Promise<boolean>{
    try {const listing=await this.control(["container","ls","--all","--filter",`name=^/${name}$`,"--format","{{.Names}}"]);return listing.trim()==="";}
    catch{return false;}
  }

  /** Delete only an exact identity whose Odyssey labels match the expected owner/job. */
  async cleanup(expected:{name:string;labels:Readonly<Record<string,string>>;imageId:Sha256Digest}):Promise<boolean>{
    if(await this.absent(expected.name))return true;
    try{
      const inspect=await this.inspect(expected.name);
      const labels=asRecord(asRecord(inspect.Config).Labels);
      if(inspect.Name!==`/${expected.name}`||inspect.Image!==expected.imageId||typeof inspect.Id!=="string"||!/^[0-9a-f]{64}$/.test(inspect.Id)||
        !Object.entries(expected.labels).every(([k,v])=>labels[k]===v))return false;
      await this.control(["container","rm","-f",inspect.Id]).catch(()=>{});
    }catch{/* Auto-removal may race inspection. A positive absence check is required. */}
    return this.absent(expected.name);
  }

  private async networkAbsent(name:string,signal?:AbortSignal):Promise<boolean>{
    try {return (await this.control(["network","ls","--filter",`name=^${name}$`,"--format","{{.Name}}"],signal)).trim()==="";}
    catch{return false;}
  }

  /** Remove only an internal network that carries this job's Odyssey label. A network in use is left alone. */
  async dropNetwork(name:string,pin:string,signal?:AbortSignal):Promise<boolean>{
    if(await this.networkAbsent(name,signal))return true;
    try{
      const parsed:unknown=JSON.parse(await this.control(["network","inspect",name],signal));
      check(Array.isArray(parsed)&&parsed.length===1,"Invalid Docker network inspection response.");
      const labels=asRecord(asRecord(parsed[0]).Labels);
      if(labels[EGRESS_LABEL]!=="v1"||labels[EGRESS_JOB_LABEL]!==pin)return false;
      await this.control(["network","rm",name],signal).catch(()=>{});
    }catch{/* absent, in use or already removed; the absence check below decides */}
    return this.networkAbsent(name,signal);
  }
}

function result(status:PythonWorkerResult["status"],started:number,cleanupVerified:boolean,command?:CommandResult):PythonWorkerResult {
  return {status,exitCode:command?.cause==="completed"?command.exitCode:null,stdout:command?.stdout??"",stderr:command?.stderr??"",durationMs:Math.max(0,Date.now()-started),cleanupVerified};
}

/** One job's proxy: created before the worker, stopped after it, which yields the proxy's audit. */
interface EgressSession { stop(): Promise<{ cleaned: boolean; stdout: string }> }

async function startEgressProxy(client:DockerClient,imageId:Sha256Digest,network:string,policy:WorkerEgressPolicy,
  signal?:AbortSignal):Promise<EgressSession>{
  const spec=egressProxyContainerArguments(imageId,network);
  const pin=network.slice(EGRESS_NETWORK_PREFIX.length);
  await client.control(["network","create","--internal","--driver=bridge",`--label=${EGRESS_LABEL}=v1`,`--label=${EGRESS_JOB_LABEL}=${pin}`,network],signal);
  let created=false;
  try{
    const id=(await client.control(spec.argv,signal)).trim();
    check(/^[0-9a-f]{64}$/.test(id),"Invalid created egress proxy container ID.");
    check(validateEgressProxyInspection(await client.inspect(id,signal),spec,imageId,[network])===id,"Created egress proxy identity changed.");
    created=true;
    await client.control(["network","connect","bridge",id],signal);
    check(validateEgressProxyInspection(await client.inspect(id,signal),spec,imageId,["bridge",network])===id,"Egress proxy network attachment mismatch.");
    let release=()=>{};
    const held=new Promise<void>(resolve=>{release=resolve;});
    // The proxy reads its policy, serves until the host ends this input, and exits; its audit leaves on stdout.
    const running=client.command(["container","start","-a","-i",id],encodeWorkerEgressConfig(policy,EGRESS_PROXY_LIFETIME_SECONDS),
      EGRESS_PROXY_LIFETIME_SECONDS*1000,EGRESS_MAX_AUDIT_BYTES,signal,true,held);
    return {async stop(){
      release();
      const audit=await running;
      // Never pass a cancelled caller signal into cleanup: cancelled jobs must still remove their proxy and network.
      return {cleaned:await client.cleanup({name:spec.name,labels:spec.labels,imageId})&&await client.dropNetwork(network,pin),stdout:audit.stdout};
    }};
  }catch(error){
    if(created)await client.cleanup({...spec,imageId});
    await client.dropNetwork(network,pin);
    throw error;
  }
}

async function runWorker(client:DockerClient,imageId:Sha256Digest,job:PythonWorkerJob,signal?:AbortSignal,
  hostTimeoutMs=job.timeoutMs,holdInputOpen=false,authorized?:()=>boolean,deadline?:number):Promise<PythonWorkerResult>{
  const payload=encodePythonWorkerJob(job);
  const started=Date.now();
  if(signal?.aborted||authorized?.()===false)return result("cancelled",started,true);
  const jobId=job.jobId??randomUUID();
  const spec=pythonWorkerContainerArguments(imageId,jobId,randomBytes(16).toString("hex"),job.egress?egressNetworkName(jobId):job.network);
  let execution:CommandResult|undefined, status:PythonWorkerResult["status"]="worker-error", proxy:EgressSession|undefined;
  try{
    if(job.egress&&spec.network&&spec.network!=="bridge")proxy=await startEgressProxy(client,imageId,spec.network,job.egress,signal);
    const id=(await client.control(spec.argv,signal)).trim();
    check(/^[0-9a-f]{64}$/.test(id),"Invalid created worker container ID.");
    const inspected=validatePythonWorkerInspection(await client.inspect(id,signal),spec,imageId);
    check(id===inspected,"Created worker container identity changed.");
    const remaining = deadline === undefined ? hostTimeoutMs : Math.min(hostTimeoutMs, deadline - Date.now());
    if(signal?.aborted||authorized?.()===false||remaining<=0) status="cancelled";
    else {
      execution=await client.command(["container","start","-a","-i",id],payload,remaining,job.maxOutputBytes,signal,holdInputOpen);
      status=execution.cause!=="completed"?execution.cause:
      execution.exitCode===0?"succeeded":execution.exitCode===124?"timed-out":execution.exitCode===125?"worker-error":"failed";
    }
  }catch{status=signal?.aborted?"cancelled":"worker-error";}
  const workerCleaned=await client.cleanup({...spec,imageId});
  let stopped:{cleaned:boolean;stdout:string}|undefined;
  try{stopped=proxy?await proxy.stop():undefined;}catch{stopped=undefined;}
  const cleanupVerified=workerCleaned&&(proxy===undefined||stopped?.cleaned===true);
  const entries=stopped?parseEgressAudit(stopped.stdout):undefined;
  return {...result(cleanupVerified?status:"worker-error",started,cleanupVerified,execution),network:job.egress?"egress":job.network==="bridge"?"bridge":"none",...(entries?{egress:{entries}}:{})};
}

/** Qualify target access: a declared loopback origin answers through the proxy, an undeclared one is refused, and
 *  the guest finds no route of its own. Failure leaves the worker qualified for offline jobs only. */
async function egressCanary(client:DockerClient,imageId:Sha256Digest):Promise<boolean>{
  const marker=randomUUID();
  const allowed=Bun.serve({hostname:"127.0.0.1",port:0,fetch:request=>new Response(request.url.endsWith("/canary")?marker:"declined")});
  const undeclared=Bun.serve({hostname:"127.0.0.1",port:0,fetch:()=>new Response("must not be reached")});
  try{
    const origin=`http://127.0.0.1:${allowed.port}`;
    const source=`${guardSource("egress")}\n${String.raw`import errno,json,os,socket,sys,urllib.error,urllib.request
check_boundary()
report={"proxied":os.environ.get("HTTP_PROXY")==${JSON.stringify(`http://${EGRESS_PROXY_ALIAS}:${EGRESS_PROXY_PORT}`)}}
try:
    report["allowed"]=urllib.request.urlopen("${origin}/canary",timeout=5).read().decode()==${JSON.stringify(marker)}
except OSError:
    report["allowed"]=False
try:
    urllib.request.urlopen("http://127.0.0.1:${undeclared.port}/canary",timeout=5)
    report["refused"]=False
except urllib.error.HTTPError as err:
    report["refused"]=err.code==403 and err.headers.get("X-Odyssey-Egress-Denied")=="origin-not-declared"
except OSError:
    report["refused"]=False
try:
    with socket.socket(socket.AF_INET,socket.SOCK_STREAM) as s:
        s.settimeout(0.5)
        report["noRoute"]=s.connect_ex(("1.1.1.1",80)) in (errno.ENETUNREACH,errno.EHOSTUNREACH)
except OSError:
    report["noRoute"]=False
try:
    socket.getaddrinfo("host.docker.internal",80)
    report["gatewayHidden"]=False
except OSError:
    report["gatewayHidden"]=True
print(json.dumps(report))`}`;
    const run=await runWorker(client,imageId,{...probeJob(source,8000,8192),
      egress:{origins:[origin],methods:["GET"],excludePaths:[],requestsPerMinutePerOrigin:60}});
    const report=asRecord(JSON.parse(run.stdout));
    return run.status==="succeeded"&&run.cleanupVerified&&report.allowed===true&&report.refused===true&&report.noRoute===true&&
      report.gatewayHidden===true&&report.proxied===true&&!!run.egress?.entries.some(entry=>entry.kind==="http"&&entry.status===200)&&
      !!run.egress.entries.some(entry=>entry.kind==="denied"&&entry.reason==="origin-not-declared");
  }catch{return false;}
  finally{allowed.stop();undeclared.stop();}
}

function probeJob(source:string,timeoutMs=5000,maxOutputBytes=8192,inputs:PythonWorkerJob["inputs"]=[]):PythonWorkerJob {
  const digest=sha256Digest(source);
  return {scriptDigest:digest,sourceDigest:digest,source,inputs,timeoutMs,maxOutputBytes};
}

/** Qualify direct network access for operator-started work with no declared scope: the job reaches a service on the
 *  operator's own machine through the Docker host gateway, and its own loopback is not that machine. */
async function bridgeCanary(client:DockerClient,imageId:Sha256Digest):Promise<boolean>{
  const marker=randomUUID();
  const origin=Bun.serve({hostname:"127.0.0.1",port:0,fetch:request=>new Response(request.url.endsWith("/canary")?marker:"declined")});
  try{
    const source=`${guardSource("bridge")}\n${String.raw`import json,sys,urllib.request
check_boundary()
report={"host":False,"ownLoopback":False}
try:
    report["host"]=urllib.request.urlopen("http://${EGRESS_HOST_GATEWAY}:${origin.port}/canary",timeout=5).read().decode()==${JSON.stringify(marker)}
except OSError:
    pass
try:
    urllib.request.urlopen("http://127.0.0.1:${origin.port}/canary",timeout=2)
    report["ownLoopback"]=True
except OSError:
    pass
print(json.dumps(report))`}`;
    const run=await runWorker(client,imageId,{...probeJob(source,8000,8192),network:"bridge"});
    const report=asRecord(JSON.parse(run.stdout));
    return run.status==="succeeded"&&run.cleanupVerified&&run.network==="bridge"&&report.host===true&&report.ownLoopback===false;
  }catch{return false;}
  finally{origin.stop();}
}

/** Qualify the shell: a command job runs one line and returns what it printed. */
async function commandCanary(client:DockerClient,imageId:Sha256Digest):Promise<boolean>{
  try{
    const command="printf 'shell-ok'";
    const run=await runWorker(client,imageId,{scriptDigest:sha256Digest(command),sourceDigest:sha256Digest(""),source:"",inputs:[],timeoutMs:5000,
      maxOutputBytes:1024,command});
    return run.status==="succeeded"&&run.cleanupVerified&&run.exitCode===0&&run.stdout==="shell-ok";
  }catch{return false;}
}

interface MissionDockerSession {
  readonly key: string;
  readonly id: string;
  readonly name: string;
  readonly labels: Readonly<Record<string, string>>;
  lastUsedAt: number;
  chain: Promise<void>;
}

function sessionContainerSpec(imageId: Sha256Digest, sessionKey: string): { name: string; labels: Record<string, string>; argv: string[] } {
  const pin = sha256Digest(`session:${sessionKey}`).slice(7, 39);
  const name = `odyssey-session-${pin}`;
  const labels: Record<string, string> = { [WORKER_LABEL]: "session", [SESSION_LABEL]: pin, [OWNER_LABEL]: "odyssey" };
  const argv = [
    "container", "create",
    `--name=${name}`, "--rm", "--init", "--user=65534:65534", "--read-only", "--network=bridge",
    "--add-host=metadata.google.internal:0.0.0.0",
    "--cap-drop=ALL", "--security-opt=no-new-privileges:true", "--ipc=none", "--cgroupns=private",
    `--memory=${MEMORY}`, `--memory-swap=${MEMORY}`, "--pids-limit=512", "--cpus=4",
    "--ulimit=core=0:0", "--ulimit=nofile=1024:1024",
    `--tmpfs=/tmp:${TMPFS}`, `--tmpfs=/odyssey-tools:${TOOLS_TMPFS}`, "--workdir=/tmp",
    "--env=HOME=/tmp", "--log-driver=none", "--restart=no",
    `--label=${WORKER_LABEL}=session`, `--label=${SESSION_LABEL}=${pin}`, `--label=${OWNER_LABEL}=odyssey`,
    imageId, PYTHON, "-I", "-S", "-B", "-c", SESSION_KEEPER,
  ];
  return { name, labels, argv };
}

/** Qualified local worker implementation. No host Python fallback or network pull. */
export class DockerPythonWorker implements PythonWorker {
  readonly qualification:PythonWorkerQualification;
  private readonly sessions = new Map<string, MissionDockerSession>();
  private readonly sweepTimer: ReturnType<typeof setInterval>;
  private constructor(private readonly client:DockerClient,qualification:PythonWorkerQualification){
    this.qualification=Object.freeze({...qualification,checks:Object.freeze({...qualification.checks}),
      ...(qualification.toolInventory?{toolInventory:Object.freeze({...qualification.toolInventory,tools:Object.freeze({...qualification.toolInventory.tools})})}:{})});
    this.sweepTimer = setInterval(() => { void this.sweepIdleSessions(); }, 60_000);
    const handle = this.sweepTimer as unknown as { unref?: () => void } | null;
    handle?.unref?.();
  }

  /** Resolve an installed worker to its immutable ID and run confinement checks. */
  static async discover():Promise<DockerPythonWorker|undefined>{
    if(process.platform!=="darwin")return undefined;
    const client=new DockerClient();
    for(const tag of ["odyssey/security-worker:local","python:3-slim"]){
      let image:string;
      try{
        image=(await client.control(["image","inspect","--format","{{.Id}}",tag])).trim();
      }catch{continue;}
      if(!isDigest(image))return undefined;
      try{return await DockerPythonWorker.qualify(image);}
      catch{return undefined;}
    }
    return undefined;
  }

  static async qualify(imageId:Sha256Digest):Promise<DockerPythonWorker>{
    check(isDigest(imageId),"Python worker requires an immutable local image ID.");
    const client=new DockerClient();
    const runtimeDigest=await client.runtime(imageId);
    const dir=mkdtempSync(join(tmpdir(),"odyssey-python-canary-"));
    const hostCanary=join(dir,"canary");
    const checks:Record<string,boolean>={};
    try{
      const canary=randomUUID();
      writeFileSync(hostCanary,canary);
      const rawContent=JSON.stringify({marker:canary});
      const input={evidenceId:"ev-canary",contentHash:sha256Digest(rawContent),rawContent};
      // Every tool the inventory names is probed the same way; a missing one is recorded as null.
      const toolProbes=WORKER_TOOLS.map(tool=>({id:tool.id,executable:tool.executable,arguments:[...tool.versionArguments],pattern:tool.versionPattern}));
      const source=`${guardSource("offline")}\n${String.raw`import json,sys,hashlib,re,subprocess
check_boundary()
inputs=json.load(sys.stdin)
require(len(inputs)==1)
require("sha256:"+hashlib.sha256(inputs[0]["rawContent"].encode()).hexdigest()==inputs[0]["contentHash"])
require(not os.path.exists(HOST_CANARY))
require(set(os.environ).issubset({"PATH","LANG","HOME","TMPDIR","LC_CTYPE","PYTHONPATH"}))
Path("/tmp/odyssey-canary").write_text("scratch")
require(Path("/tmp/odyssey-canary").read_text()=="scratch")
require(not Path("/tmp/odyssey-prior-job").exists())
Path("/tmp/odyssey-prior-job").write_text("ephemeral")
try:
    Path("/odyssey-root-canary").write_text("denied")
except OSError:
    pass
else:
    require(False)
for family,address in ((socket.AF_INET,("192.0.2.1",9)),(socket.AF_INET6,("2001:db8::1",9,0,0))):
    try:
        with socket.socket(family,socket.SOCK_STREAM) as s:
            s.settimeout(0.5)
            require(s.connect_ex(address) in (errno.ENETUNREACH,errno.EHOSTUNREACH,errno.EPERM,errno.EACCES,errno.EAFNOSUPPORT))
    except OSError as err:
        require(err.errno in (errno.EAFNOSUPPORT,errno.EPROTONOSUPPORT,errno.EPERM,errno.EACCES))
found={}
for tool in __TOOL_PROBES__:
    version=None
    try:
        output=subprocess.run([tool["executable"],*tool["arguments"]],capture_output=True,timeout=20,check=False,text=True)
        match=re.search(tool["pattern"],output.stdout+output.stderr)
        if match:
            version=match.group(1)
    except (OSError,subprocess.SubprocessError,re.error):
        pass
    found[tool["id"]]=version
print(json.dumps({"pythonVersion":sys.version.split()[0],"tools":found,"inputDigest":inputs[0]["contentHash"],"boundary":True}))`.replace("HOST_CANARY",JSON.stringify(hostCanary)).replace("__TOOL_PROBES__",JSON.stringify(toolProbes))}`;
      const first=await runWorker(client,imageId,probeJob(source,25000,8192,[input]));
      check(first.status==="succeeded"&&first.cleanupVerified,"Python worker confinement probe failed.");
      const report=asRecord(JSON.parse(first.stdout));
      check(report.boundary===true&&report.inputDigest===input.contentHash&&typeof report.pythonVersion==="string"&&/^3\.[0-9]+\.[0-9]+$/.test(report.pythonVersion),
        "Python worker confinement receipt was invalid.");
      const found=asRecord(report.tools);
      const tools:Record<string,string|null>={};
      for(const tool of WORKER_TOOLS){
        const value=found[tool.id];
        tools[tool.id]=typeof value==="string"&&value.length>0&&value.length<=40?value:null;
      }
      Object.freeze(tools);
      const curlVersion=typeof tools.curl==="string"&&/^[0-9]{1,3}(?:\.[0-9]{1,3}){1,3}$/.test(tools.curl)?tools.curl:null;
      Object.assign(checks,{nonroot:true,capabilitiesDropped:true,noNewPrivileges:true,seccomp:true,noNetwork:true,vsockDenied:true,
        noHostFiles:true,noHostSocket:true,readOnlyRoot:true,boundedScratch:true,boundedResources:true,pinnedInputs:true,cleanup:true});
      const second=await runWorker(client,imageId,probeJob(source,25000,8192,[input]));
      check(second.status==="succeeded"&&second.cleanupVerified,"Python worker scratch was not isolated per job."); checks.ephemeralScratch=true;
      const overflow=await runWorker(client,imageId,probeJob("import sys\nwhile True: print('x'*4096,flush=True)",5000,1024));
      check(overflow.status==="output-limit"&&overflow.cleanupVerified&&new TextEncoder().encode(overflow.stdout+overflow.stderr).length<=1024,
        "Python worker output limit or cleanup failed."); checks.boundedOutput=true;
      const timed=await runWorker(client,imageId,probeJob("import time\ntime.sleep(10)",1000));
      check(timed.status==="timed-out"&&timed.cleanupVerified&&timed.exitCode===null,"Python worker timeout or cleanup failed."); checks.timeout=true;
      // Let the guest PID 1 enforce its own deadline while the attached host
      // command is still alive. The child starts another process to exercise
      // container-level process teardown, not merely killing the direct child.
      const independent=await runWorker(client,imageId,probeJob("import subprocess,sys,time\nsubprocess.Popen([sys.executable,'-c','import time; time.sleep(20)'])\ntime.sleep(20)",500),undefined,5000);
      check(independent.status==="timed-out"&&independent.exitCode===124&&independent.cleanupVerified&&independent.durationMs<7000,
        "Python worker independent guest deadline or process cleanup failed."); checks.guestWatchdog=true;
      // Hold the trusted input channel open, simulating a dead or incomplete
      // host attachment. No model code has started. Guest PID 1 must still exit.
      const incomplete=await runWorker(client,imageId,probeJob("raise RuntimeError('must not start')",5000),undefined,9000,true);
      check(incomplete.status==="timed-out"&&incomplete.exitCode===124&&incomplete.cleanupVerified&&incomplete.durationMs<11000,
        "Python worker input deadline or cleanup failed."); checks.inputDeadline=true;
      const abort=new AbortController();const timer=setTimeout(()=>abort.abort(),350);
      let cancelled:PythonWorkerResult;
      try{cancelled=await runWorker(client,imageId,probeJob("import time\ntime.sleep(10)",5000),abort.signal);}
      finally{clearTimeout(timer);}
      check(cancelled.status==="cancelled"&&cancelled.cleanupVerified,"Python worker cancellation or cleanup failed."); checks.cancellation=true;
      const status=await runWorker(client,imageId,probeJob("import sys\nprint('observable failure',file=sys.stderr)\nsys.exit(7)"));
      check(status.status==="failed"&&status.exitCode===7&&status.stderr.includes("observable failure")&&status.cleanupVerified,
        "Python worker exit status or stderr probe failed."); checks.exitStatus=true;
      // Create two inert workers to model an interrupted create. Exact job
      // recovery removes only the named, labeled, pinned container. Verify the
      // neighboring worker remains created until its own explicit cleanup.
      const recoveredId=randomUUID();
      const own=pythonWorkerContainerArguments(imageId,recoveredId,randomBytes(16).toString("hex"));
      const other=pythonWorkerContainerArguments(imageId,randomUUID(),randomBytes(16).toString("hex"));
      try{
        const ownContainer=(await client.control(own.argv)).trim();
        const otherContainer=(await client.control(other.argv)).trim();
        check(validatePythonWorkerInspection(await client.inspect(ownContainer),own,imageId)===ownContainer&&
          validatePythonWorkerInspection(await client.inspect(otherContainer),other,imageId)===otherContainer,"Invalid recovery probe containers.");
        const identity=containerIdentity(recoveredId);
        check(await client.cleanup({name:identity.name,labels:{[WORKER_LABEL]:"v1",[JOB_LABEL]:identity.pin},imageId}),
          "Exact job recovery failed.");
        check(validatePythonWorkerInspection(await client.inspect(otherContainer),other,imageId)===otherContainer,
          "Recovery touched a neighboring container.");
      }finally{
        const cleanedOwn=await client.cleanup({...own,imageId});
        const cleanedOther=await client.cleanup({...other,imageId});
        check(cleanedOwn&&cleanedOther,"Recovery probe cleanup failed.");
      }
      checks.exactRecovery=true;
      // Target access is a separate qualification: the same worker must reach a declared loopback origin only
      // through its proxy, be refused elsewhere, and find no route of its own.
      checks.egressProxy=await egressCanary(client,imageId);
      // Direct network access and the shell are separate qualifications as well; each only adds what it proves.
      checks.bridgeNetwork=await bridgeCanary(client,imageId);
      checks.commandShell=await commandCanary(client,imageId);
      return new DockerPythonWorker(client,{schemaVersion:"python-worker-v1",imageId,runtimeDigest,qualifiedAt:new Date().toISOString(),
        pythonVersion:report.pythonVersion,checks,toolInventory:{curlVersion,tools},environmentDigest:hashCanonicalValue({schema:"python-worker-v1",imageId,runtimeDigest,
          command:pythonWorkerContainerArguments(imageId,"environment", "0".repeat(32)).argv,pythonVersion:report.pythonVersion,checks})});
    }finally{rmSync(dir,{recursive:true,force:true});}
  }

  private async sweepIdleSessions(): Promise<void> {
    const now = Date.now();
    for (const [key, session] of this.sessions.entries()) {
      if (now - session.lastUsedAt >= SESSION_IDLE_MS) {
        this.sessions.delete(key);
        await this.client.cleanup({ name: session.name, labels: session.labels, imageId: this.qualification.imageId }).catch(() => undefined);
      }
    }
  }

  /** Stop and remove all persistent per-mission session containers owned by this worker. */
  async closeSessions(): Promise<void> {
    clearInterval(this.sweepTimer);
    const entries = [...this.sessions.values()];
    this.sessions.clear();
    await Promise.all(entries.map((s) => this.client.cleanup({ name: s.name, labels: s.labels, imageId: this.qualification.imageId }).catch(() => undefined)));
  }

  private async ensureSession(sessionKey: string, signal?: AbortSignal): Promise<MissionDockerSession> {
    const existing = this.sessions.get(sessionKey);
    if (existing) {
      try {
        const state = (await this.client.control(["container", "inspect", "--format", "{{.State.Running}}", existing.id], signal)).trim();
        if (state === "true") {
          existing.lastUsedAt = Date.now();
          return existing;
        }
      } catch {
        // Container exited; recreate cleanly below.
      }
      this.sessions.delete(sessionKey);
      await this.client.cleanup({ name: existing.name, labels: existing.labels, imageId: this.qualification.imageId }).catch(() => undefined);
    }
    if (this.sessions.size >= SESSION_MAX_CONTAINERS) {
      const oldest = [...this.sessions.values()].sort((a, b) => a.lastUsedAt - b.lastUsedAt)[0];
      if (oldest) {
        this.sessions.delete(oldest.key);
        await this.client.cleanup({ name: oldest.name, labels: oldest.labels, imageId: this.qualification.imageId }).catch(() => undefined);
      }
    }
    const spec = sessionContainerSpec(this.qualification.imageId, sessionKey);
    await this.client.cleanup({ name: spec.name, labels: spec.labels, imageId: this.qualification.imageId }).catch(() => undefined);
    const id = (await this.client.control(spec.argv, signal)).trim();
    check(/^[0-9a-f]{64}$/.test(id), "Invalid created session container ID.");
    await this.client.control(["container", "start", id], signal);
    const created: MissionDockerSession = { key: sessionKey, id, name: spec.name, labels: spec.labels, lastUsedAt: Date.now(), chain: Promise.resolve() };
    this.sessions.set(sessionKey, created);
    return created;
  }

  private async executeInSession(job: PythonWorkerJob, started: number, signal?: AbortSignal, authorized?: () => boolean): Promise<PythonWorkerResult> {
    const sessionKey = job.sessionKey!;
    const payload = encodePythonWorkerJob(job);
    let session: MissionDockerSession;
    try {
      session = await this.ensureSession(sessionKey, signal);
    } catch {
      return result(signal?.aborted ? "cancelled" : "worker-error", started, true);
    }
    let release!: () => void;
    const prev = session.chain;
    session.chain = new Promise<void>((r) => { release = r; });
    await prev;
    try {
      if (signal?.aborted || authorized?.() === false) return result("cancelled", started, true);
      session.lastUsedAt = Date.now();
      const remaining = Math.max(100, job.timeoutMs - (Date.now() - started));
      const execution = await this.client.command(
        ["container", "exec", "-i", session.id, PYTHON, "-I", "-S", "-B", "-c", SESSION_EXEC_RUNNER],
        payload,
        remaining,
        job.maxOutputBytes,
        signal,
        false,
      );
      session.lastUsedAt = Date.now();
      const status: PythonWorkerResult["status"] =
        execution.cause !== "completed" ? execution.cause
          : execution.exitCode === 0 ? "succeeded"
          : execution.exitCode === 124 ? "timed-out"
          : execution.exitCode === 125 ? "worker-error" : "failed";
      // Only recycle the persistent session container when a process may still be stuck
      // (timeout, cancellation, or worker-error). On `output-limit`, docker exec closes stdout
      // cleanly so the child exits with SIGPIPE while preserving /odyssey-tools/py and /tmp state.
      let cleanupVerified = true;
      if (status === "timed-out" || status === "cancelled" || status === "worker-error") {
        this.sessions.delete(sessionKey);
        cleanupVerified = await this.client.cleanup({ name: session.name, labels: session.labels, imageId: this.qualification.imageId }).catch(() => false);
      }
      return { ...result(cleanupVerified ? status : "worker-error", started, cleanupVerified, execution), network: "bridge" };
    } finally {
      release();
    }
  }

  async execute(job:PythonWorkerJob,signal?:AbortSignal,authorized?:()=>boolean):Promise<PythonWorkerResult>{
    const started=Date.now();
    // Validate before touching Docker. An invalid pin never becomes an execution attempt.
    encodePythonWorkerJob(job);
    if(signal?.aborted||authorized?.()===false)return result("cancelled",started,true);
    try{
      const runtime=await this.client.runtime(this.qualification.imageId,signal);
      check(runtime===this.qualification.runtimeDigest,"Qualified Python worker runtime changed.");
    }catch{return result(signal?.aborted?"cancelled":"worker-error",started,true);}
    if(authorized?.()===false||signal?.aborted||authorized && Date.now() >= started + job.timeoutMs) return result("cancelled",started,true);
    if(job.sessionKey && job.network==="bridge" && !job.egress){
      return this.executeInSession(job,started,signal,authorized);
    }
    return runWorker(this.client,this.qualification.imageId,job,signal,job.timeoutMs,false,authorized,authorized ? started + job.timeoutMs : undefined);
  }

  async recover(jobId:string):Promise<boolean>{
    const {name,pin}=containerIdentity(jobId);
    try{if(await this.client.runtime(this.qualification.imageId)!==this.qualification.runtimeDigest)return false;}
    catch{return false;}
    const network=egressNetworkName(jobId);
    const proxy=egressProxyContainerArguments(this.qualification.imageId,network);
    const workerCleaned=await this.client.cleanup({name,labels:{[WORKER_LABEL]:"v1",[JOB_LABEL]:pin},imageId:this.qualification.imageId});
    const proxyCleaned=await this.client.cleanup({name:proxy.name,labels:proxy.labels,imageId:this.qualification.imageId});
    const networkCleaned=await this.client.dropNetwork(network,network.slice(EGRESS_NETWORK_PREFIX.length));
    return workerCleaned&&proxyCleaned&&networkCleaned;
  }
}
