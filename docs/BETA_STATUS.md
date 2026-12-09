# Beta Status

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

Last verified local run (Windows): **51 tests passing, 1 pre-existing
failure** — the Windows `EBUSY` cleanup flake in `tests/Prediction.test.ts`
(test logic passes; temporary directory removal races a SQLite file lock).
See TESTING.md.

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
