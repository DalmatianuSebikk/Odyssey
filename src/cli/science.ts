import { loadScience, replayScience, saveScience } from "../evaluation/science/archive.ts";
import { check } from "../evaluation/science/design.ts";
import type { CliIo, ParsedArgs } from "./main.ts";

export async function scienceCommand(parsed: ParsedArgs, io: CliIo) {
  try {
    const replay = parsed.subcommand === "replay-science";
    const allowed = replay ? ["report", "votes"] : ["out", "split", "repeats", "control"];
    check(!parsed.operand && [...parsed.booleans].every(f => f === "json") &&
      [...parsed.flags].every(([k,v]) => allowed.includes(k) && v.length === 1 && v[0]?.trim()),
      "Only offline study options are accepted, once each.");
    const get = (key: string) => parsed.flags.get(key)?.[0];
    const dir = get(replay ? "report" : "out");
    check(dir, replay ? "Specify --report <directory>" : "Specify --out <new-directory>");
    const split = get("split") ?? "development";
    check(split === "development" || split === "held-out", "Choose either development or held-out");
    const previous = get("control");
    const control = previous ? loadScience(previous).run : null;
    const result = replay ? replayScience(dir, get("votes")) : await saveScience(dir, {
      split, repeats: Number(get("repeats") ?? 2),
      ...(control ? { control: { plan: control.plan, attempts: control.attempts } } : {}),
    });
    const report = "report" in result ? result.report : result;
    if (parsed.booleans.has("json")) io.stdout(JSON.stringify(result));
    else {
      io.stdout("mission-v1 · offline synthetic checks · " + report.providerCalls + " provider calls");
      for (const model of report.models) {
        io.stdout(model.model);
        for (const a of model.arms)
          io.stdout(a.arm + " · correct " + a.cognition.correct + "/" + a.scheduled + " · usable " + a.usable);
        for (const p of model.comparisons)
          io.stdout(p.from + " to " + p.to + " · gains " + p.gains + " · losses " + p.losses + " · cases " + p.clusters);
      }
      io.stdout("Qualification blocked by " + report.blockers.join(", "));
      io.stdout("Study directory " + dir);
    }
    return 0;
  } catch (error) {
    io.stderr(error instanceof Error ? error.message : "Study failed");
    return 1;
  }
}
