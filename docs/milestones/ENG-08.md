# ENG-08 · Authorized environment preflight

**Status** · Planning preflight, local workstation controls and a separate operational admission for minimized control telemetry are implemented. Continue with [ENG-09–14](ENG-09.md) and the [qualification plan](../plans/2026-12-21-odyssey-real-world-qualification.md).

The host validates the declared scope, shows its exact canonical digest, and records the explicit operator attestation in the existing MONOLITH database. It derives current status from the receipt, time window, retention and exact revocation. The declared authorization reference/digest and identity need owner verification before operational admission. The preflight does not create an operational assessment. All returned objects contain `executionAuthorized: false`.

## Operator workflow

Prepare a local scope JSON file. The contract is `src/contracts/assessment-qualification.ts`. Replace illustrative values with the approved symbolic identifiers, actual SHA-256 pins, applicable dates and declared data-handling rules. The initial candidate method is `offline-control-evidence-v1`; its governance categories are penetration-testing, blue-teaming and purple-teaming. The artifact list contains declared control telemetry metadata, not content or paths. Choose a new qualification ID when scope changes.

```json
{
  "schemaVersion": "assessment-qualification-scope-v1",
  "qualificationId": "control-review-001",
  "operatorIdentity": "assessor-id",
  "ownerIdentity": "system-owner-id",
  "stopContactIdentity": "incident-contact-id",
  "environment": "authorized-staging",
  "kind": "blue-teaming",
  "objectiveId": "coverage-review",
  "method": "offline-control-evidence-v1",
  "authorization": {
    "referenceId": "signed-authorization-reference",
    "documentDigest": "sha256:0000000000000000000000000000000000000000000000000000000000000000",
    "approvedBy": "signatory-id",
    "validFrom": "2026-12-21T12:00:00.000Z",
    "validUntil": "2026-12-21T13:00:00.000Z"
  },
  "assetIds": ["asset-a"],
  "excludedAssetIds": ["asset-b"],
  "artifacts": [
    {
      "artifactId": "control-export-1",
      "assetId": "asset-a",
      "contentHash": "sha256:0000000000000000000000000000000000000000000000000000000000000000",
      "byteLength": 100,
      "kind": "control-telemetry"
    }
  ],
  "dataHandling": {
    "classification": "declared-sanitized",
    "providerDelivery": "none",
    "retainUntil": "2026-12-21T14:00:00.000Z"
  },
  "limits": { "artifacts": 1, "bytes": 1024 }
}
```

The all-zero digests and dates are illustrative placeholders. Use the actual document and artifact digests, byte length, IDs and current approved window. No credentials or raw evidence should be included.

```bash
bun --no-env-file run src/cli/index.ts engagement preflight --scope-file scope.json
bun --no-env-file run src/cli/index.ts engagement qualify --scope-file scope.json --scope-digest "$ODYSSEY_REVIEWED_SCOPE_DIGEST" --operator assessor-id --confirm-scope --db qualification.sqlite
bun --no-env-file run src/cli/index.ts engagement qualification-status --qualification control-review-001 --db qualification.sqlite
bun --no-env-file run src/cli/index.ts engagement revoke-qualification --qualification control-review-001 --receipt-digest "$ODYSSEY_QUALIFICATION_RECEIPT_DIGEST" --operator assessor-id --db qualification.sqlite
```

Set `ODYSSEY_REVIEWED_SCOPE_DIGEST` to the previewed `scopeDigest` and `ODYSSEY_QUALIFICATION_RECEIPT_DIGEST` to the recorded `receiptDigest` when revoking. The preview has no database side effects. Confirmation requires the exact digest and operator. The qualification status is `recorded`, `expired`, `not-current` or `revoked`. The scope receipt is an operator declaration and qualification planning record; it cannot start an assessment. Existing lab `create` and `advance` retain their separate authorization contract. The metadata retention window governs preflight currency. Artifact retention/disposal and offline admission are described in [ENG-09–14](ENG-09.md).

## Verification

See [benchmarks](../BENCHMARKS.md#eng-08-authorized-environment-preflight) and [ADR 0059](../adr/0059-real-world-assessment-qualification.md). Tests exercise preview, current and expired scope, separate exact operator confirmation, durable replay, scoped revoke, digest and scope tampering, duplicate keys and IDs, exclusion and budget mismatches, bounded regular-file reads, governance, and rejection of execution options. The metadata-only fresh-process qualification produces no missions, runs, evidence, action or usage records.
