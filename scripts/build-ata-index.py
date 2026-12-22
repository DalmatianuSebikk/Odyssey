"""Build a text-free term frequency index from the pinned public Enterprise taxonomy on stdin."""
from collections import Counter
import hashlib
import json
from pathlib import Path
import re
import sys

PIN = "539a843a7b53ed9749740b2123dddae3726b1a4831841c32aca740b011b910b5"
TITLES = Path(__file__).resolve().parents[1] / "evaluation/cticonnect/knowledge/enterprise-labels/titles.tsv"


def features(text):
    text = re.sub(r"\(Citation:[^)]*\)|https?://\S+|<[^>]*>|\bT\d{4}(?:\.\d{3})?\b", " ", text, flags=re.I)
    words = re.findall(r"[a-z0-9]{3,}", text.lower())
    return Counter(hashlib.sha256(re.sub(r"(ing|ed|s)$", "", w).encode()).hexdigest()[:12] for w in words)


def main():
    data = sys.stdin.buffer.read()
    if hashlib.sha256(data).hexdigest() != PIN:
        raise SystemExit("Unexpected taxonomy digest")
    docs = {}
    for item in json.loads(data)["objects"]:
        if item["type"] != "attack-pattern" or item.get("revoked") or item.get("x_mitre_deprecated"):
            continue
        key = next(x["external_id"] for x in item["external_references"] if x["source_name"] == "mitre-attack")
        if key in docs:
            raise SystemExit("Duplicate label")
        docs[key] = (item["name"], features(item.get("description", "")))
    if "".join(k + "\t" + docs[k][0] + "\n" for k in sorted(docs)) != TITLES.read_text(encoding="utf-8"):
        raise SystemExit("Label directory mismatch")
    for key in sorted(docs):
        counts = docs[key][1]
        print(key + "\t" + " ".join(f"{h}:{counts[h]}" for h in sorted(counts)))


if __name__ == "__main__":
    main()
