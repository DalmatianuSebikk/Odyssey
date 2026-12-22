# Operator interface principles

## Implemented workstation redesign

[ADR 0042](adr/0042-workstation-navigation.md) retains the four regions and optical identity. With the desktop sidebar expanded, recent chats sit below grouped navigation. On compact screens the two panel buttons reveal one side at a time. Escape dismisses it. Use ⌘K or Ctrl+K to search the nine workspaces, eleven cognition tabs and twenty local tools. Search never sends user input to a model. Arrow keys move between results, Enter opens a destination and Escape returns to the workspace.

Select a mission explicitly when a review tool has no active scope. Opening a tool does not attach the selected mission to chat. Use the group links or selector in the drawer. Review a section preview locally before saving. Save edits explicitly before a reload. See the [human trial protocol](reviews/usability-trial.md) for a separate offline workspace.

**Status (2026-12-13):** Initial M2 local-only single-user web workstation implemented (`odyssey serve`, [ADR 0008](adr/0008-m2-local-web-interface-and-streaming.md)); CLI remains first-class and shares the same core application services.

## Source participation

[Sources](milestones/M5-interoperability.md) separates availability, context inclusion, answered assessment requests and model quality. Require a deliberate next-message choice for reference data. Show a removal control before submission. Clear the choice when changing mission or conversation. Keep file comparisons local and separate from mission records.

## Private case review

Open [Cases](milestones/M5.md) explicitly in the selected mission. Show counts on the overview. Keep private fields in the case panel, require explicit review before issue and label superseded receipts in the archive and filename. Refresh stale forms before writing. Display a hold instead of the affected answer in the mission brief.

## Visual direction and design tokens

ODYSSEY is a modern, readable cybersecurity intelligence workstation inspired by 2001: A Space Odyssey—not a spaceship simulator, generic chatbot or decorative sci-fi dashboard.

- **Surfaces and accents:** Near-black charcoal canvas (`#0C1014`), metallic/graphite surfaces (`#141A21`, `#1A222B`), thin low-contrast borders (`#28313B`), restrained red-orange accent (`#E64B3C`) reserved for branding, active navigation, HAL identity and meaningful highlights; primary text `#E5E9EF`, secondary text `#8C98A6`, healthy `#65C18C`, warning `#D7AA63`, SAL blue accent `#6CA8DC`.
- **Typography:** Space Grotesk for ODYSSEY branding, Inter for navigation/conversation/UI text, JetBrains Mono for identifiers, logs, technical metrics and code, with local system fallbacks (no external font CDN dependencies).
- **HAL optical lens** appears with slow, independent particles on the welcome screen. Pause, a hidden tab, an open overlay or reduced motion stops them. Keep the header indicator static and remove the artwork and its pause button once chat starts. Reopened corrections and requested changes in Cases receive a labeled red cue once per event per drawer. No chat text triggers this cue.
- **New chats** rotate short greetings. Keep the same greeting through redraws. Offer at most two locally suggested panel shortcuts once a subject is saved. Opening a shortcut always requires an operator click.
- **Layout:** Persistent 4-region desktop shell (top header, collapsible left navigation sidebar, main workspace, collapsible right-hand System Inspector) with independent scroll regions and responsive adaptation.

## Reading a conversation

Place the operator prompt on the right. Leave the full reading width for replies, code and tables. Follow the newest text only while the reader stays near the bottom.

During a turn, **Thinking** indicates a pending answer. **Responding** starts with visible reply text. Show elapsed time and a keyboard-accessible activity list. Distinguish references included in context, informational MCP reads and local function calls. A completed read does not prove that the answer used its content. Collapse the list with the response metrics when the turn ends. Activity belongs to the current view and is cleared on reload. Keep arguments, results, resource addresses and private model reasoning out of the activity stream.

## Chat artifact previews

Open the preview alongside the transcript after a successful commit. On narrow screens, place it above chat. Keep the composer available and preserve unsent text when the preview opens or closes. The inspector can be restored while reviewing. Offer full reply, source, expansion, keyboard close and a revision picker when more than one version exists. Keep contextual omissions with the affected reply.

A chat preview is private and unapproved. The operator decides whether to take the complete answer into the mission draft editor. Separate review still governs export. [ADR 0071](adr/0071-chat-artifact-previews.md) records the data and rendering boundaries.

## Workspaces and System Inspector

[M4](milestones/M4.md) adds Packages to the mission drawer. Present the signed source, exact pin, mapping losses and review history before activation. Reset reference consent on mission or domain changes. Redacted Markdown and PDF share an aggregate preview. Private JSON includes sensitive text.

The [M3.7 workstation](milestones/M3.7.md) adds a native mission drawer to the existing shell. Use the context selector and `/commands` in chat. Keyboard focus stays inside the open drawer. Review the full local preview before download. Mission changes reset review. Missing prices and incomplete counts stay explicit.

Navigation exposes nine real views: **Conversation** (default), **Missions**, **Investigation**, **Evidence**, **Systems**, **Telemetry**, **Cognition** (inspection of reasoning mathematics, heuristics and records, separate from operational Telemetry; its **Hypotheses** and **Learning** tabs (M3.2B) show the persisted hypothesis, assessment, prediction and outcome records of the selected mission — or an honest empty state when nothing is stored — and hold the single entry form through which an operator records one typed knowledge action via the authorized workflow; its **Evaluation** tab (M3.2B-3) shows recorded evaluation reports — synthetic mock runs are labelled as mechanics checks — or an honest empty state when none exists; SAL Review shows stored independent opinions and post-draft objections for one selected mission; its **Laboratory** tab evaluates experimental statistical operations from synthetic or operator-supplied parameters, shows each returned envelope and stores nothing; its **Connectivity** tab (M3.2B-2, extended in M3.2B-3) shows declared architecture against observed runtime records with separately labelled HAL and SAL contexts, selected reference sections and recorded omissions; its **Extensions** tab holds the non-executable skill, pack and informational MCP catalogue with operator review, knowledge coverage and recorded lifecycle states), **Logs**, and **Configuration** (anchored near the bottom; its context budget panel configures independent HAL and SAL profiles, custom allocations and declared provider context windows, and shows requested versus effective budgets and estimated versus provider-reported consumption). Features not yet implemented (operator annotations, executable plugins, tool-calling MCP) are explicitly marked `not-implemented` or `planned`.

- **Conversation:** Clean, spacious operator/HAL/SAL message stream without boxing every message in heavy colored cards; real SSE streaming and cooperative cancellation; safe DOM-built Markdown and code copy actions (zero `innerHTML`, never executing untrusted model HTML); explicit mock vs live provider labeling; compact expandable system/CHANDRA events.
- **System Inspector:** Real backend visibility into **HAL**, **SAL**, **AE-35**, **MONOLITH**, **CHANDRA**, and **DISCOVERY** with honest states (`ready`, `active`, `standby`, `unavailable`, `not-configured`, `failed`, `not-implemented`).
- **Investigation workspace:** Domain-independent expandable objects separating confirmed findings, evidence-backed observations, rejected outputs, SAL reviews and unresolved questions. Certainty, severity and exploitability are displayed independently; uncertain AI interpretations are never promoted to confirmed findings. Editable operator annotations with attribution and revision history are planned for M3.
- **Evidence workspace:** Inspects persisted MONOLITH evidence records with ID, artifact type, source, ingestion timestamp, mission, SHA-256 hash, provenance and linked claims while keeping raw evidence separate from HAL interpretations.
- **Telemetry & Logs:** Real provider-reported metrics kept distinct from local AE-35 estimates (`N/A` when unreported, never zero-filled or fabricated); quality-first framing (lower token count is not automatically better). Operational logs surface secret-free events across components with expandable diagnostic details.

See [mission contract](missions/CONTRACT.md), [evidence](contracts/EVIDENCE.md) and [lifecycle](contracts/RUN-LIFECYCLE.md).

## Application settings

Preserve [ADR 0002](adr/0002-local-web-application-and-settings.md):

- [Searchable settings](MODEL-SETTINGS.md) include separate HAL and SAL connections, optional sharing, reasoning preferences, named presets, request limits, reserved spend, review defaults and context controls. Keep the system credential dialog separate from the browser. Confirm activation and online testing independently. Explicit mock servers stay offline.
- Typed defaults, descriptions, units and ranges; validate at core/server boundaries, not only in the browser. Reject invalid changes without partial application.
- Persist accepted settings locally with explicit save/reset and clear errors. Reset restores defaults, not missions or evidence.
- Changed defaults affect new runs; retain a non-secret effective-settings snapshot per run. Do not silently mutate active runs.
- Provider credentials remain strictly server-side, outside browser JavaScript, browser storage, ordinary exports and run snapshots.
- Never offer switches disabling fixture restrictions, isolation or mandatory CHANDRA policy.

The independent core does not depend on the browser. No hosting, remote/LAN access or multi-user infrastructure; loopback binding, per-process session tokens, same-origin mutation checks and strict CSP follow [security](contracts/SECURITY.md).
