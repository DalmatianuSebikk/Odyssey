# ADR 0042 · Workstation navigation and usability pilot

Accepted for the local workstation. See [UI principles](../UI-PRINCIPLES.md) and the [pilot protocol](../reviews/usability-trial.md).

## Decision

Keep the existing browser modules, core services and four-region layout. Move recent chats inside the primary sidebar. Use local icons, native controls, CSS and decorative SVG for the HAL lens. The optical pattern has no telemetry meaning. The breathing glow is decorative. Waves and mirrored trails loop on the welcome screen and accelerate during generation. The rings rotate only during generation. A separate local cue calls attention to saved corrections and reviewer requests while inspecting a case. Use CSS transforms and opacity so motion does not require JavaScript on each frame. No external fonts or UI dependencies are needed.

Opening a blank chat draws a short greeting from a shuffled deck in browser memory. Rerendering keeps that choice. A focused finding keeps its own heading. On first save the harness derives a short display title from the first line unless a title was supplied. Existing conversations keep their titles. Titles can still contain sensitive text. Keep private details out of the opening line.

English keyword matches on the first operator line (or the saved title when the opening turn is unavailable) suggest up to two existing panels. A click follows the usual mission picker and drawer rules. These hints never enter the prompt or choose sources, invoke a model or execute a tool. They can miss paraphrases or suggest a panel mentioned in passing.

Quick navigation searches a fixed set of destinations. It never submits a message. The selected view owns mission scope. A separate picker can open a review panel without attaching records to chat. Global tabs have no implied mission. Closing a panel drops its private form state. Warn before discarding edited artifact sections through workstation controls. The preview uses the existing safe Markdown renderer. Browser reload can still discard unsaved fields.

The mission drawer uses a grouped rail and a compact selector. Summary metrics and populated investigation counts link to the corresponding records. Narrow screens expose either sidebar on demand. Native dialogs preserve modal keyboard behavior. Arrow keys move between inspector or cognition tabs.

## Trial design

The earlier rehearsal included different export and approval work. The new comparison changes the lookup path while both arms edit, review and export separate artifacts. Do not pool the two protocols. Use a fresh pilot database and save the paired results separately. The mock fixture is a launch check and training aid. Human adjudication, authenticated identities, live-provider behavior and production readiness remain open.
