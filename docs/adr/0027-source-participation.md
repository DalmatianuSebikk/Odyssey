# ADR 0027 · Source participation and one-turn context

Accepted 17 December 2026 for [M5.11–M5.19](../milestones/M5-interoperability.md).

An installation record only establishes availability. A compiled section establishes inclusion. A successful response establishes an answered request. Each of these can coexist with a wrong answer.

## Decision

Keep source eligibility deterministic and the operator in charge of informational access. Use the existing extension catalogue, CHANDRA authorizations, MONOLITH snapshots and AE-35 section selector. Bind the chat choice to a mission, a run, a snapshot and the catalogue. The workstation clears the choice on submit or scope change. A selected run provides its domain and question. Linking the run's actual results still requires the separate linked conversation or reviewed handoff path.

Leave the original question in conversation history. Send optional snippets in the operator message with a data boundary. Keep long provenance fields in local usage records. Recheck the mission and catalogue before accepting a reply. Explicitly label the informational source. A chat turn requests at most one exact resource. Assessment and independent review share a read within their attempt.

## Consequences

The source inventory can show participation without transmitting case prose to the model. Rechecking the entire installed catalogue is conservative and may invalidate a response after an unrelated extension change. Measure the impact on large catalogues. Client-side single-use selection is a user interface convention. Each API request must pass server-side scope, activation, policy, URI and snapshot checks. It is not a single-use server credential.

Compare interventions on controlled examples separately. A source may be indispensable for a particular answer simply because withholding it removes the only supplied fact. No score authorizes access, executes plugin code or changes a mission decision.
