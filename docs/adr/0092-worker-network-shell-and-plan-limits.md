# ADR 0092 — The worker gets a network, a shell and the plan's limits

Amends [ADR 0052](0052-isolated-python-assessment-worker.md) and extends [ADR 0088](0088-worker-egress-through-an-allowlist-proxy.md). Accepted 24 December 2026 on the operator's decision, in the [softening plan](../plans/2026-12-24-v0.1.1-guardrail-softening.md), inventory row "Python worker": give the Docker machine network, since it is already an isolated environment.

## Context

Every worker job ran with `--network=none` unless a survey declared a scope. Chat Python could not reach anything, so it could not fetch a page or install a package. The worker's limits were sized for a lab script: 64 KiB of source, 2 MiB of payload, 256 KiB of output, one minute, 512 MiB of memory, 64 processes and one CPU.

## Decision

- **Three network modes, exactly one per job.** `offline` keeps `--network=none` and its guard. `egress` is ADR 0088: a declared scope, a private network and the allowlist proxy. `bridge` is new: a job with no declared scope runs on Docker's default bridge network. Its guest guard requires a default route and exactly the `eth0` and `lo` interfaces. A job that names both `egress` and `bridge` is refused before Docker is called.
- **What the bridge reaches.** The container is the boundary. The operator's own machine is `host.docker.internal`; public sites are reached by host name. The capability report says whether direct network is available on this worker, and the tool description tells the model.
- **Command jobs.** A job may carry one `command` instead of Python source. The watchdog runs it with `/bin/sh -c` inside the same confined container, as UID 65534 with every capability dropped. Its `source` is empty, it has no inputs, and its `scriptDigest` is the digest of the command line.
- **The plan's limits.** Source 256 KiB, payload 16 MiB, output 64 KiB, command 16 KiB, timeout ten minutes, memory 2 GiB, 512 processes, 4 CPUs, 1,024 file descriptors and 512 MiB of scratch. A new executable directory `/odyssey-tools` (256 MiB) is on the model's `PATH` and its `py` subdirectory is on `PYTHONPATH`, so a job can install and import a package.
- **Package sources through the proxy.** A survey job may set `packageSources`; the proxy then also admits `pypi.org` and `files.pythonhosted.org`. Survey scripts and commands set it.
- **Provider response cap.** 16 MiB (was 4 MiB), the plan's "Provider adapter" row.
- **Qualification.** Two canaries were added beside the existing ones: `bridgeNetwork` (the job reaches the operator's machine through `host.docker.internal` and does not reach it on its own loopback) and `commandShell` (`printf` runs). The offline-job checks, including `noNetwork`, stay for offline jobs.

## Consequences

Chat Python is no longer networkless. What bounds it is the container's confinement, not a missing network. A survey's jobs are unchanged in kind: they still reach only the declared origins, plus PyPI.

The worker's environment digest changed, so laboratory engagements created before this change need re-authorization. The image did not change.

Validation: `bun check` (603 files); `bun test` (2,182 passed across 218 files). On this machine's Docker, the qualification passed every check in 11.3 s; a bridge job reached an HTTP server on the operator's machine in 288 ms and could not reach it on its own loopback; a command job ran `curl` in 276 ms; a command job through the survey proxy answered 200 for GET and 403 for POST and for an undeclared port; `pip install --target /odyssey-tools/py six` took 774 ms on the bridge and 1.2 s through the proxy with package sources; no container or network was left behind. Measurements: [Benchmarks](../BENCHMARKS.md#v030-worker-network-shell-and-commands).

[ADR 0093](0093-shell-commands-in-surveys-and-chat.md) · [Code map](../CODEMAP.md#field-web-engagement)
