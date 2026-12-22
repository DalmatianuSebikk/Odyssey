/**
 * Sequential Bayesian updating with explicit conditioning assumptions (M3.2A).
 *
 * Several likelihood ratios may be multiplied only when each is defined
 * relative to its conditioning. The caller declares which case holds:
 *
 * - "supplied-conditional-likelihood-ratios": step k supplies
 *   LR_k = P(E_k | H, E_1..E_(k-1)) / P(E_k | not H, E_1..E_(k-1)); the chain
 *   rule licenses the product.
 * - "conditional-independence": every observation is conditionally independent
 *   of the others given the hypothesis and given the alternative, so marginal
 *   likelihood ratios multiply. The caller must state a justification; it is
 *   recorded, never verified.
 * - "unknown": likelihood ratios are not combined. With two or more steps no
 *   aggregate posterior is computed; a single step still follows Bayes' rule.
 *
 * The update accumulates in log-odds space and reports the complete trail:
 * every step's likelihood ratio, its log-odds contribution and the posterior
 * after it. A step is a numerical contribution of a supplied number, not
 * independently verified evidence, and a repeated observation is not
 * automatically a new contribution.
 */
import {
  BOUNDARY_CONVENTION,
  CONVENTION_NOTES,
  NOT_OPERATIONAL,
  SCALE_PROBABILITY,
  UNIT_PROBABILITY,
} from "./statistical-conventions.ts";
import {
  addExtended,
  finite,
  formatExtendedReal,
  logLikelihoodRatioOf,
  type ExtendedReal,
} from "./extended-real.ts";
import { CANCELLATION_POLL_INTERVAL, type CancelCheck, describeValue, shouldAbort } from "./numerical.ts";
import {
  type StatisticalEvaluation,
  type StatisticalOperation,
  type StatisticalOperationLimits,
  type UsedParameter,
  inputRecord,
  isPlainRecord,
  statisticalBoundExceeded,
  statisticalComputed,
  statisticalIdentity,
  statisticalNotComputed,
} from "./statistical-types.ts";
import { requireFinite, requireOneOf, requireProbability, requireText } from "./statistical-input.ts";
import {
  BAYES_ASSUMPTIONS,
  PRIOR_PROBABILITY_FIELD,
  type BayesState,
  applyLogLikelihoodRatio,
  bayesStateNotes,
  bayesStateOfProbability,
} from "./statistical-bayes.ts";

export const DEPENDENCY_ASSUMPTIONS = [
  "supplied-conditional-likelihood-ratios",
  "conditional-independence",
  "unknown",
] as const;
export type DependencyAssumption = (typeof DEPENDENCY_ASSUMPTIONS)[number];

export const DEPENDENCY_ASSUMPTION_TEXT: Record<DependencyAssumption, string> = {
  "supplied-conditional-likelihood-ratios":
    "Each likelihood ratio is a supplied conditional ratio for its observation given the preceding ones, LR_k = P(E_k | H, E_1..E_(k-1)) / P(E_k | not H, E_1..E_(k-1)); the chain rule licenses multiplying them.",
  "conditional-independence":
    "The observations are assumed conditionally independent given the hypothesis and given the alternative, so marginal likelihood ratios multiply. The independence claim is asserted by the caller and is not verified here.",
  unknown: "No dependency assumption is declared, so likelihood ratios are not combined across observations.",
};

export interface SequentialStepInput {
  readonly likelihoodRatio: number;
  readonly observationKey?: string;
  readonly conditioning?: string;
}

export interface SequentialUpdateInput {
  readonly priorProbability: number;
  readonly dependencyAssumption: DependencyAssumption;
  readonly dependencyJustification?: string;
  readonly steps: readonly SequentialStepInput[];
}

/** One applied step: the numerical contribution and the posterior after it. */
export type StepTrail = {
  readonly index: number;
  readonly observationKey: string | null;
  readonly conditioning: string | null;
  readonly likelihoodRatio: ExtendedReal;
  readonly logLikelihoodRatio: ExtendedReal;
  readonly cumulativeLogOdds: ExtendedReal;
  readonly posterior: BayesState;
};

interface ValidatedStep {
  readonly likelihoodRatio: number;
  readonly observationKey: string | null;
  readonly conditioning: string | null;
}

const SEQUENTIAL_METHOD =
  "L_0 = ln(prior / (1 - prior)); L_k = L_(k-1) + ln(LR_k); posterior after step k = 1 / (1 + exp(-L_k))";

const SEQUENTIAL_BOUNDARIES: readonly string[] = [
  "Prior 0 stays 0 under every positive likelihood ratio; prior 1 stays 1 under every finite likelihood ratio.",
  "A step whose product is indeterminate (a prior of 1, whose odds are +infinity, with a likelihood ratio of 0) stops the computation and yields no posterior.",
  "Cumulative odds above about 1.8e308 are reported as null together with the exact cumulative log-odds; a cumulative log-odds above about 36.7 rounds the probability to 1 and is flagged.",
  "At most maxSequentialSteps steps are accepted; more is rejected with boundedLimitApplied, never truncated.",
];

export const BAYES_SEQUENTIAL_UPDATE: StatisticalOperation<SequentialUpdateInput> = {
  algorithm: statisticalIdentity("odyssey.bayes.sequential-update"),
  family: "bayesian-inference",
  title: "Bayesian sequential update",
  purpose: "Apply ordered likelihood ratios to a supplied prior under a declared conditioning assumption and report every intermediate posterior.",
  inputLabel: "prior, dependency assumption and steps",
  fields: [
    PRIOR_PROBABILITY_FIELD,
    {
      name: "dependencyAssumption",
      label: "Dependency assumption",
      kind: "select",
      description: "Declares how each likelihood ratio is conditioned on the other observations.",
      example: "supplied-conditional-likelihood-ratios",
      options: DEPENDENCY_ASSUMPTIONS,
    },
    {
      name: "dependencyJustification",
      label: "Dependency justification",
      kind: "text",
      description: "Required for conditional-independence: why the observations can be treated as conditionally independent.",
      example: "Observations a and b were produced by two instruments whose errors are independent given the hypothesis",
    },
    {
      name: "steps",
      label: "Ordered likelihood-ratio steps",
      kind: "json",
      description:
        'JSON array such as [{ "likelihoodRatio": 3, "observationKey": "a" }, { "likelihoodRatio": 0.5, "observationKey": "b", "conditioning": "given a" }].',
      example: '[{"likelihoodRatio":3,"observationKey":"a"},{"likelihoodRatio":0.5,"observationKey":"b"},{"likelihoodRatio":1,"observationKey":"c"},{"likelihoodRatio":4,"observationKey":"d"}]',
    },
  ],
  demonstrationInput: {
    priorProbability: 0.2,
    dependencyAssumption: "supplied-conditional-likelihood-ratios",
    steps: [
      { likelihoodRatio: 3, observationKey: "synthetic-a" },
      { likelihoodRatio: 0.5, observationKey: "synthetic-b", conditioning: "given synthetic-a (declared, not verified)" },
      { likelihoodRatio: 1, observationKey: "synthetic-c" },
      { likelihoodRatio: 4, observationKey: "synthetic-d" },
    ],
  },
  demonstrationNote: "Synthetic chain 0.2 then x3, x0.5, x1, x4: the final posterior is exactly 0.6.",
  unit: UNIT_PROBABILITY,
  scaleDescription: SCALE_PROBABILITY,
  method: SEQUENTIAL_METHOD,
  numericalBoundaries: SEQUENTIAL_BOUNDARIES,
  assumptions: [
    ...BAYES_ASSUMPTIONS,
    "The declared dependency assumption holds for the supplied likelihood ratios; it is recorded by the caller, not verified by this operation.",
  ],
  applicabilityConditions: [
    "An ordered, non-empty list of likelihood ratios with a declared dependency assumption; conditional independence requires a stated justification.",
  ],
  limitations: [
    "Experimental: every likelihood ratio is a supplied number; the trail shows numerical contributions, not independently verified evidence.",
    "A repeated observationKey is flagged (or rejected under conditional independence) but whether two observations are genuinely distinct cannot be checked here.",
    "The final posterior is not an operational finding, verdict or confirmed classification, and it is not calibrated.",
  ],
  probabilityClaim: {
    kind: "experimental-posterior",
    description: "Final posterior probability of the hypothesis under the supplied prior, steps and dependency assumption: experimental and uncalibrated.",
  },
  evaluate(input, limits: StatisticalOperationLimits, cancel: CancelCheck) {
    const record = inputRecord(input);
    const priorCheck = requireProbability(record["priorProbability"], "priorProbability");
    if (!priorCheck.ok) {
      return statisticalNotComputed(priorCheck.status, priorCheck.reason);
    }
    const assumptionCheck = requireOneOf(record["dependencyAssumption"], "dependencyAssumption", DEPENDENCY_ASSUMPTIONS);
    if (!assumptionCheck.ok) {
      return statisticalNotComputed(assumptionCheck.status, assumptionCheck.reason);
    }
    const assumption = assumptionCheck.value;
    const justificationCheck = requireText(record["dependencyJustification"], "dependencyJustification", limits.maxTextLength);
    if (!justificationCheck.ok) {
      return statisticalNotComputed(justificationCheck.status, justificationCheck.reason);
    }
    const justification = justificationCheck.value;
    if (assumption === "conditional-independence" && justification === null) {
      return statisticalNotComputed(
        "invalid-input",
        'dependencyAssumption "conditional-independence" requires a non-empty dependencyJustification; an unjustified independence claim is not accepted.',
      );
    }
    const rawSteps: unknown = record["steps"];
    if (!Array.isArray(rawSteps)) {
      return statisticalNotComputed(
        "missing-observations",
        "steps is missing: an ordered, non-empty array of likelihood-ratio steps is required. No value is substituted for missing input.",
      );
    }
    if (rawSteps.length === 0) {
      return statisticalNotComputed("missing-observations", "No likelihood-ratio steps were supplied; an ordered, non-empty array is required.");
    }
    if (rawSteps.length > limits.maxSequentialSteps) {
      return statisticalBoundExceeded("maxSequentialSteps", limits.maxSequentialSteps, rawSteps.length, "Step count");
    }

    const notes: string[] = [];
    const seenKeys = new Map<string, number>();
    const steps: ValidatedStep[] = [];
    for (let index = 0; index < rawSteps.length; index++) {
      const raw: unknown = rawSteps[index];
      if (!isPlainRecord(raw)) {
        return statisticalNotComputed(
          "invalid-input",
          `steps[${index}] must be an object with a likelihoodRatio; received ${describeValue(raw)}. No value is substituted for invalid input.`,
        );
      }
      const step = raw;
      const ratioCheck = requireFinite(step["likelihoodRatio"], `steps[${index}].likelihoodRatio`, "non-negative");
      if (!ratioCheck.ok) {
        return statisticalNotComputed(ratioCheck.status, ratioCheck.reason);
      }
      const keyCheck = requireText(step["observationKey"], `steps[${index}].observationKey`, limits.maxTextLength);
      if (!keyCheck.ok) {
        return statisticalNotComputed(keyCheck.status, keyCheck.reason);
      }
      const conditioningCheck = requireText(step["conditioning"], `steps[${index}].conditioning`, limits.maxTextLength);
      if (!conditioningCheck.ok) {
        return statisticalNotComputed(conditioningCheck.status, conditioningCheck.reason);
      }
      const observationKey = keyCheck.value;
      if (observationKey !== null) {
        const firstIndex = seenKeys.get(observationKey);
        if (firstIndex !== undefined) {
          if (assumption === "conditional-independence") {
            return statisticalNotComputed(
              "invalid-input",
              `steps[${index}].observationKey "${observationKey}" repeats steps[${firstIndex}]; the same observation cannot contribute twice under a conditional-independence assumption.`,
            );
          }
          notes.push(
            `observationKey "${observationKey}" appears at steps ${firstIndex + 1} and ${index + 1}: confirm these are distinct observations. A repeated observation is not automatically a new contribution.`,
          );
        } else {
          seenKeys.set(observationKey, index);
        }
      }
      steps.push({ likelihoodRatio: ratioCheck.value, observationKey, conditioning: conditioningCheck.value });
    }

    if (assumption === "unknown" && steps.length >= 2) {
      return statisticalNotComputed(
        "inapplicable",
        `The dependency assumption is unknown: ${steps.length} likelihood ratios cannot be combined into one posterior without a justified conditioning assumption. Each ratio is defined only relative to its own (undeclared) conditioning, so no aggregate probability is computed.`,
      );
    }

    const prior = bayesStateOfProbability(priorCheck.value);
    let cumulative = prior.logOdds;
    let totalLogLikelihoodRatio: ExtendedReal = finite(0);
    const trail: StepTrail[] = [];
    for (let index = 0; index < steps.length; index++) {
      if (index % CANCELLATION_POLL_INTERVAL === 0 && shouldAbort(cancel)) {
        return statisticalNotComputed("cancelled", "The sequential update was cancelled before completion; no partial result is reported.");
      }
      const step = steps[index] as ValidatedStep;
      const logLikelihoodRatio = logLikelihoodRatioOf(step.likelihoodRatio);
      const applied = applyLogLikelihoodRatio(cumulative, logLikelihoodRatio);
      if (!applied.ok) {
        return statisticalNotComputed(
          "inapplicable",
          `Step ${index + 1} cannot be applied: before it the cumulative log-odds are ${formatExtendedReal(cumulative)} and its likelihood ratio is ${step.likelihoodRatio}; their product is indeterminate and no posterior is computed.`,
        );
      }
      const total = addExtended(totalLogLikelihoodRatio, logLikelihoodRatio);
      if (!total.ok) {
        return statisticalNotComputed("inapplicable", `Step ${index + 1} cannot be accumulated: the total log-likelihood ratio is indeterminate.`);
      }
      totalLogLikelihoodRatio = total.value;
      cumulative = applied.state.logOdds;
      trail.push({
        index: index + 1,
        observationKey: step.observationKey,
        conditioning: step.conditioning,
        likelihoodRatio: finite(step.likelihoodRatio),
        logLikelihoodRatio,
        cumulativeLogOdds: cumulative,
        posterior: applied.state,
      });
    }

    // At least one validated step exists, so the last trail entry carries the final state.
    const finalState: BayesState = (trail[trail.length - 1] as StepTrail).posterior;
    if (assumption === "unknown") {
      notes.push(
        "Dependency assumption unknown: a single likelihood ratio needs no cross-observation assumption, so the one-step Bayes rule was applied and nothing was combined across observations.",
      );
    }
    if (steps.some((step) => step.observationKey === null)) {
      notes.push("At least one step carries no observationKey, so repeated observations cannot be checked for it.");
    }
    return statisticalComputed({
      primary: finite(finalState.probability),
      unit: UNIT_PROBABILITY,
      scaleDescription: SCALE_PROBABILITY,
      method: SEQUENTIAL_METHOD,
      result: {
        dependencyAssumption: assumption,
        dependencyJustification: justification,
        priorProbability: priorCheck.value,
        stepCount: trail.length,
        steps: trail,
        totalLogLikelihoodRatio,
        final: finalState,
      },
      normalization: [
        ...CONVENTION_NOTES,
        BOUNDARY_CONVENTION,
        DEPENDENCY_ASSUMPTION_TEXT[assumption],
        "Each trail entry is the numerical contribution of one supplied likelihood ratio; it is not independently verified evidence.",
        ...notes,
        ...bayesStateNotes(finalState, "Final posterior"),
      ],
      interpretation: `Under the declared assumption "${assumption}", ${trail.length} ordered likelihood ratio${trail.length === 1 ? "" : "s"} move the prior probability ${priorCheck.value} to a final posterior probability of ${finalState.probability} (odds ${finalState.odds === null ? "not representable" : formatExtendedReal(finalState.odds)}, log-odds ${formatExtendedReal(finalState.logOdds)}). The trail lists numerical contributions of supplied likelihood ratios, not verified evidence. ${NOT_OPERATIONAL}`,
      parameters: [
        { name: "priorProbability", value: priorCheck.value, note: null },
        { name: "dependencyAssumption", value: assumption, note: justification },
        ...steps.map((step, index): UsedParameter => ({
          name: `steps[${index}].likelihoodRatio`,
          value: step.likelihoodRatio,
          note: step.observationKey ?? step.conditioning,
        })),
      ],
    });
  },
};
