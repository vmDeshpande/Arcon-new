# Arcon SLM workspace (`ml/arcon-slm/`)

Experimental language-model adaptation for Arcon. The TypeScript cognitive
runtime remains authoritative; everything here is shadow-mode only and
`npm run dev` / `npm test` work without this workspace's ML dependencies.

## Contents

| Path | What |
|---|---|
| `scripts/arcon_format.py` | Single train/inference serialization (ChatML-style, prompt-masked labels, no-truncation guard) |
| `scripts/test_arcon_format.py` | Serialization/tokenization tests (no GPU) |
| `scripts/prepare_dataset.py` | Builds dataset v0.2.0 (74 reviewed synthetic examples) |
| `scripts/validate_dataset.py` | Dataset + manifest + proposal-grounding validation |
| `scripts/train.py` | QLoRA pilot training (smoke-test-proven config, prompt masking) |
| `scripts/evaluate.py` | Base-vs-adapted held-out evaluation (identical greedy config) |
| `scripts/baseline_inference.py`, `scripts/smoke_test.py` | Earlier baseline/smoke scripts (preserved) |
| `datasets/` | `train/validation/test` JSONL + `manifest.json` + README |
| `inference/model_worker.py` | Persistent NDJSON model worker (protocol v1, stdout = protocol only) |
| `experiments/scenarios.ts` | Shared fixtures for the five fixed scenarios |
| `experiments/scenario_probe.ts` | Deterministic-only probe used to pre-register expectations |
| `experiments/run_shadow_scenarios.ts` | Base + adapted shadow-mode scenario runner |
| `outputs/` | **Git-ignored.** Adapters, eval JSON/log, scenario results. Never commit. |
| `.venv/` | **Git-ignored.** Local Python env (torch/transformers/peft). |

## Model pin

- Base: `Qwen/Qwen3-1.7B-Base` @ `ea980cb0a6c2ae4b936e82123acc929f1cec04c1`
  (HF cache snapshot; override with `ARCON_BASE_PATH`).
- Pilot adapter: `outputs/arcon-identity-pilot/` (override with
  `ARCON_ADAPTER_PATH`; empty/`none` = base only). Do not merge into base.

## Commands (Windows, from repo root)

```
ml\arcon-slm\.venv\Scripts\python.exe ml\arcon-slm\scripts\prepare_dataset.py
ml\arcon-slm\.venv\Scripts\python.exe ml\arcon-slm\scripts\validate_dataset.py
ml\arcon-slm\.venv\Scripts\python.exe ml\arcon-slm\scripts\test_arcon_format.py
ml\arcon-slm\.venv\Scripts\python.exe ml\arcon-slm\scripts\train.py
ml\arcon-slm\.venv\Scripts\python.exe ml\arcon-slm\scripts\evaluate.py --mode base --out ml\arcon-slm\outputs\eval_base.json
ml\arcon-slm\.venv\Scripts\python.exe ml\arcon-slm\scripts\evaluate.py --mode adapted --out ml\arcon-slm\outputs\eval_adapted.json
npx tsx ml/arcon-slm/experiments/run_shadow_scenarios.ts
```

TypeScript side: `src/llm/adapter.ts` (serializer + validator +
`ShadowModeSession`, disabled by default) and `src/llm/transport.ts`
(`NdjsonModelTransport`). See `docs/experiments/LLM0_TRAINING_REPORT.md`
and `docs/experiments/LLM_COGNITIVE_INTEGRATION.md` for measured results —
the pilot adapter is experimental and must not be promoted as-is.
