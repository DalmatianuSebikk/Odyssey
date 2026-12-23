# ADR 0080 — Local field report totals verification

The operator can verify the exact stored field report from a paused, suspended or terminal mission. CHANDRA authorizes a dedicated local capability bound to the report, operator, tool and qualified worker environment. The fixed Python program receives aggregate counts and anonymous per-observation flags only. No target identifiers, response content, model-authored source or network grant enter this operation.

The desk uses durable job reservation, checks for changes to the report context, requires verified worker cleanup, independently checks the result and records a digest-bound receipt. A changed report requires a new approval. Inconsistent counts are recorded as unverified. Field HAL's existing capabilities are unaffected. The operator reaches the same desk operation from the workstation and from `odyssey engagement verify-report` with the exact report digest and an explicit confirmation.

Validation: 19 focused Bun tests and 2,095 full-suite tests passed. The actual qualified Docker worker reconciled synthetic report counts, with cleanup verified.
