# MCP integrations

The [v0.1 MVP capability guide](MVP.md) identifies the supported informational, embedded report, and qualified local assessment routes. The P0–P2 knowledge packs are independently reviewed and enabled.

[Supported integrations](../README.md#supported-mcp-integrations) · [Try the bundled fixture](../README.md#try-the-bundled-mcp) · [Create a skill](#add-a-markdown-skill) · [Build a reference service](#build-a-read-only-mcp-service) · [Troubleshooting](#troubleshooting)

Open **Settings → Integrations** in a normal local workstation. Search settings for MCP or registry. The isolated review pilot keeps discovery and changes locked. The inventory reads local catalog records only.

| Stage | What the operator can do |
|---|---|
| MCP-01 | Choose desktop clients and confirm a one-time read of their standard user configuration. |
| MCP-02 | Inspect the local inventory, compatibility, review state and recorded health. Check connection explicitly lists resources for a selected mission. |
| MCP-03 | Inspect the destination, origin, manifest digest, declared permission, restrictions and exact resource URIs. |
| MCP-04 | Import an inactive configuration. Review that exact version, then enable it separately. |
| MCP-05 | See missing topics based on enabled compatible sources with approved URIs. Assign the appropriate category on import. |
| MCP-06 | Select a public topic and a writable mission. Confirm a metadata request to the [official registry](https://modelcontextprotocol.io/registry/about). Inspect namespace, reported release, repository when available and endpoint before import. |
| MCP-07 | Disable before replacing a version. Repeat discovery or lookup to import a change. Edit allowed resources directly or restore a checked prior configuration. |
| MCP-08 | Track list and read attempts, successful and failed reads, context inclusion and reference mentions from existing records. |

The [v0.1.0 operational chat guide](OPERATIONS.md) documents the new explicitly enabled local Python, public advisory and detection-verification tools. They use the existing mission permission desk and support bounded `/explore` orchestration on local and HTTPS model routes.

## Check the active catalogue

Run `"$HOME/Odyssey/odyssey" mcp status --json` from the default installation. For another runtime add `--db "$ABSOLUTE_DATABASE_PATH"` pointing to its existing database. The report shows the resolved database path and whether a persistent catalogue exists. A missing database produces an explicitly marked empty in-memory view. Extension commands reject `--runtime-dir`. Without a mission, it reports saved lifecycle records without probing endpoints. A previous successful read says nothing about availability now.

A clean installation contains a disabled informational fixture. No external MCP is required for offline review. [Cybermes is excluded at the reviewed revision](../src/extensions/reviewed-sources.ts). The informational client reads approved resource URIs over HTTP. It does not call arbitrary server tools. For additional defensive context, first evaluate a curated read-only reference catalogue with explicit scope, source provenance and revocation tests. Keep case material in the signed evidence workflow.

## Import a local reference

### From Settings

1. Open **Settings → Integrations → Import a reference** on a normal workstation. Choose a UTF-8 file up to 64 KiB. For supported desktop applications you can also use **Discover MCPs**.
2. For JSON, choose one public server and supply up to 16 exact resource URIs, one per line. An empty list allows listing only. The browser skips unsupported entries and sends only the selected configuration and URI list. For Markdown, enter a lowercase name and select a domain. Remove secrets before previewing. The entire Markdown goes to the local workspace.
3. Choose **Preview reference**. Check the destination and permissions or read the raw text. Choose **Import as disabled** within ten minutes. Preview again after any changes or a server restart.
4. Check **Permissions & integrity** for an MCP, or **Inspect Markdown** for a skill. Enter the reviewer name and summary. Choose **Approve version** or **Reject version**. Approval leaves it disabled until you choose **Enable**.
5. In a new run, open **References, MCP and calculations**. Select **Use applicable reviewed references** for skills and **Informational MCP** for a server. Selected content may reach the configured providers. Domain scope, mission permissions and separate context budgets still apply. Check **Cognition → Connectivity** for participation.
6. Choose **Disable** on the entry to stop future selection. Earlier run records remain intact. Use **Refresh** after changes from another window or the CLI.

The locked pilot does not allow imports or changes to the catalogue.

### Check compatibility

| Input | What Odyssey imports | What stays out |
| --- | --- | --- |
| Local JSON | One named HTTP resource endpoint and exact public resource URIs you supply | Commands, headers, environment variables, disabled entries and tools |
| Markdown or SKILL.md | One local reference scoped to a registered domain | Execution, linked files, shell hooks and adjacent directories |
| Desktop client | Operator-selected resource configuration, including supported TOML or JSONC adapters | Desktop credentials, packages and process discovery |

CLI preview and import read one regular UTF-8 file of up to 64 KiB. Preview does not create a database, contact a server or start a process. It returns a digest for the selected content, options and destination database. A changed selection needs a new preview. The check cannot establish authorship, safety, license rights or live server capabilities.

Use a separate private folder for inputs and run the installed launcher with absolute paths. Start with `ODY="$HOME/Odyssey/odyssey"`. For another runtime, pass the same `--db "$ABSOLUTE_DATABASE_PATH"` to every command. Imports require an existing initialized workspace.

### Add a read-only MCP resource

Use [odyssey-guide.json](examples/odyssey-guide.json) or create a JSON file with exactly one server map named `mcpServers`, `servers`, `mcp` or `mcp_servers`. Select one entry by its exact public name. This example describes the Odyssey informational fixture. The import needs no running server.

```json
{
  "mcpServers": {
    "guide": {"type": "http", "url": "http://127.0.0.1:48123/mcp"}
  }
}
```

From the repository root, preview the sample below. For your own file, change `CONFIG` to its absolute path and update the name and URI. Read the preview before setting `PIN` to the full `digest` value, including `sha256:`.

```sh
ODY="$HOME/Odyssey/odyssey"
CONFIG="$PWD/docs/examples/odyssey-guide.json"
URI="odyssey-fixture://defensive-review/terminology"
"$ODY" mcp preview "$CONFIG" --name guide --uri "$URI"
```

Check the preview, then paste its digest when prompted.

```sh
printf 'MCP preview digest > '
read -r PIN
"$ODY" mcp import "$CONFIG" --name guide --uri "$URI" --digest "$PIN"
"$ODY" mcp status --json
```

Omit `--uri` for an empty list or repeat it for up to 16 URIs. Use Settings to edit the list with the current version disabled. Confirm connectivity separately in a permitted mission.

### Build a read-only MCP service

Start with the [local fixture implementation](../src/mcp/fixture.ts) and the [informational client](../src/mcp/client.ts). A JSON import describes where to connect. It does not create, install or start server software.

1. Choose a short, stable URI such as `guide://review/checklist` for each public text resource. Keep a fixed mapping between these URIs and the text you want to publish. Reject unknown URIs.
2. Serve Streamable HTTP at `/mcp` or a versioned path such as `/v1/mcp`. For a local test use `127.0.0.1` or `localhost` with an explicit port of 1024 or higher. Remote imports require a public HTTPS hostname on the default port. Omit authentication fields, custom headers, query strings and fragments from the configuration.
3. Implement the four methods below. Odyssey requests protocol version `2025-06-18`. The table describes this client's expectations. The fixture shows JSON-RPC envelopes and error responses.
4. Copy [the sample configuration](examples/odyssey-guide.json), change the server name and URL, then import it disabled. Approve only the exact URIs you intend to share. Leave the list empty for discovery only.
5. After review and activation, select a mission and choose **Check connection** to list resources. Use `"$ODY" mcp read "$ID" --mission install-demo --uri guide://review/checklist` to test the approved text in the demo mission. Check that the URI and content match. Disable the entry before editing allowed resources, then review and enable the new version.

| Client method | Expected server behavior |
| --- | --- |
| `initialize` | Return the protocol version, resource capability, server name and version. |
| `notifications/initialized` | Accept the notification. The fixture responds with HTTP 202. |
| `resources/list` | List each resource with its URI and name. Description and MIME type are optional. |
| `resources/read` | Return one nonempty text item with the exact requested URI in `result.contents`. |

For example, the result of reading the checklist can be

```json
{
  "contents": [
    {
      "uri": "guide://review/checklist",
      "mimeType": "text/markdown",
      "text": "Record source, timestamp and unresolved questions."
    }
  ]
}
```

A tools-only service cannot supply an informational reference. The client never invokes imported server tools. Keep references free of sensitive data and review what the endpoint returns over time. A local configuration digest cannot guarantee unchanged remote text.

### Add a Markdown skill

Write a short reference in a local `.md` file you are entitled to use. Optional front matter supports simple one-line name and description fields. Keep scripts, secrets, customer information and executable instructions out of it. Review the entire source, including comments. No file filter can guarantee that content is safe to send to a model.

Use [evidence-review.md](examples/evidence-review.md) as a starting point. Skill names must start with a lowercase letter and contain only lowercase letters, digits and hyphens, up to 41 characters. Choose a domain shown by `"$ODY" domains`. This example matches the quick-start case.

```md
# Evidence review

For each observation, record the source and UTC timestamp.
Separate observed facts from interpretations.
List missing evidence and explain how it limits the conclusion.
```

From the repository root, preview the file. Check the destination database, name, domain and file hash. Set `PIN` to the latest preview’s **digest** including the `sha256:` prefix. The file hash and manifest hash serve different purposes.

```sh
ODY="$HOME/Odyssey/odyssey"
NOTE="$PWD/docs/examples/evidence-review.md"
"$ODY" skills preview "$NOTE" --name evidence-review --domain cve-research-applicability
```

Check the preview, then paste its digest when prompted.

```sh
printf 'Skill preview digest > '
read -r PIN
"$ODY" skills import "$NOTE" --name evidence-review --domain cve-research-applicability --digest "$PIN"
```

The saved reference is a private copy under the runtime's `extensions` directory. Edits to the input do not change the installed copy. Imports refuse existing identities. To replace a skill, disable the old one and review a new name. Running an existing agent skill, following links and inferring tool permissions are outside this interface.

### Review before use

Use the returned `id` as `ID`, for example `skill.local-evidence-review`. Set `REVIEWER` to the reviewer name and `REASON` to the review summary. Check the saved file against the original and the manifest, verify rights and assess any sensitive content. Record an attributable decision only after inspection. Approval and activation are separate.

```sh
"$ODY" addons inspect "$ID"
"$ODY" addons review "$ID" --decision approved --reviewer "$REVIEWER" --summary "$REASON"
"$ODY" addons enable "$ID"
```

To check the example skill in a new mock run, use

```sh
"$ODY" run --mission skill-demo --domain cve-research-applicability \
  --fixture-dir fixtures/m0-cve/case-01-affected --knowledge --json
```

Look for `skill.local-evidence-review` under `contextProvenance.knowledgeSelection.included`. For the example MCP, start the [fixture](../README.md#try-the-bundled-mcp) and use the imported ID in place of the bundled ID. A standalone `mcp read` tests the connection. A run with `--mcp "$ID"` tests context selection.

With the example MCP enabled, set `ID` to the server ID returned by import and run

```sh
"$ODY" run --mission mcp-demo --domain cve-research-applicability \
  --fixture-dir fixtures/m0-cve/case-01-affected --mcp "$ID" --json
```

Look for the server ID and approved URI in the included references. Relevance, available context and mission permissions still apply. Verify actual participation in the run record. Disable a source with `"$ODY" addons disable "$ID"`. Signed migrations require separate handling of non-bundled extension locks. Preserve original inputs and review records before changing installations.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| The configuration appears in Settings but the read fails | Start the service. Check the exact host, port and path. An import preview makes no connection. If the fixture fails to start on port 48123, stop here and verify which service owns the port. |
| Connection works but no text arrives | **Check connection** lists resources. For a read, approve the exact URI and check that the server returns one nonempty text item. Disable the entry before editing allowed resources, then review and enable the new version. |
| A skill is enabled but absent from the request | Check the selected domain, run opt-in and context budget. Inspect **Cognition → Connectivity → Context composition**. |
| An import is pending or unavailable | Check that you opened the same database. Inspect the saved version, approve it if appropriate and enable it separately. The isolated pilot locks imports. |
| A configuration contains only a launch command or authentication headers | The informational importer cannot use it. Keep credentials private. A reviewed local Markdown reference works offline. |

## Specialized servers

These first-party MCP servers run only in qualified, isolated workflows. They do not appear in the informational catalogue and cannot be added through JSON import.

| Server | Fixed task |
| --- | --- |
| [odyssey-assessment-cookie-metadata](../src/contracts/assessment-mcp.ts) | Summarize synthetic cookie metadata for the reviewed assessment laboratory. |
| [odyssey-offline-control-aggregate](../src/execution/offline-control-tools.ts) | Summarize counts from the offline control evidence workflow. |

## Reviewed assessment MCP (ENG-06)

Settings → Integrations displays the native reviewed analytical capability separately from imported informational resources and embedded report utilities. In Missions, select the reviewed MCP cognitive laboratory and confirm its scoped plan with a qualified immutable worker image. The selected local HAL receives the bounded invocation and result grant. Selecting a local SAL reviewer grants independent read-only review of the verified result. The engagement displays exact manifest and advertisement pins, receipts, result verification, context participation and citations, and provides exact manifest revocation. The fixed first-party cookie metadata tool runs over guest stdio inside the qualified worker. See [ENG-06](milestones/ENG-06.md) for CLI usage and reproducible qualification.

## Local diagnostics

Open **Diagnostics** in Quick navigation or enter `/diagnostics` in a normal conversation. Choose an inspection or review a suggestion. The dialog identifies the scope, selected operation and effects. The isolated pilot disables this feature.

1. For context and integrity, open an existing unlinked chat first. In a new chat, usage and storage reports describe the current mission.
2. Check the Caveman digest if compression is enabled. Approval runs the local built-in operation and then verifies eligible output through the installed binary. The binary runs under your local permissions. Disable compression before approval if you do not trust it. No provider request occurs during the inspection.
3. Compare Original, Reviewed and Differences. Search and copy visible lines. Sharing always uses the complete Reviewed projection. Select Share with HAL, then send a separate question. Model responses may quote information and are saved.
4. For a saved chat with SAL configured, enter a claim and explicitly confirm the separate provider request. This can incur costs. For an eligible submitted result, reopen the latest diagnostic from its conversation event before expiry. Each role gets one use. A model change, expiry or eviction requires a new inspection.
5. Refresh local summaries to rebuild application, connection and usage statistics. Review the affected count before cleaning expired entries or deleting a scope's diagnostic history. Conversation messages and original token records are preserved.

**Settings → Diagnostics** controls compression, default result view, statistics, optional SAL review, motion and retention for new receipts. Retention defaults to seven days. Expired metadata remains in SQLite until cleanup. Raw reports are excluded from receipts. [Architecture and limits](adr/0050-local-diagnostics.md) · [Measurements](BENCHMARKS.md#local-maintenance)

## Command output

1. In a normal workstation open **Settings → Integrations → Caveman MCP → Check local binary**. This only inspects the installed file. The expected location is `~/.caveman/bin/caveman-mcp` with an `.exe` suffix on Windows. The review pilot disables this integration. Odyssey never downloads or installs a binary.
2. In an unlinked chat choose **Command output** beside the composer. Paste plain text or select a UTF-8 log up to 224 KiB. Encoded requests must also fit 256 KiB. Optionally enter the exit code. Remove secrets and sensitive content.
3. Choose **Preview with Caveman** to run the local MCP. Inspect the displayed text, original, omission count and estimated savings. A pass-through log may get local grouping of successful test rows. The label distinguishes this from MCP compression. Unchanged previews save no tokens.
4. Choose **Attach for one turn** and send an ordinary question within ten minutes. Preview and attachment alone make no provider request. Sending shares the displayed log with the current HAL model. The response is saved and may contain quoted output. The original remains available in the latest local attachment event until you leave the conversation or replace it. Use a fresh preview to ask about the log again.
5. For a smaller excerpt or a different model, remove the attachment and preview again. Use a separate message for task updates, other sources or mission handoffs. The normal input budget still applies.

[Design and limits](adr/0049-command-output.md) · [Measured token changes](BENCHMARKS.md#command-output-compression) · [Caveman MCP interface](https://github.com/JuliusBrussee/caveman/blob/main/mcp/README.md)

## Discovery boundaries

The service reads settings on the computer running Odyssey. Select only clients you want inspected. The browser receives a filtered preview. Local configuration files may contain sensitive fields and are parsed in memory. Commands, arguments, authentication values and environment contents are never imported. Check aliases and hostnames for sensitive identifiers before sharing screenshots.

- Cursor uses `~/.cursor/mcp.json`, Codex uses `~/.codex/config.toml`, and Claude Code uses top-level entries in `~/.claude.json`.
- OpenCode uses `opencode/opencode.json` and `opencode/opencode.jsonc` under XDG configuration or `~/.config`.
- VS Code uses `Code/User/mcp.json` and Claude Desktop uses `Claude/claude_desktop_config.json` under macOS Application Support, Windows roaming application data or the Linux configuration directory.
- Supported home overrides must remain within the home directory. Files above 1 MiB, symlink paths and over 100 entries per file are refused. Conflicting definitions must be resolved at the source. Project-specific profiles, packages, processes and open ports are outside discovery.

## Using a source

Only a configured HTTP resource server with a clean HTTPS endpoint or explicitly configured loopback address can be imported. Supported paths are `/mcp` and `/vN/mcp`. Registry candidates require HTTPS and a streamable HTTP declaration. Disabled and credential-bearing entries are excluded. Review publisher information independently. The [registry](https://modelcontextprotocol.io/registry/quickstart) returns metadata and cannot establish safety or confirm that resources are supported. Each search reserves one mission request and transmits the selected public topic and fixed query options. Normal network metadata is visible to the service.

Start with an empty resource list if unsure. Approve and enable only a destination you trust. Use **Extensions & skills → Informational MCP inspector** to list resources. Disable, open **Edit allowed resources**, enter up to 16 exact public URIs, and save. Review the changed version before activation. Select the enabled source for a run to use its allowed resources through the existing CHANDRA checks and context budget. Retrieved text stays untrusted. No server tool, package installer, command or third-party process runs.

Configuration history stays beside the local database under `mcp-versions` after removal. Restoring leaves activation off. An existing review can apply again to the exact restored digest. A local configuration pin cannot freeze software behind a remote endpoint. Health and usage aggregate by server ID across versions. A mention measures reference use and cannot establish correctness or causal improvement.

## Local report tools

Restart the workstation after upgrading. Open **Settings → Integrations → Tool permissions**. Choose a mission. HAL and SAL have separate controls for **Percentage** and **Days between dates**. Inspect the input schema, destination and fingerprint. Select a mode and save it.

- **Off** hides the tool from that role.
- **Ask every time** shows an inbox with the pending arguments, mission, role, destination and expiry. Choose **Allow once** or **Decline**. A decline, cancellation or timeout ends that request.
- **Until server restart** keeps the grant for this workstation process.
- **Remember for mission** keeps the grant in this workspace database for the selected mission and matching role, connection, model and definition. Returning to the exact approved configuration can restore that grant unless revoked.
- **Revoke** invalidates the grant and cancels pending approval for that tool. Check **Recent tool activity** for the last 25 events.

Offline preview permissions cannot activate a real provider. Configure and review the intended connection before granting real model access. SAL needs an enabled review. Granting access does not run a model or require a model to request a calculation.

Percentage accepts a nonnegative integer part and positive integer total up to one billion. It returns a percentage rounded to two decimal places. Days between dates uses two valid YYYY-MM-DD values and returns a signed UTC calendar difference. Each tool-enabled response is buffered and can require one extra provider request with the original context and the validated exchange. Both calls consume the normal request allowance. A failed second call can leave a completed calculation and partial usage in history.

The local server has no network access or credential input. Imported servers stay resource-only. Third-party tool definitions cannot replace the built-ins. [Milestone details and follow-up work](milestones/MCP-09-15.md).
