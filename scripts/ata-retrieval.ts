/** Evaluation-only lexical ranking. Never inserts definition text into a HAL request. */
import { sha256Digest } from "../src/contracts/index.ts";
import { directoryHash, terms } from "./ata-reader.ts";
import { ensure } from "./hotpot-common.ts";

export const indexFile = "evaluation/cticonnect/retrieval/terms.tsv";
export const indexHash = "sha256:88615c23874879d176ac8cf3b3920e2f9f8a55573feaea3559eccc78aff75b00";
const key = (word: string) => sha256Digest(word).slice(7, 19);

export function buildRanker(data: string) {
  ensure(sha256Digest(data) === indexHash, "Unverified ATA vocabulary");
  const frequencies = new Map<string, number>();
  const docs = data.trimEnd().split("\n").map(line => {
    const [id, counts] = line.split("\t");
    const tf = new Map<string, number>();
    let length = 0;
    for (const pair of counts!.split(" ")) {
      const [term, count] = pair.split(":");
      tf.set(term!, Number(count));
      frequencies.set(term!, 1 + (frequencies.get(term!) ?? 0));
      length += Number(count);
    }
    return { id, tf, length };
  });
  const average = docs.reduce((s, d) => s + d.length, 0) / docs.length;
  let titles: { row: string; words: Set<string> }[] | undefined;
  return (content: string, question: string) => {
    ensure(sha256Digest(content) === directoryHash, "Unverified label directory");
    titles ??= content.trimEnd().split("\n").map((row, i) => {
      const [id, title] = row.split("\t");
      ensure(id === docs[i]?.id, "Vocabulary and catalogue differ");
      return { row, words: new Set([...terms(title!)].map(key)) };
    });
    const first = question.indexOf('"'), last = question.lastIndexOf('"');
    const words = terms(first >= 0 && last > first ? question.slice(first + 1, last) : question);
    const query = [...words].map(w => {
      const term = key(w), df = frequencies.get(term) ?? 0;
      return { term, weight: Math.log((docs.length + 1) / (df + 0.5)) };
    });
    // BM25 length correction and term saturation. Give title matches extra weight.
    const hits = titles.map(({ row, words }, i) => {
      const doc = docs[i]!;
      const normalizer = 1.2 * (0.25 + 0.75 * doc.length / average);
      let score = 0;
      for (const { term, weight } of query) {
        const tf = doc.tf.get(term) ?? 0;
        score += weight * (2.2 * tf / (tf + normalizer) + (words.has(term) ? 1.5 : 0));
      }
      return { row, score };
    }).filter(x => x.score > 0).sort((a,b) => b.score - a.score).slice(0, 24);
    return hits.map(x => x.row).join("\n") || "No matching titles.";
  };
}
