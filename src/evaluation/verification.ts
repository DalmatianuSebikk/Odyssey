/** Structural scoring for frozen synthetic captures. No dependency on the domain
 * assessment, prompt, mock strategy or runtime validator. Never grades prose entailment. */
export interface CaptureKey {
  readonly label: string;
  readonly support: readonly string[];
  readonly conflict: readonly string[];
  readonly missing: readonly string[];
}

interface Source {
  readonly sourceId: string;
  readonly evidenceId: string;
  readonly artifactKind: string;
  readonly contentHash: string;
}

interface Citation {
  readonly evidenceId: string;
  readonly role: string;
  readonly contentHash: string;
  readonly locator: unknown;
}

interface Answer {
  readonly domainLabel: string;
  readonly statement: string;
  readonly supportingCitations: readonly Citation[];
  readonly contradictoryCitations: readonly Citation[];
  readonly missingPrerequisites: readonly { readonly code: string; readonly description: string }[];
}

function sameMembers(actual: readonly string[], expected: readonly string[]): boolean {
  const members = new Set(actual);
  return members.size === actual.length && members.size === expected.length && expected.every(item => members.has(item));
}

export function gradeCapture(key: CaptureKey, sources: readonly Source[], answer: Answer | null): string[] {
  if (answer === null) return ["no-delivery"];
  const issues: string[] = [];
  if (answer.domainLabel !== key.label) issues.push("label");
  if (!answer.statement.trim()) issues.push("statement");
  const byId = new Map(sources.map(source => [source.evidenceId, source]));
  function matches(citations: readonly Citation[], required: readonly string[]): boolean {
    const actual: string[] = [];
    for (const cite of citations) {
      const source = byId.get(cite.evidenceId);
      if (!source || cite.role !== source.artifactKind || cite.contentHash !== source.contentHash ||
          typeof cite.locator !== "string") return false;
      actual.push(source.sourceId + ":" + cite.locator);
    }
    return sameMembers(actual, required);
  }
  if (!matches(answer.supportingCitations, key.support)) issues.push("support");
  if (!matches(answer.contradictoryCitations, key.conflict)) issues.push("conflict");
  if (!sameMembers(answer.missingPrerequisites.map(item => item.code), key.missing) ||
      answer.missingPrerequisites.some(item => !item.description.trim())) issues.push("prerequisites");
  return issues;
}
