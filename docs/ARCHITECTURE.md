# Architecture

Arcon is a TypeScript-first cognitive runtime. TypeScript owns the cognitive
coordination, lifecycle, persistence, and safety. Python is an optional
experimental worker and does not own cognitive state.

## Implemented system

Entry point: `src/index.ts` — creates an `Arcon` instance, drives a
demonstration sequence (A → B learning, then an unexpected C), logs
`PREDICTION_UPDATED` events, and stops.

### Core (`src/core/`)

- `Arcon.ts` — runtime lifecycle (`start`, `observe`, `stop`), wires the
  cognitive subsystems together, owns the `EventBus` and `PatternStore`,
  optionally supervises the Python worker.
- `EventBus.ts` — thin wrapper over Node `EventEmitter`; publishes and
  subscribes to typed cognitive events (`OBSERVATION_RECEIVED`,
  `ATTENTION_UPDATED`, `PREDICTION_UPDATED`, `LEARNING_UPDATED`,
  `ARCON_STARTED`).
- `types.ts` — `Observation` (id, modality, timestamp, features, source),
  `SensoryModality` (`audio` | `vision` | `other`), `CognitiveEvent<T>`.

### Cognitive subsystems (`src/cognition/`)

- `attention/AttentionSystem.ts` — online prototype clustering. Matches an
  observation against stored prototypes by Euclidean distance (similarity
  threshold 0.15), creates new prototypes for novel input, updates centroids
  incrementally, tracks encounters, familiarity, novelty and attention.
- `prediction/PredictionSystem.ts` — first- and second-order successor-count
  prediction. Maintains transition counts per context, predicts the most
  frequent successor, reports `probabilityOfActual` and `predictionError`
  (1 − probability). Prediction is evaluated before the current transition is
  learned, preventing self-leakage. Context length is configurable (1 or 2);
  Arcon runs with context length 2.
- `association/AssociativeMemory.ts` — sliding-window co-occurrence memory
  with optional time gap and observation limits; normalized strength with time
  decay; persisted to SQLite.
- `learning/LearningEngine.ts` — classifies each experience
  (`novel`, `predictable`, `sequence_error`, `unpredicted`), tracks an EMA of
  prediction error, and derives an adaptive learning rate between a base and a
  maximum. Bounded rolling history persisted to SQLite.

### Persistence (`src/memory/`)

- `PatternStore.ts` — SQLite database (`better-sqlite3`), default path
  `data/arcon.db`. The PatternStore is the sole owner of the database; Python
  must not access it.
- `WorkingMemory.ts` — in-memory, bounded active cognitive workspace
  (Global Workspace). Holds observations, goals, memory references, cognitive
  results and task state with activation scoring and deterministic eviction.
  Ephemeral; not persisted to SQLite.
- `EpisodicMemory.ts` — placeholder file for a future persistent episodic
  memory subsystem. No implementation yet; reserved for the next milestone.

Tables (PatternStore):

- `patterns` — id, modality, centroid (JSON), encounters, familiarity,
  last_seen_at
- `pattern_transitions2` — second-order transitions (from_pattern1_id,
  from_pattern2_id, to_pattern_id, occurrences)
- `prediction_errors` — id, timestamp, actual/previous pattern ids, error,
  classification
- `pattern_associations` — pattern_a, pattern_b, count, last_associated_at

Schema is created with `CREATE TABLE IF NOT EXISTS` and is not migrated at
runtime.

### Perception (`src/perception/audio/`)

Optional audio pipeline, not active by default:

- `AudioCapture.ts` — `AudioBackend` interface and `SyntheticAudioBackend`
  (timer-driven synthetic chunks). No real microphone backend exists.
- `AudioPipeline.ts` — chunks → PCM features → optional segmenter → cognitive
  observations with modality `audio`. Drop-if-busy overload policy.
- `PcmFeatures.ts` — DFT-based spectral features (RMS, zero crossings,
  spectral centroid, bandwidth, band energies, total energy, plus delta
  placeholders), `AcousticFeatureExtractor` stateful wrapper.
- `AcousticEventSegmenter.ts` — energy-threshold event segmentation with
  hangover, min/max duration; `toFeatureVector` for cognitive input.

### Python integration (`src/infrastructure/`, `src/perception/`)

- `PythonWorker.ts` — spawns `python/.venv/Scripts/python.exe` (Windows) or
  `python/.venv/bin/python` running `python/arcon_engine/runtime/worker.py`;
  NDJSON request/response over stdin/stdout with request IDs, protocol
  version 1, 5-second default timeout.
- `WorkerSupervisor.ts` — starts/stops the worker on demand.
- `WorkerProtocol.ts` — `WorkerRequest` / `WorkerResponse` types.
- `PythonPerceptionBridge.ts` — convenience wrapper (`initialize`,
  `healthCheck`, `getMetrics`, `extractFeatures`, `segmentEvents`) over the
  Python worker. Not wired into `Arcon` by default.

Arcon starts the worker only when `pythonEnabled: true` is passed to the
constructor. Worker failures are isolated and do not take down the runtime.

Arcon starts the worker only when `pythonEnabled: true` is passed to the
constructor. Worker failures are isolated and do not take down the runtime.

### Data flow

```
Observation (features)
      │
      ▼
Working Memory  (observation entry added to active context)
      │
      ▼
AttentionSystem  (match/create pattern, familiarity, novelty)
      │
      ├─► AssociativeMemory.observe  (co-occurrence)
      │
      ▼
PredictionSystem  (successor prediction, prediction error)
      │
      ▼
LearningEngine    (classification, adaptive learning rate)
      │
      ▼
PatternStore      (SQLite persistence)
      │
EventBus publishes: ATTENTION_UPDATED, PREDICTION_UPDATED, LEARNING_UPDATED,
WORKSPACE_UPDATED
```


### Lifecycle and shutdown

1. `new Arcon(options)` constructs the store, learning engine, associative
   memory, attention system and prediction system; restores persisted state
   from SQLite.
2. `start()` marks the runtime running, optionally starts and initializes the
   Python worker, logs restored pattern count, publishes `ARCON_STARTED`.
3. `observe(observation)` publishes `OBSERVATION_RECEIVED`, which flows through
   attention → association → prediction → learning and publishes the three
   update events. Throws if not running.
4. `stop()` stops the Python worker and closes the SQLite store.

### TypeScript and Python boundary

- TypeScript: cognitive authority, lifecycle, event routing, persistence
  ownership, safety.
- Python: optional numerical perception worker (feature extraction, event
  segmentation), standard library only, NDJSON control protocol. Experimental;
  not benchmarked fully; TS fallback works when Python is unavailable.

### Optional components

- Python worker (`pythonEnabled: true`) — off by default.
- Audio pipeline — not wired into `Arcon` by default; construct and attach
  manually for experiments.

### Working Memory / Global Workspace (`src/memory/WorkingMemory.ts`)

Working Memory is Arcon's active cognitive workspace — a bounded, in-memory,
Global Workspace through which cognitive modules exchange relevant context.
It is implemented in TypeScript as part of the active cognitive runtime.

Language decision (documented): Working Memory is implemented in TypeScript,
not Python, because it coordinates existing TypeScript cognitive modules,
requires reliable in-memory state and event coordination more than advanced
numerical computing, and SQLite/cognitive-state ownership already belongs to
TypeScript. Python remains available as a computational subsystem through the
existing NDJSON worker architecture but never owns or overwrites Arcon's
cognitive memory. No LLM, embedding API, or external AI service is used.

Core responsibilities:

1. Receive new observations as workspace entries.
2. Maintain recent contextual information (observations, goals, memory
   references, cognitive results, task state).
3. Track the currently active goal (protected from eviction).
4. Maintain references to relevant patterns and memories.
5. Track each entry's origin (source module), source observation id, and
   timestamps.
6. Maintain activation/relevance scores (0–1) where useful.
7. Remove or deactivate expired information.
8. Enforce configurable capacity limits with deterministic eviction.
9. Provide immutable structured snapshots to cognitive modules.
10. Reset or clear context safely.

Workspace entry fields: `id`, `type` (observation | goal |
memory_reference | cognitive_result | task_state), `content`, `source`,
`sourceObservationId`, `createdAt`, `activatedAt`, `activation`, `expiresAt`,
`patternIds`, `metadata`.

Capacity and lifecycle policy:

- `maxEntries` (default 100) — hard cap on active entries.
- `maxAgeMs` (optional) — age-based expiry.
- Eviction order: expired entries first (goals exempt), then lowest
  activation, then oldest creation timestamp (goals exempt). Deterministic.
- Goals set via `setGoal()` are protected from eviction.
- All reads return immutable snapshots; callers cannot mutate internal state.

Integration:

- `Arcon` constructs a `WorkingMemory` (or accepts one via constructor
  option `workingMemory`) and exposes it as `arcon.workingMemory`.
- On every `observe()`, Arcon adds the observation as a workspace entry and
  publishes a `WORKSPACE_UPDATED` event on the existing EventBus.
- Working Memory does not replace the EventBus and does not introduce a
  competing event system.
- Working Memory is in-memory and ephemeral; it is not persisted to SQLite.
- Python must not independently access or modify Working Memory.

