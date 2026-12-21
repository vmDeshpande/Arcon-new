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
| `scripts/prepare_dataset_v04.py` | Parameterized converter for v0.4/v0.4.1 curated datasets |
| `scripts/validate_dataset.py` | Dataset + manifest + proposal-grounding validation |
| `scripts/train.py` | QLoRA pilot training (smoke-test-proven config, prompt masking) |
| `scripts/evaluate.py` | Base-vs-adapted held-out evaluation (identical greedy config) |
| `scripts/baseline_inference.py`, `scripts/smoke_test.py` | Earlier baseline/smoke scripts (preserved) |
| `scripts/diagnose_generation.py`, `scripts/evaluate_models.py`, `scripts/finalize_report.py` | Experiment orchestration/diagnosis scripts |
| `datasets/v0.2/` | Curated + converted v0.2.0 (train 43 / validation 17 / test 14) |
| `datasets/v0.3/` | Curated + converted v0.3 (train 49 / validation 15 / test 10) |
| `datasets/v0.4/` | Curated + converted v0.4 (earlier candidate; preserved, must not replace v0.4.1) |
| `datasets/v0.4.1/` | Curated + converted v0.4.1 (train 98 / validation 20 / test 31) — used for the v0.4 experiment |
| `datasets/v0.4.1/curated/OWNER_REVIEW_DECISIONS.md` | Owner-review revision record for v0.4.1 |
| `inference/model_worker.py` | Persistent NDJSON model worker (protocol v1, stdout = protocol only) |
| `experiments/scenarios.ts` | Shared fixtures for the five fixed scenarios |
| `experiments/scenario_probe.ts` | Deterministic-only probe used to pre-register expectations |
| `experiments/run_shadow_scenarios.ts` | Base + adapted shadow-mode scenario runner |
| `outputs/` | **Git-ignored.** Adapters, eval JSON/log, scenario results. Never commit. Contains `arcon-identity-pilot/` (v0.2), `arcon-identity-pilot-v0.3/`, `arcon-identity-pilot-v0.4/` (incl. `selected/` checkpoint-75), `smoke_adapter/`. |
| `.venv/` | **Git-ignored.** Local Python env (torch/transformers/peft). |
| `ops/` | PowerShell experiment lifecycle scripts (`start_experiment`, `run_experiment`, `stop_experiment`, `start_training`, `resume_training`, `resume_experiment`, `experiment_status`). |
| `runs/` | Experiment run directories (v0.3, v0.4, recovery tests). Preserved for reproducibility. |

## Model pin

- Base: `Qwen/Qwen3-1.7B-Base` @ `ea980cb0a6c2ae4b936e82123acc929f1cec04c1`
  (HF cache snapshot; override with `ARCON_BASE_PATH`).
- Pilot adapters:
  - `outputs/arcon-identity-pilot/` (v0.2) — recommended experimental reference adapter; not promoted.
  - `outputs/arcon-identity-pilot-v0.3/` (v0.3) — verdict REJECTED_REGRESSION.
  - `outputs/arcon-identity-pilot-v0.4/selected/` (v0.4) — verdict NO_MEANINGFUL_IMPROVEMENT; not promoted.
  Do not merge adapters into base.

## Live inference (M17 Phase 2)

The model worker (`inference/model_worker.py`) is a persistent NDJSON subprocess
that TypeScript connects to via `src/llm/transport.ts` (`NdjsonModelTransport`)
and `src/llm/languageInterface.ts` (`LanguageInterface.converse()`).

**Protocol v1 NDJSON:** one JSON object per line on stdin/stdout. stderr carries
diagnostics only. Message types: `initialize`, `health_check`, `propose`,
`chat`, `shutdown`.

**`chat` handler:** sends a plain-text conversational prompt to the model.
Returns `text`, `latencyMs`, `promptTokens`, `outputTokens`, and
`finishReason` (`"stop"` or `"hit_max_new_tokens"`). The TypeScript side
gates assistant-message storage on successful validation: empty output →
`invalid_response`, token-cap hit → `truncated_generation` (assistant not
stored), timeout → `timeout`, worker failure → `worker_failure`.

**Feature flag:** default OFF. `converse()` only calls the worker when
`LanguageIntegrationConfig.enabled === true`. When OFF, no Python worker
starts, no model loads, and no inference runs.

**Smoke test (2026-12-17):** v0.2 adapter loaded on local GPU (~10s,
~1385MB VRAM). `initialize` → `status: initialized`, `health_check` →
`status: ok`, `chat` → valid Arcon-aligned response with token counts and
finish reason, `shutdown` → `status: shutting_down`. A `NameError` bug in
the `chat` handler (`max_new_tokens` → `max_new`) was found and fixed
during smoke testing.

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
(`NdjsonModelTransport`). See `../docs/experiments/llm/MODEL_DEVELOPMENT.md` and
`../docs/guides/LANGUAGE_INTEGRATION.md` for measured results — the pilot adapters are
experimental and must not be promoted as-is.

## Dataset version distinction

v0.4.0 (under `datasets/v0.4/`) is an earlier candidate and must not
silently replace or overwrite v0.4.1 (`datasets/v0.4.1/`), which is the
dataset used for the v0.4 experiment. Each version retains its own curated
examples, converted training/validation/test files, manifests, SHA-256
records, validators, and ownership/exclusion decisions.
