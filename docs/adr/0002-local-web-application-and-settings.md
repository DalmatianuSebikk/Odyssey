# ADR 0002 — Local web application and first-class settings

- Status: accepted
- Date: 2026-12-12
- Scope: product direction; documentation only, no implementation authorization

## Context

The user chose a web application with easy-to-change, well-implemented settings, then confirmed local-only use with no deployment requirement. The starter proposed a CLI baseline and a later TUI. OpenCode remains development tooling, not a runtime dependency.

## Decision

Deliver a local-only, single-user web application around an independent core, not a plugin. Replace the proposed M3 TUI with the web interface; preserve the M0 CLI baseline and core-first milestone order.

Do not add hosting, remote/LAN access or multi-user infrastructure. A future local server binds only to loopback and must enforce browser-request trust boundaries; loopback is not itself sufficient authorization.

Make settings an explicit application capability: implemented controls only, typed defaults and limits, core/server validation, safe local persistence, save/reset feedback and non-secret effective-settings snapshots per run. New defaults apply to new runs; security policy is not user-disableable. Detailed behavior now belongs in [UI principles → Application settings](../UI-PRINCIPLES.md#application-settings), relocated by the v0.2 documentation refactoring without changing this decision.

## Consequences

The browser adds local server and request-security work, deferred until the core baseline is stable. No deployment system or plugin integration is needed. A framework, exact settings schema and controls remain undecided; this decision does not authorize scaffolding, dependencies or application implementation. M0 remains offline, synthetic and read-only with respect to fixture inputs. Provider integration remains opt-in M1 work; browser loopback traffic does not authorize external target access.
