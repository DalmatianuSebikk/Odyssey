# 0045 · Independent permission grants for report calculations

Accepted for the local workstation. [Milestone and remaining work](../milestones/MCP-09-15.md)

HAL and SAL can share credentials. Sharing a credential must never imply sharing a tool grant. Use a short-lived in-memory MCP session with a fixed set of first-party calculations and filtered schemas. The remote informational transport remains separate. Discovery and tool execution have independent approval boundaries. The permission store uses an atomic revision check. The maximum queue is eight pending decisions.

Keep enforcement at the host. A model receives only its offered schemas. CHANDRA checks the capability before calculation. The client checks the permission again before transmitting the result. Provider credentials remain in the provider adapter. A calculation cannot read case data or launch a process. Stored events contain scope, names, outcome, fingerprint and time. The pending queue contains transient validated arguments for the operator.

Tool-enabled requests use complete non-streamed envelopes and no automatic transport retries. The operator receives only the final answer. Each adapter invocation can use one calculation and one follow-up. Both transmissions consume the usual request allowance. HAL and SAL can each incur this cost, including separate review passes. Telemetry sums compatible counters and marks missing round usage partial. The additional schema and follow-up context can increase token consumption. No accuracy or efficiency improvement has been measured.

Independent live compatibility, native isolation, third-party tools and shared identity controls remain unqualified. Revisit after the local human trial.
