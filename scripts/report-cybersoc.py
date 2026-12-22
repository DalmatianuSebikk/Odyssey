"""Verify the structured local run, rescore with Meta, then export three offline views."""
from collections import Counter
import csv
import hashlib
import json
from math import comb
from pathlib import Path
import random
import re
import runpy
import sys

HERE = Path(__file__).resolve().parent
METRICS = ("exact", "jaccard", "strictExact", "strictJaccard")


def intervals(rows, repetitions=100000):
    """Sample reports as units. Preserve the question-weighted estimand of each score."""
    groups = sorted({r["report"] for r in rows})
    blocks = []
    for group in groups:
        subset = [r for r in rows if r["report"] == group]
        blocks.append([sum(r[k] for r in subset) for k in METRICS] +
                      [sum(r["parsed"] for r in subset), len(subset)])

    def ratios(sample):
        *sums, parsed, total = map(sum, zip(*sample))
        return [v / n if n else None for v, n in zip(sums, (parsed, parsed, total, total))]

    rng = random.Random(3215)
    draws = [[] for _ in METRICS]
    for _ in range(repetitions):
        for values, value in zip(draws, ratios(rng.choices(blocks, k=len(groups)))):
            if value is not None:
                values.append(value)
    result = {}
    for i, metric in enumerate(METRICS):
        values = sorted(draws[i])
        result[metric] = dict(point=ratios(blocks)[i], draws=len(values),
            lo=values[int(.025*(len(values)-1))] if values else None,
            hi=values[int(.975*(len(values)-1))] if values else None,
            omit={g: ratios(blocks[:j]+blocks[j+1:])[i] for j, g in enumerate(groups)})
    return result


def reason(row):
    if not row["valid"]:
        return "invalid"
    if row["missing"]:
        return "mixed" if row["extra"] else "missing"
    return "extra" if row["extra"] else "exact"


def replay(corpus, source, preflight):
    bridge = runpy.run_path(str(HERE / "cybersoc-score.py"))
    check = bridge["check"]
    bench, judge = bridge["official"]()
    check(bridge["controls"](bench, judge) == 10)
    audit = json.loads(source.read_bytes())
    dry = json.loads(preflight.read_bytes())
    plan = audit["plan"]
    check(plan["live"] and plan["constrained"] and not plan["sal"] and not plan["knowledge"]
          and plan["retries"] == 0 and plan["context"] == 8192 and dry["calls"] == 0
          and dry["plan"] == dict(plan, live=False) and len(dry["checks"]) == audit["calls"] == 65)
    # The historical preflight pins the original generator hashes. Only the exact saved audit
    # can use those inactive generators. All executable grading dependencies remain verified.
    key = hashlib.sha256(preflight.read_bytes()).hexdigest()
    historical = key == "d3c9451a974df6426e391978ec21616226544a7db7a061820aabf6667e641b81"
    check(historical or key == "1fb7bec5f606208eb701bc09bdb8b7112139ded36813bc9e26ab2f2fad4df71c", "Unknown reader preflight")
    if historical:
        check(hashlib.sha256(source.read_bytes()).hexdigest() == "e5b2bc7c5d79df3143f470fd04e26a920ae2b4ed43cec5adae390e7b233a8b31",
              "Changed historical audit")
    for name, sha in plan["files"].items():
        if historical and name in ("scripts/compare-cybersoc.ts", "scripts/cybersoc-reader.ts"):
            continue
        check(sha == "sha256:"+bridge["digest"]((HERE.parent / name).read_bytes()))
    result = bridge["score"](bench, judge, corpus, source)
    keyed = {spec["id"]: set(item["correct_answer"]) for spec, item in bridge["load"](corpus)[1]}
    seen = set()
    for i, (row, a) in enumerate(zip(result["cases"], audit["attempts"])):
        check(a["index"] == i and plan["ids"][i] == a["id"] and a["wireHash"] == dry["checks"][i]
              and a["durationMs"] > 0 and a["inputTokens"] > 0 and 0 < a["outputTokens"] <= 256)
        check(isinstance(a["letters"], list) and all(re.fullmatch("[A-F]", v) for v in a["letters"]))
        check(isinstance(a["accepted"], bool) and a["accepted"] == (a["failure"] is None))
        if a["failure"]:
            check(re.fullmatch("[a-z-]+", a["failure"]) and not a["letters"])
        if a["accepted"]:
            check(json.loads(a["response"]) == {"correct_answers": a["letters"]} and
                  a["letters"] and all(re.fullmatch("[A-F]", v) for v in a["letters"]))
        if any(v not in "ABCDEF"[:row["optionCount"]] for v in a["letters"]):
            row.update(valid=False, strictExact=0, strictJaccard=0, failure="unavailable-option")
        submitted = a["letters"] if historical else a["submitted"]
        if not historical and submitted:
            check(all(re.fullmatch("[A-F]", v) for v in submitted) and
                  json.loads(a["response"]) == {"correct_answers":submitted})
            if a["accepted"]:
                check(a["letters"] == submitted and (not row["requested"] or row["requested"] == len(submitted)))
            else:
                gold = keyed[row["id"]]
                row.update(chosenCount=len(submitted), missing=len(gold-set(submitted)),
                           extra=len(set(submitted)-gold))
        row.update(category=reason(row), first=row["report"] not in seen,
                   prediction=" ".join(submitted), inputTokens=a["inputTokens"], outputTokens=a["outputTokens"])
        seen.add(row["report"])
    stated = [r for r in result["cases"] if r["requested"]]
    check(len(stated) == 31 and all(r["requested"] == r["expectedCount"] for r in stated))
    result["chanceExactStated"] = sum(1 / comb(r["optionCount"], r["requested"]) for r in stated) / len(stated)
    result.update(seconds=audit["durationMs"]/1000, intervals=intervals(result["cases"]),
                  auditSHA256=hashlib.sha256(source.read_bytes()).hexdigest(),
                  exclusions=dict(Counter(r["reason"] for r in result["excluded"])))
    return result


def main():
    if len(sys.argv) != 5:
        raise SystemExit("Expected questions.json structured.json preflight.json new_directory")
    corpus, source, preflight, output = map(Path, sys.argv[1:])
    result = replay(corpus, source, preflight)
    rows = result["cases"]
    output.mkdir(mode=0o700)
    (output / "scores.json").write_text(json.dumps(result, indent=2, allow_nan=False)+"\n")
    with (output / "failures.csv").open("x", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(r for r in rows if r["category"] != "exact")
    # Keep report text, answer keys, questions and free-form model responses out of all exports.
    data = {k: result[k] for k in ("cases", "seconds", "intervals", "exclusions", "auditSHA256", "chanceExactStated")}
    template = (HERE / "cybersoc-report.html").read_text(encoding="utf-8")
    page = template.replace("__RESULTS__", json.dumps(data, allow_nan=False).replace("<", "\\u003c"))
    (output / "results.html").write_text(page, encoding="utf-8")
    print(result["native"]["stat_per_model"], Counter(r["category"] for r in rows))


if __name__ == "__main__":
    main()
