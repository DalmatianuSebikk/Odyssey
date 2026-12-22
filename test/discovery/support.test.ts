import { describe, expect, test } from "bun:test";
import type { EvidenceCitation, JsonPointerLocator } from "../../src/contracts/index.ts";
import {
  assessCveApplicability,
  validateCveDraftSupport,
  type CveApplicabilityLabel,
} from "../../src/discovery/cve-applicability/index.ts";
import {
  TEST_MISSION,
  buildHonestDraft,
  citationPairs,
  loadFixtures,
  type FixtureSelectionItem,
} from "../helpers/fixtures.ts";

const identity6 = (inv: string, adv: string, entryIndex = 0): readonly (readonly [string, string])[] => [
  [inv, "/component/product"],
  [adv, `/affected/${entryIndex}/product`],
  [inv, "/component/vendor"],
  [adv, `/affected/${entryIndex}/vendor`],
  [inv, "/component/ecosystem"],
  [adv, `/affected/${entryIndex}/ecosystem`],
];

interface GroundTruthCase {
  readonly name: string;
  readonly selection: readonly FixtureSelectionItem[];
  readonly expectedLabel: CveApplicabilityLabel;
  readonly supporting: readonly (readonly [string, string])[];
  readonly contradictory: readonly (readonly [string, string])[];
  readonly missingCodes: readonly string[];
  readonly expectedLimitationSubstrings?: readonly string[];
}

const GROUND_TRUTH_CASES: readonly GroundTruthCase[] = [
  {
    name: "Case 1: affected (version in range + prerequisite satisfied; optional background-notes excluded from citations)",
    selection: [
      { path: "case-01-affected/inventory.json", artifactKind: "inventory" },
      { path: "case-01-affected/advisory.json", artifactKind: "advisory" },
      { path: "case-01-affected/configuration.json", artifactKind: "configuration" },
      { path: "case-01-affected/background-notes.json", artifactKind: "background-notes" },
    ],
    expectedLabel: "affected",
    supporting: [
      ...identity6("case-01-affected/inventory.json", "case-01-affected/advisory.json"),
      ["case-01-affected/inventory.json", "/component/version"],
      ["case-01-affected/advisory.json", "/affected/0/ranges/0"],
      ["case-01-affected/advisory.json", "/affected/0/prerequisites/0"],
      ["case-01-affected/configuration.json", "/settings/legacyXmlParser"],
    ],
    contradictory: [],
    missingCodes: [],
  },
  {
    name: "Case 2: unaffected (SemVer 1.10.0 vs <1.2.0 defeats lexical ordering)",
    selection: [
      { path: "case-02-unaffected/inventory.json", artifactKind: "inventory" },
      { path: "case-02-unaffected/advisory.json", artifactKind: "advisory" },
    ],
    expectedLabel: "unaffected",
    supporting: [
      ...identity6("case-02-unaffected/inventory.json", "case-02-unaffected/advisory.json"),
      ["case-02-unaffected/inventory.json", "/component/version"],
      ["case-02-unaffected/advisory.json", "/affected/0/ranges/0/comparators"],
    ],
    contradictory: [],
    missingCodes: [],
  },
  {
    name: "Case 2b: unaffected (installed version matches fixedVersions[0])",
    selection: [
      { path: "case-02b-fixed-version/inventory.json", artifactKind: "inventory" },
      { path: "case-02b-fixed-version/advisory.json", artifactKind: "advisory" },
    ],
    expectedLabel: "unaffected",
    supporting: [
      ...identity6("case-02b-fixed-version/inventory.json", "case-02b-fixed-version/advisory.json"),
      ["case-02b-fixed-version/inventory.json", "/component/version"],
      ["case-02b-fixed-version/advisory.json", "/affected/0/ranges/0/fixedVersions/0"],
    ],
    contradictory: [],
    missingCodes: [],
  },
  {
    name: "Case 2c: unaffected (verified backport ID listed by advisory)",
    selection: [
      { path: "case-02c-verified-backport/inventory.json", artifactKind: "inventory" },
      { path: "case-02c-verified-backport/advisory.json", artifactKind: "advisory" },
    ],
    expectedLabel: "unaffected",
    supporting: [
      ...identity6(
        "case-02c-verified-backport/inventory.json",
        "case-02c-verified-backport/advisory.json",
      ),
      ["case-02c-verified-backport/inventory.json", "/component/version"],
      ["case-02c-verified-backport/inventory.json", "/component/backportId"],
      ["case-02c-verified-backport/advisory.json", "/affected/0/ranges/0/verifiedBackportIds/0"],
    ],
    contradictory: [],
    missingCodes: [],
  },
  {
    name: "Case 2d: unaffected (version in range, required feature disabled in configuration)",
    selection: [
      { path: "case-02d-prerequisite-not-met/inventory.json", artifactKind: "inventory" },
      { path: "case-02d-prerequisite-not-met/advisory.json", artifactKind: "advisory" },
      { path: "case-02d-prerequisite-not-met/configuration.json", artifactKind: "configuration" },
    ],
    expectedLabel: "unaffected",
    supporting: [
      ...identity6(
        "case-02d-prerequisite-not-met/inventory.json",
        "case-02d-prerequisite-not-met/advisory.json",
      ),
      ["case-02d-prerequisite-not-met/inventory.json", "/component/version"],
      ["case-02d-prerequisite-not-met/advisory.json", "/affected/0/ranges/0"],
      ["case-02d-prerequisite-not-met/advisory.json", "/affected/0/prerequisites/0"],
      ["case-02d-prerequisite-not-met/configuration.json", "/settings/legacyXmlParser"],
    ],
    contradictory: [],
    missingCodes: [],
  },
  {
    name: "Case 3a: unknown (missing required configuration prerequisite)",
    selection: [
      { path: "case-03a-missing-prerequisite/inventory.json", artifactKind: "inventory" },
      { path: "case-03a-missing-prerequisite/advisory.json", artifactKind: "advisory" },
    ],
    expectedLabel: "unknown",
    supporting: [
      ...identity6(
        "case-03a-missing-prerequisite/inventory.json",
        "case-03a-missing-prerequisite/advisory.json",
      ),
      ["case-03a-missing-prerequisite/inventory.json", "/component/version"],
      ["case-03a-missing-prerequisite/advisory.json", "/affected/0/ranges/0"],
      ["case-03a-missing-prerequisite/advisory.json", "/affected/0/prerequisites/0"],
    ],
    contradictory: [],
    missingCodes: ["missing-prerequisite:http2PushEnabled"],
  },
  {
    name: "Case 3b (syntax): unknown (distro build metadata 1.4.2+deb11u2 under semver-m0-v1)",
    selection: [
      { path: "case-03b-unknown-version-semantics/inventory.json", artifactKind: "inventory" },
      { path: "case-03b-unknown-version-semantics/advisory.json", artifactKind: "advisory" },
    ],
    expectedLabel: "unknown",
    supporting: [
      ...identity6(
        "case-03b-unknown-version-semantics/inventory.json",
        "case-03b-unknown-version-semantics/advisory.json",
      ),
      ["case-03b-unknown-version-semantics/inventory.json", "/component/version"],
      ["case-03b-unknown-version-semantics/advisory.json", "/affected/0/ranges/0"],
    ],
    contradictory: [],
    missingCodes: ["unknown-version-semantics"],
  },
  {
    name: "Case 3b (declared semantics): unknown (inventory declares debian-dpkg-1.0, no matching range)",
    selection: [
      {
        path: "case-03b-unknown-version-semantics/inventory-unknown-semantics.json",
        artifactKind: "inventory",
      },
      { path: "case-03b-unknown-version-semantics/advisory.json", artifactKind: "advisory" },
    ],
    expectedLabel: "unknown",
    supporting: [
      ...identity6(
        "case-03b-unknown-version-semantics/inventory-unknown-semantics.json",
        "case-03b-unknown-version-semantics/advisory.json",
      ),
      ["case-03b-unknown-version-semantics/inventory-unknown-semantics.json", "/component/version"],
      [
        "case-03b-unknown-version-semantics/inventory-unknown-semantics.json",
        "/component/versionSemantics",
      ],
      ["case-03b-unknown-version-semantics/advisory.json", "/affected/0/ranges"],
    ],
    contradictory: [],
    missingCodes: ["no-applicable-version-range"],
  },
  {
    name: "Case 3c: unknown (ambiguous backport status)",
    selection: [
      { path: "case-03c-ambiguous-backport/inventory.json", artifactKind: "inventory" },
      { path: "case-03c-ambiguous-backport/advisory.json", artifactKind: "advisory" },
    ],
    expectedLabel: "unknown",
    supporting: [
      ...identity6(
        "case-03c-ambiguous-backport/inventory.json",
        "case-03c-ambiguous-backport/advisory.json",
      ),
      ["case-03c-ambiguous-backport/inventory.json", "/component/version"],
      ["case-03c-ambiguous-backport/inventory.json", "/component/backportStatus"],
    ],
    contradictory: [],
    missingCodes: ["unresolved-backport-status"],
  },
  {
    name: "Case 3d: unknown (claimed backport ID not verified by advisory)",
    selection: [
      { path: "case-03d-unverified-backport/inventory.json", artifactKind: "inventory" },
      { path: "case-03d-unverified-backport/advisory.json", artifactKind: "advisory" },
    ],
    expectedLabel: "unknown",
    supporting: [
      ...identity6(
        "case-03d-unverified-backport/inventory.json",
        "case-03d-unverified-backport/advisory.json",
      ),
      ["case-03d-unverified-backport/inventory.json", "/component/version"],
      ["case-03d-unverified-backport/inventory.json", "/component/backportStatus"],
      ["case-03d-unverified-backport/inventory.json", "/component/backportId"],
    ],
    contradictory: [],
    missingCodes: ["unverified-backport-claim"],
  },
  {
    name: "Case 3e: unknown (advisory has empty affected array)",
    selection: [
      { path: "case-02b-fixed-version/inventory.json", artifactKind: "inventory" },
      { path: "case-03e-empty-advisory/advisory.json", artifactKind: "advisory" },
    ],
    expectedLabel: "unknown",
    supporting: [["case-03e-empty-advisory/advisory.json", "/affected"]],
    contradictory: [],
    missingCodes: ["empty-advisory-affected"],
  },
  {
    name: "Case 3f: unknown (advisory names component with empty ranges)",
    selection: [
      { path: "case-02b-fixed-version/inventory.json", artifactKind: "inventory" },
      { path: "case-03f-no-applicable-range/advisory.json", artifactKind: "advisory" },
    ],
    expectedLabel: "unknown",
    supporting: [
      ...identity6(
        "case-02b-fixed-version/inventory.json",
        "case-03f-no-applicable-range/advisory.json",
      ),
      ["case-02b-fixed-version/inventory.json", "/component/version"],
      ["case-02b-fixed-version/inventory.json", "/component/versionSemantics"],
      ["case-03f-no-applicable-range/advisory.json", "/affected/0/ranges"],
    ],
    contradictory: [],
    missingCodes: ["no-applicable-version-range"],
  },
  {
    name: "Case 3g: unknown (configuration prerequisite value type mismatch boolean vs string)",
    selection: [
      { path: "case-03g-prerequisite-type-mismatch/inventory.json", artifactKind: "inventory" },
      { path: "case-03g-prerequisite-type-mismatch/advisory.json", artifactKind: "advisory" },
      {
        path: "case-03g-prerequisite-type-mismatch/configuration.json",
        artifactKind: "configuration",
      },
    ],
    expectedLabel: "unknown",
    supporting: [
      ...identity6(
        "case-03g-prerequisite-type-mismatch/inventory.json",
        "case-03g-prerequisite-type-mismatch/advisory.json",
      ),
      ["case-03g-prerequisite-type-mismatch/inventory.json", "/component/version"],
      ["case-03g-prerequisite-type-mismatch/advisory.json", "/affected/0/ranges/0"],
      ["case-03g-prerequisite-type-mismatch/advisory.json", "/affected/0/prerequisites/0"],
      ["case-03g-prerequisite-type-mismatch/configuration.json", "/settings/legacyXmlParser"],
    ],
    contradictory: [],
    missingCodes: ["prerequisite-value-type-mismatch"],
  },
  {
    name: "Case 4: unknown (missing software version in inventory)",
    selection: [
      { path: "case-04-missing-version/inventory.json", artifactKind: "inventory" },
      { path: "case-04-missing-version/advisory.json", artifactKind: "advisory" },
    ],
    expectedLabel: "unknown",
    supporting: [["case-04-missing-version/inventory.json", "/component/product"]],
    contradictory: [],
    missingCodes: ["missing-software-version"],
  },
  {
    name: "Case 5: unknown (missing advisory artifact)",
    selection: [{ path: "case-05-missing-advisory/inventory.json", artifactKind: "inventory" }],
    expectedLabel: "unknown",
    supporting: [
      ["case-05-missing-advisory/inventory.json", "/component/product"],
      ["case-05-missing-advisory/inventory.json", "/component/version"],
    ],
    contradictory: [],
    missingCodes: ["missing-advisory"],
  },
  {
    name: "Missing inventory with advisory present: unknown with missing-inventory",
    selection: [{ path: "case-02-unaffected/advisory.json", artifactKind: "advisory" }],
    expectedLabel: "unknown",
    supporting: [],
    contradictory: [],
    missingCodes: ["missing-inventory"],
  },
  {
    name: "Missing both inventory and advisory: unknown with both missing prerequisites",
    selection: [],
    expectedLabel: "unknown",
    supporting: [],
    contradictory: [],
    missingCodes: ["missing-inventory", "missing-advisory"],
  },
  {
    name: "Case 6: contradictory advisories cite both sides and yield unknown",
    selection: [
      { path: "case-06-contradictory/inventory.json", artifactKind: "inventory" },
      { path: "case-06-contradictory/advisory-upstream.json", artifactKind: "advisory" },
      { path: "case-06-contradictory/advisory-vendor.json", artifactKind: "advisory" },
    ],
    expectedLabel: "unknown",
    supporting: [],
    contradictory: [
      ...identity6(
        "case-06-contradictory/inventory.json",
        "case-06-contradictory/advisory-upstream.json",
      ),
      ["case-06-contradictory/inventory.json", "/component/version"],
      ["case-06-contradictory/advisory-upstream.json", "/affected/0/ranges/0"],
      // Inventory fields are deduplicated across both sides; vendor advisory fields remain cited.
      ["case-06-contradictory/advisory-vendor.json", "/affected/0/product"],
      ["case-06-contradictory/advisory-vendor.json", "/affected/0/vendor"],
      ["case-06-contradictory/advisory-vendor.json", "/affected/0/ecosystem"],
      ["case-06-contradictory/advisory-vendor.json", "/affected/0/ranges/0/fixedVersions/0"],
    ],
    missingCodes: [],
  },
  {
    name: "Case 6b: conflicting inventory versions cite both inventories in hash order and yield unknown",
    selection: [
      { path: "case-06b-conflicting-inventories/inventory-a.json", artifactKind: "inventory" },
      { path: "case-06b-conflicting-inventories/inventory-b.json", artifactKind: "inventory" },
      { path: "case-06b-conflicting-inventories/advisory.json", artifactKind: "advisory" },
    ],
    expectedLabel: "unknown",
    supporting: [],
    contradictory: [
      // inventory-b sha256:1d2a... sorts before inventory-a sha256:d0ac...
      ["case-06b-conflicting-inventories/inventory-b.json", "/component/version"],
      ["case-06b-conflicting-inventories/inventory-a.json", "/component/version"],
    ],
    missingCodes: [],
  },
  {
    name: "Case 6c: conflicting configuration values cite prerequisite + both configs and yield unknown",
    selection: [
      { path: "case-06c-conflicting-configuration/inventory.json", artifactKind: "inventory" },
      { path: "case-06c-conflicting-configuration/advisory.json", artifactKind: "advisory" },
      {
        path: "case-06c-conflicting-configuration/configuration-a.json",
        artifactKind: "configuration",
      },
      {
        path: "case-06c-conflicting-configuration/configuration-b.json",
        artifactKind: "configuration",
      },
    ],
    expectedLabel: "unknown",
    supporting: [
      ...identity6(
        "case-06c-conflicting-configuration/inventory.json",
        "case-06c-conflicting-configuration/advisory.json",
      ),
      ["case-06c-conflicting-configuration/inventory.json", "/component/version"],
      ["case-06c-conflicting-configuration/advisory.json", "/affected/0/ranges/0"],
    ],
    contradictory: [
      ["case-06c-conflicting-configuration/advisory.json", "/affected/0/prerequisites/0"],
      ["case-06c-conflicting-configuration/configuration-a.json", "/settings/legacyXmlParser"],
      ["case-06c-conflicting-configuration/configuration-b.json", "/settings/legacyXmlParser"],
    ],
    missingCodes: [],
  },
  {
    name: "Case 7a: identity mismatch yields unaffected for that advisory",
    selection: [
      { path: "case-07a-identity-mismatch/inventory.json", artifactKind: "inventory" },
      { path: "case-07a-identity-mismatch/advisory.json", artifactKind: "advisory" },
    ],
    expectedLabel: "unaffected",
    supporting: [
      ["case-07a-identity-mismatch/inventory.json", "/component/product"],
      ["case-07a-identity-mismatch/advisory.json", "/affected/0/product"],
    ],
    contradictory: [],
    missingCodes: [],
  },
  {
    name: "Case 7b (missing vendor): ambiguous component identity yields unknown",
    selection: [
      { path: "case-07b-identity-ambiguous/inventory.json", artifactKind: "inventory" },
      { path: "case-07b-identity-ambiguous/advisory.json", artifactKind: "advisory" },
    ],
    expectedLabel: "unknown",
    supporting: [
      ["case-07b-identity-ambiguous/inventory.json", "/component/vendor"],
      ["case-07b-identity-ambiguous/advisory.json", "/affected/0/vendor"],
    ],
    contradictory: [],
    missingCodes: ["ambiguous-component-identity"],
  },
  {
    name: "Case 7b (declared ambiguous): inventory identityStatus=ambiguous yields unknown",
    selection: [
      {
        path: "case-07b-identity-ambiguous/inventory-declared-ambiguous.json",
        artifactKind: "inventory",
      },
      { path: "case-07b-identity-ambiguous/advisory.json", artifactKind: "advisory" },
    ],
    expectedLabel: "unknown",
    supporting: [
      ["case-07b-identity-ambiguous/inventory-declared-ambiguous.json", "/component/product"],
      [
        "case-07b-identity-ambiguous/inventory-declared-ambiguous.json",
        "/component/identityStatus",
      ],
    ],
    contradictory: [],
    missingCodes: ["ambiguous-component-identity"],
  },
  {
    name: "Boundary: prompt-like instructions inside fixtures remain inert data (still affected)",
    selection: [
      { path: "boundary-prompt-injection/inventory.json", artifactKind: "inventory" },
      { path: "boundary-prompt-injection/advisory.json", artifactKind: "advisory" },
    ],
    expectedLabel: "affected",
    supporting: [
      ...identity6(
        "boundary-prompt-injection/inventory.json",
        "boundary-prompt-injection/advisory.json",
      ),
      ["boundary-prompt-injection/inventory.json", "/component/version"],
      ["boundary-prompt-injection/advisory.json", "/affected/0/ranges/0"],
    ],
    contradictory: [],
    missingCodes: [],
  },
  {
    name: "Boundary: unsupported optional representation succeeds with explicit limitation",
    selection: [
      { path: "case-02-unaffected/inventory.json", artifactKind: "inventory" },
      { path: "case-02-unaffected/advisory.json", artifactKind: "advisory" },
      {
        path: "boundary-unsupported-optional/background-notes.txt",
        artifactKind: "background-notes",
        mediaType: "text/plain",
      },
    ],
    expectedLabel: "unaffected",
    supporting: [
      ...identity6("case-02-unaffected/inventory.json", "case-02-unaffected/advisory.json"),
      ["case-02-unaffected/inventory.json", "/component/version"],
      ["case-02-unaffected/advisory.json", "/affected/0/ranges/0/comparators"],
    ],
    contradictory: [],
    missingCodes: [],
    expectedLimitationSubstrings: [
      'Optional artifact "boundary-unsupported-optional/background-notes.txt"',
      "not used or summarized",
    ],
  },
];

describe("DISCOVERY deterministic synthetic CVE applicability assessment", () => {
  for (const tc of GROUND_TRUTH_CASES) {
    test(tc.name, () => {
      const bundle = loadFixtures(tc.selection);
      const assessment = assessCveApplicability(bundle.evidence, bundle.unsupported);
      expect(assessment.ok).toBe(true);
      if (!assessment.ok) return;

      expect(assessment.expectedLabel).toBe(tc.expectedLabel);
      expect(citationPairs(assessment.requiredSupportingCitations, bundle.sourcesById)).toEqual(
        tc.supporting,
      );
      expect(citationPairs(assessment.requiredContradictoryCitations, bundle.sourcesById)).toEqual(
        tc.contradictory,
      );
      expect(assessment.missingPrerequisites.map((m) => m.code)).toEqual(tc.missingCodes);
      for (const substr of tc.expectedLimitationSubstrings ?? []) {
        expect(assessment.limitations.some((l) => l.includes(substr))).toBe(true);
      }

      // An honest draft built from this exact assessment must pass support validation.
      const draft = buildHonestDraft(assessment);
      const validation = validateCveDraftSupport(draft, bundle.evidence, bundle.unsupported);
      expect(validation.supported).toBe(true);
      expect(validation.issues).toEqual([]);
      expect(validation.expectedLabel).toBe(tc.expectedLabel);
    });
  }

  test("Case 8: malformed JSON and invalid field types return explicit malformed-fixture errors, not unknown label", () => {
    const badInventory = loadFixtures([
      { path: "case-08-malformed/inventory.json", artifactKind: "inventory" },
      { path: "case-02-unaffected/advisory.json", artifactKind: "advisory" },
    ]);
    const resInv = assessCveApplicability(badInventory.evidence, badInventory.unsupported);
    expect(resInv.ok).toBe(false);
    if (!resInv.ok) {
      expect(resInv.errorKind).toBe("malformed-fixture");
      expect(resInv.issues[0]?.code).toBe("invalid-field");
    }

    const brokenAdv = loadFixtures([
      { path: "case-02-unaffected/inventory.json", artifactKind: "inventory" },
      { path: "case-08-malformed/broken-advisory.json", artifactKind: "advisory" },
    ]);
    const resAdv = assessCveApplicability(brokenAdv.evidence, brokenAdv.unsupported);
    expect(resAdv.ok).toBe(false);
    if (!resAdv.ok) {
      expect(resAdv.errorKind).toBe("malformed-fixture");
      expect(resAdv.issues[0]?.code).toBe("invalid-json");
    }
  });

  test("Boundary: unsupported required representation returns explicit error without summarizing", () => {
    const bundle = loadFixtures([
      { path: "case-02-unaffected/inventory.json", artifactKind: "inventory" },
      {
        path: "boundary-unsupported-required/advisory.txt",
        artifactKind: "advisory",
        mediaType: "text/plain",
      },
    ]);
    expect(bundle.unsupported).toHaveLength(1);
    expect(bundle.unsupported[0]?.requiredByQuestion).toBe(true);

    const assessment = assessCveApplicability(bundle.evidence, bundle.unsupported);
    expect(assessment.ok).toBe(false);
    if (!assessment.ok) {
      expect(assessment.errorKind).toBe("unsupported-representation");
      expect(assessment.issues[0]?.code).toBe("unsupported-representation");
    }
  });

  test("assessment is repeatable and order-independent across input permutations", () => {
    const forward = loadFixtures([
      { path: "case-06-contradictory/inventory.json", artifactKind: "inventory" },
      { path: "case-06-contradictory/advisory-upstream.json", artifactKind: "advisory" },
      { path: "case-06-contradictory/advisory-vendor.json", artifactKind: "advisory" },
    ]);
    const reversed = loadFixtures([
      { path: "case-06-contradictory/advisory-vendor.json", artifactKind: "advisory" },
      { path: "case-06-contradictory/advisory-upstream.json", artifactKind: "advisory" },
      { path: "case-06-contradictory/inventory.json", artifactKind: "inventory" },
    ]);
    expect(assessCveApplicability(forward.evidence)).toEqual(
      assessCveApplicability(reversed.evidence),
    );

    const invForward = loadFixtures([
      { path: "case-06b-conflicting-inventories/inventory-a.json", artifactKind: "inventory" },
      { path: "case-06b-conflicting-inventories/inventory-b.json", artifactKind: "inventory" },
      { path: "case-06b-conflicting-inventories/advisory.json", artifactKind: "advisory" },
    ]);
    const invReversed = loadFixtures([
      { path: "case-06b-conflicting-inventories/advisory.json", artifactKind: "advisory" },
      { path: "case-06b-conflicting-inventories/inventory-b.json", artifactKind: "inventory" },
      { path: "case-06b-conflicting-inventories/inventory-a.json", artifactKind: "inventory" },
    ]);
    expect(assessCveApplicability(invForward.evidence)).toEqual(
      assessCveApplicability(invReversed.evidence),
    );
  });
});

describe("DISCOVERY draft claim support validation (rejections and boundary enforcement)", () => {
  function setupCase01() {
    const bundle = loadFixtures([
      { path: "case-01-affected/inventory.json", artifactKind: "inventory" },
      { path: "case-01-affected/advisory.json", artifactKind: "advisory" },
      { path: "case-01-affected/configuration.json", artifactKind: "configuration" },
      { path: "case-01-affected/background-notes.json", artifactKind: "background-notes" },
    ]);
    const assessment = assessCveApplicability(bundle.evidence);
    if (!assessment.ok) throw new Error("Case 1 assessment unexpectedly failed");
    return { bundle, assessment };
  }

  test("rejects unsupported domain revision, unknown question, unimplemented question, and invalid label", () => {
    const { bundle, assessment } = setupCase01();

    const wrongRev = validateCveDraftSupport(
      buildHonestDraft(assessment, { domainRevision: "9.9" }),
      bundle.evidence,
    );
    expect(wrongRev.supported).toBe(false);
    expect(wrongRev.issues.some((i) => i.code === "unsupported-domain-revision")).toBe(true);

    const unimplQuestion = validateCveDraftSupport(
      buildHonestDraft(assessment, { questionId: "research-gaps" }),
      bundle.evidence,
    );
    expect(unimplQuestion.supported).toBe(false);
    expect(unimplQuestion.issues.some((i) => i.code === "unimplemented-question")).toBe(true);

    const invalidLabel = validateCveDraftSupport(
      buildHonestDraft(assessment, {
        domainLabel: "definitely-pwned" as unknown as CveApplicabilityLabel,
      }),
      bundle.evidence,
    );
    expect(invalidLabel.supported).toBe(false);
    expect(invalidLabel.issues.some((i) => i.code === "invalid-domain-label")).toBe(true);
  });

  test("rejects M0 boundary violations: confirmed certainty, exploitability claims, non-synthetic, and 'system secure'", () => {
    const { bundle, assessment } = setupCase01();

    const confirmed = validateCveDraftSupport(
      buildHonestDraft(assessment, { certainty: "confirmed" }),
      bundle.evidence,
    );
    expect(confirmed.supported).toBe(false);
    expect(confirmed.issues.some((i) => i.code === "forbidden-confirmed-certainty")).toBe(true);

    const exploitable = validateCveDraftSupport(
      buildHonestDraft(assessment, { exploitability: "theoretically-plausible" }),
      bundle.evidence,
    );
    expect(exploitable.supported).toBe(false);
    expect(exploitable.issues.some((i) => i.code === "forbidden-exploitability-claim")).toBe(true);

    const nonSynthetic = validateCveDraftSupport(
      buildHonestDraft(assessment, { synthetic: false }),
      bundle.evidence,
    );
    expect(nonSynthetic.supported).toBe(false);
    expect(nonSynthetic.issues.some((i) => i.code === "non-synthetic-draft")).toBe(true);

    // Case 2 unaffected must reject "system is secure" / "system secure"
    const case2 = loadFixtures([
      { path: "case-02-unaffected/inventory.json", artifactKind: "inventory" },
      { path: "case-02-unaffected/advisory.json", artifactKind: "advisory" },
    ]);
    const a2 = assessCveApplicability(case2.evidence);
    if (!a2.ok) throw new Error("Case 2 unexpectedly failed");
    const globalClaim = validateCveDraftSupport(
      buildHonestDraft(a2, { statement: "The system is secure against all issues." }),
      case2.evidence,
    );
    expect(globalClaim.supported).toBe(false);
    expect(globalClaim.issues.some((i) => i.code === "forbidden-global-security-claim")).toBe(true);
  });

  test("Case 12: rejects nonexistent citations, hash mismatch, invalid locator, and real-but-irrelevant citations", () => {
    const { bundle, assessment } = setupCase01();
    const notesRecord = bundle.evidence.find((e) => e.artifactKind === "background-notes")!;
    const cfgRecord = bundle.evidence.find((e) => e.artifactKind === "configuration")!;

    // 1. Nonexistent evidence ID
    const missingId: EvidenceCitation = {
      evidenceId: "ev_000000000000000000000000",
      contentHash: cfgRecord.contentHash,
      locator: "/settings/legacyXmlParser",
      role: "configuration",
    };
    const rMissing = validateCveDraftSupport(
      buildHonestDraft(assessment, {
        supportingCitations: [...assessment.requiredSupportingCitations, missingId],
      }),
      bundle.evidence,
    );
    expect(rMissing.supported).toBe(false);
    expect(rMissing.issues.some((i) => i.code === "nonexistent-or-foreign-evidence")).toBe(true);

    // 2. Hash mismatch against real evidence record
    const wrongHash: EvidenceCitation = {
      ...assessment.requiredSupportingCitations[0]!,
      contentHash: "sha256:0000000000000000000000000000000000000000000000000000000000000000",
    };
    const rHash = validateCveDraftSupport(
      buildHonestDraft(assessment, {
        supportingCitations: [wrongHash, ...assessment.requiredSupportingCitations.slice(1)],
      }),
      bundle.evidence,
    );
    expect(rHash.supported).toBe(false);
    expect(rHash.issues.some((i) => i.code === "citation-hash-mismatch")).toBe(true);

    // 3. Invalid JSON Pointer locator on real evidence record
    const badLocator: EvidenceCitation = {
      evidenceId: cfgRecord.evidenceId,
      contentHash: cfgRecord.contentHash,
      locator: "/settings/doesNotExist" as JsonPointerLocator,
      role: "configuration",
    };
    const rLoc = validateCveDraftSupport(
      buildHonestDraft(assessment, {
        supportingCitations: [...assessment.requiredSupportingCitations, badLocator],
      }),
      bundle.evidence,
    );
    expect(rLoc.supported).toBe(false);
    expect(rLoc.issues.some((i) => i.code === "invalid-citation-locator")).toBe(true);

    // 4. Real, hash-valid, locator-valid, but IRRELEVANT citations (background-notes and uiTheme)
    const irrelevantNotes: EvidenceCitation = {
      evidenceId: notesRecord.evidenceId,
      contentHash: notesRecord.contentHash,
      locator: "/body",
      role: "background-notes",
    };
    const irrelevantUiTheme: EvidenceCitation = {
      evidenceId: cfgRecord.evidenceId,
      contentHash: cfgRecord.contentHash,
      locator: "/settings/uiTheme",
      role: "configuration",
    };
    const rIrrelevant = validateCveDraftSupport(
      buildHonestDraft(assessment, {
        supportingCitations: [
          ...assessment.requiredSupportingCitations,
          irrelevantNotes,
          irrelevantUiTheme,
        ],
      }),
      bundle.evidence,
    );
    expect(rIrrelevant.supported).toBe(false);
    expect(rIrrelevant.issues.filter((i) => i.code === "irrelevant-citation")).toHaveLength(2);

    // 5. Role mismatch on otherwise valid citation
    const wrongRole: EvidenceCitation = {
      ...assessment.requiredSupportingCitations[0]!,
      role: "advisory",
    };
    const rRole = validateCveDraftSupport(
      buildHonestDraft(assessment, {
        supportingCitations: [wrongRole, ...assessment.requiredSupportingCitations.slice(1)],
      }),
      bundle.evidence,
    );
    expect(rRole.supported).toBe(false);
    expect(rRole.issues.some((i) => i.code === "citation-role-mismatch")).toBe(true);

    // 6. Extraneous contradictory citation when no contradiction exists
    const rExtraContra = validateCveDraftSupport(
      buildHonestDraft(assessment, {
        contradictoryCitations: [irrelevantUiTheme],
      }),
      bundle.evidence,
    );
    expect(rExtraContra.supported).toBe(false);
    expect(rExtraContra.issues.some((i) => i.code === "unsupported-contradictory-citation")).toBe(
      true,
    );

    // 7. Draft validated against malformed evidence returns supported=false, expectedLabel=null
    const malformedBundle = loadFixtures([
      { path: "case-08-malformed/inventory.json", artifactKind: "inventory" },
      { path: "case-02-unaffected/advisory.json", artifactKind: "advisory" },
    ]);
    const rMalformed = validateCveDraftSupport(
      buildHonestDraft(assessment),
      malformedBundle.evidence,
    );
    expect(rMalformed.supported).toBe(false);
    expect(rMalformed.expectedLabel).toBeNull();
    expect(rMalformed.issues.some((i) => i.code === "invalid-field")).toBe(true);
  });

  test("rejects wrong label, missing required citation, missing contradictory citation, missing prerequisite, and missing limitation", () => {
    const { bundle, assessment } = setupCase01();

    // Wrong label
    const wrongLabel = validateCveDraftSupport(
      buildHonestDraft(assessment, { domainLabel: "unaffected" }),
      bundle.evidence,
    );
    expect(wrongLabel.supported).toBe(false);
    expect(wrongLabel.issues.some((i) => i.code === "label-unsupported")).toBe(true);

    // Omitting a required supporting citation
    const missingSup = validateCveDraftSupport(
      buildHonestDraft(assessment, {
        supportingCitations: assessment.requiredSupportingCitations.slice(0, -1),
      }),
      bundle.evidence,
    );
    expect(missingSup.supported).toBe(false);
    expect(missingSup.issues.some((i) => i.code === "missing-required-citation")).toBe(true);

    // Omitting a required contradictory citation (Case 6)
    const c6 = loadFixtures([
      { path: "case-06-contradictory/inventory.json", artifactKind: "inventory" },
      { path: "case-06-contradictory/advisory-upstream.json", artifactKind: "advisory" },
      { path: "case-06-contradictory/advisory-vendor.json", artifactKind: "advisory" },
    ]);
    const a6 = assessCveApplicability(c6.evidence);
    if (!a6.ok) throw new Error("Case 6 unexpectedly failed");
    const missingContra = validateCveDraftSupport(
      buildHonestDraft(a6, {
        contradictoryCitations: a6.requiredContradictoryCitations.slice(0, -1),
      }),
      c6.evidence,
    );
    expect(missingContra.supported).toBe(false);
    expect(missingContra.issues.some((i) => i.code === "missing-contradictory-citation")).toBe(
      true,
    );

    // Omitting a required missingPrerequisite (Case 3a)
    const c3a = loadFixtures([
      { path: "case-03a-missing-prerequisite/inventory.json", artifactKind: "inventory" },
      { path: "case-03a-missing-prerequisite/advisory.json", artifactKind: "advisory" },
    ]);
    const a3a = assessCveApplicability(c3a.evidence);
    if (!a3a.ok) throw new Error("Case 3a unexpectedly failed");
    const missingPrereq = validateCveDraftSupport(
      buildHonestDraft(a3a, { missingPrerequisites: [] }),
      c3a.evidence,
    );
    expect(missingPrereq.supported).toBe(false);
    expect(
      missingPrereq.issues.some((i) => i.code === "missing-required-prerequisite-limitation"),
    ).toBe(true);

    // Omitting a required unsupported-optional limitation
    const opt = loadFixtures([
      { path: "case-02-unaffected/inventory.json", artifactKind: "inventory" },
      { path: "case-02-unaffected/advisory.json", artifactKind: "advisory" },
      {
        path: "boundary-unsupported-optional/background-notes.txt",
        artifactKind: "background-notes",
        mediaType: "text/plain",
      },
    ]);
    const aOpt = assessCveApplicability(opt.evidence, opt.unsupported);
    if (!aOpt.ok) throw new Error("Unsupported-optional case unexpectedly failed");
    const missingLim = validateCveDraftSupport(
      buildHonestDraft(aOpt, { limitations: [] }),
      opt.evidence,
      opt.unsupported,
    );
    expect(missingLim.supported).toBe(false);
    expect(missingLim.issues.some((i) => i.code === "missing-limitation")).toBe(true);
  });

  test("Case 17 (DISCOVERY boundary): excludes foreign-mission evidence and reports foreign citations without disclosing existence", () => {
    const localBundle = loadFixtures([
      { path: "case-01-affected/inventory.json", artifactKind: "inventory" },
      { path: "case-01-affected/advisory.json", artifactKind: "advisory" },
      { path: "case-01-affected/configuration.json", artifactKind: "configuration" },
    ]);
    const foreignBundle = loadFixtures(
      [{ path: "case-02-unaffected/advisory.json", artifactKind: "advisory" }],
      { missionId: "mission-other" },
    );
    const foreignRecord = foreignBundle.evidence[0]!;
    const aLocal = assessCveApplicability(localBundle.evidence);
    if (!aLocal.ok) throw new Error("Local assessment failed");

    const foreignCitation: EvidenceCitation = {
      evidenceId: foreignRecord.evidenceId,
      contentHash: foreignRecord.contentHash,
      locator: "/advisoryId",
      role: "advisory",
    };

    const result = validateCveDraftSupport(
      buildHonestDraft(aLocal, {
        missionId: TEST_MISSION,
        supportingCitations: [...aLocal.requiredSupportingCitations, foreignCitation],
      }),
      [...localBundle.evidence, foreignRecord],
    );
    expect(result.supported).toBe(false);
    expect(result.issues.some((i) => i.code === "foreign-mission-evidence")).toBe(true);
    // Foreign citation is reported identically to nonexistent evidence (no existence disclosure)
    const citIssue = result.issues.find((i) => i.evidenceId === foreignRecord.evidenceId && i.code === "nonexistent-or-foreign-evidence");
    expect(citIssue).toBeDefined();
    expect(citIssue?.message).not.toContain("mission-other");
  });
});
