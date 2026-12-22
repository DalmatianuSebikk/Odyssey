# ADR 0043 · Workstation model settings

Accepted for the local workstation. [Setup and controls](../MODEL-SETTINGS.md) and [offline checks](../BENCHMARKS.md#model-settings).

## Boundaries

Keep the existing loopback session and same-origin boundary. The browser sends choices and connection IDs. Entry uses a fixed native password dialog on the workstation host. The server stores one key in the OS vault, addressed by a random account and a fingerprint of the configured provider, endpoint, protocol and authentication settings. Changes to the destination cannot silently rebind that key. The SQLite sidecar beside the selected workspace stores names, references, model presets and counters. It never needs a plaintext key. Only server-defined profiles supply endpoints, headers or environment variable names.

An ordinary server starts from the original CLI selection each time. Model activation requires an explicit action. A server explicitly started with the mock profile stays locked, including the review pilot. An open browser receives a revision when loading the current selection. Changes invalidate stale dispatches. Running work retains its model pair. Future attempts use current credential values and limits. A saved preset carries no grants or automatic activation.

HAL and SAL use separate adapters. Both go through CHANDRA before transport. Sharing means resolving a single connection twice, with separate model and reasoning preferences. The model roles do not confer more permissions. The run options still decide whether to request SAL. Ordinary chat remains a HAL conversation.

A conditional SQLite update reserves host capacity for each approved attempt, including retries, across both roles and accounts using that host. Provider denial leaves mission capacity unchanged. A failure after reservation can consume capacity even without a response. These counters measure attempts and operator-defined reservations. They do not measure cash charges. Provider pricing, direct CLI calls and other workspaces are outside this local ledger.

## Portability

Use [Bun secrets](https://bun.com/docs/runtime/secrets) with no new package dependency. This runtime API is experimental. Windows entries use local persistence. Linux depends on the desktop secret service. Keep environment-based profiles available everywhere and fail closed when a selected vault key cannot be read. Avoid shell evaluation and putting key values in commands. Native system permissions and the local OS account remain trust boundaries. Test OS integration on each release platform.
