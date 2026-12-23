import { commandArgv, JSON_FORMAT_EXECUTABLE, JSON_FORMAT_TOOL_ID, JSON_FORMAT_TOOL_VERSION,
  parseToolManifest, COMMAND_MAX_OUTPUT_BYTES, COMMAND_MAX_TIMEOUT_MS, type CommandOptions, type ToolManifest } from "../contracts/assessment-tool.ts";
import { hashCanonicalValue, sha256Digest } from "../contracts/canonical.ts";
import { engagementHash, engagementTime, strictRecord } from "../contracts/engagement.ts";
import type { PythonWorker, PythonWorkerQualification } from "./python-worker.ts";

/** These are the observed containment and lifecycle checks required of the
 * existing isolated Python worker. An unqualified interpreter is never a tool. */
export const REVIEWED_TOOL_WORKER_CHECKS = ["nonroot", "capabilitiesDropped", "noNewPrivileges", "seccomp", "noNetwork", "vsockDenied",
  "noHostFiles", "noHostSocket", "readOnlyRoot", "boundedScratch", "boundedResources", "pinnedInputs", "cleanup", "ephemeralScratch",
  "boundedOutput", "timeout", "guestWatchdog", "inputDeadline", "cancellation", "exitStatus", "exactRecovery"] as const;

export function requireReviewedToolWorker(worker: PythonWorker): PythonWorkerQualification {
  const q = worker.qualification;
  if (!q || q.schemaVersion !== "python-worker-v1" || !/^3\.[0-9]+\.[0-9]+$/.test(q.pythonVersion) ||
    !q.checks || REVIEWED_TOOL_WORKER_CHECKS.some(key => q.checks[key] !== true)) throw new Error("Qualified isolated tool worker required.");
  engagementHash(q.imageId, "worker image");
  engagementHash(q.runtimeDigest, "worker runtime");
  engagementHash(q.environmentDigest, "worker environment");
  engagementTime(q.qualifiedAt, "worker qualification time");
  return q;
}

/** The same review as an optional filter: an absent or unreviewed worker pins nothing. */
export function reviewedToolWorker(worker: PythonWorker | undefined): PythonWorker | undefined {
  if (!worker) return undefined;
  try { requireReviewedToolWorker(worker); return worker; }
  catch { return undefined; }
}

/** Host-owned source shared by the qualification probe and actual adapter.
 * It runs only in the independently qualified guest. Both binaries and data
 * are checked there before the fixed argument-vector subprocess is launched. */
export const REVIEWED_JSON_TOOL_PRELUDE = `${String.raw`import hashlib,importlib.util,json,subprocess,sys,sysconfig
from pathlib import Path
EXECUTABLE=`}${JSON.stringify(JSON_FORMAT_EXECUTABLE)}\n${String.raw`
def digest_file(path):
    h=hashlib.sha256()
    with path.open("rb") as stream:
        while chunk:=stream.read(131072):
            h.update(chunk)
    return "sha256:"+h.hexdigest()

def executable_and_module_pins():
    if sys.executable!=EXECUTABLE:
        raise ValueError("unexpected interpreter")
    spec=importlib.util.find_spec("json.tool")
    if spec is None or not isinstance(spec.origin,str):
        raise ValueError("missing reviewed module")
    module=Path(spec.origin).resolve(strict=True)
    expected=(Path(sysconfig.get_path("stdlib"))/"json"/"tool.py").resolve(strict=True)
    if module!=expected or module.suffix!=".py":
        raise ValueError("unexpected reviewed module")
    executable=Path(sys.executable).resolve(strict=True)
    return digest_file(executable),digest_file(module),sys.version.split()[0]

def reject_constant(value):
    raise ValueError("non-finite JSON value")

def unique_pairs(pairs):
    result={}
    for key,value in pairs:
        if key in result:
            raise ValueError("duplicate JSON member")
        result[key]=value
    return result

def command_input(expected):
    rows=json.load(sys.stdin)
    if not isinstance(rows,list) or len(rows)!=len(expected) or not 1<=len(rows)<=3:
        raise ValueError("invalid pinned input count")
    decoded=[]
    for row,pin in zip(rows,expected):
        if not isinstance(row,dict) or set(row)!={"evidenceId","contentHash","rawContent"}:
            raise ValueError("invalid pinned input fields")
        raw=row["rawContent"].encode("utf-8")
        if len(raw)>16384 or row["evidenceId"]!=pin["evidenceId"] or row["contentHash"]!=pin["contentHash"] or row["contentHash"]!="sha256:"+hashlib.sha256(raw).hexdigest():
            raise ValueError("pinned input mismatch")
        decoded.append(json.loads(row["rawContent"],parse_constant=reject_constant,object_pairs_hook=unique_pairs))
    return json.dumps(decoded,ensure_ascii=True,allow_nan=False,separators=(",",":")).encode("ascii")

def run_reviewed(argv,payload,capture=False):
    return subprocess.run([EXECUTABLE,*argv],input=payload,shell=False,check=False,capture_output=capture,cwd="/tmp",
        env={"PATH":"/usr/local/bin:/usr/bin:/bin","LANG":"C.UTF-8","HOME":"/tmp","TMPDIR":"/tmp"})
`}`;

const PROBE_RAW = '{"z":7,"a":{"second":2,"first":1}}';
const PROBE_INPUT = { evidenceId: "ev-reviewed-tool-qualification", contentHash: sha256Digest(PROBE_RAW), rawContent: PROBE_RAW };
const PROBE_OPTIONS: readonly CommandOptions[] = [{ sortKeys: false, indent: 2 }, { sortKeys: false, indent: 4 },
  { sortKeys: true, indent: 2 }, { sortKeys: true, indent: 4 }];
const PROBE_ARGVS = PROBE_OPTIONS.map(commandArgv);
const PROBE_SOURCE = `${REVIEWED_JSON_TOOL_PRELUDE}\n${String.raw`try:
    binary,module,version=executable_and_module_pins()
    payload=command_input(PROBE_PINS)
    outputs=[]
    for argv in PROBE_ARGVS:
        result=run_reviewed(argv,payload,capture=True)
        outputs.append({"argv":argv,"exitCode":result.returncode,"stdout":result.stdout.decode("utf-8"),"stderr":result.stderr.decode("utf-8")})
    print(json.dumps({"executable":sys.executable,"executableDigest":binary,"moduleDigest":module,"interpreterVersion":version,"outputs":outputs}))
except Exception:
    print("Reviewed tool qualification failed inside the guest.",file=sys.stderr)
    sys.exit(1)`.replace("PROBE_PINS", JSON.stringify([{ evidenceId: PROBE_INPUT.evidenceId, contentHash: PROBE_INPUT.contentHash }]))
    .replace("PROBE_ARGVS", JSON.stringify(PROBE_ARGVS))}`;

/** Execute the actual command in the worker, verify all four admitted argv
 * variants against a host-known result, then pin the observed tool bytes. */
export async function qualifyReviewedTool(worker: PythonWorker): Promise<ToolManifest> {
  const qualification = requireReviewedToolWorker(worker);
  const sourceDigest = sha256Digest(PROBE_SOURCE);
  const result = await worker.execute({ scriptDigest: hashCanonicalValue({ kind: "reviewed-tool-qualification-v1", imageId: qualification.imageId,
    environmentDigest: qualification.environmentDigest, sourceDigest, inputDigest: PROBE_INPUT.contentHash }), sourceDigest,
    source: PROBE_SOURCE, inputs: [PROBE_INPUT], timeoutMs: COMMAND_MAX_TIMEOUT_MS, maxOutputBytes: COMMAND_MAX_OUTPUT_BYTES });
  if (result.status !== "succeeded" || result.exitCode !== 0 || result.cleanupVerified !== true || result.stderr !== "" ||
    new TextEncoder().encode(result.stdout).length > COMMAND_MAX_OUTPUT_BYTES) throw new Error("Reviewed tool qualification execution failed.");
  const receipt = strictRecord(JSON.parse(result.stdout), ["executable", "executableDigest", "moduleDigest", "interpreterVersion", "outputs"], "tool qualification receipt");
  if (receipt.executable !== JSON_FORMAT_EXECUTABLE || receipt.interpreterVersion !== qualification.pythonVersion ||
    !Array.isArray(receipt.outputs) || receipt.outputs.length !== PROBE_OPTIONS.length) throw new Error("Reviewed tool identity or qualification output mismatch.");
  const executableDigest = engagementHash(receipt.executableDigest, "qualified executable"), moduleDigest = engagementHash(receipt.moduleDigest, "qualified module");
  for (const [index, options] of PROBE_OPTIONS.entries()) {
    const output = strictRecord(receipt.outputs[index], ["argv", "exitCode", "stdout", "stderr"], "tool qualification output");
    const expected = options.sortKeys ? [{ a: { first: 1, second: 2 }, z: 7 }] : [{ z: 7, a: { second: 2, first: 1 } }];
    if (!Array.isArray(output.argv) || hashCanonicalValue(output.argv) !== hashCanonicalValue(commandArgv(options)) || output.exitCode !== 0 ||
      output.stderr !== "" || output.stdout !== JSON.stringify(expected, null, options.indent) + "\n") {
      throw new Error("Reviewed tool command output did not match the qualification oracle.");
    }
  }
  return parseToolManifest({ schemaVersion: "assessment-tool-v1", toolId: JSON_FORMAT_TOOL_ID, version: JSON_FORMAT_TOOL_VERSION,
    imageId: qualification.imageId, environmentDigest: qualification.environmentDigest, executable: JSON_FORMAT_EXECUTABLE,
    executableDigest, moduleDigest, interpreterVersion: qualification.pythonVersion, platform: "linux-arm64",
    argumentSchema: "json-format-options-v1", resultSchema: "json-array-v1", effect: "local-json-format", inputClass: "synthetic-evidence",
    outputClass: "synthetic-derived", risk: "bounded-read-only", limits: { timeoutMs: COMMAND_MAX_TIMEOUT_MS, maxOutputBytes: COMMAND_MAX_OUTPUT_BYTES, maxInputs: 3 },
    qualification: { executablePin: true, modulePin: true, commandOutput: true } });
}
