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

Current local run (Windows): **229 tests passing, 1 pre-existing failure**
(230 total). Baseline before Milestone 12 was 189 passing with the same
single failure; Milestone 12 adds 40 tests (MemoryConsolidation) with no new
failures. `npx tsc --noEmit` is not a project script and currently reports
pre-existing repo-wide configuration errors (package `type` is `commonjs`
while sources are ESM, plus unrelated strict-mode findings in untouched
modules); the new MemoryConsolidation code introduces no new semantic type
errors beyond that shared configuration class.

The single failure is the Windows `EBUSY` file-lock cleanup flake in
`tests/Prediction.test.ts` ("should restore transitions after restarting"):
the test logic passes, but removal of the temporary test directory fails
because Windows briefly holds the SQLite file lock after store close. This is
a pre-existing test-harness issue, not a cognitive logic failure, and it does
not affect `data/arcon.db`.

## Known Windows EBUSY issue

On Windows, `better-sqlite3` can retain a file lock briefly after a database
connection is closed, causing `EBUSY: resource busy or locked` when a test
deletes its temporary database directory. Workarounds already applied in
tests: close stores before deleting directories and use `force: true`. The
flake remains pre-existing and is documented in BETA_STATUS.md.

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
