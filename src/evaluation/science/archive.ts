import { appendFileSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hashCanonicalValue } from "../../contracts/index.ts";
import { hasDuplicateKeys } from "../json-keys.ts";
import { analyzeScience } from "./analysis.ts";
import { check, type Attempt, type Plan } from "./design.ts";
import { runScience, verifyScienceScores, type Control, type Options, type ScienceRun } from "./experiment.ts";
import { adjudicate, blindItem, blindQueue } from "./review.ts";

const json = (value: unknown) => JSON.stringify(value) + "\n";
function read(path: string) {
  const stat = lstatSync(path);
  check(stat.isFile() && stat.size <= 64 * 1024 * 1024, "Expected a bounded regular study file");
  return readFileSync(path, "utf8");
}

function parse<T>(text: string): T {
  const value = JSON.parse(text);
  check(!hasDuplicateKeys(text), "Duplicate JSON key");
  return value;
}

function digest(run: ScienceRun, control: Control | null) {
  return hashCanonicalValue({ schema: "mission-v1/archive", run, control, queue: blindQueue(run) });
}

// The plan is on disk before the first reader request. An interrupted journal
// has no seal and remains diagnostic only. Never append to an old study.
export async function saveScience(directory: string, options: Pick<Options, "repeats" | "split" | "control">) {
  const write = (name: string, value: unknown) => writeFileSync(join(directory, name), json(value), { flag: "wx" });
  const control = options.control ?? null;
  const run = await runScience({
    ...options,
    onPlan(plan) {
      mkdirSync(directory);
      write("plan.json", plan);
      write("control.json", control);
      writeFileSync(join(directory, "attempts.jsonl"), "", { flag: "wx" });
    },
    onAttempt(attempt) { appendFileSync(join(directory, "attempts.jsonl"), json(attempt)); },
  });
  write("sources.json", run.sources);
  write("rubrics.private.json", run.rubrics);
  write("blind.json", blindQueue(run));
  write("report.json", run.report);
  write("seal.json", digest(run, control));
  return run.report;
}

export function loadScience(directory: string) {
  check(lstatSync(directory).isDirectory(), "Expected an evaluation directory");
  const file = <T>(name: string) => parse<T>(read(join(directory, name)));
  const plan = file<Plan>("plan.json");
  const control = file<Control | null>("control.json");
  const journal = read(join(directory,"attempts.jsonl"));
  check(journal.endsWith("\n"), "Incomplete journal");
  const attempts = journal.slice(0,-1).split("\n").map(line => parse<Attempt>(line));
  const run: ScienceRun = { plan, attempts, sources: file("sources.json"), rubrics: file("rubrics.private.json"), report: file("report.json") };
  check(digest(run, control) === file("seal.json") &&
    hashCanonicalValue(file("blind.json")) === hashCanonicalValue(blindQueue(run)), "Study archive changed");
  verifyScienceScores(run);
  check(hashCanonicalValue(analyzeScience(plan, attempts, control ?? undefined)) === hashCanonicalValue(run.report),
    "Recorded results do not replay");
  return { run, control };
}

export function replayScience(directory: string, votesPath?: string) {
  const { run, control } = loadScience(directory);
  const votes = votesPath ? parse<Parameters<typeof adjudicate>[1]>(read(votesPath)) : [];
  const decisions = adjudicate(blindQueue(run), votes);
  const attempts = run.attempts.map(r => {
    const review = r.status === "answered" ? decisions.resolved[blindItem(run, r).id] ?? null : null;
    return { ...r, review, firstUsefulMs: review?.firstUsefulMs ?? r.firstUsefulMs,
      reportMs: review?.reportMs ?? r.reportMs, repeatedWork: review?.repeatedWork ?? r.repeatedWork };
  });
  return { report: analyzeScience(run.plan, attempts, control ?? undefined), decisions, votesHash: hashCanonicalValue(votes) };
}
