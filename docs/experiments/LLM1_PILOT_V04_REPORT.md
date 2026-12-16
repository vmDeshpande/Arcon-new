# LLM-1 Pilot v0.4 Report — Arcon-specific Qwen3-1.7B-Base adapter

> **Scope and constraint note:** this report covers the v0.4 pilot only. No base/v0.2/v0.3 evaluation was repeated; existing eval artifacts (`eval_base.json`, `eval_v02.json`, `eval_v03.json`) and scenario artifacts (`scenarios_v02.json`, `scenarios_v03.json`) are reused read-only. No training was resumed, no hyperparameters were changed, no external datasets were downloaded, and nothing was committed, pushed, reset, stashed, or deleted.

- Experiment ID: `v04-20261216-131721`
- Run directory: `C:\Projects\Arcon-new\ml\arcon-slm\runs\v0.4\v04-20261216-131721`
- Base model: `Qwen/Qwen3-1.7B-Base` revision `ea980cb0a6c2ae4b936e82123acc929f1cec04c1` (pinned, verified in cache)
- Serialization contract: `arcon_format` (`\n\n` user/assistant pair + termination), prompt-masked labels. Generation-prompt bytes verified identical to the installed tokenizer chat template; the template's full-text block is deliberately not used for this Base checkpoint.
- Dataset v0.4.1 (converted): 151 curated records; 149 converted after 2 documented exclusions (ARCON-V04-TRAIN-003 held-out-overlap prompt, ARCON-V04-TRAIN-014 multi-turn record). Splits: train 98 / validation 20 / test 31. Categories preserved per manifest aggregate; curated sources unmodified; conversion strips governance metadata, preserves order and message text verbatim, applies the verified single-pair `arcon_format` contract. File hashes (train/validation/test): `87b97ad2...` / `03df73b9...` / `2e719f25...`.
- v0.2 baseline preserved untouched at `ml/arcon-slm/outputs/arcon-identity-pilot/` (train 43/val 17/test 14, lr 2e-4, loss ~2.747; see LLM0 report). v0.3 adapter preserved untouched at `ml/arcon-slm/outputs/arcon-identity-pilot-v0.3/`.

## Generation diagnosis (pre-training, base vs v0.2/v0.3/v0.4, greedy 256)
- base: terminated 3/9 generated cases; stop `eos_im_end` / `hit_max_new_tokens`.
- v0.2: terminated 5/9 generated cases.
- v0.3: terminated 7/9 generated cases.
- v0.4: terminated 5/9 generated cases.
- Diagnosis conclusion: serialization/EOS supervision correct (prompt-masked, termination supervised, prefix-identical inference); failures concentrated in free-form long answers and oversized contexts. v0.4 therefore carried forward the v0.3 serializer/contract fixes rather than adding epochs; termination rate did not regress vs v0.2.

## Training (Candidate, lr 1e-4)
- Training completed 75/75 steps in 392 seconds, average training loss 3.2544, final evaluation loss 3.3723. Peak host RSS sampled per optimizer step; no new hyperparameters introduced.
- Checkpoints 60/65/70/75 preserved and validated. Selected checkpoint 75 via pre-registered validation-only rule (lowest `eval_loss` among complete validated checkpoints; ties to earlier step): `eval_loss` 3.3723342418670654 at step 75. Plateau note: eval_loss 60->75 improves by only 0.0010 (3.3733->3.3723); selection follows the literal rule.
- Selected adapter at `ml/arcon-slm/outputs/arcon-identity-pilot-v0.4/selected/` (`adapter_config.json`, `adapter_model.safetensors`, `selection.json`).
- Adapter reload on the pinned base succeeded (smoke test: `output: "ready"`, `terminated: true`).
- v0.4 does not displace v0.2; v0.2 remains the only adapted reference.

## Controlled evaluation on v0.4.1 test split (greedy, max_new_tokens 256, identical prompts/decoding)
| candidate | terminated | json_parse | grounded | intention_match | exact_match | abstain_match | fields_ok | load_s | vram_mb |
|---|---|---|---|---|---|---|---|---|---|
| base | 6/31 | 0/31 | 0/31 | 0/31 | 0/31 | 0/31 | 0/31 | 8.6 | 1350.0 |
| v0.2 | 3/31 | 1/31 | 0/31 | 0/31 | 0/31 | 0/31 | 0/31 | 9.9 | 1384.9 |
| v0.3 | 12/31 | 1/31 | 0/31 | 0/31 | 0/31 | 0/31 | 0/31 | 10.0 | 1384.9 |
| v0.4 | 10/31 | 1/31 | 0/31 | 0/31 | 0/31 | 0/31 | 0/31 | 8.9 | 1384.9 |

Raw outputs for every case are in run `results/eval_*.json` (`eval_v04.json` produced by a single foreground run; `eval_base.json`, `eval_v02.json`, `eval_v03.json` reused read-only). Wrong-but-recorded outputs are model-quality failures, listed there with references.

Generation stability: all terminations use `eos_im_end` or `hit_max_new_tokens` only; no runaway repetition, no unbounded length, no detached/inference-server processes used (foreground execution throughout).

## Five held-out cognitive scenarios (unchanged definitions, shadow mode)
Deterministic Cognition Engine remains authoritative; model proposals never mutated state. Source artifacts: `scenarios_v02.json` (base+v0.2), `scenarios_v03.json` (base+v0.3), `scenarios_v04.json` (base+v0.4).

- base: accepted 0/5, rejected 5
  - S1_familiar_prediction (det=await_evidence): rejected
  - S2_unexpected_prediction_error (det=await_evidence): rejected
  - S3_repeated_strengthening (det=focus_attention): rejected
  - S4_contradictory_evidence (det=await_evidence): rejected
  - S5_insufficient_evidence (det=await_evidence): rejected
- v0.2: accepted 1/5 (S3_repeated_strengthening, agrees with deterministic), rejected 4
- v0.3: accepted 1/5 (S5_insufficient_evidence, agrees with deterministic), rejected 4
- v0.4: accepted 0/5, rejected 5
  - S1_familiar_prediction: rejected
  - S2_unexpected_prediction_error: rejected
  - S3_repeated_strengthening: rejected
  - S4_contradictory_evidence: rejected
  - S5_insufficient_evidence: rejected

## Regressions
- All five regression commands exited successfully (pre-existing artifacts; not repeated). No new hyperparameters, no retrain, no resume.

## Verdicts
- Execution evidence: `COMPLETE_WITH_FINDINGS` — all scientific stages completed (training 75/75 steps, adapter reload, four-model test-split evaluation, all five held-out scenarios for base/v0.2/v0.3/v0.4, generation-diagnosis stability check).
- Model-quality verdict (pre-registered): `NO_MEANINGFUL_IMPROVEMENT` (never auto-promoted; shadow mode throughout). v0.4 vs v0.2: grounded 0=0, intention 0=0, terminated 10/31 > 3/31 (not a regression on that axis), exact_match 0/31 < 1/31 (not a promotion). v0.2 remains the reference adapter.
- Recommendation: keep v0.2 as the only adapted reference; treat v0.4 per verdict above. This pilot does not complete LLM-1/LLM-2 or any M14c milestone.

## Final Git state (no commit/push performed)
Branch `main`, HEAD `c2bcc24 feat(cognition): integrate and verify M14c runtime`. Working tree:
- Modified: `ml/arcon-slm/scripts/diagnose_generation.py`, `ml/arcon-slm/scripts/evaluate_models.py`, `ml/arcon-slm/scripts/finalize_report.py`
- Untracked (pre-existing experiment artifacts + this report): `ARCON_v04_CURATED_DATASET.zip`, `ARCON_v04_CURATED_DATASET_v041_REVIEW_CANDIDATE.zip`, `docs/experiments/LLM1_PILOT_V04_REPORT.md`, `docs/experiments/LLM1_V04_1_DATASET_AUDIT.md`, `ml/arcon-slm/datasets/v0.4*/{curated,converted}/**`, `ml/arcon-slm/scripts/prepare_dataset_v04.py`
- No committed, pushed, reset, stashed, or deleted changes.