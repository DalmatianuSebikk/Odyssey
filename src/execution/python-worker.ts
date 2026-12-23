import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { hashCanonicalValue, sha256Digest } from "../contracts/canonical.ts";
import type { IsoTimestamp, Sha256Digest } from "../contracts/types.ts";

export interface PythonWorkerQualification {
  readonly schemaVersion: "python-worker-v1";
  readonly imageId: Sha256Digest;
  readonly runtimeDigest: Sha256Digest;
  readonly environmentDigest: Sha256Digest;
  readonly qualifiedAt: IsoTimestamp;
  readonly pythonVersion: string;
  readonly checks: Readonly<Record<string, boolean>>;
  /** Informational only: a guest binary's identity never grants a capability. */
  readonly toolInventory?: Readonly<{ curlVersion: string | null }>;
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
}

export interface PythonWorkerResult {
  readonly status: "succeeded" | "failed" | "timed-out" | "cancelled" | "output-limit" | "worker-error";
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly durationMs: number;
  readonly cleanupVerified: boolean;
}

export interface PythonWorker {
  readonly qualification: PythonWorkerQualification;
  execute(job: PythonWorkerJob, signal?: AbortSignal, authorized?: () => boolean): Promise<PythonWorkerResult>;
  /** Only call for an exact, inactive, durable attempt after its lease expires. */
  recover?(jobId: string): Promise<boolean>;
}

const MAX_SOURCE_BYTES = 64 * 1024;
const MAX_PAYLOAD_BYTES = 2 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 256 * 1024;
const MEMORY = 128 * 1024 * 1024;
const SCRATCH = 16 * 1024 * 1024;
const CONTROL_TIMEOUT_MS = 10000;
const TMPFS = "rw,noexec,nosuid,nodev,size=16m,mode=1777";
const BIN = "/Applications/Docker.app/Contents/Resources/bin/docker";
const PYTHON = "/usr/local/bin/python3";
const WORKER_LABEL = "odyssey.python-worker";
const JOB_LABEL = "odyssey.python-worker.job";
const OWNER_LABEL = "odyssey.python-worker.owner";
const IMAGE_ENV_KEYS = new Set(["PATH", "LANG", "LC_ALL", "PYTHON_VERSION", "PYTHON_SHA256", "GPG_KEY", "PYTHONUNBUFFERED", "PYTHONDONTWRITEBYTECODE", "HOME"]);
const safeClientEnvironment = Object.freeze({ HOME: "/var/empty", DOCKER_CONFIG: "/var/empty", PATH: "/usr/bin:/bin" });

// The actual child consumes only a JSON array on sys.stdin. Program text never
// enters Docker arguments, the host filesystem or a host interpreter.
const CHILD = String.raw`import io,json,sys
p=json.load(sys.stdin)
code=compile(p["source"],"<odyssey-script>","exec")
sys.stdin=io.TextIOWrapper(io.BytesIO(json.dumps(p["inputs"],ensure_ascii=False).encode("utf-8")),encoding="utf-8")
exec(code,{"__name__":"__main__","__file__":"<odyssey-script>"})`;

// Trusted PID 1 checks its actual guest boundary before starting Python source.
// This also bounds the guest lifetime if the host CLI is killed. Exiting PID 1
// terminates remaining processes in this private PID namespace. Parent process
// dumpability is disabled before forking to keep the child out of its /proc fds.
const GUARD = String.raw`import os,socket,errno,resource
from pathlib import Path

def require(value):
    if not value:
        raise RuntimeError("worker boundary check failed")

def check_boundary():
    status=dict(line.split(":",1) for line in Path("/proc/self/status").read_text().splitlines() if ":" in line)
    require(os.getuid()==65534 and os.getgid()==65534 and os.getgroups()==[65534])
    require(all(int(status[k].strip(),16)==0 for k in ("CapInh","CapPrm","CapEff","CapBnd","CapAmb")))
    require(status["NoNewPrivs"].strip()=="1" and status["Seccomp"].strip()=="2")
    require(len(Path("/proc/net/route").read_text().splitlines())==1)
    require(all(not (int(p.read_text().strip(),16)&1) for p in Path("/sys/class/net").glob("*/flags") if p.parent.name!="lo"))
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
    require(bool(root.f_flag&os.ST_RDONLY))
    require((scratch.f_flag&(os.ST_NOSUID|os.ST_NODEV|os.ST_NOEXEC))==(os.ST_NOSUID|os.ST_NODEV|os.ST_NOEXEC))
    require(scratch.f_blocks*scratch.f_frsize<=16777216)
    require(Path("/sys/fs/cgroup/memory.max").read_text().strip()=="134217728")
    require(Path("/sys/fs/cgroup/memory.swap.max").read_text().strip()=="0")
    require(Path("/sys/fs/cgroup/pids.max").read_text().strip()=="16")
    quota,period=map(int,Path("/sys/fs/cgroup/cpu.max").read_text().split())
    require(0<quota<=period)
    require(resource.getrlimit(resource.RLIMIT_NOFILE)==(64,64) and resource.getrlimit(resource.RLIMIT_CORE)==(0,0))`;

const WATCHDOG = `${GUARD}\n${String.raw`import ctypes,json,signal,subprocess,sys,time
deadline=time.monotonic()+62
def deadline_exit(signum,frame):
    os._exit(124)
signal.signal(signal.SIGALRM,deadline_exit)
# Bound incomplete attachment/stdin transfers even if the host disappears.
signal.setitimer(signal.ITIMER_REAL,5)
try:
    check_boundary()
    require(ctypes.CDLL(None,use_errno=True).prctl(4,0,0,0,0)==0)
    payload=sys.stdin.buffer.read(2097153)
    require(len(payload)<=2097152)
    job=json.loads(payload)
    require(type(job["timeoutMs"]) is int and 100<=job["timeoutMs"]<=60000)
    signal.setitimer(signal.ITIMER_REAL,max(0.001,min(deadline-time.monotonic(),job["timeoutMs"]/1000+2)))
except Exception:
    print("Worker boundary rejected execution.",file=sys.stderr)
    sys.exit(125)
try:
    result=subprocess.run([sys.executable,"-I","-S","-B","-u","-c",CHILD],input=payload,
        cwd="/tmp",env={"PATH":"/usr/local/bin:/usr/bin:/bin","LANG":"C.UTF-8","HOME":"/tmp","TMPDIR":"/tmp"},
        timeout=job["timeoutMs"]/1000+1,check=False)
except subprocess.TimeoutExpired:
    sys.exit(124)
except Exception:
    print("Worker child could not be started.",file=sys.stderr)
    sys.exit(125)
# Keep trusted worker sentinel statuses distinct from child exits.
code=result.returncode
sys.exit(1 if code in (124,125) else code if code>=0 else 128-code)`.replace("CHILD", JSON.stringify(CHILD))}`;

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
  check(exact(job,["jobId","scriptDigest","sourceDigest","source","inputs","timeoutMs","maxOutputBytes"]),"Invalid Python worker job fields.");
  check(job.jobId===undefined || isJobId(job.jobId),"Invalid Python worker attempt identity.");
  check(isDigest(job.scriptDigest)&&isDigest(job.sourceDigest)&&validText(job.source,MAX_SOURCE_BYTES)&&
    job.source.length>0&&sha256Digest(job.source)===job.sourceDigest,"Invalid Python worker source pin.");
  check(Number.isSafeInteger(job.timeoutMs)&&job.timeoutMs>=100&&job.timeoutMs<=60000&&
    Number.isSafeInteger(job.maxOutputBytes)&&job.maxOutputBytes>=1&&job.maxOutputBytes<=MAX_OUTPUT_BYTES,"Invalid Python worker limits.");
  check(Array.isArray(job.inputs)&&job.inputs.length<=64,"Invalid Python worker input count.");
  const ids=new Set<string>();
  let inputBytes=new TextEncoder().encode(job.source).length;
  for(const input of job.inputs){
    check(exact(input,["evidenceId","contentHash","rawContent"])&&isJobId(input.evidenceId)&&
      isDigest(input.contentHash)&&validText(input.rawContent,1024*1024)&&sha256Digest(input.rawContent)===input.contentHash&&
      !ids.has(input.evidenceId),"Invalid or duplicate Python worker evidence pin.");
    ids.add(input.evidenceId);
    inputBytes+=new TextEncoder().encode(input.rawContent).length;
    check(inputBytes<=MAX_PAYLOAD_BYTES,"Python worker input payload exceeds 2 MiB.");
  }
  const payload=JSON.stringify({source:job.source,inputs:job.inputs,timeoutMs:job.timeoutMs});
  check(new TextEncoder().encode(payload).length<=MAX_PAYLOAD_BYTES,"Python worker input payload exceeds 2 MiB.");
  return payload;
}

function containerIdentity(jobId: string) {
  check(isJobId(jobId),"Invalid Python worker attempt identity.");
  const pin=sha256Digest(jobId).slice(7);
  return {name:`odyssey-python-${pin.slice(0,40)}`,pin};
}

/** All Docker launch parameters are fixed by the host. No model values enter CLI flags. */
export function pythonWorkerContainerArguments(imageId: Sha256Digest,jobId: string,ownerToken: string) {
  check(isDigest(imageId)&&/^[0-9a-f]{32}$/.test(ownerToken),"Invalid Python worker image or ownership token.");
  const {name,pin}=containerIdentity(jobId);
  const labels={ [WORKER_LABEL]:"v1",[JOB_LABEL]:pin,[OWNER_LABEL]:ownerToken };
  const command=["-I","-S","-B","-u","-c",WATCHDOG];
  const argv=["container","create","-i","--rm",`--name=${name}`,
    ...Object.entries(labels).map(([key,value])=>`--label=${key}=${value}`),"--pull=never","--network=none","--read-only",
    "--cap-drop=ALL","--security-opt=no-new-privileges=true","--pids-limit=16","--memory=128m","--memory-swap=128m","--cpus=1",
    "--user=65534:65534",`--tmpfs=/tmp:${TMPFS}`,"--ipc=none","--cgroupns=private","--ulimit=nofile=64:64","--ulimit=core=0:0",
    "--log-driver=none","--no-healthcheck","--workdir=/tmp","--env=HOME=/tmp",`--entrypoint=${PYTHON}`,imageId,...command];
  return {name,labels,command,argv};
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
  check(host.NetworkMode==="none"&&host.ReadonlyRootfs===true&&host.Privileged===false&&empty(host.CapAdd)&&same(host.CapDrop,["ALL"])&&
    same(host.SecurityOpt,["no-new-privileges=true"])&&empty(host.Binds)&&empty(host.Mounts)&&empty(host.VolumesFrom)&&
    empty(host.Devices)&&empty(host.DeviceRequests)&&empty(host.DeviceCgroupRules)&&empty(host.GroupAdd)&&empty(host.PortBindings)&&
    host.PublishAllPorts===false&&host.IpcMode==="none"&&host.PidMode===""&&host.UTSMode===""&&host.CgroupnsMode==="private"&&
    host.Runtime==="runc"&&host.PidsLimit===16&&host.Memory===MEMORY&&host.MemorySwap===MEMORY&&host.NanoCpus===1000000000&&
    same(host.Tmpfs,{"/tmp":TMPFS})&&asRecord(host.LogConfig).Type==="none"&&asRecord(host.RestartPolicy).Name==="no"&&
    host.AutoRemove===true&&limit.length===2&&limit.some(x=>x.Name==="core"&&x.Soft===0&&x.Hard===0)&&
    limit.some(x=>x.Name==="nofile"&&x.Soft===64&&x.Hard===64)&&!empty(host.MaskedPaths)&&!empty(host.ReadonlyPaths),
    "Docker worker isolation configuration mismatch.");
  return inspect.Id;
}

type CommandCause = "completed"|"timed-out"|"cancelled"|"output-limit"|"worker-error";
interface CommandResult {cause:CommandCause;exitCode:number|null;stdout:string;stderr:string}

class DockerClient {
  private readonly socket=`unix://${join(homedir(),".docker","run","docker.sock")}`;

  async command(args: readonly string[], input: string, timeoutMs: number, maxBytes: number, signal?: AbortSignal, holdInputOpen=false): Promise<CommandResult> {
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
      try{return new TextDecoder("utf-8",{fatal:true}).decode(out);}
      catch{stop("worker-error");return "";}
    }
    const streams=[read(child.stdout),read(child.stderr)] as const;
    try {
      try { if(input){child.stdin.write(input);await child.stdin.flush();} if(!holdInputOpen)child.stdin.end(); }
      catch{/* process may reject input early; exit and bounded output remain authoritative */}
      const [exitCode,stdout,stderr]=await Promise.all([child.exited,...streams]);
      return {cause,exitCode,stdout,stderr};
    }catch{stop("worker-error");return {cause,exitCode:null,stdout:"",stderr:""};}
    finally{
      if(holdInputOpen)try{child.stdin.end();}catch{/* exited */}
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
}

function result(status:PythonWorkerResult["status"],started:number,cleanupVerified:boolean,command?:CommandResult):PythonWorkerResult {
  return {status,exitCode:command?.cause==="completed"?command.exitCode:null,stdout:command?.stdout??"",stderr:command?.stderr??"",durationMs:Math.max(0,Date.now()-started),cleanupVerified};
}

async function runWorker(client:DockerClient,imageId:Sha256Digest,job:PythonWorkerJob,signal?:AbortSignal,
  hostTimeoutMs=job.timeoutMs,holdInputOpen=false,authorized?:()=>boolean,deadline?:number):Promise<PythonWorkerResult>{
  const payload=encodePythonWorkerJob(job);
  const started=Date.now();
  if(signal?.aborted||authorized?.()===false)return result("cancelled",started,true);
  const spec=pythonWorkerContainerArguments(imageId,job.jobId??randomUUID(),randomBytes(16).toString("hex"));
  let execution:CommandResult|undefined, status:PythonWorkerResult["status"]="worker-error";
  try{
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
  const cleanupVerified=await client.cleanup({...spec,imageId});
  return result(cleanupVerified?status:"worker-error",started,cleanupVerified,execution);
}

function probeJob(source:string,timeoutMs=5000,maxOutputBytes=8192,inputs:PythonWorkerJob["inputs"]=[]):PythonWorkerJob {
  const digest=sha256Digest(source);
  return {scriptDigest:digest,sourceDigest:digest,source,inputs,timeoutMs,maxOutputBytes};
}

/** Qualified local worker implementation. No host Python fallback or network pull. */
export class DockerPythonWorker implements PythonWorker {
  readonly qualification:PythonWorkerQualification;
  private constructor(private readonly client:DockerClient,qualification:PythonWorkerQualification){
    this.qualification=Object.freeze({...qualification,checks:Object.freeze({...qualification.checks}),
      ...(qualification.toolInventory?{toolInventory:Object.freeze({...qualification.toolInventory})}:{})});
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
      const source=`${GUARD}\n${String.raw`import json,sys,hashlib,re,subprocess
check_boundary()
inputs=json.load(sys.stdin)
require(len(inputs)==1)
require("sha256:"+hashlib.sha256(inputs[0]["rawContent"].encode()).hexdigest()==inputs[0]["contentHash"])
require(not os.path.exists(HOST_CANARY))
require(set(os.environ).issubset({"PATH","LANG","HOME","TMPDIR","LC_CTYPE"}))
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
curl_version=None
try:
    output=subprocess.run(["/usr/bin/curl","--disable","--version"],capture_output=True,timeout=1,check=True,text=True)
    match=re.match(r"^curl ([0-9]{1,3}(?:\.[0-9]{1,3}){1,3})\b",output.stdout)
    if match:
        curl_version=match.group(1)
except (OSError,subprocess.SubprocessError):
    pass
print(json.dumps({"pythonVersion":sys.version.split()[0],"curlVersion":curl_version,"inputDigest":inputs[0]["contentHash"],"boundary":True}))`.replace("HOST_CANARY",JSON.stringify(hostCanary))}`;
      const first=await runWorker(client,imageId,probeJob(source,5000,8192,[input]));
      check(first.status==="succeeded"&&first.cleanupVerified,"Python worker confinement probe failed.");
      const report=asRecord(JSON.parse(first.stdout));
      check(report.boundary===true&&report.inputDigest===input.contentHash&&typeof report.pythonVersion==="string"&&/^3\.[0-9]+\.[0-9]+$/.test(report.pythonVersion),
        "Python worker confinement receipt was invalid.");
      const curlVersion=typeof report.curlVersion==="string"&&/^[0-9]{1,3}(?:\.[0-9]{1,3}){1,3}$/.test(report.curlVersion)?report.curlVersion:null;
      Object.assign(checks,{nonroot:true,capabilitiesDropped:true,noNewPrivileges:true,seccomp:true,noNetwork:true,vsockDenied:true,
        noHostFiles:true,noHostSocket:true,readOnlyRoot:true,boundedScratch:true,boundedResources:true,pinnedInputs:true,cleanup:true});
      const second=await runWorker(client,imageId,probeJob(source,5000,8192,[input]));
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
      return new DockerPythonWorker(client,{schemaVersion:"python-worker-v1",imageId,runtimeDigest,qualifiedAt:new Date().toISOString(),
        pythonVersion:report.pythonVersion,checks,toolInventory:{curlVersion},environmentDigest:hashCanonicalValue({schema:"python-worker-v1",imageId,runtimeDigest,
          command:pythonWorkerContainerArguments(imageId,"environment", "0".repeat(32)).argv,pythonVersion:report.pythonVersion,checks})});
    }finally{rmSync(dir,{recursive:true,force:true});}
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
    return runWorker(this.client,this.qualification.imageId,job,signal,job.timeoutMs,false,authorized,authorized ? started + job.timeoutMs : undefined);
  }

  async recover(jobId:string):Promise<boolean>{
    const {name,pin}=containerIdentity(jobId);
    try{if(await this.client.runtime(this.qualification.imageId)!==this.qualification.runtimeDigest)return false;}
    catch{return false;}
    return this.client.cleanup({name,labels:{[WORKER_LABEL]:"v1",[JOB_LABEL]:pin},imageId:this.qualification.imageId});
  }
}
