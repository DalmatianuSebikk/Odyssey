# Long-horizon offline checks

This evaluation is isolated from runtime code. Generate two new 50-turn synthetic missions, execute three configurations twice, then score independently. See [protocol](protocol.md) for the frozen decisions. The program opens no socket. It uses a gated in-process provider transport, local MLX generation and fresh SQLite files. Do not use production data.

## Prerequisites

Use Bun and an existing Python 3.11+ environment with the validated MLX VLM runtime on Apple Silicon. Supply a trusted local model directory containing the pinned manifest `weights.json` and `model/` and a trusted archived CTX-06 `src/` directory. The supplied baseline source runs as local code. A current source tree with reuse disabled is a different control. No packages, weights or historical builds are fetched.

## Run

From the checkout, with the local MLX Python environment selected, choose a new output directory outside the checkout.

```sh
python3 -B evaluation/long-horizon/study.py --model-lab "$QWEN_LAB" --baseline-src "$CTX06_SOURCE" --out "$NEW_STUDY"
python3 -B evaluation/long-horizon/score.py "$NEW_STUDY"
python3 -B -m unittest discover -s evaluation/long-horizon -p test_protocol.py
```

The runner freezes both code trees and the generation and scoring scripts. The source manifest and the prompt-only projection are sealed separately. Only the projection enters the worker. The worker never imports the answer oracle. A correction or initialization error is observable through the journal. Invalid or incomplete runs have no completed score. A rejected generation contributes zero. The first setup remains pending on the next distinct question until a successful commit.

The optional replay command also works on the original local study. It checks case and journal hashes and completeness. Hashes detect accidental changes and cannot attest to the source of a rewritten study. The output directory includes code and full synthetic transcripts. Treat any future non-synthetic study as private.

## Interpreting results

The raw score uses the unmodified model generation and finish state. The delivered score uses the committed response, including explicitly checked calculations. Ordinary scores exclude correction acknowledgments and exact-expression requests. The repeat count requires two equal committed answers. Compare prompt hashes and generated text separately when diagnosing MLX differences. Total input includes cached reads. Reasoning and cache writes are unknown when MLX omits them. The elapsed time field includes only synchronized local generation.

## Qwen4 thinking comparison

Use `matrix.py` for the separate 12-configuration study. It keeps the original CTX-06, the current chat defaults and a plain Qwen4 chat as three distinct arms. It omits the long-horizon experiment's optional answer isolation flag. Run inside the existing local MLX environment. Use a new directory outside the repository. Never supply an untrusted source tree.

```sh
python3 -B -m unittest discover -s evaluation/long-horizon -p 'test_*.py'
python3 -B evaluation/long-horizon/matrix.py --model-lab "$QWEN_LAB" --baseline-src "$CTX06_SOURCE" --out "$NEW_STUDY"
python3 -B evaluation/long-horizon/matrix.py --out "$NEW_STUDY" --score
```

The runner validates the pinned installation, snapshots both harnesses, then generates and seals two new ten-turn task sequences. For the plain model, the initial system message contains the full task JSON and the model receives prior successful exchanges. Each Odyssey arm receives the same initial task through its task interface and runs its native context management. Only successful final responses enter history. Each conversation starts fresh. Every case uses the same seed across arms. The second task reverses effort order. Arm order rotates. This is one pass per configuration.

| Effort | Template thinking | Maximum generated tokens |
|---|---|---:|
| off | Disabled | 512 |
| low | Enabled | 2,048 |
| high | Enabled | 4,096 |
| xhigh | Enabled | 8,192 |

These are shared generation budgets for reasoning, control tokens and the answer. No extra tokens are reserved or injected. Each rendered template must declare the selected effort and open or close the thinking segment as appropriate. The runner checks actual token counts and refuses to reduce the configured ceiling to fit the 16,384-token evaluation window. Decoding is greedy with 256-token prefill. The MLX worker runs locally with an isolated home, no provider credentials and no prefix reads. The historical transport is simulated in process. All completions come from the same real local model. A single unscored warm-up precedes the measured prompts.

`thinking.py` counts generated token IDs before the closing marker as reasoning. It discards that content and passes only the completed final answer to the harness. Reasoning is included in output. Visible tokens include final-segment whitespace. Control tokens include the closing marker and stop token when present. No answer is accepted on truncation, missing or repeated boundaries, or an empty final segment. There is no first-line fallback. The main score compares the complete, stripped, delivered answer to the oracle. Raw exact uses the model's final answer before any Odyssey calculation check. Wrapped describes a secondary check that tolerates one pair of bold or inline code delimiters. It never searches explanations for an answer.

Token efficiency uses total input plus all generated tokens, divided by correct delivered answers. Failed attempts count toward consumption. Times cover synchronized MLX generation, excluding process startup, orchestration and scoring. Different limits across levels prevent attributing a difference solely to the effort parameter. Two small related conversations cannot establish a stable ranking.

## Correction transition challenge

This separate runner exercises five new synthetic task families with two variants per family. It generates 100 distinct questions after freezing both sources and the evaluation scripts. Every case requires a decision. Forty also require a report of the previous and current setting. Thirty actually change a value and ten reaffirm it. The generator, reference calculations and parsing rules live outside Odyssey.

Run in the existing MLX environment with a trusted historical CTX-06 source tree and a new output directory outside the checkout.

```sh
python3 -B -m unittest discover -s evaluation/long-horizon -p 'test_*.py'
python3 -B evaluation/long-horizon/challenge.py --model-lab "$QWEN_LAB" --baseline-src "$CTX06_SOURCE" --out "$NEW_STUDY"
python3 -B evaluation/long-horizon/challenge.py --out "$NEW_STUDY" --score
```

Each of the two rounds uses exactly the same 100 questions in ten independent conversations, with a fresh process, model load, isolated temporary home and store per harness conversation. The second round reverses conversation and arm order while preserving turn order within each conversation. Identical seeds and greedy decoding test reproducibility. The worker receives only the task and operator turns. It generates one answer per attempt with no retry, truncation salvage or cross-arm cache. High allows 4,096 generated tokens and xhigh allows 8,192. Total output already includes reasoning. A truncated or invalid answer scores zero. No raw thinking segment is retained.

Primary accuracy uses exact stripped text, including both values and the result on a correction turn. Normalized accuracy additionally tolerates outer emphasis delimiters, Unicode minus signs and whitespace around separators. Only complete integer responses are parsed. The `pair` diagnostic checks just previous and active values on correction turns. The `result` diagnostic checks the last integer of a parsed response. Neither overrides exact accuracy. Repetition means two identical delivered answers, excluding missing pairs. `stableCorrect` requires both answers to be correct. Family order is sensor attestations, archive allocation, review scheduling, signal deviations and maintenance windows. Hashes detect accidental study changes. Prior run directories must never be reused.

For a stopped study with one complete round and an existing partial second journal, use the read-only command below. It checks the source and input seals, requires every coordinate in the first round, rejects duplicate or malformed attempts and reports repeat coverage separately. It records current journal hashes. Compare them against an independently retained archive if available. A stopped study has no completion seal and cannot be scored as a complete study.

```sh
python3 -B evaluation/long-horizon/challenge.py --out "$STOPPED_STUDY" --score-stopped
```
