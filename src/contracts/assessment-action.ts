import { isFieldWebParameters, parseFieldWebParameters, type FieldWebParameters } from "./field-web.ts";
import { isWebOperation, resolveWebResource, type WebOperation } from "./web-scope.ts";
import { parseAccountReadParameters, type AccountReadParameters } from "./assessment-session.ts";
import { parseControlInspectParameters, type ControlInspectParameters } from "./assessment-profile.ts";
import { parseMcpInvokeParameters, type McpInvokeParameters } from "./assessment-mcp.ts";
import { parseCommandParameters, type CommandParameters } from "./assessment-tool.ts";
import { hashCanonicalValue } from "./canonical.ts";
import { engagementHash, engagementId, engagementText, strictRecord, type FixturePin } from "./engagement.ts";
import type { MissionId, RunId, Sha256Digest } from "./types.ts";

interface AssessmentActionBase {
  readonly actionId: string;
  readonly missionId: MissionId;
  readonly runId: RunId;
  readonly engagementDigest: Sha256Digest;
  readonly planDigest: Sha256Digest;
  readonly phaseId: string;
  readonly actorRole: "hal" | "sal" | "operator";
  readonly actorId: string;
  readonly capabilityVersion: "1";
  readonly rationale: string;
}

export type FixtureAssessmentAction = AssessmentActionBase & {
  readonly capabilityId: "fixture.fetch";
  readonly parameters: FixturePin;
};
export type PythonAssessmentAction = AssessmentActionBase & {
  readonly capabilityId: "python.run";
  readonly parameters: { readonly scriptId: string; readonly scriptDigest: Sha256Digest; readonly environmentDigest: Sha256Digest };
};
/** Laboratory actions pin a registered resource; field actions name a path inside the approved scope. */
export type WebAssessmentAction = AssessmentActionBase & { readonly capabilityId: WebOperation; readonly parameters: FixturePin | FieldWebParameters };
export type CommandAssessmentAction = AssessmentActionBase & { readonly capabilityId: "command.run"; readonly parameters: CommandParameters };
export type McpAssessmentAction = AssessmentActionBase & { readonly capabilityId: "mcp.invoke"; readonly parameters: McpInvokeParameters };
/** A survey command: one shell line inside the worker the survey pinned (ADR 0093). */
export const SHELL_COMMAND_MAX_CHARS = 16384;
export type ShellParameters = { readonly command: string; readonly environmentDigest: Sha256Digest };
export function parseShellParameters(value: unknown): ShellParameters {
  const p = strictRecord(value, ["command", "environmentDigest"], "shell parameters");
  if (typeof p.command !== "string" || p.command.trim().length === 0 || p.command.length > SHELL_COMMAND_MAX_CHARS ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(p.command))
    throw new Error("A shell command is one to sixteen thousand characters of text without control characters.");
  return { command: p.command, environmentDigest: engagementHash(p.environmentDigest, "worker environment") };
}
export type ShellAssessmentAction = AssessmentActionBase & { readonly capabilityId: "shell.run"; readonly parameters: ShellParameters };
export type AccountAssessmentAction = AssessmentActionBase & { readonly capabilityId: "account.read"; readonly parameters: AccountReadParameters };
export type ControlAssessmentAction = AssessmentActionBase & { readonly capabilityId: "control.inspect"; readonly parameters: ControlInspectParameters };
export type AssessmentAction = AccountAssessmentAction | ControlAssessmentAction | McpAssessmentAction | FixtureAssessmentAction | PythonAssessmentAction | WebAssessmentAction | CommandAssessmentAction | ShellAssessmentAction;

export function parseAssessmentAction(input: unknown): AssessmentAction {
  const r = strictRecord(input, ["actionId", "missionId", "runId", "engagementDigest", "planDigest", "phaseId",
    "actorRole", "actorId", "capabilityId", "capabilityVersion", "parameters", "rationale"], "action");
  if ((r.capabilityId !== "fixture.fetch" && r.capabilityId !== "python.run" && r.capabilityId !== "command.run" && r.capabilityId !== "shell.run" && r.capabilityId !== "mcp.invoke" && r.capabilityId !== "account.read" && r.capabilityId !== "control.inspect" && !isWebOperation(r.capabilityId)) || r.capabilityVersion !== "1") {
    throw new Error("Unsupported assessment capability or version.");
  }
  if (r.actorRole !== "hal" && r.actorRole !== "sal" && r.actorRole !== "operator") throw new Error("Invalid actor role.");
  const base: AssessmentActionBase = {
    actionId: engagementId(r.actionId, "action ID"), missionId: engagementId(r.missionId, "mission ID"),
    runId: engagementId(r.runId, "run ID"), engagementDigest: engagementHash(r.engagementDigest, "engagement digest"),
    planDigest: engagementHash(r.planDigest, "plan digest"), phaseId: engagementId(r.phaseId, "phase ID"),
    actorRole: r.actorRole, actorId: engagementText(r.actorId, "actor ID", 256), capabilityVersion: "1",
    rationale: engagementText(r.rationale, "action rationale"),
  };
  if (r.capabilityId === "account.read") return { ...base, capabilityId: "account.read", parameters: parseAccountReadParameters(r.parameters) };
  if (r.capabilityId === "control.inspect") return { ...base, capabilityId: "control.inspect", parameters: parseControlInspectParameters(r.parameters) };
  if (r.capabilityId === "mcp.invoke") {
    const parameters = parseMcpInvokeParameters(r.parameters);
    if (parameters.inputs.some(pin => pin.runId !== base.runId)) throw new Error("MCP input run mismatch.");
    return { ...base, capabilityId: "mcp.invoke", parameters };
  }
  if (r.capabilityId === "shell.run") return { ...base, capabilityId: "shell.run", parameters: parseShellParameters(r.parameters) };
  if (r.capabilityId === "command.run") {
    const parameters = parseCommandParameters(r.parameters);
    if (parameters.inputs.some(pin => pin.runId !== base.runId)) throw new Error("Command input run mismatch.");
    return { ...base, capabilityId: "command.run", parameters };
  }
  if (r.capabilityId !== "python.run" && isWebOperation(r.capabilityId) && isFieldWebParameters(r.parameters)) {
    if (r.capabilityId !== "web.fetch" && r.capabilityId !== "web.inspect") throw new Error("Field web actions support fetch and inspect only.");
    return { ...base, capabilityId: r.capabilityId, parameters: parseFieldWebParameters(r.parameters) };
  }
  if (r.capabilityId !== "python.run") {
    const p = strictRecord(r.parameters, ["fixtureId", "contentHash"], "fixture action parameters");
    const parameters = { fixtureId: engagementId(p.fixtureId, "fixture ID"), contentHash: engagementHash(p.contentHash, "fixture content hash") };
    if (r.capabilityId !== "fixture.fetch" && !resolveWebResource(parameters.fixtureId, parameters.contentHash, r.capabilityId)) throw new Error("Unknown web laboratory resource or operation.");
    return { ...base, capabilityId: r.capabilityId, parameters };
  }
  const p = strictRecord(r.parameters, ["scriptId", "scriptDigest", "environmentDigest"], "Python run parameters");
  return { ...base, capabilityId: "python.run", parameters: { scriptId: engagementId(p.scriptId, "script ID"),
    scriptDigest: engagementHash(p.scriptDigest, "script revision digest"), environmentDigest: engagementHash(p.environmentDigest, "worker environment digest") } };
}

export function assessmentActionDigest(action: AssessmentAction): Sha256Digest {
  return hashCanonicalValue(parseAssessmentAction(action));
}
