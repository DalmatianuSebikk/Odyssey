# ENG-04 · Reviewed terminal execution

**Status** Qualified for the owned synthetic terminal laboratory with the pinned Linux ARM64 worker and installed local Qwen model. [Plan](../plans/2026-12-21-odyssey-eng.md) · [Decision](../adr/0054-reviewed-terminal-tool.md) · [Measurements](../BENCHMARKS.md#eng-04-reviewed-terminal-composition).

## Delivered

| Package | Implementation |
|---|---|
| ENG-04.1 | Strict tool manifest and JSON formatting options, actual executable/module/image/environment qualification, immutable engagement pin, operator review and durable revocation |
| ENG-04.2 | Trusted argument vector adapter, real subprocess inside the existing qualified Python worker, exact input hashes, bounded streams, exit/cancellation/cleanup and recovery receipts |
| ENG-04.3 | Terminal laboratory selection, tool manifest and lifecycle, exact command preview, action/phase approval, bounded terminal results and digest-bound revocation in workstation and CLI |
| ENG-04.4 | HAL selection, AE-35 context compilation, MONOLITH receipts, independent DISCOVERY comparison, generated Python consuming the verified command artifact, adaptive repair, optional SAL and reviewed report |

The terminal profile acquires the three registered owned HTTP resources through ENG-03, runs the reviewed `json-format` tool, and analyzes the resulting evidence using model-authored Python. The real subprocess runs `/usr/local/bin/python3 -I -S -B -m json.tool` with typed sorting and indentation options inside the immutable worker. The tool has a 10-second execution cap, a combined 8 KiB stdout/stderr cap and at most three exact synthetic evidence inputs. A single terminal attempt is charged to the approved phase, including an unknown outcome. The tool review can be revoked using its exact digest. Subsequent dispatch and result commitment require a current review.

## Operator workflow

Use the Missions engagement form and select the terminal laboratory. Provide the immutable worker image, operator identity and installed local model. Phase mode authorizes the bounded approved plan, action mode exposes each exact executable action for approval. The terminal panel shows the qualified manifest, executable and argv, input pins, receipt status, duration, exit and bounded output. The report retains the original acquisition → command → Python lineage and includes the command verification in its reviewed export.

Reproduce the local qualification using the installed image and models.

~~~sh
bun --no-env-file run scripts/verify-engagement-terminal.ts \
  sha256:e97b88e416c3c01eb427b21fd8cd3ebf006e6ee38afcfcc3cae1c54ee2ab0a75 \
  qwen2.5:7b-instruct-q4_K_M qwen2.5:7b-instruct-q4_K_M
~~~

The last model argument enables a separate advisory SAL inference. The verification script saves the assessment receipts and reviewed Markdown/PDF to the printed temporary directory. The regular CLI accepts `engagement demo --terminal-lab` with the worker image, model, database, new mission, operator and `--confirm-lab`. To revoke an existing tool grant, use `engagement revoke-tool` with the mission, engagement, operator, database and exact `--tool-digest`.

The qualified tool is a local read-only JSON transformation of synthetic evidence. The shell, arbitrary executables, external target transport and operational extension tools remain outside this profile's capabilities. ENG-05 is the next cognitive-motor milestone.
