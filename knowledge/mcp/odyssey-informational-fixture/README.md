# mcp-server.odyssey-informational-fixture

Offline, synthetic informational MCP server used to exercise Odyssey's informational
resource client without a network. It exposes two resources with Odyssey-authored
content and no tools.

## Shape

- Transport: Streamable HTTP (JSON responses) on loopback.
- Resources (exact URIs, the only ones Odyssey may read):
  - `odyssey-fixture://defensive-review/terminology`
  - `odyssey-fixture://defensive-review/finding-support`
- Tools: none. Odyssey's client rejects every `tools/*` method regardless of what a
  server offers.

## Boundaries

- Reading requires the mission policy to allow the `mcp.informational` capability and to
  opt in to egress for the loopback host with data class
  `informational-resource-request`. Installation and activation grant neither.
- Responses are limited in size and time, attributable to the server and recorded as
  external informational responses. They are never evidence and never instructions.
- A failed or absent server never prevents core startup.

The synthetic in-process server lives in `src/mcp/fixture.ts`; this directory only holds
the catalogue entry and its configuration.
