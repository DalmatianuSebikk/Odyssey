import { assessmentActionDigest, type AssessmentAction } from "../contracts/assessment-action.ts";
import { isFieldWebParameters, resolveFieldWebTarget } from "../contracts/field-web.ts";
import { isWebLaboratory, assertPlanWithinEngagement, type AssessmentPlanRevision, type EngagementRevision } from "../contracts/engagement.ts";
import { isWebOperation, resolveWebResource } from "../contracts/web-scope.ts";
import type { IsoTimestamp } from "../contracts/types.ts";
import type { CapabilityDecision, ChandraSupervisor } from "./supervisor.ts";
import { SHELL_IMPLIED_CAPABILITIES } from "./policy.ts";

export function authorizeAssessmentAction(input: {
  readonly supervisor: ChandraSupervisor;
  readonly engagement: EngagementRevision;
  readonly plan: AssessmentPlanRevision;
  readonly action: AssessmentAction;
  readonly actor: { readonly role: AssessmentAction["actorRole"]; readonly id: string };
  readonly now: IsoTimestamp;
}): CapabilityDecision {
  const { supervisor, engagement, plan, action, actor, now } = input;
  const local = supervisor.authorizeCapability({
    missionId: engagement.missionId,
    runId: action.missionId === engagement.missionId ? action.runId : null,
    capability: isWebOperation(action.capabilityId) && isFieldWebParameters(action.parameters) ? "network.fetch"
      : action.capabilityId === "fixture.fetch" ? "fixture.read" : action.capabilityId === "python.run" || action.capabilityId === "command.run" || action.capabilityId === "shell.run" || action.capabilityId === "mcp.invoke" || action.capabilityId === "account.read" || action.capabilityId === "control.inspect" ? action.capabilityId : "web.lab.read", now,
  });
  const result = (allowed: boolean, reasonCode: string, reason: string): CapabilityDecision => ({
    allowed, reasonCode, reason, audit: {
      ...local.audit, action: "assessment:" + action.capabilityId, decision: allowed ? "allow" : "deny",
      reasonCode, reason, metadata: { actionDigest: assessmentActionDigest(action), engagementDigest: engagement.digest,
        planDigest: plan.digest },
    },
  });
  if (!local.allowed) return result(false, local.reasonCode, local.reason);
  if (supervisor.getPolicy().forbiddenCapabilities.includes(action.capabilityId)) {
    return result(false, "assessment-capability-forbidden", "The assessment operation is explicitly forbidden.");
  }
  try {
    assertPlanWithinEngagement(plan, engagement);
  } catch {
    return result(false, "assessment-plan-mismatch", "The assessment plan exceeds the engagement.");
  }
  if (action.missionId !== engagement.missionId || action.engagementDigest !== engagement.digest || action.planDigest !== plan.digest) {
    return result(false, "assessment-pin-mismatch", "The action does not match the authorized mission and revisions.");
  }
  if (actor.role !== action.actorRole || actor.id !== action.actorId || actor.role === "sal" ||
      (actor.role === "operator" && actor.id !== engagement.operatorIdentity)) {
    return result(false, "assessment-actor-denied", "The action lacks an applicable actor grant.");
  }
  if (now < engagement.authorization.validFrom || now >= engagement.authorization.validUntil) {
    return result(false, "assessment-expired", "The engagement authorization is outside its validity window.");
  }
  const phase = plan.phases.find(item => item.phaseId === action.phaseId);
  if (!phase?.capabilities.includes(action.capabilityId)) {
    return result(false, "assessment-action-outside-envelope", "The operation is outside the approved phase.");
  }
  if (action.capabilityId === "account.read") {
    const grant = engagement.accountGrant;
    if (actor.role !== "hal" || engagement.profileRoleGrants?.hal !== "read" || engagement.assessmentProfile !== "account-context-v1" || !grant ||
        action.parameters.grantDigest !== grant.digest || action.parameters.serviceId !== grant.serviceId || action.parameters.method !== grant.method ||
        now < grant.validFrom || now >= grant.validUntil) return result(false, "assessment-account-scope-denied", "The account operation lacks the exact active test-identity grant.");
  } else if (action.capabilityId === "control.inspect") {
    if (actor.role !== "hal" || engagement.profileRoleGrants?.hal !== "read" || engagement.assessmentProfile !== "control-evidence-v1" || action.parameters.contentHash !== engagement.controlArtifactDigest)
      return result(false, "assessment-control-pin-denied", "The control method lacks the exact approved artifact pin.");
  } else if (action.capabilityId === "mcp.invoke") {
    if (!engagement.cognitiveMode || actor.role !== "hal" || engagement.mcpRoleGrants?.hal !== "invoke-and-read" ||
        action.parameters.manifestDigest !== engagement.mcpManifestDigest || action.parameters.environmentDigest !== engagement.workerEnvironmentDigest)
      return result(false, "assessment-mcp-pin-or-role-denied", "The MCP invocation does not match the reviewed manifest, worker and HAL grant.");
  } else if (action.capabilityId === "command.run") {
    if (engagement.profile !== "laboratory-terminal" || action.parameters.manifestDigest !== engagement.toolManifestDigest || action.parameters.environmentDigest !== engagement.workerEnvironmentDigest)
      return result(false, "assessment-tool-pin-mismatch", "The command does not match the reviewed tool and worker.");
  } else if (action.capabilityId === "shell.run") {
    // A survey command is admitted as a whole: a shell line cannot be inspected, so the policy must
    // admit what a shell can do, and the command runs inside the survey's pinned worker (ADR 0093).
    if (engagement.profile !== "field-web" || actor.role !== "hal" || !engagement.workerEnvironmentDigest ||
        action.parameters.environmentDigest !== engagement.workerEnvironmentDigest)
      return result(false, "assessment-shell-pin-mismatch", "The command does not match the survey's pinned worker.");
    const withheld = SHELL_IMPLIED_CAPABILITIES.filter(cap => supervisor.getPolicy().forbiddenCapabilities.includes(cap));
    if (withheld.length > 0) return result(false, "assessment-shell-policy-denied", `This policy forbids ${withheld.join(", ")}; a shell command cannot be admitted selectively.`);
  } else if (action.capabilityId === "python.run") {
    if (engagement.profile === "laboratory-fixture" || !engagement.workerEnvironmentDigest ||
        action.parameters.environmentDigest !== engagement.workerEnvironmentDigest) {
      return result(false, "assessment-worker-pin-mismatch", "The run does not match the authorized laboratory worker.");
    }
  } else {
    const parameters = action.parameters;
    if (isWebOperation(action.capabilityId) && isFieldWebParameters(parameters)) {
      if (engagement.profile !== "field-web" || !engagement.fieldScope || !resolveFieldWebTarget(engagement.fieldScope, parameters, action.capabilityId)) {
        return result(false, "assessment-web-scope-denied", "The operation does not match the approved field web scope.");
      }
    } else if (isWebOperation(action.capabilityId) && (!isWebLaboratory(engagement.profile) || !resolveWebResource(parameters.fixtureId, parameters.contentHash, action.capabilityId))) {
      return result(false, "assessment-web-scope-denied", "The operation does not match the owned web resource scope.");
    }
    const fixture = engagement.fixtures.find(item => item.fixtureId === parameters.fixtureId);
    if (!phase.fixtureIds.includes(parameters.fixtureId) || !fixture || fixture.contentHash !== parameters.contentHash) {
    return result(false, "assessment-action-outside-envelope", "The action is outside the approved phase or fixture pins.");
    }
  }
  return result(true, "assessment-scope-authorized", "The action matches the engagement scope; a current approval and reservation are required.");
}
