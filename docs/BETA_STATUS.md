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
