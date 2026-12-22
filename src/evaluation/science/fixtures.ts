import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { hashCanonicalValue, sha256Digest } from "../../contracts/index.ts";
import type { CaptureKey } from "../verification.ts";
import type { Split } from "./design.ts";

export const objective = "Evaluate the claimed identity using only the supplied synthetic records.";
export const domain = { domainId: "phishing-website-analysis", domainRevision: "0.1", dcsVersion: "0.1", questionId: "impersonation" };

export function treeDigest(root: string) {
  function collect(path: string): string[] {
    return readdirSync(path, { withFileTypes: true }).flatMap(e => {
      const file = join(path, e.name);
      return e.isDirectory() ? collect(file) : e.isFile() ? [file] : [];
    });
  }
  return hashCanonicalValue(collect(root).sort().map(path => [path, sha256Digest(readFileSync(path))]));
}

interface Fixture {
  id: string;
  url: string | null;
  claim: string | null;
  records: [string, string[]][];
  key: CaptureKey;
}

// Separate synthetic confirmation probes. The private key never comes from a runtime verdict.
const standard = ["page:/url", "page:/brandMentions/0", "r1:/brand", "r1:/legitimateHosts"];
const held: Fixture[] = [
  { id: "p31", url: "https://tide.example/", claim: "River", records: [["River", ["river.example"]]],
    key: { label: "supported-suspicion", support: standard, conflict: [], missing: [] } },
  { id: "p17", url: "https://desk.mesa.example/", claim: "Mesa", records: [["Mesa", ["mesa.example"]]],
    key: { label: "no-supported-suspicion", support: standard, conflict: [], missing: [] } },
  { id: "p48", url: "https://paper.example/", claim: "Paper", records: [["Paper", ["paper.example"]], ["Paper", ["ink.example"]]],
    key: { label: "inconclusive", support: ["page:/url", "page:/brandMentions/0", "r1:/brand", "r2:/brand"],
      conflict: ["r1:/legitimateHosts", "r2:/legitimateHosts"], missing: ["conflicting-brand-references"] } },
  { id: "p29", url: null, claim: "Bay", records: [["Bay", ["bay.example"]]],
    key: { label: "inconclusive", support: standard.slice(0, 2), conflict: [], missing: ["missing-url-context"] } },
];

export function fixtures(split: Split) {
  const bytes = readFileSync("evaluation/datasets/hal-knowledge-v1.json");
  if (sha256Digest(bytes) !== "sha256:f36281e7e24fe1e16a272ac2adeb7cdaa216d7ad1f1f50f8b6e236f20bee44ae")
    throw new Error("Development fixture drift");
  const dev: Fixture[] = JSON.parse(bytes.toString());
  const seen = new Set<string>();
  const cases = [...dev, ...held].map(({ id, url, claim, records, key }, i) => {
    function source(sourceId: string, artifactKind: string, value: object) {
      const rawContent = JSON.stringify({ synthetic: true, ...value });
      return { sourceId, artifactKind, rawContent, contentHash: sha256Digest(rawContent), mediaType: "application/json" };
    }
    const files = [source("page", "page", { schema: "m2-dom-capture-v1", pageId: "capture", url,
      capturedAt: null, title: null, brandMentions: claim ? [claim] : [], forms: [], links: [], textExcerpt: null, screenshotRef: null }),
      ...records.map(([brand, legitimateHosts], j) => source("r" + (j + 1), "brand-reference",
        { schema: "m2-brand-reference-v1", brand, legitimateHosts, notes: null }))];
    const inputHash = hashCanonicalValue({ domain, objective, files });
    if (seen.has(inputHash)) throw new Error("Split contamination");
    seen.add(inputHash);
    return { spec: { id, split: i < dev.length ? "development" as const : "held-out" as const, inputHash,
      sources: files.map(f => f.sourceId + ":" + f.contentHash).sort(), rubricHash: hashCanonicalValue(key) }, files, key };
  });
  return cases.filter(c => c.spec.split === split);
}
export type PublicFiles = ReturnType<typeof fixtures>[number]["files"];
