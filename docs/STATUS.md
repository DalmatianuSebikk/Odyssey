# STATUS

_2026-12-24 · Odyssey v0.1.0 public source MVP_

**Milestone:** v0.1.0 public source baseline with authorized field web surveys, isolated Python analysis and a step menu that small local models can follow.

**Completed work**
- Field web surveys (ADR 0066); compact step menu with standard probes (ADR 0082, `f45acbe` to `f87f2de`).
- Isolated Python analysis in field missions (ADR 0081, `69a0741`); stored report verification (ADR 0080).
- Local model comparison on the field menu (`45cf2d9`).
- Liveness-aware provider waiting (ADR 0083): a model call is cut only when the provider sends nothing for 120 s, loopback requests are capped at 15 minutes and buffered OpenAI-compatible replies stream on the wire (`485396e`, `bef2158`, `a9a07ee`, `b8383e1`, `9bde70b`).
- Required field analysis (ADR 0084): `engagement create --require-analysis` withholds `done` and `review` until a program has run (`c422b85`, `9110e69`, `96245fd` and the docs commit).

**Active task:** none. Both changes are committed on `main` and pushed to GitHub.

**Relevant files:** `src/hal/provider/{transport,profile,adapter,assessment-menu,field-web-menu}.ts`, `src/hal/{types,runtime}.ts`, `src/harness/{engagement-desk,field-web-workflow}.ts`, `src/contracts/engagement.ts`, `src/cli/main.ts`, `docs/adr/0083-liveness-aware-provider-waiting.md`, `docs/adr/0084-required-field-analysis.md`, `docs/plans/2026-12-23-provider-liveness-and-required-analysis.md`, `docs/results/eng15-liveness-27b.json`.

**Validation:** `bun check` reports no type errors across 595 files. `bun test` passed 2,140 tests across 214 files with no failure. An owned loopback survey with the real Docker worker showed the 27B thinking model no longer hitting the 120 s timeout (longest step 178.5 s; one of two runs completed with a program saved and run); the 7B model behaved as before.

**Blockers / open items:** robots rules apply only to an observed `robots.txt`, which the model may skip; the 27B build spends its 1,536-token output budget on reasoning and fails those steps with "Incomplete provider reply"; the cloud coder profile keeps buffered calls non-streaming; a second local provider for model servers outside Ollama needs an ADR; no non-loopback target has been surveyed.

**Next action:** restart the running workstation; decide the robots ADR, the loopback MLX provider and a larger output budget for thinking models; add repeats and a deterministic score to model benchmarks.

See [OPERATIONS](OPERATIONS.md), [CHANGELOG](../CHANGELOG.md) and [ROADMAP](ROADMAP.md).
