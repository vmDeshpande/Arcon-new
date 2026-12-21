# Beta Status

## Current status (post-M14c-F, roadmap v2)

**M1–M13, M14a, M14b, and M14c-A–D complete. M14c-E BLOCKED. M14c-F COMPLETE_WITH_LIMITATIONS.** Next milestone: M15-A (language architecture and data contracts, definitions only; no neural training). M17 Phase 1 COMPLETE; M17 Phase 2 NOT STARTED — no language model is integrated into live conversations.

Authoritative direction: `../ARCON_CORE_PRINCIPLE_v2.md` + `../ARCON_ROADMAP_v2.md` — pretrained foundation model (`Qwen/Qwen3-1.7B-Base`, Base checkpoint) + Arcon-specific fine-tuning + independent cognitive architecture. The language model is **planned only** (LLM-0 validation pending): not downloaded, fine-tuned, or integrated into live conversation, and no identity/capabilities are claimed for it. See `../experiments/llm/MODEL_DEVELOPMENT.md` and `../guides/LANGUAGE_INTEGRATION.md`. Historical milestone sections below retain their as-delivered wording (e.g. M14b "no LLM/SLM or pretrained anything" describes M14b itself); the v2 direction does not retroactively change them.

## Status

**Beta 1–4 complete.**

**Final verdict: READY WITH DOCUMENTED LIMITATIONS.**

The core cognitive Beta is functional: pattern recognition, persistent
pattern memory, first- and second-order prediction, prediction-error
classification, adaptive learning rates, associative memory, persistence
across restart, and optional audio/Python paths are all exercised by the test
suite.

## Verified evidence

- Beta 1 end-to-end cognitive learning: `tests/BetaIntegration.test.ts` —
  learns A → B, persists to SQLite, predicts B after A following restart.
- Beta 2 persistence/restart stability: `tests/BetaPersistence.test.ts` —
  survives multiple restart cycles and retains multiple transitions.
- Beta 3 audio pipeline integration: `tests/BetaAudio.test.ts` —
  deterministic synthetic audio reaches the cognitive runtime.
- Beta 4 Python optional parity: `tests/Parity.test.ts` and
  `python/tests/test_worker.py` — TypeScript and Python feature extraction
  and segmentation match within tolerance; TS fallback works when Python is
  unavailable.

## Test result

Last verified local run (Windows): **322 tests passing, 2 pre-existing
failures** — the Windows `EBUSY` cleanup flake in `tests/Prediction.test.ts`
("should restore transitions after restarting") and
`tests/WorkingMemory.test.ts` ("two Arcon instances do not share working
memory" — test logic passes; temporary directory removal races a SQLite file
lock). See TESTING.md.

## Documented limitations

1. **Pre-existing Windows EBUSY cleanup issue** — test temporary-directory
   removal can fail on Windows due to SQLite file-lock timing. Pre-existing;
   does not affect `data/arcon.db` or runtime behavior.
2. **Audio pipeline is optional; no real microphone backend** — audio input
   is synthetic only; `AudioCapture`/`AudioPipeline` are not wired into
   `Arcon` by default.
3. **Python perception remains experimental** — the Python worker is
   disabled by default, standard-library only, and not fully benchmarked.
   TypeScript remains the cognitive authority.
4. **Full Python performance benchmarking is incomplete** — algorithm parity
   is verified; end-to-end performance benchmarks are not.

## What this means

READY WITH DOCUMENTED LIMITATIONS means the Beta cognitive core works and is
verified by tests, with the limitations above explicitly known and accepted.
It does not mean Arcon is complete, generally intelligent, or equivalent to
any biological system.

## Milestone 7 — Working Memory / Global Workspace (implemented)

A bounded, in-memory Working Memory / Global Workspace has been added as
`src/memory/WorkingMemory.ts`, integrated into `Arcon` (`src/core/Arcon.ts`).

- Implemented in TypeScript (cognitive runtime), not Python.
- Maintains active cognitive context: observations, goals, memory references,
  cognitive results, task state.
- Configurable capacity (`maxEntries`, default 100) with deterministic eviction
  (expired first, then lowest activation, then oldest); active goals protected.
- Immutable snapshots; in-memory and ephemeral (not persisted to SQLite).
- Integrates via the existing EventBus (`WORKSPACE_UPDATED`); no competing
  event system.
- Python must not access or modify Working Memory.

Tests: `tests/WorkingMemory.test.ts` (27 tests covering basic operation,
capacity/eviction, context management, validation, and Arcon integration).

Verified result with Working Memory: **78 tests passing, 1 pre-existing
Windows `EBUSY` cleanup flake** in `tests/Prediction.test.ts` (test logic
passes; temporary directory removal races a SQLite file lock).

## Milestone 8 — Episodic Memory & Contextual Recall (implemented)

A persistent Episodic Memory has been added as `src/memory/EpisodicMemory.ts`,
integrated into `Arcon` (`src/core/Arcon.ts`).

- Implemented in TypeScript (cognitive runtime), not Python.
- Records one episode per observation processed by Arcon, including the
  original observation and its cognitive outcomes (attention, prediction,
  learning).
- Persisted in an `episodes` table in `data/arcon.db` (own `better-sqlite3`
  connection); survives process restarts.
- Retrieval API: `get(id)`, `getRecent(limit)`, `getByPatternId(patternId,
  limit)`, `getByTimestampRange(start, end, limit)` — all bounded by an
  explicit limit, deterministic ordering, deep-cloned snapshots.
- Append-only; no automatic pruning or summarization in this milestone.
- Integrates via the existing `OBSERVATION_RECEIVED` handler (one episode per
  observation, no duplicates); no competing event system.
- Python must not access or modify Episodic Memory.

Tests: `tests/EpisodicMemory.test.ts` (28 tests covering recording, retrieval,
persistence across restart, integrity, and Arcon integration).

Verified result with Episodic Memory: **106 tests passing, 1 pre-existing
Windows `EBUSY` cleanup flake** in `tests/Prediction.test.ts` (test logic
passes; temporary directory removal races a SQLite file lock).

## Milestone 9 — Semantic Memory & Knowledge Formation (implemented)

An evidence-backed Semantic Memory has been added as
`src/memory/SemanticMemory.ts`, integrated into `Arcon`
(`src/core/Arcon.ts`).

- Implemented in TypeScript (cognitive runtime), not Python.
- Derives structured candidate knowledge from recorded experiences via
  EpisodicMemory — no externally supplied knowledge, no LLM, no embeddings.
- Knowledge model: subject / predicate / object relationships (e.g.
  `followed_by`) with supporting and contradicting episode references.
- Evidence and provenance preserved; knowledge references episode IDs without
  duplicating episode content.
- Confidence = supportingEvidence / totalEvidence (0 to 1). Not a calibrated
  probability; high confidence does not imply causation.
- Status: `candidate` (insufficient evidence), `supported` (evidenceCount >= 2
  AND confidence > 0.5), `disputed` (contradiction exists AND confidence <= 0.5).
- Supported candidates remain revisable when contradictory evidence arrives.
- Persisted in a `semantic_knowledge` table in `data/arcon.db` (own
  `better-sqlite3` connection); survives process restarts.
- Retrieval API: `get(id)`, `getBySubject(subject, limit)`,
  `getByPredicate(predicate, limit)`, `getAll(limit)` — all bounded by an
  explicit limit, deterministic ordering, deep-cloned snapshots.
- Append-only and revisable; no automatic pruning or summarization.
- Integrates via the `OBSERVATION_RECEIVED` handler — one `followed_by`
  candidate per observation when a previous pattern exists; no duplicates.
- No competing event system; Python must not access or modify Semantic Memory.

Tests: `tests/SemanticMemory.test.ts` (35 tests covering knowledge creation,
supporting/contradicting evidence, retrieval, persistence across restart,
integrity, Arcon integration, and shutdown maintenance).

Verified result with Semantic Memory: **141 tests passing, 1 pre-existing
Windows `EBUSY` cleanup flake** in `tests/Prediction.test.ts` (test logic
passes; temporary directory removal races a SQLite file lock).

## Milestone 11 — ConceptFormation (minimum viable, with Milestone 10.2 corrections)

- Implemented in TypeScript inside the cognitive runtime
  (`src/cognition/concept-formation/ConceptFormation.ts`), not Python: the
  algorithm is incremental prototype clustering with simple RMS distance
  math, consumes AttentionSystem output directly, and its state belongs to
  Arcon. No NumPy, no NDJSON protocol change, no new dependencies.
- Groups distinct Attention patterns into flat concepts: nearest concept
  centroid within RMS threshold 0.25 (`distance <= threshold`) wins,
  otherwise a new concept is created — unseen categories are never forced
  into known concepts. Modality and feature dimension are hard boundaries.
- Concept centroid = unweighted mean of member pattern centroids; encounter
  counts are informational only.
- Explicit pattern→concept membership record: repeated processing of the
  same pattern is idempotent, updated centroids replace the previous
  contribution, membership stays unique. Patterns do not migrate between
  concepts (documented limitation); modality/dimension changes for an
  existing pattern are rejected atomically after validation.
- Concepts are in-memory derived state (no SQLite table), reconstructed on
  startup by replaying persisted patterns sorted by `lastSeenAt`, then
  pattern ID. Same order → identical partition/centroids; incremental
  clustering is order-sensitive in general. Concept IDs are session-local
  and never persisted; pattern IDs remain the durable references.
- Exposed per-observation in WorkingMemory (`conceptId`, `patternId`
  metadata) via the existing `WorkingMemory.update` API; never written to
  EpisodicMemory. Failures are isolated in `Arcon` and cannot block
  association, prediction, learning, or episodic/semantic recording.
- Corrected controlled experiment (the Milestone 10.1 unseen vector at
  ~0.15 RMS from known concept centroids would have been absorbed at
  threshold 0.25): replacement unseen category ≥0.50 RMS from ideal known
  concept centroids (≥0.47 worst-case at noise ε=0.015), ≥0.40 from known
  pattern centers. Seeds 42/7/123 through the full Arcon pipeline: 4
  training patterns → 2 concepts, pattern ARI 1.0, held-out accuracy 1.0,
  observation ARI 1.0, 0 false merges/splits, unseen isolation 1.0,
  membership stability 1.0 per seed. Demonstrates statistical grouping
  only — no semantic understanding or grounding claim.
- Tests: `tests/ConceptFormation.test.ts` (26 unit),
  `tests/ConceptFormationIntegration.test.ts` (8 integration),
  `tests/ConceptFormationExperiment.test.ts` (14 experiment/geometry).
- Not implemented: hierarchies, split/merge, migration, drift detection,
  embeddings, semantic naming. See ARCHITECTURE.md "Concept Formation".

Verified result with ConceptFormation: **189 tests passing, 1 pre-existing
Windows `EBUSY` cleanup flake** in `tests/Prediction.test.ts` (test logic
passes; temporary directory removal races a SQLite file lock). Baseline
before this milestone was 141 passing with the identical single failure;
no new failures were introduced.

## Milestone 12 — Memory Consolidation (implemented)

A dedicated Memory Consolidation system has been added as
`src/memory/MemoryConsolidation.ts`, integrated into `Arcon`
(`src/core/Arcon.ts`).

- Implemented in TypeScript (cognitive runtime), not Python.
- Reviews accumulated episodic experiences and produces persistent,
  evidence-backed statistical summaries.
- Consolidation types: `pattern_statistics` (per-pattern aggregates:
  encounter count, first/last timestamps, average familiarity, attention,
  prediction error) and `pattern_sequence` (observed `followed_by`
  relationships with frequency and supporting episodes).
- Explicit trigger via `arcon.consolidateMemories({ limit?, sinceTimestamp? })`
  — processes a bounded batch of episodes (default 100) from a time range.
- Idempotent and incremental: repeated execution on unchanged data creates no
  duplicates; new episodes are merged with existing consolidated records using
  weighted averages.
- Full provenance: every consolidated record preserves `sourceEpisodeIds`,
  enabling traceability from statistics back to raw episodes.
- No semantic inference: pattern IDs remain opaque identifiers; consolidation
  reports *what was observed how often*, not *what it means*.
- Failure isolation: consolidation errors are captured in the result and never
  crash Arcon or corrupt existing memories.
- Non-blocking: consolidation runs in the foreground but is explicitly
  invoked; it does not run on every observation and does not block the
  observation pipeline.
- Persisted in a `consolidated_memories` table in `data/arcon.db` (own
  `better-sqlite3` connection); survives process restarts.
- Retrieval API: `get(id)`, `getByType(type, limit)`, `getByPatternId(patternId, limit)`,
  `getAll(limit)` — all bounded by an explicit limit, deterministic ordering,
  deep-cloned snapshots.
- `Arcon.stop()` closes the MemoryConsolidation connection.

Tests: `tests/MemoryConsolidation.test.ts` (40 tests covering basic operations,
idempotent upsert, retrieval, integrity, persistence, consolidation engine
behavior, and Arcon integration).

Verified result with Memory Consolidation: **229 tests passing, 1 pre-existing
Windows `EBUSY` cleanup flake** in `tests/Prediction.test.ts` (test logic
passes; temporary directory removal races a SQLite file lock). Baseline
before this milestone was 189 passing with the identical single failure;
no new failures were introduced.

## Milestone 13 — Goals and Intrinsic Motivation (implemented)

A minimum viable Goals and Intrinsic Motivation architecture has been added as
`src/cognition/motivation/` and `src/cognition/goals/`, integrated into `Arcon`
(`src/core/Arcon.ts`).

- **MotivationSystem** (`src/cognition/motivation/MotivationSystem.ts`): computes
  five motivation signals (novelty, prediction uncertainty, prediction error,
  knowledge gap, exploration opportunity) from Arcon's cognitive state, with
  configurable weights and rolling history.
- **CuriositySystem** (`src/cognition/motivation/CuriositySystem.ts`): evaluates
  motivation signals and proposes investigation goals (investigate_pattern,
  explore_concept, resolve_uncertainty, investigate_prediction_failure,
  gather_evidence) with deduplication and priority thresholding.
- **GoalSystem** (`src/cognition/goals/GoalSystem.ts`): manages goal lifecycle
  (proposed → active → paused ↔ active → completed | abandoned), persists
  full state to the shared `data/arcon.db` SQLite database, enforces capacity
  limits, adds active goals to Working Memory.
- **GoalEvaluator** (`src/cognition/goals/GoalEvaluator.ts`): evaluates goal
  progress against new episodes using multiple completion criteria
  (evidence_count, observation_count, prediction_accuracy, confidence_threshold,
  custom); updates progress and emits `GOAL_COMPLETED` events.
- New EventBus event types: `GOAL_CREATED`, `GOAL_COMPLETED`.
- All modules implemented in TypeScript (cognitive runtime), no LLM/embeddings/
  external AI; no new database files.

Tests:
- `tests/MotivationSystem.test.ts` (10 unit tests)
- `tests/CuriositySystem.test.ts` (22 unit tests — includes D1/D2 persistent
  goal deduplication regression tests)
- `tests/GoalSystem.test.ts` (20 unit tests)
- `tests/GoalEvaluator.test.ts` (26 unit tests — includes D3 idempotent
  evidence_count and D4 creation-episode-skip regression tests)
- `tests/MotivationGoalsIntegration.test.ts` (10 integration tests)
- `tests/FailureIsolation.test.ts` (12 tests — D6 independent failure
  isolation around each M13 pipeline stage)

Verified result with Goals and Intrinsic Motivation: **335 tests passing,
0 failing** in the final M13 audit run (324 baseline tests + 11 audit-added
tests). At audit baseline the suite was 320 passing / 4 failing: two
load-related 5s timeouts (Parity, goal-capacity — both pass individually)
and two Windows `EBUSY` cleanup failures in `tests/Prediction.test.ts` and
`tests/WorkingMemory.test.ts`. Audit investigation showed the EBUSY errors
were thrown from `finally` cleanup and masked the primary failures: a
missing `pattern_transitions` table creation in PatternStore (pre-M13) and
a stale pre-M13 Working Memory entry-count assertion. Both primaries are
fixed and cleanup now retries directory removal; the earlier claim that
"test logic passes" for those two tests was incorrect. No M13 regression
remains open; see `../testing/TESTING.md`.

## Milestone 14a — Evidence Retrieval & Reasoning Engine (implemented)

A read-only reasoning foundation has been added as
`src/cognition/reasoning/` (`types.ts`, `EvidenceRetriever.ts`,
`ReasoningEngine.ts`, `index.ts`), not yet wired into `Arcon.observe()`.

- **EvidenceRetriever**: bounded (default 20/20/20/10/20/20 per source,
  validated), relevance-seeded retrieval from EpisodicMemory,
  SemanticMemory, PatternStore, ConceptFormation, MemoryConsolidation,
  WorkingMemory and GoalSystem via their existing APIs, producing an
  `EvidenceBundle` with per-item provenance references, per-source status,
  and limitations. A missing/failing source is logged and recorded; it does
  not block other sources or fabricate knowledge.
- **ReasoningEngine**: six deterministic operations with evidence-traced
  conclusions — relationship traversal (depth-capped, cycle-safe), evidence
  comparison (no equivalence claim from recorded-field matches), similar
  patterns (ConceptFormation RMS distance/threshold reused), conservative
  contradiction identification (branching successors are not contradictions
  unless a predicate is declared functional), ordinal evidence-strength
  assessment over distinct episode counts (not a probability), and sequence
  projection via a new read-only `PredictionSystem.predictNext()` (live
  prediction state is never mutated by reasoning).
- No LLM/SLM, embeddings, vector store, network, shell, or filesystem use.
  DecisionSystem and OutcomeEvaluator were delivered in M14b (below); a
  future Arcon-trained language model may consume structured results but will
  not be the authority for memory or conclusions.

Tests:

- `tests/EvidenceRetriever.test.ts` (19 tests — per-source retrieval,
  limits, dedup, provenance, determinism, missing sources/goals/episodes,
  failure isolation, goal/episode seeding order, goal-evidence priority,
  lookup/expansion failure handling, request-id validation)
- `tests/ReasoningEngine.test.ts` (23 tests — all six operations, depth/
  cycle limits, conservative contradictions, insufficient evidence,
  projection non-mutation, traceability, equivalent-edge deduplication,
  discriminated conclusion-detail narrowing, input validation)

Verified result with M14a after audit remediation: **377 tests passing,
0 failing** (335 baseline + 42 M14a/remediation tests). Remediation fixed
goal/episode-first retrieval seeding, merged equivalent relationship edges
from multiple sources into single conclusions, replaced untyped conclusion
details with a discriminated union keyed by `kind`, prioritised goal-recorded
semantic evidence, hardened episode/concept-expansion failure handling, and
added consistent request/engine input validation. `npx tsc --noEmit` still
fails repo-wide on the pre-existing configuration class (638 errors);
M14a sources add no semantic type errors. See `../testing/TESTING.md`.

## Milestone 14b — Decision System & Outcome Evaluator (implemented)

A minimum-sufficient internal decision-and-evaluation layer has been added as
`src/cognition/decision/` (`types.ts`, `DecisionSystem.ts`,
`OutcomeEvaluator.ts`, `index.ts`), consuming M14a bundles/results and
**not** yet wired into `Arcon.observe()` (M14c owns runtime integration). It
performs no external action: no shell, filesystem, network, API, scheduling,
planning, or autonomous execution, and no LLM/SLM or pretrained anything.

- **DecisionSystem**: generates evidence-bound internal candidates
  (`focus_attention`, `retrieve_memory`, `investigate_relationship`,
  `investigate_uncertainty`, `gather_evidence`, `propose_subgoal`,
  `await_evidence` fallback) with per-type payloads and full provenance
  (Decision → Candidate → ReasoningResult → EvidenceBundle → memory refs).
  Transparent deterministic scoring
  (`0.35·goalRelevance + 0.30·evidenceSupport + 0.20·reasoningStrength +
  0.15·uncertaintyValue − 0.35·contradictionPenalty − 0.15·cognitiveCost`,
  clamped [0,1]; a ranking heuristic, not a probability), contradiction
  penalties plus a hard block on `propose_subgoal` under unresolved
  contradiction, a zero-evidence score cap, and `await_evidence` whenever no
  candidate clears the minimum utility. Deduplication fingerprints
  (goal, action, target, distinct evidence set) in a bounded in-memory
  history (default 100); no persistence was added in M14b.
- **OutcomeEvaluator**: compares predictions only against later observed
  episodes (original episodes excluded, duplicates removed, exact preceding
  context required), producing `success` / `partial_success` / `failure` /
  `inconclusive` / `awaiting_evidence` / `not_applicable` with matched and
  contradicting episode provenance. Missing evidence is awaiting, never
  failure; goal progress delta is reported separately and never implies
  causation; feedback is deterministic per decision+candidate+later-evidence
  identity and modifies no cognitive store. No automatic learning update.

Tests:

- `tests/DecisionSystem.test.ts` (29 tests — generation from every M14a
  conclusion kind, provenance, deterministic scoring/tie-breaking and golden
  score arithmetic, goal relevance incl. completed goals, contradiction
  safeguards incl. contested-target focus blocking, candidate merging,
  payload-distinct identity, insufficient-evidence fallback, duplicate
  prevention and new-evidence reconsideration, seeded/bounded history,
  `maxCandidates` consistency, validation, immutability,
  no-external-execution vocabulary)
- `tests/OutcomeEvaluator.test.ts` (49 tests — matched/contradicted/partial
  predictions, missing/insufficient context, temporal eligibility cutoff,
  sequence continuity incl. two-step contexts, decision/reasoning/bundle
  cross-binding, original-episode exclusion, no self-comparison, duplicate
  episodes, goal-progress separation/identity and non-causality,
  repeated-evaluation determinism, new-evidence re-evaluation, missing
  prediction, relationship support, inconclusive/not-applicable, validation)

Verified result with M14b after independent-audit remediation: **455 tests
passing, 0 failing** (31 files; 377 baseline + 78 M14b tests).
Remediation hardened OutcomeEvaluator with an explicit temporal eligibility
cutoff (strictly-greater observation timestamps only; default
`decision.createdAt`, with `evaluationCutoff` able to move it later but never
earlier than the decision),
caller-declared episode continuity (`contiguous`/`filtered`/`unknown` —
prediction matching is conclusive only for contiguous sequences), and strict
decision↔reasoning↔bundle↔prediction cross-binding with original-bundle
reference resolution. DecisionSystem candidate identity now includes every
meaning-changing payload field, `focus_attention` on a directly
disputed/contradicted pattern is blocked alongside `propose_subgoal`, and
`deferredCandidates` only references returned candidates. `npx tsc --noEmit`
reports 673 pre-existing
configuration-class errors repo-wide (TS1295/TS1287 and related strict-mode
debt in untouched modules) and **zero semantic errors in M14b sources/tests**
outside that config class; the project typecheck does not pass and unrelated
TS debt was not fixed. See `../testing/TESTING.md`.

Explicitly not implemented in M14b (as delivered): `Arcon.observe()` integration, scheduling,
action execution of any kind, persistence of decisions/outcomes, automatic
learning from feedback, multi-step planning, and any language model.
(M14c-A subsequently added the first `Arcon.observe()` integration,
marker-only; the language-model items remain future LLM-0–LLM-3 work.)

Implemented in M14c-A: the first runtime integration of M14a/M14b into
`Arcon.observe()` via `CognitiveRuntimeAdapter` (`src/cognition/runtime/`),
invoked after the existing goal lifecycle. It generates decisions from
bounded evidence + reasoning, records each selected intention as a
marker-only WorkingMemory `cognitive_result` entry, and publishes
`DECISION_MADE`, with per-substage failure isolation. Arcon does **not**
execute intentions, create goals from decisions, track pending decisions,
or evaluate outcomes at runtime; those remain later M14c phases. Verified:
24 new M14c-A tests passing plus 132 M14a/M14b/FailureIsolation regression
tests; `npx tsc --noEmit --skipLibCheck` reports 701 pre-existing
configuration-class errors repo-wide and zero semantic errors in M14c-A
sources/tests (full-suite re-run deferred because it rewrites tracked
test database artifacts; see `../testing/TESTING.md`).
