"""Reconcile a dedicated single-slot Ollama log with the frozen paired audit, offline."""
import hashlib
import json
from pathlib import Path
import re
from statistics import median
import sys

AUDIT = "93560dffe7b4cd5c2082b88f7af4f4b4a1fecf07b42f0f01c2973b462d54c523"
TIMING = re.compile(r"task (\d+) \|\s+(prompt eval|eval) time =\s*([0-9.]+) ms /\s*(\d+) tokens?")


def require(ok):
    if not ok:
        raise ValueError("Incomplete or inconsistent single-slot timing data")


def align(raw, rows):
    pending, result, tasks, groups = [], [], set(), set()
    for line in raw.splitlines():
        match = TIMING.search(line)
        if match:
            pending.append(match.groups())
        if "POST " not in line:
            continue
        require(len(pending) == 2 and len(result) < len(rows) and "| 200 |" in line
                and re.search(r'127\.0\.0\.1 \| POST\s+"/v1/chat/completions"$', line))
        (task, first, prompt, evaluated), (other, second, generation, generated) = pending
        pending = []
        row = rows[len(result)]
        require(task == other and task not in tasks and first == "prompt eval" and second == "eval"
                and row["index"] == len(result) and 0 < int(evaluated) <= row["inputTokens"]
                and int(generated) == row["outputTokens"] and float(prompt)+float(generation) <= row["durationMs"]+1)
        group = row["arm"], row["report"]
        result.append(dict(id=row["id"], report=row["report"], arm=row["arm"], first=group not in groups,
                           reported=row["inputTokens"], evaluated=int(evaluated), generated=int(generated),
                           promptMs=float(prompt), generationMs=float(generation), elapsedMs=row["durationMs"]))
        tasks.add(task)
        groups.add(group)
    require(not pending and len(result) == len(rows))
    return result


def summarize(rows):
    return dict(n=len(rows), reported=sum(r["reported"] for r in rows),
                evaluated=sum(r["evaluated"] for r in rows),
                promptSeconds=sum(r["promptMs"] for r in rows)/1000,
                generationSeconds=sum(r["generationMs"] for r in rows)/1000,
                elapsedSeconds=sum(r["elapsedMs"] for r in rows)/1000,
                medianPromptMs=median(r["promptMs"] for r in rows),
                medianEvaluated=median(r["evaluated"] for r in rows))


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Expected M3.2B-16 paired.json and dedicated server.log")
    raw = Path(sys.argv[1]).read_bytes()
    require(hashlib.sha256(raw).hexdigest() == AUDIT)
    log = Path(sys.argv[2]).read_text()
    rows = align(log, json.loads(raw)["attempts"])
    groups = {}
    for arm in ("full", "control"):
        subset = [r for r in rows if r["arm"] == arm]
        groups[arm] = summarize(subset)
        groups[arm+"First"] = summarize([r for r in subset if r["first"]])
        groups[arm+"Later"] = summarize([r for r in subset if not r["first"]])
    # Startup may be emitted twice for one runner. Never count the same startup twice.
    starts = set(re.findall(r"llama-server started in ([\d.]+) seconds", log))
    print(json.dumps(dict(audit=AUDIT, startupSeconds=float(starts.pop()) if len(starts)==1 else None,
                          groups=groups, rows=rows), indent=2))
