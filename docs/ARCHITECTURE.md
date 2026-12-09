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

### Persistence (`src/memory/PatternStore.ts`)

SQLite database (`better-sqlite3`), default path `data/arcon.db`. The
PatternStore is the sole owner of the database; Python must not access it.
Tables:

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
EventBus publishes: ATTENTION_UPDATED, PREDICTION_UPDATED, LEARNING_UPDATED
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
