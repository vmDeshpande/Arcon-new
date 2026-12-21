# Arcon v0.4 Curated SFT Seed Dataset

## Purpose

This is a deliberately small, high-specificity supervised fine-tuning
candidate for Arcon's selected Qwen3-1.7B-Base model. Fine-tuning is
optional and is not a prerequisite for Arcon's identity or personality;
the Persona System maintains those independently under `src/persona/`.
This dataset is designed to improve Arcon identity consistency, natural
English interaction, architecture accuracy, live-context grounding,
uncertainty handling, instruction adherence, and safe proposal
communication — only if fine-tuning is pursued.

It is not a general-purpose pretraining corpus and it does not attempt to
replace the base model's broad language knowledge.

## Contents

- `train.jsonl` — training examples only.
- `validation.jsonl` — separate validation examples; never merge into training.
- `test.jsonl` — held-out test examples; never train on these.
- `manifest.json` — source, scope, split and governance metadata.
- `validate_dataset.py` — structural, duplicate and split-leakage validator.
- `OPEN_DATASET_RESEARCH.md` — comparison of optional public data sources.
- `sha256sums.txt` — file integrity hashes.

## Format

Each JSONL record contains `id`, `messages`, and `metadata`. `messages` contains only `user` and `assistant` turns. The training pipeline must explicitly extract `messages` and must not serialize governance metadata into the model target.

The dataset is intentionally chat-template agnostic. Kilo must map it to the already verified v0.3 tokenizer/serialization contract and must not invent a new Qwen chat template.

## Important constraints

1. This package contains only original curated examples; no external dataset rows are copied.
2. Examples are curator-drafted and anchored to the uploaded Arcon v2 core principle/roadmap and the supplied M14c-F handoff. They have not yet received project-owner approval.
3. Current implementation facts are dated `2026-12-16`. Recheck versioned capability facts against the current repository before training.
4. `M14c-E` is BLOCKED in this snapshot. `propose_subgoal` remains marker-only.
5. No exact structured tool-call schema is taught here. LLM-2 training data must be authored only after actual tool schemas and permission contracts are frozen.
6. The five registered cognitive scenarios and all prior held-out evaluation fixtures must remain excluded from training and validation.
7. Do not train on raw user conversations or private memory records.
8. Do not infer that a lower loss means a better Arcon candidate.

## Owner-review revision 0.4.1

This revision clarifies the authority/tool-safety examples. They teach Arcon's intended policy boundaries but explicitly state that a general Tool Execution Engine and approval workflow are not implemented in the current runtime snapshot. They must not be used to teach the model that those capabilities already exist. See `OWNER_REVIEW_DECISIONS.md`.

The conversion exclusions are deliberate: `ARCON-V04-TRAIN-003` overlaps a prior v0.3 held-out test prompt, and `ARCON-V04-TRAIN-014` is multi-turn while the verified training serializer accepts a single user/assistant pair. Both remain in the curated source archive and are excluded by ID during conversion. Do not flatten or paraphrase either record.

## Use

Run:

```powershell
python .\validate_dataset.py
```

Then have the project owner review the examples, and have Kilo perform a read-only compatibility audit against the actual training scripts. Do not start training until the source facts, serialization, split integrity and v0.4 evaluation criteria are approved.

## Licensing

No third-party dataset data is included. This package does not assert a separate redistribution license. Confirm the Arcon repository's data licensing policy before publishing the dataset.
