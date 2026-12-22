import type { Database } from "bun:sqlite";
import { attestAssessmentQualification, revokeAssessmentQualification } from "../chandra/assessment-qualification.ts";
import type { AssessmentQualificationReceipt, AssessmentQualificationRevocation } from "../contracts/assessment-qualification.ts";
import { hashCanonicalValue } from "../contracts/canonical.ts";
import { engagementId, engagementTime, strictRecord } from "../contracts/engagement.ts";
import { strictJson } from "../extensions/defensive-import.ts";
import type { IsoTimestamp } from "../contracts/types.ts";

// A planning-only register, independent of missions, runs and executable grants.
// An older v7 launcher can ignore these additive metadata tables without
// changing an operational mission or interpreting the receipts as authorization.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS assessment_qualification_receipts (
  qualification_id TEXT PRIMARY KEY, receipt_digest TEXT NOT NULL UNIQUE,
  scope_digest TEXT NOT NULL, payload TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS assessment_qualification_revocations (
  qualification_id TEXT PRIMARY KEY REFERENCES assessment_qualification_receipts(qualification_id),
  digest TEXT NOT NULL UNIQUE, payload TEXT NOT NULL
);
`;

type ReceiptRow = { qualification_id: string; receipt_digest: string; scope_digest: string; payload: string };
type RevocationRow = { qualification_id: string; digest: string; payload: string };

export type AssessmentQualificationStatus = AssessmentQualificationReceipt & {
  readonly status: "recorded" | "expired" | "not-current" | "revoked";
  readonly revocation: AssessmentQualificationRevocation | null;
};

export class AssessmentQualificationLedger {
  constructor(private readonly db: Database) {
    db.transaction(() => db.exec(SCHEMA)).immediate();
  }

  private receipt(id: string): AssessmentQualificationReceipt | null {
    const row = this.db.query<ReceiptRow>("SELECT * FROM assessment_qualification_receipts WHERE qualification_id=?").get(id);
    if (!row) return null;
    const stored = strictRecord(strictJson(row.payload), ["schemaVersion", "scope", "scopeDigest", "recordedAt", "recordedBy", "executionAuthorized", "authorizationVerification", "receiptDigest"], "qualification receipt");
    // Reconstruct from the closed contract and original recording time. The
    // original digest and storage identity must match, even after expiry.
    const receipt = attestAssessmentQualification(stored.scope, stored.scopeDigest, stored.recordedBy, true, engagementTime(stored.recordedAt, "recording time"));
    if (hashCanonicalValue(stored) !== hashCanonicalValue(receipt) || row.receipt_digest !== receipt.receiptDigest ||
        row.scope_digest !== receipt.scopeDigest || row.qualification_id !== receipt.scope.qualificationId) throw new Error("Qualification receipt integrity mismatch.");
    return receipt;
  }

  private view(receipt: AssessmentQualificationReceipt, now: IsoTimestamp): AssessmentQualificationStatus {
    engagementTime(now, "qualification status time");
    const row = this.db.query<RevocationRow>("SELECT * FROM assessment_qualification_revocations WHERE qualification_id=?").get(receipt.scope.qualificationId);
    let revocation: AssessmentQualificationRevocation | null = null;
    if (row) {
      const stored = strictRecord(strictJson(row.payload), ["schemaVersion", "qualificationId", "receiptDigest", "revokedAt", "revokedBy", "digest"], "qualification revocation");
      revocation = revokeAssessmentQualification(receipt, stored.receiptDigest, stored.revokedBy, engagementTime(stored.revokedAt, "revocation time"));
      if (hashCanonicalValue(stored) !== hashCanonicalValue(revocation) || row.digest !== revocation.digest || row.qualification_id !== revocation.qualificationId) {
        throw new Error("Qualification revocation integrity mismatch.");
      }
    }
    const status = revocation ? "revoked" : now >= receipt.scope.authorization.validUntil || now >= receipt.scope.dataHandling.retainUntil ? "expired" :
      now < receipt.recordedAt ? "not-current" : "recorded";
    return { ...receipt, status, revocation };
  }

  record(input: unknown, digest: unknown, operator: unknown, confirmed: boolean, clock: () => IsoTimestamp): AssessmentQualificationStatus {
    return this.db.transaction(() => {
      const now = clock();
      const receipt = attestAssessmentQualification(input, digest, operator, confirmed, now);
      const existing = this.receipt(receipt.scope.qualificationId);
      if (existing) {
        const status = this.view(existing, now);
        if (existing.scopeDigest !== receipt.scopeDigest || status.status !== "recorded") throw new Error("Qualification ID is already recorded with a different or inactive scope.");
        return status;
      }
      this.db.run("INSERT INTO assessment_qualification_receipts VALUES(?,?,?,?)", receipt.scope.qualificationId, receipt.receiptDigest, receipt.scopeDigest, JSON.stringify(receipt));
      return this.view(receipt, now);
    }).immediate();
  }

  status(id: string, now: IsoTimestamp): AssessmentQualificationStatus {
    return this.db.transaction(() => {
      const receipt = this.receipt(engagementId(id, "qualification ID"));
      if (!receipt) throw new Error("Qualification receipt not found.");
      return this.view(receipt, now);
    })();
  }

  revoke(id: string, digest: unknown, operator: unknown, clock: () => IsoTimestamp): AssessmentQualificationStatus {
    return this.db.transaction(() => {
      const now = clock();
      const receipt = this.receipt(engagementId(id, "qualification ID"));
      if (!receipt) throw new Error("Qualification receipt not found.");
      const revocation = revokeAssessmentQualification(receipt, digest, operator, now);
      const status = this.view(receipt, now);
      if (!status.revocation) this.db.run("INSERT INTO assessment_qualification_revocations VALUES(?,?,?)", revocation.qualificationId, revocation.digest, JSON.stringify(revocation));
      return this.view(receipt, now);
    }).immediate();
  }
}
