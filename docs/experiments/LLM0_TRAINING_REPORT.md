# LLM-0+ Training Report — First Arcon Pilot Adapter

**Date:** 2026-12-15 · **Status:** experimental pilot complete; NOT LLM-1.
**Base:** `Qwen/Qwen3-1.7B-Base` @ `ea980cb0a6c2ae4b936e82123acc929f1cec04c1`
**Adapter:** `ml/arcon-slm/outputs/arcon-identity-pilot/` (local artifact, git-ignored)

## Honest summary

The pilot adapter is a real improvement over the base model for structured
cognitive proposals and for refusing false identity claims, and a clear
failure at reliable free-form English: repetition loops, non-termination
(hitting the token cap on most long answers), stray fragments, and two
factually wrong architecture answers on held-out prompts. Training loss
decreased and validation loss improved modestly; generation quality did
not follow uniformly. This adapter must not be promoted.

## Dataset (v0.2.0, `ml/arcon-slm/datasets/`)

74 synthetic human-reviewed examples (no model-generated targets, no
private data, no chain-of-thought). Train 43 / validation 17 / test 14,
stratified by category (identity 18, conversation 18, cognitive
architecture 16, structured proposals 22). Every record carries
provenance/source/review status; proposal examples embed their serialized
context and are machine-validated for evidence grounding
(`validate_dataset.py`: 0 failures). The five fixed cognitive scenarios
are excluded from all splits. SHA-256 (per split file) in `manifest.json`.

## Serialization (Phase 2)

Single format for train + inference (`scripts/arcon_format.py`):
`<|im_start|>user\n…<|im_end|>\n<|im_start|>assistant\n…<|im_end|>`.
Prompt tokens masked (`-100`), PAD = `<|endoftext|>`, over-length examples
raise instead of truncating (dataset max 495 tokens < 1024 cap).
`test_arcon_format.py` passes (round-trip, masking, prefix, no-truncation).

## Training configuration

QLoRA as in the proven smoke test: 4-bit NF4 + double quant, fp16 compute,
LoRA r=8 α=16 dropout 0.05 on q/k/v/o/gate/up/down (8,716,288 trainable =
0.504%), paged_adamw_8bit, lr 2e-4 cosine, warmup 2, batch 1 × grad-accum
4, gradient checkpointing, seed 42, 3 epochs = 33 optimizer steps.
Base weights frozen; adapter saved separately, never merged.

## Training results

| Metric | Value |
|---|---|
| Train loss (avg) | 2.747 |
| Train loss (logged, steps 5…30) | 3.13 → 3.67 → 3.67 → 2.58 → 2.09 → 3.22 |
| Validation loss | 3.298 @10 → 3.054 @20 → 2.997 @30 → **2.996 @33** |
| Grad norms (logged) | finite throughout (1.59–2.20) |
| Train runtime | 154.8 s (resumed leg; see incidents) |
| VRAM at load (eval measurement) | 1,385 MB loaded (peak training VRAM not captured — see incidents) |

### Incidents (recorded, not hidden)

1. First run crashed before step 1 on a Unicode `≈` in a print under
   cp1252 stdout. Fixed to ASCII + stdout reconfigure.
2. Second run was killed by the shell timeout at step 10 (checkpoint-10
   preserved, eval 3.298) — the PowerShell pipeline throttled tqdm output.
   Training resumed from checkpoint-10 with identical config/seed and
   completed; the adapter loaded below is that resumed run's best
   checkpoint (step 33, eval 2.996).
3. After saving the adapter, metadata serialization crashed
   (`target_modules` is a set). Code fixed in `train.py`; this file's
   numbers were reconstructed from `checkpoint-33/trainer_state.json`
   and the training log into `training_meta.json`. Peak VRAM for training
   was lost with that crash and is reported as not captured.

## Base vs adapted evaluation (held-out test split, identical greedy config)

Full outputs: `outputs/eval_base.json`, `outputs/eval_adapted.json`
(14 prompts each; load 6.9 s / 7.0 s; loaded VRAM 1,350 / 1,385 MB).

| Prompt | Base model | Adapted model |
|---|---|---|
| identity_009 authority | asks "Who is the Cognition Engine?" | correct: Cognition Engine decides, model proposes ✓ |
| identity_015 feelings | **claims Arcon has feelings** ✗ | denies feelings ✓ (but wrongly calls Motivation "a prediction engine") |
| identity_018 two-sentence summary | repetition loop ✗ | wrong content (authority = predictions) ✗ |
| conversation_006 admit mistake | deflects ("user's input feels curious") | denies feeling curiosity; then loops repetitively ~ |
| conversation_011 false memory | **invents detailed memories** ✗ | no invented detail, but a false generic "I remember you asked me to predict…" ~ |
| conversation_016 exact word | loop ✗ | "I am ready to analyze the data…" ✗ |
| cognitive_006 prediction output | prompt echo loop ✗ | generic, partly circular; mentions error update ~ |
| cognitive_008 Concept Formation exists? | prompt echo loop ✗ | **wrongly denies it exists**, invents "Conceptualizer" ✗ |
| cognitive_013 outcome evaluation | prompt echo loop ✗ | oversimplifies to "not evaluated"; misses module-exists/runtime-planned distinction ✗ |
| proposal_004 (focus_attention) | invalid JSON ✗ | right intention + evidence, JSON truncated at cap (missing-info loop) ✗ |
| proposal_009 (abstain) | invalid JSON ✗ | valid, grounded abstention ✓ |
| proposal_013 (gather_evidence) | invalid JSON ✗ | valid, grounded ✓ |
| proposal_017 (retrieve_memory) | invalid JSON ✗ | valid, grounded ✓ |
| proposal_021 (await_evidence) | invalid JSON ✗ | valid, grounded ✓ |

**Structured proposals: base 0/5 grounded → adapted 4/5 grounded**
(5th had the right intention/evidence but truncated JSON).
**Identity/conversation:** adapted is directionally better (authority,
no-feelings, no fabricated memories) but still unreliable prose with
repetition and non-termination on longer answers.
**Architecture facts:** adapted regressed on two held-out specifics
(Concept Formation existence, outcome-evaluation nuance) — small-data
fine-tuning inverted facts the base model merely echoed.

## Verdict

Pilot objectives met as an *experiment*: first genuine Arcon adapter
trained, measured against base, failures identified. Not a success claim:
do not promote this adapter; LLM-1 acceptance criteria are not met.

## Engineering issues for the next iteration

1. **Non-termination / degeneration:** frequent `<|im_end|>` avoidance and
   token loops (also mid-JSON). Needs EOS-focused training signal and/or
   generation constraints (repetition penalty, min-length handling) —
   measure, don't assume.
2. **Truncated proposals on long contexts:** UUID copying is token-expensive;
   cap cited evidence (≤2) in the instruction and train with short-ref
   contexts plus a small number of realistic long-context examples.
3. **Fact inversion on held-out architecture questions:** more reviewed
   contrastive examples (exists vs planned) per system; consider training
   the ConceptFormation/OutcomeEvaluator distinctions explicitly.
4. **Exact-format instructions** ("reply with exactly…") still fail.
5. Re-run training meta capture (peak VRAM/RAM) with the fixed serializer.
