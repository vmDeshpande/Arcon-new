"""Reload-smoke test: load adapter on pinned base, one deterministic generation."""
import argparse
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from arcon_format import encode_prompt  # noqa: E402

BASE_REVISION = "ea980cb0a6c2ae4b936e82123acc929f1cec04c1"
BASE_PATH = rf"C:\Users\VEDANT\.cache\huggingface\hub\models--Qwen--Qwen3-1.7B-Base\snapshots\{BASE_REVISION}"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--adapter", required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    import torch
    from peft import PeftModel
    from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig
    tok = AutoTokenizer.from_pretrained(BASE_PATH, use_fast=True)
    bnb = BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type="nf4",
                             bnb_4bit_compute_dtype=torch.float16, bnb_4bit_use_double_quant=True)
    t0 = time.time()
    model = AutoModelForCausalLM.from_pretrained(BASE_PATH, quantization_config=bnb,
                                                 device_map="auto", use_kernels=False)
    model = PeftModel.from_pretrained(model, args.adapter)
    model.eval()
    load_s = round(time.time() - t0, 1)
    inputs = encode_prompt(tok, "Reply with exactly the word: ready").to(model.device)
    with torch.no_grad():
        out = model.generate(**inputs, max_new_tokens=32, do_sample=False,
                             eos_token_id=[151645, 151643], pad_token_id=151643)
    new_ids = out[0][inputs["input_ids"].shape[1]:].tolist()
    text = tok.decode(new_ids, skip_special_tokens=True).strip()
    payload = {"adapter": args.adapter, "base_revision": BASE_REVISION, "load_s": load_s,
               "vram_mb": round(torch.cuda.memory_allocated() / 1e6, 1) if torch.cuda.is_available() else None,
               "output": text, "output_tokens": len(new_ids),
               "terminated": bool(new_ids) and new_ids[-1] in (151645, 151643)}
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    Path(args.out).write_text(json.dumps(payload, indent=2), encoding="utf-8")
    print(json.dumps(payload, indent=2))
    # Exit 0 iff the adapter LOADED and generated on the pinned base.
    # Termination/quality are model-quality measurements recorded in the
    # payload and judged by the controlled evaluation stage (Sections 16-17),
    # not by conflating them with infrastructure reload failure.
    return 0


if __name__ == "__main__":
    sys.exit(main())
