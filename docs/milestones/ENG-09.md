# ENG-09–14 · Minimized offline control assessment

This workflow examines owner-supplied, read-only control telemetry under the ENG-08 scope. It supports detection coverage, evidence-grounded review and remediation retests for the supplied challenge. It is an operational local evidence method. Organizational authorization, real-data model delivery and real-environment release require independent review.

## Installation and first check

Follow the [installer guide](../INSTALL.md). With an installed copy, use an absolute path for every operator file and database. For a development checkout substitute `bun --no-env-file run src/cli/index.ts` for the launcher.

```sh
ODY="$HOME/Odyssey/odyssey"
"$ODY" doctor
"$ODY" engagement offline-benchmark --json
"$ODY" serve
```

In Missions, use the Qualification panel to preview a candidate scope, record the exact digest, inspect status or revoke the scope. Admission and evidence operations use the CLI. Keep the assessment database, supplied evidence and reviewed authorization document in an access-controlled local directory with an appropriate backup and retention policy.

## Prepare minimized inputs and scope

An owner or approved evidence custodian must prepare the minimized representation from authorized evidence and independently verify the transformation. The contract accepts only the following fields. This is a controlled illustrative example.

```json
{
  "schemaVersion": "offline-control-telemetry-v1",
  "artifactId": "control-export-1",
  "assetId": "asset-a",
  "capturedAt": "2026-12-21T12:15:00.000Z",
  "issuedEvents": ["event-1", "event-2", "event-3"],
  "observedEvents": ["event-1", "event-2", "event-3"],
  "detections": ["event-1", "event-2"]
}
```

Use stable opaque tokens representing the controlled challenge. Event lists must be unique, bounded to 4,096 members and detections must be a subset of observations, which must be a subset of issued events. The file maximum is 128 KiB. No free text, raw logs, sensitive fields, paths, credentials, network identifiers or arbitrary executable content are admitted. The product checks this closed representation and does not perform general-purpose raw-log redaction.

Record the actual raw SHA-256 digest and byte length of each prepared file, and the digest of the reviewed authorization document. Use the template in [ENG-08](ENG-08.md). Every included asset must have pinned evidence, and the named operator and authorization reviewer must be distinct. Keep enough approved byte budget to account for failed reads if retries are intended. Preview the scope and record only the exact independently reviewed digest.

```sh
"$ODY" engagement preflight --scope-file "$SCOPE"
"$ODY" engagement qualify --db "$DB" --scope-file "$SCOPE" \
  --scope-digest "$REVIEWED_SCOPE_DIGEST" --operator "$OPERATOR" --confirm-scope
"$ODY" engagement offline-admit --db "$DB" --qualification "$ID" \
  --receipt-digest "$QUALIFICATION_RECEIPT" --operator "$OPERATOR" \
  --reviewer "$REVIEWER" --authorization-file "$AUTHORIZATION" --confirm-admission
```

Use the preview's `scopeDigest`, the recorded qualification's `receiptDigest`, and then the admission's `digest` as `ADMISSION`. The CLI checks the exact document bytes, named reviewer, operator, scope, validity and profile. The reviewer attestation is local metadata. It requires the actual responsible people to verify the authorization document before admission. Revocation is available in the qualification panel or via `revoke-qualification` and prevents new operations.

## Forecast, import, assess and review

```sh
"$ODY" engagement offline-forecast --db "$DB" --qualification "$ID" \
  --admission-digest "$ADMISSION" --operator "$OPERATOR" --probability 0.7
"$ODY" engagement offline-import --db "$DB" --qualification "$ID" \
  --admission-digest "$ADMISSION" --operator "$OPERATOR" \
  --artifact control-export-1 --artifact-file "$TELEMETRY"
"$ODY" engagement offline-assess --db "$DB" --qualification "$ID" \
  --admission-digest "$ADMISSION" --operator "$OPERATOR"
"$ODY" engagement offline-status --db "$DB" --qualification "$ID" --operator "$OPERATOR"
```

The forecast is optional and must precede every read and assessment. The ledger charges reads before accessing the file and rejects hash/size/identity mismatches or malformed inputs. Three attempts per artifact and the aggregate reviewed byte budget limit retries. The deterministic method classifies a complete challenge with missing detections as `gap`, complete observation and detection as `covered`, and missing observations or artifacts as `inconclusive`. DISCOVERY selects the method, mathematical primitives report observation and detection ratios, learning evaluates an optional prospective Brier score, and AE-35 independently compiles HAL and SAL contexts from minimized numeric counts and the versioned knowledge reference. Provider delivery defaults to disabled. The separately reviewed authorized-lab model route is described in [ENG-10–14](ENG-10-14.md). MONOLITH preserves minimized counts, lineage, hashes and immutable result versions. CHANDRA rechecks current admission at operation boundaries.

Optionally use the actual reviewed isolated Python verification route. It needs the existing Docker-based worker and an exact locally qualified image ID. Source is fixed by the method, with numeric counts as its only input. The worker performs the existing isolation canaries, and the host verifies its output and cleanup.

```sh
"$ODY" engagement offline-tool-verify --db "$DB" --qualification "$ID" \
  --admission-digest "$ADMISSION" --operator "$OPERATOR" \
  --result-digest "$RESULT" --worker-image "$QUALIFIED_IMAGE" --confirm-offline-tool
```

The named reviewer must independently examine the source and result before affirming the exact conclusion. A disagreement is recorded and does not generate an approved edition. Set `CONCLUSION` to their actual independent conclusion, and `RESULT` to the assessment digest.

```sh
"$ODY" engagement offline-review --db "$DB" --qualification "$ID" \
  --admission-digest "$ADMISSION" --result-digest "$RESULT" \
  --reviewer "$REVIEWER" --conclusion "$CONCLUSION" --confirm-review
"$ODY" engagement offline-report --db "$DB" --qualification "$ID" \
  --operator "$OPERATOR" --report-digest "$REPORT"
```

The report is an immutable reviewed JSON edition. Interpret coverage only within the supplied evidence; no broader attack, exposure or causal claim follows. An independent organizational review is required before external use.

## Recovery, retest and retention

An interrupted read can be recovered after its lease expires using `offline-recover-read` with database, qualification, admission and operator. Scope revocation cancels an active isolated worker. A worker with uncertain cleanup blocks additional assessment operations and readiness for pilot or release review. Use `offline-recover-tool --db "$DB" --qualification "$ID" --operator "$OPERATOR" --job-id "$JOB" --worker-image "$QUALIFIED_IMAGE" --confirm-offline-tool` with the original exact worker environment; only verified cleanup clears the blocked state.

Prepare and admit a fresh separately authorized scope and newly pinned evidence for remediation. Use the same included and excluded assets, objective, governance, artifact-to-asset identities and challenge. Capture after the original review. Before importing or assessing the retest, link it to the original reviewed gap.

```sh
"$ODY" engagement offline-retest --db "$DB" --qualification "$NEW_ID" \
  --admission-digest "$NEW_ADMISSION" --operator "$OPERATOR" \
  --original-qualification "$ID" --original-report-digest "$REPORT" --confirm-retest
```

Repeat the import, assessment and independent review under the new admission. A changed or incomplete challenge yields an inconclusive comparison. The original report remains separately accessible during its retention window. The status command purges expired result payloads for its scope. Schedule `offline-retention-sweep --db "$DB"` under the database custodian for unattended expiry disposal, and use `offline-purge --db "$DB" --qualification "$ID" --operator "$OPERATOR" --confirm-purge` for explicitly confirmed early disposal. These are logical SQLite payload deletions. The operator owns secure deletion of database backups, freed database pages/WAL and input files according to applicable policy. Audit digests, operational metadata and scope receipts remain.

## ENG-12–14 readiness and release

```sh
"$ODY" engagement offline-readiness --db "$DB" --qualification "$ID" --operator "$OPERATOR"
```

For externally reviewed qualification metadata, add `--review-file "$REVIEW_PACKET" --review-file-digest "$PACKET_DIGEST"`. The closed review/pilot contract and exact review kinds are in `src/evaluation/assessment/offline-control-release.ts`; see [ENG-13](ENG-13.md). The advisory gate binds current scope, admission, producer, format, actual worker route and declared model route to a controlled benchmark and independent pilot/review declarations. It cannot grant permissions or certify real-world performance. A missing review, incomplete evidence, drift or failed pilot blocks release readiness.

The implemented authorized-lab profile supports separately reviewed local numeric model delivery, fixed Python, reviewed command/MCP, and one program-owned controlled lab acquisition. See [ENG-10–14](ENG-10-14.md). Additional evidence domains, connected external staging methods and independently approved field pilots require method-specific independent qualification. The existing ENG-01–07 synthetic assessments retain the original HAL/SAL, Python, reviewed command and MCP routes. Development checks and controlled rehearsals are recorded in [BENCHMARKS](../BENCHMARKS.md#eng-08-through-eng-14-offline-assessment-qualification).
