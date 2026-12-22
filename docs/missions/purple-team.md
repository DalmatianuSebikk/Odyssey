# Simulation evidence and detection validation journey

**Status:** future, unimplemented; no simulation execution during M0. Uses [MLS](CONTRACT.md), [engagement](../contracts/ENGAGEMENT.md) and shared [evidence](../contracts/EVIDENCE.md).

## Objective and inputs

Determine whether supplied authorized simulation evidence supports a defined detection objective. Inputs include laboratory authorization, explicit expected telemetry/alerts, known simulation conditions, time windows, sensor coverage and collected logs/configuration. Controlled detection testing is not general attack authorization.

## Interaction and persistent evidence

Operator defines success and impact/stop conditions, explains telemetry gaps, reviews HAL's hypotheses and approves any future capability invocation requiring human control. Persist objectives, scenario identity, event/alert evidence, source/time relationships, configuration revisions, operator annotations and validation history.

HAL compares observations with expectations; AE-35 selects correlated evidence and contrary events; DISCOVERY must supply supported evaluation semantics. CHANDRA controls any implemented operation, MONOLITH preserves provenance and SAL selectively questions significant ambiguous conclusions.

## Outputs and verification

Evidence-qualified detection outcomes and coverage gaps, hypotheses explaining missing signals and follow-up questions. Separate “no alert observed” from “control ineffective”: collection, timing and visibility may be incomplete. Correlate source identifiers/conditions and keep detection certainty separate from severity or successful exploitation.

## Failure, completion and resume

Missing telemetry, ambiguous timing or unsupported sources produce explicit limitations. Complete only against the agreed detection objective and supplied coverage; retain unresolved cases. Resume from pinned scenario/configuration/evidence and revalidate changed sensors or objectives.

Proposed evaluation uses detected/missed/ambiguous synthetic events with known ground truth; no executed fixtures exist. Future controlled simulation execution needs approved tools, isolation, limits and rollback/stop design in a separate implementation task. No operational simulation or attack instructions are specified here.
