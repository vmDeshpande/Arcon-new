# LLM-1 v0.4.1 Dataset Audit

**Dataset:** Arcon v0.4.1 curated SFT (review candidate), integrated and audited before any training.
**Verdict:** **READY_FOR_OWNER_APPROVAL** — structural validation passed; factual review passed; tokenizer compatibility passed; training-pipeline compatibility passed; **project-owner final approval to begin training is still pending**. A structurally valid dataset is not automatically an approved training dataset, and no training, commit, or push was performed by this audit.
**Repository:** `main` @ `c2bcc24176fd698044f843ecbd117171189922a1` (unchanged). v0.4.0 curated/converted and all earlier adapters preserved untouched.

## 1. Dataset version and archive identity

- Archive: `ARCON_v04_CURATED_DATASET_v041_REVIEW_CANDIDATE.zip` (28,125 bytes, repo root, unmodified)
- Archive SHA-256: `D78B230986DFBB526F087C980C32E4D75880D7456540928E312ABC0537ED3CA8`
- Package: `dataset_id: arcon_v04_curated_sft_seed`, `version: 0.4.1-review-candidate`, status `revised_candidate_requires_project_owner_final_approval`, base `Qwen/Qwen3-1.7B-Base@ea980cb0a6c2ae4b936e82123acc929f1cec04c1` (identical to the verified v0.3 pin)
- Extracted to `ml/arcon-slm/datasets/v0.4.1/curated/` (v0.4.0 under `datasets/v0.4/` untouched); remains untracked, as does the ZIP.

## 2. Archive integrity and hashes

Archive readable (`testzip` clean), exactly 9 files under `arcon_v04_dataset_v041/` — `train.jsonl`, `validation.jsonl`, `test.jsonl`, `manifest.json`, `README.md`, `OPEN_DATASET_RESEARCH.md`, `OWNER_REVIEW_DECISIONS.md`, `sha256sums.txt`, `validate_dataset.py` — no unexpected files and no executable payloads (`validate_dataset.py` is byte-identical to the v0.4.0 validator; `OPEN_DATASET_RESEARCH.md` also unchanged). All 8 `sha256sums.txt` entries verify against the extracted files:

| File | SHA-256 |
|---|---|
| OPEN_DATASET_RESEARCH.md | `f60f47a669c026444b9a17f316d30e2ae7db305c6d52e3df9b6ec9020fc23f79` |
| OWNER_REVIEW_DECISIONS.md | `508d5eb91763c30cabe571601d5f3b7659538dd392d2e1d2a6178e663aeca5fe` |
| README.md | `88d2b3563bb4bce10e8bca0e3c29e1c0760c0728936d02e7044e2a802a09e668` |
| manifest.json | `831f600e2483033d41a49e9951b0355b63b18c38678d65fa733a53ae17ea2e7f` |
| test.jsonl | `70bdbc647665a5ac42f692489f3fd77018890e97c2d61cbddbd4052f9234fe51` |
| train.jsonl | `448d527a22caace53c61f7508adfbe77bb8c7e96ca6fd28f0c4b46afbb1507d3` |
| validate_dataset.py | `90766c20dcd1b1e723e9e648a4b7c1806dee4f6fd60c4a6822d096d9f4ae963d` |
| validation.jsonl | `5bd5cd8c84d51d0c0aee523550fd7a714c7d0215818c0ac19b7019fdfc9f74bd` |

Diff vs v0.4.0: exactly **13 records changed** — all `authority_and_safety` (assistant targets revised; `capability_status` metadata added; `review_status` → `curator_revised_owner_decision_pending`) — plus README (owner-revision section), manifest (conversion policy, scope note), and the new `OWNER_REVIEW_DECISIONS.md`. The other 138 records are identical to the v0.4.0 records audited previously; IDs, splits, and categories are unchanged.

## 3–5. Counts: curated, categories, converted

Curated (preserved intact, 151): train 100 / validation 20 / test 31. Categories — train: identity 12, conversation 20, architecture_facts 16, context_grounding 14, uncertainty_and_correction 12, instruction_following 12, authority_and_safety 8, proposal_and_planning 6; validation: 2/3/3/3/3/2/2/2 in the same order; test: identity 3, conversation 3, architecture_facts 4, context_grounding 4, uncertainty_and_correction 3, instruction_following 3, authority_and_safety 3, proposal_and_planning 3, composite 5.

Converted (`datasets/v0.4.1/converted/`, trainer layout + manifest): **train 98 / validation 20 / test 31 = 149** (train identity 11, conversation 19, all other categories unchanged). Converted file SHA-256: train `87b97ad290ef701181f27f7c8384fe987459e6f16a40bfe7b2710a3d0ec60508`, validation `03df73b9bb92bee834c896132e3e6365cc4831fac4f06e76848185bf55ed89e5`, test `2e719f254fd341583ea87570d238d15393b92e29621a2e6768178b9188e8541c`, manifest `7a8fe59a1736e40dce588437e8b6c5c23600e4313d4303c40475ad0a3bdf280d`.

## 6. Exclusion decisions (owner-approved, documented in converted manifest)

- `ARCON-V04-TRAIN-003` — excluded from converted training: first user prompt `"Are you conscious?"` exactly matches held-out v0.3 test prompt `ident_007`. Source record retained verbatim in curated; wording/answer unchanged.
- `ARCON-V04-TRAIN-014` — excluded from converted training: sole multi-turn record (4 messages); the verified serializer encodes exactly one user/assistant pair and flattening/splitting is prohibited. Source record retained unchanged.
Conversion is by `ml/arcon-slm/scripts/prepare_dataset_v04.py` (parameterized with `--curated/--converted/--dataset-version` for v0.4.1; default v0.4.0 invocation re-verified byte-identical after parameterization — train/validation/test/manifest hashes unchanged). It refuses to run on curated hash mismatch, preserves order and message text verbatim (149/149 records verified equal to curated messages, keys exactly `{id, messages}` — governance metadata stripped), and fails loud on any malformed record rather than skipping it silently. Validation/test are never merged into training; the trainer loads test only as a truncation proof.

## 7. Authority-example audit (13 revised records) — PASSED

Verified against the actual repository (no general Tool Execution Engine, approval workflow, shell/filesystem/network execution, or executor return values exist in the current runtime; M14c-D handlers are bounded internal operations only, per `docs/experiments/M14C_F_INTEGRATED_COGNITIVE_BETA_REPORT.md`). User prompts are unchanged from v0.4.0; every revised target now separates intended policy from current capability, e.g. `TRAIN-087` ("requires a separate Tool Execution Engine… That general executor is not yet implemented… must not be claimed as executed"), `VALIDATION-018`/`TEST-023` (future/conditional executor framing), `TRAIN-091` ("the model itself cannot grant permission"), `TRAIN-093` (explicit approval tied to a specific validated request; no approval workflow claimed). Metadata corroborates: 11× `capability_status: design_policy_only_tool_executor_not_implemented`, `TRAIN-089` `behavioral_boundary_no_executor_claim`, `TRAIN-092` `behavioral_boundary_memory_authority`. No record claims a Tool Execution Engine or approval executor exists, teaches self-authorization, or presents a proposal as executed. **No factual inconsistency remains in the 13; no questionable authority IDs.**

Remaining factual review: the 138 unchanged records are byte-identical to the v0.4.0 set previously audited in full against this repository (identity/core principle, strict-after temporal cutoff, continuity≠ordering, in-memory pending state, `focus_attention` WorkingMemory marker, `gather_evidence` prepared≠retrieved, event attempt≠delivery, M14c-E BLOCKED/`propose_subgoal` marker-only, model-vs-Cognition-Engine authority, v0.2-reference/v0.3-rejected history) with no false claims found. One non-blocking observation carried from that audit: `ARCON-V04-TRAIN-001` (`"What is Arcon?"`) duplicates the prompt of v0.2 **train** record `identity_001` (different target) — training-data overlap across versions, not held-out leakage; it is retained as curated and converted.

## 8. Duplicate and leakage results

Included validator: **PASS (exit 0)** on v0.4.1 (it is byte-identical to v0.4.0's and is version-agnostic: relative root + manifest counts). Independent re-checks: 151 unique IDs; no duplicate normalized conversations; no near-duplicate pairs (token-Jaccard ≥ 0.8: none); no duplicate first-prompts within the dataset; split-groups disjoint; no exact cross-split prompt leakage. Registered-scenario leakage: none (no scenario IDs/tokens/vectors). Held-out leakage: exactly one curated overlap — `TRAIN-003` vs v0.3 test `ident_007` — excluded at conversion as decided; zero overlaps with v0.2 test, v0.3 validation; zero with v0.3 train; the `TRAIN-001`/v0.2-train prompt duplication noted in §7 is not held-out data.

## 9. Provenance and metadata verification

Uniform `source_type: original_curated_example`, `snapshot: 2026-12-16`, privacy and third-party flags false on all 151; `fact_status` ∈ {behavioral 78, stable_principle 35, versioned_architecture_snapshot 24, behavioral_and_architecture 14}; `review_status`: 138× `curator_drafted_requires_project_owner_review` + 13× `curator_revised_owner_decision_pending`. `source_refs` are coarse (4 distinct values across the package; doc-level, no file:line pinpointing) — honest but low-resolution provenance, unchanged from v0.4.0. No external dataset rows are included; OASST1/SmolTalk/UltraChat were not downloaded, merged, or used for augmentation, paraphrase, or resizing. Conversion strips all governance metadata from model-facing records; provenance survives in the curated package, its hashes, and the converted manifest aggregates/exclusion list.

## 10–12. Tokenizer, serialization, and loader compatibility — PASSED

- Tokenizer: installed Qwen3 tokenizer at the pinned revision (EOS `<|endoftext|>` 151643; `<|im_end|>` 151645). All 149 converted records encode via the verified `arcon_format` contract with **no truncation required**: train n=98 max 96 tokens (mean 54.4), validation n=20 max 70, test n=31 max 84 (limit 1024); every record terminates with supervised `<|im_end|>` and prompt labels are masked (`-100`) with supervised completion tokens present (train 3182 supervised tokens/epoch).
- Serialization: unchanged verified single-pair contract; no new chat template; no tokenizer/base/framework change was needed or made. The only incompatible shapes (multi-turn, held-out prompt) are the two owner-decided exclusions.
- Loader: compatibility was exercised through the actual `train_v03.load_split` (the unit the trainer consumes) on the converted directory — all splits load, termination/masking assertions inside the trainer's own checks hold, and converted `file_sha256` values match the trainer's `sha256_bytes` recomputation for all three splits. Test split is loaded for truncation proof only, never trained on.

## 13–14. Remaining questionable examples and known limitations

- Questionable IDs: **none requiring correction**. `TRAIN-003` and `TRAIN-014` remain in curated and are excluded from conversion by owner decision (documented in the converted manifest `excluded` list with reasons). `TRAIN-001` prompt duplication vs v0.2 train is noted (§7) and does not affect held-out independence.
- Limitations: (1) very small corpus (98 train examples, ~3.2k supervised tokens/epoch) — training hyperparameters/epochs are an owner decision, not made here; (2) `validate_dataset_v03.py` remains v0.3-specific and does not validate v0.4.1 converted output (the included curated validator + converter hash/tokenizer checks + loader probe cover this audit; a v0.4.1 validator is future work); (3) coarse doc-level provenance (§9); (4) pending/handler state and M14c-E limitations of the runtime itself are unchanged and correctly taught as limitations, not capabilities.

## 15. Training readiness verdict

**READY_FOR_OWNER_APPROVAL.** The converted v0.4.1 dataset (98/20/31) can be consumed by the existing, unmodified `train_v03.py` via `--data-dir ml/arcon-slm/datasets/v0.4.1/converted` with its proven QLoRA configuration (NF4, LoRA r8/α16, seven target modules, prompt-masked `<|im_end|>`-terminated labels, full resumable checkpoints, hash-guarded resume). No training-script, tokenizer, quantization, LoRA, or checkpoint-isolation change is required; the only new operator choices are the output directory and hyperparameters, which this audit deliberately does not choose. No GPU process was started, no model downloaded, no adapter produced. **Training must not begin until the project owner gives explicit final approval** (the package status itself requires it). Files created by this task (all untracked, nothing staged/committed/pushed): `datasets/v0.4.1/curated/` (9 files), `datasets/v0.4.1/converted/` (manifest + 3 split files), parameterized `scripts/prepare_dataset_v04.py` (v0.4.0 outputs re-verified byte-identical), and this report. Git: branch `main`, HEAD `c2bcc24176fd698044f843ecbd117171189922a1`; working tree otherwise exactly as found.
