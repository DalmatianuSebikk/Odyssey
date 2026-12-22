/**
 * Phishing website analysis reasoning producer (M3.1F).
 *
 * Restates the domain's deterministic suspicion assessment as reasoning
 * records. The assessment, its labels and its citations are unchanged.
 */

import { PHISHING_ARTIFACT_KINDS, PHISHING_DOMAIN_ID, PHISHING_DOMAIN_REVISION } from "./declaration.ts";
import { assessPhishing } from "./assess.ts";
import { createLabelHeuristic, deriveLabelReasoning, heuristicKnowledge } from "../shared/reasoning.ts";
import type { DomainHeuristicKnowledge, DomainReasoningProducer } from "../types.ts";

export const PHISHING_SUSPICION_HEURISTIC_ID = "phishing-website-analysis.suspicion";
export const PHISHING_SUSPICION_HEURISTIC_VERSION = "1.0.0";

const PREREQUISITE_STATUS = "phishing.review.prerequisite-status";
const SUSPICION_LABEL = "phishing.suspicion.label";

export const PHISHING_SUSPICION_HEURISTIC = createLabelHeuristic({
  heuristicId: PHISHING_SUSPICION_HEURISTIC_ID,
  version: PHISHING_SUSPICION_HEURISTIC_VERSION,
  name: "Phishing suspicion",
  description:
    "Restates the phishing website analysis assessment (page capture, brand reference and redirect chain) as a proposition verdict on whether the captured page supports the phishing suspicion.",
  domainId: PHISHING_DOMAIN_ID,
  prerequisiteFeature: PREREQUISITE_STATUS,
  labelFeature: SUSPICION_LABEL,
  propositionKey: "phishing-website-analysis.supported-suspicion",
  propositionDescription: "The captured page supports the suspicion of phishing.",
  verdicts: {
    "supported-suspicion": "supported",
    "no-supported-suspicion": "contradicted",
    inconclusive: "unknown",
  },
  applicabilityConditions: [
    "The assessment ran on the evidence committed to the run for the assessed question.",
    "A page capture resolves for the question; brand and destination evidence resolve when required.",
  ],
  assumptions: ["The brand reference is authoritative for the brands it declares."],
  limitations: [
    "Restates an offline assessment of synthetic captures; no live page was fetched.",
    "A missing brand or destination reference leaves the proposition unevaluated, not refuted.",
  ],
  outputSemantics:
    "Four-valued proposition verdict: supported-suspicion → supported, no-supported-suspicion → contradicted, inconclusive → unknown. Not a probability.",
});

export const PHISHING_SUSPICION_KNOWLEDGE: DomainHeuristicKnowledge = heuristicKnowledge({
  heuristicId: PHISHING_SUSPICION_HEURISTIC_ID,
  version: PHISHING_SUSPICION_HEURISTIC_VERSION,
  domainId: PHISHING_DOMAIN_ID,
  requiredEvidence: [...PHISHING_ARTIFACT_KINDS],
  provenance:
    "Observations cite the evidence lines the deterministic suspicion assessment cited; each feature normalizes one observation; the evaluation consumes exactly those features.",
});

const HEURISTIC_REF = {
  heuristicId: PHISHING_SUSPICION_HEURISTIC_ID,
  version: PHISHING_SUSPICION_HEURISTIC_VERSION,
};

export const PHISHING_REASONING_PRODUCER: DomainReasoningProducer = {
  producerId: "odyssey.phishing-website-analysis.suspicion-producer",
  applicableMissionFamilies: "all",
  unspecifiedMissionFamily: "evaluate",
  heuristics: [PHISHING_SUSPICION_HEURISTIC],
  knowledge: [PHISHING_SUSPICION_KNOWLEDGE],
  derive(input) {
    const assessment = assessPhishing(
      input.questionId,
      [...input.evidence],
      [...input.unsupportedRepresentations],
    );
    if (!assessment.ok) return { heuristic: HEURISTIC_REF, observations: [], features: [] };
    return deriveLabelReasoning(input, assessment, {
      heuristic: HEURISTIC_REF,
      producerId: this.producerId,
      domainId: PHISHING_DOMAIN_ID,
      normalizer: { algorithmId: "phishing-website-assessment", version: PHISHING_DOMAIN_REVISION },
      prerequisiteFeature: PREREQUISITE_STATUS,
      labelFeature: SUSPICION_LABEL,
    });
  },
};
