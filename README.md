# Arcon

Experimental developmental cognitive architecture.

Arcon develops internal representations and learns from experience through its
own perception, memory, learning, prediction and association mechanisms. It is
not a finished intelligent system, and it does not claim consciousness,
sentience, general intelligence or equivalence to a human brain.

## Project vision

A cognitive architecture that builds its own world model from raw numeric
observations, persists it, and improves through prediction error — without a
pretrained model doing the thinking for it.

## Core principle

Arcon must remain cognitively independent. External AI systems may teach,
explain, correct and provide information, but they must not replace Arcon's
own perception, memory, learning, reasoning or internal cognitive model.

Source: `research/CORE PRINCIPLE RULE.txt`

## What Arcon currently does

Working Beta (verified by tests):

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
- **Optional audio perception** — synthetic PCM feature extraction and
  acoustic event segmentation (no real microphone backend).
- **Optional Python worker** — NDJSON feature extraction and segmentation
  worker, standard library only, disabled by default; TypeScript fallback
  works.

## Current architecture

TypeScript owns the cognitive runtime and persistent cognitive state:

- `src/core/` — Arcon lifecycle, event bus, types
- `src/cognition/` — attention, concept formation, prediction, association, learning
- `src/memory/` — PatternStore (SQLite, sole database owner), WorkingMemory
  (active cognitive workspace / Global Workspace), EpisodicMemory (persistent
  experience history), SemanticMemory (evidence-backed candidate knowledge)
- `src/perception/audio/` — optional audio pipeline
- `src/infrastructure/` — optional Python worker supervisor (NDJSON over
  stdin/stdout)

Python is optional and experimental; it never owns cognitive state and never
accesses the database. No pretrained LLM is used as the cognitive core.

## Cognitive processing pipeline

Observation → Working Memory → Attention → ConceptFormation → Association → Prediction → Learning → PatternStore → EpisodicMemory → SemanticMemory

See `docs/COGNITIVE_ARCHITECTURE.md` for what each component currently does,
and what is explicitly not implemented.

## Technology stack

- TypeScript (Node.js), `better-sqlite3`, `tsx`, `vitest`
- Python 3.10+ standard library (optional worker)
- SQLite for persistence

## Repository structure

```
src/          TypeScript cognitive runtime
tests/        vitest test suite (Beta 1–4, unit, parity)
python/       optional Python NDJSON worker
data/         runtime SQLite database (not version controlled)
docs/         permanent documentation
research/     CORE PRINCIPLE RULE.txt and research diagrams
```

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
prediction updates. Python is disabled by default.

## Running tests

```bash
npm test
```

Verified result: 322 tests passing, 2 pre-existing Windows `EBUSY` cleanup
flakes (`tests/Prediction.test.ts` and `tests/WorkingMemory.test.ts` — test
logic passes; temporary directory removal races a SQLite file lock). See
`docs/TESTING.md`.

## Current Beta status

**Beta 1–4 complete — READY WITH DOCUMENTED LIMITATIONS.**

Limitations:

- Pre-existing Windows `EBUSY` cleanup issue.
- Audio pipeline optional; no real microphone backend.
- Python perception experimental; not fully benchmarked.
- Full Python performance benchmarking incomplete.

See `docs/BETA_STATUS.md`.

## Known limitations

- Experimental system; no semantic understanding.
- No speech recognition or pretrained models.
- Audio perception basic and synthetic only.
- Python optional, experimental, not benchmarked end-to-end.
- Windows `EBUSY` test-cleanup flake.

## Documentation

| Document | Location |
|---|---|
| Architecture | `docs/ARCHITECTURE.md` |
| Cognitive architecture | `docs/COGNITIVE_ARCHITECTURE.md` |
| Development | `docs/DEVELOPMENT.md` |
| Testing | `docs/TESTING.md` |
| Beta status | `docs/BETA_STATUS.md` |
| Research | `docs/RESEARCH.md` |
| Core principle | `research/CORE PRINCIPLE RULE.txt` |

## Future development direction

Research directions only, not planned commitments: uncertainty estimation,
variable-order prediction, concept drift detection, hierarchical
representations, intrinsic motivation. See `docs/RESEARCH.md`. All future
work preserves cognitive independence: no pretrained LLM as cognitive core.

## License

Apache License 2.0 (Apache-2.0). See `LICENSE`.
