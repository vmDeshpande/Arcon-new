"""Validate a full Trainer checkpoint directory (Section 7.1).

A checkpoint is complete only if every required file exists, is non-empty,
and trainer_state.json parses with a recorded global step. Optionally writes
checkpoint_manifest.json atomically (temp file + replace) after validation.

Usage:
  python validate_checkpoint.py <checkpoint_dir> [--write-manifest]
Exit code non-zero when incomplete/invalid.
"""
import hashlib
import json
import sys
import time
from pathlib import Path

REQUIRED = ["adapter_config.json", "adapter_model.safetensors", "optimizer.pt",
            "scheduler.pt", "rng_state.pth", "trainer_state.json", "training_args.bin"]


def sha256_file(p: Path) -> str:
    h = hashlib.sha256()
    with p.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def validate_dir(path: Path) -> dict:
    problems = []
    files = {}
    if not path.is_dir():
        return {"complete": False, "path": str(path), "problems": [f"not a directory: {path}"], "global_step": None, "files": {}}
    for name in REQUIRED:
        f = path / name
        if not f.exists():
            problems.append(f"missing:{name}")
        elif f.stat().st_size == 0:
            problems.append(f"empty:{name}")
        else:
            files[name] = {"size": f.stat().st_size, "sha256": sha256_file(f)}
    global_step = None
    ts = path / "trainer_state.json"
    if ts.exists() and ts.stat().st_size > 0:
        try:
            state = json.loads(ts.read_text(encoding="utf-8"))
            global_step = state.get("global_step")
            if not isinstance(global_step, int):
                problems.append("trainer_state global_step missing/not int")
        except Exception as exc:
            problems.append(f"trainer_state unreadable:{exc}")
    return {"complete": not problems, "path": str(path), "problems": problems,
            "global_step": global_step, "files": files}


def write_manifest(path: Path, result: dict) -> Path:
    manifest = {**result, "validated_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "complete": True}
    tmp = path / "checkpoint_manifest.json.tmp"
    final = path / "checkpoint_manifest.json"
    tmp.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    tmp.replace(final)
    return final


def main():
    if len(sys.argv) < 2:
        print("usage: validate_checkpoint.py <checkpoint_dir> [--write-manifest]")
        return 2
    path = Path(sys.argv[1])
    result = validate_dir(path)
    print(json.dumps({"complete": result["complete"], "global_step": result["global_step"],
                      "problems": result["problems"], "path": str(path)}, indent=2))
    if result["complete"] and "--write-manifest" in sys.argv:
        print(f"manifest written: {write_manifest(path, result)}")
    return 0 if result["complete"] else 1


if __name__ == "__main__":
    sys.exit(main())
