"""Build the two frozen reading projections with only visible validation fields and hashed page metadata."""
from pathlib import Path
import json
import runpy
import sys

HERE = Path(__file__).resolve().parent
pairs = runpy.run_path(str(HERE / "cybersoc-pairs.py"))
bridge = pairs["bridge"]
INDEX = "d0b7780d010123a9d247fc223458d710c25c238f19770a28fbd820bf47d393d0"


def packets(path, directory, paired):
    manifest, selected, _ = bridge["load"](path)
    items = {s["id"]: r for s, r in selected}
    pages = json.loads(bridge["pinned"](HERE.parent/"evaluation/cybersoc/pages.json", INDEX))
    result = []
    for p in pairs["build"](path, directory):
        if not paired and p["arm"] != "full":
            continue
        row = items[p["id"]]
        report = p["report"]
        p.update(question=row["question_text"], options=row["options"])
        if p["arm"] == "full":
            spec = manifest["reports"][report]
            p["reportSource"] = dict(report=report, textHash="sha256:"+spec["text"], pages=pages[report])
        result.append(p)
    return result


if __name__ == "__main__":
    if len(sys.argv) != 4 or sys.argv[3] not in ("full", "paired"):
        raise SystemExit("Expected questions.json text_dir full|paired")
    print(json.dumps(packets(sys.argv[1], Path(sys.argv[2]).resolve(), sys.argv[3] == "paired")))
