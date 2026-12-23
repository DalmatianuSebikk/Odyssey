# ADR 0078 — Local Docker worker discovery

## Context

A plain workstation launch could omit an installed isolated worker, and the browser's read-only field workflow lacked an explicit ownership confirmation for local lab services.

## Decision

Normal workstation startup discovers `odyssey/security-worker:local` or, if absent, `python:3-slim`, resolves an immutable image ID and requires the existing confinement qualification. An explicit image selection still overrides discovery. Failed qualification grants no execution. Each analysis job retains the existing disposable worker lifecycle and network isolation.

The workstation exposes an ownership confirmation restricted to literal `127.0.0.1` field origins. The existing CHANDRA checks, read-only methods, authorization, local model requirement and evidence storage remain the field survey boundary.

## Validation and consequences

The local image passed all 21 physical worker checks. A disposable normal startup reported worker readiness. The complete Bun suite passed 2,087 tests, including approval tests that reject absent ownership confirmation and non-loopback private-address permission. Direct network access from the isolated worker and autonomous third-party scanner orchestration remain outside the implemented capability.

## Follow-up — scope and capability visibility

The normal worker qualification now checks the installed curl version using a fixed offline command. The version is informational and does not participate in capability grants or the existing environment digest. The workstation resolves the persisted default assessment when opening a mission and presents the field scope, action budget, CHANDRA decision reasons and redacted field report. This is a read-only projection of existing authorization and evidence records. The latest physical worker qualification verified curl 8.14.1 and Python 3.15.2; all 21 isolation checks and 2,090 Bun tests passed.
