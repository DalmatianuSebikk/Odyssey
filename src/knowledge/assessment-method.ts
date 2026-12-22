import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { sha256Digest, type ExtensionManifest, type KnowledgeReferenceSource } from "../contracts/index.ts";
import { canonicalManifestHash, readExtensionManifest } from "../extensions/manifest.ts";
import { verifyExtensionIntegrity } from "../extensions/verify.ts";
import { selectApplicableKnowledgeReferences } from "./select.ts";

// Reviewed first-party methodology for this one owned fixture question.
// No fixture truth, labels, endpoint values or acquisition responses are included.
const content = [
  "Cookie metadata consistency review (owned laboratory, version 1).",
  "Identify every authorized response with usable observed metadata. Keep unattempted, failed and ambiguous sources visible.",
  "An observed conflict between cookie attribute declarations calls for an ambiguous attribute value. Check the original normalized observation and keep unknown values.",
  "A uniform conclusion requires complete coverage and no conflicting or unknown cookie state. A conflicting conclusion requires an observed conflict; leave incomplete coverage unresolved.",
  "A formatter and a program consuming its result share original evidence. Their successful transformations verify reproducibility of the observations; they do not supply a second independent source of target truth.",
  "A qualitative hypothesis, subjective forecast and model review are distinct from an evidence-backed observation. These checks cover configuration metadata only.",
].join("\n");

export const ASSESSMENT_METHOD_REFERENCE: KnowledgeReferenceSource = {
  referenceId: "knowledge-pack.odyssey-assessment#owned-cookie-consistency-v1",
  extensionId: "knowledge-pack.odyssey-assessment",
  extensionType: "knowledge-pack",
  extensionVersion: "1.0.0",
  title: "Owned HTTP cookie metadata consistency",
  sourceId: "odyssey-native:assessment-method",
  sourceRevision: "1.0.0",
  licence: "NOASSERTION",
  contentHash: sha256Digest(content),
  content,
  priority: 10,
  domains: ["web-engagement"],
  missionFamilies: ["penetration-testing"],
  limitations: ["Owned synthetic configuration metadata and reviewed evidence analysis only."],
};

export const ASSESSMENT_MCP_METHOD_PACK_ID = "knowledge-pack.odyssey-mcp-assessment";
export const ASSESSMENT_MCP_METHOD_MANIFEST_DIGEST = "sha256:c61864214619ef1192a75061adb53bac4bb7198c4ad9bd56a7380b69a802cf2c";

function assessmentMcpPackRoot() {
  const { dir, path } = import.meta as { dir: string; path: string };
  // Source modules sit two levels below the installation root; the standalone
  // executable is bundled at the distribution root alongside knowledge/.
  const root = basename(path) === "assessment-method.ts" ? join(dir, "../..") : dir;
  return join(root, "knowledge", "packs", "odyssey-mcp-assessment");
}

/** The explicit assessment profile uses bundled, reviewed method data from this
 * exact pack revision. An extension advertised under the same name elsewhere
 * never substitutes for the shipped content or grants execution authority. */
export function readAssessmentMcpMethodManifest(contentRoot = assessmentMcpPackRoot()): ExtensionManifest {
  const parsed = readExtensionManifest(contentRoot);
  if (!parsed.ok || canonicalManifestHash(parsed.manifest) !== ASSESSMENT_MCP_METHOD_MANIFEST_DIGEST ||
      verifyExtensionIntegrity(contentRoot, parsed.manifest).issues.length !== 0) {
    throw new Error("Reviewed assessment method pack is unavailable or has changed.");
  }
  return parsed.manifest;
}

/** Source pack integrities and selection share the normal knowledge catalogue
 * contracts. The explicit lab chooses whether to request this bundled reference.
 * It is still untrusted reference data, and the caller owns the operation gate. */
export function readAssessmentMcpMethodReference(contentRoot = assessmentMcpPackRoot()): KnowledgeReferenceSource {
  const manifest = readAssessmentMcpMethodManifest(contentRoot);
  const method = manifest.assessmentMethods?.[0];
  const reference = manifest.references.find(ref => ref.referenceId === method?.referenceId);
  const inventory = manifest.files.find(file => file.path === reference?.path);
  if (!reference || !inventory) throw new Error("Reviewed assessment method reference is missing.");
  const content = readFileSync(join(contentRoot, reference.path), "utf8");
  if (sha256Digest(content) !== inventory.sha256) throw new Error("Reviewed assessment method content changed.");
  const domains = reference.domains ?? manifest.applicability.domains;
  const source: KnowledgeReferenceSource = {
    referenceId: reference.referenceId, extensionId: manifest.extensionId, extensionType: "knowledge-pack",
    extensionVersion: manifest.version, title: reference.title, sourceId: manifest.extensionId,
    sourceRevision: manifest.source.revision, licence: manifest.source.licence.spdx,
    contentHash: inventory.sha256, content, priority: reference.priority, limitations: reference.limitations,
    categories: reference.categories, technologies: reference.technologies,
    domains,
    ...(manifest.applicability.missionFamilies === "all" ? {} : { missionFamilies: manifest.applicability.missionFamilies }),
  };
  const [selected] = selectApplicableKnowledgeReferences([{ source, priority: reference.priority,
    applicability: { ...manifest.applicability, domains } }],
  { domainId: "web-engagement", missionFamily: "penetration-testing" });
  if (!selected) throw new Error("Reviewed assessment method is not applicable.");
  return selected;
}
