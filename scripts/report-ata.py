"""Render the three local confirmation views from a replay-verified audit."""
import json
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parent


def main():
    if len(sys.argv) != 4:
        raise SystemExit("Usage: python3 -I -S -B scripts/report-ata.py ATA.jsonl audit.json results.html")
    corpus, source, output = sys.argv[1:]
    audit = json.loads(Path(source).read_bytes())
    if audit["plan"]["phase"] != "confirmation":
        raise SystemExit("Requires the 30-source confirmation comparison")
    summary = json.loads(subprocess.check_output([sys.executable, "-I", "-S", "-B",
                         str(ROOT / "replay-ata.py"), corpus, source]))
    rows = {(a["arm"], a["id"]): a for a in audit["attempts"]}
    cases = []
    for index, uid in enumerate(audit["plan"]["ids"], 1):
        case = {"i": index}
        for size in ("top10", "top24"):
            arm = "q27_" + size
            scores = audit["scores"]["results"][arm]["cases"][uid]
            row = rows[arm, uid]
            case[size] = {k: scores[k] for k in ("precision", "recall", "f1", "exact_match")}
            case[size].update(time=row["durationMs"]/1000, count=len((row["prediction"] or "").split()),
                              valid=bool(row["prediction"]))
        cases.append(case)
    # No report text, source IDs, keys or model strings in the portable file.
    data = json.dumps(dict(rows=cases, summary=summary, ms=audit["durationMs"]), allow_nan=False)
    template = (ROOT / "ata-report.html").read_text(encoding="utf-8")
    page = template.replace("__RESULTS__", data.replace("<", "\\u003c"))
    with Path(output).open("x", encoding="utf-8") as out:
        out.write(page)


if __name__ == "__main__":
    main()
