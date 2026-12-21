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

The worker uses NumPy for feature extraction (`arcon_engine/perception/features.py`);
segmentation is pure Python. Install the dependency with
`pip install -r requirements.txt` inside the virtual environment
(`numpy>=2.0`; see `python/requirements.txt`). Deactivate with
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
  motivation (MotivationSystem, CuriositySystem), goals (GoalSystem, GoalEvaluator),
  reasoning (M14a: EvidenceRetriever, ReasoningEngine), decision (M14b:
  DecisionSystem, OutcomeEvaluator), runtime (M14c-A: CognitiveRuntimeAdapter)
- `src/llm/` — language integration boundary (M17 Phase 1): feature flag,
  bounded conversation history, typed conversational interface; reuses the
  verified shadow-mode serializer/validator/transport. Disabled by default;
  no model is connected to live conversation.
- `src/persona/` — Persona System: data contracts (`types.ts`), validation
  (`validation.ts`), templates (`templates.ts`), paths (`paths.ts`),
  repository (`repository.ts`), proposals (`proposals.ts`), retrieval
  (`retrieval.ts`), context compiler (`contextCompiler.ts`), unified
  retrieval (`unifiedRetrieval.ts`), proposal store (`proposalStore.ts`),
  barrel exports (`index.ts`).
- `src/tools/` — Tool Execution Engine: contracts (`types.ts`), errors
  (`errors.ts`), validation (`validation.ts`), registry (`registry.ts`),
  policy (`policy.ts`), approval (`approval.ts`), audit (`audit.ts`),
  executor (`executor.ts`), persona provider (`providers/persona/`),
  barrel exports (`index.ts`).
- `src/memory/` — PatternStore (SQLite), WorkingMemory (active cognitive
  workspace), EpisodicMemory (persistent experience history),
  SemanticMemory (evidence-backed candidate knowledge). GoalSystem persists
  goals to the same SQLite database (`goals` table) and synchronizes them
  into Working Memory; goal dedup history therefore survives restart.
- `src/perception/audio/` — audio capture, pipeline, PCM features, segmenter
- `src/infrastructure/` — Python worker, supervisor, protocol
- `tests/` — vitest test suite
- `python/` — optional Python NDJSON worker (NumPy feature extraction)
- `data/` — runtime SQLite database (not version controlled)
- `docs/` — permanent documentation
- `ml/arcon-slm/` — ML experimentation workspace (datasets, adapters,
  checkpoints, training/inference scripts). Git-ignored outputs; not part of
  routine TypeScript development.
- `research/` — historical CORE PRINCIPLE RULE.txt (superseded by
  `docs/ARCON_CORE_PRINCIPLE_v2.md`) and research diagrams

## Model development (ML workspace)

The ML experimentation workspace lives at `ml/arcon-slm/` and is separate
from the TypeScript cognitive runtime. `npm install` does not fetch any
model and the TypeScript runtime works without this workspace's ML
dependencies.

Executed pilot family (LLM-0+): three QLoRA adapters trained against the
pinned base `Qwen/Qwen3-1.7B-Base` @
`ea980cb0a6c2ae4b936e82123acc929f1cec04c1`:

- `outputs/arcon-identity-pilot/` (v0.2) — recommended experimental
  reference adapter; not promoted.
- `outputs/arcon-identity-pilot-v0.3/` (v0.3) — verdict REJECTED_REGRESSION.
- `outputs/arcon-identity-pilot-v0.4/selected/` (v0.4) — verdict
  NO_MEANINGFUL_IMPROVEMENT; not promoted.

Datasets under `datasets/v0.2/`, `datasets/v0.3/`, `datasets/v0.4/`,
`datasets/v0.4.1/`. v0.4.1 (98/20/31 converted) was used for the v0.4
experiment. None of the adapters is production-ready; none demonstrated
reliable grounded structured proposals (grounded 0/31 across all four on
the v0.4.1 test split).

**Fine-tuning is optional.** None of the adapters is required for Arcon's
identity, personality, or conversational capability. The Persona System
maintains those independently under `src/persona/`. Model adaptation may be
pursued only when justified by measurable benefits.

Follow `../../experiments/llm/MODEL_DEVELOPMENT.md` and `../ARCON_ROADMAP_v2.md` §§11–14;
do not download checkpoints, create datasets, or start training as part of
routine TypeScript development. LLM-1/LLM-2/LLM-3 acceptance criteria are
not met. The optional Python worker under `python/` is the existing
perception worker only and is unrelated to future model training.
