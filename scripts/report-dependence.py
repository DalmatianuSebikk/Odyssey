"""Audit the local paired reading study and export scores, failures and three offline views."""
from collections import Counter
import csv
from itertools import product
import json
from pathlib import Path
import random
import re
import runpy
from statistics import median
import sys

HERE = Path(__file__).resolve().parent
pairs = runpy.run_path(str(HERE / "cybersoc-pairs.py"))
bridge = pairs["bridge"]
check, digest = bridge["check"], bridge["digest"]
ARMS = ("control", "full")
OLD = "e5b2bc7c5d79df3143f470fd04e26a920ae2b4ed43cec5adae390e7b233a8b31"


def uncertainty(rows, repetitions=100000):
    """Resample IDs of entire reports, retaining the actual question counts in each draw."""
    groups = sorted({r["report"] for r in rows})
    check(len(groups) >= 2)
    result = {}
    for key in ("exact", "jaccard"):
        blocks = []
        for g in groups:
            subset = [r for r in rows if r["report"] == g]
            blocks.append((sum(r["full"][key]-r["control"][key] for r in subset), len(subset)))

        def ratio(sample):
            values, sizes = zip(*sample)
            return sum(values)/sum(sizes)

        rng = random.Random(3216)
        sims = sorted(ratio(rng.choices(blocks, k=len(groups))) for _ in range(repetitions))
        observed = ratio(blocks)
        omit = {g: ratio(blocks[:i]+blocks[i+1:]) for i, g in enumerate(groups)}
        # Exact two-sided reference distribution under within-report exchangeability.
        extreme = sum(abs(sum(sign*v for sign, (v, _) in zip(signs, blocks))) >=
                      abs(observed)*len(rows)-1e-10 for signs in product((-1, 1), repeat=len(groups)))
        result[key] = dict(delta=observed, low=sims[int(.025*(repetitions-1))],
                           high=sims[int(.975*(repetitions-1))], omit=omit,
                           signFlip=extreme/(2**len(groups)))
    return result


def review(letters, options, requested):
    """Visible selection flags. Preserve raw submissions for the native scorer."""
    if not letters:
        return ["empty"]
    flags = []
    if len(set(letters)) != len(letters):
        flags.append("duplicate")
    if any(len(v) != 1 or v not in "ABCDEF"[:options] for v in letters):
        flags.append("unavailable")
    if requested and len(letters) != requested:
        flags.append("count")
    if len(set(letters)) == options:
        flags.append("all")
    return flags


def verify(entry, a):
    check(all(a[k] == v for k, v in entry.items()), "Wrong pair, order or wire request")
    check(a["calls"] == 1 and a["httpStatus"] == 200 and a["salReviews"] == 0 and not a["references"]
          and a["operations"] == ["context.compile", "hal.domain-reasoning"]
          and a["durationMs"] > 0 and 0 < a["outputTokens"] <= 256
          and 0 < a["inputTokens"] <= 8192 - a["outputTokens"], "Unexpected execution")
    if a["accepted"]:
        check(a["failure"] is None and not a["issues"] and a["finishReason"] == "stop" and
              json.loads(a["response"]) == {"correct_answers": a["letters"]} and
              a["letters"] and all(re.fullmatch("[A-F]", v) for v in a["letters"]) and
              len(set(a["letters"])) == len(a["letters"]), "Inconsistent HAL submission")
    else:
        check(bool(a["failure"]) and not a["letters"], "Unexpected rejected submission")


def valid_selection(accepted, flags):
    """Apply the same visible constraints to historical and current replies."""
    return bool(accepted and not set(flags) - {"all"})


def metric_swaps(rows, candidate, reference, metric):
    if metric == "precision":
        # Pooled choice precision has no question-level gain/loss definition.
        return dict(gains=None, losses=None)
    check(metric in ("exact", "jaccard"), "Unknown paired metric")
    deltas = [r[candidate][metric] - r[reference][metric] for r in rows]
    return dict(gains=sum(d > 0 for d in deltas), losses=sum(d < 0 for d in deltas))


def grade(judge, i, item, a, requested):
    letters = a.get("submitted", a["letters"])
    flags = review(letters, len(item["options"]), requested)
    if "submitted" in a:
        check(isinstance(letters, list) and all(re.fullmatch("[A-F]", v) for v in letters))
        if letters:
            check(json.loads(a["response"]) == {"correct_answers": letters} and
                  (a["accepted"] and a["letters"] == letters and not set(flags) - {"all"} or
                   not a["accepted"] and ((a["failure"] == "count-mismatch" and "count" in flags) or
                                          (a["failure"] == "unavailable-option" and "unavailable" in flags))),
                  "Mismatch between raw selection and validation")
    result = bridge["judge"](judge, i, item, a["response"])
    parsed = result["answered_correctly"] != "parsing error"
    valid = valid_selection(a["accepted"] and parsed, flags)
    predicted, key = set(letters), set(item["correct_answer"])
    exact = int(result["answered_correctly"] == "true")
    jaccard = result.get("score", 0)
    if a["accepted"]:
        check(parsed and exact == (predicted == key) and
              abs(jaccard-len(predicted & key)/len(predicted | key)) < 1e-12, "Set check failed")
    # Keep raw overlap for error review. Pooled diagnostics use accepted selections only.
    return result, dict(letters=" ".join(letters), parsed=parsed, valid=valid, flags=flags,
                        exact=exact if valid else 0, jaccard=jaccard if valid else 0,
                        missing=len(key-predicted), extra=len(predicted-key), correct=len(key & predicted),
                        seconds=a["durationMs"]/1000, input=a["inputTokens"], output=a["outputTokens"])


def same_selection(control, full):
    """Compare the displayed submissions independently of the score or acceptance."""
    left, right = control["letters"].split(), full["letters"].split()
    return bool(left) and set(left) == set(right)


def outcome(without, full):
    return ("neither", "gained", "lost", "both")[2*without+full]


def summarize(rows):
    summary = dict(n=len(rows), outcomes=dict(Counter(r["outcome"] for r in rows)),
                   repeated=sum(r["repeated"] for r in rows), same=sum(r["same"] for r in rows))
    for arm in ARMS:
        a = [r[arm] for r in rows]
        totals = {k: sum(x[k] for x in a) for k in ("extra", "missing", "correct", "input", "output", "seconds")}
        rejected = [x for x in a if not x["valid"]]
        totals["missing"] += sum(x["correct"] for x in rejected)
        totals["correct"] -= sum(x["correct"] for x in rejected)
        totals["extra"] -= sum(x["extra"] for x in rejected)
        hit = totals["correct"]
        flagged = [x for x in a if x["flags"]]
        summary[arm] = dict(**totals, valid=sum(x["valid"] for x in a),
            exact=sum(x["exact"] for x in a)/len(a), jaccard=sum(x["jaccard"] for x in a)/len(a),
            precision=hit/(hit+totals["extra"]) if hit+totals["extra"] else None,
            recall=hit/(hit+totals["missing"]) if hit+totals["missing"] else None,
            median=median(x["seconds"] for x in a), flags=dict(Counter(f for x in a for f in x["flags"])),
            flagged=len(flagged), flaggedCorrect=sum(x["exact"] for x in flagged),
            extraOnly=sum(x["extra"] > 0 and not x["missing"] for x in a),
            missingOnly=sum(x["missing"] > 0 and not x["extra"] for x in a),
            mixed=sum(x["missing"] > 0 and x["extra"] > 0 for x in a))
    return summary

PREFLIGHT = "16cc0b6bd665c5af020da32beae7ff758730469506bd81ac8316d64ad3558d4b"


# Only used after verifying both complete historical archives. Replay never
# imports these TypeScript producers. Retain their exact generation-time hashes.
HISTORICAL_PRODUCERS = {
    "scripts/compare-reports.ts": "sha256:7f2bc2f5354097074dea137ea4965a041fa6cd7dafce852aac86e776c3baf0e1",
    "scripts/compare-cybersoc.ts": "sha256:89060c0de705848523e11d596ff4ea06ebafbf465eaa1a807defdb55ce83cf17",
    "scripts/cybersoc-reader.ts": "sha256:279fc6c671c658d1ea90da8c55c999548600a3f679f47d05f88764ae8ddf8dd0",
    "src/chandra/supervisor.ts": "sha256:0f33eee8e14625eb807caaa5b5d8b947fca30f52f11e5a46cf502bccbb75366a"
}


def verify_plan_file(path, sha, historical):
    if historical and path in HISTORICAL_PRODUCERS:
        check(sha == HISTORICAL_PRODUCERS[path], "Historical producer digest changed")
    else:
        check(sha == "sha256:"+digest((HERE.parent/path).read_bytes()), "Pinned file changed")


def replay(corpus, preflight, prior, audit):
    raw = preflight.read_bytes()
    key = digest(raw)
    historical = key == PREFLIGHT
    check(historical or key == "6bfc927d8f451b27a8e4bca7d78b79f42e960b073b7330b39d57425baaa1fbdb", "Unknown pair preflight")
    dry = json.loads(raw)
    old = json.loads(bridge["pinned"](prior, OLD))
    blob = audit.read_bytes()
    if historical:
        check(digest(blob) == "93560dffe7b4cd5c2082b88f7af4f4b4a1fecf07b42f0f01c2973b462d54c523", "Changed historical paired audit")
    run = json.loads(blob)
    plan = run["plan"]
    check(run["calls"] == len(run["attempts"]) == len(plan["schedule"]) == 130 and dry["calls"] == 0
          and plan == dict(dry["plan"], live=True), "Run plan does not match frozen preflight")
    for path, sha in plan["files"].items():
        verify_plan_file(path, sha, historical)
    bench, judge = bridge["official"]()
    check(bridge["controls"](bench, judge) == 10)
    _, selection, _ = bridge["load"](corpus)
    previous = {r["id"]: r for r in old["attempts"]}
    indexed, order, first = {}, {}, set()
    for entry, a in zip(plan["schedule"], run["attempts"]):
        verify(entry, a)
        group = (a["report"], a["arm"])
        order.setdefault(a["report"], a["arm"])
        if group not in first:
            first.add(group)
            a["first"] = True
        indexed[a["arm"], a["id"]] = a
    check(len(first) == 16 and len(indexed) == 130)
    results, rows = {k: [] for k in ARMS}, []
    for i, (spec, item) in enumerate(selection):
        uid, group = spec["id"], item["report_id"]
        oldrow = previous[uid]
        a, b = indexed["control", uid], indexed["full", uid]
        check(a["report"] == b["report"] == group and b["promptHash"] == oldrow["promptHash"]
              and b["wireHash"] == (oldrow["wireHash"] if historical else dry["plan"]["schedule"][b["index"]]["wireHash"])
              and b["promptHash"] == "sha256:"+spec["prompt"] and a["inputTokens"] < b["inputTokens"],
              "Invalid matched report inputs")
        match = re.search(r"\b(?:pick|select|choose)\s+([1-6])\b", item["question_text"], re.I)
        requested = int(match[1]) if match else None
        row = dict(id=uid, report=group, firstArm=order[group], requested=requested,
                   options=len(item["options"]), expected=len(item["correct_answer"]))
        for arm, answer in zip(ARMS, (a, b)):
            native, detail = grade(judge, i, item, answer, requested)
            results[arm].append(native)
            row[arm] = dict(detail, first=answer.get("first", False))
        c, f = row["control"], row["full"]
        row.update(outcome=outcome(c["exact"], f["exact"]), change=f["jaccard"]-c["jaccard"],
                   repeated=set(oldrow["letters"]) == set(b["letters"]),
                   same=same_selection(c, f))
        rows.append(row)
    summary = summarize(rows)
    native = {k: bridge["aggregate"](bench, results[k]) for k in ARMS}
    for arm in ARMS:
        stats = native[arm]["stat_per_model"]
        n = len(rows)-stats["response_parsing_error_count"]
        check(n == sum(r[arm]["parsed"] for r in rows) and
              stats["correct_mc_count"] == sum(x["answered_correctly"] == "true" for x in results[arm]))
        if n:
            check(abs(stats["avg_score"]-sum(x.get("score", 0) for x in results[arm])/n)<1e-10)
    report = {g: summarize([r for r in rows if r["report"] == g]) for g in order}
    return dict(rows=rows, summary=summary, reports=report, native=native, intervals=uncertainty(rows),
                seconds=run["durationMs"]/1000, sha256=digest(blob), preflight=key, prior=OLD)


def flat(row):
    # No key letters, prompts, report text or free-form replies in the exports.
    out = {k: v for k, v in row.items() if k not in ARMS}
    for arm in ARMS:
        for k, v in row[arm].items():
            out[arm+"_"+k] = " ".join(v) if k == "flags" else v
    return out


def export(data, directory):
    directory.mkdir(mode=0o700)
    rows = data["rows"]
    for name, records in (("pairs", rows), ("failures", [r for r in rows if not r["full"]["exact"]]),
                          ("review", [r for r in rows if r["full"]["flags"] or r["control"]["flags"]])):
        with (directory / (name+".csv")).open("x", encoding="utf-8", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=list(flat(rows[0])))
            writer.writeheader()
            writer.writerows(map(flat, records))
    (directory / "scores.json").write_text(json.dumps(data, indent=2, allow_nan=False)+"\n")
    template = (HERE / "dependence.html").read_text(encoding="utf-8")
    page = template.replace("__RESULTS__", json.dumps(data, allow_nan=False).replace("<", "\\u003c"))
    (directory / "results.html").write_text(page, encoding="utf-8")


if __name__ == "__main__":
    if len(sys.argv) != 6:
        raise SystemExit("Expected questions.json preflight.json b15-structured.json paired.json new_directory")
    corpus, preflight, old, source, output = map(Path, sys.argv[1:])
    result = replay(corpus, preflight, old, source)
    export(result, output)
    print(result["summary"]["outcomes"], "verified pairs", len(result["rows"]))
