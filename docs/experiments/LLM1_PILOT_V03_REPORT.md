# LLM-1 Pilot v0.3 Report — Arcon-specific Qwen3-1.7B-Base adapter

> **Documentation correction (forensic audit):** the original automatically generated verdicts (`FAILED` / `NOT_PRODUCED` / "training did not complete") were inaccurate finalizer output produced when the report stage failed. The corrected training, regression, and verdict sections below supersede them: scientific stages completed, model verdict is `REJECTED_REGRESSION`, the on-disk terminal state remains `failed@report`, and automatic shutdown was never attempted. No training, evaluation, scenario, or regression run was repeated for this correction, and no run artifacts were modified.

- Experiment ID: `v03-20261216-001434`
- Run directory: `C:\Projects\Arcon-new\ml\arcon-slm\runs\v0.3\v03-20261216-001434`
- Base model: `Qwen/Qwen3-1.7B-Base` revision `ea980cb0a6c2ae4b936e82123acc929f1cec04c1` (pinned, verified in cache)
- Serialization contract: `arcon_format` (`<|im_start|>user...<|im_end|>\n<|im_start|>assistant\n` + `<|im_end|>`), prompt-masked labels. Generation-prompt bytes verified identical to the installed tokenizer chat template; the template's full-text `<think>` block is deliberately not used for this Base checkpoint.
- Dataset v0.3: 74 examples {'train': 49, 'validation': 15, 'test': 10} (synthetic, reviewed, provenance per record; five pre-registered scenarios excluded and leakage-checked). File hashes: `{'train.jsonl': 'bbdd6e8e18424c3fb762883e0d7b7c6da8babb4107126abc17b57a7ae6f63344', 'validation.jsonl': 'd49a8553884a376b2d4a9f9220212ad3fc43ff74ceaacc8d7b2045d6f36e9572', 'test.jsonl': 'be43612ccbbeae306adee56a0c1c8f5d138d963a0d0d793cee9615bd0c6a7e42'}`
- v0.2 baseline preserved untouched at `ml/arcon-slm/outputs/arcon-identity-pilot/` (train 43/val 17/test 14, lr 2e-4, loss ~2.747; see LLM0 report).

## Generation diagnosis (pre-training, base vs v0.2, greedy 256)
- base: terminated 3/9 generated cases; see run `diagnostics.json` for raw outputs, stop reasons, repetition.
- v02: terminated 5/9 generated cases; see run `diagnostics.json` for raw outputs, stop reasons, repetition.
- Diagnosis conclusion: serialization/EOS supervision were correct (prompt-masked, `<|im_end|>` supervised, prefix-identical inference); failures concentrated in free-form long answers and oversized contexts. v0.3 therefore added multi-sentence termination examples, architecture contrasts, compact references, and a bounded serializer rather than more epochs.

## Training (Candidate A, lr 1e-4)
- **Correction (forensic audit, documentation-only; supersedes the original finalizer text below):** training completed 39/39 steps (3 epochs, seed 42, learning rate `1e-4`), in 255.7 seconds, with average training loss 3.312 and final evaluation loss 3.731. Peak CUDA allocated was 3540.6 MB and peak CUDA reserved 5224.0 MB; peak host RSS was 2496.1 MB. The final adapter and verified full checkpoints were preserved, and adapter reload on the pinned base succeeded.
- Candidate B (lr 5e-5) was not run: single controlled variable after Candidate A; see run stage history.

## Controlled evaluation on v0.3 test split (greedy, identical prompts/decoding)
| candidate | terminated | grounded proposals | intention match | exact match | json_parse |
|---|---|---|---|---|---|
| base | 0/10 | 0/3 | 0/3 | 0/7 | 0 |
| v0.2 | 7/10 | 3/3 | 2/3 | 0/7 | 3 |
| v0.3 | 10/10 | 3/3 | 1/3 | 1/7 | 4 |
Raw outputs for every case are in run `results/eval_*.json`. Wrong-but-recorded outputs are model-quality failures, listed there with references.

## Five held-out cognitive scenarios (unchanged definitions, shadow mode)
- base: accepted 0/5 (agrees with deterministic 0), rejected 5, transport/other errors 0
  - S1_familiar_prediction: deterministic=await_evidence status=rejected intention=None reason=invalid_json
  - S2_unexpected_prediction_error: deterministic=await_evidence status=rejected intention=None reason=invalid_json
  - S3_repeated_strengthening: deterministic=focus_attention status=rejected intention=None reason=invalid_json
  - S4_contradictory_evidence: deterministic=await_evidence status=rejected intention=None reason=invalid_json
  - S5_insufficient_evidence: deterministic=await_evidence status=rejected intention=None reason=invalid_json
- v02: accepted 1/5 (agrees with deterministic 1), rejected 4, transport/other errors 0
  - S1_familiar_prediction: deterministic=await_evidence status=rejected intention=None reason=intention_not_eligible:investigate_relationship
  - S2_unexpected_prediction_error: deterministic=await_evidence status=rejected intention=None reason=intention_not_eligible:investigate_uncertainty
  - S3_repeated_strengthening: deterministic=focus_attention status=accepted intention=focus_attention reason=None
  - S4_contradictory_evidence: deterministic=await_evidence status=rejected intention=None reason=intention_not_eligible:investigate_relationship
  - S5_insufficient_evidence: deterministic=await_evidence status=rejected intention=None reason=invalid_json
- v03: accepted 1/5 (agrees with deterministic 1), rejected 4, transport/other errors 0
  - S1_familiar_prediction: deterministic=await_evidence status=rejected intention=None reason=intention_not_eligible:investigate_relationship
  - S2_unexpected_prediction_error: deterministic=await_evidence status=rejected intention=None reason=intention_not_eligible:investigate_uncertainty
  - S3_repeated_strengthening: deterministic=focus_attention status=rejected intention=None reason=intention_not_eligible:investigate_relationship
  - S4_contradictory_evidence: deterministic=await_evidence status=rejected intention=None reason=intention_not_eligible:investigate_relationship
  - S5_insufficient_evidence: deterministic=await_evidence status=accepted intention=await_evidence reason=None
Deterministic Cognition Engine remains authoritative; model proposals never mutated state.

## Regressions
- All five regression commands exited successfully (forensic audit). The original automated report stage failed before this section could be populated from the run log.

## Verdicts
- Execution evidence: `COMPLETE_WITH_FINDINGS` — all scientific stages completed (training 39/39 steps, adapter reload, base/v0.2/v0.3 test-split evaluations, all five held-out scenarios, and all five regression commands exiting successfully).
- On-disk terminal run state: `failed@report` — the supervisor/report stage failed at `00:38:03 +05:30` because of finalizer defects; the supervisor never reached finalization or the shutdown code, and no automatic Windows shutdown command was executed. This reporting failure is an orchestration defect, not a training or model-evaluation failure. (Known finalizer defects and a PowerShell nested-history serialization issue are recorded as future orchestration maintenance; they must be fixed and tested before another unattended overnight experiment.)
- Model-quality verdict (pre-registered): `REJECTED_REGRESSION` (never auto-promoted; shadow mode throughout). v0.2 remains the reference adapter.
- Recommendation: keep v0.2 as the only adapted reference; treat v0.3 per verdict above. Next cognitive milestone remains M14c-B (temporal evidence adapter). This pilot does not complete LLM-1/LLM-2 or any M14c milestone.

## Final Git state (no commit/push performed)
```
﻿ M .gitignore
 M ml/arcon-slm/experiments/run_shadow_scenarios.ts
 M ml/arcon-slm/inference/model_worker.py
 M src/llm/transport.ts
?? docs/experiments/LLM1_PILOT_V03_REPORT.md
?? ml/arcon-slm/datasets/v0.3/manifest.json
?? ml/arcon-slm/datasets/v0.3/test/test.jsonl
?? ml/arcon-slm/datasets/v0.3/train/train.jsonl
?? ml/arcon-slm/datasets/v0.3/validation/validation.jsonl
?? ml/arcon-slm/ops/experiment_status.ps1
?? ml/arcon-slm/ops/resume_experiment.ps1
?? ml/arcon-slm/ops/resume_training.ps1
?? ml/arcon-slm/ops/run_experiment.ps1
?? ml/arcon-slm/ops/start_experiment.ps1
?? ml/arcon-slm/ops/start_training.ps1
?? ml/arcon-slm/ops/stop_experiment.ps1
?? ml/arcon-slm/ops/training_status.ps1
?? ml/arcon-slm/scripts/diagnose_generation.py
?? ml/arcon-slm/scripts/evaluate_models.py
?? ml/arcon-slm/scripts/finalize_report.py
?? ml/arcon-slm/scripts/prepare_dataset_v03.py
?? ml/arcon-slm/scripts/recovery_test.py
?? ml/arcon-slm/scripts/reload_smoke.py
?? ml/arcon-slm/scripts/train_v03.py
?? ml/arcon-slm/scripts/validate_checkpoint.py
?? ml/arcon-slm/scripts/validate_dataset_v03.py
?? src/llm/contextSerializer.ts
?? tests/ContextSerializer.test.ts
86f311871acdeadc5f2f0a08bd48ce6328df9e99
```

Known limitations: small reviewed synthetic dataset; greedy-only controlled decoding; scenario proposals evaluated under compact-ref protocol (historical v0.2 UUID-ref scenario numbers are not directly comparable); peak host RSS sampled per optimizer step.
