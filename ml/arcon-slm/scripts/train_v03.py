"""Train Arcon v0.3 adapter candidate (QLoRA) with full resumable checkpoints.

Controlled change vs v0.2 pilot: learning rate is a CLI parameter
(Candidate A: 1e-4; Candidate B: 5e-5). Everything else (r=8/alpha=16,
seven target modules, seed 42, 3 epochs, batch 1 x grad-accum 4, fp16,
prompt-masked labels via arcon_format) matches the proven pilot config.

Full checkpoints every 5 steps (save_only_model=False) preserve optimizer,
scheduler, RNG and Trainer state. A stop sentinel file
(<output>/STOP_REQUESTED by default) triggers a graceful stop at the next
optimizer-step boundary followed by an explicit full checkpoint save.
Resume (--resume <checkpoint_dir>) verifies dataset/config hashes against
<output>/run_config.json before continuing; loading adapter weights into a
fresh optimizer is never treated as resume.

Usage:
  python train_v03.py --output-dir outputs/arcon-identity-pilot-v0.3 --lr 1e-4
  python train_v03.py --output-dir ... --lr 1e-4 --resume <checkpoint_dir>
"""
import argparse
import hashlib
import json
import math
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from arcon_format import MAX_LEN, encode_example  # noqa: E402
from validate_checkpoint import validate_dir, write_manifest  # noqa: E402

BASE_REVISION = "ea980cb0a6c2ae4b936e82123acc929f1cec04c1"
BASE_PATH = os.environ.get(
    "ARCON_BASE_PATH",
    rf"C:\Users\VEDANT\.cache\huggingface\hub\models--Qwen--Qwen3-1.7B-Base\snapshots\{BASE_REVISION}")


def sha256_bytes(p: Path) -> str:
    # Dataset hashes are defined over LF-normalized text (validators read text);
    # normalize CRLF so hashing is platform-stable regardless of write mode.
    return hashlib.sha256(p.read_text(encoding="utf-8").replace("\r\n", "\n").encode()).hexdigest()


def load_split(tok, data_dir: Path, split: str):
    from datasets import Dataset
    rows = [json.loads(l) for l in (data_dir / split / f"{split}.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()]
    out = {"input_ids": [], "attention_mask": [], "labels": []}
    for r in rows:
        enc = encode_example(tok, r["messages"][0]["content"], r["messages"][1]["content"], max_len=MAX_LEN)
        for k in out:
            out[k].append(enc[k])
    return Dataset.from_dict(out)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data-dir", default=r"C:\Projects\Arcon-new\ml\arcon-slm\datasets\v0.3")
    ap.add_argument("--output-dir", required=True)
    ap.add_argument("--lr", type=float, required=True)
    ap.add_argument("--epochs", type=int, default=3)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--resume", default=None)
    ap.add_argument("--stop-file", default=None)
    ap.add_argument("--max-steps", type=int, default=-1, help="debug/recovery cap; -1 = full")
    args = ap.parse_args()

    import torch
    from datasets import Dataset  # noqa: F401
    from peft import LoraConfig, get_peft_model, prepare_model_for_kbit_training
    from transformers import (AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig,
                              Trainer, TrainerCallback, TrainingArguments)
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    t_start = time.time()
    data_dir = Path(args.data_dir)
    output_dir = Path(args.output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    stop_file = Path(args.stop_file) if args.stop_file else output_dir / "STOP_REQUESTED"

    manifest = json.loads((data_dir / "manifest.json").read_text(encoding="utf-8"))
    file_hashes = {s: sha256_bytes(data_dir / s / f"{s}.jsonl") for s in ("train", "validation", "test")}
    for s, h in file_hashes.items():
        if manifest["file_sha256"][f"{s}.jsonl"] != h:
            raise SystemExit(f"dataset hash mismatch for {s}; refusing to train")
    dataset_combined = hashlib.sha256("".join(file_hashes.values()).encode()).hexdigest()

    config = {
        "base_model": "Qwen/Qwen3-1.7B-Base", "base_revision": BASE_REVISION,
        "dataset_version": manifest["dataset_version"], "dataset_combined_sha256": dataset_combined,
        "seed": args.seed, "epochs": args.epochs, "lr": args.lr,
        "lora": {"r": 8, "alpha": 16, "dropout": 0.05, "bias": "none",
                 "target_modules": ["down_proj", "gate_proj", "k_proj", "o_proj", "q_proj", "up_proj", "v_proj"]},
        "quantization": "4-bit NF4 double-quant fp16 compute",
        "batch_size": 1, "grad_accum": 4, "scheduler": "cosine", "warmup_steps": 2,
        "optim": "paged_adamw_8bit", "max_len": MAX_LEN, "save_steps": 5, "eval_steps": 10,
        "serialization": "arcon_format v0.3 (<|im_start|>user...<|im_end|> assistant ...<|im_end|>, prompt-masked)",
    }
    config_hash = hashlib.sha256(json.dumps(config, sort_keys=True).encode()).hexdigest()
    run_config_path = output_dir / "run_config.json"
    script_hash = sha256_bytes(Path(__file__))

    if args.resume:
        if not run_config_path.exists():
            raise SystemExit("resume requested but run_config.json missing; refusing unsafe resume")
        prior = json.loads(run_config_path.read_text(encoding="utf-8"))
        if prior["config_sha256"] != config_hash:
            raise SystemExit(f"config hash changed (prior={prior['config_sha256'][:12]} now={config_hash[:12]}); new run ID required")
        ck = Path(args.resume)
        result = validate_dir(ck)
        if not result["complete"]:
            raise SystemExit(f"checkpoint incomplete/invalid: {result['problems']}")
        print(f"resume verified: checkpoint={ck} global_step={result['global_step']}", flush=True)
    else:
        if run_config_path.exists():
            prior = json.loads(run_config_path.read_text(encoding="utf-8"))
            if prior["config_sha256"] != config_hash:
                raise SystemExit("existing run_config.json with different config hash; use a new output dir / run ID")
        else:
            run_config_path.write_text(json.dumps({**config, "config_sha256": config_hash,
                                                   "train_script_sha256": script_hash,
                                                   "created_at": time.strftime("%Y-%m-%dT%H:%M:%S%z")}, indent=2), encoding="utf-8")

    tok = AutoTokenizer.from_pretrained(BASE_PATH, use_fast=True)
    tok.padding_side = "right"
    train_ds, val_ds = load_split(tok, data_dir, "train"), load_split(tok, data_dir, "validation")
    _test_ds = load_split(tok, data_dir, "test")  # truncation proof only; never trained on
    for split_ds in (train_ds, val_ds):
        for ids, labs in zip(split_ds["input_ids"], split_ds["labels"]):
            assert ids[-1] == 151645 and labs[-1] == 151645
            assert any(l == -100 for l in labs) and any(l != -100 for l in labs)
    supervised_tokens = sum(sum(1 for l in labs if l != -100) for labs in train_ds["labels"]) * args.epochs

    bnb = BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type="nf4",
                             bnb_4bit_compute_dtype=torch.float16, bnb_4bit_use_double_quant=True)
    model = AutoModelForCausalLM.from_pretrained(BASE_PATH, quantization_config=bnb,
                                                 device_map="auto", use_kernels=False)
    model.config.use_cache = False
    model = prepare_model_for_kbit_training(model, use_gradient_checkpointing=True)
    lora_cfg = LoraConfig(r=8, lora_alpha=16,
                          target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
                          lora_dropout=0.05, bias="none", task_type="CAUSAL_LM")
    model = get_peft_model(model, lora_cfg)
    model.print_trainable_parameters()
    trainable = sum(p.numel() for p in model.parameters() if p.requires_grad)
    total = sum(p.numel() for p in model.parameters())

    steps_per_epoch = -(-len(train_ds) // 4)
    planned_steps = steps_per_epoch * args.epochs if args.max_steps < 0 else min(args.max_steps, steps_per_epoch * args.epochs)

    peak = {"rss_mb": 0.0, "stop_requested_step": None, "losses": []}

    def sample_rss():
        try:
            import psutil
            rss = psutil.Process().memory_info().rss / 1e6
        except Exception:
            rss = 0.0
        peak["rss_mb"] = max(peak["rss_mb"], rss)
        return rss

    class GuardCallback(TrainerCallback):
        def on_step_end(self, targs, state, control, **kwargs):
            sample_rss()
            if stop_file.exists() and peak["stop_requested_step"] is None:
                peak["stop_requested_step"] = int(state.global_step)
                control.should_training_stop = True
                print(f"graceful stop requested at step {state.global_step}; finishing step then saving checkpoint", flush=True)
            return control

        def on_log(self, targs, state, control, logs=None, **kwargs):
            logs = logs or {}
            loss = logs.get("loss")
            gn = logs.get("grad_norm")
            if loss is not None and not math.isfinite(float(loss)):
                raise RuntimeError(f"non-finite loss at step {state.global_step}: {loss}")
            if gn is not None and not math.isfinite(float(gn)):
                raise RuntimeError(f"non-finite grad_norm at step {state.global_step}: {gn}")
            if loss is not None:
                peak["losses"].append(float(loss))
            progress = {
                "global_step": int(state.global_step), "epoch": state.epoch,
                "loss": loss, "grad_norm": gn, "learning_rate": logs.get("learning_rate"),
                "peak_rss_mb": round(peak["rss_mb"], 1),
                "peak_vram_mb": round(torch.cuda.max_memory_allocated() / 1e6, 1) if torch.cuda.is_available() else None,
                "updated_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
            }
            (output_dir / "train_progress.json").write_text(json.dumps(progress, indent=2), encoding="utf-8")
            return control

    targs = TrainingArguments(
        output_dir=str(output_dir), num_train_epochs=args.epochs, max_steps=args.max_steps,
        per_device_train_batch_size=1, per_device_eval_batch_size=1, gradient_accumulation_steps=4,
        learning_rate=args.lr, lr_scheduler_type="cosine", warmup_steps=2,
        logging_steps=1, logging_strategy="steps",
        eval_strategy="steps", eval_steps=10,
        save_strategy="steps", save_steps=5, save_total_limit=4, save_only_model=False,
        load_best_model_at_end=False, report_to="none", seed=args.seed, data_seed=args.seed,
        fp16=True, gradient_checkpointing=True, gradient_checkpointing_kwargs={"use_reentrant": False},
        optim="paged_adamw_8bit", remove_unused_columns=False, dataloader_pin_memory=False,
    )

    class MaskedCollator:
        def __init__(self, pad_id):
            self.pad_id = pad_id

        def __call__(self, features):
            maxlen = max(len(f["input_ids"]) for f in features)
            ids, labs, att = [], [], []
            for f in features:
                n = maxlen - len(f["input_ids"])
                ids.append(f["input_ids"] + [self.pad_id] * n)
                labs.append(f["labels"] + [-100] * n)
                att.append(f["attention_mask"] + [0] * n)
            return {"input_ids": torch.tensor(ids), "labels": torch.tensor(labs),
                    "attention_mask": torch.tensor(att)}

    if torch.cuda.is_available():
        torch.cuda.reset_peak_memory_stats()
    trainer = Trainer(model=model, args=targs, train_dataset=train_ds, eval_dataset=val_ds,
                      data_collator=MaskedCollator(tok.pad_token_id), callbacks=[GuardCallback()])
    print(f"steps/epoch={steps_per_epoch} planned={planned_steps} train={len(train_ds)} val={len(val_ds)} test={len(_test_ds)}", flush=True)
    result = trainer.train(resume_from_checkpoint=args.resume)
    stopped = peak["stop_requested_step"] is not None
    final_step = int(trainer.state.global_step)
    if stopped:
        target = output_dir / f"checkpoint-{final_step}"
        check = validate_dir(target)
        if not check["complete"]:
            print(f"saving explicit full checkpoint at step {final_step}", flush=True)
            save_fn = getattr(trainer, "save_checkpoint", None) or trainer._save_checkpoint
            try:
                save_fn(str(target), trial=None)
            except TypeError:
                save_fn(str(target))
            check = validate_dir(target)
        if check["complete"]:
            write_manifest(target, check)
        print(f"graceful stop complete at step {final_step}; checkpoint complete={check['complete']}", flush=True)

    eval_result = trainer.evaluate()
    trainer.save_model(str(output_dir))
    tok.save_pretrained(str(output_dir))

    ckpts = []
    for d in sorted(output_dir.glob("checkpoint-*"), key=lambda p: p.name):
        v = validate_dir(d)
        ckpts.append({"dir": d.name, "global_step": v["global_step"], "complete": v["complete"]})

    import peft, transformers
    from datasets import __version__ as datasets_version
    meta = {
        **config, "config_sha256": config_hash, "train_script_sha256": script_hash,
        "python_version": sys.version, "torch_version": torch.__version__,
        "transformers_version": transformers.__version__, "peft_version": peft.__version__,
        "datasets_version": datasets_version,
        "dataset_file_sha256": file_hashes,
        "trainable_params": trainable, "total_params": total,
        "planned_steps": planned_steps, "completed_global_step": final_step,
        "stopped_early_graceful": stopped, "stop_requested_at_step": peak["stop_requested_step"],
        "train_loss_avg": result.training_loss, "eval_loss_final": eval_result.get("eval_loss"),
        "log_history": trainer.state.log_history,
        "duration_s": round(time.time() - t_start, 1),
        "supervised_tokens_per_s": round(supervised_tokens / max(time.time() - t_start, 1), 1),
        "peak_vram_allocated_mb": round(torch.cuda.max_memory_allocated() / 1e6, 1) if torch.cuda.is_available() else None,
        "peak_vram_reserved_mb": round(torch.cuda.max_memory_reserved() / 1e6, 1) if torch.cuda.is_available() else None,
        "peak_host_rss_mb": round(peak["rss_mb"], 1) if peak["rss_mb"] else None,
        "checkpoints": ckpts,
        "resumed_from": args.resume,
    }
    (output_dir / "training_meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    print(json.dumps({k: meta[k] for k in ("train_loss_avg", "eval_loss_final", "duration_s",
                                           "peak_vram_allocated_mb", "completed_global_step", "stopped_early_graceful")}, indent=2))
    if stopped:
        print(f"STOPPED_EARLY_AT_STEP={final_step}")


if __name__ == "__main__":
    main()
