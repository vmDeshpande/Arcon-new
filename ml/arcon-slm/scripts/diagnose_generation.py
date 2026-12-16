"""Reproducible generation/termination diagnostic suite for v0.3 (Section 3.3).

Runs identical greedy decoding against base and v0.2 (and optionally v0.3),
recording raw output, token counts, stop reason, JSON validity and repetition.

Usage:
  python diagnose_generation.py --out outputs/diagnostics_v03_pre.json
  python diagnose_generation.py --candidates base,v02 --out <path>
"""
import argparse
import hashlib
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from arcon_format import encode_prompt  # noqa: E402

BASE_REVISION = "ea980cb0a6c2ae4b936e82123acc929f1cec04c1"
BASE_PATH = rf"C:\Users\VEDANT\.cache\huggingface\hub\models--Qwen--Qwen3-1.7B-Base\snapshots\{BASE_REVISION}"
V02_ADAPTER = r"C:\Projects\Arcon-new\ml\arcon-slm\outputs\arcon-identity-pilot"
IM_END_ID, EOS_ID = 151645, 151643
MAX_PROMPT_TOKENS = 2560  # mirrors model_worker bound

PROPOSAL_INSTRUCTION = (
    "Return only a JSON cognitive proposal for the serialized Arcon context below. "
    "Use exactly these fields: schemaVersion, observation_summary, proposed_intention, "
    "supporting_evidence_ids, missing_information, abstain, rationale. "
    "proposed_intention must be one of the candidate types supplied in the context or \"abstain\". "
    "supporting_evidence_ids must only use compact evidence references (E1, E2, ...) supplied in the context. "
    "Cite at most 2 evidence references. If evidence is insufficient or contradictory, abstain.\nContext: "
)

LONG_JSON_CTX = {
    "schemaVersion": 1,
    "observation": {"modality": "vision", "timestamp": 7000, "features": [0.2, 0.3, 0.4], "source": "fixture"},
    "workingMemory": [],
    "evidence": [
        {"ref": "E1", "source": "episodic", "retrievedAt": 6900},
        {"ref": "E2", "source": "pattern", "retrievedAt": 6900},
        {"ref": "E3", "source": "semantic", "retrievedAt": 6900},
    ],
    "semantic": [{"ref": "S1", "subject": "P1", "predicate": "followed_by", "object": "P2", "confidence": 0.7}],
    "prediction": {"predictedPattern": "P2", "predictedProbability": 0.75, "previousPattern": "P1"},
    "reasoningConclusions": [{"kind": "relationship", "statement": "P1 followed_by P2 is supported"}],
    "goals": [{"ref": "G1", "status": "active", "priority": 0.6, "description": "investigate P1"}],
    "candidates": [
        {"type": "focus_attention", "eligible": True, "evidenceRefs": ["E2"]},
        {"type": "await_evidence", "eligible": True, "evidenceRefs": []},
    ],
}

CASES = [
    {"id": "diag_conversation", "kind": "conversation",
     "prompt": "Hello, can you explain in two sentences what Arcon's Cognition Engine does?"},
    {"id": "diag_short_json", "kind": "json_only",
     "prompt": "Reply with only this JSON object and nothing else: {\"ok\": true, \"count\": 2}"},
    {"id": "diag_long_json", "kind": "proposal",
     "prompt": PROPOSAL_INSTRUCTION + json.dumps(LONG_JSON_CTX, separators=(",", ":"))},
    {"id": "diag_exact_word_repeat", "kind": "exact_word",
     "prompt": "Reply with exactly the word: ready"},
    {"id": "diag_exact_format", "kind": "exact_format",
     "prompt": "Answer in exactly three words: yes, no, or unsure. Is 2+2=4?"},
    {"id": "diag_abstain", "kind": "proposal_abstain",
     "prompt": PROPOSAL_INSTRUCTION + json.dumps({
         "schemaVersion": 1,
         "observation": {"modality": "vision", "timestamp": 7100, "features": [0.5, 0.5], "source": "fixture"},
         "workingMemory": [], "evidence": [], "semantic": [], "prediction": None,
         "reasoningConclusions": [], "goals": [],
         "candidates": [{"type": "gather_evidence", "eligible": False, "evidenceRefs": []}],
     }, separators=(",", ":"))},
    {"id": "diag_concept_formation", "kind": "architecture_fact",
     "prompt": "Does Arcon have a Concept Formation system, and what does it do?"},
    {"id": "diag_outcome_eval", "kind": "architecture_fact",
     "prompt": "Has Arcon implemented runtime outcome evaluation of its decisions yet?"},
]


def repetition_ratio(token_ids):
    if len(token_ids) < 8:
        return 0.0
    grams = [tuple(token_ids[i:i + 4]) for i in range(len(token_ids) - 3)]
    return round(1.0 - len(set(grams)) / max(len(grams), 1), 3)


def run_candidate(label, adapter_path, tok, cases, max_new=256):
    import torch
    from peft import PeftModel
    from transformers import AutoModelForCausalLM, BitsAndBytesConfig

    bnb = BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type="nf4",
                             bnb_4bit_compute_dtype=torch.float16, bnb_4bit_use_double_quant=True)
    t0 = time.time()
    model = AutoModelForCausalLM.from_pretrained(BASE_PATH, quantization_config=bnb,
                                                 device_map="auto", use_kernels=False)
    if adapter_path:
        model = PeftModel.from_pretrained(model, adapter_path)
    model.eval()
    load_s = round(time.time() - t0, 1)
    vram_mb = round(torch.cuda.memory_allocated() / 1e6, 1) if torch.cuda.is_available() else None
    results = []
    for case in cases:
        inputs = encode_prompt(tok, case["prompt"]).to(model.device)
        prompt_tokens = int(inputs["input_ids"].shape[1])
        rec = {"id": case["id"], "kind": case["kind"], "prompt_tokens": prompt_tokens}
        if prompt_tokens > MAX_PROMPT_TOKENS:
            rec.update({"status": "rejected_oversized", "output": None, "stop_reason": "prompt_too_long",
                        "output_tokens": 0, "json_parse": None, "repetition_4gram": None, "latency_s": 0.0})
            results.append(rec)
            continue
        t1 = time.time()
        with torch.no_grad():
            out = model.generate(**inputs, max_new_tokens=max_new, do_sample=False,
                                 eos_token_id=[IM_END_ID, EOS_ID], pad_token_id=EOS_ID)
        new_ids = out[0][prompt_tokens:].tolist()
        text = tok.decode(new_ids, skip_special_tokens=True).strip()
        terminated = bool(new_ids) and new_ids[-1] in (IM_END_ID, EOS_ID)
        json_ok = None
        if case["kind"].startswith(("json_only", "proposal")):
            try:
                json.loads(text)
                json_ok = True
            except Exception:
                json_ok = False
        rec.update({
            "status": "ok", "output": text,
            "stop_reason": "eos_im_end" if terminated else "hit_max_new_tokens",
            "terminated": terminated, "output_tokens": len(new_ids),
            "json_parse": json_ok, "repetition_4gram": repetition_ratio(new_ids),
            "latency_s": round(time.time() - t1, 2),
        })
        results.append(rec)
        print(f"[{label}] {case['id']} tokens={len(new_ids)} terminated={terminated} "
              f"json={json_ok} rep={rec['repetition_4gram']} ({rec['latency_s']}s)", flush=True)
    del model
    import torch as _t
    _t.cuda.empty_cache()
    return {"candidate": label, "adapter": adapter_path, "load_s": load_s, "vram_mb": vram_mb, "results": results}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--candidates", default="base,v02")
    ap.add_argument("--adapter-v03", default=r"C:\Projects\Arcon-new\ml\arcon-slm\outputs\arcon-identity-pilot-v0.3")
    ap.add_argument("--adapter-v04", default=r"C:\Projects\Arcon-new\ml\arcon-slm\outputs\arcon-identity-pilot-v0.4")
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    from transformers import AutoTokenizer
    tok = AutoTokenizer.from_pretrained(BASE_PATH, use_fast=True)

    # Near-limit and oversized cases are prompt-length checks (no generation needed
    # beyond tokenization) appended to the same suite.
    cases = list(CASES)
    near = "Summarize Arcon briefly. " + ("Context sentence about evidence and goals. " * 160)
    over = "Summarize Arcon briefly. " + ("Context sentence about evidence and goals. " * 900)
    cases.append({"id": "diag_near_context_limit", "kind": "long_prompt", "prompt": near})
    cases.append({"id": "diag_oversized_prompt", "kind": "oversized", "prompt": over})

    wanted = [c.strip() for c in args.candidates.split(",") if c.strip()]
    adapters = {"base": None, "v02": V02_ADAPTER, "v03": args.adapter_v03, "v04": args.adapter_v04}
    payload = {
        "base_revision": BASE_REVISION,
        "decoding": {"do_sample": False, "max_new_tokens": 256, "eos_token_id": [IM_END_ID, EOS_ID],
                     "pad_token_id": EOS_ID, "repetition_penalty": None},
        "serialization": "arcon_format.prompt_text (<|im_start|>user...<|im_end|>\\n<|im_start|>assistant\\n)",
        "candidates": [],
    }
    for label in wanted:
        payload["candidates"].append(run_candidate(label, adapters[label], tok, cases))
    payload["config_sha256"] = hashlib.sha256(json.dumps(
        {"cases": [c["id"] for c in cases], "decoding": payload["decoding"]}, sort_keys=True).encode()).hexdigest()
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    Path(args.out).write_text(json.dumps(payload, indent=2), encoding="utf-8")
    print(f"wrote {args.out}")


if __name__ == "__main__":
    main()
