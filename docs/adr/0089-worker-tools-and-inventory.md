# ADR 0089 — Real tools in the worker, each with a purpose

Extends [ADR 0088](0088-worker-egress-through-an-allowlist-proxy.md). Accepted 24 December 2026 on the operator's decision recorded in the [softening plan](../plans/2026-12-24-v0.1.1-guardrail-softening.md), Stage 4.

Amended by [ADR 0092](0092-worker-network-shell-and-plan-limits.md) (24 December 2026): the limits follow the softening plan (2 GiB, 512 processes, 4 CPUs, 64 KiB of output, ten minutes) and a job may install packages into `/odyssey-tools`.

## Context

The worker image was `python:3-slim` and curl. A model asked to assess a target had nothing to assess with, and the product had no single place that said which tools exist, what each is for and when it misleads.

## Decision

- **One inventory.** `src/contracts/worker-tools.ts` lists every tool the image ships: curl, `requests`, `beautifulsoup4`, sqlmap 1.10.12, ffuf 2.1.0 and dirb. Each entry names its source, its executable, how its version is probed, its purpose, how it is used through the egress proxy and what it is not useful for. The inventory is the single source for three things: a test checks that the image build installs every entry, qualification probes each entry's version, and the survey prompt lists each tool the probe found. A tool absent from the image is never offered.
- **Image.** `scripts/security-worker/Dockerfile` stays on `python:3-slim` (Debian 13): apt curl and dirb, pip sqlmap, `requests` and `beautifulsoup4`, and a checksum-pinned ffuf release. The build command is unchanged: `docker build -t odyssey/security-worker:local scripts/security-worker`.
- **Raised limits.** Memory 512 MiB, scratch 64 MiB, 64 processes, 256 file descriptors; the proxy container keeps its smaller limits. A survey's Python job may run 60 seconds (was 30). The model's program runs with site-packages importable; the trusted PID 1 does not.
- **nmap is not shipped.** Measured in the image, it ignored its proxy setting and scanned the container's own network. A tool that can bypass the egress proxy has no place in the image.

## Consequences

The image grew from 227 MB to 312 MB and must be rebuilt after this change; a running workstation needs a restart to load the new code and image. The proxy's rate and the 429 answer are stated in the prompt so the model can pace a tool. Findings from these tools are the model's interpretation of tool output; the deterministic checks remain the verified record.

Two measurements behind the inventory's guidance: ffuf makes no request without `-x`, and sqlmap sent ninety requests in about a second and a half without a delay, which is why its entry tells the model to add one.

Validation: `bun check` (601 files); `bun test` (2,160 passed across 217 files). On the rebuilt image qualification reported all six tools and one job ran curl, `requests` with `beautifulsoup4`, ffuf and dirb against a loopback server through the proxy, with every target request accounted for in the audit.

[Code map](../CODEMAP.md#field-web-engagement)
