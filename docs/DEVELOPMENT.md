# Development

Verified instructions for setting up, running and developing Arcon.

## Prerequisites

- Node.js (LTS recommended). `npm` or compatible package manager.
- Python 3.10+ — required only for the optional Python worker; Arcon runs
  without it.

## Installation

```bash
npm install
```

This installs the TypeScript runtime dependencies (`better-sqlite3`) and dev
dependencies (`tsx`, `typescript`, `vitest`).

### Python environment (optional)

From the repository root (Windows CMD):

```cmd
cd python
py -3 -m venv .venv
.venv\Scripts\activate
```

PowerShell:

```powershell
cd python
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1
```

The worker uses the Python standard library only; `requirements.txt` exists
but no external packages are required for the current worker. Deactivate with
`deactivate`.

## Configuration

No required environment variables. The default database path is
`data/arcon.db` (excluded from version control by `.gitignore`).

`Arcon` constructor options:

- `databasePath` — SQLite database path (default `data/arcon.db`).
- `audioPipeline` — optional object with an `observe` method for audio input.
- `pythonEnabled` — start the optional Python worker (default `false`).
- `repoRoot` — repository root used to resolve the Python worker path.
- `workingMemory` — optional pre-built `WorkingMemory` instance (default: a
  new `WorkingMemory` with `maxEntries: 100`).
- `episodicMemory` — optional pre-built `EpisodicMemory` instance (default: a
  new `EpisodicMemory` using the same `databasePath`).
- `semanticMemory` — optional pre-built `SemanticMemory` instance (default: a
  new `SemanticMemory` using the same `databasePath`).
- `conceptFormation` — optional pre-built `ConceptFormation` instance
  (default: a new `ConceptFormation` with threshold 0.25). Concepts are
  in-memory derived state rebuilt from persisted patterns on startup.
- `conceptSimilarityThreshold` — optional ConceptFormation threshold
  (default 0.25) used when no `conceptFormation` instance is injected.
- `workingMemory` — optional pre-built `WorkingMemory` instance (default: a
  new `WorkingMemory` with `maxEntries: 100`).

## Running Arcon

```bash
npm run dev
```

Runs `tsx src/index.ts`, which executes a built-in demonstration: learns the
repeating sequence A → B, then presents an unexpected pattern C, logging
prediction updates to the console. Python is disabled by default.

To run with Python enabled, construct `Arcon({ pythonEnabled: true })` in
your own entry point and ensure the Python virtual environment exists.

## Development workflow

| Task | Command |
|---|---|
| Install dependencies | `npm install` |
| Run Arcon demonstration | `npm run dev` |
| Run test suite once | `npm test` |
| Run tests in watch mode | `npm run test:watch` |

Tests use vitest (`vitest run`). TypeScript source is under `src/`, tests
under `tests/`.

Each test that touches SQLite uses a temporary database in the OS temp
directory and removes it afterward, so the local `data/arcon.db` is never
modified by the test suite.

## Source layout

- `src/index.ts` — application entry point
- `src/core/` — Arcon runtime, EventBus, types
- `src/cognition/` — attention, concept-formation, prediction, association, learning,
  motivation (MotivationSystem, CuriositySystem), goals (GoalSystem, GoalEvaluator)
- `src/memory/` — PatternStore (SQLite), WorkingMemory (active cognitive
  workspace), EpisodicMemory (persistent experience history),
  SemanticMemory (evidence-backed candidate knowledge). GoalSystem persists
  goals to the same SQLite database (`goals` table) and synchronizes them
  into Working Memory; goal dedup history therefore survives restart.
- `src/perception/audio/` — audio capture, pipeline, PCM features, segmenter
- `src/infrastructure/` — Python worker, supervisor, protocol
- `tests/` — vitest test suite
- `python/` — optional Python NDJSON worker (standard library only)
- `data/` — runtime SQLite database (not version controlled)
- `docs/` — permanent documentation
- `research/` — CORE PRINCIPLE RULE.txt and research diagrams
