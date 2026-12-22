import { describe, expect, test } from "bun:test";
import {
  CVE_APPLICABILITY_LABELS,
  CVE_DCS_DECLARATION,
  CVE_DCS_VERSION,
  CVE_DOMAIN_ID,
  CVE_DOMAIN_REVISION,
  CVE_VERSION_SEMANTICS_ID,
  classifyCveRepresentation,
  isCveApplicabilityLabel,
  isSupportedCveArtifactKind,
  isSupportedCveMediaType,
  resolveCveDomainPin,
} from "../../src/discovery/cve-applicability/index.ts";

describe("CVE applicability DCS declaration", () => {
  test("pins exact domain identity, labels, roles, and M0 boundaries", () => {
    expect(CVE_DCS_DECLARATION.domainId).toBe(CVE_DOMAIN_ID);
    expect(CVE_DCS_DECLARATION.domainRevision).toBe(CVE_DOMAIN_REVISION);
    expect(CVE_DCS_DECLARATION.dcsVersion).toBe(CVE_DCS_VERSION);
    expect(CVE_DCS_DECLARATION.versionSemanticsId).toBe(CVE_VERSION_SEMANTICS_ID);
    expect(CVE_DCS_DECLARATION.status).toBe("m0-synthetic");
    expect(CVE_DCS_DECLARATION.implementedQuestionIds).toEqual(["applicability"]);
    expect(CVE_APPLICABILITY_LABELS).toEqual(["affected", "unaffected", "unknown"]);
    expect(CVE_DCS_DECLARATION.requiredEvidenceRoles).toEqual(["inventory", "advisory"]);
    expect(CVE_DCS_DECLARATION.optionalEvidenceRoles).toEqual([
      "configuration",
      "background-notes",
    ]);
    expect(CVE_DCS_DECLARATION.forbiddenOperations).toContain("shell.exec");
    expect(CVE_DCS_DECLARATION.forbiddenOperations).toContain("network.scan");
    expect(CVE_DCS_DECLARATION.forbiddenOperations).toContain("exploit.exec");
  });

  test("resolves pinned applicability question and explicitly rejects mismatches or unimplemented questions", () => {
    const valid = resolveCveDomainPin({
      domainId: CVE_DOMAIN_ID,
      domainRevision: CVE_DOMAIN_REVISION,
      dcsVersion: CVE_DCS_VERSION,
      questionId: "applicability",
    });
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.question.questionId).toBe("applicability");
      expect(valid.question.outputLabels).toEqual(["affected", "unaffected", "unknown"]);
    }

    const wrongDomain = resolveCveDomainPin({
      domainId: "other-domain",
      domainRevision: CVE_DOMAIN_REVISION,
      dcsVersion: CVE_DCS_VERSION,
      questionId: "applicability",
    });
    expect(wrongDomain.ok).toBe(false);
    if (!wrongDomain.ok) expect(wrongDomain.code).toBe("unsupported-domain");

    const wrongRev = resolveCveDomainPin({
      domainId: CVE_DOMAIN_ID,
      domainRevision: "0.1",
      dcsVersion: CVE_DCS_VERSION,
      questionId: "applicability",
    });
    expect(wrongRev.ok).toBe(false);
    if (!wrongRev.ok) expect(wrongRev.code).toBe("unsupported-domain-revision");

    const wrongDcs = resolveCveDomainPin({
      domainId: CVE_DOMAIN_ID,
      domainRevision: CVE_DOMAIN_REVISION,
      dcsVersion: "0.2",
      questionId: "applicability",
    });
    expect(wrongDcs.ok).toBe(false);
    if (!wrongDcs.ok) expect(wrongDcs.code).toBe("unsupported-dcs-version");

    const unknownQuestion = resolveCveDomainPin({
      domainId: CVE_DOMAIN_ID,
      domainRevision: CVE_DOMAIN_REVISION,
      dcsVersion: CVE_DCS_VERSION,
      questionId: "exploitability",
    });
    expect(unknownQuestion.ok).toBe(false);
    if (!unknownQuestion.ok) expect(unknownQuestion.code).toBe("unsupported-question");

    // Declared in DCS but explicitly unimplemented in M0
    const unimplemented = resolveCveDomainPin({
      domainId: CVE_DOMAIN_ID,
      domainRevision: CVE_DOMAIN_REVISION,
      dcsVersion: CVE_DCS_VERSION,
      questionId: "research-gaps",
    });
    expect(unimplemented.ok).toBe(false);
    if (!unimplemented.ok) expect(unimplemented.code).toBe("unimplemented-question");
  });

  test("classifies supported vs unsupported required/optional representations", () => {
    expect(
      classifyCveRepresentation({
        artifactKind: "inventory",
        mediaType: "application/json",
        questionId: "applicability",
      }),
    ).toEqual({ supported: true });

    const reqText = classifyCveRepresentation({
      artifactKind: "advisory",
      mediaType: "text/plain",
      questionId: "applicability",
    });
    expect(reqText.supported).toBe(false);
    if (!reqText.supported) {
      expect(reqText.code).toBe("unsupported-media-type");
      expect(reqText.requiredByQuestion).toBe(true);
    }

    const optText = classifyCveRepresentation({
      artifactKind: "background-notes",
      mediaType: "text/plain",
      questionId: "applicability",
    });
    expect(optText.supported).toBe(false);
    if (!optText.supported) {
      expect(optText.code).toBe("unsupported-media-type");
      expect(optText.requiredByQuestion).toBe(false);
    }

    const unknownKind = classifyCveRepresentation({
      artifactKind: "pcap-capture",
      mediaType: "application/json",
      questionId: "applicability",
    });
    expect(unknownKind.supported).toBe(false);
    if (!unknownKind.supported) {
      expect(unknownKind.code).toBe("unsupported-artifact-kind");
      expect(unknownKind.requiredByQuestion).toBe(false);
    }

    expect(isCveApplicabilityLabel("affected")).toBe(true);
    expect(isCveApplicabilityLabel("patched")).toBe(false);
    expect(isSupportedCveArtifactKind("configuration")).toBe(true);
    expect(isSupportedCveArtifactKind("binary")).toBe(false);
    expect(isSupportedCveMediaType("application/json")).toBe(true);
    expect(isSupportedCveMediaType("text/markdown")).toBe(false);
  });
});
