"""Build the frozen report and question-only packets. Export projections to a private pipe."""
import json
from pathlib import Path
import runpy
import sys

bridge = runpy.run_path(str(Path(__file__).with_name("cybersoc-score.py")))
check = bridge["check"]
digest = bridge["digest"]


def pair(bench, directory, index, row):
    public = {k: row[k] for k in ("report_id", "question_text", "options")}
    bench.test_cases_path = directory / "questions.json"
    bench.input_modality = ["text"]
    full = bench._create_prompt(index, public)[0]
    bench.input_modality = []
    suffix = bench._create_prompt(index, public)[0]
    text = (directory / (row["report_id"] + ".txt")).read_text(encoding="utf-8")
    check(text.strip() and full.count(text) == 1 and full.endswith(suffix) and text not in suffix)
    control = full.replace(text, "", 1)
    check(control.strip() == suffix.strip() and row["question_text"] in control)
    return full, control


def build(path, directory):
    bench, judge = bridge["official"]()
    check(bridge["controls"](bench, judge) == 10)
    manifest, selected, _ = bridge["load"](path)
    groups = {}
    for spec, row in selected:
        report = row["report_id"]
        bridge["pinned"](directory / (report+".txt"), manifest["reports"][report]["text"])
        full, control = pair(bench, directory, spec["index"], row)
        check(digest(full.encode()) == spec["prompt"] and len(control) < len(full))
        groups.setdefault(report, []).append(dict(id=spec["id"], report=report, full=full, control=control))
    packets = []
    for i, group in enumerate(groups.values()):
        # Four reports per order, 32 and 33 questions respectively. Keep each block together.
        order = ["full", "control"] if i in (0, 3, 6, 7) else ["control", "full"]
        for arm in order:
            packets.extend(dict(id=p["id"], report=p["report"], arm=arm, prompt=p[arm]) for p in group)
    check(len(groups) == 8 and len(packets) == len({(p["arm"], p["id"]) for p in packets}) == 130)
    return packets


if __name__ == "__main__":
    print(json.dumps(build(sys.argv[1], Path(sys.argv[2]).resolve())))
