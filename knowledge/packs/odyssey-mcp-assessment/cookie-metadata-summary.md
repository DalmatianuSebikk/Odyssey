# Owned cookie metadata summary

Method `owned-cookie-metadata-summary-v1` (1.0.0). The reviewed operation `mcp.invoke` (capability version 1) uses the isolated `odyssey-assessment-cookie-metadata` server, tool `cookie-metadata-summary` version 1.0.0, with MCP protocol 2025-06-18. It reads only projected synthetic evidence already acquired by the approved laboratory.

## Prerequisites and interpretation

The method requires three distinct, observed `web-acquisition-v1` response artifacts from the same authorized run, with exact evidence identifiers and content hashes. The tool summarizes resource identity, path, cookie flags and cookie state and returns the projected rows and counts of consistent, conflicting, absent and unknown state. Missing or unavailable evidence leaves this method incomplete.

The structured response is derived evidence. Verify it against the pinned primary observations and compare it with the independently checked Python analysis. Agreement between transformations of the same acquisition establishes reproducibility of the metadata, not independent target truth. A discrepancy needs investigation. The method establishes no exploitability, authentication or live-target finding.
