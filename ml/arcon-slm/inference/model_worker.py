"""Persistent NDJSON model-inference worker (protocol v1, same envelope as
python/arcon_engine/runtime/worker.py but isolated to LLM inference).

Stdout carries ONLY protocol JSON lines. All diagnostics go to stderr.
Model/adapter are selected by env (ARCON_BASE_PATH, ARCON_ADAPTER_PATH) or
the initialize payload. The model is loaded once and stays resident.

Run:  ml\\arcon-slm\\.venv\\Scripts\\python.exe ml\\arcon-slm\\inference\\model_worker.py
"""
from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
from arcon_format import encode_prompt  # noqa: E402

PROTOCOL_VERSION = 1
BASE_REVISION = "ea980cb0a6c2ae4b936e82123acc929f1cec04c1"
DEFAULT_BASE = rf"C:\Users\VEDANT\.cache\huggingface\hub\models--Qwen--Qwen3-1.7B-Base\snapshots\{BASE_REVISION}"
IM_END_ID = 151645
EOS_ID = 151643

PROPOSAL_INSTRUCTION = (
    "Return only a JSON cognitive proposal for the serialized Arcon context below. "
    "Use exactly these fields: schemaVersion, observation_summary, proposed_intention, "
    "supporting_evidence_ids, missing_information, abstain, rationale. "
    "proposed_intention must be one of the candidate types supplied in the context or \"abstain\". "
    "supporting_evidence_ids must only use compact evidence references (E1, E2, ...) supplied in the context. "
    "Cite at most 2 evidence references. If evidence is insufficient or contradictory, abstain.\nContext: "
)

_state = {"tok": None, "model": None, "adapter": None, "loaded_at": None}


def log(*args):
    print("[model_worker]", *args, file=sys.stderr, flush=True)


def respond(request_id, msg_type, success, payload=None, error=None):
    sys.stdout.write(json.dumps({
        "protocolVersion": PROTOCOL_VERSION,
        "requestId": request_id,
        "type": msg_type,
        "timestamp": int(time.time() * 1000),
        "success": success,
        "payload": payload,
        "error": error,
    }) + "\n")
    sys.stdout.flush()


def load_model(adapter_path):
    import torch
    from peft import PeftModel
    from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig

    base = os.environ.get("ARCON_BASE_PATH", DEFAULT_BASE)
    if not Path(base).is_dir():
        raise RuntimeError(f"base model path not found: {base}")
    t0 = time.time()
    tok = AutoTokenizer.from_pretrained(base, use_fast=True)
    bnb = BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type="nf4",
                             bnb_4bit_compute_dtype=torch.float16, bnb_4bit_use_double_quant=True)
    model = AutoModelForCausalLM.from_pretrained(base, quantization_config=bnb,
                                                  device_map="auto", use_kernels=False)
    adapter_loaded = None
    if adapter_path:
        if not Path(adapter_path).is_dir():
            raise RuntimeError(f"adapter path not found: {adapter_path}")
        model = PeftModel.from_pretrained(model, adapter_path)
        adapter_loaded = str(adapter_path)
    model.eval()
    _state.update(tok=tok, model=model, adapter=adapter_loaded, loaded_at=int(time.time() * 1000))
    vram = round(torch.cuda.memory_allocated() / 1e6, 1) if torch.cuda.is_available() else 0.0
    log(f"loaded base={base} adapter={adapter_loaded} in {time.time() - t0:.1f}s vramMB={vram}")
    return {"status": "initialized", "adapterLoaded": adapter_loaded, "loadMs": int((time.time() - t0) * 1000), "vramMb": vram}


def generate(user_text, max_new_tokens):
    import torch

    tok, model = _state["tok"], _state["model"]
    inputs = encode_prompt(tok, user_text).to(model.device)
    if inputs["input_ids"].shape[1] > 2560:
        raise RuntimeError(f"prompt too long: {inputs['input_ids'].shape[1]} tokens (max 2560)")
    t0 = time.time()
    with torch.no_grad():
        out = model.generate(**inputs, max_new_tokens=max_new_tokens, do_sample=False,
                             eos_token_id=[IM_END_ID, EOS_ID], pad_token_id=EOS_ID)
    new_ids = out[0][inputs["input_ids"].shape[1]:]
    text = tok.decode(new_ids, skip_special_tokens=True).strip()
    prompt_tokens = int(inputs["input_ids"].shape[1])
    output_tokens = int(new_ids.shape[0])
    return text, int((time.time() - t0) * 1000), prompt_tokens, output_tokens


def handle(req):
    req_id = str(req.get("requestId", ""))
    msg_type = str(req.get("type", ""))
    payload = req.get("payload") or {}
    if req.get("protocolVersion") != PROTOCOL_VERSION:
        respond(req_id, msg_type or "error", False, None, f"unsupported protocolVersion: {req.get('protocolVersion')}")
        return True
    try:
        if msg_type == "initialize":
            if _state["model"] is None:
                adapter = payload.get("adapterPath") or os.environ.get("ARCON_ADAPTER_PATH") or None
                respond(req_id, msg_type, True, load_model(adapter))
            else:
                respond(req_id, msg_type, True, {"status": "already_initialized", "adapterLoaded": _state["adapter"]})
        elif msg_type == "health_check":
            respond(req_id, msg_type, True, {"status": "ok" if _state["model"] is not None else "not_loaded"})
        elif msg_type == "propose":
            if _state["model"] is None:
                respond(req_id, msg_type, False, None, "model not loaded; send initialize first")
                return True
            ctx = payload.get("context")
            if not isinstance(ctx, dict) or ctx.get("schemaVersion") != 1:
                respond(req_id, msg_type, False, None, "context must be an object with schemaVersion 1")
                return True
            max_new = payload.get("maxNewTokens", 256)
            if not isinstance(max_new, int) or not (1 <= max_new <= 512):
                respond(req_id, msg_type, False, None, "maxNewTokens must be an int in [1, 512]")
                return True
            user = PROPOSAL_INSTRUCTION + json.dumps(ctx, separators=(",", ":"))
            text, latency, prompt_tokens, output_tokens = generate(user, max_new)
            respond(req_id, msg_type, True, {
                "text": text,
                "latencyMs": latency,
                "promptTokens": prompt_tokens,
                "outputTokens": output_tokens,
            })
        elif msg_type == "chat":
            if _state["model"] is None:
                respond(req_id, msg_type, False, None, "model not loaded; send initialize first")
                return True
            prompt = payload.get("prompt")
            if not isinstance(prompt, str) or not prompt:
                respond(req_id, msg_type, False, None, "prompt must be a non-empty string")
                return True
            max_new = payload.get("maxNewTokens", 256)
            if not isinstance(max_new, int) or not (1 <= max_new <= 512):
                respond(req_id, msg_type, False, None, "maxNewTokens must be an int in [1, 512]")
                return True
            text, latency, prompt_tokens, output_tokens = generate(prompt, max_new)
            # Detect likely truncation: output_tokens == max_new_tokens means
            # the generation cap was reached (incomplete unless the last token
            # is a terminator, which we cannot see after skip_special_tokens).
            finish_reason = "hit_max_new_tokens" if output_tokens >= max_new else "stop"
            respond(req_id, msg_type, True, {
                "text": text,
                "latencyMs": latency,
                "promptTokens": prompt_tokens,
                "outputTokens": output_tokens,
                "finishReason": finish_reason,
            })
        elif msg_type == "shutdown":
            respond(req_id, msg_type, True, {"status": "shutting_down"})
            return False
        else:
            respond(req_id, msg_type or "unknown", False, None, f"unsupported message type: {msg_type}")
    except Exception as exc:  # keep worker alive; report per-request error
        log("error handling", msg_type, repr(exc))
        respond(req_id, msg_type or "unknown", False, None, f"{type(exc).__name__}: {exc}")
    return True


def main():
    log("starting (protocol v1); waiting for initialize on stdin")
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except json.JSONDecodeError as exc:
            respond("", "error", False, None, f"malformed JSON: {exc}")
            continue
        if not handle(req):
            break
    log("stdin EOF or shutdown; exiting")


if __name__ == "__main__":
    main()
