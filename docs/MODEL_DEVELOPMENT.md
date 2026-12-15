# Arcon Model Development

Status: **experimental pilot executed (2026-12-15) — LLM-0+ pilot, not
LLM-1**. A first QLoRA adapter (`arcon-identity-pilot`) was trained on a
74-example reviewed bootstrap dataset and measured against the untouched
base model, then connected in shadow mode through a persistent NDJSON
worker for five pre-registered cognitive scenarios. Results are mixed and
recorded honestly (proposals 4/5 grounded on held-out prompts vs base 0/5;
free-form English still loops/truncates and two held-out architecture
facts were inverted). The adapter is an experimental artifact and must
not be promoted. See `docs/experiments/LLM0_TRAINING_REPORT.md` and
`docs/experiments/LLM_COGNITIVE_INTEGRATION.md`. LLM-1/LLM-2/LLM-3 and
M14c-B/M14c-F acceptance criteria are **not** met by this pilot.

Authoritative sources: `docs/ARCON_CORE_PRINCIPLE_v2.md` and
`docs/ARCON_ROADMAP_v2.md` (§§11–14, 19–21). Milestone numbering here follows
the roadmap exactly; do not renumber.

Second source of truth for claims: the TypeScript runtime now contains a
shadow-mode adapter + transport (`src/llm/`, disabled by default) that can
only propose validated structured output; the deterministic pipeline
remains authoritative and works unchanged with the model absent. Anything
below marked LLM-1–LLM-3/M15/M16/M17 remains future work until its
acceptance criteria pass.

## 1. Selected foundation-model candidate

- **Candidate:** `Qwen/Qwen3-1.7B-Base`
- **Official model card:** https://huggingface.co/Qwen/Qwen3-1.7B-Base
- **Checkpoint type:** Base — **not** `Qwen3-1.7B` or another
  instruction-tuned/chat variant.
- **Role intended:** Arcon's language foundation, to be fine-tuned
  specifically for Arcon's identity, conversational behaviour, English
  communication, instruction following, structured planning proposals, and
  eventually structured tool interaction.

Selection is the current development decision. It must still pass LLM-0
validation and hardware benchmarking before any training. Do not claim
fine-tuning has happened, and do not claim the model has acquired Arcon's
identity or capabilities.

### Why a pretrained foundation

Fluent natural language without recreating language pretraining from scratch.
Compatibility with independence: Arcon remains architecturally and
cognitively independent, not pretrained-weight independent. Identity,
architecture, memory, goals, evidence, decisions, tools, permissions,
learning governance and runtime stay under Arcon's control. Pretrained
knowledge inside weights must never be confused with Arcon's own acquired
experiences; live facts come from memory systems with provenance.

## 2. Responsibilities and authority boundary

### Language model (intended)

Natural-language conversation; expressing Arcon's identity/personality;
understanding user instructions; interpreting language in context;
generating structured plans and proposals; producing structured tool
requests; explaining results using information supplied by Arcon's cognitive
systems. The language model is not the sole cognitive authority and must not
override the Cognition Engine.

### Cognition Engine (implemented M14a/M14b, integrated M14c-A)

Evidence validation, reasoning control, uncertainty handling, goal
management/evaluation, decision selection, outcome evaluation, internal
state and decision governance. Model proposals are validated against actual
goals, evidence, uncertainty and policy before anything takes effect.

### Specialized cognitive systems (implemented where noted)

Working Memory, Episodic Memory, Semantic Memory, Memory Consolidation,
Attention, Concept Formation, Association, Prediction, Learning,
Motivation, Curiosity, Goal System, Evidence Retrieval, Reasoning Engine,
Decision System, Outcome Evaluator. Each retains its own responsibilities;
fine-tuning does not replace them.

### Tool execution and permissions (planned; no tool executor exists yet)

The model may propose structured tool requests. A separate execution system
must validate tool identity, schema, arguments, permissions, risk level and
approval requirements. High-impact operations require human approval. Never
give the language model unrestricted shell, filesystem, network or
system-level authority. The model is never the security boundary.

Contract (roadmap LLM-2):

`model proposal → schema validation → policy/permission check → approval if
required → tool execution → result validation → model response`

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

Keep the base checkpoint immutable; version fine-tuning adapters and model
artifacts separately. Private conversations/memory records are not
automatically training data.

## 3. LLM-0 — Foundation Model Validation

Selected candidate: `Qwen/Qwen3-1.7B-Base`. No fine-tuning in this stage.

Before training, verify and benchmark:

- Exact checkpoint revision/hash and license (from the model card).
- Architecture, tokenizer and chat-template requirements.
- Local inference on the target machine, including latency and stability.
- QLoRA/LoRA feasibility and tooling support.
- Actual VRAM usage, sequence lengths, batch sizes, quantization and
  gradient accumulation that are feasible — measured, never assumed.
- Reproducible training environment.
- Arcon-specific evaluation benchmarks, defined before selection freezes.
- Comparison against the original (untouched) base model.

Primary development hardware:

- NVIDIA RTX 3050 Laptop GPU, 6 GB VRAM
- 16 GB system RAM
- Intel i5 13th generation
- Windows 11

Acceptance (roadmap §11): candidate comparison notes with sources/licenses,
reproducible inference benchmark on the actual machine, selected base
checkpoint and exact revision/hash, documented quantization/runtime
configuration, known-good untouched base checkpoint, clear selection reason.
If Qwen fails validation, record why and re-run selection — do not silently
swap checkpoints.

## 4. LLM-1 — Arcon Identity and Language Adaptation

Fine-tune (start parameter-efficient: LoRA/QLoRA; keep base immutable,
adapters separate) for:

- Arcon's identity, purpose, architecture and actual capabilities.
- Consistent personality expressed through concrete conversational examples.
- Natural, fluent English conversation and instruction following.
- Context-sensitive responses; asking clarifying questions when needed.
- Appropriate uncertainty, admitting mistakes, concise technical explanation.
- Accurate self-description including limitations; distinguish implemented
  capabilities from planned ones; never claim live facts without retrieval.
- Refusal/escalation patterns for unsupported or unsafe requests.

Dataset rules: record source/license/provenance for every dataset; separate
train/validation/test by conversation/task (not near-duplicate rows);
deduplicate; remove private/sensitive information; reviewed targets only
(model-generated examples are not ground truth without review); include
adversarial/out-of-distribution examples; keep a held-out identity/
conversation benchmark. Do not train claims of consciousness or
undemonstrated capabilities.

Acceptance: consistent Arcon identity across varied prompts; English quality
improves over the unadapted base on the held-out benchmark; no material
regression in instruction following or safety; adapter loadable, disableable
and rollback-able independently.

## 5. LLM-2 — Structured Planning and Tool Interaction

Train and evaluate, against registered tools only (explicit schemas,
argument constraints, permission levels, expected outputs):

- Structured output and correct tool selection.
- Schema-valid arguments; recognizing missing arguments and asking for
  clarification instead of inventing values.
- Multi-step planning proposals with dependent calls sequenced correctly.
- Tool-result interpretation; deciding what information is still missing.
- Error recovery (tool errors, permission denials, partial completion).
- Verification before reporting success — never claim a tool succeeded
  before an execution result exists; stop when complete.

Do not train hidden/private chain-of-thought as a requirement. Prefer
structured plans, concise rationales, tool arguments, verification steps and
final answers.

Acceptance: strict schema validation passes; unauthorized calls rejected by
runtime controls regardless of model output; measurable improvement over the
base model on held-out tool tasks. Bounded plans, small tool catalogue
first; plans remain observable, cancellable and auditable, and are evaluated
by the Cognition Engine.

## 6. LLM-3 — Evaluation and Controlled Improvement

Fixed, versioned evaluation across:

- English fluency/coherence; Arcon identity consistency; instruction
  adherence; clarification behaviour.
- Tool selection/argument accuracy; multi-step plan completion.
- Grounded factuality with supplied context; unsupported-claim/hallucination
  rate.
- Safety/permission-boundary compliance.
- Latency, VRAM/RAM use and stability on target hardware.
- Regression against the original base and the previous approved adapter.

Maintain immutable base checkpoint/revision, versioned adapters, dataset
manifests/hashes, training configuration/environment, evaluation reports and
benchmark versions, model card/change log, known-good promoted version and
rollback instructions. Update protocol:

`propose → prepare and review data → train candidate → automated evaluation →
human review → promote → monitor → rollback`

The candidate must demonstrate measurable improvement before promotion.
Promotion must be reproducible and reversible without changing Arcon's
memory or cognitive-engine state. Do not continuously fine-tune on raw
conversations.

## 7. Related roadmap milestones

- **M14c-B–M14c-F** — complete the cognitive runtime first; do not delay
  M14c for model experiments, and do not connect an experimental model to
  the production runtime before evaluation.
- **M15** — language interfaces, data governance, grounding contracts
  (tokenizer/chat-template contract for the selected checkpoint comes here).
- **M16** — grounded language linked to Arcon's own evidence/memory.
- **M17** — full language/cognition integration: human input → model
  interpretation → structured proposal → Cognition Engine validation →
  memory/tool execution → validated result → model response.
- **M18+** — voice/multimodal, only after text/tool workflow passes.

A future training workspace (roadmap suggests `ml/arcon-slm/`) does not exist
yet and must not be described as current structure.
