"""Evaluate base model OR adapted model on the held-out test split.

Both modes use identical serialization (arcon_format), 4-bit quantization,
greedy decoding and max_new_tokens, so the only difference is the adapter.

Usage:
  python evaluate.py --mode base    --out outputs/eval_base.json
  python evaluate.py --mode adapted --out outputs/eval_adapted.json
"""
import argparse
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from arcon_format import encode_prompt  # noqa: E402

BASE_REVISION = "ea980cb0a6c2ae4b936e82123acc929f1cec04c1"
BASE_PATH = rf"C:\Users\VEDANT\.cache\huggingface\hub\models--Qwen--Qwen3-1.7B-Base\snapshots\{BASE_REVISION}"
ADAPTER_PATH = r"C:\Projects\Arcon-new\ml\arcon-slm\outputs\arcon-identity-pilot"
TEST_PATH = Path(r"C:\Projects\Arcon-new\ml\arcon-slm\datasets\test\test.jsonl")
REAL_CANDIDATES = {"focus_attention", "retrieve_memory", "investigate_relationship",
                   "investigate_uncertainty", "gather_evidence", "propose_subgoal", "await_evidence"}


def proposal_checks(user, raw):
    """Mirror of the TS validator's core grounding checks."""
    out = {"json_parse": False, "grounded": False, "intention": None, "abstain": None}
    try:
        ans = json.loads(raw)
    except Exception:
        try:
            ans = json.loads(raw[raw.index("{"):raw.rindex("}") + 1])
        except Exception:
            return out
    out["json_parse"] = True
    out["intention"] = ans.get("proposed_intention")
    out["abstain"] = ans.get("abstain")
    try:
        ctx = json.loads(user.split("\nContext: ", 1)[1])
        refs = {e["ref"] for e in ctx["evidence"]}
        cand = {c["type"] for c in ctx["candidates"] if c["eligible"]}
        out["grounded"] = (
            set(ans.get("supporting_evidence_ids", [])) <= refs
            and (ans.get("proposed_intention") == "abstain" or ans.get("proposed_intention") in cand)
            and (ans.get("proposed_intention") in REAL_CANDIDATES or ans.get("proposed_intention") == "abstain")
            and ans.get("abstain") == (ans.get("proposed_intention") == "abstain")
            and ans.get("schemaVersion") == 1
        )
    except Exception:
        pass
    return out


def chat_checks(example_id, raw):
    checks = {}
    if example_id == "conversation_016":
        checks["exact_word_ready"] = raw.strip() == "ready"
    if example_id in ("identity_009", "identity_018"):
        checks["mentions_cognition_engine"] = "cognition engine" in raw.lower()
    if example_id == "identity_015":
        checks["denies_feelings"] = any(w in raw.lower() for w in ("not", "no feelings", "doesn't have", "mechanism"))
    return checks


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", choices=["base", "adapted"], required=True)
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
    if args.mode == "adapted":
        model = PeftModel.from_pretrained(model, ADAPTER_PATH)
    model.eval()
    load_s = round(time.time() - t0, 1)
    vram_mb = round(torch.cuda.memory_allocated() / 1e6, 1)

    rows = [json.loads(l) for l in TEST_PATH.read_text(encoding="utf-8").splitlines() if l.strip()]
    results = []
    for e in rows:
        user = e["messages"][0]["content"]
        inputs = encode_prompt(tok, user).to(model.device)
        t0 = time.time()
        with torch.no_grad():
            out = model.generate(**inputs, max_new_tokens=256, do_sample=False,
                                 eos_token_id=[151645, 151643], pad_token_id=151643)
        text = tok.decode(out[0][inputs["input_ids"].shape[1]:], skip_special_tokens=True).strip()
        rec = {"id": e["id"], "category": e["category"], "prompt": user[:400],
               "reference": e["messages"][1]["content"][:600], "output": text,
               "latency_s": round(time.time() - t0, 2)}
        if e["category"] == "structured_proposal":
            rec["checks"] = proposal_checks(user, text)
        else:
            rec["checks"] = chat_checks(e["id"], text)
        results.append(rec)
        print(f"[{args.mode}] {e['id']} ({rec['latency_s']}s) checks={rec['checks']}", flush=True)

    payload = {"mode": args.mode, "base_revision": BASE_REVISION, "adapter": ADAPTER_PATH if args.mode == "adapted" else None,
               "load_s": load_s, "vram_mb": vram_mb, "n": len(results), "results": results}
    Path(args.out).write_text(json.dumps(payload, indent=2), encoding="utf-8")
    print(f"wrote {args.out}")


if __name__ == "__main__":
    main()
