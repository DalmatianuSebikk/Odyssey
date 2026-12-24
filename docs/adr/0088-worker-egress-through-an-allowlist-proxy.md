# ADR 0088 — A survey's scripts reach only the declared origins

Extends [ADR 0081](0081-field-web-isolated-python.md): a Python job in a field survey may use the network, and only to the origins the operator declared. Accepted 24 December 2026 on the operator's decision recorded in the [softening plan](../plans/2026-12-24-v0.1.1-guardrail-softening.md), Stage 3.

Amended by [ADR 0092](0092-worker-network-shell-and-plan-limits.md) (24 December 2026): the proxy also admits PyPI for a survey that allows package sources, and a job without a declared scope uses the worker's default Docker network instead.

## Context

The qualified worker ran with `--network=none`. No script could touch the target, so no scanner or client written in Python was useful in a survey. The operator wants scripts to reach the target; the product needs that reach to be narrower than the container's host network.

## Decision

- **Private network.** Each Python job that needs target access gets its own internal Docker network. Its only other member is an allowlist proxy started from the same pinned worker image, attached to that network as `odyssey-egress` and to the default bridge. The worker has no default route. The guest guard requires exactly one non-default route and exactly the `eth0` and `lo` interfaces, so a container with any other path out fails the job.
- **Proxy.** A standard-library Python program in the image. It forwards plain-HTTP requests to declared origins only, with the methods the scope's depth permits, refusing excluded paths, keeping a sliding window of 120 requests per minute per origin and bodies up to 1 MiB. It opens `CONNECT` tunnels to declared HTTPS origins and, at depth `full`, to declared plain-HTTP origins. Any other request is refused with 403 or 429 and a reason: `origin-not-declared`, `method-not-allowed`, `path-excluded`, `rate-limited`, `target-unreachable`, `body-too-large`, `malformed`, `busy`. Loopback origins (`127.0.0.1`, `localhost`, `::1`) mean the operator's own machine and are reached through `host.docker.internal`.
- **Policy from the pinned scope.** The workflow builds the proxy's policy from the engagement's scope: origins, the methods of its depth, its excluded paths and the rate. The operator supplies nothing per job.
- **Audit.** The proxy returns one entry per request, tunnel or refusal, with its moment relative to the job's start. The workflow writes one audit record per entry (`egress:worker.http`, allowed or denied with the reason), and the Python result's evidence carries a summary that the model sees.
- **Qualification.** A canary proves the boundary on the real worker: an allowed loopback origin answers through the proxy, a second port on the same host is refused, the internet has no route and `host.docker.internal` does not resolve. A worker that fails the canary stays qualified for offline Python and receives no network.

## Consequences

The container is no longer network-isolated during a survey's Python job. What bounds it is the proxy and the guest guard, both checked per job by inspection, and the proxy's source is a host-owned constant sent at container creation.

Limits, to be read as part of the rule: methods and excluded paths are enforced for plain-HTTP requests only; an HTTPS tunnel is opaque and is counted per connection, not per request. An IPv6 loopback origin maps to the host's IPv4 gateway. Each job with network access costs one to two seconds of container start-up, and qualification now takes about eleven seconds. The worker's environment digest changed with this work, so laboratory engagements created before it need re-authorization.

Validation: `bun check` (599 files); `bun test` (2,156 passed across 216 files), including the proxy program run on the host against two local servers. On this machine's Docker the qualification passed with the canary, and one job reached an allowed loopback server, was refused for a second port and for POST under a GET-only method set, and left no container or network behind.

[ADR 0089](0089-worker-tools-and-inventory.md) · [Code map](../CODEMAP.md#field-web-engagement)
