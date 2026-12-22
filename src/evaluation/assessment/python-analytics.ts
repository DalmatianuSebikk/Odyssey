import { canonicalJson, hashCanonicalValue, sha256Digest } from "../../contracts/canonical.ts";
import type { PythonWorker } from "../../execution/python-worker.ts";
import { strictJson } from "../../extensions/defensive-import.ts";
import { PYTHON_ANALYSIS_PROTOCOL } from "../../hal/provider/prompt.ts";

type Row = { id: string; seconds: number; label: string; value?: number | null };
const sample: Row[] = [
  { id: "c", seconds: 3601, label: " Ok ", value: -7 },
  { id: "a", seconds: 1, label: "OK", value: null },
  { id: "c", seconds: 2, label: " no", value: 0 },
  { id: "b", seconds: 1, label: "No " },
];
const batches: Row[][] = [sample, [], [...sample].reverse(),
  [{id:"x",seconds:3600,label:" Bound ",value:0},{id:"y",seconds:0,label:"bound",value:5}],
  Array.from({length: 2048}, (_, i) =>
  ({id: "e" + (i % 43), seconds: i % 2 ? i : i + 7200, label: i % 3 ? " X " : "y", value: i % 4 ? i - 33 : null}))];
const tasks = [
  { id: "normalize", rule: "Count labels after stripping whitespace and lowercasing. Return {counts: {label: count}}.",
    oracle: (rows: Row[]) => {
      const counts: Record<string,number> = {};
      for (const row of rows) { const key = row.label.trim().toLowerCase(); counts[key] = (counts[key] ?? 0) + 1; }
      return {counts};
    }},
  { id: "statistics", rule: "Return {count, sum, min, max} of non-null present values, ignoring missing. Empty count and sum are zero, empty min and max are null.",
    oracle: (rows: Row[]) => {
      const values = rows.flatMap(r => r.value == null ? [] : [r.value]);
      return {count: values.length, sum: values.reduce((a,b) => a+b,0), min: values.length ? Math.min(...values) : null, max: values.length ? Math.max(...values) : null};
    }},
  { id: "timeline", rule: "Sort all rows by seconds ascending, breaking ties by id ascending. Return {first, last, gaps}, first and last are id strings or null if empty. Count consecutive intervals strictly over 3600 seconds as gaps.",
    oracle: (rows: Row[]) => {
      const sorted = rows.slice().sort((a,b) => a.seconds - b.seconds || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      return {first: sorted[0]?.id ?? null, last: sorted.at(-1)?.id ?? null, gaps: sorted.filter((r,i) => i && r.seconds - sorted[i-1]!.seconds > 3600).length};
    }},
  { id: "deduplicate", rule: "Keep only the first row in input order per id. Return {unique, missing, total}, the number kept, how many kept rows lack a value or have null, and sum of kept non-null present values (zero if empty).",
    oracle: (rows: Row[]) => {
      const kept = [...new Map(rows.slice().reverse().map(r => [r.id, r])).values()];
      return {unique: kept.length, missing: kept.filter(r => r.value == null).length, total: kept.reduce((s,r) => s+(r.value ?? 0),0)};
    }},
];
type Reply = { source: string; latencyMs: number; inputTokens: number | null; outputTokens: number | null };
type Outcome = "malformed" | "incorrect" | "failed" | "timed-out" | "output-limit" | "passed" | "duplicate";
const dedupContract = "Deduplicate FIRST. Build a list named kept from rows in input order. For each row, if its id is in seen, immediately continue. Otherwise mark the id seen and append that row to kept, even for null or absent value. AFTER this loop compute all outputs from kept alone. Return a dictionary: unique is len(kept), missing counts kept rows whose value is None or absent, total is the arithmetic SUM of numeric values in kept (negative and zero allowed).";
// A deliberately wrong first submission for a separate, labelled recovery trial.
const faulty = "def analyze(rows):\n    kept = {}\n    for r in rows:\n        kept.setdefault(r['id'],r.get('value'))\n    return dict(unique=len(kept), missing=sum(v is None for v in kept.values()), total=len(kept))";
type Attempt = Omit<Reply,"source"> & { origin:"fixture"|"model"; diagnostic:string; sourceDigest: string; outcome: Outcome; executed: number; workerMs: number; promptDigest: string };
export async function evaluateAnalytics(worker: Pick<PythonWorker,"execute">, generate: (prompt: string) => Promise<Reply>, mode: "function" | "standalone" | "repair-drill" = "function") {
  const results = [];
  for (const task of tasks) {
    if (mode === "repair-drill" && task.id !== "deduplicate") continue;
    const rule = task.id !== "deduplicate" ? task.rule : mode === "standalone"
      ? "Keep the earliest occurrence in array order even if its value is absent. Ignore all later rows for that id. unique = number of kept ids. missing = number of kept records where value is absent or None. total = arithmetic SUM of the kept numeric values, including negatives and zero. Never use a count for total."
      : dedupContract;
    const attempts: Attempt[] = [];
    let correction = "";
    for (let trial = 0; trial < 2; trial++) {
      const contract = "Each row has id (string), seconds (integer), label (string), and optional value (integer or null). Handle 0 to 2048 rows.";
      const prompt = mode !== "standalone" ? [
        "Return a JSON object with one field source, a Python 3 function starting with def analyze(rows): and using four spaces per indentation level.",
        "The host calls your function with a list of dictionaries. Return a dictionary. No imports, calls to analyze, print, input, markdown, file or network access.",
        contract, rule, "Use only these result keys: " + Object.keys(task.oracle([])).join(", ") + ". Use row.get('value') for optional values.",
        !trial && task.id === "deduplicate" ? "Use a second loop over kept. Set v = row.get('value'). If v is None increment missing, otherwise add v to total." : correction
      ].join("\n") : [PYTHON_ANALYSIS_PROTOCOL, "Return only a JSON object with one string field source containing plain Python 3. Use only json and sys. No files, network, tools or other imports.",
        "One entry. rows = json.loads(json.load(sys.stdin)[0]['rawContent']). Each row has id (string), seconds (integer), label (string), and optional value (integer or null). Handle 0 to 2048 rows.",
        rule, ...(task.id === "normalize" ? [] : ["End with print(json.dumps(result)) where result is the requested dictionary."]), correction].join("\n");
      const seeded = mode === "repair-drill" && trial === 0;
      const { source: proposal, ...cost } = seeded ? {source:faulty,latencyMs:0,inputTokens:0,outputTokens:0} : await generate(prompt);
      const source = mode !== "standalone" && proposal.trim() ? [
        "import json, sys", "rows = json.loads(json.load(sys.stdin)[0]['rawContent'])", proposal,
        "print(json.dumps(analyze(rows)))",
      ].join("\n") : proposal;
      const sourceDigest = sha256Digest(source);
      const attempt: Attempt = {...cost,origin:seeded?"fixture":"model",diagnostic:"", sourceDigest, promptDigest: sha256Digest(prompt), outcome: "malformed", executed: 0, workerMs: 0};
      let diagnostic = "";
      if (attempts.some(a => a.sourceDigest === sourceDigest)) attempt.outcome = "duplicate";
      else if (source.trim() && new TextEncoder().encode(source).length <= 4096) {
        for (const rows of batches) {
          const rawContent = canonicalJson(rows);
          const inputs = [{evidenceId:"synthetic",contentHash:sha256Digest(rawContent),rawContent}];
          const result = await worker.execute({sourceDigest, source, inputs, scriptDigest: hashCanonicalValue({sourceDigest, inputs}),
            timeoutMs: 10000, maxOutputBytes:4096}, undefined, () => true);
          if (!result.cleanupVerified || result.status === "worker-error" || result.status === "cancelled") throw new Error("Unverified analytics worker run.");
          attempt.workerMs += result.durationMs;
          attempt.executed++;
          if (result.status !== "succeeded") { attempt.outcome = result.status;
            diagnostic = result.stderr.match(/\b(?:Syntax|Type|Indentation|Key|Index|Name|Value|Attribute|ZeroDivision)Error\b/)?.[0] ?? "";
            break; }
          try {
            const actual = strictJson(result.stdout,4096) as Record<string,unknown>;
            const expected = task.oracle(rows);
            attempt.outcome = canonicalJson(actual) === canonicalJson(expected) ? "passed" : "incorrect";
            if (attempt.outcome === "incorrect") {
              const fields = Object.entries(expected).filter(([k,v]) => !Object.hasOwn(actual ?? {},k) || canonicalJson(actual[k]) !== canonicalJson(v));
              diagnostic = fields.length ? "Recheck these result keys " + fields.map(([k]) => k).join(", ") : "Remove unexpected fields";
            }
          } catch { attempt.outcome = "malformed"; }
          if (attempt.outcome !== "passed") break;
        }
      }
      attempt.diagnostic = diagnostic;
      attempts.push(attempt);
      if (attempt.outcome === "passed") break;
      // Feed back only host-owned labels. Never echo prior source, worker text, inputs or answers.
      correction = ["Rewrite from scratch using a different approach. Previous result",attempt.outcome,diagnostic,
        attempt.outcome === "malformed" ? "Emit one valid JSON result with all required keys." : "",
        task.id === "deduplicate" && mode === "standalone" ? "After first occurrence selection, access the optional field only using row.get('value'). Skip None before addition." :
        task.id === "deduplicate" ? "Separate selection and aggregation. Use a second loop over kept, never rows, to count missing values and add non-null values to total." : "Check empty inputs, zero and null separately."].join(" ");
    }
    results.push({task:task.id, attempts});
  }
  const firstPass = results.filter(r => r.attempts[0]!.outcome === "passed").length;
  const finalPass = results.filter(r => r.attempts.at(-1)!.outcome === "passed").length;
  const all = results.flatMap(r => r.attempts);
  return {mode, schemaVersion:"synthetic-python-analytics-v1", corpusDigest:hashCanonicalValue({batches, tasks:tasks.map(t => [t.id,t.rule,batches.map(rows => t.oracle(rows))])}),
    batches:batches.map(b => b.length), results, firstPass, finalPass, repaired:finalPass-firstPass,
    silentErrors:all.filter(a => a.outcome === "incorrect").length, generations:all.filter(a=>a.origin==="model").length, executions:all.reduce((s,a) => s+a.executed,0)};
}
