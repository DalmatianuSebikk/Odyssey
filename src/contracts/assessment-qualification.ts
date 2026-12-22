import { engagementHash, engagementId, engagementInteger, engagementTime, strictRecord } from "./engagement.ts";
import { profileGovernance, type ProfileGovernanceKind } from "./assessment-profile.ts";
import type { IsoTimestamp, Sha256Digest } from "./types.ts";

export const ASSESSMENT_QUALIFICATION_METHOD = "offline-control-evidence-v1" as const;
export const MAX_QUALIFICATION_ARTIFACTS = 32;
export const MAX_QUALIFICATION_BYTES = 16 * 1024 * 1024;

/** A candidate scope for review. These identifiers deliberately carry no network address or file path. */
export interface AssessmentQualificationScope {
  readonly schemaVersion: "assessment-qualification-scope-v1";
  readonly qualificationId: string;
  readonly operatorIdentity: string;
  readonly ownerIdentity: string;
  readonly stopContactIdentity: string;
  readonly environment: "authorized-lab" | "authorized-staging" | "authorized-production";
  readonly kind: ProfileGovernanceKind;
  readonly objectiveId: string;
  readonly method: typeof ASSESSMENT_QUALIFICATION_METHOD;
  readonly authorization: {
    readonly referenceId: string;
    readonly documentDigest: Sha256Digest;
    readonly approvedBy: string;
    readonly validFrom: IsoTimestamp;
    readonly validUntil: IsoTimestamp;
  };
  readonly assetIds: readonly string[];
  readonly excludedAssetIds: readonly string[];
  readonly artifacts: readonly {
    readonly artifactId: string;
    readonly assetId: string;
    readonly contentHash: Sha256Digest;
    readonly byteLength: number;
    readonly kind: "control-telemetry";
    readonly labSpecDigest?: Sha256Digest;
  }[];
  readonly dataHandling: {
    readonly classification: "declared-sanitized" | "controlled-synthetic";
    readonly providerDelivery: "none" | "minimized-local-reviewed";
    readonly acquisition?: "owned-lab-read-only";
    readonly retainUntil: IsoTimestamp;
  };
  readonly limits: { readonly artifacts: number; readonly bytes: number };
}

function assetIds(value: unknown, minimum: number, label: string): string[] {
  if (!Array.isArray(value) || value.length < minimum || value.length > MAX_QUALIFICATION_ARTIFACTS) throw new Error(`Invalid ${label}.`);
  const ids = value.map(id => engagementId(id, label));
  if (new Set(ids).size !== ids.length) throw new Error(`Duplicate ${label}.`);
  return ids;
}

export function parseAssessmentQualificationScope(input: unknown): AssessmentQualificationScope {
  const r = strictRecord(input, ["schemaVersion", "qualificationId", "operatorIdentity", "ownerIdentity", "stopContactIdentity", "environment", "method",
    "kind", "objectiveId", "authorization", "assetIds", "excludedAssetIds", "artifacts", "dataHandling", "limits"], "assessment qualification scope");
  if (r.schemaVersion !== "assessment-qualification-scope-v1" || r.method !== ASSESSMENT_QUALIFICATION_METHOD) throw new Error("Unqualified assessment method or scope version.");
  const kind = engagementId(r.kind, "assessment governance") as ProfileGovernanceKind;
  if (!profileGovernance("control-evidence-v1").acceptedKinds.includes(kind)) throw new Error("Governance is outside the candidate control-evidence method.");
  if (r.environment !== "authorized-lab" && r.environment !== "authorized-staging" && r.environment !== "authorized-production") throw new Error("Unsupported candidate environment.");
  const auth = strictRecord(r.authorization, ["referenceId", "documentDigest", "approvedBy", "validFrom", "validUntil"], "authorization");
  const authorization = { referenceId: engagementId(auth.referenceId, "authorization reference"), documentDigest: engagementHash(auth.documentDigest, "authorization document digest"),
    approvedBy: engagementId(auth.approvedBy, "authorization approver"), validFrom: engagementTime(auth.validFrom, "authorization start"), validUntil: engagementTime(auth.validUntil, "authorization expiry") };
  if (authorization.validFrom >= authorization.validUntil) throw new Error("Authorization window must be nonempty.");
  const included = assetIds(r.assetIds, 1, "included asset ID"), excluded = assetIds(r.excludedAssetIds, 0, "excluded asset ID");
  if (included.some(id => excluded.includes(id))) throw new Error("Included and excluded assets overlap.");
  const handling = strictRecord(r.dataHandling, ["classification", "providerDelivery", "retainUntil", "acquisition"], "data handling");
  if (handling.classification !== "declared-sanitized" && handling.classification !== "controlled-synthetic") throw new Error("Unsupported evidence classification.");
  if (handling.providerDelivery !== "none" && handling.providerDelivery !== "minimized-local-reviewed") throw new Error("Unsupported model delivery declaration.");
  if (r.environment !== "authorized-lab" && (handling.classification === "controlled-synthetic" || handling.providerDelivery !== "none" || handling.acquisition !== undefined)) throw new Error("The local model and owned acquisition profiles require an authorized lab.");
  if (handling.acquisition !== undefined && (handling.acquisition !== "owned-lab-read-only" || handling.classification !== "controlled-synthetic")) throw new Error("Owned lab acquisition requires controlled synthetic telemetry.");
  const retainUntil = engagementTime(handling.retainUntil, "retention expiry");
  if (retainUntil <= authorization.validFrom) throw new Error("Retention must extend beyond the authorization start.");
  const budget = strictRecord(r.limits, ["artifacts", "bytes"], "qualification limits");
  const limits = { artifacts: engagementInteger(budget.artifacts, MAX_QUALIFICATION_ARTIFACTS, "artifact count limit"), bytes: engagementInteger(budget.bytes, MAX_QUALIFICATION_BYTES, "artifact byte limit") };
  if (!Array.isArray(r.artifacts) || r.artifacts.length === 0 || r.artifacts.length > limits.artifacts) throw new Error("Artifact count exceeds the approved envelope or is empty.");
  const artifacts = r.artifacts.map(item => {
    const artifact = strictRecord(item, ["artifactId", "assetId", "contentHash", "byteLength", "kind", "labSpecDigest"], "artifact pin");
    const assetId = engagementId(artifact.assetId, "artifact asset");
    if (!included.includes(assetId) || artifact.kind !== "control-telemetry") throw new Error("Artifact falls outside the approved assets or candidate method.");
    if ((handling.acquisition === "owned-lab-read-only") !== (artifact.labSpecDigest !== undefined)) throw new Error("The owned lab acquisition requires an exact lab specification pin.");
    return { artifactId: engagementId(artifact.artifactId, "artifact ID"), assetId, contentHash: engagementHash(artifact.contentHash, "artifact content hash"),
      byteLength: engagementInteger(artifact.byteLength, limits.bytes, "artifact bytes"), kind: "control-telemetry" as const, ...(artifact.labSpecDigest !== undefined ? { labSpecDigest: engagementHash(artifact.labSpecDigest, "lab specification digest") } : {}) };
  });
  if (new Set(artifacts.map(artifact => artifact.artifactId)).size !== artifacts.length) throw new Error("Duplicate artifact ID.");
  if (artifacts.reduce((sum, artifact) => sum + artifact.byteLength, 0) > limits.bytes) throw new Error("Artifact bytes exceed the approved envelope.");
  return { schemaVersion: "assessment-qualification-scope-v1", qualificationId: engagementId(r.qualificationId, "qualification ID"),
    operatorIdentity: engagementId(r.operatorIdentity, "operator identity"), ownerIdentity: engagementId(r.ownerIdentity, "asset owner"),
    stopContactIdentity: engagementId(r.stopContactIdentity, "stop contact"), environment: r.environment, kind, objectiveId: engagementId(r.objectiveId, "assessment objective ID"), method: ASSESSMENT_QUALIFICATION_METHOD,
    authorization, assetIds: included, excludedAssetIds: excluded, artifacts, dataHandling: { classification: handling.classification, providerDelivery: handling.providerDelivery, retainUntil, ...(handling.acquisition !== undefined ? { acquisition: "owned-lab-read-only" as const } : {}) }, limits };
}

export interface AssessmentQualificationReceipt {
  readonly schemaVersion: "assessment-qualification-receipt-v1";
  readonly scope: AssessmentQualificationScope;
  readonly scopeDigest: Sha256Digest;
  readonly recordedAt: IsoTimestamp;
  readonly recordedBy: string;
  readonly executionAuthorized: false;
  readonly authorizationVerification: "operator-declaration";
  readonly receiptDigest: Sha256Digest;
}

export interface AssessmentQualificationRevocation {
  readonly schemaVersion: "assessment-qualification-revocation-v1";
  readonly qualificationId: string;
  readonly receiptDigest: Sha256Digest;
  readonly revokedAt: IsoTimestamp;
  readonly revokedBy: string;
  readonly digest: Sha256Digest;
}
