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
- `EpisodicMemory.ts` — persistent experience history (Episodic Memory).
  Stores one episode per observation processed by Arcon, including the
  original observation and its cognitive outcomes (attention, prediction,
  learning). Survives process restarts. Shares the `data/arcon.db` SQLite
  file through its own connection and an `episodes` table; Python must not
  access it.
- `SemanticMemory.ts` — evidence-backed candidate knowledge (Semantic Memory).
  Derives structured candidate relationships from recorded experiences,
  preserving supporting and contradicting evidence, provenance, and confidence.
  Survives process restarts. Shares the `data/arcon.db` SQLite file through
  its own connection and a `semantic_knowledge` table; Python must not
  access it.

Tables (PatternStore):

- `patterns` — id, modality, centroid (JSON), encounters, familiarity,
  last_seen_at
- `pattern_transitions2` — second-order transitions (from_pattern1_id,
  from_pattern2_id, to_pattern_id, occurrences)
- `prediction_errors` — id, timestamp, actual/previous pattern ids, error,
  classification
- `pattern_associations` — pattern_a, pattern_b, count, last_associated_at

Tables (EpisodicMemory, same `data/arcon.db` file):

- `episodes` — id, timestamp, modality, observation (JSON), pattern_id,
  attention (JSON), prediction (JSON), learning (JSON), source, metadata
  (JSON), created_at

Tables (SemanticMemory, same `data/arcon.db` file):

- `semantic_knowledge` — id, subject, predicate, object, created_at,
  updated_at, supporting_episode_ids (JSON), contradicting_episode_ids (JSON),
  evidence_count, confidence, source, status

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
      ▼
EpisodicMemory    (one episode per observation: observation + outcomes)
      │
      ▼
SemanticMemory    (candidate knowledge derived from episodes)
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
   update events. The handler also records one episodic memory entry per
   observation. Throws if not running.
4. `stop()` stops the Python worker, closes the SQLite store, closes the
   EpisodicMemory connection, and closes the SemanticMemory connection. All
   close operations are attempted independently; if one fails, the others
   still run.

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

### Episodic Memory (`src/memory/EpisodicMemory.ts`)

Episodic Memory is Arcon's persistent experience history. It records one
episode per observation processed by Arcon, capturing what happened, when it
happened, under what context, and what cognitive outcomes followed. Unlike
Working Memory (temporary, bounded, in-memory), Episodic Memory is persistent
and survives process restarts.

Episode record:

- `id` — unique episode identifier.
- `timestamp` — when the experience occurred (observation timestamp).
- `modality` — sensory modality (`audio` | `vision` | `other`).
- `observation` — the original observation (deep-copied, immutable).
- `patternId` — resulting pattern id from Attention, when available.
- `attention` — attention outcome (match status, novelty, familiarity, attention).
- `prediction` — prediction outcome (predicted pattern, probability, error).
- `learning` — learning outcome (classification, learning rate).
- `source` — provenance (who recorded the episode).
- `metadata` — optional contextual metadata.

Cognitive outcome blocks (`attention`, `prediction`, `learning`) are `null`
when not applicable; missing information is never fabricated.

Language decision (documented): Episodic Memory is implemented in TypeScript
as part of the cognitive runtime, for the same reasons as Working Memory. It
shares the `data/arcon.db` SQLite file through its own `better-sqlite3`
connection and `episodes` table; Python never owns or accesses it.

Capacity and lifecycle:

- Episodes are append-only; no automatic pruning or summarization in this
  milestone. (Pruning and consolidation are deferred to future milestones.)
- Retrieval is bounded by explicit `limit` on every query; no unbounded
  full-history loading.
- All reads return deep-cloned snapshots; callers cannot mutate stored data.

Integration:

- `Arcon` constructs an `EpisodicMemory` (or accepts one via constructor
  option `episodicMemory`) and exposes it as `arcon.episodicMemory`.
- On every `observe()`, the `OBSERVATION_RECEIVED` handler records exactly one
  episode after computing attention, prediction and learning results. One
  observation = one episode; no duplicates.
- The episode is recorded synchronously within `observe()`, so it is durable
  before `observe()` returns.
- Episodic Memory does not replace the EventBus and does not introduce a
  competing event system.
- Python must not independently access or modify Episodic Memory.
- `Arcon.stop()` closes the EpisodicMemory connection.

Relationship with Working Memory:

- Working Memory = temporary active context (bounded, in-memory, ephemeral).
- Episodic Memory = persistent experience history (append-only, SQLite, survives restart).
- Working Memory entries are not automatically persisted as episodes. Arcon
  coordinates the transition from an observation and its cognitive outcomes
  into an episodic record.

Relationship with PatternStore:

- PatternStore = statistical cognitive state (patterns, transitions,
  prediction errors, associations).
- Episodic Memory = experiential records (individual observations + outcomes).
- They are distinct concepts; Episodic Memory does not duplicate PatternStore's
  statistical responsibilities.

### Semantic Memory (`src/memory/SemanticMemory.ts`)

Semantic Memory is Arcon's evidence-backed candidate knowledge system. It
derives structured candidate relationships from recorded experiences, never
from an externally supplied understanding of the world. No LLM, embeddings,
or external knowledge base is used.

Knowledge record:

- `id` — unique knowledge identifier.
- `subject` — subject of the relationship (pattern id).
- `predicate` — relationship type (e.g., `followed_by`, `co_occurs_with`).
- `object` — object of the relationship (pattern id).
- `createdAt` — when the knowledge record was first created.
- `updatedAt` — when the knowledge record was last updated.
- `supportingEpisodeIds` — episode IDs that support this relationship.
- `contradictingEpisodeIds` — episode IDs that contradict this relationship.
- `evidenceCount` — total supporting + contradicting episodes.
- `confidence` — supportingEvidence / totalEvidence (0 to 1). Not a calibrated
  probability; high confidence does not imply causation.
- `source` — provenance (who recorded the knowledge).
- `status` — `candidate` | `supported` | `disputed`.

Status rules (deterministic):

- `disputed` — contradicting evidence exists AND confidence <= 0.5.
- `supported` — evidenceCount >= 2 AND confidence > 0.5.
- `candidate` — everything else.

Supported candidates remain revisable: new contradictory evidence can change
status back to disputed or candidate.

Language decision (documented): Semantic Memory is implemented in TypeScript
as part of the cognitive runtime, for the same reasons as Working Memory and
Episodic Memory. It shares the `data/arcon.db` SQLite file through its own
`better-sqlite3` connection and `semantic_knowledge` table; Python never owns
or accesses it.

Capacity and lifecycle:

- Knowledge is append-only and revisable; no automatic deletion or pruning in
  this milestone. (Pruning and consolidation are deferred to future milestones.)
- Retrieval is bounded by explicit `limit` on every query; no unbounded
  full-history loading.
- All reads return deep-cloned snapshots; callers cannot mutate stored data.

Integration:

- `Arcon` constructs a `SemanticMemory` (or accepts one via constructor
  option `semanticMemory`) and exposes it as `arcon.semanticMemory`.
- On every `observe()`, after recording the episode, Arcon derives a temporal
  `followed_by` candidate relationship from `previousPatternId` to the current
  pattern, when a previous pattern exists. This is an observed sequence, not a
  causal claim.
- One observation results in at most one knowledge record update (create or
  strengthen existing). No duplicates.
- Semantic Memory does not replace the EventBus and does not introduce a
  competing event system.
- Python must not independently access or modify Semantic Memory.
- `Arcon.stop()` closes the SemanticMemory connection.

Relationship with Episodic Memory:

- Episodic Memory = persistent experience history (one episode per observation).
- Semantic Memory = candidate knowledge derived from episodes (relationships
  between patterns, with supporting/contradicting evidence).
- Semantic Memory references episode IDs but never duplicates episode content.
- No observation is automatically turned into knowledge; only explicit
  structured relationships are recorded.

Relationship with PatternStore:

- PatternStore = statistical cognitive state (patterns, transitions,
  prediction errors, associations).
- Semantic Memory = candidate knowledge (subject/predicate/object
  relationships derived from experience).
- Pattern IDs are opaque identifiers, not semantic concepts. Semantic Memory
  does not fabricate meaning from them.

