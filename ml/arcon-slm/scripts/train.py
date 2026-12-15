"""Train the first Arcon pilot adapter (QLoRA) on dataset v0.2.0.

Config is the smoke-test-proven configuration (4-bit NF4, fp16 compute,
r=8/alpha=16 LoRA, paged_adamw_8bit, gradient checkpointing) adjusted only
where the earlier draft was wrong for a real run: prompt tokens are masked
from the loss (arcon_format.encode_example), over-length examples raise
instead of truncating, and a custom collator preserves the masked labels.

Paths are overridable via env: ARCON_BASE_PATH, ARCON_DATA_DIR, ARCON_OUTPUT_DIR.
Run: ml\\arcon-slm\\.venv\\Scripts\\python.exe ml\\arcon-slm\\scripts\\train.py
"""
import hashlib
import json
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from arcon_format import MAX_LEN, encode_example  # noqa: E402

import torch  # noqa: E402
from datasets import Dataset  # noqa: E402
from peft import LoraConfig, get_peft_model, prepare_model_for_kbit_training  # noqa: E402
from transformers import (  # noqa: E402
    AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig, Trainer, TrainingArguments,
)

BASE_REVISION = "ea980cb0a6c2ae4b936e82123acc929f1cec04c1"
BASE_PATH = os.environ.get(
    "ARCON_BASE_PATH",
    rf"C:\Users\VEDANT\.cache\huggingface\hub\models--Qwen--Qwen3-1.7B-Base\snapshots\{BASE_REVISION}",
)
DATA_DIR = Path(os.environ.get("ARCON_DATA_DIR", r"C:\Projects\Arcon-new\ml\arcon-slm\datasets"))
OUTPUT_DIR = Path(os.environ.get("ARCON_OUTPUT_DIR", r"C:\Projects\Arcon-new\ml\arcon-slm\outputs\arcon-identity-pilot"))
SEED = 42
EPOCHS = 3


def load_split(tok, split):
    rows = [json.loads(l) for l in (DATA_DIR / split / f"{split}.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()]
    out = {"input_ids": [], "attention_mask": [], "labels": []}
    for r in rows:
        enc = encode_example(tok, r["messages"][0]["content"], r["messages"][1]["content"], max_len=MAX_LEN)
        for k in out:
            out[k].append(enc[k])
    return Dataset.from_dict(out)


class MaskedCollator:
    """Pads with pad_id / -100 labels; never unmasks prompt tokens."""

    def __init__(self, pad_id):
        self.pad_id = pad_id

    def __call__(self, features):
        maxlen = max(len(f["input_ids"]) for f in features)
        input_ids, labels, attention = [], [], []
        for f in features:
            n = maxlen - len(f["input_ids"])
            input_ids.append(f["input_ids"] + [self.pad_id] * n)
            labels.append(f["labels"] + [-100] * n)
            attention.append(f["attention_mask"] + [0] * n)
        return {
            "input_ids": torch.tensor(input_ids, dtype=torch.long),
            "labels": torch.tensor(labels, dtype=torch.long),
            "attention_mask": torch.tensor(attention, dtype=torch.long),
        }


def main():
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    t_start = time.time()
    manifest = json.loads((DATA_DIR / "manifest.json").read_text(encoding="utf-8"))
    tok = AutoTokenizer.from_pretrained(BASE_PATH, use_fast=True)
    tok.padding_side = "right"  # pad_token == eos_token (<|endoftext|>) for this checkpoint

    train_ds, val_ds = load_split(tok, "train"), load_split(tok, "validation")
    _test_ds = load_split(tok, "test")  # tokenized to prove no truncation anywhere; not trained on
    print(f"train={len(train_ds)} val={len(val_ds)} test={len(_test_ds)} "
          f"max_len={max(len(x) for x in train_ds['input_ids'])}", flush=True)
    # Masking sanity: every row has some masked and some supervised tokens, ends with <|im_end|>.
    for split_ds in (train_ds, val_ds):
        for ids, labs in zip(split_ds["input_ids"], split_ds["labels"]):
            assert ids[-1] == 151645 and labs[-1] == 151645
            assert any(l == -100 for l in labs) and any(l != -100 for l in labs)

    bnb = BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type="nf4",
                             bnb_4bit_compute_dtype=torch.float16, bnb_4bit_use_double_quant=True)
    model = AutoModelForCausalLM.from_pretrained(BASE_PATH, quantization_config=bnb,
                                                 device_map="auto", use_kernels=False)
    model.config.use_cache = False
    model = prepare_model_for_kbit_training(model, use_gradient_checkpointing=True)

    lora_cfg = LoraConfig(
        r=8, lora_alpha=16,
        target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
        lora_dropout=0.05, bias="none", task_type="CAUSAL_LM",
    )
    model = get_peft_model(model, lora_cfg)
    model.print_trainable_parameters()
    trainable = sum(p.numel() for p in model.parameters() if p.requires_grad)
    total = sum(p.numel() for p in model.parameters())

    steps_per_epoch = -(-len(train_ds) // (1 * 4))
    args = TrainingArguments(
        output_dir=str(OUTPUT_DIR),
        num_train_epochs=EPOCHS,
        per_device_train_batch_size=1,
        per_device_eval_batch_size=1,
        gradient_accumulation_steps=4,
        learning_rate=2e-4,
        lr_scheduler_type="cosine",
        warmup_steps=2,
        logging_steps=5,
        eval_strategy="steps",
        eval_steps=10,
        save_strategy="steps",
        save_steps=10,
        save_total_limit=2,
        load_best_model_at_end=True,
        metric_for_best_model="eval_loss",
        greater_is_better=False,
        report_to="none",
        seed=SEED,
        data_seed=SEED,
        fp16=True,
        gradient_checkpointing=True,
        gradient_checkpointing_kwargs={"use_reentrant": False},
        optim="paged_adamw_8bit",
        remove_unused_columns=False,
        dataloader_pin_memory=False,
    )
    trainer = Trainer(model=model, args=args, train_dataset=train_ds, eval_dataset=val_ds,
                      data_collator=MaskedCollator(tok.pad_token_id))
    print(f"steps/epoch={steps_per_epoch} total~{steps_per_epoch * EPOCHS}", flush=True)
    result = trainer.train(resume_from_checkpoint=os.environ.get("ARCON_RESUME") or None)
    eval_result = trainer.evaluate()
    trainer.save_model(str(OUTPUT_DIR))
    tok.save_pretrained(str(OUTPUT_DIR))

    def dataset_hash():
        h = hashlib.sha256()
        for s in ("train", "validation", "test"):
            h.update((DATA_DIR / s / f"{s}.jsonl").read_bytes())
        return h.hexdigest()

    meta = {
        "base_model": "Qwen/Qwen3-1.7B-Base",
        "base_revision": BASE_REVISION,
        "dataset_version": manifest["dataset_version"],
        "dataset_sha256_files": manifest["file_sha256"],
        "dataset_combined_sha256": dataset_hash(),
        "dataset_splits": manifest["splits"],
        "seed": SEED,
        "epochs": EPOCHS,
        "optimizer_steps_approx": steps_per_epoch * EPOCHS,
        "lora_config": {"r": 8, "lora_alpha": 16, "lora_dropout": 0.05, "bias": "none",
                        "target_modules": sorted(lora_cfg.target_modules)},
        "quantization": "4-bit NF4, double quant, fp16 compute",
        "training_args": {"batch_size": 1, "grad_accum": 4, "lr": 2e-4, "scheduler": "cosine",
                          "warmup_steps": 2, "fp16": True, "gradient_checkpointing": True,
                          "optim": "paged_adamw_8bit", "max_len": MAX_LEN},
        "trainable_params": trainable,
        "total_params": total,
        "train_loss": result.training_loss,
        "eval_loss": eval_result["eval_loss"],
        "train_runtime_s": result.metrics.get("train_runtime"),
        "duration_s": round(time.time() - t_start, 1),
        "peak_vram_mb": round(torch.cuda.max_memory_allocated() / 1e6, 1) if torch.cuda.is_available() else None,
        "history": result.metrics,
    }
    (OUTPUT_DIR / "training_meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    print(json.dumps({k: meta[k] for k in ("train_loss", "eval_loss", "duration_s", "peak_vram_mb")}, indent=2))


if __name__ == "__main__":
    main()
