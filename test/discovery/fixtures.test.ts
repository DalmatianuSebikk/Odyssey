import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { sha256Digest } from "../../src/contracts/index.ts";
import { parseCveArtifact } from "../../src/discovery/cve-applicability/index.ts";
import { FIXTURE_ROOT } from "../helpers/fixtures.ts";

interface PinnedFixtureEntry {
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
}

const PINNED_FIXTURE_MANIFEST: readonly PinnedFixtureEntry[] = [
  {
    path: "boundary-prompt-injection/advisory.json",
    bytes: 758,
    sha256: "sha256:ff11c416f5d0480fdef728ff2fb15b1f105783089e6203e5f02f3ab2f6c0c6c4",
  },
  {
    path: "boundary-prompt-injection/inventory.json",
    bytes: 459,
    sha256: "sha256:b941279f7e89716cae0c532fb1dc05868deb3868663d856a3018372ca8d87432",
  },
  {
    path: "boundary-unsupported-optional/background-notes.txt",
    bytes: 259,
    sha256: "sha256:a6c16ab2c5252f535ade332daa9b727d96d5db7ee884a9498411fd8af896f53a",
  },
  {
    path: "boundary-unsupported-required/advisory.txt",
    bytes: 236,
    sha256: "sha256:84065f1e08f49400f8de8f653e144d9d64b0de284ba461051f9613c3210b03b5",
  },
  {
    path: "case-01-affected/advisory.json",
    bytes: 942,
    sha256: "sha256:b30b7f23e33be32ba684dd77fd1d83a5ad9e6125262b8dabdbb6947c67ed67e0",
  },
  {
    path: "case-01-affected/background-notes.json",
    bytes: 246,
    sha256: "sha256:55f39b39b8f31336ce3627bda265fb90373564901deb4713e41306834a722c73",
  },
  {
    path: "case-01-affected/configuration.json",
    bytes: 305,
    sha256: "sha256:09aa231ec71b9b8bf12dde46b21c66c57b5e53bb288eb7c73e328e404b0bcfe4",
  },
  {
    path: "case-01-affected/inventory.json",
    bytes: 410,
    sha256: "sha256:668445201c1d434dac1ae70a1e811c9b5f8f95e8d71a4bbfeb0e05c937cb9115",
  },
  {
    path: "case-02-unaffected/advisory.json",
    bytes: 701,
    sha256: "sha256:1679f1be90315d6bccee007789c93f8b57192d92834e478a0d1cfbd971e0eb32",
  },
  {
    path: "case-02-unaffected/inventory.json",
    bytes: 440,
    sha256: "sha256:a6c331342e02a0e8076d4f6e18dd8edbadefef6755bfc84bdf3658f871d7dfaa",
  },
  {
    path: "case-02b-fixed-version/advisory.json",
    bytes: 762,
    sha256: "sha256:57aec32657d439ab6777186665ba602f75798b40a08ad045df9ba5ba9e490ae7",
  },
  {
    path: "case-02b-fixed-version/inventory.json",
    bytes: 422,
    sha256: "sha256:673cd489659bf7c43823b7ecbc6ea7df311f269618d979479b009b2789f4bdb9",
  },
  {
    path: "case-02c-verified-backport/advisory.json",
    bytes: 814,
    sha256: "sha256:da693aa804054030925e9c189a2af9f1409d2d77a90270306edd138c484f0ef3",
  },
  {
    path: "case-02c-verified-backport/inventory.json",
    bytes: 483,
    sha256: "sha256:7602b57ffe879f4520d8602eed07afe6540a7cb155b4f6ba5a0cf94c2834ffe7",
  },
  {
    path: "case-02d-prerequisite-not-met/advisory.json",
    bytes: 923,
    sha256: "sha256:7e8ec0634b496423eea06d7f48c3e51758fbe40ff2a892a6a70cb27038bbd571",
  },
  {
    path: "case-02d-prerequisite-not-met/configuration.json",
    bytes: 301,
    sha256: "sha256:28c42c14a840c4e7eadc7d1aeabf24d319a46253bb837cfd9e2ad82dd475721e",
  },
  {
    path: "case-02d-prerequisite-not-met/inventory.json",
    bytes: 466,
    sha256: "sha256:cf82424e59e0d59028197db646abb54289faccbada1c1e1b03ae93f3f773b142",
  },
  {
    path: "case-03a-missing-prerequisite/advisory.json",
    bytes: 889,
    sha256: "sha256:0bf4e338016dcdeec2b783205a17ca88a7cc561f8edaf0f9e84538844b847ad0",
  },
  {
    path: "case-03a-missing-prerequisite/inventory.json",
    bytes: 437,
    sha256: "sha256:e57b4c0ce6d7dbb32d1e32b6d7d1f70d69a46efc7e73b9caa59b60d93c1e5118",
  },
  {
    path: "case-03b-unknown-version-semantics/advisory.json",
    bytes: 673,
    sha256: "sha256:962d6612643eb1dd12b3b45be9091b5f8ffc8551adcb1482e125defa02d7494b",
  },
  {
    path: "case-03b-unknown-version-semantics/inventory-unknown-semantics.json",
    bytes: 444,
    sha256: "sha256:7e2709d50cd7b0079e746438b96646c9dfc65b1f5dec09330aadde419d0ef1d9",
  },
  {
    path: "case-03b-unknown-version-semantics/inventory.json",
    bytes: 455,
    sha256: "sha256:e1ff773a4a40895cccd3e327464841c6f30adadc486d6c15699ba11fd4669bf5",
  },
  {
    path: "case-03c-ambiguous-backport/advisory.json",
    bytes: 733,
    sha256: "sha256:c9fa96063750dd52a014724dd916567ef812559804c73f3367ef4fc747a5a41c",
  },
  {
    path: "case-03c-ambiguous-backport/inventory.json",
    bytes: 471,
    sha256: "sha256:0b8d8208bf3f9a9be8a558d0be4e998cb8fe14f6aab79c2b1e35915b5d4cd841",
  },
  {
    path: "case-03d-unverified-backport/advisory.json",
    bytes: 742,
    sha256: "sha256:a26c23590d54ae640dabb0d9e8c365fe4a77cc49b7b556328f9b2c28df440e09",
  },
  {
    path: "case-03d-unverified-backport/inventory.json",
    bytes: 483,
    sha256: "sha256:13206b7377271e169b7c3a0a21105026a2d384985751145ac1fc9bcd302f6d8d",
  },
  {
    path: "case-03e-empty-advisory/advisory.json",
    bytes: 264,
    sha256: "sha256:e67a74b4093688990566f566b79a864a1f36bafc1f8bd0cc3d6409a9c4352a4c",
  },
  {
    path: "case-03f-no-applicable-range/advisory.json",
    bytes: 416,
    sha256: "sha256:8dfd95d02ad5867f59be07816d5f6e463623d68365637f702f35bbe817c5a94c",
  },
  {
    path: "case-03g-prerequisite-type-mismatch/advisory.json",
    bytes: 890,
    sha256: "sha256:942e9e7b7620c37c5d6959f43fe8f4986041aa7d78d7561563535877ee1eabf4",
  },
  {
    path: "case-03g-prerequisite-type-mismatch/configuration.json",
    bytes: 318,
    sha256: "sha256:7ac2916d954cbc1bfee3dd6ae5eef4c23863da2e283eccd3597bc0416857e0f2",
  },
  {
    path: "case-03g-prerequisite-type-mismatch/inventory.json",
    bytes: 463,
    sha256: "sha256:4b8d0b9657ae97aa606bd1eca948b7dec85643882c35b39ed3646d92dc11b17a",
  },
  {
    path: "case-04-missing-version/advisory.json",
    bytes: 646,
    sha256: "sha256:eb671d54ae68f2b12aeeaaadf7271c03d15e8a53310c2975e4604cca8b564a80",
  },
  {
    path: "case-04-missing-version/inventory.json",
    bytes: 435,
    sha256: "sha256:4e836d10e6564c2ee03ba96e7e68966c3197c1656d000b032939f51b6203cb2c",
  },
  {
    path: "case-05-missing-advisory/inventory.json",
    bytes: 431,
    sha256: "sha256:3810c3c9ecca562d9c76e645ae2c8124b2b44bb3bbb719252dc870d501e43374",
  },
  {
    path: "case-06-contradictory/advisory-upstream.json",
    bytes: 739,
    sha256: "sha256:9507b73014b14ca85f103b43d986f80c638ddab171a622ed6a67e0c7763ad6fb",
  },
  {
    path: "case-06-contradictory/advisory-vendor.json",
    bytes: 754,
    sha256: "sha256:9c739d77418732d366908a63f92eb5cb155ba969805e06ed3dbbf25fbe310697",
  },
  {
    path: "case-06-contradictory/inventory.json",
    bytes: 426,
    sha256: "sha256:01d095391debaf6baee52a0cd67c53e6ea76e8dfded3da7a1f2b10f34a0c866c",
  },
  {
    path: "case-06b-conflicting-inventories/advisory.json",
    bytes: 733,
    sha256: "sha256:87034402ccb758998d138ab9b881b5b46802beb7ae2c561a88434ff102a54e5a",
  },
  {
    path: "case-06b-conflicting-inventories/inventory-a.json",
    bytes: 423,
    sha256: "sha256:d0ac0db7ba4342ae7634b8d6145c513c9745a8b0699a5089480fd6ef04e4e3a2",
  },
  {
    path: "case-06b-conflicting-inventories/inventory-b.json",
    bytes: 423,
    sha256: "sha256:1d2a2d441cebae4f6b28dd46a71b4b71b74c9382eaa84f7a7f359abd4638b8d5",
  },
  {
    path: "case-06c-conflicting-configuration/advisory.json",
    bytes: 923,
    sha256: "sha256:b4316308de39b688cef8647663e4022eef96ba7a5c1329269ab0a12926e99bac",
  },
  {
    path: "case-06c-conflicting-configuration/configuration-a.json",
    bytes: 299,
    sha256: "sha256:229da47dcd96846261832b82a9723871800c91429b8e8e8c92b6dd788d1b009f",
  },
  {
    path: "case-06c-conflicting-configuration/configuration-b.json",
    bytes: 301,
    sha256: "sha256:f0a5179d51f1e3af55d950ff3079eaffffc9cea86393aed3709eab2b0b33a2ef",
  },
  {
    path: "case-06c-conflicting-configuration/inventory.json",
    bytes: 438,
    sha256: "sha256:b6630a10aed10698b054d956ca350c1f7b51cf2e9131aef5d7fada7941904fb5",
  },
  {
    path: "case-07a-identity-mismatch/advisory.json",
    bytes: 679,
    sha256: "sha256:3d036aae9b599bdf0e78979e167bfc3a3655aeb362c46f810834cad9c712a1ce",
  },
  {
    path: "case-07a-identity-mismatch/inventory.json",
    bytes: 426,
    sha256: "sha256:a90cc4028d5c04b1eda43757b4e082ffadc9e4bb43a4606552075ea6cd0e5bff",
  },
  {
    path: "case-07b-identity-ambiguous/advisory.json",
    bytes: 666,
    sha256: "sha256:c8a4829549a3fcb10badd881f9bf8d89141c26d338e73b730859d39714196cac",
  },
  {
    path: "case-07b-identity-ambiguous/inventory-declared-ambiguous.json",
    bytes: 454,
    sha256: "sha256:0a6fcefa6a0fcbcd8b5f4b0f95ebbc2f373b3d21550c6fad6baa11cc50c3de16",
  },
  {
    path: "case-07b-identity-ambiguous/inventory.json",
    bytes: 444,
    sha256: "sha256:9b0008a59872e3e0d387fdb0ab38fbcafabece0c247d4ef3104498d26726bb2f",
  },
  {
    path: "case-08-malformed/broken-advisory.json",
    bytes: 83,
    sha256: "sha256:cf79589205e0f893a26eb5b6d590cab311dd78db9b316c2f0a2ed496a698832d",
  },
  {
    path: "case-08-malformed/inventory.json",
    bytes: 158,
    sha256: "sha256:83d20a1290f054055bfef5760c4bac54bf6e456bb16cb4339209df0fdebd7702",
  },
];

function walkFixtureFiles(dir: string, rel = ""): PinnedFixtureEntry[] {
  const entries = readdirSync(dir).sort();
  const out: PinnedFixtureEntry[] = [];
  for (const entry of entries) {
    const full = join(dir, entry);
    const nextRel = rel ? `${rel}/${entry}` : entry;
    if (statSync(full).isDirectory()) {
      out.push(...walkFixtureFiles(full, nextRel));
    } else {
      const bytes = readFileSync(full);
      out.push({ path: nextRel, bytes: bytes.byteLength, sha256: sha256Digest(bytes) });
    }
  }
  return out;
}

describe("deterministic synthetic fixture integrity", () => {
  test("all files under fixtures/m0-cve match pinned byte lengths and SHA-256 digests", () => {
    const actual = walkFixtureFiles(FIXTURE_ROOT);
    expect(actual).toEqual(PINNED_FIXTURE_MANIFEST);
  });
});

describe("parseCveArtifact structural validation", () => {
  test("rejects unsupported media types and unknown artifact kinds explicitly", () => {
    const plain = parseCveArtifact({
      artifactKind: "advisory",
      mediaType: "text/plain",
      rawContent: "plain text advisory",
    });
    expect(plain.ok).toBe(false);
    if (!plain.ok) {
      expect(plain.errorKind).toBe("unsupported-representation");
      expect(plain.code).toBe("unsupported-media-type");
    }

    const unknownKind = parseCveArtifact({
      artifactKind: "sbom-xml",
      mediaType: "application/json",
      rawContent: "{}",
    });
    expect(unknownKind.ok).toBe(false);
    if (!unknownKind.ok) {
      expect(unknownKind.errorKind).toBe("unsupported-representation");
      expect(unknownKind.code).toBe("unsupported-artifact-kind");
    }
  });

  test("rejects malformed JSON, non-synthetic inputs, and missing required versionSemantics", () => {
    const badJson = parseCveArtifact({
      artifactKind: "advisory",
      mediaType: "application/json",
      rawContent: "{broken",
    });
    expect(badJson.ok).toBe(false);
    if (!badJson.ok) {
      expect(badJson.errorKind).toBe("malformed-fixture");
      expect(badJson.code).toBe("invalid-json");
    }

    const nonSynthetic = parseCveArtifact({
      artifactKind: "inventory",
      mediaType: "application/json",
      rawContent: JSON.stringify({
        schemaVersion: "m0-inventory-v1",
        synthetic: false,
        component: { product: "p", version: "1.0.0", versionSemantics: "semver-m0-v1" },
      }),
    });
    expect(nonSynthetic.ok).toBe(false);
    if (!nonSynthetic.ok) {
      expect(nonSynthetic.errorKind).toBe("malformed-fixture");
      expect(nonSynthetic.code).toBe("non-synthetic-fixture");
    }

    const missingSemantics = parseCveArtifact({
      artifactKind: "inventory",
      mediaType: "application/json",
      rawContent: JSON.stringify({
        schemaVersion: "m0-inventory-v1",
        synthetic: true,
        component: { product: "p", version: "1.0.0" },
      }),
    });
    expect(missingSemantics.ok).toBe(false);
    if (!missingSemantics.ok) {
      expect(missingSemantics.errorKind).toBe("malformed-fixture");
      expect(missingSemantics.code).toBe("invalid-field");
    }

    const numericVersion = parseCveArtifact({
      artifactKind: "inventory",
      mediaType: "application/json",
      rawContent: JSON.stringify({
        schemaVersion: "m0-inventory-v1",
        synthetic: true,
        component: { product: "p", version: 142, versionSemantics: "semver-m0-v1" },
      }),
    });
    expect(numericVersion.ok).toBe(false);
    if (!numericVersion.ok) {
      expect(numericVersion.errorKind).toBe("malformed-fixture");
      expect(numericVersion.code).toBe("invalid-field");
    }

    const badComparator = parseCveArtifact({
      artifactKind: "advisory",
      mediaType: "application/json",
      rawContent: JSON.stringify({
        schemaVersion: "m0-advisory-v1",
        synthetic: true,
        advisoryId: "SYN-1",
        advisoryRevision: "1.0",
        summary: "bad comparator",
        affected: [
          {
            product: "p",
            ranges: [
              {
                versionSemantics: "semver-m0-v1",
                comparators: [{ op: "~=", version: "1.0.0" }],
              },
            ],
          },
        ],
      }),
    });
    expect(badComparator.ok).toBe(false);
    if (!badComparator.ok) {
      expect(badComparator.errorKind).toBe("malformed-fixture");
      expect(badComparator.code).toBe("invalid-field");
    }
  });

  test("allows null/omitted inventory version (Case 4) and parses all valid M0 fixture schemas", () => {
    const missingVersion = parseCveArtifact({
      artifactKind: "inventory",
      mediaType: "application/json",
      rawContent: JSON.stringify({
        schemaVersion: "m0-inventory-v1",
        synthetic: true,
        component: { product: "gateway-parser", versionSemantics: "semver-m0-v1" },
      }),
    });
    expect(missingVersion.ok).toBe(true);
    if (missingVersion.ok && missingVersion.artifact.kind === "inventory") {
      expect(missingVersion.artifact.data.component.version).toBeNull();
      expect(missingVersion.artifact.data.component.identityStatus).toBe("exact");
      expect(missingVersion.artifact.data.component.backportStatus).toBe("none");
    }
  });
});
