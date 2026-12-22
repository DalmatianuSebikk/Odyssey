"""Verify the frozen public sample and reproduce scores without any model or network."""
from collections import Counter
import hashlib
import json
from pathlib import Path
import re
import random
from statistics import mean, median
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
PIN = "sha256:73e263e82144d097bd16896dbfe6324e1e275d9831adfae5fa53189ae51872bc"
PREFIX = "Odyssey-M3.2B-11/ATA/v1/"


def digest(data):
    return "sha256:" + hashlib.sha256(data if isinstance(data, bytes) else data.encode()).hexdigest()


def require(ok, message="Invalid ATA audit"):
    if not ok:
        raise SystemExit(message)


def scheduled(data):
    require(digest(data) == PIN, "Unexpected ATA checksum")
    rows = [json.loads(line) for line in data.splitlines()]
    counts = Counter(r["question"] for r in rows)
    sources = {}
    for r in sorted(rows, key=lambda x: digest(PREFIX + x["id"])):
        if counts[r["question"]] == 1:
            sources.setdefault(r["source"]["source_id"], r)
    return list(sources.values())


def paired(a, b, metric="f1"):
    ids = list(a)
    differences = [b[i][metric] - a[i][metric] for i in ids]
    return dict(n=len(ids), gains=sum(d > 0 for d in differences), ties=differences.count(0),
                losses=sum(d < 0 for d in differences), delta=mean(differences) if ids else None)


LIMITS = [5, 10, 24]
PRIOR = "sha256:78fc41a45f13cc0c72878b03ec4477186ede16250ee483496d265a05d470b9eb"
LARGE = "CyberCrew/notmythos-8b:3.8-27b-uncensored"


def validate_confirmation(plan, attempts, rows):
    require(len(rows) == 95 and len(attempts) == 60 and plan["limits"] == [10, 24])
    require(plan["pins"] == {LARGE: "5dd340ad682eea2200aab5fdc2cedd45400d9add827e941572c30774744e5177"})
    require(plan["priorIds"] == digest("\n".join(r["id"] for r in rows[:65])) ==
            "sha256:0e4560d49a4c425772d975d7f8d1c2b3cceeef3699ea4e758b2d3b38ba1b3841")
    require(plan["confirmIds"] == digest("\n".join(r["id"] for r in rows[65:])) ==
            "sha256:dbad61709d89372481dab78e1fd4a311193cdfc57bc45a60d07e1c00c0c2c2e5")
    for pos, a in enumerate(attempts):
        turn, idx = divmod(pos, 30)
        require(a["index"] == idx and a["arm"] == ("q27_top24" if (turn+idx) % 2 else "q27_top10"))


def confirmation_intervals(attempts, results):
    """Resample report pairs together. Positive values favor the 10-entry setting."""
    x = results["q27_top10"]["cases"]
    y = results["q27_top24"]["cases"]
    diffs = {metric: [100 * (x[i][metric] - y[i][metric]) for i in x]
             for metric in ("precision", "f1", "recall", "exact_match")}
    diffs["secondsSaved"] = [(attempts["q27_top24", i]["durationMs"] -
                              attempts["q27_top10", i]["durationMs"])/1000 for i in x]
    rng = random.Random(3214)
    draws = {metric: [] for metric in diffs}
    n = len(x)
    for _ in range(100000):
        indices = rng.choices(range(n), k=n)
        for metric, values in diffs.items():
            sample = [values[j] for j in indices]
            draws[metric].append(median(sample) if metric == "secondsSaved" else sum(sample)/n)
    intervals = {}
    for metric, values in diffs.items():
        dist = sorted(draws[metric])
        intervals[metric] = dict(low=dist[2499], high=dist[97499],
                                 estimate=median(values) if metric == "secondsSaved" else mean(values),
                                 wins=sum(v > 0 for v in values), losses=sum(v < 0 for v in values),
                                 ties=values.count(0))
    return dict(seed=3214, resamples=100000, level=0.95, intervals=intervals)


def validate_limits(plan, rows):
    require(plan["limits"] == LIMITS and plan["pins"] == {
        LARGE: "5dd340ad682eea2200aab5fdc2cedd45400d9add827e941572c30774744e5177"})
    require(len(rows) == 90 and plan["priorWireDigest"] == PRIOR)
    orders = [(5, 10, 24), (10, 24, 5), (24, 5, 10), (24, 10, 5), (10, 5, 24), (5, 24, 10)]
    for pos, row in enumerate(rows):
        turn, idx = divmod(pos, 30)
        require(row["index"] == idx and row["arm"] == "q27_top" + str(orders[idx % 6][turn]))
    baseline = sorted((r for r in rows if r["arm"] == "q27_top24"), key=lambda r: r["index"])
    require(digest("\n".join(r["wireHash"] for r in baseline)) == PRIOR)


def limit_summary(attempts, results, gold, info):
    for arm, scores in info["arms"].items():
        rows = [attempts[arm, g["id"]] for g in gold]
        times = sorted(r["durationMs"] for r in rows)
        scores.update(coverage=sum(g["ids"][0] in r["selectedIds"] for g, r in zip(gold, rows)),
                      hits=sum(x["recall"] for x in results[arm]["cases"].values()),
                      exact=sum(x["exact_match"] for x in results[arm]["cases"].values()),
                      labels=sum(len((r["prediction"] or "").split()) for r in rows),
                      p90Ms=times[26], medianWithoutFirstReportMs=median(r["durationMs"] for r in rows[1:]))
    confirmation = "q27_top5" not in results
    if confirmation:
        info["bootstrap"] = confirmation_intervals(attempts, results)
    for before, after in ([(24, 10)] if confirmation else [(24, 5), (24, 10), (10, 5)]):
        a, b = "q27_top" + str(before), "q27_top" + str(after)
        x, y = results[a]["cases"], results[b]["cases"]
        valid = [i for i in x if attempts[a, i]["prediction"] and attempts[b, i]["prediction"]]
        ms = [attempts[a, i]["durationMs"] - attempts[b, i]["durationMs"] for i in x]
        info["pairs"][f"{before}_to_{after}"] = dict(
            precision=paired(x, y, "precision"), f1=paired(x, y), recall=paired(x, y, "recall"),
            validPrecision=paired({i: x[i] for i in valid}, y, "precision"),
            medianSavedMs=median(ms), faster=sum(t > 0 for t in ms))
    return info


def summarize(attempts, results, gold):
    info = {"arms": {}, "pairs": {}}
    for arm, scores in results.items():
        rows = [r for (key, _), r in attempts.items() if arm == key]
        info["arms"][arm] = dict(scores["overall"], valid=sum(bool(r["prediction"]) for r in rows),
            failures=Counter(r["failure"] for r in rows if r["failure"]),
            ms=sum(r["durationMs"] for r in rows), medianMs=median(r["durationMs"] for r in rows),
            tokens={k: sum(r[k] for r in rows) if all(r[k] is not None for r in rows) else None
                    for k in ("inputTokens", "outputTokens")})
    if "q27_top24" in results:
        return limit_summary(attempts, results, gold, info)

    def compare(off, on):
        x, y = results[off]["cases"], results[on]["cases"]
        valid = [i for i in x if attempts[off, i]["prediction"] and attempts[on, i]["prediction"]]
        return dict(all=paired(x, y), valid=paired({i: x[i] for i in valid}, y))

    for model in ["q7", "q27"]:
        off, on, ranked = (model + suffix for suffix in ("_off", "_on", "_ranked"))
        info["pairs"][model] = compare(off, on)
        if ranked in results:
            info["pairs"][model + "_on_to_ranked"] = compare(on, ranked)
            info["pairs"][model + "_off_to_ranked"] = compare(off, ranked)
    coverage = [len(set(r["ids"]) & set(attempts["q7_on", r["id"]]["selectedIds"])) / len(set(r["ids"]))
                for r in gold]
    info["shortlist"] = dict(any=sum(v > 0 for v in coverage), full=coverage.count(1), meanRecall=mean(coverage))
    if "q7_ranked" in results:
        info["rankedHits"] = sum(bool(set(r["ids"]) & set(attempts["q7_ranked", r["id"]]["selectedIds"])) for r in gold)
    return info


def replay(rows, audit):
    plan = audit["plan"]
    require(plan["live"] and plan["phase"] in ("pilot", "timing", "fresh", "limits", "confirmation") and plan["checksum"] == PIN and
            plan["selection"] == PREFIX and not plan["sal"] and plan["retries"] == 0)
    confirmation = plan["phase"] == "confirmation"
    limits = plan["phase"] == "limits" or confirmation
    fresh = plan["phase"] == "fresh" or limits
    cases = rows[65:] if confirmation else rows[35:65] if fresh else rows[:5] if plan["phase"] == "timing" else rows[5:35]
    if fresh:
        path = "evaluation/cticonnect/retrieval/terms.tsv"
        require(plan["files"][path] == digest((ROOT/path).read_bytes()) ==
                "sha256:88615c23874879d176ac8cf3b3920e2f9f8a55573feaea3559eccc78aff75b00")
        require(len(cases) == 30)
        if confirmation:
            validate_confirmation(plan, audit["attempts"], rows)
        elif limits:
            validate_limits(plan, audit["attempts"])
        for start, model in ([] if limits else [(0, "q27"), (90, "q7")]):
            orders = Counter()
            for idx in range(30):
                pos = start + 3*idx
                block = audit["attempts"][pos:pos+3]
                require(all(a["index"] == idx and a["arm"].startswith(model + "_") for a in block))
                orders[tuple(a["arm"] for a in block)] += 1
            require(len(orders) == 6 and set(orders.values()) == {5})
    require([r["id"] for r in cases] == plan["ids"])
    gold = [{"id": r["id"], "ids": r["ground_truth"]["target_ids"]} for r in cases]
    attempts = {(a["arm"], a["id"]): a for a in audit["attempts"]}
    require(len(attempts) == len(audit["attempts"]) == plan["scheduled"] == audit["calls"] == (2 if confirmation else 3 if limits else 6 if fresh else 4) * len(cases))
    directory = (ROOT / "evaluation/cticonnect/knowledge/enterprise-labels/titles.tsv").read_bytes()
    require(digest(directory) == plan["directoryHash"] == "sha256:4f45967706fbd65bc2fb54482c7816f742b9fc510c45c33082d0e608666058fe")
    titles = {s.split("\t")[0]: s for s in directory.decode().splitlines()}
    predictions = {}
    for idx, row in enumerate(cases):
        uid = row["id"]
        packet = json.dumps({"question": row["question"]}, ensure_ascii=False, separators=(",", ":"))
        variants = []
        if limits:
            full = attempts["q27_top24", uid]
            for k in plan["limits"]:
                a = attempts["q27_top" + str(k), uid]
                require(len(a["selectedIds"]) == k and a["selectedIds"] == full["selectedIds"][:k])
                require(a["pairedHash"] == full["pairedHash"] and a["evidenceHash"] == full["evidenceHash"])
                variants.append(a)
            require(len({a["wireHash"] for a in variants}) == len(plan["limits"]))
        else:
            for model in ["q7", "q27"]:
                off = attempts[model + "_off", uid]
                require(not off["references"] and not off["selectedIds"] and not off["packHash"])
                variants.append(off)
                for suffix in (["_on", "_ranked"] if fresh else ["_on"]):
                    on = attempts[model + suffix, uid]
                    require(off["wireHash"] == off["pairedHash"] == on["pairedHash"] != on["wireHash"])
                    require(on["selectedIds"] == attempts["q7" + suffix, uid]["selectedIds"])
                    variants.append(on)
        for a in variants:
            if not a["arm"].endswith("_off"):
                ids = a["selectedIds"]
                require(len(set(ids)) == len(ids) <= 24)
                text = "\n".join(titles[i] for i in ids) or "No matching titles."
                require(a["packHash"] and a["references"] == [
                    {"id": "knowledge-pack.ata-titles#titles.tsv", "hash": digest(text)}])
            require(a["httpStatus"] == 200 and a["calls"] == 1 and not a["salReviews"] and
                    a["operations"] == ["context.compile", "hal.domain-reasoning"] and
                    a["index"] == idx and a["evidenceHash"] == digest(packet))
            pred = a["prediction"]
            require((pred is None and a["failure"]) or (pred and not a["failure"] and
                    a["finishReason"] == "stop" and all(re.fullmatch(r"T[0-9]{4}(?:\.[0-9]{3})?", i)
                                                      for i in pred.split(" "))))
            predictions.setdefault(a["arm"], {})[uid] = pred or ""
    with tempfile.TemporaryDirectory() as work:
        source = Path(work) / "grade.json"
        source.write_text(json.dumps(dict(gold=gold, predictions=predictions)))
        result = json.loads(subprocess.check_output([sys.executable, "-I", "-S", "-B",
                            str(ROOT / "scripts/ata-scorer.py"), str(source)]))
    require(result["sha256"] == audit["scores"]["sha256"] and result["results"] == audit["scores"]["results"],
            "Score replay mismatch")
    return summarize(attempts, result["results"], gold)


if __name__ == "__main__":
    require(len(sys.argv) == 3, "Usage: python3 -I -S -B scripts/replay-ata.py ATA.jsonl audit.json")
    print(json.dumps(replay(scheduled(Path(sys.argv[1]).read_bytes()), json.loads(Path(sys.argv[2]).read_bytes())),
                     indent=2))
