import type { AssessmentProfileConclusion } from "../../contracts/assessment-cognition.ts";
import type { AssessmentProfile } from "../../contracts/assessment-profile.ts";

/** Provider wire choices describe the two distinct observations, then bind the
 * model's selected interpretation to the corresponding persisted domain label. */
export function profileInterpretationChoices(profile: AssessmentProfile): Readonly<Record<string, AssessmentProfileConclusion>> {
  return profile === "account-context-v1" ? {
    "anonymous-hidden-reader-visible": "protected",
    "anonymous-visible-reader-visible": "exposed",
    "insufficient-observations": "inconclusive",
  } as const : {
    "some-observed-events-without-detections": "gap",
    "every-observed-event-matched": "covered",
    "insufficient-observations": "inconclusive",
  } as const;
}

export function metadataVisibility(value: boolean | null | undefined): "visible" | "hidden" | "unknown" {
  return value === true ? "visible" : value === false ? "hidden" : "unknown";
}
