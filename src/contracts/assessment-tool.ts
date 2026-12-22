import { hashCanonicalValue, sha256Digest } from "./canonical.ts";
import { engagementHash, engagementId, engagementInteger, engagementText, strictRecord } from "./engagement.ts";
import type { ScriptInputPin } from "./assessment-workspace.ts";
import type { Sha256Digest } from "./types.ts";

export const JSON_FORMAT_TOOL_ID = "json-format" as const;
export const JSON_FORMAT_TOOL_VERSION = "1.0.0" as const;
export const JSON_FORMAT_EXECUTABLE = "/usr/local/bin/python3" as const;
export const COMMAND_MAX_TIMEOUT_MS = 10000;
export const COMMAND_MAX_OUTPUT_BYTES = 8192;
export interface CommandOptions { readonly sortKeys: boolean; readonly indent: 2 | 4 }
export interface ToolManifest {
  readonly schemaVersion: "assessment-tool-v1";
  readonly toolId: typeof JSON_FORMAT_TOOL_ID;
  readonly version: typeof JSON_FORMAT_TOOL_VERSION;
  readonly imageId: Sha256Digest;
  readonly environmentDigest: Sha256Digest;
  readonly executable: typeof JSON_FORMAT_EXECUTABLE;
  readonly executableDigest: Sha256Digest;
  readonly moduleDigest: Sha256Digest;
  readonly interpreterVersion: string;
  readonly platform: "linux-arm64";
  readonly argumentSchema: "json-format-options-v1";
  readonly resultSchema: "json-array-v1";
  readonly effect: "local-json-format";
  readonly inputClass: "synthetic-evidence";
  readonly outputClass: "synthetic-derived";
  readonly risk: "bounded-read-only";
  readonly limits: { readonly timeoutMs: typeof COMMAND_MAX_TIMEOUT_MS; readonly maxOutputBytes: typeof COMMAND_MAX_OUTPUT_BYTES; readonly maxInputs: 3 };
  readonly qualification: { readonly executablePin: true; readonly modulePin: true; readonly commandOutput: true };
  readonly digest: Sha256Digest;
}
export interface CommandParameters {
  readonly toolId: typeof JSON_FORMAT_TOOL_ID;
  readonly version: typeof JSON_FORMAT_TOOL_VERSION;
  readonly manifestDigest: Sha256Digest;
  readonly environmentDigest: Sha256Digest;
  readonly options: CommandOptions;
  readonly inputs: readonly ScriptInputPin[];
  readonly timeoutMs: number;
  readonly maxOutputBytes: number;
  readonly objective: string;
}
export type ToolExecutionStatus = "succeeded" | "failed" | "timed-out" | "cancelled" | "output-limit" | "worker-error";
export interface CommandResultEvidence {
  readonly schemaVersion: "command-result-v1";
  readonly toolId: typeof JSON_FORMAT_TOOL_ID;
  readonly version: typeof JSON_FORMAT_TOOL_VERSION;
  readonly manifestDigest: Sha256Digest;
  readonly environmentDigest: Sha256Digest;
  readonly options: CommandOptions;
  readonly inputs: readonly ScriptInputPin[];
  readonly executable: typeof JSON_FORMAT_EXECUTABLE;
  readonly argv: readonly string[];
  readonly status: ToolExecutionStatus;
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly durationMs: number;
  readonly cleanupVerified: boolean;
}

export function parseCommandOptions(value: unknown): CommandOptions {
  const r = strictRecord(value, ["sortKeys", "indent"], "command options");
  if (typeof r.sortKeys !== "boolean" || (r.indent !== 2 && r.indent !== 4)) throw new Error("Unsupported JSON formatting options.");
  return { sortKeys: r.sortKeys, indent: r.indent };
}
export function commandArgv(options: CommandOptions): readonly string[] {
  const parsed = parseCommandOptions(options);
  return ["-I", "-S", "-B", "-m", "json.tool", ...(parsed.sortKeys ? ["--sort-keys"] : []), "--indent", String(parsed.indent)];
}
function parseInputs(value: unknown): ScriptInputPin[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 3) throw new Error("Command requires one to three pinned inputs.");
  const inputs = value.map(item => {
    const r = strictRecord(item, ["evidenceId", "runId", "contentHash"], "command input");
    return { evidenceId: engagementId(r.evidenceId, "input evidence"), runId: engagementId(r.runId, "input run"), contentHash: engagementHash(r.contentHash, "input hash") };
  });
  if (new Set(inputs.map(pin => pin.evidenceId)).size !== inputs.length) throw new Error("Duplicate command input.");
  return inputs;
}
export function parseToolManifest(value: unknown): ToolManifest {
  const r = strictRecord(value, ["schemaVersion","toolId","version","imageId","environmentDigest","executable","executableDigest","moduleDigest","interpreterVersion","platform","argumentSchema","resultSchema","effect","inputClass","outputClass","risk","limits","qualification","digest"], "assessment tool manifest");
  const limits = strictRecord(r.limits, ["timeoutMs","maxOutputBytes","maxInputs"], "tool limits");
  const qualification = strictRecord(r.qualification, ["executablePin","modulePin","commandOutput"], "tool qualification");
  if (r.schemaVersion !== "assessment-tool-v1" || r.toolId !== JSON_FORMAT_TOOL_ID || r.version !== JSON_FORMAT_TOOL_VERSION || r.executable !== JSON_FORMAT_EXECUTABLE ||
      r.platform !== "linux-arm64" || r.argumentSchema !== "json-format-options-v1" || r.resultSchema !== "json-array-v1" || r.effect !== "local-json-format" ||
      r.inputClass !== "synthetic-evidence" || r.outputClass !== "synthetic-derived" || r.risk !== "bounded-read-only" ||
      limits.timeoutMs !== COMMAND_MAX_TIMEOUT_MS || limits.maxOutputBytes !== COMMAND_MAX_OUTPUT_BYTES || limits.maxInputs !== 3 ||
      qualification.executablePin !== true || qualification.modulePin !== true || qualification.commandOutput !== true ||
      typeof r.interpreterVersion !== "string" || !/^3\.[0-9]+\.[0-9]+$/.test(r.interpreterVersion)) throw new Error("Unsupported or unqualified assessment tool manifest.");
  const body: Omit<ToolManifest,"digest"> = {
    schemaVersion: "assessment-tool-v1", toolId: JSON_FORMAT_TOOL_ID, version: JSON_FORMAT_TOOL_VERSION,
    imageId: engagementHash(r.imageId,"tool image"), environmentDigest: engagementHash(r.environmentDigest,"tool environment"), executable: JSON_FORMAT_EXECUTABLE,
    executableDigest: engagementHash(r.executableDigest,"executable digest"), moduleDigest: engagementHash(r.moduleDigest,"module digest"), interpreterVersion: r.interpreterVersion,
    platform:"linux-arm64", argumentSchema:"json-format-options-v1",resultSchema:"json-array-v1",effect:"local-json-format",inputClass:"synthetic-evidence",outputClass:"synthetic-derived",risk:"bounded-read-only",
    limits:{timeoutMs:COMMAND_MAX_TIMEOUT_MS,maxOutputBytes:COMMAND_MAX_OUTPUT_BYTES,maxInputs:3}, qualification:{executablePin:true,modulePin:true,commandOutput:true},
  };
  const digest = hashCanonicalValue(body);
  if (r.digest !== undefined && r.digest !== digest) throw new Error("Tool manifest digest mismatch.");
  return { ...body, digest };
}
export function parseCommandParameters(value: unknown): CommandParameters {
  const r = strictRecord(value, ["toolId","version","manifestDigest","environmentDigest","options","inputs","timeoutMs","maxOutputBytes","objective"], "command parameters");
  if (r.toolId !== JSON_FORMAT_TOOL_ID || r.version !== JSON_FORMAT_TOOL_VERSION) throw new Error("Unknown reviewed command or version.");
  const timeoutMs = engagementInteger(r.timeoutMs, COMMAND_MAX_TIMEOUT_MS, "command timeout");
  if (timeoutMs < 100) throw new Error("Command timeout is below the worker minimum.");
  return { toolId: JSON_FORMAT_TOOL_ID, version: JSON_FORMAT_TOOL_VERSION, manifestDigest: engagementHash(r.manifestDigest,"tool manifest"),
    environmentDigest:engagementHash(r.environmentDigest,"tool environment"),options:parseCommandOptions(r.options),inputs:parseInputs(r.inputs),timeoutMs,
    maxOutputBytes:engagementInteger(r.maxOutputBytes,COMMAND_MAX_OUTPUT_BYTES,"command output limit"),objective:engagementText(r.objective,"command objective",1024) };
}
export function parseCommandResult(value: unknown): CommandResultEvidence {
  const r = strictRecord(value,["schemaVersion","toolId","version","manifestDigest","environmentDigest","options","inputs","executable","argv","status","exitCode","stdout","stderr","durationMs","cleanupVerified"],"command result");
  const options = parseCommandOptions(r.options), argv=commandArgv(options);
  if (r.schemaVersion!=="command-result-v1" || r.toolId!==JSON_FORMAT_TOOL_ID || r.version!==JSON_FORMAT_TOOL_VERSION || r.executable!==JSON_FORMAT_EXECUTABLE ||
      !Array.isArray(r.argv) || hashCanonicalValue(r.argv)!==hashCanonicalValue(argv) || typeof r.status !== "string" || !["succeeded","failed","timed-out","cancelled","output-limit","worker-error"].includes(r.status) ||
      (r.exitCode!==null && (typeof r.exitCode!=="number" || !Number.isInteger(r.exitCode) || r.exitCode<0 || r.exitCode>255)) || (r.status==="succeeded" && r.exitCode!==0) ||
      typeof r.stdout!=="string" || typeof r.stderr!=="string" || new TextEncoder().encode(r.stdout+r.stderr).length>COMMAND_MAX_OUTPUT_BYTES ||
      typeof r.durationMs!=="number" || !Number.isSafeInteger(r.durationMs) || r.durationMs<0 || r.cleanupVerified!==true) throw new Error("Invalid isolated command result.");
  return { schemaVersion:"command-result-v1",toolId:JSON_FORMAT_TOOL_ID,version:JSON_FORMAT_TOOL_VERSION,manifestDigest:engagementHash(r.manifestDigest,"tool manifest"),
    environmentDigest:engagementHash(r.environmentDigest,"tool environment"),options,inputs:parseInputs(r.inputs),executable:JSON_FORMAT_EXECUTABLE,argv,status:r.status as ToolExecutionStatus,
    exitCode:r.exitCode as number|null,stdout:r.stdout,stderr:r.stderr,durationMs:r.durationMs,cleanupVerified:true };
}

/** The trusted adapter receives only data from pinned immutable records. */
export function validateCommandInputBytes(parameters: CommandParameters, inputs: readonly { evidenceId: string; contentHash: Sha256Digest; rawContent: string }[]): void {
  if (inputs.length !== parameters.inputs.length || inputs.some((item,index)=>item.evidenceId!==parameters.inputs[index]?.evidenceId || item.contentHash!==parameters.inputs[index]?.contentHash ||
      sha256Digest(item.rawContent)!==item.contentHash || new TextEncoder().encode(item.rawContent).length>16384)) throw new Error("Command input bytes do not match exact authorized pins.");
}
