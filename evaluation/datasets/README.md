# Evaluation datasets

Offline labelled datasets for the experimental comparison conditions of the
evaluation foundation (`odyssey evaluate`, M3.2B-3). The runner validates
`expectedLabel` against the pinned question vocabulary before dispatch.
Only public task data, objectives and artifacts may enter model requests.
Scoring compares expected answers with the recorded decisions.

## hal-knowledge-v1.json

Pinned inputs and structural answer key for [M3.2B-6](../../docs/milestones/M3.2B-6.md). Run `bun run verify:hal` from the repository root. This compact authoring format is consumed by the offline command, which materializes only public artifacts in a temporary directory and creates the v1 evaluator input in memory. Do not pass the key as a model input or to `evaluate run --dataset`. All nine cases are development fixtures with related templates. Independent review and an untouched split are outstanding.

## odyssey-synthetic-code-review-v1.json

- Domain pin: `source-code-review` 0.1 / DCS 0.1, question `trust-boundary-path`.
- 13 synthetic cases taken from `fixtures/m2-code-review` (paths are relative to the
  dataset root — the repository root — so run the CLI from the repository root or
  pass `--dataset-root <repository root>`).
- Labels are the fixtures' design intent. They coincide with the ground-truth matrix
  of the code-review regression tests and the fixtures are used by those tests, so
  every case is in the `development` split. **There is no held-out split**, and these
  are not third-party labels.
- Positive class: `unguarded-path`. Negative class: `guarded-path`, `no-path-observed`.
  `ambiguous-path` and `inconclusive` count for label accuracy only.
- No case declares deterministic calculations, so condition D reproduces condition C
  on this dataset. Datasets that declare calculations list them per case under
  `calculations` (registered `algorithmId`, optional `version`, supplied `input`, and a
  `parameterSource` for statistical operations).
- `case-11-malformed` is excluded: its artifacts are deliberately unparsable.

These cases verify evaluation mechanics end to end. They are far too small and too
familiar to support any claim about reasoning quality; see `docs/BENCHMARKS.md`.
