# ENG-07 · Authenticated assessment profiles and linked retests

**Scope** Qualified owned synthetic account-context and supplied control-evidence assessments. [Plan](../plans/2026-12-21-odyssey-eng.md) · [Decision](../adr/0057-authenticated-assessment-profiles-and-retest.md) · [Measurements](../BENCHMARKS.md#eng-07-authenticated-assessment-profiles-and-linked-retests).

| Package | Implementation |
|---|---|
| ENG-07.1 | Fixed identity/method grant with expiry and revocation, per-action native credential vault, owned loopback HTTP login/read/logout, nonsecret session references and verified cleanup or explicit unknown recovery. |
| ENG-07.2 | Independent anonymous and reader acquisitions and strict receipt-backed comparison. Separate profile interpretation and evidence coverage in HAL, SAL, DISCOVERY and reports. |
| ENG-07.3 | Exact supplied control telemetry digest, issued/observed/detection comparison, reviewed domain method pack and qualified governance mappings. Separate role grants for execution and review. |
| ENG-07.4 | Reviewed original account finding, immutable remediation owner/mitigation/due date, new engagement and plan, fresh grant and acquisition, run parent linkage and independently projected comparison. Reviewed report editions and comparison replay. |
| ENG-07.5 | Native account and control verification, full prior regression, mock workflow guard cases, local autonomous model and independent SAL qualification, report and workstation verification. |

## Qualified workflow

1. Select the account-context or supplied control-evidence profile and its accepted governance kind under Missions → Engagement. Explicitly confirm the synthetic scope, pinned worker and local model. Select the independent local reviewer if desired. The additional read operation uses an immutable scope and host-owned credentials and destinations.
2. HAL prospectively records the existing cookie hypothesis, then acquires the three owned HTTP resources, selects the reviewed command and invokes the isolated MCP summary. The profile action collects its own bounded primary evidence. The account comparison requires both anonymous and reader results, with the latter requiring one actual login, read and logout and verified vault/session cleanup. Control evidence verifies the supplied event and detection counts from the exact artifact.
3. HAL authors and runs its Python program over the previous verified command result. The host independently verifies the composed execution and the profile observations. The reviewed method reference is delivered through AE-35. HAL reports the profile conclusion bound to each exact observation; SAL independently cites the same profile evidence if configured and granted. CHANDRA and MONOLITH validate those results, retain decisions and withhold completion for mismatched evidence. A configured profile reviewer receives up to three bounded attempts with explicit validation feedback, distinct request digests and usage records. The review is required for profile completion when its grant is selected.
4. Review the terminal report digest. For an exposed account finding, record the owner, mitigation and optional due date. Authorize a separate new retest engagement with fresh plan/grant and same-mission parent run. The operator selects the changed or unchanged owned fixture variant. Serial retest attempts each get fresh authorization, and concurrent duplicate creation is rejected atomically. The new evidence proves the comparison and the reviewed report preserves both editions. The original acquisition evidence and report remain immutable.

## CLI entry points

Account profile and governance selection use a fresh mission ID. The pinned qualified image below is the measured local image. The local model and optional reviewer should already be available.

~~~sh
bun --no-env-file run src/cli/index.ts engagement demo \
  --db /tmp/odyssey-account-lab.sqlite --mission eng-account \
  --operator local-operator --confirm-lab --account-lab --kind penetration-testing \
  --worker-image sha256:e97b88e416c3c01eb427b21fd8cd3ebf006e6ee38afcfcc3cae1c54ee2ab0a75 \
  --local-model qwen2.5:7b-instruct-q4_K_M \
  --local-reviewer qwen2.5:7b-instruct-q4_K_M --json
~~~

Use `--control-lab --kind blue-teaming` for the independently qualified supplied telemetry profile. The engagement UI provides exact report review, remediation, account-grant revocation and linked retest authorization. CLI operations `revoke-account`, `remediate` and `retest` require the appropriate exact pins and operator. Use `engagement status` with the returned engagement ID for a linked retest.

The real-model release qualification exercises the complete account assessment, reviewed remediation, fresh linked retest, a separate blue-team control assessment and byte-identical reviewed report replay.

~~~sh
bun --no-env-file run scripts/verify-engagement-profiles.ts \
  sha256:e97b88e416c3c01eb427b21fd8cd3ebf006e6ee38afcfcc3cae1c54ee2ab0a75 \
  qwen2.5:7b-instruct-q4_K_M qwen2.5:7b-instruct-q4_K_M
~~~

The profile results describe the scoped synthetic metadata and supplied control telemetry. Inference is limited to this controlled configuration. Additional profile effects require their own release qualification.
