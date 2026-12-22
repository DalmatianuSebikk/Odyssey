# Offensive tooling survey · free editions only

**Status — survey, not an integration.** Nothing here is installed, registered, enabled or run. Cybermes alone is a good checklist for web recon and fuzzing, but it covers no other assessment kind and does not fit the planned execution model without a new review.

## 1. Purpose and rules

- Free, open-source or community editions only; commercial editions and the features that depend on them are out.
- The operator installs every tool explicitly, later. Nothing third-party runs before then; this document changes nothing in the checkout.
- Capability is not admissibility: transport and policy follow sections 7.1 and 7.2 of the [execution plan](../plans/2026-12-21-odyssey-eng.md).
- **L**: lead-verified on 2026-12-22, cited not re-verified. **S**: checked against the owner's repository on 2026-12-22. Uncheckable claims say **unverified**.

## 2. How Odyssey would reach a tool

| Transport class | What it means | When it can qualify |
|---|---|---|
| **A — HTTP/HTTPS through the gateway** | Every request passes the gateway, which shows it to the policy engine first. | First wave. |
| **B — Raw socket (deferred)** | The tool opens its own TCP/UDP sockets (nmap, masscan, naabu, dnsx, SMB, LDAP, Kerberos). It cannot pass the HTTP gateway and needs the later lower-level gateway. | Later. |
| **C — Local static analysis** | Reads files, images, repositories or logs; no target network. Database downloads are separate, gateway-visible requests. | Any time; lowest effect. |

"Official MCP in free edition?" is included because the owner asked. **No\***: no MCP in the README and no MCP repository in the vendor's GitHub organisation on 2026-12-22.

MCP is not the organising principle. It carries a call but says nothing about network effect, and plan §7.2 treats unreviewed capability metadata as untrusted, so transport and effect decide admissibility. Most free tools ship no official MCP, and a wrapper adds an unpinned process that plan §7.1's `command.run` does not need: it reaches any CLI with an explicit argument vector.

## 3. Survey by assessment kind

### (a) Web bug bounty and external pentest: recon and fuzzing

| Tool | Latest version (date) | Licence | Transport class | Official MCP in free edition? | What it gives Odyssey | Notes |
|---|---|---|---|---|---|---|
| subfinder | v2.17.0 [L2] | MIT | A (third-party sources) | No [L9] | Passive subdomains for scope | Approve sources; each learns the target name. |
| httpx | v1.12.0 [L3] | MIT | A | No [L9] | Live-host, technology, TLS inventory | Default 150 req/s [L20]; pin the engagement limit. |
| katana | v1.8.0 [L4] | MIT | A | No [L9] | Scoped crawl; endpoint seeds | Default 150 req/s [L20]; explicit scope fields. |
| ffuf | v2.3.0 [L6] | MIT | A | No [L9] | Content and parameter fuzzing | On the owner's machine [L21]. Uncapped [L20]: force a rate. |
| nuclei | v3.11.1 [L1] | MIT | A for HTTP templates; others B | Yes — vendor-hosted remote MCP [L8] | Templated known-issue checks, structured evidence | Templates are code: pin a version, exclude intrusive and DoS. Blind checks need interactsh v1.4.1 [L5]: self-host or disable. |
| nmap | 7.993 (2026-10-23, changelog) [S20] | NPSL (custom, GPL-compatible) | B | No [L9] | Port, service, version inventory | Stable or beta: unverified. |

Also checked, No\*: class B — naabu v2.8.0 (MIT), dnsx v1.3.1 (MIT), masscan 1.3.2 (AGPL-3.0, 2021); mixed A/B — Amass v5.1.3 (Apache-2.0) [S1–S3, S21].

### (b) API testing

| Tool | Latest version (date) | Licence | Transport class | Official MCP in free edition? | What it gives Odyssey | Notes |
|---|---|---|---|---|---|---|
| Schemathesis | 4.36.5 (2026-12-22) [S4] | MIT | A | No\* | Schema-generated checks with replayable failures | Sends real requests; opt-in as in (c). |
| OWASP ZAP | v2.17.0 [L7] | Apache-2.0 | A (own proxy) | Yes — official MCP Integration add-on, alpha 0.5.0 (2026-12-02) [L7] | Passive and active scan, API import, scripted authentication | No target-app authentication in the add-on yet [L7]. |

Also checked, A: mitmproxy 12.3.2 (MIT), full traffic capture as evidence, community MCP add-ons only [S6]; RESTler 9.3.1 (MIT; no release since 2025-01) [S5]; Bruno 4.4.0 (MIT), file-based API collections [S7], both No\*.

### (c) Active web exploitation — requires explicit opt-in

| Tool | Latest version (date) | Licence | Transport class | Official MCP in free edition? | What it gives Odyssey | Notes |
|---|---|---|---|---|---|---|
| sqlmap | 1.10.12 (2026-12-03) [S8] | GPL-2.0-or-later with clarifications | A | No [L9] | SQL injection detection, DBMS fingerprint | Schema must forbid dump, file-write and OS options. |
| dalfox | 2.13.1 (2026-11-23) [S9] | MIT | A | Yes — built-in `mcp` subcommand [S9] | XSS analysis, SARIF output | MCP does not change the effect class. |
| ghauri | unverified | unverified | A (presumed) | unverified | SQL injection detection, sqlmap alternative | Repository not located on 2026-12-22; re-check. |

ZAP's active scan needs the same opt-in (see b). Also checked, A, No\*: commix v4.2 (2026-12-20), GPL-3.0 [S10].

### (d) CVE hunting: dependency/SCA, static analysis, binary and firmware

| Tool | Latest version (date) | Licence | Transport class | Official MCP in free edition? | What it gives Odyssey | Notes |
|---|---|---|---|---|---|---|
| OSV-Scanner | v2.7.0 [L16] | Apache-2.0 | C, plus OS.dev lookups over HTTPS | No\* | Lockfile and SBOM vulnerability matching | Pin a database snapshot. |
| Trivy | v0.76.1 [L17] | Apache-2.0 | C, plus database download | Yes — `aquasecurity/trivy-mcp` plugin [S47] | Filesystem, image and IaC findings | Plugin not mentioned in the Trivy README. |
| Ghidra | 12.2 (2026-10-22) [S16] | Apache-2.0 | C | No — NSA closed the request July 2026 [L9] | Headless decompilation and binary analysis | Community GhidraMCP (Apache-2.0) [L10] is a wrapper. |

Also checked, C, No\*: YARA v4.6.0 (BSD-3-Clause) [S18]; binwalk 3.1.0 (MIT) [S17]; FACT_core 4.4.1 (GPL-3.0) [S19]. Grype v0.121.1 with Syft v1.58.0 (2026-12-16), Apache-2.0: MCP availability unverified [L18][S46]. Static analysis for CVEs reuses the engines in (e).

### (e) Security code review

| Tool | Latest version (date) | Licence | Transport class | Official MCP in free edition? | What it gives Odyssey | Notes |
|---|---|---|---|---|---|---|
| Semgrep (OSS CLI) | v1.190.0 (2026-12-17) [S11] | LGPL-2.1 | C | Yes — Semgrep MCP Server inside the OSS CLI [S11] | Taint and pattern rules, SARIF | Rules and registry access are pinned inputs. |
| zizmor | v1.33.1 (2026-11-22) [S14] | MIT | C | No\* | GitHub Actions workflow review | Supply-chain focus. |

Also checked, C, No\*: Bandit 1.9.4 and gosec 2.31.0 (Apache-2.0, one language each) [S12, S13]; checkov 3.4.15 (Apache-2.0, IaC) [S15].

### (f) Internal network and Active Directory red team

| Tool | Latest version (date) | Licence | Transport class | Official MCP in free edition? | What it gives Odyssey | Notes |
|---|---|---|---|---|---|---|
| Impacket | 0.13.1 (2026-05-19) [S23] | Apache-1.1 text renamed for Impacket | B | No\* | Python SMB, LDAP and Kerberos primitives | Ships credential tools; schema must exclude them. |
| BloodHound CE | v9.11.2 (2026-12-16) [S25] | Apache-2.0 | C for analysis; collectors B | No\* | Attack-path graph | Only the graph analysis is near-term. |

Also checked, B, No\*: NetExec v1.5.1 (BSD-2-Clause; needs credentials, so a credential-handling policy comes first) [S22]; Certipy 5.1.0 (MIT; ADCS enumeration, opt-in) [S24]. Credential-access tools such as Responder v3.2.2.0 (GPL-3.0) [S26] stay out while the reviewed profile excludes credential collection.

### (g) Cloud

| Tool | Latest version (date) | Licence | Transport class | Official MCP in free edition? | What it gives Odyssey | Notes |
|---|---|---|---|---|---|---|
| Prowler | 5.55.0 (2026-12-11) [S27] | Apache-2.0 | A (provider APIs) | Yes — "Prowler MCP Server" for Lighthouse, per README [S27] | Multi-cloud configuration audit | Works without Prowler Cloud: unverified. |

Also checked, A, No\*: cloudfox v2.0.5 (MIT; read-only permission mapping) [S29]; ScoutSuite 5.14.0 (GPL-2.0; no release since 2024) [S28]; Pacu 1.7.0 (BSD-3-Clause; AWS exploitation, opt-in) [S30]; Stratus Red Team v2.39.0 (Apache-2.0; detonates techniques in your own account, opt-in, billable) [S31]. Every cloud row needs operator-supplied credentials: a policy decision of its own.

### (h) Mobile

| Tool | Latest version (date) | Licence | Transport class | Official MCP in free edition? | What it gives Odyssey | Notes |
|---|---|---|---|---|---|---|
| MobSF | v4.7.1 (2026-12-07) [S32] | GPL-3.0 | C; dynamic mode opt-in | No\* | Android and iOS static, dynamic and API analysis | Dynamic mode runs the app: isolated worker. |

Also checked, C, No\*: jadx 1.5.7 and Apktool 3.0.3 (Apache-2.0) [S33, S34]; Frida 17.32.2 (wxWindows Library Licence 3.1; runtime instrumentation on a device, opt-in) [S35].

### (i) Secrets exposure

| Tool | Latest version (date) | Licence | Transport class | Official MCP in free edition? | What it gives Odyssey | Notes |
|---|---|---|---|---|---|---|
| gitleaks | unverified | MIT [L14] | C | No\* | Repository and history secret scanning | Lead supplied the licence only. |
| TruffleHog | unverified | AGPL-3.0 [L15] | C | No\* | Hundreds of detectors [S48] | Verification replays found credentials against providers [S48]: credential use, disable it. |

Also checked, C, No\*: Nosey Parker v0.24.0 (Apache-2.0; no release since 2025) [S36].

### (j) OSINT and attack surface

| Tool | Latest version (date) | Licence | Transport class | Official MCP in free edition? | What it gives Odyssey | Notes |
|---|---|---|---|---|---|---|
| theHarvester | 4.11.1 (2026-06-03) [S37] | GPL-2.0 | A, some DNS | No\* | Names, emails and hosts from public sources | Third-party sources learn the target. |

Also checked, A, No\*: SpiderFoot 4.0 (MIT; last release 2022) [S38]; maigret v0.6.6 (MIT; username-to-profile mapping, personal data) [S39].

### (k) Defensive validation (blue/purple)

| Tool | Latest version (date) | Licence | Transport class | Official MCP in free edition? | What it gives Odyssey | Notes |
|---|---|---|---|---|---|---|
| Sigma rules + Chainsaw | r2026-07-01 (2026-07-09); v2.18.1 (2026-11-29) [S40][S41] | Rules: Detection Rule License 1.1 (free, not OSI); Chainsaw GPL-3.0 | C | No\* | Offline detection matching over event logs | Proves a detection fires before a live purple-team run. |
| Velociraptor | 0.77.6 (2026-12-22) [S45] | AGPL-3.0 | Server API (mTLS gRPC) plus endpoint agents | Yes — official `velociraptor mcp`, tiered read/collect/hunt/query [S45] | Endpoint collection and DFIR | Needs a deployed server; not gateway traffic. |

Also checked, No\*: Atomic Red Team (MIT; no releases, rolling `master`; ATT&CK technique tests that execute on the endpoint, opt-in) [S42]; Suricata 8.0.9 (GPL-2.0) and Zeek 9.0.2 (BSD), passive sensors that send nothing [S43, S44].

## 4. Cybermes alone: what it covers and what it leaves

Cybermes v3.5.1 (Apache-2.0) [L19] is a native Go MCP server with 18 tools: HTTP probe, crawl, subdomain discovery, nmap, nuclei, endpoint fuzzing, secret scanning, payload search, 200+ playbooks and scope validation. That covers most of (a) by delegation and one row of (i).

1. **Missing backends.** It needs nmap, nuclei, subfinder and ffuf installed [L19]; the owner's machine has only ffuf [L21].
2. **Kinds not covered.** No API testing, exploitation, SCA, SAST, binary, AD, cloud, mobile or blue/purple work.
3. **Policy fit.** It runs those backends as child processes behind JSON-RPC over stdio launched with `npx` ([M3.2B-3 §13](../milestones/M3.2B-3.md)). That traffic bypasses the planned HTTP gateway and its raw-socket tools have no enforceable destination profile; plan §7.2 admits an MCP tool to automatic execution only when its side effects can be independently bounded.
4. **Existing decision.** The informational client refuses `tools/*` before transport ([ADR 0017](../adr/0017-m32b2-extension-catalogue-knowledge-connectivity-and-informational-mcp.md), decision 7) and the catalogue refuses `mcp-server.cybermes` at revision `657b5b2` ([M3.2B-2](../milestones/M3.2B-2.md)). Later use is a new review of the current revision under the executable-MCP rules, not a reversal.

Verdict: a useful reference for what a web recon-and-fuzz stage should contain; not the tool layer.

## 5. What to leave out and why

| Category | Examples | Why |
|---|---|---|
| C2 frameworks | Caldera, Sliver, Mythic | Post-exploitation persistence and credential collection. the reviewed profiles exclude both; an assessment harness is not a C2. |
| Aggregator and wrapper hubs | FuzzingLabs/mcp-security-hub [L11]; HexStrike AI as a 150+ tool hub [L12] | One process runs an unpinned tool set, so effects cannot be bound to one image digest (plan §7.1). |
| Other AI pentest agents | Strix, Shannon, PentAGI, PentestGPT [S49]; HexStrike AI as agent | A vendor's model loop would own scope and tool selection. HAL, SAL and CHANDRA own those; model suggestions confer no authority. |
| DoS tools and templates | Flooding tools; nuclei `dos` templates | Roadmap and non-destructive rule; no evidentiary value. |
| Commercial-only MCPs | PortSwigger/mcp-server (scanner and Collaborator need Burp Professional) [L13] | Owner's free-edition rule. |

## 6. Suggested order of later qualification

First five, all class A:

1. **httpx** — every later tool needs a verified live-host inventory, and it sets the request-rate pin the others copy.
2. **subfinder** — fills the scope passively, before any request touches the target.
3. **katana** — turns hosts into endpoints and seeds fuzzing.
4. **ffuf** — already installed [L21]; first real test of a forced-rate argument schema.
5. **nuclei** — highest yield per request; template pinning and tag exclusion qualified here are reused by (d) and (k).

Then ZAP passive scan; the opt-in tools from (c) and Schemathesis; class C tools that need no target network (gitleaks, OSV-Scanner, Semgrep, YARA); class B only after the lower-level gateway (naabu, nmap, dnsx); the rest by engagement demand.

## 7. Sources

Lead-verified on 2026-12-22 (cited as given):

- [L1] https://github.com/projectdiscovery/nuclei [L2] https://github.com/projectdiscovery/subfinder [L3] https://github.com/projectdiscovery/httpx [L4] https://github.com/projectdiscovery/katana [L5] https://github.com/projectdiscovery/interactsh [L6] https://github.com/ffuf/ffuf [L7] https://github.com/zaproxy/zaproxy and https://www.zaproxy.org/addons/ [L8] https://mcp.projectdiscovery.io/mcp
- [L9] https://github.com/NationalSecurityAgency/ghidra (request closed as not planned, July 2026; same absence for nmap, sqlmap, ffuf, subfinder, httpx, katana, masscan) [L10] https://github.com/LaurieWired/GhidraMCP [L11] https://github.com/FuzzingLabs/mcp-security-hub [L12] https://github.com/0x4m4/hexstrike-ai [L13] https://github.com/PortSwigger/mcp-server
- [L14] https://github.com/gitleaks/gitleaks [L15] https://github.com/trufflesecurity/trufflehog [L16] https://github.com/google/osv-scanner [L17] https://github.com/aquasecurity/trivy [L18] https://github.com/anchore/grype [L19] https://github.com/Zyrexnn/Cybermes [L20] default rates from the repositories above [L21] owner's machine, reported by the lead

Checked 2026-12-22 against the owner's repository (release feed or tag, `LICENSE` at HEAD, README):

- [S1] https://github.com/owasp-amass/amass [S2] https://github.com/projectdiscovery/naabu [S3] https://github.com/projectdiscovery/dnsx [S4] https://github.com/schemathesis/schemathesis [S5] https://github.com/microsoft/restler-fuzzer [S6] https://github.com/mitmproxy/mitmproxy (issue 7656 left MCP to community add-ons) [S7] https://github.com/usebruno/bruno [S8] https://github.com/sqlmapproject/sqlmap [S9] https://github.com/hahwul/dalfox [S10] https://github.com/commixproject/commix
- [S11] https://github.com/semgrep/semgrep [S12] https://github.com/PyCQA/bandit [S13] https://github.com/securego/gosec [S14] https://github.com/woodruffw/zizmor [S15] https://github.com/bridgecrewio/checkov [S16] https://github.com/NationalSecurityAgency/ghidra [S17] https://github.com/ReFirmLabs/binwalk [S18] https://github.com/VirusTotal/yara [S19] https://github.com/fkie-cad/FACT_core [S20] https://nmap.org/changelog.html
- [S21] https://github.com/robertdavidgraham/masscan [S22] https://github.com/Pennyw0rth/NetExec [S23] https://github.com/fortra/impacket [S24] https://github.com/ly4k/Certipy [S25] https://github.com/SpecterOps/BloodHound [S26] https://github.com/lgandx/Responder [S27] https://github.com/prowler-cloud/prowler [S28] https://github.com/nccgroup/ScoutSuite [S29] https://github.com/BishopFox/cloudfox [S30] https://github.com/RhinoSecurityLabs/pacu
- [S31] https://github.com/DataDog/stratus-red-team [S32] https://github.com/MobSF/Mobile-Security-Framework-MobSF [S33] https://github.com/skylot/jadx [S34] https://github.com/iBotPeaches/Apktool [S35] https://github.com/frida/frida [S36] https://github.com/praetorian-inc/noseyparker [S37] https://github.com/laramies/theHarvester [S38] https://github.com/smicallef/spiderfoot [S39] https://github.com/soxoj/maigret [S40] https://github.com/SigmaHQ/sigma
- [S41] https://github.com/WithSecureLabs/chainsaw [S42] https://github.com/redcanaryco/atomic-red-team [S43] https://github.com/OISF/suricata [S44] https://github.com/zeek/zeek [S45] https://github.com/Velocidex/velociraptor and https://docs.velociraptor.app/docs/server_automation/mcp [S46] https://github.com/anchore/syft [S47] https://github.com/aquasecurity/trivy-mcp [S48] https://github.com/trufflesecurity/trufflehog README [S49] https://github.com/usestrix/strix, https://github.com/KeygraphHQ/shannon, https://github.com/vxcontrol/pentagi, https://github.com/GreyDGL/PentestGPT

One discrepancy for the lead: release feeds seen during the README checks showed newer tags than L16–L18 (OSV-Scanner v2.8.1, 2026-12-22; Trivy v0.77.0, 2026-12-01; Grype v0.124.0, 2026-12-17). The lead's values are kept in the tables; confirm which to pin.
