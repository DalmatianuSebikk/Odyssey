# Signed offline team review

## Trust boundary

This workflow uses a dedicated customer store, one enrolled mission per directory. The trusted custodian controls the host, clock, enrollment, database and delivery channel. A team member sends signed JSON and receives the authorized response over an independently protected channel. Keep the directory, command shell, administrator account, private keys and original packets inaccessible to other members. The custodian can read the database. Packet signatures authenticate member requests. They do not encrypt returns, authenticate the custodian or establish legal identity. The custodian verifies the person behind each public key before enrollment.

Use separate customer installations if backing up workspaces together with the runtime. Normal single-user CLI and workstation records retain their existing self-declared identities. They cannot directly open an enrolled team store. Team review supports the signed local evidence tracks and runs offline. It grants no provider, tool or target authorization.

## Enroll

Each participant creates a separate Ed25519 key in a private location and sends only the printed public key to the custodian. Use a separate existing evidence producer key for signed packages. Never reuse an evidence or software release key for a participant.

```sh
umask 077
odyssey team keygen "$NEW_MEMBER_KEY"
```

The custodian prepares a private enrollment file. Replace all illustrative placeholders with distinct base64 SPKI public keys and an approved UTC cutoff with milliseconds. Names use lowercase letters, digits, dot and dash and begin with a letter.

```json
{
  "tenant": "customer-a",
  "missionId": "review",
  "retainUntil": "2030-01-01T00:00:00.000Z",
  "members": [
    {"id":"alice","role":"author","publicKey":"AUTHOR_KEY"},
    {"id":"bob","role":"reviewer","publicKey":"REVIEWER_KEY"},
    {"id":"carol","role":"recipient","publicKey":"RECIPIENT_KEY"},
    {"id":"dave","role":"curator","publicKey":"CURATOR_KEY"},
    {"id":"erin","role":"auditor","publicKey":"AUDITOR_KEY"}
  ],
  "signers": [{"id":"records","publicKey":"EVIDENCE_KEY"}]
}
```

```sh
odyssey team init "$NEW_WORKSPACE" "$POLICY"
```

Share the returned policy digest with the enrolled participants via the approved channel. Give the **returned missionId** to the evidence producer for [signed packages](milestones/M4.md). The returned ID is unique to this enrollment even when different customers use identical local names. Keep the generated policy file unchanged. A change of identities requires new enrollment. If a key is lost, immediately stop submissions to the affected workspace and retire it under the retention procedure. There is no live directory sync.

## Send and verify a request

Start with a queue draft. Replace POLICY_DIGEST with the complete sha256 value. The local signer adds an expiry five minutes ahead and a fresh random nonce. A successful request consumes that nonce. Check the operation, actor, policy, scope and exact payload before signing. Avoid logging secret or identifying material.

```json
{"policy":"POLICY_DIGEST","actor":"alice","operation":"queue","payload":{}}
```

```sh
odyssey team sign "$MEMBER_KEY" "$DRAFT" > "$NEW_PACKET"
# On the trusted custodian host, after verifying the delivery channel
odyssey team submit "$WORKSPACE" "$NEW_PACKET"
```

The custodian selects the workspace and a local regular file holding the received packet. A participant never supplies a shell command, workspace path or key to the custodian. Return the result only to the authenticated member. The result contains data and a receipt. Use the latest receipt.snapshotId as the top-level snapshotId on the next draft. All actions except queue, audit and context require it. Refresh and re-sign if another writer changed the mission. Keep the original signed request and matching response for independent comparison of payloadDigest and outputDigest with canonical JSON SHA-256 values.

| Role | Operation and payload |
| --- | --- |
| Curator | Use queue and then package. Import with action, reason and the signed envelope as a JSON string. Approve, pin or revoke with action, reason and digest. |
| Author | Use queue to see evidence choices and authored cases. Use case with action open, caseId, reason and data. Assign the reviewer and recipient IDs in data.reviewer and data.owner. Revise or correct with the same assignments. |
| Assigned reviewer | Use queue then inspect with caseId. Inspect event sources, history and the exact customer preview. For a finding, check `findingSource` against its pin. A stale or unavailable source returns null. Request a correction before approval. Use case with action reject and reason for changes, or approve as below. |
| Named recipient | Use queue for the current caseId and eventId. Use share with both IDs, reviewed true, and format clientMarkdown or clientPdf. Only the current retained edition is available. Use case with action handoff, caseId and reason to acknowledge. |
| Auditor | Use audit with an empty payload for the earlier signed claims, signature bytes, output commitments and timestamps. Case text and evidence payloads stay local. |

Use the [case fields](milestones/M5.md) and omit actor from payload. The signature determines the actor. Example payloads for opening and approving a case follow. Replace the event digest with a current reviewed batch. For a customer edition, use the exact row.client.digest from inspect. Withholding requires omitting clientDigest.

```json
{
  "action":"open","caseId":"review-1","reason":"Review submitted events",
  "data":{
    "track":"incident","scope":"Supplied test batch","owner":"carol","reviewer":"bob",
    "evidence":[],"timeline":{"digest":"EVENT_DIGEST"},
    "fields":{"incident":"Time order","disposition":"Pending","shift":"Morning"},
    "uncertainty":"Source completeness unknown","limitations":"One source",
    "delivery":{"scope":"Supplied batch","executive":"Review completed","impact":"Limited coverage",
      "analysis":"One source reviewed","action":"Check completeness","limits":"One batch only"}
  }
}
```

```json
{"action":"approve","caseId":"review-1","reason":"Checked source and preview","reviewed":true,
 "disposition":"retain","clientDigest":"PREVIEW_DIGEST"}
```

Authors and reviewers can request context with an empty payload. The response contains the current mission preview from AE-35. The member signs the request. The receipt includes that signature and an output digest. Authenticate the response through the protected delivery channel. It contains aggregate counts and hold notices. Signed changes and revocations affect subsequent previews. There is no automatic delivery to a model.

## Retention and recovery

The enrollment cutoff blocks submissions, including reads and exports. The custodian handles physical disposal. Schedule a retention review before the cutoff, preserve only authorized records under an applicable hold, retire the workspace at expiry and remove superseded copies, packets, downloaded editions, private keys and backups under the organization's disposal procedure. Previously released files cannot be recalled.

[Runtime backups](INSTALL.md#signed-offline-distribution) cover the selected installation's .odyssey directory only. Verify each backup against its independently retained digest. The publisher signature covers the release. To include a team workspace, create it inside that private customer-specific runtime and keep member keys elsewhere. A separate team directory needs its own protected backup and restore plan. Keep one authoritative writable copy. Restoring an older snapshot loses subsequent decisions, revocations and consumed nonces. Retire the other copy, reconcile any later activity and let all pre-restore five-minute requests expire before accepting fresh packets.
