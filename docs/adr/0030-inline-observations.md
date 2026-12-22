# 0030 · Collection reads and observation retention

Accepted 17 December 2026 · [Measurement](../BENCHMARKS.md#collection-reads-and-observation-retention)

## Why

Keyword matches cannot establish that an entire collection has been read. In the first Workspace pilot, all three systems missed two appointment counts and an interval. The results presented to the model omitted the relevant meetings. On other tasks, saving every rendered observation in conversation history increased the cost of each follow-up.

## Decision

AE-35 may recommend an index read when a caller reports a partial sample, a supported index, a remaining read budget and a compatible objective. The typed planner handles one explicit calendar day or the host's current day, plus file-size or sharing metadata. It returns no plan when it cannot identify a supported request. Only the operator's question and trusted host metadata inform this decision. The host authorizes and executes reads, charges them to the normal tool budget, and provides any projections. A plan alone confers no access.

Callers can pass already available untrusted data to standalone nonstreaming chat through inlineRecords. The harness compiles the records under the existing context budget and records source provenance. The default transcript contains the question and reply, so a later lookup does not repeat the prior packet. This does not redact values the assistant quotes in an answer. Missing, ambiguous or incomplete input fails closed. Existing linked missions, source approval and scope review remain separate.

In an incremental investigation the next observation can depend on the first inventory. A trial with turn-only data lost that inventory. Callers explicitly approved to retain those observations can set inlineRetention to conversation. This stores the rendered packet in the transcript and allows prior exchanges to be included under ordinary history limits. The benchmark uses a new in-memory store per trial. Never assume that all earlier observations still fit. Scoped revision checks still require a fresh read.

## Limits

These interfaces are opt-in. The workstation has no new automatic data access. The external lab provides the Workspace and SQLite adapters. The measured savings depend on using a suitable collection index before generation. Blindly dropping context can lower token counts by preventing completion.
