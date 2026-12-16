"""Controlled base vs v0.2 vs v0.3 evaluation on the v0.3 test split.

Identical prompts, serialization (arcon_format), greedy decoding and
max_new_tokens for every candidate; only the adapter differs. Records raw
outputs, termination, repetition, JSON/grounding/eligibility checks and
exact-match for constrained categories. Model-quality failures (wrong but
recorded outputs) are distinguished from infrastructure failures.

Usage:
  python evaluate_models.py --candidate v03 --adapter <path> --out eval_v03.json
  python evaluate_models.py --candidate base --out eval_base_v03.json
"""
import argparse
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from arcon_format import encode_prompt  # noqa: E402
from diagnose_generation import repetition_ratio  # noqa: E402

BASE_REVISION = "ea980cb0a6c2ae4b936e82123acc929f1cec04c1"
BASE_PATH = rf"C:\Users\VEDANT\.cache\huggingface\hub\models--Qwen--Qwen3-1.7B-Base\snapshots\{BASE_REVISION}"
IM_END_ID, EOS_ID = 151645, 151643
REAL = {"focus_attention", "retrieve_memory", "investigate_relationship",
        "investigate_uncertainty", "gather_evidence", "propose_subgoal", "await_evidence"}
FIELDS = {"schemaVersion", "observation_summary", "proposed_intention", "supporting_evidence_ids",
          "missing_information", "abstain", "rationale"}


def proposal_checks(ref_answer, raw):
    out = {"json_parse": False, "grounded": False, "intention": None, "intention_match": False, "abstain_match": False}
    try:
        ans = json.loads(raw)
    except Exception:
        try:
            ans = json.loads(raw[raw.index("{"):raw.rindex("}") + 1])
            out["extracted"] = True
        except Exception:
            return out
    out["json_parse"] = True
    out["intention"] = ans.get("proposed_intention")
    out["intention_match"] = ans.get("proposed_intention") == ref_answer.get("proposed_intention")
    out["abstain_match"] = ans.get("abstain") == ref_answer.get("abstain")
    fields_ok = set(ans.keys()) == FIELDS and ans.get("schemaVersion") == 1
    known = ans.get("proposed_intention") in REAL or ans.get("proposed_intention") == "abstain"
    abstain_ok = ans.get("abstain") == (ans.get("proposed_intention") == "abstain")
    cited = ans.get("supporting_evidence_ids")
    cited_ok = isinstance(cited, list) and len(cited) <= 2 and len(set(cited)) == len(cited)
    out["grounded"] = bool(fields_ok and known and abstain_ok and cited_ok)
    out["fields_ok"] = bool(fields_ok)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--candidate", choices=["base", "v02", "v03", "v04"], required=True)
    ap.add_argument("--adapter", default=None, help="adapter path (required for v03/v04; default v0.2 path for v02)")
    ap.add_argument("--test", default=r"C:\Projects\Arcon-new\ml\arcon-slm\datasets\v0.3\test\test.jsonl")
    ap.add_argument("--out", required=True)
    ap.add_argument("--max-new-tokens", type=int, default=256)
    args = ap.parse_args()
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    import torch
    from peft import PeftModel
    from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig

    adapter = None
    if args.candidate == "v02":
        adapter = args.adapter or r"C:\Projects\Arcon-new\ml\arcon-slm\outputs\arcon-identity-pilot"
    elif args.candidate in ("v03", "v04"):
        if not args.adapter:
            raise SystemExit(f"--adapter required for {args.candidate}")
        adapter = args.adapter

    tok = AutoTokenizer.from_pretrained(BASE_PATH, use_fast=True)
    bnb = BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type="nf4",
                             bnb_4bit_compute_dtype=torch.float16, bnb_4bit_use_double_quant=True)
    t0 = time.time()
    model = AutoModelForCausalLM.from_pretrained(BASE_PATH, quantization_config=bnb,
                                                 device_map="auto", use_kernels=False)
    if adapter:
        model = PeftModel.from_pretrained(model, adapter)
    model.eval()
    load_s = round(time.time() - t0, 1)
    vram_mb = round(torch.cuda.memory_allocated() / 1e6, 1) if torch.cuda.is_available() else None

    rows = [json.loads(l) for l in Path(args.test).read_text(encoding="utf-8").splitlines() if l.strip()]
    results = []
    for e in rows:
        user = e["messages"][0]["content"]
        ref = e["messages"][1]["content"]
        inputs = encode_prompt(tok, user).to(model.device)
        prompt_tokens = int(inputs["input_ids"].shape[1])
        t1 = time.time()
        with torch.no_grad():
            out = model.generate(**inputs, max_new_tokens=args.max_new_tokens, do_sample=False,
                                 eos_token_id=[IM_END_ID, EOS_ID], pad_token_id=EOS_ID)
        new_ids = out[0][prompt_tokens:].tolist()
        text = tok.decode(new_ids, skip_special_tokens=True).strip()
        terminated = bool(new_ids) and new_ids[-1] in (IM_END_ID, EOS_ID)
        rec = {"id": e["id"], "category": e.get("category"), "subcategory": e.get("subcategory"),
               "prompt_tokens": prompt_tokens, "output_tokens": len(new_ids),
               "terminated": terminated, "repetition_4gram": repetition_ratio(new_ids),
               "latency_s": round(time.time() - t1, 2), "output": text, "reference": ref}
        if e.get("category") == "eligible_ineligible_proposal":
            rec["checks"] = proposal_checks(json.loads(ref), text)
        elif e.get("category") == "structured_output" and e.get("subcategory") == "compact_two_refs":
            rec["checks"] = proposal_checks(json.loads(ref), text)
        else:
            rec["checks"] = {"exact_match": text == ref.strip()}
            if ref.strip().startswith(("{", "[")):
                try:
                    json.loads(text)
                    rec["checks"]["json_parse"] = True
                except Exception:
                    rec["checks"]["json_parse"] = False
        results.append(rec)
        print(f"[{args.candidate}] {e['id']} term={terminated} tok={len(new_ids)} checks={rec['checks']}", flush=True)

    payload = {"candidate": args.candidate, "adapter": adapter, "base_revision": BASE_REVISION,
               "test_file": args.test, "decoding": {"do_sample": False, "max_new_tokens": args.max_new_tokens},
               "load_s": load_s, "vram_mb": vram_mb, "n": len(results), "results": results}
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    Path(args.out).write_text(json.dumps(payload, indent=2), encoding="utf-8")
    print(f"wrote {args.out}")


if __name__ == "__main__":
    main()
