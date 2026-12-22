# 0065 · Authenticated offline collaboration and deployment

Accepted for controlled local use.

- A separate database per customer enrollment preserves existing single-user behavior. The custodian verifies the roster and identities. A distinct public key per member and an enrollment-specific package mission ID bind evidence and decisions to one policy. Signed, single-use, short-lived requests cover the operation, actor, snapshot and payload commitment. Existing case and package gates apply inside one transaction. Historical mutation signatures are checked again before projection. Team access expires at the enrolled cutoff. Physical retention and transport protection remain custodian responsibilities.
- Use the existing mission projection and AE-35 preview for team context. Counts and holds survive across sessions. Report access is limited to the assigned recipient and the current retained customer edition. Team requests never trigger model delivery.
- The bootstrap verifies a pinned publisher and operator-supplied minimum serial, signed asset inventory and archive integrity. Use a separate destination, read back a backup before accepting it, verify copies of SQLite data and refresh extension roots after staging. Keep the previous runtime intact for rollback. This decision covers local POSIX qualification only.
- The controlled analytics benchmark separates first-occurrence selection and numeric aggregation. Repair receives only task rules, host-generated diagnostic categories and expected field names. Keep the seeded drill separate from normal attempts. None of these test scripts change production execution permissions.

[Team procedure](../TEAM.md) · [Release procedure](../INSTALL.md#signed-offline-distribution) · [Evidence](../BENCHMARKS.md#p2-repair-collaboration-and-distribution)
