"""Isolated recovery test (Section 9): tiny train -> graceful stop at a
step boundary -> full-checkpoint validation -> genuine resume -> steps
continue past the saved global step (never reset to zero).

Uses a disposable dataset/run directory under ml/arcon-slm/runs/ and never
touches the real v0.3 dataset or adapter output.

Usage: python recovery_test.py --out outputs/recovery_test_result.json
"""
import hashlib
import json
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(r"C:\Projects\Arcon-new\ml\arcon-slm")
PY = ROOT / ".venv" / "Scripts" / "python.exe"
SRC = ROOT / "datasets" / "v0.3"
sys.path.insert(0, str(ROOT / "scripts"))
from validate_checkpoint import validate_dir  # noqa: E402


def build_tiny(base: Path) -> Path:
    data = base / "data"
    plan = {"train": 12, "validation": 4, "test": 2}
    hashes = {}
    for split, n in plan.items():
        rows = [json.loads(l) for l in (SRC / split / f"{split}.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()][:n]
        (data / split).mkdir(parents=True, exist_ok=True)
        blob = "".join(json.dumps(r, separators=(",", ":")) + "\n" for r in rows)
        (data / split / f"{split}.jsonl").write_bytes(blob.encode("utf-8"))
        hashes[f"{split}.jsonl"] = hashlib.sha256(blob.encode()).hexdigest()
    (data / "manifest.json").write_text(json.dumps({
        "dataset_version": "0.3.0-recovery", "file_sha256": hashes,
        "splits": plan, "total_examples": sum(plan.values())}, indent=2), encoding="utf-8")
    return data


def run_training(data: Path, out: Path, stop_file: Path, resume=None, stop_after_step=None, timeout_s=900):
    cmd = [str(PY), str(ROOT / "scripts" / "train_v03.py"), "--data-dir", str(data),
           "--output-dir", str(out), "--lr", "1e-4", "--epochs", "2", "--stop-file", str(stop_file)]
    if resume:
        cmd += ["--resume", str(resume)]
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    lines = []
    t0 = time.time()
    stop_written = False
    while True:
        line = proc.stdout.readline()
        if line:
            lines.append(line)
        if proc.poll() is not None:
            rest = proc.stdout.read()
            if rest:
                lines.append(rest)
            break
        if time.time() - t0 > timeout_s:
            proc.kill()
            raise TimeoutError(f"training leg timed out after {timeout_s}s")
        if stop_after_step and not stop_written:
            prog = out / "train_progress.json"
            if prog.exists():
                try:
                    step = json.loads(prog.read_text(encoding="utf-8")).get("global_step", 0)
                except Exception:
                    step = 0
                if step >= stop_after_step:
                    stop_file.write_text("stop", encoding="utf-8")
                    stop_written = True
    return proc.returncode, "".join(lines)


def main():
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    stamp = time.strftime("%Y%m%d-%H%M%S")
    base = ROOT / "runs" / f"recovery-test-{stamp}"
    base.mkdir(parents=True, exist_ok=True)
    result = {"test_dir": str(base), "started_at": time.strftime("%Y-%m-%dT%H:%M:%S%z")}
    try:
        data = build_tiny(base)
        out = base / "out"
        stop = base / "STOP"
        rc1, log1 = run_training(data, out, stop, stop_after_step=3)
        (base / "leg1.log").write_text(log1, encoding="utf-8")
        result["leg1_exit"] = rc1
        meta1 = json.loads((out / "training_meta.json").read_text(encoding="utf-8"))
        leg1_step = meta1["completed_global_step"]
        result["leg1_step"] = leg1_step
        result["leg1_stopped_early"] = meta1["stopped_early_graceful"]
        ckpt = out / f"checkpoint-{leg1_step}"
        v = validate_dir(ckpt)
        result["checkpoint_valid"] = v["complete"]
        result["checkpoint_problems"] = v["problems"]
        assert rc1 == 0, f"leg1 exit {rc1}"
        assert meta1["stopped_early_graceful"], "leg1 did not stop gracefully"
        assert v["complete"], f"checkpoint invalid: {v['problems']}"
        assert v["global_step"] == leg1_step
        # Resume with a fresh stop file path so leg1's sentinel does not re-trigger.
        stop2 = base / "STOP2"
        rc2, log2 = run_training(data, out, stop2, resume=str(ckpt))
        (base / "leg2.log").write_text(log2, encoding="utf-8")
        result["leg2_exit"] = rc2
        assert rc2 == 0, f"leg2 exit {rc2}"
        meta2 = json.loads((out / "training_meta.json").read_text(encoding="utf-8"))
        final_step = meta2["completed_global_step"]
        result["final_step"] = final_step
        logged_steps = sorted(h["step"] for h in meta2["log_history"] if "loss" in h)
        result["leg2_logged_steps"] = logged_steps
        assert final_step > leg1_step, "resume did not advance past saved step"
        assert final_step == 6, f"expected planned 6 steps (12 train, accum 4, 2 epochs), got {final_step}"
        # Genuine resume: TrainerState (incl. log history) is restored from the
        # checkpoint and then advances past the saved step; a fresh start
        # would also end at 6 but could not contain leg-1 steps. Require both
        # retained early steps and new steps beyond leg1_step.
        assert logged_steps and logged_steps[0] <= leg1_step, "leg2 history missing restored leg1 steps"
        assert any(s > leg1_step for s in logged_steps), "no new logged steps beyond saved step"
        result["passed"] = True
    except Exception as exc:
        result["passed"] = False
        result["error"] = f"{type(exc).__name__}: {exc}"
    result["finished_at"] = time.strftime("%Y-%m-%dT%H:%M:%S%z")
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    Path(args.out).write_text(json.dumps(result, indent=2), encoding="utf-8")
    print(json.dumps(result, indent=2))
    return 0 if result.get("passed") else 1


if __name__ == "__main__":
    sys.exit(main())
