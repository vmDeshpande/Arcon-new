# Arcon Development Roadmap

## Persona-First Architecture, Pluggable Language Engine, and Grounded Language Integration

**Roadmap version:** 2.0 (revised)\
**Date:** 21 December 2026\
**Repository:** `Arcon-new`\
**Current milestone:** M14c-F **COMPLETE_WITH_LIMITATIONS** (M14c-E remains BLOCKED); M17 Phase 1 **COMPLETE**; M17 Phase 2 **COMPLETE**; M17 Phase 3 **COMPLETE_WITH_LIMITATIONS**; M17 Production bridge **COMPLETE**; Persona System **IMPLEMENTED** (verified by 1021 tests across 64 files); Tool Execution Engine **COMPLETE_WITH_LIMITATIONS** (`src/tools/` + production runtime integration via `src/llm/toolRuntime.ts`, verified by 1021 tests across 64 files; restart recovery and authorization boundaries verified via `tests/llm/proposalLifecycleRestart.test.ts`).

---

## 1. Vision and governing principle

Arcon is a local-first, independently governed cognitive AI agent.

**Arcon owns its identity, personality, cognition, and controlled evolution. The LLM is a replaceable language engine — it is not Arcon.**

The Persona System maintains Arcon's identity, personality, character profiles, lore, events, relationships, and governed self-evolution through editable files — independently of any language model. The LLM is a pluggable language engine used by Arcon for conversation, instruction interpretation, structured proposals, and explanation of cognitive results. It may propose; it does not override the Cognition Engine and is not the sole authority.

Fine-tuning is **optional**, not mandatory. It is not a prerequisite for Arcon to have a personality, identity, or conversational capability. Model weights are not live memory; dynamic facts must be retrieved with provenance.

> **Arcon must remain architecturally and cognitively independent, not
> necessarily pretrained-weight independent.** It owns and controls its
> cognitive architecture, memory, goals, evidence, decisions, tool
> permissions, runtime and model lifecycle. A locally deployed language
> model is an allowed component, not the authority over the entire agent.

### Non-negotiable engineering rules

1. **Persona owns identity.** The Persona System maintains Arcon's identity,
   personality, character profiles, lore, events, relationships, and governed
   self-evolution through versioned, human-approved change proposals and
   change history. Identity is not embedded in model weights.
2. **Pluggable language engine.** The LLM is replaceable without rebuilding
   the Persona or Cognitive System. Local models are primary; cloud APIs are
   optional and opt-in, with explicit data-sharing policies.
3. **Fine-tuning is optional.** Fine-tuning may be used for measurable
   improvements in structured instruction following, tool-call reliability,
   or response formatting. It does not define Arcon's personality, does not
   own Arcon's identity, and must not block the Tool Execution Engine.
4. **Cognitive authority remains outside the language model.** The Cognition
   Engine validates evidence, manages goals and decisions, applies uncertainty
   and safety rules, and controls learning. The language model can interpret,
   explain and propose; it cannot unilaterally override those systems.
5. **Memory independence.** Episodic, semantic and procedural memories remain
   in Arcon-controlled stores. Model weights are not authoritative or current
   memory. Dynamic facts and experiences must be retrieved from the
   appropriate engines.
6. **Controlled tool execution.** The language model emits structured tool
   requests. A separate Tool Execution Engine validates schemas, permissions,
   arguments and risk before execution. High-impact actions require explicit
   approval.
7. **Model updates are governed.** Adapter updates must be reproducible,
   evaluated, versioned and reversible. Never auto-fine-tune on conversations.
8. **Data governance.** Training data must have provenance, appropriate
   rights, privacy filtering and train/validation/test separation. Private
   conversations and memory records are not automatically training data.
9. **Evidence over confidence.** Fluent language, a high model score or
   lower training loss does not establish factual correctness, understanding
   or safe tool use.
10. **Honest capability claims.** Do not claim consciousness, human-like
    understanding, or capabilities that have not been demonstrated.

### What "independent" means in Arcon

- Arcon owns its memory, evidence, goals, cognitive state and decision
  lifecycle.
- Arcon controls which tools exist and what each tool is allowed to do.
- Arcon can operate its core runtime without depending on a remote AI
  provider.
- The language model is replaceable and versioned; it is not the source of
  truth for Arcon's identity or live state.
- The Cognition Engine and specialized engines continue to operate
  independently of any one language-model checkpoint.

---

## 2. Where we are now

### Completed foundation: M1--M14c-F

The existing architecture includes:

- Observation processing and WorkingMemory.
- Attention and concept formation.
- Association and prediction.
- Learning and PatternStore.
- Episodic and semantic memory.
- Memory consolidation.
- Motivation, curiosity, and goal lifecycle.
- M14a EvidenceRetriever and ReasoningEngine.
- M14b DecisionSystem and OutcomeEvaluator.
- M14c-A CognitiveRuntimeAdapter integrated after the existing goal
  lifecycle.
- M14c-B TemporalEvidenceAdapter: bounded strict-after-cutoff retrieval
  over EpisodicMemory with validated timestamps, deterministic
  (timestamp, id) ordering, malformed-row counting, and honest
  contiguous/filtered/unknown continuity.
- M14c-C PendingDecisionStore/Lifecycle: bounded in-memory retention of
  eligible selected decisions (20 pending, 50-observation wait, 100-episode
  window), decision-bound evaluation through TemporalEvidenceAdapter +
  OutcomeEvaluator on later observations, publish-once `DECISION_EVALUATED`
  terminal feedback, and deterministic inconclusive expiry.
- M14c-D InternalIntentionDispatcher: eligibility-gated, bounded handlers
  over verified APIs (WorkingMemory focus marker, EvidenceRetriever
  retrieval, ReasoningEngine relationship/uncertainty investigation,
  prepared gather-evidence requests, await delegation to M14c-C);
  `propose_subgoal` remains marker-only for M14c-E.
- M14c-E Guarded subgoal creation: **BLOCKED** --- inspection proved the
  existing contracts expose no subordinate creation path (`Goal` has no
  parent/depth fields; `createFromProposal`/`createUserGoal` cannot create
  a decision-bound subgoal without fabricating provenance; the wired
  runtime never seeds `bundle.goal`, so `propose_subgoal` is unreachable
  from `observe()`). Marker-only behavior is preserved and covered by
  dedicated tests; prerequisites to unblock are listed in
  `docs/reference/COGNITIVE_RUNTIME.md` §8.
- M14c-F Integrated cognitive Beta verification: **COMPLETE_WITH_LIMITATIONS**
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

### Persona System: IMPLEMENTED

The Persona System under `src/persona/` is implemented and verified:

- **Data contracts** (`types.ts`): CharacterRecord/ArconCharacter,
  FoundationalIdentity, PersonalityProfile, AdaptivePersonality,
  BehavioralTendencies, ExpressionProfile, LoreMetadata/LoreDocument,
  PersonaEvent, CharacterRelationship, Provenance/EvidenceReference,
  PersonaChangeProposal/PersonaApproval, PersonaChangeRecord,
  schema versioning (PERSONA_SCHEMA_VERSION).
- **Repository** (`repository.ts`): file-backed, atomic, versioned
  persistence with safe path resolution, path-traversal prevention,
  atomic writes, schema validation on load, expected-version checks,
  change history (JSONL), rollback from snapshots, malformed-file recovery.
- **Retrieval** (`retrieval.ts`): deterministic keyword/token search over
  characters, lore, events, relationships; every result carries provenance,
  evidence references, timestamp, and trust level.
- **Context Compiler** (`contextCompiler.ts`): bounded, provenance-preserving
  context for language generation; loads stable identity, personality,
  relevant character/lore/event/relationship info; receives cognitive memory
  context; enforces context budgets; distinguishes verified from
  unverified content.
- **Self-Evolution** (`proposals.ts`): typed change proposals with evidence
  references, deterministic validation, protected identity fields, human
  authorization required, approved changes applied via repository, rollback
  with provenance, stale proposal rejection.
- **LLM integration**: `conversationalPrompt.ts` injects PERSONA CONTEXT
  block; `languageInterface.ts` passes persona context into prompts;
  `arconLanguageBridge.ts` constructs PersonaContextCompiler behind feature
  flag with safe degradation.

Current test suite: **1021 tests across 64 files, all passing**
(post-LLM-2; includes Tool Execution Engine, bridge, proposal lifecycle/restart, and Phase 4 failure-path tests).

---

## 3. Architecture direction

Arcon's language capability is a coordinated subsystem, not the entire
cognitive architecture.

### Layer A — Persona System (who Arcon is)

Maintained as editable files under `src/persona/`. Includes:

- Foundational identity, personality, adaptive traits
- Behavioral tendencies and expression profile
- Character profiles, lore, events, relationships
- Versioned, human-approved personality-change proposals
- Change history and rollback

Persona data lives independently of model weights. Arcon can use a different
LLM without losing its identity or character history. The Persona System is
not merely a prompt template or system-prompt file.

### Layer B — Language Interface + pluggable LLM (how Arcon speaks)

The Language Interface depends on normalized model capabilities, not a
specific foundation model. The LLM:

- Interprets natural-language input
- Produces conversational responses
- Explains retrieved context
- Asks clarification questions
- Produces structured proposals
- Produces structured tool-call requests (future, when supported)

The LLM does **not**:

- Define authoritative identity
- Own memory
- Verify truth independently
- Authorize decisions
- Directly modify persona files
- Grant itself permissions

The model can be replaced without rebuilding the Persona or Cognitive
System.

Local models (Qwen, Mistral, etc.) are primary. Cloud APIs are optional
and opt-in, with explicit data-sharing policies. Local inference remains
possible without requiring a cloud service.

### Layer C — Cognition Engine (cognitive authority)

The Cognition Engine remains responsible for:

- Evidence retrieval and provenance.
- Reasoning operations and contradiction handling.
- Decision evaluation and uncertainty.
- Goal lifecycle and prioritization.
- Outcome evaluation and learning control.
- Authorizing or rejecting model-proposed cognitive actions.

### Layer D — Unified RAG + Persona Context Compiler

Retrieves relevant information from working memory, episodic memory,
semantic memory, character profiles, personality configuration, lore,
events, and relationships. RAG retrieves information — it does not
independently decide what is true. The Persona Context Compiler prepares
bounded, provenance-preserving context for language generation.

### Layer E — Tool Execution Engine (next major workstream)

Model-independent structured tool execution: registration, typed schemas,
argument validation, permission and risk checks, human approval, execution
isolation, result validation, provenance, error recovery. Persona operations
are the initial integration target. The LLM may request operations but
cannot authorize itself.

---

## 4. Roadmap overview

| Milestone | Focus | Main outcome | Status |
|---|---|---|---|
| M14c-B | Temporal evidence adapter | Trustworthy chronological evidence and continuity | COMPLETE |
| M14c-C | Pending decision lifecycle | Later evidence can be bound to and evaluate decisions | COMPLETE |
| M14c-D | Internal intention handling | Safe, limited internal handlers | COMPLETE |
| M14c-E | Guarded subgoal creation | Optional evidence-backed goal proposals | BLOCKED |
| M14c-F | Integration verification | Integrated cognitive runtime Beta | COMPLETE_WITH_LIMITATIONS |
| Persona System | Independent identity & character | Identity, personality, lore, self-evolution | IMPLEMENTED |
| M15-A | Language architecture and data contracts | Typed language contracts | COMPLETE |
| M15-B | Language data collection and provenance | Consent-aware data pipeline | IN PROGRESS |
| M15-C | Tokenization and segmentation interfaces | Tokenizer/chat-template contract | REASSESS |
| M15-D | Grounded lexical learning | Small vocabulary from experience | REASSESS |
| LLM-0 | Pluggable provider architecture | Normalized provider interface, local inference | PROPOSED |
| LLM-1 | Arcon model adaptation | Optional fine-tuning; not mandatory for identity | OPTIONAL |
| LLM-2 | Tool Execution Engine | Tool registry, validation, approval, execution; production runtime integration | COMPLETE_WITH_LIMITATIONS |
| M16 | Grounded language | Evidence-grounded responses, persona-consistent | REDESIGNED |
| LLM-3 | Architecture evaluation | Provider comparison, regression, tool reliability | REDESIGNED |
| M17 | Full language/cognition integration | Phase 1 COMPLETE; Phase 2 COMPLETE; Phase 3 COMPLETE_WITH_LIMITATIONS | COMPLETE |
| M18+ | Voice and multimodal development | Staged speech, vision, richer interaction | FUTURE |

These are dependency milestones, not calendar promises. Each phase
advances only when its acceptance criteria pass. The language-model work
can proceed in parallel with M14c once interfaces and resource limits
are understood, but it must not destabilize the existing cognitive
runtime.

---

## 5. Part I --- Complete the M14c cognitive runtime

## 6. M14c-B --- Temporal evidence adapter

**Goal:** Give outcome evaluation trustworthy subsequent observations
without confusing relevance-filtered retrieval with chronological
continuity.

### Work

1. Inspect `EpisodicMemory` timestamp-range APIs and actual ordering
   guarantees.
2. Implement a bounded `TemporalEvidenceAdapter`.
3. Retrieve episodes strictly after the decision-time cutoff.
4. Validate observation timestamps and preserve epoch/time units.
5. Handle duplicate IDs and equal timestamps deterministically.
6. Establish whether the retrieved sequence is genuinely contiguous.
7. Treat malformed, missing, or incomplete records conservatively.
8. Do not claim `contiguous` merely because a returned list is sorted.
9. Address the known risk that malformed episode rows can be silently
   dropped by deserialization. If completeness cannot be established,
   use `filtered` or `unknown`.

### Acceptance criteria

- Pre-decision observations cannot become outcome evidence.
- Exactly-at-cutoff observations remain ineligible.
- Later observations can be retrieved.
- Gaps cannot be mistaken for adjacent observations.
- Missing or malformed evidence cannot create false success or
  failure.
- Retrieval is bounded.
- Existing M14a retrieval behavior remains unchanged.

**Deliverable:** Temporal evidence adapter, tests, and documented
continuity contract.

## 7. M14c-C --- Pending decision lifecycle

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

1. Define a typed pending-decision record.
2. Register eligible decisions after selection.
3. Associate each record with its decision, selected candidate,
   reasoning results, and original evidence context.
4. Feed genuinely later observations into evaluation.
5. Use OutcomeEvaluator's existing cross-binding and temporal rules.
6. Remove terminal decisions.
7. Expire decisions after the configured wait/capacity limit.
8. Prevent duplicate registration and duplicate feedback.
9. Record why a decision expired or remains inconclusive.

### Acceptance criteria

- Pending state is bounded.
- Duplicate decisions are not registered twice.
- Only decision-bound evidence is evaluated.
- Expiration is deterministic and testable.
- No absence of evidence is treated as failure.
- No persistent database is introduced without demonstrated need.

**Deliverable:** PendingDecisionStore and outcome-loop tests.

## 8. M14c-D --- Internal intention handlers

**Goal:** Give selected intentions limited internal behavior.

Candidate mappings:

```
Candidate                           Initial handler
----------------------------------- -----------------------------------
focus_attention                     Apply a bounded, explicit internal
                                    focus marker through a verified API
retrieve_memory                     Request targeted internal evidence
                                    retrieval
investigate_relationship            Request relationship-specific
                                    evidence
investigate_uncertainty             Request evidence relevant to the
                                    uncertainty
gather_evidence                     Prepare a bounded evidence request
propose_subgoal                     Remain marker-only until M14c-E
await_evidence                      Maintain or update pending-decision
                                    state
```

### Safety requirements

- Verify the actual target APIs before implementation.
- Do not interpret an intention as a completed action.
- Prevent recursive observation processing.
- Bound repeated requests.
- Preserve evidence provenance.
- Isolate handler failures.
- Do not add arbitrary shell, filesystem, network, or external tool
  execution.

### Acceptance criteria

Every implemented handler has explicit inputs, outputs, bounds, failure
behavior, and tests. Unsupported actions remain marker-only.

## 9. M14c-E --- Guarded subgoal creation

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
`docs/reference/COGNITIVE_RUNTIME.md` §8. M14c-F proceeds
with this limitation documented.

## 10. M14c-F --- Integrated cognitive Beta verification

**Goal:** Verify the complete M14c lifecycle.

### End-to-end scenarios

1. Observation enters the existing pipeline.
2. Existing cognitive processing completes.
3. The recorded episode is reused.
4. Evidence retrieval and reasoning run.
5. A decision is selected or no-decision is returned.
6. A safe internal intention is handled.
7. A pending decision receives a later observation.
8. Temporal eligibility and continuity are verified.
9. Outcome feedback is produced.
10. Terminal pending state is removed.
11. Failures do not corrupt normal observation processing.

### Acceptance criteria

- Existing M1--M14b behavior remains intact.
- No duplicate episode or prediction recording.
- No false outcome from pre-decision or non-contiguous evidence.
- Pending state and histories remain bounded.
- Failures are isolated and observable.
- Full-suite verification is performed using a safe strategy that does
  not overwrite tracked database artifacts.
- TypeScript diagnostics are reported honestly.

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

---

## 6. Part II --- Build Arcon's language foundations

## 11. M15 --- Language acquisition foundations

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

### M15-C --- Tokenization and segmentation interfaces **REASSESS**

Inspect the tokenizer and chat template belonging to any selected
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

**Reassessment:** M15-C retains value as an independent language-acquisition
contract but is not a mandatory prerequisite for pluggable LLM integration.
The selected LLM already contains its own tokenizer. M15-C should be
retained as a language-independent segmentation contract with model
tokenizer adapters where useful.

**Acceptance:** documented tokenizer/chat-template contract and
reproducible tokenization tests using the selected base model (when one
is selected).

### M15-D --- Grounded lexical learning **REASSESS**

Implement small, testable learning mechanisms before neural integration.

Potential capabilities: - Word co-occurrence tracking. - Statistical
segmentation. - Repeated-context association. - Cross-situational
word-to-referent learning. - Concept-linked lexical records. - Receptive
versus expressive vocabulary status. - Contradictory or ambiguous
grounding evidence.

Use controlled tasks first.

**Reassessment:** M15-D can remain a valuable independent capability for
Arcon's own cognitive architecture, but it must not be treated as
mandatory for ordinary LLM conversation. Reassess its value separately
from the Persona and RAG architecture.

**Acceptance:** Arcon can learn and retrieve a small vocabulary from
supplied experiences, with provenance and uncertainty.

---

## 7. Part III --- Select and adapt Arcon's foundation model

## 12. LLM-0 --- Pluggable provider architecture **REFORED** (formerly base-model research and selection)

**Goal:** Establish a normalized language-model provider interface so
Arcon can use different local language models interchangeably without
being locked to a single checkpoint.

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

### Provider contracts

Define and implement:

- Normalized request/response types (chat completion, structured output,
  tool calling, streaming).
- Capability detection (which features a provider supports).
- Context handling and capacity reporting.
- Provider health checks and shutdown.
- Local inference support (existing Python model worker via NDJSON
  protocol).
- Optional cloud API support (opt-in, explicit data-sharing policies).
- Provider capability differences must be represented explicitly (chat
  completion, structured output, tool calling, streaming, context
  capacity, multimodal input if supported).

Do not assume every model supports the same features.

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

- Provider interface specification.
- Provider capability comparison report with sources and license notes.
- Reproducible inference benchmark on the actual machine.
- Selected base checkpoint and exact revision/hash (when one is selected).
- Documented quantization and runtime configuration.
- Known-good untouched base checkpoint.
- Clear reason for selecting the candidate.

No fine-tuning is required in LLM-0.

## 13. LLM-1 --- Arcon model adaptation **OPTIONAL**

**Goal:** Optionally adapt a selected base model for better Arcon-specific
behaviour. Fine-tuning is not required for Arcon's identity or
personality; the Persona System maintains those independently.

### Fine-tuning strategy

Start with parameter-efficient fine-tuning (LoRA or QLoRA) where
supported. Compare against prompt-only and, if resources permit, a
small full-fine-tuning experiment. Keep the original base weights
immutable and store adapters/configuration separately.

Fine-tuning may be used in the future for measurable improvements in:

- Structured instruction following.
- Tool-call reliability.
- Specialized language capabilities.
- Response formatting.
- Performance or deployment constraints.

However, it does not define Arcon's personality, does not own Arcon's
identity, is not mandatory for the Persona System, and must not block
the Tool Execution Engine.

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

## 14. LLM-2 --- Tool Execution Engine **COMPLETE_WITH_LIMITATIONS**

**Goal:** Implement model-independent structured tool execution and
planning architecture so Arcon can perform authorized operations through
the language model. **Complete** — implemented in `src/tools/` with
registry, policy, approval, audit, executor, and persona provider
(`src/tools/providers/persona/`). Production runtime integration is wired
via `src/llm/toolRuntime.ts` (`createToolRuntime()`) and
`src/llm/languageInterface.ts` (delegates to `ToolCallBridge` when
configured).

### Production integration status

| Component | Status | Notes |
|---|---|---|
| Tool Execution Engine (`src/tools/`) | IMPLEMENTED | Registry, policy, approval, audit, executor, persona provider |
| Production composition root | IMPLEMENTED | `src/llm/toolRuntime.ts`, `createToolRuntime()` |
| LanguageInterface integration | IMPLEMENTED | `converse()` delegates to `ToolCallBridge` when configured |
| Persistent approval store | IMPLEMENTED | `FileApprovalStore` used in production via composition root |
| Persona read-only tools | IMPLEMENTED | 7 tools available to model |
| Persona proposal tools | IMPLEMENTED | 3 tools, inert pending approval; application requires trusted human approval via `applyProposal()` |
| Proposal persistence | IMPLEMENTED (verified) | `FileProposalStore` production-wired in `createToolRuntime()`; create→restart→recover→approve→apply verified (Test K) |
| Authorization boundaries | VERIFIED (Test L) | No model-visible approve/apply tool; forbidden IDs denied; model self-approval blocked |
| Provider compatibility | LIMITATION | Qwen3-1.7B-Base base model does not reliably emit `TOOL_CALL:` format (emitted localized `工具调用:`) |
| Live model-driven tool execution | NOT VERIFIED | Base model smoke test shows instruction echoing, not reliable tool use |

### Tool interface

Expose only registered tools with explicit schemas, descriptions,
argument constraints, permission levels and expected outputs.

Train/examples for:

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

Persona operations are the initial integration target:

```
persona.get_identity
persona.get_character
persona.search_lore
persona.search_events
persona.search_relationships
persona.propose_personality_change
persona.propose_lore_update
persona.propose_relationship_update
persona.get_change_history
persona.rollback_change
```

These are intended operations, not necessarily implemented tools.

### Acceptance

- Tool name and arguments pass strict schema validation.
- Missing information triggers clarification.
- Unauthorized calls are rejected by runtime controls.
- The model does not claim a tool succeeded before a result exists.
- Multi-step plans handle tool errors and partial completion.
- Held-out tool tasks show measurable improvement over the base model.

## 15. LLM-3 --- Evaluation and controlled improvement **REDESIGNED**

**Goal:** Evaluate the complete agent architecture, not only fine-tuned
model quality.

### Evaluation dimensions

- Provider comparison (local models, optional cloud APIs).
- Conversation quality.
- Persona consistency.
- Retrieval quality.
- Evidence grounding.
- Structured output reliability.
- Tool-call reliability.
- Authorization compliance.
- Error recovery.
- Self-modification correctness.
- Local resource usage.
- Regression and rollback.

Fine-tuning evaluation remains one optional part of this workstream.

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

---

## 8. Part IV --- Grounded language and cognitive integration

## 16. M16 --- Grounded language **REDESIGNED**

**Goal:** Evidence-grounded conversational responses with persona-consistent
expression, not dependent on fine-tuning as a mandatory prerequisite.

### Work

1. Connect observed text and permitted transcripts to language
   observations.
2. Segment text using Arcon's tokenizer/segmentation system (when available).
3. Track repeated word/context patterns.
4. Associate words with candidate concepts and episodes.
5. Preserve multiple possible meanings when context is ambiguous.
6. Use cross-situational evidence rather than one-example certainty.
7. Track grounding confidence separately from neural token
   probabilities.
8. Evaluate recognition and retrieval on controlled tasks.

Prioritize receptive capability before expressive generation.

### Developmental experiments

- Artificial-syllable word segmentation.
- Repeated-word habituation.
- Word-to-object or word-to-concept association.
- Partial-cue retrieval.
- Generalization to new contexts.
- Ambiguous word grounding.

### Metrics

- Receptive vocabulary size.
- Grounding precision and recall.
- Association accuracy.
- Ambiguity handling.
- Held-out context generalization.
- False-grounding rate.

**Acceptance:** Arcon can demonstrate a small, auditable set of grounded
lexical associations from experience.

## 17. M17 --- Full language/cognition integration

**Status:** Phase 1 **COMPLETE** — language interface boundary
(`src/llm/languageIntegration.ts`, `conversationHistory.ts`, `languageInterface.ts`),
feature flag default OFF, bounded conversation history, context serializer
reuse, no model connected to live conversation. Phase 2 **COMPLETE** —
`converse` connects through `NdjsonModelTransport.chat()` to the persistent
Python model worker (`ml/arcon-slm/inference/model_worker.py`) for real
local conversational inference; `createConversationalPrompt` builds the
versioned prompt contract (schema v1); response validation gates
assistant-message storage; smoke-tested end-to-end against v0.2 adapter on
local GPU (~10s load, ~1385MB VRAM, valid NDJSON responses for
initialize/health_check/chat/shutdown). Phase 3 **COMPLETE_WITH_LIMITATIONS**
— typed `EvidenceBundle` contract enforced (no `unknown`, no `as never`),
`CognitiveContextProvider` added to `LanguageInterface`, `converse()` returns
`context_unavailable` when no context available, `ShadowModeSession` imported
and invoked via `propose()` with `ModelWorker` as transport,
`deterministicAgreement` null when no correlated decision supplied,
authority boundaries preserved.

This milestone connects the language model, live memory,
Cognition Engine and specialized engines into a complete conversational
workflow.

### Responsibilities

**Language Model**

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

`Human input → input normalization → Language Model →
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

## 18. M18+ — Progressive expressive and multimodal development

Only after receptive language and grounded lexical learning demonstrate
reliable results:

- Controlled expressive vocabulary.
- Short grounded utterances.
- Context-sensitive response generation.
- Dialogue-state tracking.
- Speech output through a separately evaluated speech synthesis
  subsystem.
- Audio perception and language association.
- Visual word/object grounding.
- Cross-modal learning.

The earlier research report proposes sensorimotor grounding, varied
speakers, statistical word segmentation, and vocabulary growth
measurements. These remain useful experimental directions, but each must
be introduced as a separately testable capability.

Do not assume a speech recognizer or speech synthesizer is itself
Arcon's language understanding.

---

## 9. Evaluation framework

Maintain fixed, versioned benchmarks across milestones.

```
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
```

Ablation tests should be used when they answer a concrete question---for
example, whether grounding evidence improves a language task over token
prediction alone.

Do not optimize a single metric at the expense of the system's actual
capabilities.

---

## 10. Data, privacy, and model governance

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

---

## 11. Suggested project organization

Adapt to the existing repository rather than forcing a large
restructuring.

Potential future organization:

```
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

---

## 12. Hardware and scope strategy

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

---

## 13. Immediate execution order

### Cognitive runtime

1. Preserve M14c-A and all current uncommitted work.
2. Start M14c-B with a focused implementation prompt.
3. Complete M14c-B through M14c-F using the existing acceptance criteria.

### Pluggable provider architecture

4. Define normalized provider interface and capability detection.
5. Implement local inference support through the existing Python model worker.
6. Benchmark a small shortlist of base models on the RTX 3050 6GB.
7. Select and freeze a base-model revision (optional, not mandatory).

### Tool Execution Engine (IMPLEMENTED)

8. Implemented: tool registry with typed schemas (`src/tools/registry.ts`).
9. Implemented: argument validation, permission checks, risk classification
   (`src/tools/validation.ts`, `src/tools/policy.ts`).
10. Implemented: human approval workflow
   (`src/tools/approval.ts`, `src/tools/executor.ts` approval gate).
11. Implemented: execution isolation, result validation, provenance
   (`src/tools/executor.ts`, `src/tools/audit.ts`).
12. Implemented: Persona operations as the initial integration target
   (`src/tools/providers/persona/`).

### Language-model preparation (optional, parallel)

13. Establish the model evaluation set before selecting a checkpoint.
14. Build Arcon identity/personality and English-conversation datasets
    with provenance and held-out tests.
15. Run LLM-1 LoRA/QLoRA adaptation experiments (optional).

### Integration

16. Complete M15 language contracts, privacy and grounding interfaces.
17. Implement M16 live grounding and context retrieval.
18. Integrate model proposals with Cognition Engine validation and
    specialized engines in M17.
19. Expand voice and multimodal capabilities only after the text and
    tool-use workflow passes its acceptance tests.

Do not delay M14c for model experiments, and do not connect an
experimental model to the production runtime before evaluation.

---

## 14. Milestone acceptance and change control

Each milestone must have:

- A written objective.
- Explicit scope and exclusions.
- Inspected existing interfaces.
- Acceptance criteria.
- Unit and integration tests.
- Regression results.
- Known limitations.
- Repository-state report.
- A clear go/no-go verdict.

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

---

## 15. Current next milestone

**M14c-F --- Integrated cognitive Beta verification: COMPLETE_WITH_LIMITATIONS** (M14c-E remains BLOCKED; `propose_subgoal` marker-only). M17 Phase 1 is **COMPLETE**; M17 Phase 2 is **COMPLETE** (smoke-tested against local v0.2 adapter); M17 Phase 3 is **COMPLETE_WITH_LIMITATIONS** (typed EvidenceBundle contract, CognitiveContextProvider, ShadowModeSession wiring, authority boundaries preserved).

**Tool Execution Engine (LLM-2) for persona operations: IMPLEMENTED.**

The Tool Execution Engine enables structured, authorized persona changes
through tool calls, starting with Persona operations as the initial
integration target. Fine-tuning is optional and must be justified by
measurable benefits; it is not a prerequisite for Arcon's personality or
conversational capability.
