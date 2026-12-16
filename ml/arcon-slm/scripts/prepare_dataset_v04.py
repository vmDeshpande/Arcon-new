"""Deterministic v0.4 curated -> converted dataset converter (no training).

Reads the untouched curated package at datasets/v0.4/curated/ (flat
<split>.jsonl + manifest.json, sha256sums.txt) and writes the layout the
verified v0.3 training script consumes:

    datasets/v0.4/converted/
        manifest.json
        train/train.jsonl
        validation/validation.jsonl
        test/test.jsonl

Conversion rules (deterministic; original order preserved; messages copied
verbatim):
  * output records contain only {"id", "messages"} - governance metadata is
    stripped entirely and never reaches model input (arcon_format serializes
    messages only, per scripts/arcon_format.py);
  * multi-turn records (>2 messages) are EXCLUDED, because the verified
    v0.3 serialization contract encodes exactly one user/assistant pair
    (train_v03.load_split reads messages[0]/messages[1]; converting a
    multi-turn record would silently drop later turns);
  * records whose first user prompt exactly matches a v0.2/v0.3 held-out
    test prompt are EXCLUDED from train/validation (held-out independence);
  * every exclusion is listed in the converted manifest with its reason.

The converter refuses to run if curated file hashes do not match
sha256sums.txt. It never modifies the curated sources. With
--check-tokenizer it also encodes every converted record through the
verified arcon_format contract and fails unless all terminate with
<|im_end|> (151645) within max_len.
"""
import argparse
import hashlib
import json
import re
import sys
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
CURATED = ROOT / "datasets" / "v0.4" / "curated"
CONVERTED = ROOT / "datasets" / "v0.4" / "converted"
HELDOUT_TESTS = [
    ROOT / "datasets" / "v0.3" / "test" / "test.jsonl",
    ROOT / "datasets" / "test" / "test.jsonl",
]
SPLITS = ("train", "validation", "test")


def sha256_text(text: str) -> str:
    return hashlib.sha256(text.replace("\r\n", "\n").encode("utf-8")).hexdigest()


def norm_prompt(text: str) -> str:
    return re.sub(r"\s+", " ", text.strip().lower())


def verify_curated_hashes(curated: Path) -> dict:
    sums = {}
    for line in (curated / "sha256sums.txt").read_text(encoding="utf-8").splitlines():
        parts = line.strip().split()
        if len(parts) >= 2:
            sums[Path(parts[-1]).name] = parts[0].lower()
    hashes = {}
    for split in SPLITS:
        name = f"{split}.jsonl"
        actual = hashlib.sha256((curated / name).read_bytes()).hexdigest()
        if sums.get(name) != actual:
            raise SystemExit(f"curated hash mismatch for {name}: expected {sums.get(name)}, got {actual}; refusing to convert")
        hashes[name] = actual
    return hashes


def heldout_prompts() -> dict:
    out = {}
    for path in HELDOUT_TESTS:
        for line in path.read_text(encoding="utf-8").splitlines():
            if line.strip():
                r = json.loads(line)
                out[norm_prompt(r["messages"][0]["content"])] = (str(path.relative_to(ROOT)), r["id"])
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--check-tokenizer", action="store_true", help="encode all converted records via arcon_format and verify termination/length")
    ap.add_argument("--curated", type=Path, default=CURATED, help="curated source directory (default: v0.4 curated)")
    ap.add_argument("--converted", type=Path, default=CONVERTED, help="converted output directory (default: v0.4 converted)")
    ap.add_argument("--dataset-version", default="0.4.0-seed1-converted1", help="converted dataset_version recorded in the output manifest")
    args = ap.parse_args()
    curated_dir = args.curated.resolve()
    converted_dir = args.converted.resolve()

    curated_hashes = verify_curated_hashes(curated_dir)
    curated_manifest = json.loads((curated_dir / "manifest.json").read_text(encoding="utf-8"))
    curated_counts = curated_manifest.get("counts", {})
    heldout = heldout_prompts()
    excluded = []
    converted_counts = {}
    converted_categories = {}
    file_hashes = {}

    for split in SPLITS:
        rows = [json.loads(l) for l in (curated_dir / f"{split}.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()]
        kept = []
        cats = Counter()
        for r in rows:
            msgs = r["messages"]
            if len(msgs) != 2 or msgs[0]["role"] != "user" or msgs[1]["role"] != "assistant":
                excluded.append({"id": r["id"], "split": split, "reason": f"multi-turn record ({len(msgs)} messages); verified serialization contract encodes exactly one user/assistant pair; later turns would be silently dropped"})
                continue
            if split in ("train", "validation"):
                hit = heldout.get(norm_prompt(msgs[0]["content"]))
                if hit:
                    excluded.append({"id": r["id"], "split": split, "reason": f"first user prompt exactly matches held-out evaluation prompt {hit[1]} in {hit[0]}; held-out prompts must stay out of training/validation"})
                    continue
            kept.append({"id": r["id"], "messages": [{"role": m["role"], "content": m["content"]} for m in msgs]})
            cats[r["metadata"]["category"]] += 1
        out_dir = converted_dir / split
        out_dir.mkdir(parents=True, exist_ok=True)
        text = "".join(json.dumps(r, ensure_ascii=False, sort_keys=True) + "\n" for r in kept)
        (out_dir / f"{split}.jsonl").write_text(text, encoding="utf-8", newline="\n")
        converted_counts[split] = len(kept)
        converted_categories[split] = dict(sorted(cats.items()))
        file_hashes[f"{split}.jsonl"] = sha256_text(text)
        print(f"{split}: kept {len(kept)}/{len(rows)}")

    manifest = {
        "dataset_version": args.dataset_version,
        "created": "2026-12-16",
        "source": {
            "curated_dir": "ml/arcon-slm/" + curated_dir.relative_to(ROOT).as_posix(),
            "curated_file_sha256": curated_hashes,
            "curated_manifest_counts": curated_counts,
            "note": "Curated sources are unmodified. Conversion strips governance metadata (records carry only id+messages), preserves order and message text verbatim, and applies the verified arcon_format single-pair contract.",
        },
        "generation": "deterministic conversion by scripts/prepare_dataset_v04.py; no new, rewritten or paraphrased examples",
        "total_examples": sum(converted_counts.values()),
        "splits": converted_counts,
        "categories": converted_categories,
        "file_sha256": file_hashes,
        "excluded": excluded,
        "split_policy": "curated split assignments preserved exactly; validation/test never merged into training; exclusions above are documented, not silent",
        "reviewed_count": 0,
        "notes": [
            "Record categories/reasons live in the curated package and in this manifest's aggregates; converted records intentionally carry no governance metadata.",
            "Exclusion of multi-turn and held-out-overlap records requires project-owner decision before any future re-inclusion.",
            "v0.2 and v0.3 datasets/adapters are untouched by this conversion.",
        ],
    }
    (converted_dir / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
    print(f"total converted: {manifest['total_examples']}; excluded: {len(excluded)}")
    for e in excluded:
        print(f"  EXCLUDED {e['id']} ({e['split']}): {e['reason']}")

    if args.check_tokenizer:
        sys.path.insert(0, str(HERE))
        from arcon_format import encode_example  # noqa: E402
        from transformers import AutoTokenizer  # noqa: E402
        snap = r"C:\Users\VEDANT\.cache\huggingface\hub\models--Qwen--Qwen3-1.7B-Base\snapshots\ea980cb0a6c2ae4b936e82123acc929f1cec04c1"
        tok = AutoTokenizer.from_pretrained(snap, use_fast=True)
        checked = 0
        max_len = 0
        for split in SPLITS:
            for line in (converted_dir / split / f"{split}.jsonl").read_text(encoding="utf-8").splitlines():
                if not line.strip():
                    continue
                r = json.loads(line)
                enc = encode_example(tok, r["messages"][0]["content"], r["messages"][1]["content"], max_len=1024)
                assert enc["input_ids"][-1] == 151645 and enc["labels"][-1] == 151645, r["id"]
                max_len = max(max_len, len(enc["input_ids"]))
                checked += 1
        print(f"tokenizer check: {checked} records encoded, max_len={max_len} tokens (limit 1024), all terminate with <|im_end|> supervised")


if __name__ == "__main__":
    main()
