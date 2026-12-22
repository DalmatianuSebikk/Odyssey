"""Isolated bridge to the unmodified CTIConnect scorer. No network or provider dependency."""
import hashlib
import json
from pathlib import Path
import runpy
import sys
import tempfile
from types import SimpleNamespace

PIN = "6ccceec95b1b45444f86329e3f155a236b26fd0c4faca2e42738963fe90bf4b5"
SOURCE = Path(__file__).resolve().parents[1] / "evaluation/vendor/cticonnect/metrics.py"


def require(condition):
    if not condition:
        raise ValueError("Invalid ATA input or scoring control")


def item(uid, ids):
    return SimpleNamespace(id=uid, task="ata", eval_type="id_set_match",
                           ground_truth={"target_type": "mitre", "target_ids": ids})


def main():
    source = SOURCE.read_bytes()
    require(hashlib.sha256(source).hexdigest() == PIN)
    with tempfile.TemporaryDirectory() as work:
        script = Path(work) / "metrics.py"
        script.write_bytes(source)
        official = runpy.run_path(str(script))
    score = official["score_predictions"]
    sample = [item("a", ["T0001", "T0002.003"])]
    controls = [("T0001 T0002.003", 1), ("T0001", 2/3), ("T0001 T0002.003 T0003", 0.8),
                ("T0001 t0001 T0002.003", 1), ("", 0), ("bad", 0)]
    for prediction, expected in controls:
        result = score({"a": prediction}, sample)["overall"]
        require(result["n"] == 1 and abs(result["f1"] - expected) < 1e-12)
    absent = score({}, sample)
    require(absent["overall"]["n"] == 0 and absent["missing_predictions"] == ["a"])
    output = {"sha256": "sha256:" + PIN, "controls": 7, "python": sys.version.split()[0]}
    if sys.argv[1] != "--check":
        batch = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
        records = [item(r["id"], r["ids"]) for r in batch["gold"]]
        ids = {r.id for r in records}
        require(len(records) == len(ids) and all(r.ground_truth["target_ids"] for r in records))
        output["results"] = {}
        for arm, predictions in batch["predictions"].items():
            require(set(predictions) == ids)
            # Present every ID. A failed submission becomes empty against verified nonempty gold.
            aggregate = score(predictions, records)
            require(aggregate["overall"]["n"] == len(records) and not aggregate["missing_predictions"])
            cases = {r.id: score(predictions, [r])["overall"] for r in records}
            for key in ["f1", "precision", "recall", "exact_match"]:
                require(abs(aggregate["overall"][key] - sum(x[key] for x in cases.values()) / len(records)) < 1e-12)
            output["results"][arm] = {"overall": aggregate["overall"], "cases": cases}
    print(json.dumps(output, allow_nan=False))


if __name__ == "__main__":
    main()
