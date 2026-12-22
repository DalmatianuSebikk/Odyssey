# ADR 0006: M1 opt-in HAL provider adapters, CHANDRA egress gating and persistent conversations

- **Status:** Accepted (implemented and verified offline with fake transport; live provider evaluation pending operator key)
- **Date:** 2026-12-12
- **Related:** [HAL](../components/HAL.md), [CHANDRA](../components/CHANDRA.md), [AE-35](../components/AE-35.md), [MONOLITH](../components/MONOLITH.md), [SECURITY](../contracts/SECURITY.md), [CONTEXT-ECONOMY](../contracts/CONTEXT-ECONOMY.md), [ADR 0005](0005-m0-harness-core-components-and-evidence-linking.md)

## Context

M0 delivered a zero-dependency offline harness with `MockHalAdapter` only. M1 requires opt-in, operator-customizable real LLM providers (including subscription/coding-plan API tokens such as Z.AI GLM Coding Plan and standard APIs such as OpenAI and loopback local models), streaming persistent conversations, model discovery and complete provider resource accounting — without coupling `MONOLITH`, `CHANDRA`, `AE-35`, `HAL`, `harness` or `CLI` to any specific domain, without weakening M0's offline default-deny posture, and without storing secrets in config, SQLite, prompts or audit logs.

## Decisions

1. **Model-independent HAL provider layer (`src/hal/provider/`):**
   - Support two standard HTTP wire protocols with zero third-party SDKs: `openai-compatible` (`/chat/completions`, `/models`) and `anthropic` (`/v1/messages`, `/v1/models`), both supporting bounded SSE streaming (`parseSseStream`) and non-streaming domain reasoning.
   - Ship four non-secret built-in presets: `zai-coding` (`https://api.z.ai/api/coding/paas/v4`, `glm-5.4`, `ZAI_API_KEY`), `zai-coding-anthropic` (`https://api.z.ai/api/anthropic`, `glm-5.4`, `ZAI_API_KEY`), `openai` (`https://api.openai.com/v1`, `gpt-4.1-mini`, `OPENAI_API_KEY`) and `local-openai` (`http://127.0.0.1:11434/v1`, `llama3.2`, no key).
   - User-defined profiles load from non-secret JSON (default `.odyssey/hal.json` or `--hal-config`). `parseHalConfigJson` rejects inline secret fields (`apiKey`, `token`, etc.), secret-bearing headers (`authorization`, `x-api-key`, etc.) and embedded URL credentials (`user:pass@host`). Credentials are resolved solely from named environment variables at invocation time.
   - Domain reasoning prompts (`src/hal/provider/prompt.ts`) remain strictly domain-independent, wrapping `HalTrustedFraming` separately from `UNTRUSTED_EVIDENCE_DATA_BEGIN/END` blocks and parsing strict JSON into untrusted `HalUntrustedOutput`.
2. **CHANDRA provider egress boundary (`src/chandra/`):**
   - Introduce capability `provider.inference`, explicitly excluded from `M0_DEFAULT_ALLOWED_CAPABILITIES` so M0 remains strictly offline by default. M0 forbidden capabilities (`network.fetch`, `advisory.fetch`, `shell.exec`, `credential.collect`, etc.) stay forbidden under M1 policies.
   - `ChandraSupervisor.authorizeProviderEgress` enforces mission scope, `provider.inference`, explicit `providerEgress.optIn`, unconditional denial of `non-synthetic-evidence`, allowed data classes (`synthetic-evidence`, `operator-conversation`), URL syntax without userinfo, `https:` scheme (allowing `http:` only for loopback hosts `localhost` / `127.0.0.1` / `[::1]`) and exact host/port allowlist membership, emitting a `"egress"` `AuditRecord` on every attempt (including retries).
   - `validateDraftEnvelope` accepts `attribution.actorKind: "model"` (requiring `syntheticMock === false` and non-null `modelIdentity`) and verifies draft attribution against `expectedAttribution` from the actual `HalRuntime` adapter identity (`attribution-identity-mismatch` on spoofing).
3. **Bounded persistent conversations and MONOLITH schema migration:**
   - Extend `MonolithStore` with `conversations` and `conversation_messages` tables and atomic `commitConversationTurn` (operator message + assistant message + usage + audits).
   - Migrate `usage_records` to support nullable `run_id` plus `conversation_id` so mission-level usage covers both assessment runs and persistent conversations. Existing M0 SQLite databases with `run_id TEXT NOT NULL` are automatically migrated inside a single SQLite transaction on store open (`migrateUsageRecordsIfLegacy`).
   - Extend `AE-35` with `compileConversationContext`, which retains system framing and the latest operator turn, selects history newest-first within `softBudget`, emits explicit `ContextOmission` entries for dropped older turns, and reports every breached limit (`hardLimit` and/or `modelContextCapacity`) for CHANDRA enforcement.
4. **Honest provider telemetry and usage accounting:**
   - Attach `ProviderCallTelemetry` (`requestCount`, `latencyMs`, `httpStatus`, `providerRequestId`, `streamed`, `rawUsage`) to `UsageRecord`, normalize OpenAI/Anthropic cache and reasoning fields with explicit overlap semantics, count every retry attempt and preserve `null` for unreported provider token counts.
5. **Single gated transport factory and offline test-suite network tripwire (incident follow-up):**
   - During initial M1 test execution, a dropped optional property (`baseTransport`) in `src/cli/main.ts` (`models` command) bypassed TypeScript excess-property checks inside a conditional spread, falling back to real `fetch` and sending an accidental HTTPS `GET` to `https://api.z.ai/api/coding/paas/v4/models` carrying only a synthetic fake test token (no operator keys or sensitive data were read or transmitted).
   - Resolved structurally by consolidating raw/fetch transport construction into `createGatedHalTransport` (`src/harness/provider.ts`), preloading a global `fetch` tripwire via `bunfig.toml` (`test/helpers/no-network.ts`) across all `bun test` runs, and adding regression tests confirming both the tripwire and fake transport routing.

## Consequences and unresolved issues

- **Benefits:** Any future provider implementing OpenAI-compatible or Anthropic Messages APIs works via profile config or CLI overrides without code changes; M0 workflows remain completely offline unless opted in; conversations, linked runs and usage accounting persist across CLI invocations in SQLite.
- **Unresolved / deferred:**
  - Live provider calls and real-model M1 quality/context benchmarks ([BENCHMARKS](../BENCHMARKS.md)) have **not** been executed yet because no live operator API key is configured.
  - Z.AI GLM Coding Plan endpoints (`/api/coding/paas/v4` and `/api/anthropic`) are documented by Z.AI for coding scenarios with dedicated coding-plan keys and officially supported clients; operators must verify their plan terms before using them with custom clients.
  - `SAL` selective review (M2/M3), additional domains (M2) and local web UI/settings (M3) remain unimplemented.
