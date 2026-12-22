# ADR 0008: M2 local web interface, SSE streaming and cooperative cancellation

- **Status:** Accepted (implemented and verified offline; live provider testing awaits operator API key)
- **Date:** 2026-12-13
- **Related:** [ADR 0002](0002-local-web-application-and-settings.md), [ADR 0006](0006-m1-provider-adapters-egress-and-conversations.md), [ADR 0007](0007-m2-domain-generalization-and-operator-read-models.md), [ROADMAP](../ROADMAP.md), [UI-PRINCIPLES](../UI-PRINCIPLES.md), [SECURITY](../contracts/SECURITY.md)

## Context

The initial roadmap deferred the entire local web interface to M3. Bringing the initial local web workstation into M2 gives operators immediate visibility into HAL conversations, real component states (HAL, SAL, AE-35, MONOLITH, CHANDRA, DISCOVERY), telemetry, missions, investigations, evidence and logs while preserving M0/M1/M2 core boundaries, CLI parity and CHANDRA enforcement.

The M2 web directive preferred React, TypeScript, Vite, Tailwind CSS, Lucide and Recharts *if compatible with the existing repository*, while also requiring zero duplicated business logic, no second persistence layer, no heavyweight dependencies without justification, loopback-only local execution, strict CSP (`default-src 'self'`), and preservation of existing M0/M1/M2 tests (including `test/web/web.test.ts` static DOM safety checks prohibiting `innerHTML`, inline scripts and external origins).

## Decisions

1. **Move initial local web interface into M2 without dropping core milestones.** M2 now spans domain generalization (`phishing-website-analysis`, `source-code-review`), component integration (including SAL selective review where wired), and the initial local web workstation. M3 focuses on advanced operator experience, richer visualization, interactive annotations and expanded investigation capabilities.
2. **Zero-dependency modular ES frontend over existing `Bun.serve` loopback server.** Rather than introducing a Node/Vite/React/Tailwind/Recharts build pipeline into a zero-dependency Bun repository, the M2 web UI is implemented as modular native ES modules under `src/web/static/` (`index.html`, `styles.css`, `icons.js`, `markdown.js`, `charts.js`, `inspector.js`, `views.js`, `app.js`) served directly by `odyssey serve`.
   - Implements the ODYSSEY charcoal/graphite/red-optical design tokens, 4-region collapsible shell, CSS radial-gradient HAL optical lens, Lucide-style vector icons, safe DOM-built Markdown renderer (zero `innerHTML`), and SVG telemetry/evidence charts.
   - Keeps `src/web/api.ts` and `src/web/inspect.ts` framework-agnostic so a React/Vite client can be substituted later without modifying core runtime or API contracts.
3. **Thin read-model and SSE boundary.** `src/web/inspect.ts` projects persisted MONOLITH state, CHANDRA policy/audit, AE-35 accounting, HAL status, SAL review availability and DISCOVERY registrations into typed JSON responses without duplicating business logic or adding a second store. Unimplemented capabilities (skills, MCP integrations, operator annotations) are explicitly reported as `not-implemented` or `planned`.
4. **Real SSE streaming and end-to-end `AbortSignal` cancellation.** `POST /api/chat/stream` streams HAL output as Server-Sent Events (`start`, `delta`, `done`, `error`) with a server-issued `X-Odyssey-Request-Id`. `POST /api/chat/cancel` (and client disconnect via `request.signal`) triggers an `AbortController` plumbed through `OdysseyHarness.chat` → `HalRuntime.execute` → `ProviderHalAdapter` → `ProviderTransport`, terminating in-flight provider requests and stopping retries with `errorCode: "cancelled"`.
5. **Retained security and trust boundaries.** Loopback-only binding (`127.0.0.1`), per-process `x-odyssey-session` token, strict same-origin + JSON checks on mutations, strict CSP (`default-src 'self'`, `frame-ancestors 'none'`), no server-side credentials in browser payloads or storage, and full CHANDRA mission isolation and fixture confinement remain enforced on every endpoint.

## Consequences

- `odyssey serve` launches immediately with zero build step and zero third-party runtime dependencies.
- All 8 static frontend modules pass automated static-safety checks (no `innerHTML`, `outerHTML`, `eval`, inline scripts or external URLs).
- CLI (`odyssey`) and web UI share the same `OdysseyHarness`, `MonolithStore`, `ChandraSupervisor`, `HalRuntime` and `StaticDomainRegistry` services.
- Interactive operator annotations, editable hypotheses, custom model/provider editing UI and richer force-directed graph views remain explicitly deferred to M3.
