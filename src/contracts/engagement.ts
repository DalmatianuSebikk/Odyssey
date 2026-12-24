import { parseAssessmentAccountGrant, type AssessmentAccountGrant } from "./assessment-session.ts";
import { CONTROL_EVIDENCE_DIGEST, isAssessmentProfile, profileGovernance, type AssessmentProfile } from "./assessment-profile.ts";
import type { MissionFamily } from "./reasoning.ts";
import { hashCanonicalValue } from "./canonical.ts";
import { FIELD_WEB_PYTHON_CAPABILITIES, fieldScopeEntries, parseFieldWebScope, type FieldWebScope } from "./field-web.ts";
import { WEB_OPERATIONS, isWebOperation, resolveWebResource } from "./web-scope.ts";
import type { IsoTimestamp, MissionId, RunId, Sha256Digest } from "./types.ts";

export const LAB_CAPABILITIES = ["fixture.fetch", "script.create", "script.revise", "workspace.list", "workspace.read", "python.run", "command.run", "mcp.invoke", "account.read", "control.inspect", "cognition.hypothesize", "cognition.verify", "cognition.replan", ...WEB_OPERATIONS, "shell.run"] as const;
export type LabCapability = typeof LAB_CAPABILITIES[number];
export type EngagementProfile = "laboratory-fixture" | "laboratory-python" | "laboratory-web" | "laboratory-terminal" | "field-web";
export const isWebLaboratory = (profile: EngagementProfile) => profile === "laboratory-web" || profile === "laboratory-terminal";
/** Live targets: read-only web operations inside an operator-approved scope (ENG-15). */
export const isFieldWeb = (profile: EngagementProfile) => profile === "field-web";

export interface FixturePin {
  readonly fixtureId: string;
  readonly contentHash: Sha256Digest;
}

export interface EngagementRevision {
  readonly schemaVersion: "engagement-v1";
  readonly missionId: MissionId;
  readonly engagementId: string;
  readonly revision: number;
  readonly previousDigest: Sha256Digest | null;
  readonly digest: Sha256Digest;
  readonly recordedAt: IsoTimestamp;
  readonly operatorIdentity: string;
  readonly kind: "penetration-testing" | "red-teaming" | "bug-bounty" | "blue-teaming" | "purple-teaming";
  readonly objective: string;
  readonly authorization: { readonly reference: string; readonly validFrom: IsoTimestamp; readonly validUntil: IsoTimestamp };
  readonly profile: EngagementProfile;
  /** Approved target scope; required and valid only for the field web profile. */
  readonly fieldScope?: FieldWebScope;
  readonly fixtures: readonly FixturePin[];
  readonly allowedCapabilities: readonly LabCapability[];
  readonly automation: "action" | "phase";
  readonly limits: { readonly actions: number; readonly bytes: number; readonly steps: number; readonly wallMs: number };
  /** Where model reasoning sends target-derived data: never beyond this machine, or to the HAL provider the
   * operator configured (ADR 0085; field web only, with no local model). Originals always stay local. */
  readonly providerData: "local-only" | "configured-provider";
  readonly workerEnvironmentDigest?: Sha256Digest;
  /** The operator requires one isolated Python analysis before a field survey can finish. */
  readonly requiredAnalysis?: boolean;
  readonly toolManifestDigest?: Sha256Digest;
  readonly mcpManifestDigest?: Sha256Digest;
  readonly mcpRoleGrants?: { readonly hal: "invoke-and-read"; readonly sal: "review" | "none" };
  readonly cognitiveMode?: "operational-v1";
  readonly assessmentProfile?: AssessmentProfile;
  readonly profileRoleGrants?: { readonly hal: "read"; readonly sal: "review" | "none" };
  readonly accountGrant?: AssessmentAccountGrant;
  readonly controlArtifactDigest?: Sha256Digest;
  readonly retestOf?: { readonly remediationId: string; readonly parentRunId: RunId; readonly reportDigest: Sha256Digest };
  readonly localModel?: string;
  readonly localReviewer?: string;
}

/** Bug bounty uses the existing penetration-testing reasoning family. Legacy profiles keep their original family. */
export function engagementMissionFamily(engagement: Pick<EngagementRevision, "assessmentProfile" | "kind">): MissionFamily {
  return !engagement.assessmentProfile || engagement.kind === "bug-bounty" ? "penetration-testing" : engagement.kind;
}

export interface AssessmentPhase {
  readonly phaseId: string;
  readonly objective: string;
  readonly fixtureIds: readonly string[];
  readonly capabilities: readonly LabCapability[];
  readonly maxActions: number;
}

export interface AssessmentPlanRevision {
  readonly schemaVersion: "assessment-plan-v1";
  readonly missionId: MissionId;
  readonly engagementId: string;
  readonly engagementDigest: Sha256Digest;
  readonly planId: string;
  readonly revision: number;
  readonly previousDigest: Sha256Digest | null;
  readonly digest: Sha256Digest;
  readonly recordedAt: IsoTimestamp;
  readonly phases: readonly AssessmentPhase[];
}

export function strictRecord(value: unknown, keys: readonly string[], label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value) ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new Error(`${label} must be a plain object.`);
  }
  const record = value as Record<string, unknown>;
  if (Object.keys(record).some(key => !keys.includes(key))) throw new Error(`${label} contains unknown fields.`);
  return record;
}

export function engagementId(value: unknown, label: string): string {
  if (typeof value !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(value)) {
    throw new Error(`Invalid ${label}.`);
  }
  return value;
}

export function engagementText(value: unknown, label: string, maximum = 4096): string {
  if (typeof value !== "string" || !value.trim() || new TextEncoder().encode(value).length > maximum || value.includes("\u0000")) {
    throw new Error(`Invalid ${label}.`);
  }
  return value;
}

export function engagementHash(value: unknown, label: string): Sha256Digest {
  if (typeof value !== "string" || !/^sha256:[0-9a-f]{64}$/.test(value)) throw new Error(`Invalid ${label}.`);
  return value as Sha256Digest;
}

export function engagementInteger(value: unknown, max: number, label: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new Error(`Invalid ${label}.`);
  }
  return value;
}

export function engagementTime(value: unknown, label: string): IsoTimestamp {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) {
    throw new Error(`Invalid ${label} timestamp.`);
  }
  return value;
}

function oneOf<T extends string>(value: unknown, choices: readonly T[], label: string): T {
  if (typeof value !== "string" || !choices.includes(value as T)) throw new Error(`Unsupported ${label}.`);
  return value as T;
}

function uniqueList<T>(value: unknown, parse: (item: unknown) => T, key: (item: T) => string, label: string): T[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 64) throw new Error(`Invalid ${label}.`);
  const result = value.map(parse);
  if (new Set(result.map(key)).size !== result.length) throw new Error(`Duplicate ${label}.`);
  return result;
}

function predecessor(revision: number, value: unknown): Sha256Digest | null {
  if (revision === 1 && value === null) return null;
  if (revision > 1) return engagementHash(value, "previous revision digest");
  throw new Error("Initial revision requires null predecessor.");
}

function pin<T extends object>(body: T, supplied: unknown): T & { digest: Sha256Digest } {
  const digest = hashCanonicalValue(body);
  if (supplied !== undefined && supplied !== digest) throw new Error("Revision digest mismatch.");
  return { ...body, digest };
}

export function parseEngagementRevision(input: unknown): EngagementRevision {
  const r = strictRecord(input, ["schemaVersion", "missionId", "engagementId", "revision", "previousDigest",
    "digest", "recordedAt", "operatorIdentity", "kind", "objective", "authorization", "profile",
    "fixtures", "allowedCapabilities", "automation", "limits", "providerData", "workerEnvironmentDigest", "toolManifestDigest", "mcpManifestDigest", "mcpRoleGrants", "cognitiveMode", "assessmentProfile", "profileRoleGrants", "accountGrant", "controlArtifactDigest", "retestOf", "localModel", "localReviewer", "fieldScope", "requiredAnalysis"], "engagement");
  const schemaVersion = oneOf(r.schemaVersion, ["engagement-v1"], "engagement schema");
  const profile = oneOf(r.profile, ["laboratory-fixture", "laboratory-python", "laboratory-web", "laboratory-terminal", "field-web"], "engagement profile");
  const revision = engagementInteger(r.revision, Number.MAX_SAFE_INTEGER, "revision");
  const a = strictRecord(r.authorization, ["reference", "validFrom", "validUntil"], "authorization");
  const validFrom = engagementTime(a.validFrom, "authorization start");
  const validUntil = engagementTime(a.validUntil, "authorization expiry");
  if (validFrom >= validUntil) throw new Error("Authorization window must be nonempty.");
  const l = strictRecord(r.limits, ["actions", "bytes", "steps", "wallMs"], "engagement limits");
  const capabilities = uniqueList(r.allowedCapabilities, item => oneOf(item, LAB_CAPABILITIES, "capability"), item => item, "capabilities");
  const workerEnvironmentDigest = r.workerEnvironmentDigest === undefined ? undefined : engagementHash(r.workerEnvironmentDigest, "worker environment");
  if (capabilities.includes("python.run") && (!workerEnvironmentDigest || profile === "laboratory-fixture")) {
    throw new Error("Python execution requires a pinned qualified worker environment.");
  }
  if (workerEnvironmentDigest && !capabilities.includes("python.run")) throw new Error("Unused worker environment pin.");
  if (profile === "laboratory-fixture" && capabilities.some(c => c !== "fixture.fetch")) {
    throw new Error("Fixture profile permits fixture acquisition only.");
  }
  const fixtures = uniqueList(r.fixtures, item => {
    const f = strictRecord(item, ["fixtureId", "contentHash"], "fixture pin");
    return { fixtureId: engagementId(f.fixtureId, "fixture ID"), contentHash: engagementHash(f.contentHash, "fixture hash") };
  }, item => item.fixtureId, "fixtures");
  const fieldScope = r.fieldScope === undefined ? undefined : parseFieldWebScope(r.fieldScope);
  if (isFieldWeb(profile) !== Boolean(fieldScope)) throw new Error("A field web scope is required by, and valid only for, the field web profile.");
  if (fieldScope) {
    const entries = fieldScopeEntries(fieldScope);
    // The reasoner is named: an installed local model keeps target data on this machine, otherwise the
    // configured HAL provider receives derived, redacted observations (ADR 0085).
    // Isolated Python analysis is an all-or-nothing addition; the worker pin above is part of the approved scope.
    const analysis = FIELD_WEB_PYTHON_CAPABILITIES.filter(cap => capabilities.includes(cap)).length;
    // A survey may also admit `shell.run`: one shell line inside the worker pinned above (ADR 0093).
    const shell = capabilities.includes("shell.run");
    if (shell && (!workerEnvironmentDigest || analysis !== FIELD_WEB_PYTHON_CAPABILITIES.length))
      throw new Error("Shell execution requires a field survey with a pinned qualified worker.");
    if (!capabilities.includes("web.fetch") || (analysis !== 0 && analysis !== FIELD_WEB_PYTHON_CAPABILITIES.length) ||
        capabilities.some(cap => cap !== "web.fetch" && cap !== "web.inspect" && !(shell && cap === "shell.run") &&
          !FIELD_WEB_PYTHON_CAPABILITIES.some(offered => offered === cap)) ||
        fixtures.length !== entries.length || !fixtures.every((fixture, index) => fixture.fixtureId === entries[index]!.fixtureId && fixture.contentHash === entries[index]!.contentHash))
      throw new Error("Field web requires read-only web capabilities and scope entries pinned to the declared origins.");
  } else if (isWebLaboratory(profile)) {
    if (!workerEnvironmentDigest || !capabilities.includes("python.run") || !capabilities.includes("web.fetch") || capabilities.includes("fixture.fetch") ||
        !fixtures.every(f => { const resource = resolveWebResource(f.fixtureId, f.contentHash); return resource && capabilities.includes(resource.capabilityId); }) ||
        !fixtures.some(f => f.fixtureId === "web-root")) throw new Error("Web laboratory requires registered resource grants and a qualified Python worker.");
  } else if (capabilities.some(isWebOperation)) throw new Error("Web operations require the owned web laboratory or the field web profile.");
  if (r.requiredAnalysis !== undefined && typeof r.requiredAnalysis !== "boolean") throw new Error("Engagement revision contains an invalid requiredAnalysis.");
  if (r.requiredAnalysis === true && (!isFieldWeb(profile) || !workerEnvironmentDigest || !capabilities.includes("python.run"))) throw new Error("Required analysis needs isolated Python pinned to the engagement.");
  const toolManifestDigest = r.toolManifestDigest === undefined ? undefined : engagementHash(r.toolManifestDigest, "tool manifest");
  if ((profile === "laboratory-terminal") !== Boolean(toolManifestDigest) || (profile === "laboratory-terminal") !== capabilities.includes("command.run") ||
      (profile === "laboratory-terminal" && (fixtures.length !== 3 || !capabilities.includes("script.create")))) throw new Error("Terminal profile requires all three registered resources and an exact reviewed command pin.");
  const cognitiveCapabilities = ["cognition.hypothesize", "cognition.verify", "cognition.replan"] as const;
  const cognitiveMode = r.cognitiveMode === undefined ? undefined : oneOf(r.cognitiveMode, ["operational-v1"], "cognitive mode");
  if (cognitiveMode ? profile !== "laboratory-terminal" || !cognitiveCapabilities.every(cap => capabilities.includes(cap)) :
      cognitiveCapabilities.some(cap => capabilities.includes(cap))) throw new Error("Operational cognition requires the approved terminal profile and explicit cognitive capabilities.");
  const mcpManifestDigest = r.mcpManifestDigest === undefined ? undefined : engagementHash(r.mcpManifestDigest, "assessment MCP manifest");
  const mcpRoleGrants = r.mcpRoleGrants === undefined ? undefined : strictRecord(r.mcpRoleGrants, ["hal", "sal"], "MCP role grants");
  if (Boolean(mcpManifestDigest) !== capabilities.includes("mcp.invoke") || Boolean(mcpManifestDigest) !== Boolean(mcpRoleGrants) ||
      (mcpManifestDigest && (!cognitiveMode || mcpRoleGrants?.hal !== "invoke-and-read" ||
        (mcpRoleGrants.sal !== "none" && mcpRoleGrants.sal !== "review") || (mcpRoleGrants.sal === "review" && !r.localReviewer))))
    throw new Error("Operational MCP requires explicit cognitive laboratory and separate role grants.");
  const assessmentProfile = r.assessmentProfile === undefined ? undefined : r.assessmentProfile;
  if (assessmentProfile !== undefined && (!isAssessmentProfile(assessmentProfile) || !cognitiveMode || !mcpManifestDigest)) throw new Error("Qualified assessment profiles require the reviewed cognitive MCP laboratory.");
  const profileRoleGrants = r.profileRoleGrants === undefined ? undefined : strictRecord(r.profileRoleGrants, ["hal", "sal"], "assessment profile role grants");
  if (Boolean(assessmentProfile) !== Boolean(profileRoleGrants) || (profileRoleGrants && (profileRoleGrants.hal !== "read" ||
      (profileRoleGrants.sal !== "none" && profileRoleGrants.sal !== "review") || (profileRoleGrants.sal === "review" && !r.localReviewer)))) throw new Error("Qualified profile results require exact separate model role grants.");
  const kind = oneOf(r.kind, ["penetration-testing", "red-teaming", "bug-bounty", "blue-teaming", "purple-teaming"], "engagement kind");
  if (assessmentProfile ? !(profileGovernance(assessmentProfile).acceptedKinds as readonly string[]).includes(kind) : kind === "blue-teaming" || kind === "purple-teaming")
    throw new Error("The requested governance kind has no qualified assessment profile.");
  const accountGrant = r.accountGrant === undefined ? undefined : parseAssessmentAccountGrant(r.accountGrant);
  const controlArtifactDigest = r.controlArtifactDigest === undefined ? undefined : engagementHash(r.controlArtifactDigest, "control artifact digest");
  if ((assessmentProfile === "account-context-v1") !== capabilities.includes("account.read") ||
      (assessmentProfile === "account-context-v1") !== Boolean(accountGrant) ||
      (accountGrant && (accountGrant.validFrom < validFrom || accountGrant.validUntil > validUntil))) throw new Error("Account-context assessment requires an exact bounded account grant.");
  if ((assessmentProfile === "control-evidence-v1") !== capabilities.includes("control.inspect") ||
      (assessmentProfile === "control-evidence-v1") !== Boolean(controlArtifactDigest) ||
      (controlArtifactDigest && controlArtifactDigest !== CONTROL_EVIDENCE_DIGEST)) throw new Error("Control-evidence assessment requires the exact reviewed artifact pin.");
  const rawRetest = r.retestOf === undefined ? undefined : strictRecord(r.retestOf, ["remediationId", "parentRunId", "reportDigest"], "retest link");
  const retestOf = rawRetest ? { remediationId: engagementId(rawRetest.remediationId, "remediation ID"), parentRunId: engagementId(rawRetest.parentRunId, "original run"), reportDigest: engagementHash(rawRetest.reportDigest, "original report digest") } : undefined;
  if ((retestOf && assessmentProfile !== "account-context-v1") || (accountGrant?.variant === "remediated" && !retestOf)) throw new Error("A changed account fixture requires an authorized linked retest.");
  if (r.localReviewer !== undefined && !isWebLaboratory(profile)) throw new Error("An independent local reviewer is available only in a web laboratory profile.");
  const providerData = oneOf(r.providerData, ["local-only", "configured-provider"], "provider data policy");
  if (providerData === "configured-provider" ? !isFieldWeb(profile) || r.localModel !== undefined :
    isFieldWeb(profile) && r.localModel === undefined)
    throw new Error("A field web revision names either an installed local model or the configured HAL provider as its reasoner; other profiles keep data local.");
  return pin({
    schemaVersion, missionId: engagementId(r.missionId, "mission ID"),
    engagementId: engagementId(r.engagementId, "engagement ID"), revision,
    previousDigest: predecessor(revision, r.previousDigest), recordedAt: engagementTime(r.recordedAt, "recorded at"),
    operatorIdentity: engagementText(r.operatorIdentity, "operator identity", 256),
    kind,
    objective: engagementText(r.objective, "objective"),
    authorization: { reference: engagementText(a.reference, "authorization reference"), validFrom, validUntil },
    profile, ...(fieldScope ? { fieldScope } : {}), fixtures, allowedCapabilities: capabilities, automation: oneOf(r.automation, ["action", "phase"], "automation"),
    // A started survey's budget is a thousand actions and steps over twelve hours (ADR 0091).
    limits: { actions: engagementInteger(l.actions, 1000, "action limit"), bytes: engagementInteger(l.bytes, 1024 * 1024 * 1024, "byte limit"),
      steps: engagementInteger(l.steps, 1000, "step limit"), wallMs: engagementInteger(l.wallMs, 43_200_000, "wall limit") },
    providerData,
    ...(workerEnvironmentDigest ? { workerEnvironmentDigest } : {}),
    ...(r.requiredAnalysis ? { requiredAnalysis: true } : {}),
    ...(toolManifestDigest ? { toolManifestDigest } : {}),
    ...(cognitiveMode ? { cognitiveMode } : {}),
    ...(mcpManifestDigest ? { mcpManifestDigest, mcpRoleGrants: { hal: "invoke-and-read" as const, sal: mcpRoleGrants!.sal as "review" | "none" } } : {}),
    ...(assessmentProfile ? { assessmentProfile, profileRoleGrants: { hal: "read" as const, sal: profileRoleGrants!.sal as "review" | "none" } } : {}),
    ...(accountGrant ? { accountGrant } : {}),
    ...(controlArtifactDigest ? { controlArtifactDigest } : {}),
    ...(retestOf ? { retestOf } : {}),
    ...(r.localModel !== undefined ? { localModel: engagementText(r.localModel, "local model", 200) } : {}),
    ...(r.localReviewer !== undefined ? { localReviewer: engagementText(r.localReviewer, "local reviewer", 200) } : {}),
  } satisfies Omit<EngagementRevision, "digest">, r.digest);
}

export function parseAssessmentPlan(input: unknown): AssessmentPlanRevision {
  const r = strictRecord(input, ["schemaVersion", "missionId", "engagementId", "engagementDigest",
    "planId", "revision", "previousDigest", "digest", "recordedAt", "phases"], "assessment plan");
  const revision = engagementInteger(r.revision, Number.MAX_SAFE_INTEGER, "plan revision");
  return pin({
    schemaVersion: oneOf(r.schemaVersion, ["assessment-plan-v1"], "plan schema"),
    missionId: engagementId(r.missionId, "mission ID"), engagementId: engagementId(r.engagementId, "engagement ID"),
    engagementDigest: engagementHash(r.engagementDigest, "engagement digest"),
    planId: engagementId(r.planId, "plan ID"), revision, previousDigest: predecessor(revision, r.previousDigest),
    recordedAt: engagementTime(r.recordedAt, "recorded at"),
    phases: uniqueList(r.phases, item => {
      const ph = strictRecord(item, ["phaseId", "objective", "fixtureIds", "capabilities", "maxActions"], "phase");
      return {
        phaseId: engagementId(ph.phaseId, "phase ID"), objective: engagementText(ph.objective, "phase objective"),
        fixtureIds: uniqueList(ph.fixtureIds, id => engagementId(id, "fixture ID"), id => id, "phase fixture IDs"),
        capabilities: uniqueList(ph.capabilities, c => oneOf(c, LAB_CAPABILITIES, "capability"), c => c, "phase capabilities"),
        // A phase may charge as many actions as the engagement itself allows (ADR 0091).
        maxActions: engagementInteger(ph.maxActions, 1000, "phase action limit"),
      };
    }, phase => phase.phaseId, "phases"),
  } satisfies Omit<AssessmentPlanRevision, "digest">, r.digest);
}

export function assertPlanWithinEngagement(plan: AssessmentPlanRevision, engagement: EngagementRevision): void {
  if (plan.missionId !== engagement.missionId || plan.engagementId !== engagement.engagementId ||
      plan.engagementDigest !== engagement.digest) throw new Error("Plan engagement pin mismatch.");
  const fixtures = new Set(engagement.fixtures.map(fixture => fixture.fixtureId));
  if (engagement.cognitiveMode && !["cognition.hypothesize", "cognition.verify", "cognition.replan"].every(cap => plan.phases[0]?.capabilities.includes(cap as LabCapability))) throw new Error("Operational cognition requires exact hypothesis, verification and replan grants.");
  if (engagement.profile === "laboratory-terminal" && (plan.phases.length !== 1 || plan.phases[0]!.fixtureIds.length !== fixtures.size ||
      !engagement.allowedCapabilities.filter(cap => isWebOperation(cap) || cap === "command.run" || cap === "mcp.invoke" || cap === "account.read" || cap === "control.inspect" || cap === "python.run" || cap === "script.create").every(cap => plan.phases[0]!.capabilities.includes(cap)))) throw new Error("Terminal plan requires the complete reviewed composition.");
  if (plan.phases.length > engagement.limits.steps ||
      plan.phases.reduce((count, phase) => count + phase.maxActions, 0) > engagement.limits.actions ||
      plan.phases.some(phase => phase.fixtureIds.some(id => !fixtures.has(id)) ||
        phase.capabilities.some(cap => !engagement.allowedCapabilities.includes(cap)))) {
    throw new Error("Plan exceeds engagement authorization.");
  }
}
