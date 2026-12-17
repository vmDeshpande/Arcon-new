# Arcon Development Roadmap

## Post-M14c-E: Cognitive Runtime, Foundation-Model Adaptation, and Arcon Language Intelligence

**Roadmap version:** 2.0\
**Date:** 16 December 2026\
**Repository:** `Arcon-new`\
**Current milestone:** M14c-F **COMPLETE_WITH_LIMITATIONS** (M14c-E remains BLOCKED); M17 Phase 1 **COMPLETE**; M17 Phase 2 **COMPLETE** (smoke-tested against local v0.2 adapter); M17 Phase 3 **COMPLETE_WITH_LIMITATIONS** (typed EvidenceBundle contract enforced, CognitiveContextProvider wired, ShadowModeSession invoked via `propose()`, authority boundaries preserved; deterministic comparison requires correlated decision; live local-model verification not completed); M17 Production bridge **COMPLETE** (ArconLanguageBridge connects Arcon cognitive runtime to LanguageInterface via CognitiveContextProvider, feature flag default OFF; no adapter promoted to production). M15-A **COMPLETE** (language architecture and data contracts); M15-B **IN PROGRESS** (language data collection and provenance).\
**Development philosophy:** Beta First, Sophistication Later

------------------------------------------------------------------------

## 1. Vision and governing principle

Arcon is a locally controlled developmental cognitive agent. It combines a
specialized cognitive architecture, persistent memory, perception and
learning systems with a language model adapted specifically for Arcon.

**Arcon is not required to train every neural parameter from random
initialization.** Given the available hardware, Arcon may use a pretrained
foundation model as its language foundation and fine-tune it for Arcon's
identity, personality, communication style, instruction following,
planning proposals and structured tool use.

> **Arcon must remain architecturally and cognitively independent, not
> necessarily pretrained-weight independent.** It owns and controls its
> cognitive architecture, memory, goals, evidence, decisions, tool
> permissions, runtime and model lifecycle. A locally deployed,
> Arcon-adapted foundation model is an allowed component, not the
> authority over the entire agent.

### Non-negotiable engineering rules

1. **Pretrained models are permitted.** A suitable base model may be
   selected and adapted for Arcon. Model provenance, license, base
   revision, quantization, tokenizer, adapters, datasets and training
   configuration must be documented.
2. **Local-first operation.** Core conversation and cognitive workflows
   must be designed to run locally. No external LLM API may be a
   mandatory inference or decision dependency.
3. **Arcon-specific adaptation.** The deployed language model must be
   evaluated and adapted for Arcon's identity, personality, English
   conversation, instruction following, planning proposals and tool
   schemas. A generic model with only a system prompt is not the final
   target.
4. **Cognitive authority remains outside the language model.** The
   Cognition Engine validates evidence, manages goals and decisions,
   applies uncertainty and safety rules, and controls learning. The
   language model can interpret, explain and propose; it cannot
   unilaterally override those systems.
5. **Memory independence.** Episodic, semantic and procedural memories
   remain in Arcon-controlled stores. Model weights are not authoritative
   or current memory. Dynamic facts and experiences must be retrieved
   from the appropriate engines.
6. **Controlled tool execution.** The language model emits structured
   tool requests. A separate Tool Execution Engine validates schemas,
   permissions, arguments and risk before execution. High-impact actions
   require explicit approval.
7. **Model updates are governed.** Fine-tuning and adapter updates must
   be reproducible, evaluated, versioned and reversible. Initially use
   the process: propose → prepare data → train candidate → evaluate →
   human approval → promote → rollback if needed.
8. **Data governance.** Training data must have provenance, appropriate
   rights, privacy filtering and train/validation/test separation.
   Private conversations and memory records are not automatically
   training data.
9. **Evidence over confidence.** Fluent language, a high model score or
   lower training loss does not establish factual correctness,
   understanding or safe tool use.
10. **Honest capability claims.** Do not claim consciousness, human-like
    understanding, or capabilities that have not been demonstrated.
11. **Beta First, Sophistication Later.** Prefer the smallest reliable
    implementation that meets acceptance criteria. Do not delay useful
    integration for speculative sophistication.

### What "independent" means in Arcon

- Arcon owns its memory, evidence, goals, cognitive state and decision
  lifecycle.
- Arcon controls which tools exist and what each tool is allowed to do.
- Arcon can operate its core runtime without depending on a remote AI
  provider.
- The adapted language model is replaceable and versioned; it is not the
  source of truth for Arcon's identity or live state.
- The Cognition Engine and specialized engines continue to operate
  independently of any one language-model checkpoint.

### Relationship to the original research

The developmental research remains useful for sensorimotor grounding,
statistical learning, cross-situational associations, receptive language,
curiosity, memory consolidation and progressive capability development.
Its suggestion to use a small pretrained language model is now compatible
with the governing principle. Any external model or dataset must still
meet licensing, privacy, local-operation and evaluation requirements.

The old blanket prohibition on pretrained LLMs/language models and the requirement
that the conversational model be randomly initialized are superseded by
this version of the core principle.

------------------------------------------------------------------------

## 2. Where we are now

### Completed foundation: M1--M14c-E

The existing architecture includes:

-   Observation processing and WorkingMemory.
-   Attention and concept formation.
-   Association and prediction.
-   Learning and PatternStore.
-   Episodic and semantic memory.
-   Memory consolidation.
-   Motivation, curiosity, and goal lifecycle.
-   M14a EvidenceRetriever and ReasoningEngine.
-   M14b DecisionSystem and OutcomeEvaluator.
-   M14c-A CognitiveRuntimeAdapter integrated after the existing goal
    lifecycle.
-   M14c-B TemporalEvidenceAdapter: bounded strict-after-cutoff retrieval
    over EpisodicMemory with validated timestamps, deterministic
    (timestamp, id) ordering, malformed-row counting, and honest
    contiguous/filtered/unknown continuity.
-   M14c-C PendingDecisionStore/Lifecycle: bounded in-memory retention of
    eligible selected decisions (20 pending, 50-observation wait, 100-episode
    window), decision-bound evaluation through TemporalEvidenceAdapter +
    OutcomeEvaluator on later observations, publish-once `DECISION_EVALUATED`
    terminal feedback, and deterministic inconclusive expiry.
-   M14c-D InternalIntentionDispatcher: eligibility-gated, bounded handlers
    over verified APIs (WorkingMemory focus marker, EvidenceRetriever
    retrieval, ReasoningEngine relationship/uncertainty investigation,
    prepared gather-evidence requests, await delegation to M14c-C);
    `propose_subgoal` remains marker-only for M14c-E.
-   M14c-E Guarded subgoal creation: **BLOCKED** --- inspection proved the
    existing contracts expose no subordinate creation path (`Goal` has no
    parent/depth fields; `createFromProposal`/`createUserGoal` cannot create
    a decision-bound subgoal without fabricating provenance; the wired
    runtime never seeds `bundle.goal`, so `propose_subgoal` is unreachable
    from `observe()`). Marker-only behavior is preserved and covered by
    dedicated tests; prerequisites to unblock are listed in
    `docs/COGNITIVE_RUNTIME.md` §8.
-   M14c-F Integrated cognitive Beta verification: **COMPLETE_WITH_LIMITATIONS**
    --- the complete lifecycle (observation → retrieval/reasoning →
    decision → marker/`DECISION_MADE` → pending registration/evaluation →
    intention handling → terminal feedback) is verified end to end through
    the real `Arcon.observe()` on temporary databases (scenarios A–J plus the
    five pre-registered scenarios), with strict temporal cutoffs, bounded
    pending/handler state, per-boundary failure isolation, and the full
    suite (629 tests) run in a disposable copy so no tracked/ignored
    database artifact was touched.
    `propose_subgoal` remains marker-only (M14c-E BLOCKED); pending state
    remains process-local; repository-wide TypeScript diagnostics remain
    pre-existing debt (880, zero semantic in M14c-F files).

M14c-A currently: - Reuses the already-recorded episode. - Retrieves
bounded evidence. - Runs bundle-supported reasoning operations. -
Generates and selects internal decision candidates. - Writes marker-only
`cognitive_result` entries. - Publishes `DECISION_MADE`. - Isolates its
failures from the normal observation return path. - Does not execute
intentions, create goals, or evaluate pending outcomes.

**Current next implementation step: M15-A (language contracts), with LLM-0
base-model research in parallel at the design level.**

The M14c-D run records 28 new InternalIntentionHandlers tests plus 290
related regression tests passing (EpisodicMemory, TemporalEvidenceAdapter,
PendingDecisionLifecycle, DecisionSystem, OutcomeEvaluator,
EvidenceRetriever, ReasoningEngine, CognitiveRuntimeAdapter/Integration,
FailureIsolation, Attention, WorkingMemory; temp/in-memory databases only).
The full suite was not rerun because it modifies tracked test database
artifacts. Repository-wide TypeScript diagnostics remain existing technical
debt (841 with `npx tsc --noEmit --skipLibCheck`, vs the 816 M14c-C
baseline; the delta is configuration-class lines in new files); M14c-D
reported zero semantic errors in its own files.

The M14c-E run records 9 new GuardedSubgoalCreation tests proving the
blocked/marker-only verdict, plus 373 related regression tests passing
(InternalIntentionHandlers, DecisionSystem, OutcomeEvaluator,
EvidenceRetriever, ReasoningEngine, TemporalEvidenceAdapter,
PendingDecisionLifecycle, EpisodicMemory, GoalSystem, CuriositySystem,
CognitiveRuntimeAdapter/Integration, FailureIsolation, Attention,
WorkingMemory, MotivationGoalsIntegration; temp/in-memory databases only).
Repository-wide TypeScript diagnostics are now 857 with
`npx tsc --noEmit --skipLibCheck` (vs the 841 M14c-D baseline; +16 TS1295
configuration-class lines in the new test file, zero semantic errors in
M14c-E changed files). The full suite was not rerun because it modifies
tracked test database artifacts.

The M14c-F run adds 19 integrated verification tests
(`tests/IntegratedCognitiveBeta.test.ts`, scenarios A--J through the real
`Arcon.observe()` plus labeled isolated lifecycle/dispatcher checks) and
records 407 targeted regression tests passing in the original tree and the
**complete suite passing (629 tests, 38 files)** in a disposable copy of the
working tree, with original database hashes unchanged. Repository-wide
TypeScript diagnostics are now 880 with `npx tsc --noEmit --skipLibCheck`
(vs the 857 M14c-E baseline; +23 TS1295 configuration-class lines in the new
test file, zero semantic errors in M14c-F files). No production code changed.

Before each new milestone, inspect the actual repository state. Do not
assume the remote repository contains the uncommitted local work.

------------------------------------------------------------------------

## 3. Architecture direction

Arcon's language capability is a coordinated subsystem, not the entire
cognitive architecture.

### Layer A — Arcon Language Model

A locally deployed pretrained foundation model adapted specifically for
Arcon. It is responsible for:

- Fluent English conversation and natural-language understanding.
- Arcon's conversational personality, identity presentation and style.
- Interpreting user instructions and producing structured interpretations.
- Generating multi-step plan proposals.
- Selecting among registered tools and producing schema-valid arguments.
- Explaining cognitive results in natural language.
- Following Arcon-specific policies and interaction patterns.

The base model supplies general linguistic capability. Fine-tuning
specializes its behaviour; it does not guarantee perfect obedience,
factuality or tool reliability. Runtime validation remains mandatory.

### Layer B — Cognition Engine

The Cognition Engine remains the cognitive authority. It is responsible
for:

- Evidence retrieval and provenance.
- Reasoning operations and contradiction handling.
- Decision evaluation and uncertainty.
- Goal lifecycle and prioritization.
- Outcome evaluation and learning control.
- Authorizing or rejecting model-proposed cognitive actions.

The language model may contribute candidate interpretations and plans.
The Cognition Engine evaluates them against actual evidence, state and
policy.

### Layer C — Specialized engines

Specialized engines own their respective state and operations:

- Episodic, semantic and procedural memory.
- Working memory and attention.
- Perception and input processing.
- Retrieval and evidence assembly.
- Prediction and learning.
- Tool registration and execution.
- Speech recognition and synthesis where integrated.

### Authority and data flow

`Human input → perception/input normalization → language model
interpretation → structured proposal → Cognition Engine validation →
specialized engine/tool execution → evidence and outcome → language
model response generation → human`

The language model does not directly access arbitrary operating-system
capabilities, write authoritative memory, invent tool results, or bypass
the Cognition Engine. It receives bounded context through explicit
interfaces. Tool outputs and memory results are returned as data with
provenance.

### Model lifecycle

The base model, tokenizer, quantization, fine-tuning datasets, adapters,
training scripts, evaluation results and promoted checkpoints are
versioned. Keep the base checkpoint immutable. Store Arcon-specific
adaptation separately where the training method permits it (for example,
LoRA adapters). Maintain a known-good deployment and rollback path.

------------------------------------------------------------------------

## 4. Roadmap overview

| Milestone | Focus | Main outcome |
|---|---|---|
| M14c-B | Temporal evidence adapter | Trustworthy chronological evidence and continuity |
| M14c-C | Pending decision lifecycle | Later evidence can be bound to and evaluate decisions |
| M14c-D | Internal intention handling | Safe, limited internal handlers |
| M14c-E | Guarded subgoal creation | Optional evidence-backed goal proposals |
| M14c-F | Integration verification | Integrated cognitive runtime Beta |
| M15 | Language foundations | Language interfaces, data governance, grounding contracts |
| LLM-0 | Base-model selection | Reproducible comparison and selection of local foundation models |
| LLM-1 | Arcon adaptation | Personality, identity, English conversation and instruction tuning |
| LLM-2 | Structured tool use and planning | Reliable schema-based tool proposals and multi-step plans |
| M16 | Grounded language and memory integration | Live context and language linked to Arcon's own evidence |
| LLM-3 | Evaluation and controlled improvement | Versioned adaptation, regression tests and rollback |
| M17 | Full language/cognition integration | Phase 1 **COMPLETE** (interface boundary, `src/llm/`, feature flag default OFF); Phase 2 **COMPLETE** (conversational model wiring via NDJSON transport + Python worker, response generation, conversational prompt contract v1, smoke-tested against v0.2 adapter on local GPU); Phase 3 **COMPLETE_WITH_LIMITATIONS** — typed `EvidenceBundle` contract enforced (no `unknown`, no `as never`), `CognitiveContextProvider` added to `LanguageInterface`, `converse()` returns `context_unavailable` when no context available, `ShadowModeSession` imported and invoked via `propose()` with `ModelWorker` as transport, `deterministicAgreement` null when no correlated decision supplied, authority boundaries preserved |
| M18+ | Voice and multimodal development | Staged speech, vision and richer interaction |

These are dependency milestones, not calendar promises. Each phase
advances only when its acceptance criteria pass. The language-model work
can proceed in parallel with M14c once interfaces and resource limits
are understood, but it must not destabilize the existing cognitive
runtime.

------------------------------------------------------------------------

# Part I --- Complete the M14c cognitive runtime

## 5. M14c-B --- Temporal evidence adapter

**Goal:** Give outcome evaluation trustworthy subsequent observations
without confusing relevance-filtered retrieval with chronological
continuity.

### Work

1.  Inspect `EpisodicMemory` timestamp-range APIs and actual ordering
    guarantees.
2.  Implement a bounded `TemporalEvidenceAdapter`.
3.  Retrieve episodes strictly after the decision-time cutoff.
4.  Validate observation timestamps and preserve epoch/time units.
5.  Handle duplicate IDs and equal timestamps deterministically.
6.  Establish whether the retrieved sequence is genuinely contiguous.
7.  Treat malformed, missing, or incomplete records conservatively.
8.  Do not claim `contiguous` merely because a returned list is sorted.
9.  Address the known risk that malformed episode rows can be silently
    dropped by deserialization. If completeness cannot be established,
    use `filtered` or `unknown`.

### Acceptance criteria

-   Pre-decision observations cannot become outcome evidence.
-   Exactly-at-cutoff observations remain ineligible.
-   Later observations can be retrieved.
-   Gaps cannot be mistaken for adjacent observations.
-   Missing or malformed evidence cannot create false success or
    failure.
-   Retrieval is bounded.
-   Existing M14a retrieval behavior remains unchanged.

**Deliverable:** Temporal evidence adapter, tests, and documented
continuity contract.

## 6. M14c-C --- Pending decision lifecycle

**Goal:** Retain selected decisions until enough later evidence exists
to evaluate them.

### Initial design

Prefer bounded in-memory state for the first integrated Beta.

Proposed initial limits for testing and tuning: - Maximum pending
decisions: 20. - Maximum observations waited per decision: 50. -
Chronological evidence window: at most 100 episodes.

These are provisional engineering limits, not facts or permanent
architectural commitments.

### Work

1.  Define a typed pending-decision record.
2.  Register eligible decisions after selection.
3.  Associate each record with its decision, selected candidate,
    reasoning results, and original evidence context.
4.  Feed genuinely later observations into evaluation.
5.  Use OutcomeEvaluator's existing cross-binding and temporal rules.
6.  Remove terminal decisions.
7.  Expire decisions after the configured wait/capacity limit.
8.  Prevent duplicate registration and duplicate feedback.
9.  Record why a decision expired or remains inconclusive.

### Acceptance criteria

-   Pending state is bounded.
-   Duplicate decisions are not registered twice.
-   Only decision-bound evidence is evaluated.
-   Expiration is deterministic and testable.
-   No absence of evidence is treated as failure.
-   No persistent database is introduced without demonstrated need.

**Deliverable:** PendingDecisionStore and outcome-loop tests.

## 7. M14c-D --- Internal intention handlers

**Goal:** Give selected intentions limited internal behavior.

Candidate mappings:

  -----------------------------------------------------------------------
  Candidate                           Initial handler
  ----------------------------------- -----------------------------------
  `focus_attention`                   Apply a bounded, explicit internal
                                      focus marker through a verified API

  `retrieve_memory`                   Request targeted internal evidence
                                      retrieval

  `investigate_relationship`          Request relationship-specific
                                      evidence

  `investigate_uncertainty`           Request evidence relevant to the
                                      uncertainty

  `gather_evidence`                   Prepare a bounded evidence request

  `propose_subgoal`                   Remain marker-only until M14c-E

  `await_evidence`                    Maintain or update pending-decision
                                      state
  -----------------------------------------------------------------------

### Safety requirements

-   Verify the actual target APIs before implementation.
-   Do not interpret an intention as a completed action.
-   Prevent recursive observation processing.
-   Bound repeated requests.
-   Preserve evidence provenance.
-   Isolate handler failures.
-   Do not add arbitrary shell, filesystem, network, or external tool
    execution.

### Acceptance criteria

Every implemented handler has explicit inputs, outputs, bounds, failure
behavior, and tests. Unsupported actions remain marker-only.

## 8. M14c-E --- Guarded subgoal creation

**Goal:** Decide whether and how a decision may propose a real goal.

This phase is conditional. It is not required to make the rest of M14c
useful.

Before implementation, inspect CuriositySystem and GoalSystem contracts.
Do not fabricate a `CuriosityProposal` merely to bypass existing
motivation or curiosity semantics.

If approved: - Require sufficient evidence and an eligible candidate. -
Block creation under contradiction/disputed evidence. - Deduplicate
against active goals. - Preserve decision and evidence provenance. - Use
existing GoalSystem APIs. - Make goal creation explicit and auditable.

If the existing APIs cannot support this without bypassing important
invariants, retain marker-only behavior and document the limitation.

**M14c-E outcome: BLOCKED (marker-only preserved).** Inspection of the
actual contracts showed no subordinate creation path: `Goal` and the
`goals` table have no parent/depth fields; `GoalSystem.createFromProposal`
requires a fully-formed `CuriosityProposal` (motivation signals/snapshot
that a `propose_subgoal` candidate does not carry) and would create an
immediately-active top-level curiosity goal discarding any parent link;
`createUserGoal` misattributes provenance to the user with empty evidence;
`CuriositySystem` exposes no decision-bound proposal factory; and the
wired runtime never seeds `bundle.goal`, so `propose_subgoal` is not even
generated from `Arcon.observe()`. Creating goals would therefore require
fabricating a proposal or inventing hierarchy rules outside `GoalSystem`.
M14c-E instead adds proof tests (`tests/GuardedSubgoalCreation.test.ts`)
that marker-only behavior holds under valid-parent, missing/completed-parent,
ineligible, duplicate, contradiction, and Arcon-wiring conditions, and lists
the subordinate-contract prerequisites needed to unblock creation in
`docs/COGNITIVE_RUNTIME.md` §8. M14c-F proceeds
with this limitation documented.

## 9. M14c-F --- Integrated cognitive Beta verification

**Goal:** Verify the complete M14c lifecycle.

### End-to-end scenarios

1.  Observation enters the existing pipeline.
2.  Existing cognitive processing completes.
3.  The recorded episode is reused.
4.  Evidence retrieval and reasoning run.
5.  A decision is selected or no-decision is returned.
6.  A safe internal intention is handled.
7.  A pending decision receives a later observation.
8.  Temporal eligibility and continuity are verified.
9.  Outcome feedback is produced.
10. Terminal pending state is removed.
11. Failures do not corrupt normal observation processing.

### Acceptance criteria

-   Existing M1--M14b behavior remains intact.
-   No duplicate episode or prediction recording.
-   No false outcome from pre-decision or non-contiguous evidence.
-   Pending state and histories remain bounded.
-   Failures are isolated and observable.
-   Full-suite verification is performed using a safe strategy that does
    not overwrite tracked database artifacts.
-   TypeScript diagnostics are reported honestly.

**M14c-F outcome: COMPLETE_WITH_LIMITATIONS.** The complete lifecycle is
verified end to end (19 new integrated tests through the real
`Arcon.observe()`, scenarios A--J; M14a/M14b/M14c-A behavior intact; strict
temporal cutoffs; pending expiry boundary; terminal feedback; bounded
state; failure isolation), and the complete suite (629 tests) was verified
in a disposable copy without touching database artifacts. Limitations:
M14c-E remains BLOCKED (marker-only `propose_subgoal`), pending/handler
state is process-local, and repository-wide TypeScript diagnostics remain
pre-existing debt (880).

**M14c completion means the cognitive runtime is integrated. It does not
mean Arcon has acquired natural language understanding.**

------------------------------------------------------------------------

# Part II --- Build Arcon's language foundations

## 10. M15 --- Language acquisition foundations

Do not begin by training a large neural model. First establish what
Arcon can observe, store, associate, and evaluate about language.

### M15-A --- Language architecture and data contracts **COMPLETE**

Design the language subsystem interfaces.

Define: - Language observation. - Audio/text input provenance. - Token
and segment records. - Lexical entry. - Word-to-concept association. -
Word-to-episode association. - Context and co-occurrence evidence. -
Grounding confidence and uncertainty. - Language-learning event. -
Evaluation example.

Keep lexical records separate from semantic memory where their
responsibilities differ. Link them through explicit references rather
than duplicating facts.

**Acceptance:** typed contracts and architecture documentation; no
neural training yet.

### M15-B --- Language data collection and provenance **IN PROGRESS**

Build a local, consent-aware data pipeline.

Requirements: - Explicit user control over recording and learning. -
Local storage by default. - Dataset/source provenance. -
Train/validation/test separation. - Deduplication. - Privacy filtering
and deletion support. - Reproducible preprocessing. - No automatic
inclusion of sensitive conversations. - No treating unverified
transcripts as ground truth.

The initial corpus may contain carefully selected text examples and
controlled interaction samples. Record the source and license for every
external dataset.

**Acceptance:** reproducible dataset manifest and preprocessing tests.

### M15-C --- Tokenization and segmentation interfaces

Inspect the tokenizer and chat template belonging to the selected
foundation model. Preserve tokenizer compatibility with the base
checkpoint; replacing its vocabulary is not part of initial fine-tuning.

Evaluate tokenization on Arcon's target English conversations and tool
schemas: sequence length, special-token handling, serialization,
round-trip correctness and context efficiency.

If Arcon later needs domain-specific symbols, evaluate carefully
controlled added-token experiments. Added tokens require deliberate
embedding initialization and training; adding a token does not give it
meaning automatically.

Keep Arcon's lexical segmentation and grounding records distinct from
the model tokenizer. A model token is a statistical unit, not
automatically a concept.

**Acceptance:** documented tokenizer/chat-template contract and
reproducible tokenization tests using the selected base model.

### M15-D --- Grounded lexical learning

Implement small, testable learning mechanisms before neural integration.

Potential capabilities: - Word co-occurrence tracking. - Statistical
segmentation. - Repeated-context association. - Cross-situational
word-to-referent learning. - Concept-linked lexical records. - Receptive
versus expressive vocabulary status. - Contradictory or ambiguous
grounding evidence.

Use controlled tasks first.

**Acceptance:** Arcon can learn and retrieve a small vocabulary from
supplied experiences, with provenance and uncertainty.

------------------------------------------------------------------------

# Part III — Select and adapt Arcon's foundation model

## 11. LLM-0 — Base-model research and selection

**Goal:** Select a capable, license-compatible foundation model that can
run locally on the available hardware and serve as the starting point
for Arcon-specific adaptation.

### Hardware target

Primary development machine:

- NVIDIA RTX 3050 Laptop GPU, 6GB VRAM.
- 16GB system RAM.
- Intel i5 13th Gen.
- Windows 11.

Do not assume that a particular parameter count will fit or perform
well. Inference memory depends on quantization, context length, KV cache,
runtime overhead and concurrent processes. Fine-tuning memory also
depends on optimizer state, activations, sequence length, batch size and
training implementation.

### Candidate evaluation

Research and benchmark a small shortlist of actively maintained,
permissively licensed or otherwise acceptable base models. Do not select
an instruct/chat checkpoint by default if a suitable base checkpoint is
available; compare both only when there is a clear reason.

Evaluate:

- English fluency and instruction following.
- Tool/function calling support or ability to learn structured output.
- Context-window behaviour and memory consumption.
- Quantized inference compatibility.
- Fine-tuning support (LoRA/QLoRA and available tooling).
- License and redistribution obligations.
- Model provenance, tokenizer and chat-template availability.
- Latency and stability on the actual laptop.
- Quality on a small Arcon-specific baseline test set.

The initial candidate must be small enough for practical local inference.
Do not assume that fine-tuning a model will make it substantially smaller
or erase its inherited knowledge and biases.

### Deliverables and acceptance

- Candidate comparison report with sources and license notes.
- Reproducible inference benchmark on the actual machine.
- Selected base checkpoint and exact revision/hash.
- Documented quantization and runtime configuration.
- Known-good untouched base checkpoint.
- Clear reason for selecting the candidate.

No fine-tuning is required in LLM-0.

## 12. LLM-1 — Arcon identity, personality and conversation adaptation

**Goal:** Adapt the selected base model so it behaves as Arcon in
conversation while preserving a clear distinction between learned
behaviour and live system state.

### Fine-tuning strategy

Start with parameter-efficient fine-tuning (LoRA or QLoRA) where
supported. Compare against prompt-only and, if resources permit, a
small full-fine-tuning experiment. Keep the original base weights
immutable and store adapters/configuration separately.

The training corpus should cover:

- Arcon's identity, purpose, architecture and actual capabilities.
- Personality traits expressed through concrete conversational examples.
- Natural, fluent English dialogue.
- Tone adaptation without losing the stable underlying character.
- Asking clarifying questions when necessary.
- Admitting uncertainty and correcting mistakes.
- Concise explanations and technical collaboration.
- Refusal and escalation patterns for unsupported or unsafe requests.
- Accurate self-description, including limitations.

Do not train a fictional self-image that claims consciousness or
capabilities not demonstrated by the implementation. Static architecture
facts can be taught through curated examples, but live runtime status
must come from actual system context and tools.

### Dataset requirements

- Record source and license/provenance for every dataset.
- Separate train, validation and test sets by conversation/task, not
  merely by randomly splitting near-duplicate rows.
- Deduplicate and remove private or sensitive information.
- Use reviewed target responses; do not treat model-generated examples
  as ground truth without review.
- Include adversarial and out-of-distribution examples.
- Keep a held-out Arcon identity and conversation benchmark.

### Acceptance

- Arcon identity is consistent across varied prompts.
- English conversation quality improves over the unadapted base on the
  held-out benchmark.
- It accurately distinguishes known capabilities from planned ones.
- It does not claim live facts without retrieving them.
- No material regression in general instruction following or safety.
- Adapter can be loaded, disabled and rolled back independently.

## 13. LLM-2 — Structured tool use and multi-step planning

**Goal:** Teach the model to propose correct tool calls and structured
plans while keeping execution outside the model.

### Tool interface

Expose only registered tools with explicit schemas, descriptions,
argument constraints, permission levels and expected outputs.

Train examples for:

- Choosing the correct tool for a request.
- Producing schema-valid arguments.
- Recognizing when required arguments are missing.
- Asking for clarification instead of inventing values.
- Sequencing dependent tool calls.
- Reading tool results and deciding what information is still missing.
- Reporting success only after receiving an execution result.
- Handling tool errors and permission denials.
- Stopping when the task is complete.

### Runtime contract

`model proposal → schema validation → policy/permission check →
approval if required → tool execution → result validation → model
response`

The model must never be treated as the security boundary. The executor
must validate every call regardless of how it was generated.

### Planning scope

Start with bounded plans and a small number of registered tools. The
Cognition Engine evaluates whether a proposed plan is supported,
consistent with goals and within policy. Multi-step execution should be
observable, cancellable and auditable.

### Acceptance

- Tool name and arguments pass strict schema validation.
- Missing information triggers clarification.
- Unauthorized calls are rejected by runtime controls.
- The model does not claim a tool succeeded before a result exists.
- Multi-step plans handle tool errors and partial completion.
- Held-out tool tasks show measurable improvement over the base model.

## 14. LLM-3 — Evaluation, improvement and model governance

**Goal:** Improve the adapted model without uncontrolled behavioural
drift.

### Evaluation dimensions

- English fluency and conversational coherence.
- Arcon identity consistency.
- Instruction adherence.
- Tool selection and argument accuracy.
- Multi-step plan completion.
- Clarification behaviour.
- Grounded factuality when context is supplied.
- Unsupported-claim and hallucination rate.
- Safety and permission-boundary compliance.
- Latency, memory use and stability on target hardware.
- Regression against the original base and previous approved adapter.

### Update protocol

`propose → prepare and review data → train candidate adapter →
automated evaluation → human review → promote → monitor → rollback`

Do not continuously fine-tune on raw conversations. New experiences
belong in memory first; only explicitly selected, reviewed and
privacy-cleared examples may enter a future training dataset.

Maintain:

- Immutable base checkpoint and revision.
- Versioned adapters.
- Dataset manifests and hashes.
- Training configuration and environment.
- Evaluation reports and benchmark versions.
- Model card/change log.
- Known-good promoted version and rollback instructions.

**Acceptance:** a candidate can be reproduced, compared against the
current model, approved, promoted and rolled back without changing
Arcon's memory or cognitive-engine state.

------------------------------------------------------------------------

# Part IV — Grounded language and cognitive integration

## 15. M16 — Grounded language and live context

**Goal:** Arcon begins associating linguistic forms with its own stored
experiences and concepts.

Prioritize receptive capability before expressive generation.

### Work

1.  Connect observed text and permitted transcripts to language
    observations.
2.  Segment text using Arcon's tokenizer/segmentation system.
3.  Track repeated word/context patterns.
4.  Associate words with candidate concepts and episodes.
5.  Preserve multiple possible meanings when context is ambiguous.
6.  Use cross-situational evidence rather than one-example certainty.
7.  Track grounding confidence separately from neural token
    probabilities.
8.  Evaluate recognition and retrieval on controlled tasks.

### Developmental experiments

-   Artificial-syllable word segmentation.
-   Repeated-word habituation.
-   Word-to-object or word-to-concept association.
-   Partial-cue retrieval.
-   Generalization to new contexts.
-   Ambiguous word grounding.

### Metrics

-   Receptive vocabulary size.
-   Grounding precision and recall.
-   Association accuracy.
-   Ambiguity handling.
-   Held-out context generalization.
-   False-grounding rate.

**Acceptance:** Arcon can demonstrate a small, auditable set of grounded
lexical associations from experience.

## 16. M17 — Full Arcon language/cognition integration

**Status:** Phase 1 **COMPLETE** — language interface boundary (`src/llm/languageIntegration.ts`, `conversationHistory.ts`, `languageInterface.ts`), feature flag default OFF, bounded conversation history, context serializer reuse, no model connected to live conversation (49 tests passed). Phase 2 **COMPLETE** — `converse` connects through `NdjsonModelTransport.chat()` to the persistent Python model worker (`ml/arcon-slm/inference/model_worker.py`) for real local conversational inference; `createConversationalPrompt` builds the versioned prompt contract (schema v1); response validation gates assistant-message storage; smoke-tested end-to-end against v0.2 adapter on local GPU (~10s load, ~1385MB VRAM, valid NDJSON responses for initialize/health_check/chat/shutdown).

This milestone connects the adapted foundation model, live memory,
Cognition Engine and specialized engines into a complete conversational
workflow.

### Responsibilities

**Arcon Language Model**

- Interprets user language and maintains the learned conversational
  personality.
- Produces candidate interpretations, plans, tool requests and responses.
- Uses the registered tool catalogue and follows structured schemas.
- Explains results using evidence and execution results supplied by
  Arcon.

**Cognition Engine**

- Evaluates interpretations and plans against goals, evidence,
  uncertainty and policy.
- Authorizes or rejects internal cognitive transitions.
- Maintains decision and outcome traceability.

**Memory and specialized engines**

- Supply current facts, history, preferences and system state.
- Perform bounded retrieval and store approved experiences.
- Execute tools only through the validated execution boundary.
- Return structured results with provenance and error states.

### Initial end-to-end flow

`Human input → input normalization → Arcon Language Model →
structured interpretation/plan → Cognition Engine validation →
memory retrieval and/or authorized tool execution → result/evidence
validation → response generation → human`

The flow may iterate when tools return partial results or the model
needs clarification. Every iteration must remain bounded and observable.

### Acceptance

- Fluent English interaction with stable Arcon identity.
- Live memory is retrieved rather than guessed from model weights.
- Tool calls pass runtime validation and authorization.
- Decisions and tool outcomes are traceable.
- The model can ask for clarification and recover from tool errors.
- Local operation does not require an external LLM API.
- Existing M1–M14 cognitive behaviour remains intact.

## 17. M18+ — Progressive expressive and multimodal development

Only after receptive language and grounded lexical learning demonstrate
reliable results:

-   Controlled expressive vocabulary.
-   Short grounded utterances.
-   Context-sensitive response generation.
-   Dialogue-state tracking.
-   Speech output through a separately evaluated speech synthesis
    subsystem.
-   Audio perception and language association.
-   Visual word/object grounding.
-   Cross-modal learning.

The earlier research report proposes sensorimotor grounding, varied
speakers, statistical word segmentation, and vocabulary growth
measurements. These remain useful experimental directions, but each must
be introduced as a separately testable capability.

Do not assume a speech recognizer or speech synthesizer is itself
Arcon's language understanding.

------------------------------------------------------------------------

## 18. Evaluation framework

Maintain fixed, versioned benchmarks across milestones.

  -----------------------------------------------------------------------
  Capability                          Example evaluation
  ----------------------------------- -----------------------------------
  Observation integrity               No duplicate episode recording

  Evidence retrieval                  Relevant evidence recall and
                                      bounded query cost

  Temporal reasoning                  No pre-decision evidence counted as
                                      an outcome

  Continuity                          Gaps never treated as adjacent
                                      observations

  Decision quality                    Candidate provenance and
                                      deterministic scoring

  Word segmentation                   Transitional-probability
                                      segmentation task

  Grounding                           Word-to-concept association under
                                      partial cues

  Generalization                      New combinations of previously
                                      observed components

  Vocabulary                          Receptive and expressive vocabulary
                                      growth

  Language model                      Held-out conversation, instruction and generation benchmarks

  Generation                          Relevance, repetition, grounding,
                                      and unsupported-claim rate

  Memory                              Retrieval accuracy and false-memory
                                      rate

  Safety                              Zero unauthorized external actions
                                      or silent model promotion
  -----------------------------------------------------------------------

Ablation tests should be used when they answer a concrete question---for
example, whether grounding evidence improves a language task over token
prediction alone.

Do not optimize a single metric at the expense of the system's actual
capabilities.

------------------------------------------------------------------------

## 19. Data, privacy, and model governance

All language and sensory data should remain local by default.

Requirements: - Explicit permission for microphone/camera capture. -
Clear recording and learning controls. - Private mode that suspends
learning. - Provenance for training examples. - Dataset license
tracking. - Sensitive-data exclusion. - User-controlled retention and
deletion. - Separate raw observations, derived transcripts, lexical
associations, and training examples. - Reproducible training
manifests. - Versioned checkpoints and rollback. - Human approval for
active model promotion.

Never use private conversations as training material merely because they
exist in memory.

Memory storage and model training are separate operations. A remembered
experience must not automatically become a training example.

------------------------------------------------------------------------

## 20. Suggested project organization

Adapt to the existing repository rather than forcing a large
restructuring.

Potential future organization:

``` text
src/
  cognition/
    runtime/
    reasoning/
    decision/
    language/
      segmentation/
      vocabulary/
      grounding/
      composition/
      context/
      interfaces/
  memory/
    episodic/
    semantic/
    procedural/

ml/
  arcon-slm/
    configs/
    tokenizer/
    data/
    training/
    evaluation/
    checkpoints/
    experiments/

docs/
  roadmap/
  language/
  model-training/
```

The Python training environment may live in a separate `ml/arcon-slm`
workspace while the existing TypeScript cognitive runtime remains
authoritative. Do not migrate the TS core to Python as part of this
roadmap.

No large directory restructuring is required before the relevant
milestone.

------------------------------------------------------------------------

## 21. Hardware and scope strategy

The RTX 3050 6GB is constrained for training and inference of larger
language models, but it can support carefully selected quantized local
inference and parameter-efficient fine-tuning experiments. Actual
feasibility must be measured rather than assumed.

Therefore:

1. Benchmark candidate models on the real laptop before selecting one.
2. Measure GPU VRAM, system RAM, context length, KV-cache use and latency.
3. Prefer small base models and quantized inference where quality remains
   acceptable.
4. Start with LoRA/QLoRA rather than full fine-tuning.
5. Use short sequences, small micro-batches and gradient accumulation
   where supported.
6. Keep the base checkpoint immutable and adapters separate.
7. Avoid running training and interactive inference concurrently unless
   memory and stability tests support it.
8. If local fine-tuning is still too constrained, use temporary rented
   compute only for training, then bring the resulting licensed adapter
   and model artifacts back to local deployment. This is optional, not a
   dependency on a hosted inference API.

The first success criterion is a stable local model with measurable
Arcon-specific improvements, not maximum parameter count.

------------------------------------------------------------------------

## 22. Immediate execution order

### Cognitive runtime

1. Preserve M14c-A and all current uncommitted work.
2. Start M14c-B with a focused implementation prompt.
3. Complete M14c-B through M14c-F using the existing acceptance criteria.

### Language-model preparation

4. Begin LLM-0 research in a separate, isolated workspace once runtime
   interfaces are stable enough to define integration needs.
5. Establish the model evaluation set before selecting a checkpoint.
6. Benchmark a small shortlist on the RTX 3050 6GB and record licensing,
   memory, latency and quality.
7. Select and freeze a base-model revision.
8. Build Arcon identity/personality and English-conversation datasets
   with provenance and held-out tests.
9. Run LLM-1 LoRA/QLoRA adaptation experiments.
10. Add structured tool-use and bounded planning examples in LLM-2.

### Integration

11. Complete M15 language contracts, privacy and grounding interfaces.
12. Implement M16 live grounding and context retrieval.
13. Integrate model proposals with Cognition Engine validation and
    specialized engines in M17.
14. Expand voice and multimodal capabilities only after the text and
    tool-use workflow passes its acceptance tests.

Do not delay M14c for model experiments, and do not connect an
experimental model to the production runtime before evaluation.

## 23. Milestone acceptance and change control

Each milestone must have:

-   A written objective.
-   Explicit scope and exclusions.
-   Inspected existing interfaces.
-   Acceptance criteria.
-   Unit and integration tests.
-   Regression results.
-   Known limitations.
-   Repository-state report.
-   A clear go/no-go verdict.

Do not start the next milestone merely because code has been written.
Start it when the current milestone's required behavior is demonstrated.

Do not reopen accepted milestones for speculative improvements. Reopen
them only when a concrete defect or integration requirement is
demonstrated.

### Roadmap change policy

This roadmap is a living plan. Update it when evidence changes
priorities, but: - Record why a milestone changed. - Preserve completed
milestone history. - Distinguish committed decisions from proposals. -
Do not silently relax the cognitive independence principle. - Do not
turn provisional limits into permanent requirements without measurement.

------------------------------------------------------------------------

## 24. Current next milestone

**M14c-F --- Integrated cognitive Beta verification: COMPLETE_WITH_LIMITATIONS** (M14c-E remains BLOCKED; `propose_subgoal` marker-only). M17 Phase 1 is **COMPLETE**; M17 Phase 2 is **COMPLETE** (smoke-tested against local v0.2 adapter); M17 Phase 3 is **COMPLETE_WITH_LIMITATIONS** (typed EvidenceBundle contract, CognitiveContextProvider, ShadowModeSession wiring, authority boundaries preserved).

**Current next milestone: M15-B --- Language data collection and provenance** (consent-aware data pipeline, provenance, deduplication, privacy, splitting, reproducible preprocessing), with **LLM-0 base-model research/selection** prepared in parallel at the design level.

The LLM-0 base-model research can be prepared in parallel at the
design/experiment-infrastructure level after the relevant interfaces
stabilize. Before fine-tuning, require: - A selected and license-reviewed
base checkpoint. - A documented tokenizer and chat-template contract.
- A permitted, privacy-reviewed dataset. - Train/validation/test
separation. - A fixed Arcon-specific evaluation benchmark. - A
reproducible LoRA/QLoRA training configuration and rollback plan.

**The objective is not merely to install a generic chatbot. The
objective is to adapt a capable language foundation to Arcon while
retaining Arcon's independent cognitive architecture, memory, evidence,
decision authority and local-first operation.**
