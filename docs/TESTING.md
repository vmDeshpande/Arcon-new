# Testing

## Test suites

| File | Covers |
|---|---|
| `tests/Attention.test.ts` | AttentionSystem matching, familiarity, adaptive rate, threshold |
| `tests/Prediction.test.ts` | PredictionSystem first-order transitions, restart restore |
| `tests/PredictionSequence.test.ts` | PredictionSystem context length 2, restart restore |
| `tests/Learning.test.ts` | LearningEngine classification, adaptive rate, history bounds, persistence |
| `tests/Associative.test.ts` | AssociativeMemory co-occurrence, windows, strength, persistence |
| `tests/Generalization.test.ts` | AttentionSystem novelty vs. match, modality and dimension separation |
| `tests/Persistence.test.ts` | PatternStore persistence and familiarity recovery across restart |
| `tests/AudioPipeline.test.ts` | PCM feature extraction, capture lifecycle, pipeline integration |
| `tests/BetaIntegration.test.ts` | Beta 1: end-to-end A → B learning, persist, predict after restart |
| `tests/WorkingMemory.test.ts` | WorkingMemory workspace, capacity/eviction, validation, Arcon integration |
| `tests/EpisodicMemory.test.ts` | EpisodicMemory recording, retrieval, persistence, Arcon integration |
| `tests/SemanticMemory.test.ts` | SemanticMemory candidates, evidence, confidence/status, persistence, Arcon integration |
| `tests/ConceptFormation.test.ts` | ConceptFormation assignment, thresholds, centroids, repeated-pattern invariants, validation, reconstruction order, lifecycle |
| `tests/ConceptFormationIntegration.test.ts` | ConceptFormation in Arcon: WorkingMemory assignment, restart reconstruction, episodic isolation, failure isolation |
| `tests/ConceptFormationExperiment.test.ts` | Corrected controlled dataset (seeds 42/7/123): pattern/observation ARI, held-out accuracy, false merges/splits, unseen isolation, reproducibility |
| `tests/MemoryConsolidation.test.ts` | MemoryConsolidation recording, retrieval, idempotent upsert, consolidation engine, persistence, Arcon integration |
| `tests/MotivationSystem.test.ts` | MotivationSystem signal computation, novelty, uncertainty, error, knowledge gap, exploration |
| `tests/CuriositySystem.test.ts` | CuriositySystem proposal generation, goal types, deduplication, priority thresholding, D1/D2 persistent dedup regression |
| `tests/GoalSystem.test.ts` | GoalSystem lifecycle, persistence, capacity, transitions, user goals, D7 atomic capacity |
| `tests/GoalEvaluator.test.ts` | GoalEvaluator progress evaluation, completion criteria, goal status filtering, D3 idempotent evidence_count, D4 creation-episode skip |
| `tests/MotivationGoalsIntegration.test.ts` | Full integration: motivation → curiosity → goals → evaluation → completion |
| `tests/FailureIsolation.test.ts` | D6 independent failure isolation around each M13 pipeline stage in Arcon's observation handler (per-stage try/catch boundaries, logging, continued evaluation of other goals) |
| `tests/BetaPersistence.test.ts` | Beta 2: multiple restart cycles, persisted transitions |
| `tests/BetaAudio.test.ts` | Beta 3: deterministic audio into cognitive observations |
| `tests/Parity.test.ts` | TypeScript ↔ Python feature and segmentation parity |

Python worker tests:

- `python/tests/test_worker.py` — worker feature dimension and segmentation
  (run with the Python virtual environment activated).

## Test commands

```bash
# Run the full TypeScript test suite once
npm test

# Run tests in watch mode
npm run test:watch
```

No test requires the Python worker except `Parity.test.ts`, which spawns
`.\python\.venv\Scripts\python.exe`; it passes when the virtual environment
exists.

## Verified result

Final M13 audit run (Windows): **335 tests passing, 0 failing** (27 files).
This is the 324-test baseline plus 11 audit-added tests (D2 evidence-identity
cases, D7 atomicity, D6 cross-stage continuation, D5 Working Memory
restart/single-entry assertions).

Audit-baseline run (before audit fixes) was 320 passing / 4 failing:

- `tests/Parity.test.ts` "frame features 440Hz" — 5s timeout under full-suite
  parallel load; passes individually (2/2) and in final full runs.
  Intermittent load timeout, not an M13 regression (test predates M13).
  Scoped 30s timeouts were added to the two Python-spawning Parity tests.
- `tests/MotivationGoalsIntegration.test.ts` "respects goal capacity limits
  for completed goals" — 5s timeout under full-suite load; passes
  individually and in final full runs. Intermittent load timeout; a scoped
  30s timeout was added to that single test. No global timeout/concurrency
  change was made.
- `tests/Prediction.test.ts` "should restore transitions after restarting"
  and `tests/WorkingMemory.test.ts` "two Arcon instances do not share
  working memory" — reported as Windows `EBUSY` from cleanup in `finally`.
  Investigation showed the EBUSY masked the primary failures: (1) first-order
  `pattern_transitions` table was never created by PatternStore (pre-M13;
  `PredictionSystem` with default context length 1 throws "no such table" on
  a fresh database), and (2) the Working Memory test asserted a pre-M13 exact
  entry count that M13 goal entries legitimately change. Both primaries are
  fixed (table creation; isolation assertion without exact count) and cleanup
  now retries directory removal instead of throwing on first EBUSY. The
  previous claim that "test logic passes" in these two tests was incorrect:
  the assertions after the masked points had not been reached.

There is no typecheck script in `package.json`. `npx tsc --noEmit` currently
fails repo-wide with several hundred errors, overwhelmingly a pre-existing
configuration class (`type: commonjs` vs ESM sources, `verbatimModuleSyntax`,
`exactOptionalPropertyTypes`) plus strict-mode findings in untouched modules.
M13 source-level semantic errors present at baseline (including
`TS2565: Property 'goals' is used before being assigned` in `Arcon.ts`, the
wiring defect behind D1/D2, and unknown Curiosity/Motivation constructor
options) are fixed; the remaining Arcon.ts error (`memoryConsolidation`
option typing) predates M13 (Memory Consolidation milestone).

## Known Windows EBUSY issue (resolved)

On Windows, `better-sqlite3` can retain a file lock briefly after a database
connection is closed, causing `EBUSY: resource busy or locked` when a test
deletes its temporary database directory. The two formerly failing tests now
retry removal (20 attempts, 50ms apart) and do not mask primary assertion
failures from `finally` blocks. Other tests already closed stores before
deleting directories and swallowed cleanup errors.

## Python parity tests

Run from the repository root with the Python virtual environment activated:

```cmd
cd python
.venv\Scripts\Activate.ps1  # PowerShell, or .venv\Scripts\activate in CMD
cd ..
python -m unittest python/tests/test_worker.py
```

Or run `npm test`, which includes `Parity.test.ts` spawning the worker
directly.
