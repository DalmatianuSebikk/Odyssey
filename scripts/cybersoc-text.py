"""Reproduce the verified CyberSOCEval text inputs from local CrowdStrike files only."""
from pathlib import Path
import hashlib
import json
import sys
import pypdf

ROOT = Path(__file__).resolve().parents[1]


def main():
    if len(sys.argv) != 3 or pypdf.__version__ != "6.21.4":
        raise SystemExit("Use pypdf 6.21.4 with cybersoc-text.py pdf_dir new_text_dir")
    raw = (ROOT / "evaluation/cybersoc/manifest.json").read_bytes()
    if hashlib.sha256(raw).hexdigest() != "86403374106ac5e540e4351131f5e9aba16860331a4ba45d64fdeae36c64aab6":
        raise SystemExit("Unexpected manifest")
    source, target = map(Path, sys.argv[1:])
    target.mkdir(mode=0o700)
    index = {}
    for name, spec in json.loads(raw)["reports"].items():
        if not spec["selected"]:
            continue
        path = source / (name + ".pdf")
        if hashlib.sha256(path.read_bytes()).hexdigest() != spec["pdf"]:
            raise SystemExit("Unexpected PDF " + name)
        # Match Meta's page-order concatenation. No OCR, normalization or page cropping.
        pages = [page.extract_text() for page in pypdf.PdfReader(path).pages]
        if len(pages) != spec["pages"] or sum(not page.strip() for page in pages) != spec["blank"]:
            raise SystemExit("Page coverage mismatch " + name)
        index[name] = [{"length": len(page.encode("utf-16-le")) // 2,
                        "hash": "sha256:"+hashlib.sha256(page.encode()).hexdigest()} for page in pages]
        text = "".join(pages).encode()
        if hashlib.sha256(text).hexdigest() != spec["text"]:
            raise SystemExit("Extraction mismatch " + name)
        (target / (name + ".txt")).write_bytes(text)
        print(name, "verified", len(text), "bytes")
    (target / "pages.json").write_text(json.dumps(index, indent=2)+"\n", encoding="utf-8")


if __name__ == "__main__":
    main()
