"""Fresh, local-only Qwen4 study. No model downloads, web calls or credentials."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

from generate import make
from score import replay

HERE = Path(__file__).resolve().parent
PROJECT = HERE.parents[1]
PIN = "d546f85af8d5aa478636989320d251868f34abf8"


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def verify_model(model_lab):
    manifest = json.loads((model_lab/"weights.json").read_text())
    if manifest["revision"] != PIN:
        raise ValueError("This protocol requires the pinned model revision")
    model = (model_lab/"model").resolve(strict=True)
    for item in manifest["files"]:
        if item["rfilename"] == ".gitattributes":
            continue
        p = model/item["rfilename"]
        if p.is_symlink() or not p.resolve().is_relative_to(model) or p.stat().st_size != item["size"]:
            raise ValueError("Missing or unexpected local model file")
        if "lfs" in item:
            valid = digest(p) == item["lfs"]["sha256"]
        else:
            h = hashlib.sha1(f"blob {item['size']}\0".encode())
            with p.open("rb") as f:
                for chunk in iter(lambda: f.read(1024*1024), b""):
                    h.update(chunk)
            valid = h.hexdigest() == item["blobId"]
        if not valid:
            raise ValueError("Weight manifest mismatch")
    return manifest


def stage(folder, baseline):
    # Use a trusted local archived source tree, never download a control.
    for source, dest in [(PROJECT/"src","src"), (baseline,"baseline")]:
        if not (source/"harness/runner.ts").is_file() or any(p.is_symlink() for p in source.rglob("*")):
            raise ValueError("Supply the local source folder for each arm")
        shutil.copytree(source, folder/dest)
    (folder/"scripts").mkdir()
    shutil.copyfile(PROJECT/"scripts/odyssey_mlx_cache.py",folder/"scripts/odyssey_mlx_cache.py")
    for name in ["worker.py","generate.py","oracle.py","protocol.md","study.py","score.py"]:
        shutil.copyfile(HERE/name,folder/name)
    bridge = (HERE/"bridge.ts.txt").read_text()
    (folder/"bridge.ts").write_text(bridge)
    (folder/"cold.ts").write_text(bridge.replace('"./src/','"./baseline/'))


def run(baseline, model_lab, output):
    if not __debug__:
        raise RuntimeError("Run with Python assertions enabled")
    bun = shutil.which("bun")
    if not bun:
        raise RuntimeError("Bun is required")
    model = verify_model(model_lab)
    output.mkdir(parents=True,exist_ok=False)
    stage(output,baseline)
    pinned = {str(f.relative_to(output)):digest(f) for f in output.rglob("*") if f.is_file()}
    (output/"freeze.json").write_text(json.dumps(dict(hashes=pinned,model=model),indent=2))
    make(output)
    sealed = {n:digest(output/n) for n in ("inputs.json","source.json")}
    (output/"sealed.json").write_text(json.dumps(sealed))
    for r in range(2):
        with tempfile.TemporaryDirectory(dir=output) as home:
            env = dict(HOME=home,TMPDIR=home+"/",PATH=os.path.dirname(bun)+":/usr/bin:/bin",
                       HF_HUB_OFFLINE="1",TRANSFORMERS_OFFLINE="1",HF_HUB_DISABLE_TELEMETRY="1",
                       TOKENIZERS_PARALLELISM="false",PYTHONHASHSEED="0",PYTHONDONTWRITEBYTECODE="1",
                       VECLIB_MAXIMUM_THREADS="1",OPENBLAS_NUM_THREADS="1",OMP_NUM_THREADS="1")
            subprocess.run([sys.executable,"-B","-u","worker.py",str(r),str(output),
                            str(model_lab/"model"),bun],env=env,cwd=output,check=True)
        for name,expected in {**pinned,**sealed}.items():
            if digest(output/name) != expected:
                raise ValueError("Study input changed")
        if len((output/f"round{r}.jsonl").read_text().splitlines()) != 300:
            raise ValueError("Incomplete round")
    hashes = {p.name:digest(p) for p in output.glob("round*.jsonl")}
    (output/"complete.json").write_text(json.dumps(hashes))
    report = replay(output)
    (output/"summary.json").write_text(json.dumps(report,indent=2)+"\n")
    print(output/"summary.json")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline-src",required=True,type=Path)
    parser.add_argument("--model-lab",required=True,type=Path)
    parser.add_argument("--out",required=True,type=Path)
    args = parser.parse_args()
    run(args.baseline_src.resolve(strict=True),args.model_lab.resolve(strict=True),args.out.resolve())
