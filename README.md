# Arcon

Experimental developmental cognitive agent.

Arcon develops internal representations and learns from experience through its
own perception, memory, learning, prediction and association mechanisms. It is
not a finished intelligent system, and it does not claim consciousness,
sentience, general intelligence, human-like understanding, or equivalence to a
human brain.

## Project vision

A locally controlled cognitive architecture that builds its own world model
from raw numeric observations, persists it, and improves through prediction
error — combined, in later milestones, with a locally deployed language model
adapted specifically for Arcon. The language model is one component of the
system; it is not the cognitive authority.

## Core principle (v2)

> Arcon must remain architecturally and cognitively independent, not
> necessarily pretrained-weight independent.

Arcon is permitted to use a pretrained foundation model as its language
foundation and fine-tune it for Arcon's identity, personality, English
conversation, instruction following, structured planning proposals and
structured tool use. Pretrained weights do not compromise Arcon's independence:
its identity, cognitive architecture, memory, goals, evidence, decisions,
tools, permissions, learning governance and runtime remain under Arcon's
control.

Authoritative sources:

- [docs/ARCON_CORE_PRINCIPLE_v2.md](docs/ARCON_CORE_PRINCIPLE_v2.md) — governing
  principles (v2.0, adopted 14 December 2026)
- [docs/ARCON_ROADMAP_v2.md](docs/ARCON_ROADMAP_v2.md) — development roadmap
  (post-M14c-A)

The earlier blanket prohibition on pretrained models and the requirement that
the conversational model be initialized randomly are superseded by v2. See
`research/CORE PRINCIPLE RULE.txt` (historical, superseded — banner at top).

## Official development direction

**Pretrained foundation model + Arcon-specific fine-tuning + independent
cognitive architecture.**

- Selected foundation-model candidate: **`Qwen/Qwen3-1.7B-Base`**
  ([huggingface.co/Qwen/Qwen3-1.7B-Base](https://huggingface.co/Qwen/Qwen3-1.7B-Base))
  — the **Base** checkpoint, not an instruction-tuned/chat variant. It will
  serve as Arcon's language foundation.
- Selection is the current development decision, still subject to LLM-0
  validation and hardware benchmarking (see
  [docs/MODEL_DEVELOPMENT.md](docs/MODEL_DEVELOPMENT.md)). No fine-tuning has
  happened yet; the model is not integrated into the runtime and has not
  acquired Arcon's identity or capabilities.
- We use a pretrained foundation to obtain fluent natural language without
  recreating language pretraining from scratch, while keeping cognition,
  memory, evidence, decisions and tools independent of any single checkpoint.

## Architecture at a glance

Three coordinated layers (roadmap v2, §3):

- **Language Model (planned, LLM-1/LLM-2)** — natural-language conversation,
  Arcon identity/personality presentation, instruction interpretation,
  structured plan proposals, structured tool requests, and explanations based
  on results supplied by Arcon's cognitive systems. It may propose; it does
  not unilaterally authorize, and it is not the sole cognitive authority.
- **Cognition Engine (implemented, M14a–M14c-A)** — evidence validation,
  reasoning control, uncertainty, goal management/evaluation, decision
  selection, outcome evaluation, and learning governance.
- **Specialized cognitive systems (implemented)** — Working Memory, Episodic
  Memory, Semantic Memory, Memory Consolidation, Attention, Concept
  Formation, Association, Prediction, Learning, Motivation, Curiosity,
  Goal System, Evidence Retrieval, Reasoning Engine, Decision System,
  Outcome Evaluator.

Memory and grounding: model weights are not Arcon's live memory. Dynamic
facts and experiences must come from Arcon's memory systems with evidence and
provenance preserved; the model must not invent memories.

Tool execution: the language model may propose structured tool requests only.
A separate execution system must validate tool identity, schema, arguments,
permissions and risk; high-impact operations require human approval. The
model never receives unrestricted shell/filesystem/network authority.

Technology stack now: TypeScript (Node.js), `better-sqlite3`, `tsx`, `vitest`;
Python 3.10+ standard library (optional perception worker); SQLite for
persistence. Local-first: core functionality must run locally without a
mandatory external LLM API.

## What Arcon currently does

Working Beta (verified by tests), through **M14c-A**:

- **Pattern recognition and persistent pattern memory** — online prototype
  clustering with familiarity and novelty tracking, stored in SQLite.
- **First- and second-order prediction** — successor-count prediction with
  prediction error, evaluated before learning so observation cannot leak into
  its own forecast.
- **Learning from prediction errors** — experience classified as novel,
  predictable, sequence error or unpredicted; adaptive learning rate driven by
  an error EMA.
- **Associative memory** — sliding-window co-occurrence with time decay.
- **Persistent pattern memory** — patterns, transitions, errors and
  associations survive process restart via SQLite (`data/arcon.db`).
- **Episodic memory** — one recorded episode per observation processed by
  Arcon, including the original observation and its cognitive outcomes
  (attention, prediction, learning); survives process restart.
- **Semantic memory** — evidence-backed candidate knowledge derived from
  recorded experiences (subject/predicate/object relationships with supporting
  and contradicting evidence, provenance, and confidence); survives process
  restart.
- **Concept formation** — groups distinct Attention patterns into flat
  higher-level concepts by centroid proximity (RMS threshold 0.25);
  in-memory derived state reconstructed from persisted patterns on startup,
  exposed per-observation in WorkingMemory.
- **Memory consolidation (M12)** — explicit, evidence-backed statistical
  summaries (`pattern_statistics`, `pattern_sequence`) with provenance.
- **Goals and intrinsic motivation (M13)** — five motivation signals
  (novelty, prediction uncertainty, prediction error, knowledge gap,
  exploration opportunity) computed from Arcon's own cognitive state;
  CuriositySystem proposes investigation goals, GoalSystem manages their
  persisted lifecycle (proposed → active → paused/completed/abandoned),
  and GoalEvaluator measures progress against later episodes. Goals are
  deduplicated persistently by target and creating-episode evidence,
  synchronized into Working Memory, and restored across restart. Each
  pipeline stage is failure-isolated. No LLM is involved in the current
  runtime.
- **Evidence retrieval and reasoning (M14a)** — bounded, provenance-preserving
  `EvidenceRetriever` plus a deterministic `ReasoningEngine` (relationship
  traversal, evidence comparison, similar patterns, conservative
  contradiction identification, ordinal evidence strength, sequence
  projection). Read-only over existing memory.
- **Decision system and outcome evaluator (M14b)** — evidence-bound internal
  decision candidates with transparent deterministic scoring and
  deduplication, plus an `OutcomeEvaluator` that compares predictions only
  against later, temporally eligible evidence. Internal intentions only; no
  external execution.
- **Cognitive runtime adapter (M14c-A)** — first runtime integration: after
  the existing goal lifecycle, retrieves bounded evidence for the recorded
  episode, runs supported reasoning, selects an internal decision, records a
  marker-only `cognitive_result`, and publishes `DECISION_MADE`, with
  per-substage failure isolation. It does not execute intentions, create
  goals from decisions, track pending decisions, or evaluate outcomes at
  runtime (those are M14c-B–M14c-F).
- **Optional audio perception** — synthetic PCM feature extraction and
  acoustic event segmentation (no real microphone backend).
- **Optional Python worker** — NDJSON feature extraction and segmentation
  worker (NumPy for feature extraction, see `python/requirements.txt`),
  disabled by default; TypeScript fallback works.

There is currently **no language-model conversation** in the runtime. Natural
language work is planned (M15, LLM-0–LLM-3, M16, M17 in the v2 roadmap), not
implemented.

## Current architecture (implemented code)

TypeScript owns the cognitive runtime and persistent cognitive state:

- `src/core/` — Arcon lifecycle, event bus, types
- `src/cognition/` — attention, concept formation, prediction, association,
  learning, motivation, goals, reasoning (M14a), decision (M14b),
  runtime (M14c-A `CognitiveRuntimeAdapter`)
- `src/memory/` — PatternStore (SQLite, sole database owner for patterns),
  WorkingMemory (active cognitive workspace / Global Workspace),
  EpisodicMemory (persistent experience history), SemanticMemory
  (evidence-backed candidate knowledge), MemoryConsolidation
- `src/perception/audio/` — optional audio pipeline
- `src/infrastructure/` — optional Python worker supervisor (NDJSON over
  stdin/stdout)

Python is optional and experimental; it never owns cognitive state and never
accesses the database. No pretrained model is integrated yet; when the
Qwen candidate passes LLM-0 it will be a replaceable, versioned language
component — never the cognitive core or authority. See
`docs/ARCHITECTURE.md` and `docs/COGNITIVE_ARCHITECTURE.md`.

## Cognitive processing pipeline (implemented)

Observation → Working Memory → Attention → ConceptFormation → Association →
Prediction → Learning → PatternStore → EpisodicMemory → SemanticMemory →
MemoryConsolidation (explicit) → Motivation → Curiosity → GoalSystem →
GoalEvaluator → CognitiveRuntimeAdapter (M14c-A: evidence retrieval →
reasoning → decision marker + `DECISION_MADE`)

See `docs/COGNITIVE_ARCHITECTURE.md` for what each component currently does,
and what is explicitly not implemented.

## Repository structure

```
src/          TypeScript cognitive runtime
tests/        vitest test suite (unit, integration, Beta, M13/M14)
python/       optional Python NDJSON worker
data/         runtime SQLite database (not version controlled)
docs/         permanent documentation (incl. ARCON_CORE_PRINCIPLE_v2.md,
              ARCON_ROADMAP_v2.md, MODEL_DEVELOPMENT.md)
research/     historical CORE PRINCIPLE RULE.txt (superseded) and diagrams
```

No `ml/` training workspace exists yet; it is a possible future location
described in the roadmap, not current structure.

## Installation and setup

```bash
npm install
```

Python (optional, Windows):

```cmd
cd python
py -3 -m venv .venv
.venv\Scripts\activate
```

No required environment variables. Default database path: `data/arcon.db`.

## Running Arcon

```bash
npm run dev
```

Runs `tsx src/index.ts`: learns A → B, presents an unexpected C, logs
prediction updates. Python is disabled by default. This demonstration does
not exercise any language model.

## Running tests

```bash
npm test
```

Latest verified results (see `docs/TESTING.md` for detail):

- M13 audit: 335 tests passing, 0 failing.
- M14a: 377 tests passing, 0 failing.
- M14b: **455 tests passing, 0 failing** (31 files).
- M14c-A: 24 new tests passing plus 132 M14a/M14b/FailureIsolation
  regression tests. The full 455-test suite was not re-run for M14c-A
  because it rewrites tracked `data/test-*.db` artifacts.

Repo-wide `npx tsc --noEmit` still reports pre-existing configuration-class
errors; M14a/M14b/M14c-A sources report zero semantic errors in their own
files. See `docs/TESTING.md`.

## Current development stage

**M1–M13 complete. M14a, M14b, and M14c-A complete. Next: M14c-B**
(temporal evidence adapter). Beta 1–4 verdict remains READY WITH DOCUMENTED
LIMITATIONS for the cognitive core; see `docs/BETA_STATUS.md`.

Limitations:

- Audio pipeline optional; no real microphone backend.
- Python perception experimental; not fully benchmarked.
- Full Python performance benchmarking incomplete.
- Under heavy parallel load the full suite can occasionally exceed the
  default 5s per-test timeout for the Python-spawning Parity test and the
  150-goal capacity test; both pass individually and in final audit runs.
- No language model, speech recognition, or tool-execution system is
  implemented yet (planned per roadmap v2).

## Known limitations

- Experimental system; no semantic understanding.
- No integrated pretrained model yet. `Qwen/Qwen3-1.7B-Base` is the selected
  candidate for LLM-0 validation only — not downloaded, benchmarked,
  fine-tuned, or integrated as of this revision.
- Audio perception basic and synthetic only.
- Python optional, experimental, not benchmarked end-to-end.
- Intrinsic motivation (M13) is implemented as signal-driven goal
  proposal/evaluation; it is not consciousness or human-like understanding.

## Documentation

| Document | Location |
|---|---|
| Core principle (authoritative, v2) | `docs/ARCON_CORE_PRINCIPLE_v2.md` |
| Roadmap (authoritative, v2) | `docs/ARCON_ROADMAP_v2.md` |
| Model development (LLM-0–LLM-3) | `docs/MODEL_DEVELOPMENT.md` |
| Architecture | `docs/ARCHITECTURE.md` |
| Cognitive architecture | `docs/COGNITIVE_ARCHITECTURE.md` |
| Development | `docs/DEVELOPMENT.md` |
| Testing | `docs/TESTING.md` |
| Beta status | `docs/BETA_STATUS.md` |
| Research | `docs/RESEARCH.md` |
| Documentation index | `docs/README.md` |
| Historical core principle (superseded) | `research/CORE PRINCIPLE RULE.txt` |

## Future development direction

Per `docs/ARCON_ROADMAP_v2.md` (dependency milestones, not calendar
promises): M14c-B temporal evidence adapter → M14c-C pending decision
lifecycle → M14c-D internal intention handlers → M14c-E guarded subgoal
creation → M14c-F integration verification → M15 language foundations →
LLM-0 foundation-model validation (`Qwen/Qwen3-1.7B-Base`) → LLM-1 identity/
language adaptation → LLM-2 structured planning/tool interaction → M16
grounded language/memory integration → LLM-3 evaluation and controlled
improvement → M17 full language/cognition integration → M18+ voice/multimodal
development. Research directions (uncertainty estimation, variable-order
prediction, concept drift, hierarchical representations) remain in
`docs/RESEARCH.md`. All future work preserves cognitive independence: the
language model proposes, the Cognition Engine and specialized systems decide,
validate, remember and execute under policy.

## License

Apache License 2.0 (Apache-2.0). See `LICENSE`.
