# 0033 · Evidence contracts and independent decisions

18 December 2026 · [Measurement](../BENCHMARKS.md#evidence-contract-recheck) · Amends [0029](0029-scoped-source-verification.md) and [0031](0031-inline-decisions.md)

## Why

Recognizing the wording of a particular exercise creates different treatment for paraphrases. Sending the winning revision, its IDs or intermediate work also makes model performance hard to interpret. A record ID alone cannot establish that the required value arrived. Listing the same action repeatedly costs context.

## How to specify evidence

A trusted host can supply `facts` on an inline decision. Use this only for top-level properties expected to have one value throughout the observation set. Each value may be a nonblank string, boolean or safe integer. Zero and false count. Missing or contradictory facts cannot support a final choice. Example for the host

```json
{"field":"shift","values":["morning","evening"],"facts":["startHour"],"read":{"field":"fetch","value":"rota","recordId":"schedule"}}
```

With a missing fact and an available read, the only valid action is to request the record. The host checks authorization and controls delivery. Completed declared facts or exact checks suppress an unnecessary read unless an additional record is required or the collection is partial. With no declared criteria the optional decision stays with the model. Compare alternatives on distinguishing evidence. Open decisions retain the established instructions. When the host sets `compact: true`, the prompt lists each action once. The same compact form applies automatically to declared facts, exact checks and collection hints. Required reads have only one allowed action. The flag never changes validation or authorization. A hold counts as neither a positive nor a negative choice.

A read receipt stores fact names, value digests and an optional digest of exact checks. A follow-up for the same objective must resolve outstanding facts and preserve the declared checks. Only the immediately preceding admitted read can carry values forward, and only with conversation retention. Exact checks need the raw records in the current turn. Digests do not establish authenticity. Field completeness alone can never certify a model answer. The host must provide exhaustive checks before a decision can be marked supported.

## Release decision

Two shorter instruction variants reduced false alarms at the expense of detection. The first is discarded. Keep the second explicitly opt-in for open choices. Standard open decisions retain the action example and closing reminder. The model must use the exact read schema. A request written as a choice with extra fields is withheld. Never infer an action from free text. For future experiments, measure malformed requests, false alarms, missed positives and total cost together on fresh data.

## Migration for dated records

Ordinary prose no longer opts into precedence or calculations. Send one explicit request to enable verification

```json
{"resolve":{"subject":"Alpine","region":"north","day":12,"field":"Rate","operation":"lookup"}}
```

Use a document titled `Alpine Rate` with a value such as `north, revision 2, effective day 9, signed: Rate = 12.` The highest signed revision in the region effective by that day governs. A tie with different values is a conflict. The signed flag is supplied metadata. The model sees the policy and operation. It omits the winning IDs, derived values and calculation steps. The checker verifies the proposed value and citations before saving the reply.

Each non-lookup operation takes three separate tables with titles beginning with the subject followed by a space. Each table contains exactly a type and rows of strings. The first cell is unique within each table. For example `{"type":"opening","rows":[["200"]]}`.

| Operation | Scoped value | Required tables and column order |
|---|---|---|
| balance | Signed adjustment | opening (amount), entries (ID, amount), voids (entry ID) |
| transfer | HH:MM UTC | timing (offset minutes, wait minutes), departures (ID, local HH:MM), cancelled (departure ID) |
| selection | Minimum capacity | offers (ID, capacity, fee), excluded (offer ID), discounts (offer ID, amount) |
| assignment | Link ID | links (ID, desk), roster (desk, main, alternate), absent (desk) |

The old prose exercise and its measured scores remain historical. Use the typed inputs for new checks. Requiring explicit operations trades convenient prose recognition for consistent behavior across wording changes. These operations are independent of the two classification studies.

## Evaluation boundary

Keep dataset parsing, fixed question text and scoring in the evaluation adapter. Observe actual model requests at the transport boundary. Reject a study if application code selects answers or alters instructions by suite, packet identity or reference labels. Retain access controls, attribution and provenance checks for public datasets. Static scans cover known markers only. Replaying a fixed sample can check what the model received on those calls. It cannot establish generalization or rule out training overlap.
