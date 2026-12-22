/** HotpotQA distractor input projection and accepted-answer export.
 * No benchmark score is computed here. Article titles and sentence offsets are exact. */
import type { DraftClaim, EvidenceRecord } from "../contracts/index.ts";
import { sha256Digest } from "../contracts/index.ts";

export type HotpotFact = [string, number];
export interface HotpotPacket {
  question: string;
  context: [string, string[]][];
}

export function hotpotPacket(input: unknown): HotpotPacket {
  if (!input || typeof input !== "object") throw new Error("Missing HotpotQA document");
  const { question, context } = input as Record<string, unknown>;
  if (typeof question !== "string" || !question.trim() || !Array.isArray(context) || context.length < 2 || context.length > 10) {
    throw new Error("Expected a question and 2–10 supplied paragraphs");
  }
  const titles = new Set<string>();
  const paragraphs = context.map((item): [string, string[]] => {
    if (!Array.isArray(item) || item.length !== 2) throw new Error("Invalid paragraph");
    const [title, sentences] = item;
    if (typeof title !== "string" || !title.trim() || titles.has(title) || !Array.isArray(sentences) ||
        sentences.length === 0 || !sentences.every(s => typeof s === "string")) {
      throw new Error("Invalid or ambiguous paragraph");
    }
    titles.add(title);
    return [title, [...sentences]];
  });
  return { question, context: paragraphs };
}

type Source = Pick<EvidenceRecord, "rawContent" | "evidenceId" | "contentHash" | "artifactKind">;
type Answer = Pick<DraftClaim, "domainLabel" | "statement" | "supportingCitations" | "contradictoryCitations" | "missingPrerequisites">;

export function hotpotPrediction(draft: Answer, source: Source): { answer: string; sp: HotpotFact[] } {
  if (draft.domainLabel !== "response" || !draft.statement.trim() || !draft.supportingCitations.length ||
      draft.contradictoryCitations.length || draft.missingPrerequisites.length ||
      source.artifactKind !== "passages" || sha256Digest(source.rawContent) !== source.contentHash) {
    throw new Error("Invalid HotpotQA response or source");
  }
  const { context } = hotpotPacket(JSON.parse(source.rawContent));
  const sp = draft.supportingCitations.map((cite): HotpotFact => {
    const match = /^\/context\/(0|[1-9]\d*)\/1\/(0|[1-9]\d*)$/.exec(cite.locator);
    const paragraph = match && context[Number(match[1])];
    if (!match || !paragraph || Number(match[2]) >= paragraph[1].length ||
        cite.evidenceId !== source.evidenceId || cite.contentHash !== source.contentHash || cite.role !== source.artifactKind) {
      throw new Error("Citation must identify a supplied sentence");
    }
    return [paragraph[0], Number(match[2])];
  });
  return { answer: draft.statement, sp };
}
