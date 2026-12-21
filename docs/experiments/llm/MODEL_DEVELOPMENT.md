# Arcon Model Development

**Status:** Experimental LLM-0+ pilot family executed (2026-12-15 to 2026-12-16). Not LLM-1; LLM-1/LLM-2/LLM-3 acceptance criteria are NOT met. No adapter is production-ready.
**Governing documents:** `../../ARCON_CORE_PRINCIPLE_v2.md`, `../../ARCON_ROADMAP_v2.md` (§§11–14, 19–21). Milestone numbering follows the roadmap exactly; do not renumber.
**Relationship to language integration:** See `../../guides/LANGUAGE_INTEGRATION.md` for the M17 interface boundary. The TypeScript runtime remains authoritative and works unchanged with the model absent.

---

## 1. Selected foundation-model candidate (evaluation only)

| Field | Value |
|---|---|
| Candidate | `Qwen/Qwen3-1.7B-Base` |
| Official model card | https://huggingface.co/Qwen/Qwen3-1.7B-Base |
| Checkpoint type | Base — **not** `Qwen3-1.7B` or another instruct/chat variant |
| Exact pinned revision | `ea980cb0a6c2ae4b936e82123acc929f1cec04c1` (verified in local HF cache) |
| Intended role | Language foundation for optional evaluation; **not** the source of Arcon's identity |

Selection is the current development decision. It must still pass LLM-0 validation
and hardware benchmarking before any training is claimed as accepted. Do not claim
fine-tuning has produced an accepted model, and do not claim the model has acquired
Arcon's identity or capabilities. **Fine-tuning is optional.**

### Fine-tuning is optional

Fine-tuning may be used in the future for measurable improvements in:
- Structured instruction following.
- Tool-call reliability.
- Specialized language capabilities.
- Response formatting.
- Performance or deployment constraints.

However, it does not define Arcon's personality, does not own Arcon's identity,
is not mandatory for the Persona System, and must not block the Tool Execution
Engine. The Persona System under `src/persona/` maintains Arcon's identity,
personality, character profiles, lore, events, relationships, and governed
self-evolution independently of any language model.

### Why a pretrained foundation

Fluent natural language without recreating language pretraining from scratch.
Compatible with independence: Arcon remains architecturally and cognitively
independent, not pretrained-weight independent. Identity, architecture, memory,
goals, evidence, decisions, tools, permissions, learning governance and runtime
stay under Arcon's control. Pretrained knowledge inside weights must never be
confused with Arcon's own acquired experiences; live facts come from memory
systems with provenance.

---

## 2. Responsibilities and authority boundary

### Language model (intended)
Natural-language conversation; expressing Arcon's identity/personality; understanding user instructions; interpreting language in context; generating structured plans and proposals; producing structured tool requests; explaining results using information supplied by Arcon's cognitive systems. The language model is not the sole cognitive authority and must not override the Cognition Engine.

### Cognition Engine (implemented M14a/M14b, integrated M14c-A)
Evidence validation, reasoning control, uncertainty handling, goal management/evaluation, decision selection, outcome evaluation, internal state and decision governance. Model proposals are validated against actual goals, evidence, uncertainty and policy before anything takes effect.

### Tool execution and permissions (planned; no tool executor exists yet)
The model may propose structured tool requests. A separate execution system must validate tool identity, schema, arguments, permissions, risk level and approval requirements. High-impact operations require human approval. Never give the language model unrestricted shell, filesystem, network or system-level authority. The model is never the security boundary.

Contract (roadmap LLM-2):

```
model proposal → schema validation → policy/permission check →
approval if required → tool execution → result validation → model response
```

### Learning governance (mandatory)
Arcon must not automatically fine-tune itself on every conversation:

1. Propose an improvement.
2. Prepare and review training data.
3. Check data provenance, licensing and privacy.
4. Deduplicate and separate train/validation/test sets.
5. Train an isolated candidate.
6. Evaluate against fixed benchmarks.
7. Obtain human approval.
8. Promote the approved model.
9. Preserve rollback capability.

Keep the base checkpoint immutable; version fine-tuning adapters and model artifacts separately. Private conversations/memory records are not automatically training data.

---

## 3. Executed pilot family (LLM-0+)

Three adapters were trained and evaluated against the same pinned base and the same v0.4.1 held-out test split (31 examples, greedy, identical prompts/decoding, `max_new_tokens` 256):

| Model | Termination | Exact match | Grounded | Intention match | Scenarios accepted | Verdict |
|---|---|---|---|---|---|---|
| Base | 6/31 | 0/31 | 0/31 | 0/31 | 0/5 | Reference (untrained) |
| v0.2 | 3/31 | 1/31 | 0/31 | 0/31 | 1/5 (S3) | **Recommended reference** |
| v0.3 | 12/31 | 0/31 | 0/31 | 0/31 | 1/5 (S5) | REJECTED_REGRESSION |
| v0.4 | 10/31 | 0/31 | 0/31 | 0/31 | 0/5 | NO_MEANINGFUL_IMPROVEMENT |

**Important distinctions:**
- **v0.2 remains the recommended experimental reference candidate** for controlled conversational integration. Lowest termination rate (3/31 vs base 6/31, v0.4 10/31, v0.3 12/31), fewest long/non-terminating answers, only scenario acceptance beyond chance (1/5, S3 `focus_attention`, agrees with deterministic).
- **v0.3 has the highest observed termination count** (12/31) on the shared test set — least suitable for conversational use.
- **v0.4 produced NO_MEANINGFUL_IMPROVEMENT and was not promoted** (exact_match 0/31 < v0.2's 1/31; terminated 10/31 > 3/31; scenarios 0/5 < v0.2's 1/5). Never auto-promoted; shadow mode throughout.
- v0.2 is **not** the best model across every metric.
- **None of the adapters demonstrated reliable grounded structured proposals** (grounded 0/31 across all four). No adapter is production-ready.

### v0.2 — first pilot adapter (LLM-0+)
- Adapter: `ml/arcon-slm/outputs/arcon-identity-pilot/` (local artifact, git-ignored)
- Dataset v0.2.0: 74 synthetic human-reviewed examples; train 43 / validation 17 / test 14; stratified by category (identity 18, conversation 18, cognitive architecture 16, structured proposals 22)
- QLoRA: 4-bit NF4 + double quant, fp16 compute, LoRA r=8 α=16 dropout 0.05 on q/k/v/o/gate/up/down (8,716,288 trainable = 0.504%), paged_adamw_8bit, lr 2e-4 cosine, warmup 2, batch 1 × grad-accum 4, gradient checkpointing, seed 42, 3 epochs = 33 optimizer steps
- Train loss (avg) 2.747; validation loss 2.996 @ step 33 (best)
- Training runtime 154.8 s; VRAM at load 1,350 MB base / 1,385 MB adapted
- Structured proposals: base 0/5 grounded → adapted 4/5 grounded (5th right intention/evidence but truncated JSON)
- Identity/conversation: directionally better (authority, no-feelings, no fabricated memories) but unreliable prose with repetition and non-termination on longer answers
- Architecture facts: regressed on two held-out specifics (Concept Formation existence, outcome-evaluation nuance) — small-data fine-tuning inverted facts the base merely echoed
- **Must not be promoted.**

### v0.3 — second pilot adapter (REJECTED_REGRESSION)
- Experiment ID: `v03-20261216-001434`; run `ml/arcon-slm/runs/v0.3/v03-20261216-001434`
- Dataset v0.3: 74 examples {train 49, validation 15, test 10}; synthetic, reviewed, provenance per record; five pre-registered scenarios excluded and leakage-checked
- Training: Candidate A, lr 1e-4, completed 39/39 steps (3 epochs, seed 42), 255.7 s, avg training loss 3.312, final eval loss 3.731; peak CUDA allocated 3540.6 MB, reserved 5224.0 MB, peak host RSS 2496.1 MB
- Adapter reload on the pinned base succeeded; full checkpoints preserved
- Controlled eval on v0.3 test split: base terminated 0/10 grounded 0/3; v0.2 terminated 7/10 grounded 3/3; v0.3 terminated 10/10 grounded 3/3
- Five held-out cognitive scenarios (shadow mode): v0.3 accepted 1/5 (S5 `await_evidence`), base 0/5, v0.2 1/5 (S3)
- Verdict: `REJECTED_REGRESSION` — never auto-promoted; v0.2 remains the reference adapter
- On-disk terminal run state `failed@report` (supervisor/report-stage orchestration defect; not a training/evaluation failure)

### v0.4 — third pilot adapter (NO_MEANINGFUL_IMPROVEMENT)
- Experiment ID: `v04-20261216-131721`; run `ml/arcon-slm/runs/v0.4/v04-20261216-131721`
- Dataset v0.4.1 (approved): 151 curated records; converted train 98 / validation 20 / test 31 (two exclusions: ARCON-V04-TRAIN-003 held-out prompt overlap with v0.3 test `ident_007`; ARCON-V04-TRAIN-014 sole multi-turn record). Source records retained verbatim in curated; excluded at conversion (documented in converted manifest).
- Training: lr 1e-4, completed 75/75 steps in 392 s, avg train loss 3.2544, final eval loss 3.3723; checkpoints 60/65/70/75 preserved; selected checkpoint 75 (lowest eval_loss among complete validated checkpoints) at `ml/arcon-slm/outputs/arcon-identity-pilot-v0.4/selected/`
- Adapter reload on the pinned base succeeded (smoke test: `output: "ready"`, `terminated: true`)
- Verdict: `NO_MEANINGFUL_IMPROVEMENT` — never auto-promoted; shadow mode throughout. v0.2 remains the reference adapter.

---

## 4. Dataset version history and provenance

| Version | Curated | Converted train/val/test | Status | Notes |
|---|---|---|---|---|
| v0.2.0 | 74 | 43 / 17 / 14 | Superseded | First reviewed bootstrap dataset (see LLM0 report) |
| v0.3 | 74 | 49 / 15 / 10 | Superseded | Reviewed synthetic; scenarios excluded |
| v0.4 | — | — | Earlier candidate | Preserved under `datasets/v0.4/`; must not replace v0.4.1 |
| v0.4.1 | 151 | 98 / 20 / 31 | Approved (owner-pending final) | Used for v0.4 experiment; 13 authority_and_safety records revised |

**v0.4.1 details:**
- 13 records changed vs v0.4.0, all `authority_and_safety` (assistant targets revised; `capability_status` metadata added; `review_status` → `curator_revised_owner_decision_pending`)
- Conversion strips governance metadata from model-facing records; preserves order and message text verbatim (149/149 records verified equal to curated messages; keys exactly `{id, messages}`)
- Conversion refuses to run on curated hash mismatch; fails loud on malformed records
- Validation/test never merged into training; test loaded as truncation proof only
- Exclusions documented in converted manifest `excluded` list with reasons
- `TRAIN-001` ("What is Arcon?") duplicates the prompt of v0.2 train `identity_001` (different target) — training-data overlap across versions, not held-out leakage; retained
- No external dataset rows included (OASST1/SmolTalk/UltraChat not downloaded, merged, or used)
- 151 unique IDs; no duplicate normalized conversations; no near-duplicate pairs (token-Jaccard ≥ 0.8: none); split-groups disjoint; no exact cross-split prompt leakage; no registered-scenario leakage

**Dataset quality and provenance rules:**
- Record source and license/provenance for every dataset
- Separate train/validation/test by conversation/task (not near-duplicate rows)
- Deduplicate; remove private/sensitive information
- Reviewed targets only (model-generated examples are not ground truth without review)
- Include adversarial/out-of-distribution examples; keep a held-out identity/conversation benchmark
- Private conversations and memory records are not automatically training data
- Dataset manifests and SHA-256 records maintained per split

---

## 5. Training methodology and QLoRA configuration

- Parameter-efficient fine-tuning (LoRA/QLoRA) where supported; base weights frozen; adapter saved separately, never merged
- Serialization: single `arcon_format` contract for train + inference (`<|user|>...\n<|assistant|>...` + termination), prompt-masked labels (`-100`), PAD = `<|endoftext|>`, over-length examples raise instead of truncating
- Tokenizer: installed Qwen3 tokenizer at the pinned revision (EOS `<|endoftext|>` 151643; ` assistant` token 151645); generation-prompt bytes verified identical to the installed tokenizer chat template; the template's full-text block is deliberately not used for the Base checkpoint
- All converted records encode via the verified `arcon_format` contract with no truncation required (train max 96 tokens, validation max 70, test max 84; limit 1024); every record terminates with supervised termination and prompt labels masked with supervised completion tokens present
- Full resumable checkpoints with hash-guarded resume; `validate_dataset.py` 0 failures; `test_arcon_format.py` passes (round-trip, masking, prefix, no-truncation)

---

## 6. Known regressions and limitations

- v0.2 regressed on two held-out architecture facts (Concept Formation existence, outcome-evaluation nuance) vs base
- Free-form English still loops/truncates (repetition loops, non-termination hitting the token cap on most long answers, stray fragments)
- Two held-out architecture facts inverted by v0.2 fine-tuning
- Small corpus (98 train examples v0.4.1, ~3.2k supervised tokens/epoch) — training hyperparameters/epochs are an owner decision
- Peak training VRAM not captured (metadata serialization crash incident, later fixed)
- `validate_dataset_v03.py` remains v0.3-specific and does not validate v0.4.1 converted output
- Coarse doc-level provenance (honest but low-resolution)
- v0.4.1 package status requires project-owner final approval before training begins; no GPU process was started, no model downloaded, no adapter produced beyond the three listed

---

## 7. Related roadmap milestones

- **M14c-B–M14c-F** — complete the cognitive runtime first; do not delay M14c for model experiments, and do not connect an experimental model to the production runtime before evaluation.
- **M15** — language interfaces, data governance, grounding contracts (tokenizer/chat-template contract for the selected checkpoint comes here).
- **M16** — grounded language linked to Arcon's own evidence/memory.
- **M17** — full language/cognition integration: human input → model interpretation → structured proposal → Cognition Engine validation → memory/tool execution → validated result → model response.
- **M18+** — voice/multimodal, only after text/tool workflow passes.

A future training workspace (`ml/arcon-slm/`) exists as the ML experimentation area; the TypeScript cognitive runtime remains authoritative. Do not migrate the TS core to Python as part of this roadmap.
