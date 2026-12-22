/**
 * Structured parameter provenance (M3.2A). A provenance record only shows
 * that each parameter's origin was declared consistently: it never promotes a
 * value to an empirical claim and never confers reliability or calibration.
 */
import { describe, expect, test } from "bun:test";
import {
  isParameterProvenanceKind,
  sha256Digest,
  validateParameterProvenanceRecord,
  validateReasoningResultEnvelope,
  validateUncertaintyRepresentation,
  weakestParameterOrigin,
  type EmpiricallyEvaluatedUncertainty,
  type ExperimentalProbabilityUncertainty,
  type ParameterProvenanceKind,
  type ParameterProvenanceRecord,
  type ProvenancedParameter,
  type UncertaintyRepresentation,
  type ValidationIssue,
} from "../../src/contracts/index.ts";
import { BAYES_UPDATE, computeStatisticalOperation } from "../../src/reasoning/index.ts";

const DIGEST = sha256Digest("synthetic-provenance-parameters");
const MODEL = { modelId: "exp-model", version: "0.1.0", lifecycleState: "candidate", parameterDigest: DIGEST } as const;

function parameter(origin: ParameterProvenanceKind, value: unknown, name = "priorProbability"): ProvenancedParameter {
  return { name, value: value as ProvenancedParameter["value"], origin, note: null };
}

function record(overrides: Partial<ParameterProvenanceRecord> = {}): ParameterProvenanceRecord {
  return {
    kind: "operator-supplied",
    source: "operator-session-7",
    model: MODEL,
    parameters: [parameter("operator-supplied", 0.2)],
    estimation: null,
    assumptions: [],
    limitations: ["Uncalibrated experimental parameter."],
    reason: null,
    ...overrides,
  };
}

function codesOf(value: ParameterProvenanceRecord): string[] {
  const issues: ValidationIssue[] = [];
  validateParameterProvenanceRecord(value, issues);
  return issues.map((issue) => issue.code);
}

const experimental: ExperimentalProbabilityUncertainty = {
  mode: "experimental",
  probabilityAvailable: true,
  probability: 0.5,
  calibrated: false,
  modelVersion: MODEL,
  parameterProvenance: "lab-seed-v1",
  assumptions: [],
  limitations: ["Uncalibrated experimental score."],
};

const empirical: EmpiricallyEvaluatedUncertainty = {
  mode: "empirically-evaluated",
  probabilityAvailable: true,
  probability: 0.42,
  calibrated: true,
  modelVersion: {
    modelId: "phishing-calibrator",
    version: "1.0.0",
    lifecycleState: "approved-production",
    parameterDigest: DIGEST,
  },
  cohort: {
    missionFamily: "blue-teaming",
    domainId: "phishing-website-analysis",
    cohortId: "cohort-2026-q4",
    datasetVersion: "v1",
  },
  calibrationReportId: "cal_000000000000000000000001",
  parameterProvenance: "offline-calibration-run-001",
  assumptions: [],
  limitations: ["Not transferable to unrelated mission families."],
};

const empiricalRecord: ParameterProvenanceRecord = {
  kind: "empirically-estimated",
  source: "offline-calibration-run-001",
  model: empirical.modelVersion,
  parameters: [parameter("empirically-estimated", 1.1, "slope")],
  estimation: {
    method: "odyssey.beta-bernoulli.posterior-parameters",
    algorithmVersion: "1.0.0",
    datasetReferences: ["dataset://calibration-2026-q4"],
    evaluationPopulation: "blue-teaming phishing assessments",
    sampleSize: 120,
  },
  assumptions: [],
  limitations: [],
  reason: null,
};

describe("parameter origin ranking", () => {
  test("the weakest origin of a parameter set decides the record kind", () => {
    expect(weakestParameterOrigin([])).toBe("unavailable");
    expect(weakestParameterOrigin([parameter("empirically-estimated", 1)])).toBe("empirically-estimated");
    expect(weakestParameterOrigin([parameter("empirically-estimated", 1), parameter("unavailable", null)])).toBe("unavailable");
    expect(weakestParameterOrigin([parameter("empirically-estimated", 1), parameter("operator-supplied", 2)])).toBe("operator-supplied");
    expect(weakestParameterOrigin([parameter("empirically-estimated", 1), parameter("experimental-assumption", 3)])).toBe("experimental-assumption");
    expect(weakestParameterOrigin([parameter("experimental-assumption", 1), parameter("operator-supplied", 2)])).toBe("experimental-assumption");
  });

  test("only the four declared kinds are recognised", () => {
    for (const kind of ["experimental-assumption", "operator-supplied", "empirically-estimated", "unavailable"]) {
      expect(isParameterProvenanceKind(kind)).toBe(true);
    }
    for (const kind of ["", "estimated", "calibrated", null, 1, undefined]) {
      expect(isParameterProvenanceKind(kind)).toBe(false);
    }
  });
});

describe("parameter provenance record", () => {
  test("a consistently declared record has no issues", () => {
    expect(codesOf(record())).toEqual([]);
    expect(codesOf(record({ kind: "experimental-assumption", parameters: [parameter("experimental-assumption", 0.2)] }))).toEqual([]);
    expect(codesOf(empiricalRecord)).toEqual([]);
    expect(
      codesOf(record({ kind: "unavailable", source: null, model: null, parameters: [], estimation: null, reason: "The prior was never declared." })),
    ).toEqual([]);
  });

  test("a record can never claim a stronger kind than its weakest parameter", () => {
    const assumed = record({
      kind: "empirically-estimated",
      parameters: [parameter("experimental-assumption", 0.2)],
      estimation: empiricalRecord.estimation,
    });
    expect(codesOf(assumed)).toContain("invalid-parameter-provenance");
    expect(codesOf(record({ kind: "empirically-estimated", parameters: [parameter("operator-supplied", 0.2)] }))).toContain(
      "invalid-parameter-provenance",
    );
    expect(codesOf(record({ parameters: [parameter("experimental-assumption", 0.2)] }))).toContain("invalid-parameter-provenance");
    expect(codesOf(record({ parameters: [parameter("unavailable", null)] }))).toContain("invalid-parameter-provenance");
  });

  test("declared kinds need a source and at least one parameter; unavailable needs a reason", () => {
    expect(codesOf(record({ source: null }))).toContain("invalid-parameter-provenance");
    expect(codesOf(record({ source: "  " }))).toContain("invalid-parameter-provenance");
    expect(codesOf(record({ parameters: [] }))).toContain("invalid-parameter-provenance");
    expect(codesOf(record({ kind: "unavailable", source: null }))).toContain("invalid-parameter-provenance");
    expect(codesOf(record({ reason: "not needed for declared kinds" }))).toContain("invalid-parameter-provenance");
    expect(codesOf(record({ kind: "unavailable", source: null, reason: "x", estimation: empiricalRecord.estimation }))).toContain(
      "invalid-parameter-provenance",
    );
    expect(codesOf(record({ kind: "calibrated" as unknown as ParameterProvenanceRecord["kind"] }))).toContain("invalid-parameter-provenance");
  });

  test("parameter values must be finite JSON; unavailability is null, never a non-finite number", () => {
    expect(codesOf(record({ parameters: [parameter("operator-supplied", Number.POSITIVE_INFINITY)] }))).toContain(
      "unserializable-parameter-value",
    );
    expect(codesOf(record({ parameters: [parameter("operator-supplied", Number.NaN)] }))).toContain("unserializable-parameter-value");
    expect(codesOf(record({ parameters: [parameter("operator-supplied", { nested: [1, undefined] })] }))).toContain(
      "unserializable-parameter-value",
    );
    expect(codesOf(record({ parameters: [parameter("operator-supplied", 0.2, "")] }))).toContain("invalid-parameter-provenance");
  });

  test("estimation details belong to empirical records only and must be complete", () => {
    expect(codesOf(record({ estimation: empiricalRecord.estimation }))).toContain("invalid-parameter-provenance");
    expect(codesOf({ ...empiricalRecord, estimation: null })).toContain("invalid-parameter-provenance");
    expect(codesOf({ ...empiricalRecord, estimation: { ...empiricalRecord.estimation!, method: "" } })).toContain(
      "invalid-parameter-provenance",
    );
    expect(codesOf({ ...empiricalRecord, estimation: { ...empiricalRecord.estimation!, datasetReferences: [] } })).toContain(
      "invalid-parameter-provenance",
    );
    expect(codesOf({ ...empiricalRecord, estimation: { ...empiricalRecord.estimation!, sampleSize: -1 } })).toContain(
      "invalid-parameter-provenance",
    );
    expect(codesOf({ ...empiricalRecord, estimation: { ...empiricalRecord.estimation!, sampleSize: null } })).toEqual([]);
  });

  test("a declared model must be a valid statistical model version reference", () => {
    expect(codesOf(record({ model: { ...MODEL, parameterDigest: "sha256:short" as unknown as typeof DIGEST } }))).toContain(
      "invalid-statistical-model-ref",
    );
    expect(codesOf(record({ model: null }))).toEqual([]);
  });
});

describe("uncertainty representations with structured provenance", () => {
  test("records without the optional field keep validating (backward compatible)", () => {
    expect(validateUncertaintyRepresentation(experimental).valid).toBe(true);
    expect(validateUncertaintyRepresentation(empirical).valid).toBe(true);
  });

  test("an experimental probability cannot dress assumed parameters up as empirical", () => {
    const dressed = { ...experimental, provenance: { ...empiricalRecord, model: MODEL } } as UncertaintyRepresentation;
    const check = validateUncertaintyRepresentation(dressed);
    expect(check.valid).toBe(false);
    expect(check.issues.map((issue) => issue.code)).toContain("empirical-provenance-on-experimental-probability");
  });

  test("an empirically evaluated probability cannot cite assumed or operator-supplied parameters", () => {
    for (const kind of ["operator-supplied", "experimental-assumption"] as const) {
      const check = validateUncertaintyRepresentation({ ...empirical, provenance: record({ kind, model: empirical.modelVersion }) });
      expect(check.valid).toBe(false);
      expect(check.issues.map((issue) => issue.code)).toContain("non-empirical-provenance-on-empirical-probability");
    }
  });

  test("provenance must describe the same model version as the uncertainty", () => {
    const mismatch = { ...experimental, provenance: record({ model: { ...MODEL, version: "0.2.0" } }) } as UncertaintyRepresentation;
    const check = validateUncertaintyRepresentation(mismatch);
    expect(check.valid).toBe(false);
    expect(check.issues.map((issue) => issue.code)).toContain("provenance-model-mismatch");
  });

  test("a consistent record changes no probability and no calibration flag", () => {
    const declared = { ...experimental, provenance: record() } as UncertaintyRepresentation;
    const empiricalDeclared = { ...empirical, provenance: empiricalRecord } as UncertaintyRepresentation;
    expect(validateUncertaintyRepresentation(declared).valid).toBe(true);
    expect(validateUncertaintyRepresentation(empiricalDeclared).valid).toBe(true);
    expect(declared.probabilityAvailable).toBe(true);
    expect(declared.probability).toBe(0.5);
    // `calibrated` is a discriminant of the union, so it is read through the mode.
    expect(declared.mode === "experimental" && declared.calibrated).toBe(false);
    expect(empiricalDeclared.mode === "empirically-evaluated" && empiricalDeclared.calibrated).toBe(true);
  });
});

describe("reasoning result envelopes with structured provenance", () => {
  const context = {
    missionId: "mission_provenance",
    runId: "run_provenance",
    domainId: "source-code-review",
    recordedAt: "2026-12-15T00:00:00.000Z",
    parameterSource: { kind: "operator-supplied" as const, source: "synthetic provenance test parameters" },
    clock: () => 1000,
  };

  test("a computed experimental posterior carries a valid operator-supplied record", () => {
    const envelope = computeStatisticalOperation(BAYES_UPDATE, { priorProbability: 0.2, likelihoodRatio: 3 }, context);
    const uncertainty = envelope.uncertainty;
    expect(uncertainty.mode).toBe("experimental");
    if (uncertainty.mode !== "experimental") throw new Error("expected an experimental uncertainty");
    expect(uncertainty.provenance?.kind).toBe("operator-supplied");
    expect(uncertainty.calibrated).toBe(false);
    expect(validateReasoningResultEnvelope(envelope).issues).toEqual([]);
  });

  test("tampering with the record is rejected at the envelope boundary", () => {
    const envelope = computeStatisticalOperation(BAYES_UPDATE, { priorProbability: 0.2, likelihoodRatio: 3 }, context);
    const uncertainty = envelope.uncertainty;
    if (uncertainty.mode !== "experimental") throw new Error("expected an experimental uncertainty");
    const tampered = {
      ...envelope,
      uncertainty: {
        ...uncertainty,
        provenance: { ...uncertainty.provenance, kind: "empirically-estimated" as const, estimation: empiricalRecord.estimation },
      },
    } as typeof envelope;
    const codes = validateReasoningResultEnvelope(tampered).issues.map((issue) => issue.code);
    expect(codes).toContain("invalid-parameter-provenance");
    expect(codes).toContain("empirical-provenance-on-experimental-probability");
    // Validation reports the tampering; it never rewrites the record it inspects.
    const tamperedUncertainty = tampered.uncertainty;
    expect(tamperedUncertainty.mode === "experimental" && tamperedUncertainty.calibrated).toBe(false);
  });
});
