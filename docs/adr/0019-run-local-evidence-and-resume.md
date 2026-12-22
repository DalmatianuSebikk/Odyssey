# 0019. Preserve acquisition context and model identity across attempts

Accepted 17 December 2026.

Two runs can acquire identical bytes with different artifact roles or sources. A mission keeps one content record. Each subsequent run records its own acquisition fields on the evidence link. Run-scoped reads combine these fields with the original content and first ingestion ID. A replay in one run must agree on acquisition metadata apart from ingestion time.

MONOLITH adds a nullable acquisition_json column when opening existing stores. Null links use the original metadata. Earlier differences that were never saved cannot be recovered. The migration leaves those rows untouched.

Before resuming an assessment, compare the effective settings hash using the active HAL identity and the original limits. Authorize changes to context limits separately. A mismatch leaves the run suspended. This check covers declared settings only. A provider can change the implementation behind an unchanged model name.
