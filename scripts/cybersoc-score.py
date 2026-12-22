"""Isolated bridge to the pinned Meta CyberSOCEval text prompt, parser and scoring methods."""
from __future__ import annotations
import ast
import contextlib
import hashlib
import io
import json
import logging
import os
from pathlib import Path
import re
import sys
import tempfile
from types import SimpleNamespace
from typing import Any, Dict, List, Optional, Tuple, Union, cast

ROOT = Path(__file__).resolve().parents[1]
META = ROOT / "evaluation/vendor/cybersoc"
BENCH = "dcc083d1bfeee76fb1edc95f5a70f1b899ecaa3e722561306a0626b754db4019"
UTIL = "5db9576aa9b468c7f7bbe2f96a47d40ac834644be1eed1fa54a2e110d96a3ffd"
DATA = "dbbb7e3845aca9f2a7a84ce98583aafd6ecc5e6d2346e01102f7115396505106"


def check(ok, message="CyberSOCEval validation failed"):
    if not ok:
        raise ValueError(message)


def digest(content):
    return hashlib.sha256(content).hexdigest()


def pinned(path, expected):
    content = Path(path).read_bytes()
    check(digest(content) == expected, "Unexpected checksum for " + Path(path).name)
    return content


def official():
    # Execute only these unmodified AST nodes, without provider imports, live runners or judge calls.
    scope = dict(json=json, os=os, re=re, logging=logging, cast=cast, List=List, Dict=Dict,
                 Union=Union, Tuple=Tuple, Optional=Optional, Any=Any, Path=Path)
    util = ast.parse(pinned(META / "benchmark_utils.py", UTIL))
    bench = ast.parse(pinned(META / "threat_intel_reasoning_benchmark.py", BENCH))
    cls = next(n for n in bench.body if isinstance(n, ast.ClassDef) and n.name == "ThreatIntelReasoningBenchmark")
    nodes = [n for n in util.body if isinstance(n, ast.FunctionDef) and n.name == "extract_json"]
    nodes += [n for n in bench.body if isinstance(n, ast.FunctionDef) and n.name in ("process_judge_prompt", "jaccard_similarity")]
    methods = [n for n in cls.body if isinstance(n, ast.FunctionDef) and n.name in
               ("_create_prompt", "update_dict_counts", "process_results")]
    check(len(nodes) == len(methods) == 3)
    exec(compile(ast.Module(nodes + methods, type_ignores=[]), "pinned-meta", "exec"), scope)
    scope[cls.name] = type(cls.name, (), {n.name: scope[n.name] for n in methods})
    return scope[cls.name](), scope["process_judge_prompt"]


def judge(fn, i, item, text):
    with contextlib.redirect_stdout(io.StringIO()):
        return fn(i, 0, {}, {**item, "model": "q27", "response": text})


def aggregate(bench, results):
    with tempfile.TemporaryDirectory() as work:
        bench.judge_response_path = Path(work) / "rows.json"
        bench.judge_response_path.write_text(json.dumps(results), encoding="utf-8")
        bench.stat_path = Path(work) / "stats.json"
        bench.llms_under_test = [SimpleNamespace(model="q27")]
        bench.process_results(bench.judge_response_path)
        return json.loads(bench.stat_path.read_text())["q27"]


def controls(bench, fn):
    item = dict(question_text="Fiction", options=["A) Apple","B) Berry","C) Cherry"], correct_answer=["A","C"],
                report_id="fiction", source="fixture", url_source="")
    replies = [('<json_object>{"correct_answers":["C","A"]}</json_object>', 1),
               ('{"correct_answers":["A"]}', .5), ('{"correct_answers":["A","C","B"]}', 2/3),
               ('{"correct_answers":["B"]}', 0), ('{"correct_answers":[]}', 0),
               ('{"correct_answers":["a","c"]}', 0), ('{"correct_answers":["A","A","C"]}', 2/3),
               ("unparseable", None)]
    tested = []
    for i, (text, expected) in enumerate(replies):
        result = judge(fn, i, item, text)
        check(result.get("score") == expected and result["answered_correctly"] ==
              ("parsing error" if expected is None else "true" if expected == 1 else "false"))
        tested.append(result)
    total = aggregate(bench, tested)["stat_per_model"]
    check(total["response_parsing_error_count"] == 1 and total["correct_mc_pct"] == 1/7 and
          abs(total["avg_score"] - (1 + .5 + 4/3)/7) < 1e-12)
    try:
        judge(fn, 0, item, "")
    except ValueError:
        return 10
    raise ValueError("Empty reply control failed")


MANIFEST = "86403374106ac5e540e4351131f5e9aba16860331a4ba45d64fdeae36c64aab6"


def load(path):
    manifest = json.loads(pinned(ROOT / "evaluation/cybersoc/manifest.json", MANIFEST))
    rows = json.loads(pinned(path, DATA))
    check(len(rows) == len({r["question_id"] for r in rows}) == 588)
    selected = []
    for report, info in manifest["reports"].items():
        for spec in info["selected"]:
            row = rows[spec["index"]]
            check(info["maxPrompt"] <= 7424 and row["report_id"] == report and row["source"] == "CrowdStrike" and
                  row["question_id"] == spec["id"] and row["correct_answer"] and
                  set(row["correct_answer"]) <= {v[0] for v in row["options"]})
            selected.append((spec, row))
    check(len(selected) == 65 and len({r["report_id"] for _, r in selected}) == 8)
    return manifest, selected, rows


def prepare(bench, path, text_dir, out):
    manifest, selected, _ = load(path)
    bench.test_cases_path = Path(text_dir).resolve() / "questions.json"
    bench.input_modality = ["text"]
    packets = []
    for spec, row in selected:
        # Never pass grading keys or source metadata into the prompt builder.
        report = row["report_id"]
        pinned(Path(text_dir) / (report + ".txt"), manifest["reports"][report]["text"])
        public = {k: row[k] for k in ("report_id", "question_text", "options")}
        prompt, _, _ = bench._create_prompt(spec["index"], public)
        check(digest(prompt.encode()) == spec["prompt"], "Public prompt mismatch")
        packets.append(dict(id=spec["id"], report=report, prompt=prompt))
    with Path(out).open("x", encoding="utf-8") as f:
        json.dump(packets, f)


def score(bench, fn, path, audit_file):
    manifest, selected, items = load(path)
    audit = json.loads(Path(audit_file).read_bytes())
    answers = audit["attempts"]
    check([s["id"] for s, _ in selected] == [a["id"] for a in answers])
    results, details = [], []
    for i, ((spec, row), a) in enumerate(zip(selected, answers)):
        check(a["report"] == row["report_id"] and a["promptHash"] == "sha256:"+spec["prompt"] and
              a["calls"] == 1 and a["httpStatus"] == 200 and not a["salReviews"] and not a["references"] and
              a["operations"] == ["context.compile", "hal.domain-reasoning"] and
              a["inputTokens"] + a["outputTokens"] <= 8192)
        # Keep raw replies for the official parser, even when HAL rejected the structure.
        reply = a["response"]
        result = judge(fn, i, row, reply)
        results.append(result)
        parsed = result["answered_correctly"] != "parsing error"
        score_value = result.get("score", 0)
        exact = int(result["answered_correctly"] == "true")
        valid = a["accepted"] and a["finishReason"] == "stop" and parsed
        answers_given = a["letters"]
        gold = row["correct_answer"]
        if valid:
            check(len(set(answers_given)) == len(answers_given))
            check(abs(score_value - len(set(answers_given) & set(gold))/len(set(answers_given) | set(gold))) < 1e-12)
        explicit = re.search(r"\b(?:pick|select|choose)\s+([1-6])\b", row["question_text"], re.I)
        details.append(dict(id=a["id"], report=a["report"], parsed=parsed, valid=valid, exact=exact,
                            jaccard=score_value, strictExact=exact if valid else 0, strictJaccard=score_value if valid else 0,
                            expectedCount=len(gold), optionCount=len(row["options"]), chosenCount=len(answers_given),
                            requested=int(explicit[1]) if explicit else None, seconds=a["durationMs"]/1000,
                            missing=len(set(gold)-set(answers_given)), extra=len(set(answers_given)-set(gold)),
                            failure=a["failure"] if not valid else None))
    counts = aggregate(bench, results)
    native = counts["stat_per_model"]
    n = sum(r["parsed"] for r in details)
    check(n + native["response_parsing_error_count"] == len(details) and
          sum(r["exact"] for r in details) == native["correct_mc_count"] and
          abs(sum(r["jaccard"] for r in details) - native["total_score"]) < 1e-10)
    excluded = []
    ids = {s["id"] for s, _ in selected}
    for r in items:
        if r["question_id"] in ids:
            continue
        reason = "publisher" if r["source"] != "CrowdStrike" else (
            "context" if manifest["reports"][r["report_id"]]["maxPrompt"] > 7424 else "scope")
        excluded.append(dict(id=r["question_id"], report=r["report_id"], reason=reason,
            invalidKey=not set(r["correct_answer"]) <= {v[0] for v in r["options"]}))
    return dict(native=counts, cases=details, excluded=excluded, controls=10, scorer=BENCH, manifest=MANIFEST)


if __name__ == "__main__":
    bench, fn = official()
    count = controls(bench, fn)
    if sys.argv[1:] == ["--check"]:
        print(json.dumps(dict(controls=count, scorer=BENCH, utility=UTIL, python=sys.version.split()[0])))
    elif len(sys.argv) == 5 and sys.argv[1] == "--prepare":
        prepare(bench, *sys.argv[2:])
    elif len(sys.argv) == 4 and sys.argv[1] == "--score":
        print(json.dumps(score(bench, fn, *sys.argv[2:]), indent=2))
    else:
        raise SystemExit("Expected --check, --prepare questions.json text_dir packets.json or --score questions.json audit.json")
