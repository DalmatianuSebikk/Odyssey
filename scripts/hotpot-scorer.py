"""Isolated local bridge to the unmodified HotpotQA v1 evaluation entry point."""
import ast
import contextlib
import hashlib
import io
import json
from pathlib import Path
import runpy
import sys
import tempfile

PIN = "d35fc91a6db21d791dbdda11daf3856e9359f5701d54e3eefba20d88fecc02c0"
SCORER = Path(__file__).resolve().parents[1] / "evaluation/vendor/hotpotqa/hotpot_evaluate_v1.py"


def main():
    source = SCORER.read_bytes()
    if hashlib.sha256(source).hexdigest() != PIN:
        raise ValueError("HotpotQA scorer digest mismatch")
    with open(sys.argv[1], encoding="utf-8") as file:
        batch = json.load(file)
    # Upstream imports ujson only for json.load. The process is isolated (-I -S -B).
    # Our inputs are strictly JSON arrays, objects, strings and integer sentence IDs.
    sys.modules["ujson"] = json
    results = {}
    with tempfile.TemporaryDirectory() as work:
        script = Path(work) / SCORER.name
        script.write_bytes(source)
        gold = Path(work) / "gold.json"
        predictions = Path(work) / "predictions.json"
        gold.write_text(json.dumps(batch["gold"]), encoding="utf-8")
        for name, submission in batch["submissions"].items():
            predictions.write_text(json.dumps(submission), encoding="utf-8")
            output = io.StringIO()
            sys.argv = [str(script), str(predictions), str(gold)]
            with contextlib.redirect_stdout(output):
                runpy.run_path(str(script), run_name="__main__")
            lines = output.getvalue().splitlines()
            results[name] = {"metrics": ast.literal_eval(lines[-1]), "warnings": lines[:-1]}
    print(json.dumps({"sha256": PIN, "python": sys.version.split()[0], "reader": "stdlib json",
                      "results": results}, allow_nan=False))


if __name__ == "__main__":
    main()
