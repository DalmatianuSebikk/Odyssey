# 0049 · Review command output before including it in chat

Accepted for the normal local workstation. [Operator guide](../MCP-INTEGRATIONS.md#command-output) · [Measurements](../BENCHMARKS.md#command-output-compression)

## Decisions

* A log is supplied by the operator. Odyssey never runs a shell command from text, an uploaded file or MCP discovery. The integration launches only the local standard Caveman binary after the operator chooses Preview. It requires the digest shown for that preview. Matching a digest detects a change since inspection. It does not establish vendor authenticity. Use a trusted local installation.
* Use a separate temporary home and a minimal child environment. The process runs with local user permissions. It is not an operating system sandbox. Close the session and delete the temporary working directory after use. Limit the session duration, response volume and simultaneous previews. No provider credentials are included in the child environment.
* Initialize MCP over stdio, check the two required tools, then call `caveman_compress`. Require byte-equivalent original text from `caveman_retrieve` after a change. Reconstruct the excerpt using only original lines, in order, and explicit omission counts. Only recognized progress, blank lines and successful test rows are eligible. Never forward the engine's free-form output. If Caveman returns the original verbatim, allow a separately labeled local grouping of passing tests. Keep the original when no estimated savings remain. If the tool fails or verification fails, stop the preview.
* A one-use ticket binds the displayed projection to the mission, conversation and model revision. It lasts up to ten minutes with a maximum of eight outstanding previews. The browser keeps the latest original in memory for inspection. After explicit attachment, sending the next question includes the approved projection as untrusted data. A failed or interrupted submission requires a new preview. The model response can quote the submitted excerpt and is saved.
* Use the normal input compiler and context checks. Never silently clip a log to fit. Disable utility calls and prefix reuse for this restricted exchange. Keep the raw log and reviewed text out of stored operator messages. Expire this turn from later model context. Preserve provider token accounting, existing request controls and spending reservations.
* The scope is an operator-supplied log for HAL chat. No assessment evidence was automatically compressed. Independent reviews, unrelated tools and provider reasoning are unchanged.

## Limitations

The omission rules are heuristic. Review the original if details of successful tests, timing or the exact progress sequence matter. Recovered originals establish transport fidelity and cannot prove an excerpt answers every question. Provider tokenization varies. Recheck compression on different workloads. See the [upstream MCP interface](https://github.com/JuliusBrussee/caveman/blob/main/mcp/README.md).
