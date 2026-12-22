# Model settings

## Automatic generation

Open **Settings → Memory & context** or search **HAL generation limit** or **SAL generation limit**. Leave the optional limit blank for automatic generation. Enter a positive whole number and save preferences for an explicit per-role maximum. Clear it and save to return to automatic. A provider profile or CLI can still set an explicit maximum. A larger provider setting conflicts with a smaller workspace limit. Resolve that conflict before sending.

**Existing settings** keep input headroom. A saved `outputReservation` no longer stops generation. To retain an intentional completion ceiling, enter it as **Generation limit** (`generationLimit`). Set the reasoning effort separately in AI models.

**OpenAI-compatible connections** use provider defaults when no explicit limit is configured. **Anthropic-compatible connections** require a maximum. Odyssey uses estimated remaining capacity after preparing the prompt. If the window is unknown, it uses an explicit maximum when available or a 16,000-unit fallback window. Providers may have separate output limits. Set a supported maximum if a request is rejected.

**Working context** shows the last compiled input, estimated capacity remaining before generation when the window is known, and reported input, output, reasoning and cache tokens when available. The meter never stops a generation. Repeated visible prose can trigger an advisory beside Stop. The notice cannot see hidden reasoning.

**Usage & billing** keeps existing request and spending controls. Review your per-attempt USD reservation before paid use. Longer completions may exceed earlier cost assumptions. Only the provider can enforce an actual billing cap.

[Decision](adr/0048-automatic-generation.md) · [Offline verification](BENCHMARKS.md#automatic-generation)

## Chat input and generation

**Settings → Memory & context** reports the chat target and maximum separately from run limits. With no custom limits or profile, an undeclared window uses an 8,000-unit input target and 11,904-unit maximum. For a declared window, chat can use a target of 24,000 and maximum of 32,000, each bounded by the declared window less 4,096 for output. These are estimated input units. The provider may tokenize the text differently. The automatic allowance does not set a provider generation limit.

For larger known windows use a profile. Research requests up to 64,000 input units. Deep review requests up to 96,000. Enter a verified provider window and suitable output reservation for the selected model. Explicit custom settings and per-turn limits can tighten the budget. A single web chat message accepts up to 128,000 characters within the request and context limits. Model caches do not increase the model’s actual context capacity.

See [chat continuity](adr/0047-chat-continuity.md) and [measurements](BENCHMARKS.md#chat-continuity).

Start a normal workstation from the repository root with `bun --no-env-file run src/cli/index.ts serve`. Open the private link printed by the server. An explicit `--hal-profile mock` locks the server to simulation. The human review pilot deliberately uses that lock.

## Connect once

1. Open Configuration → Connections. Pick a provider and a short, non-sensitive display name. Check the destination. Z.AI Standard and Coding Plan are separate profiles.
2. Select **Add connection**. Enter the key only in the system password prompt on the server computer. A saved connection can be checked locally, replaced or deleted. **Test connection** asks permission to send a model-list request and records an attempt. A model list does not prove that inference or specific effort values work.
3. In **AI models**, choose HAL's connection. Select or type the model ID. An empty field uses the profile default. Leave effort at the profile default unless the selected model accepts the requested option.
4. Choose **Use HAL’s connection** for SAL, another connection, or **Leave unconfigured**. The shared option accepts a different reviewer model ID. An empty shared reviewer model ID follows HAL. SAL's effort remains independent. **Apply models** confirms destinations for future work, including any history in ongoing chats.
5. Turn on review for individual runs or use Review & limits for the default. The shared account can incur two sets of charges. SAL off leaves the independent review unavailable. Ordinary chat uses HAL.
6. Save a named model pair if desired. Load it and apply it after a restart. The chat model button also switches pairs. Changes apply across the current workstation session. Recheck Settings if another tab changed models.

## Operating systems

| Platform | System store | Key entry |
| --- | --- | --- |
| macOS | Keychain | Local hidden-input dialog through AppleScript |
| Windows | Credential Manager, local persistence | Windows PowerShell with a WPF password box |
| Linux | libsecret and a running Secret Service such as GNOME Keyring or KWallet | Zenity or KDialog on X11 or Wayland |

For headless setups, a locked service or unavailable desktop helpers, select a server environment profile. Supply its named variable via your existing secret manager before launching the server. A local OpenAI-compatible loopback profile needs no key. There is no plaintext storage fallback. Missing desktop utilities are never installed automatically.

An optional `bun --no-env-file run scripts/verify-keyring.ts` checks one disposable system-store entry, replaces it, deletes it and verifies removal. The system may request permission. This check uses no provider. Test the native prompt separately on each target desktop. Delete stored keys before moving or discarding a workspace. The `.connections.sqlite` sidecar holds references, presets and counters. Copying that file to another OS does not migrate keys.

## Controls

Use Cmd/Ctrl K globally or Cmd/Ctrl F in Settings. Search is local. Arrow keys move through matches, Enter opens the selection and Escape clears the search. **Modified settings** filters categories. General preferences and recent categories last for this page. Model activation lasts for the server session. Saved pairs, connection references, context preferences and host limits persist.

Usage & billing groups requests by exact provider host for this workspace. Set a request count, a USD budget with your own conservative per-attempt reservation, or both. Blank fields leave the corresponding limit unset. Zero blocks requests. The ledger includes HAL, SAL, explicit connection tests and retries. Resetting counters renews the allowance. A local reservation cap cannot guarantee a provider bill. Use provider-side spending controls for that. CLI runs and other workspaces do not share these counters.

See [the design decision](adr/0043-provider-settings.md) for credential scope and limitations.
