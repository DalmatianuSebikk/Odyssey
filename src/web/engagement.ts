import { engagementHash, engagementId, engagementText, strictRecord } from "../contracts/engagement.ts";
import type { WebRequest } from "./api.ts";
import { profileGovernance, type ProfileGovernanceKind } from "../contracts/assessment-profile.ts";

/** Host-owned, scoped synthetic assessment service. The browser supplies no worker paths or commands. */
export interface EngagementDesk {
  status(missionId: string, engagementId: string): unknown | Promise<unknown>;
  defaultEngagementId?(missionId: string): string | null;
  create(input: { missionId: string; operator: string; workerImage?: string; localModel?: string; localReviewer?: string; webLab?: boolean; terminalLab?: boolean; cognitiveLab?: boolean; mcpLab?: boolean; accountLab?: boolean; controlLab?: boolean; kind?: ProfileGovernanceKind; automation: "action" | "phase" }): Promise<unknown>;
  /** One input starts a survey; naming the origins is the authorization (ADR 0086). */
  startField?(input: import("../harness/engagement-desk.ts").StartFieldInput): Promise<unknown>;
  advance(missionId: string, engagementId: string): Promise<unknown>;
  approve(missionId: string, engagementId: string, concernId: string, operator: string): Promise<unknown>;
  control(missionId: string, engagementId: string, operation: "pause" | "resume" | "stop", operator: string): Promise<unknown>;
  revokeTool?(missionId: string, engagementId: string, toolDigest: string, operator: string): unknown | Promise<unknown>;
  recoverAccount?(missionId: string, engagementId: string, operator: string): unknown | Promise<unknown>;
  revokeAccount?(missionId: string, engagementId: string, grantDigest: string, operator: string): unknown | Promise<unknown>;
  recordRemediation?(missionId: string, engagementId: string, reportDigest: string, owner: string, mitigation: string, operator: string, dueDate?: string): unknown | Promise<unknown>;
  createRetest?(missionId: string, engagementId: string, remediationId: string, operator: string, automation?: "action" | "phase", variant?: "initial" | "remediated"): Promise<unknown>;
  reviewReport?(missionId: string, engagementId: string, reportDigest: string, operator: string): unknown | Promise<unknown>;
  verifyFieldReport?(missionId: string, engagementId: string, reportDigest: string, operator: string, signal?: AbortSignal): unknown | Promise<unknown>;
}

type Reply = { status: number; body: Record<string, unknown> };
const success = (result: unknown): Reply => ({ status: 200, body: { ok: true, result: result ?? null } });
const failure = (status: number, code: string, error: string): Reply => ({ status, body: { ok: false, code, error } });

function mission(value: unknown): string {
  const id = engagementId(value, "mission ID");
  if (id === "general") throw new Error("A dedicated mission is required.");
  return id;
}

function operator(value: unknown): string {
  const name = engagementText(value, "operator identity", 256);
  if (name.trim() !== name || /[\u0000-\u001f\u007f]/.test(name)) throw new Error("Invalid operator identity.");
  return name;
}

/** Called only after the common host/session boundary. Every mutation also requires exact browser origin and confirmation. */
export async function engagementRequest(request: WebRequest, desk: EngagementDesk | undefined,
  hasMission: (missionId: string) => boolean): Promise<Reply> {
  const host = (request.headers.host ?? "").trim().toLowerCase();
  const origin = (request.headers.origin ?? "").trim();
  if ((request.method === "POST" || origin !== "") && origin !== `http://${host}`) {
    return failure(403, "cross-origin-denied", "Engagement requests require the local workstation origin.");
  }
  if (request.method !== "GET" && request.method !== "POST") return failure(405, "method-not-allowed", "Choose a supported engagement action.");
  if (request.method === "GET" && Object.keys(request.query).length === 0) {
    return { status: 200, body: { ok: true, available: desk !== undefined } };
  }
  if (!desk) return failure(503, "engagement-unavailable", "The engagement service is unavailable in this workstation.");

  let invoke: () => unknown | Promise<unknown>;
  try {
    if (request.method === "GET") {
      const query = strictRecord(request.query, ["missionId", "engagementId"], "engagement query");
      const missionId = mission(query.missionId);
      if (!hasMission(missionId)) return failure(404, "mission-not-found", "Select a persisted mission.");
      const selected = query.engagementId === undefined ? (desk.defaultEngagementId ? desk.defaultEngagementId(missionId) : "laboratory") : query.engagementId;
      if (selected === null) return failure(404, "engagement-not-found", "This mission has no assessment engagement.");
      const id = engagementId(selected, "engagement ID");
      invoke = () => desk.status(missionId, id);
    } else {
      if ((request.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase() !== "application/json") {
        return failure(403, "json-required", "Engagement mutations require JSON.");
      }
      if (Object.keys(request.query).length || request.body === null) throw new Error("Invalid engagement request.");
      const value: unknown = JSON.parse(request.body);
      // Reject unrecognized keys separately for each action; Only the local model identity and immutable image may configure execution.
      const root = strictRecord(value, ["action", "missionId", "engagementId", "operator", "workerImage", "localModel", "localReviewer", "webLab", "terminalLab", "cognitiveLab", "mcpLab", "accountLab", "controlLab", "kind", "automation", "concernId", "reportDigest", "toolDigest", "grantDigest", "owner", "mitigation", "dueDate", "remediationId", "variant", "confirm"], "engagement request");
      if (root.confirm !== true) throw new Error("Explicit confirmation required.");
      const missionId = mission(root.missionId);
      if (root.action === "create") {
        const body = strictRecord(value, ["action", "missionId", "operator", "workerImage", "localModel", "localReviewer", "webLab", "terminalLab", "cognitiveLab", "mcpLab", "accountLab", "controlLab", "kind", "automation", "confirm"], "engagement creation");
        const who = operator(body.operator);
        const automation = body.automation;
        if (automation !== "action" && automation !== "phase") throw new Error("Choose an automation level.");
        const image = Object.hasOwn(body, "workerImage") ? engagementHash(body.workerImage, "worker image") : undefined;
        const localModel = Object.hasOwn(body, "localModel") ? engagementText(body.localModel, "local model", 200) : undefined;
        if (localModel !== undefined && !/^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,199}$/.test(localModel)) throw new Error("Invalid local model name.");
        const accountLab = body.accountLab;
        const controlLab = body.controlLab;
        if ([accountLab, controlLab].some(flag => flag !== undefined && typeof flag !== "boolean") || (accountLab === true && controlLab === true)) throw new Error("Choose exactly one assessment profile.");
        const profile = accountLab === true ? "account-context-v1" : controlLab === true ? "control-evidence-v1" : undefined;
        const kind = body.kind;
        if (kind !== undefined && (!profile || !profileGovernance(profile).acceptedKinds.includes(kind as ProfileGovernanceKind))) throw new Error("Select qualified governance.");
        if (profile && !image) throw new Error("Qualified profile requires a pinned worker image.");
        const webLab = body.webLab;
        const terminalLab = body.terminalLab;
        const cognitiveLab = body.cognitiveLab;
        const mcpLab = body.mcpLab;
        if ((mcpLab !== undefined && typeof mcpLab !== "boolean") || (mcpLab === true && cognitiveLab !== true)) throw new Error("Reviewed MCP requires the cognitive laboratory.");
        if ((cognitiveLab !== undefined && typeof cognitiveLab !== "boolean") || (cognitiveLab === true && terminalLab !== true)) throw new Error("Operational cognition requires the terminal laboratory.");
        if ((terminalLab !== undefined && typeof terminalLab !== "boolean") || (terminalLab === true && (webLab !== true || !image))) throw new Error("Terminal laboratory requires the owned web laboratory and pinned worker.");
        if ((webLab !== undefined && typeof webLab !== "boolean") || (webLab === true && !image)) throw new Error("Web laboratory requires a pinned worker image.");
        const localReviewer = Object.hasOwn(body, "localReviewer") ? engagementText(body.localReviewer, "local reviewer", 200) : undefined;
        if (localReviewer !== undefined && (!profile && webLab !== true || !/^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,199}$/.test(localReviewer))) throw new Error("Invalid web reviewer model.");
        if (hasMission(missionId)) return failure(409, "mission-exists", "Choose a new dedicated mission ID.");
        invoke = () => desk.create({ missionId, operator: who, automation, ...(image === undefined ? {} : { workerImage: image }), ...(localModel === undefined ? {} : { localModel }), ...(webLab === true ? { webLab: true } : {}), ...(terminalLab === true ? { terminalLab: true } : {}), ...(cognitiveLab === true ? { cognitiveLab: true } : {}), ...(mcpLab === true ? { mcpLab: true } : {}), ...(accountLab === true ? { accountLab: true } : {}), ...(controlLab === true ? { controlLab: true } : {}), ...(kind !== undefined ? { kind: kind as ProfileGovernanceKind } : {}), ...(localReviewer === undefined ? {} : { localReviewer }) });
      } else {
        const id = engagementId(root.engagementId, "engagement ID");
        if (root.action === "advance") {
          strictRecord(value, ["action", "missionId", "engagementId", "confirm"], "engagement advance");
          invoke = () => desk.advance(missionId, id);
        } else if (root.action === "approve") {
          strictRecord(value, ["action", "missionId", "engagementId", "concernId", "operator", "confirm"], "engagement approval");
          const concern = engagementId(root.concernId, "concern ID");
          const who = operator(root.operator);
          invoke = () => desk.approve(missionId, id, concern, who);
        } else if (root.action === "revoke-tool") {
          strictRecord(value, ["action", "missionId", "engagementId", "toolDigest", "operator", "confirm"], "tool revocation");
          const digest = engagementHash(root.toolDigest, "tool manifest digest"), who = operator(root.operator);
          if (!desk.revokeTool) return failure(503, "tool-revoke-unavailable", "Tool revocation is unavailable.");
          invoke = () => desk.revokeTool!(missionId, id, digest, who);
        } else if (root.action === "recover-account") {
          strictRecord(value, ["action", "missionId", "engagementId", "operator", "confirm"], "account cleanup recovery");
          const who = operator(root.operator);
          if (!desk.recoverAccount) return failure(503, "account-recovery-unavailable", "Account cleanup recovery is unavailable.");
          invoke = () => desk.recoverAccount!(missionId, id, who);
        } else if (root.action === "revoke-account") {
          strictRecord(value, ["action", "missionId", "engagementId", "grantDigest", "operator", "confirm"], "account grant revocation");
          const digest = engagementHash(root.grantDigest, "account grant digest"), who = operator(root.operator);
          if (!desk.revokeAccount) return failure(503, "account-revoke-unavailable", "Account revocation is unavailable.");
          invoke = () => desk.revokeAccount!(missionId, id, digest, who);
        } else if (root.action === "remediate") {
          strictRecord(value, ["action", "missionId", "engagementId", "reportDigest", "owner", "mitigation", "dueDate", "operator", "confirm"], "remediation");
          const digest = engagementHash(root.reportDigest, "report digest"), who = operator(root.operator);
          const owner = engagementText(root.owner, "remediation owner", 256), mitigation = engagementText(root.mitigation, "remediation description", 2048);
          const dueDate = root.dueDate === undefined ? undefined : engagementText(root.dueDate, "due date", 10);
          if (dueDate !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) throw new Error("Invalid due date.");
          if (!desk.recordRemediation) return failure(503, "remediation-unavailable", "Remediation recording is unavailable.");
          invoke = () => desk.recordRemediation!(missionId, id, digest, owner, mitigation, who, dueDate);
        } else if (root.action === "retest") {
          strictRecord(value, ["action", "missionId", "engagementId", "remediationId", "operator", "automation", "variant", "confirm"], "retest creation");
          const remediationId = engagementId(root.remediationId, "remediation ID"), who = operator(root.operator), automation = root.automation;
          if (automation !== undefined && automation !== "action" && automation !== "phase") throw new Error("Choose an automation level.");
          const variant = root.variant;
          if (variant !== undefined && variant !== "initial" && variant !== "remediated") throw new Error("Choose a reviewed synthetic fixture.");
          if (!desk.createRetest) return failure(503, "retest-unavailable", "Retest creation is unavailable.");
          invoke = () => desk.createRetest!(missionId, id, remediationId, who, automation, variant);
        } else if (root.action === "review-report") {
          strictRecord(value, ["action", "missionId", "engagementId", "reportDigest", "operator", "confirm"], "web report review");
          const digest = engagementHash(root.reportDigest, "report digest"), who = operator(root.operator);
          if (!desk.reviewReport) return failure(503, "review-unavailable", "Web report review is unavailable.");
          invoke = () => desk.reviewReport!(missionId, id, digest, who);
        } else if (root.action === "verify-field-report") {
          strictRecord(value, ["action", "missionId", "engagementId", "reportDigest", "operator", "confirm"], "field report totals verification");
          const digest = engagementHash(root.reportDigest, "report digest"), who = operator(root.operator);
          if (!desk.verifyFieldReport) return failure(503, "field-verification-unavailable", "Field report verification is unavailable.");
          invoke = () => desk.verifyFieldReport!(missionId, id, digest, who, request.signal);
        } else if (root.action === "pause" || root.action === "resume" || root.action === "stop") {
          strictRecord(value, ["action", "missionId", "engagementId", "operator", "confirm"], "engagement control");
          const operation = root.action;
          const who = operator(root.operator);
          invoke = () => desk.control(missionId, id, operation, who);
        } else throw new Error("Unsupported engagement action.");
        if (!hasMission(missionId)) return failure(404, "mission-not-found", "Select a persisted mission.");
      }
    }
  } catch {
    return failure(400, "invalid-engagement-request", "Use the exact action schema, dedicated mission scope and explicit confirmation. Worker images must be immutable SHA-256 pins.");
  }

  try {
    return success(await invoke());
  } catch {
    return failure(409, "engagement-operation-unconfirmed", "The engagement operation could not be confirmed. Refresh the persisted status before trying again.");
  }
}
