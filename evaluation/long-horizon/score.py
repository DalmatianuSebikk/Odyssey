"""Recompute paired results offline from a completed, sealed study directory."""
import hashlib
import json
import math
from pathlib import Path
import sys
from oracle import labels

ARMS = ("cold", "local", "verify")


def verify_seal(folder):
    for manifest, names in [
        ("sealed.json", {"inputs.json", "source.json"}),
        ("complete.json", {"round0.jsonl", "round1.jsonl"}),
    ]:
        digests = json.loads((folder / manifest).read_text())
        if set(digests) != names:
            raise ValueError("Unexpected manifest")
        for name in names:
            if hashlib.sha256((folder / name).read_bytes()).hexdigest() != digests[name]:
                raise ValueError("Changed study artifact " + name)
    suites = json.loads((folder / "source.json").read_text())["suites"]
    projected = [{"task": s["task"], "turns": [c["question"] for c in s["cases"]]} for s in suites]
    if projected != json.loads((folder / "inputs.json").read_text()):
        raise ValueError("Scoring cases differ from supplied inputs")
    return suites


def stats(rows):
    return dict(n=len(rows), correct=sum(x["correct"] for x in rows), raw=sum(x["raw"] for x in rows),
                truncated=sum(x["answer"] is None for x in rows),
                uncached=sum(x["input"] - x["cached"] for x in rows),
                hits=sum(x["cached"] > 0 for x in rows),
                **{k: round(sum(x[k] for x in rows), 3) for k in ("input", "cached", "output", "seconds")})


def score(suites, attempts):
    if len(suites) != 2 or any(len(s["cases"]) != 50 for s in suites):
        raise ValueError("Unexpected suite size")
    keys = [labels(s, i) for i, s in enumerate(suites)]
    pending = {(r, i, j, a) for r in range(2) for i in range(2) for j in range(50) for a in ARMS}
    rows = {}
    for entry in attempts:
        x = entry.copy()
        idx = x["r"], x["i"], x["j"], x["arm"]
        if any(type(n) is not int for n in idx[:3]) or idx not in pending:
            raise ValueError("Unexpected or duplicate attempt")
        pending.remove(idx)
        if any(type(x[k]) is not int or x[k] < 0 for k in ("input","output","cached")):
            raise ValueError("Invalid token measurement")
        if (x["cached"] > x["input"] or (x["arm"] != "verify" and x["cached"])
                or not math.isfinite(x["seconds"]) or x["seconds"] < 0):
            raise ValueError("Inconsistent measurements")
        if x["answer"] is not None and (x["finish"] != "stop" or not x["text"].strip()):
            raise ValueError("Incomplete reply cannot be committed")
        kind, expected = keys[x["i"]][x["j"]]
        x.update(kind=kind, correct=x["answer"] is not None and x["answer"].strip()==expected,
                 raw=x["finish"]=="stop" and x["text"].strip()==expected)
        rows[idx] = x
    if pending:
        raise ValueError("Missing attempts")
    data = {}
    for i, title in enumerate(("routing","storage","total")):
        data[title] = {}
        for arm in ARMS:
            v = [x for (_,s,_,a),x in rows.items() if a == arm and (i == 2 or s == i)]
            z = data[title][arm] = stats(v)
            z["rounds"] = [stats([x for x in v if x["r"] == r]) for r in range(2)]
            z["kinds"] = {k:stats([x for x in v if x["kind"] == k]) for k in sorted({x["kind"] for x in v})}
            z["ordinary"] = stats([x for x in v if x["kind"] not in ("check","update")])
            z["halves"] = [stats([x for x in v if x["j"]//25 == h]) for h in range(2)]
            z["postResume"] = stats([x for x in v if x["j"] in (17,18,34,35)])
            z["postUpdate"] = stats([x for x in v if x["j"] in (7,8,16,17,29,30,41,42)])
            z["repeat"] = sum(x["answer"] is not None and x["answer"]==rows[1,x["i"],x["j"],arm]["answer"]
                              for x in v if x["r"]==0)
            pairs = [(x, rows[x["r"],x["i"],x["j"],"cold"]) for x in v]
            z["gains"] = sum(x["correct"] and not y["correct"] for x,y in pairs)
            z["losses"] = sum(y["correct"] and not x["correct"] for x,y in pairs)
            if arm=="verify":
                z["equivalence"] = {k:sum(x[k]==rows[x["r"],x["i"],x["j"],"local"][k] for x in v)
                                    for k in ("hash","text","answer","finish")}
    return data


def replay(folder):
    source = verify_seal(folder)
    attempts = []
    for r in range(2):
        for line in (folder / f"round{r}.jsonl").read_text().splitlines():
            entry = json.loads(line)
            if entry["r"] != r:
                raise ValueError("Misfiled attempt")
            attempts.append(entry)
    return score(source, attempts)


if __name__ == "__main__":
    print(json.dumps(replay(Path(sys.argv[1])), indent=2))
