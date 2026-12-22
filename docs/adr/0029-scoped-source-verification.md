# 0029 · Dated records and verification before chat commit

Accepted 17 December 2026 · [Measurement](../BENCHMARKS.md#qwen4-record-review) · [Previous decision](0028-conflict-and-revision-review.md)

**Updated 18 December 2026.** [ADR 0033](0033-evidence-contracts.md) replaces the prose trigger, table syntax and model-visible revision summary below. The original decision is preserved for historical results.

## Why

A change of record order changed many answers even with greedy decoding. A later notice could change an answer before its effective date. IDs alone could identify records without supporting the proposed result. A second generation can repeat those errors.

## Decision

Sort chat reference candidates by stable ID before selection and grouping. Order is an input normalization rule only. A source must never become authoritative because its identifier sorts first.

For explicitly scoped record questions, select matching signed entries effective on or before the requested day. Compare numeric revisions only within that set. Preserve differing values at the highest revision as a conflict. An empty qualifying set means unknown. Keep all versions available to inspect. Reject malformed or incomplete scoped comparisons rather than representing them as settled. The word “signed” is a data label in this format, with no cryptographic verification implied.

The operator can ask for a direct lookup using a structured message such as

```json
{"resolve":{"subject":"Alpine","region":"south","day":8,"field":"Quota","operation":"lookup"}}
```

An applicable local document has the title `Alpine Quota` and a single value such as `south, revision 1, effective day 2, signed: Quota = 30.` A bounded prose form also works, for example “For Alpine, south on day 8, determine Quota first. Only signed south entries effective on or before that day qualify. Highest revision wins. Give the Quota.”

For supported composite decisions, the same operator request can specify `balance` (posted integer ledger and voids), `transfer` (same-day departure after UTC conversion, inclusive buffer and cancellation), `selection` (capacity, permits, fee adjustment and a higher-capacity tie break), or `assignment` (map to a desk, then resolve main and alternate coverage). Tables must be separately titled with the same subject and conform to the explicit record grammars. The [tests](../../test/knowledge/scoped-records.test.ts) show accepted inputs. The checker uses bounded parsing and exact integers. It does not evaluate arbitrary expressions.

The compiler supplies the applicable revision, active source IDs, table dependencies and intermediate checks as operator data. It withholds the calculated final result of a composite decision. All rendered material counts toward the source budget. Multi-step processing is deterministic and requires no additional inference. Basic conversation stays on the existing path.

For the supported scoped format, HAL must return a JSON string answer and an array of IDs. Before displaying or persisting a reply the harness validates the value and complete citation path, replays the operation on the cited tables and retains the usage of failed attempts. A changed ordinary structured answer cannot rely solely on its previous citation set for the same question. The checker does not silently substitute a computed answer. Withheld turns do not enter conversation history.

## Limits

This is bounded record handling in source-enabled chat. It does not verify general free-form prose, change a domain verdict or invoke an independent model. Data outside the supported formats may need review. The case formats were known during development. Same-case results measure a model plus deterministic scaffolding and require a separate held-out evaluation before drawing broader conclusions. A post-run gate replay does not simulate subsequent live conversations after a refusal.
