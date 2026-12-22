import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { sha256Digest, type ExtensionManifest, type KnowledgeReferenceSource, type MissionFamily } from "../contracts/index.ts";
import { isAssessmentProfile, profileGovernance, type AssessmentProfile } from "../contracts/assessment-profile.ts";
import { canonicalManifestHash, readExtensionManifest } from "../extensions/manifest.ts";
import { verifyExtensionIntegrity } from "../extensions/verify.ts";
import { selectApplicableKnowledgeReferences } from "./select.ts";

export const ASSESSMENT_PROFILE_METHOD_PACK_ID = "knowledge-pack.odyssey-assessment-profiles";
export const ASSESSMENT_PROFILE_METHOD_MANIFEST_DIGEST = "sha256:b43f99f720a46301493553a7968a3de45d5384c2f1e6c37a84f34f702d185f37";

function methodPackRoot(): string {
  const { dir, path } = import.meta as { dir: string; path: string };
  const root = basename(path) === "assessment-profile-methods.ts" ? join(dir, "../..") : dir;
  return join(root, "knowledge", "packs", "odyssey-assessment-profiles");
}

/** Exact bundled method version and file inventory are checked on every load. */
export function readAssessmentProfileMethodManifest(contentRoot = methodPackRoot()): ExtensionManifest {
  const parsed = readExtensionManifest(contentRoot);
  if (!parsed.ok || canonicalManifestHash(parsed.manifest) !== ASSESSMENT_PROFILE_METHOD_MANIFEST_DIGEST ||
      verifyExtensionIntegrity(contentRoot, parsed.manifest).issues.length !== 0) {
    throw new Error("Reviewed assessment profile method pack is unavailable or has changed.");
  }
  return parsed.manifest;
}

/** An explicit profile selects one bounded reference through the normal applicability selector.
 * Execution authority remains with the separately approved engagement and CHANDRA. */
export function readAssessmentProfileMethodReference(profile: AssessmentProfile, contentRoot = methodPackRoot(),
  missionFamily: MissionFamily = "penetration-testing"): KnowledgeReferenceSource {
  if (!isAssessmentProfile(profile)) throw new Error("Unqualified assessment profile method.");
  const governance = profileGovernance(profile);
  const manifest = readAssessmentProfileMethodManifest(contentRoot);
  const file = profile === "account-context-v1" ? "account-context.md" : "control-evidence.md";
  const reference = manifest.references.find(ref => ref.path === file);
  const inventory = manifest.files.find(ref => ref.path === file);
  if (!reference || !inventory) throw new Error("Reviewed assessment profile reference unavailable.");
  const content = readFileSync(join(contentRoot, reference.path), "utf8");
  if (sha256Digest(content) !== inventory.sha256) throw new Error("Reviewed assessment profile reference changed.");
  const domains = reference.domains ?? manifest.applicability.domains;
  const source: KnowledgeReferenceSource = {
    referenceId: reference.referenceId, extensionId: manifest.extensionId, extensionType: "knowledge-pack", extensionVersion: manifest.version,
    title: reference.title, sourceId: manifest.extensionId, sourceRevision: manifest.source.revision, licence: manifest.source.licence.spdx,
    contentHash: inventory.sha256, content, priority: reference.priority, limitations: reference.limitations,
    categories: reference.categories, technologies: reference.technologies, domains, missionFamilies: governance.missionFamilies,
  };
  const [selected] = selectApplicableKnowledgeReferences([{ source, priority: reference.priority,
    applicability: { ...manifest.applicability, domains, missionFamilies: governance.missionFamilies } }], { domainId: "web-engagement", missionFamily });
  if (!selected) throw new Error("Reviewed assessment profile is outside the mission family.");
  return selected;
}
