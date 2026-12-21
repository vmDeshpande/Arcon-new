# Architecture

Arcon is a TypeScript-first cognitive runtime. TypeScript owns the cognitive
coordination, lifecycle, persistence, and safety. Python is an optional
experimental worker and does not own cognitive state.

## Official direction (v2) — read first

Authoritative: `../ARCON_CORE_PRINCIPLE_v2.md`,
`../ARCON_ROADMAP_v2.md`, `../../experiments/llm/MODEL_DEVELOPMENT.md`.

**Independent Persona System + replaceable language engine + independent
cognitive architecture.** The Persona System maintains Arcon's identity,
personality, character profiles, lore, events, relationships, and governed
self-evolution through editable files — independently of any language model.
The LLM is a pluggable language engine used by Arcon, not Arcon itself.
Fine-tuning is optional and is not a prerequisite for Arcon to have a
personality.

Arcon must remain architecturally and cognitively independent, not
necessarily pretrained-weight independent. Four layers:

- **Persona System (implemented):** who Arcon is — identity, personality,
  character profiles, lore, events, relationships, versioned human-approved
  change proposals, change history, rollback. Maintained as editable files
  under `src/persona/`. Not embedded in model weights. Not a system prompt.
- **Cognitive System (implemented through M14c-F):** evidence validation,
  reasoning control, uncertainty, goals, decisions, outcome evaluation,
  learning governance. M14c-A–F integrated end to end through
  `Arcon.observe()`; M14c-E subgoal creation is BLOCKED (marker-only).
- **Language Interface + pluggable LLM (implemented):** conversation,
  instruction interpretation, structured proposals, explanations from
  cognitive results. The LLM may propose; it does not override the Cognition
  Engine and is not the sole authority. M17 Phase 1 (interface boundary),
  Phase 2 (model wiring/response generation), and Phase 3
  (**COMPLETE_WITH_LIMITATIONS**: typed EvidenceBundle contract enforced,
   CognitiveContextProvider wired, ShadowModeSession invoked via `propose()`,
   authority boundaries preserved) are complete. The M17 Production bridge
   (`ArconLanguageBridge`) connects `Arcon`'s production cognitive runtime to
   `LanguageInterface` via `CognitiveContextProvider`; the provider retrieves
   read-only cognitive context (evidence, reasoning results, active goals,
   deterministic candidate type) on each observation-gated conversation turn
   without calling `Arcon.observe()` or mutating any cognitive store.
- **Unified RAG + Persona Context Compiler (implemented):** retrieves
  relevant information from cognitive memory and persona sources; the
  compiler prepares bounded, provenance-preserving context for language
  generation. RAG is a retrieval mechanism, not a replacement memory
  architecture.

Model weights are not live memory; dynamic facts must be retrieved with
provenance. Tool proposals (future) require a separate validating executor
(schema/permissions/risk/approval) — the model never gets unrestricted
shell/filesystem/network authority. Model updates follow the governed
lifecycle (propose → data review → isolated candidate → evaluation → human
approval → promote → rollback); never auto-fine-tune on conversations. Fine-
tuning is optional and is justified by measurable benefits only; it is not
required for Arcon's identity. The previous from-scratch-only /
no-pretrained-weights rule is superseded; historical milestone sections below
that say "no LLM" describe those milestones as delivered and remain accurate
for the current runtime.

Current implementation status: M1–M13, M14a–M14c-F complete (M14c-E subgoal creation BLOCKED/marker-only); M17 Phase 1 language interface boundary complete; M17 Phase 2 complete (model wiring, response generation, live cognitive context integration); M17 Phase 3 COMPLETE_WITH_LIMITATIONS (typed EvidenceBundle contract, CognitiveContextProvider, ShadowModeSession wiring, authority boundaries preserved); M17 Production bridge complete (ArconLanguageBridge connect Arcon cognitive runtime to LanguageInterface via CognitiveContextProvider, feature flag default OFF).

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
- `concept-formation/ConceptFormation.ts` — groups distinct Attention
  patterns into higher-level concepts by nearest-centroid assignment
  (similarity threshold 0.25, RMS Euclidean distance) with unique
  pattern→concept membership. In-memory derived state; reconstructed from
  persisted patterns on startup. See "Concept Formation" below.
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

Tables (MemoryConsolidation, same `data/arcon.db` file):

- `consolidated_memories` — id, type, pattern_id, subject_pattern_id, predicate,
  object_pattern_id, episode_count, first_observed_at, last_observed_at,
  avg_familiarity, avg_attention, avg_prediction_error, successor_pattern_id,
  successor_count, source_episode_ids (JSON), time_range_start, time_range_end,
  consolidated_at, evidence_count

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
       ├─► ConceptFormation  (group pattern into concept → WorkingMemory)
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
   EpisodicMemory connection, closes the SemanticMemory connection, and
   closes ConceptFormation. All close operations are attempted independently;
   if one fails, the others still run.

### TypeScript and Python boundary

- TypeScript: cognitive authority, lifecycle, event routing, persistence
  ownership, safety.
- Python: optional numerical perception worker (feature extraction, event
  segmentation), NumPy for feature extraction (`python/requirements.txt`),
  NDJSON control protocol. Experimental;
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

### Concept Formation (`src/cognition/concept-formation/ConceptFormation.ts`)

Concept Formation groups distinct Attention patterns into higher-level
concepts, entirely from Arcon's own pattern experience. No externally
supplied labels, names or semantics are used.

Pattern vs concept responsibilities:

- **Pattern** (AttentionSystem, persisted): a prototype summarizing a set of
  similar observations, with its own centroid, encounter count and
  familiarity. Pattern IDs are the durable references.
- **Concept** (ConceptFormation, in-memory only): a group of distinct
  patterns whose centroids are mutually close. A concept has no name or
  meaning beyond the statistical grouping of its member patterns.

Algorithm (incremental prototype clustering, leader-follower style):

1. On first processing of a pattern, compute the RMS Euclidean distance from
   the pattern centroid to every existing concept centroid of the same
   modality and feature dimension.
2. Assign the pattern to the nearest concept when that distance is at or
   below the threshold (`distance <= threshold`, default 0.25); otherwise
   create a new concept containing only that pattern. Patterns are never
   forced into an existing concept: a genuinely unseen category forms its own
   concept. The reported assignment status is therefore always `assigned`
   for successful processing; `unassigned` is reserved and never returned by
   this policy.
3. A concept centroid is the **unweighted mean of its member pattern
   centroids**. Each distinct pattern contributes equally; encounter counts
   are informational only (summed into `encounterCount`) and never weight
   the geometry. The pattern centroid already summarizes its observations;
   ConceptFormation groups patterns, not raw observations.
4. Concepts never combine different modalities or different feature
   dimensions. Candidates are filtered by both before any distance is
   computed.

Repeated-pattern processing (mandatory invariant):

- ConceptFormation keeps an explicit membership record per pattern:
  `patternId -> { conceptId, modality, centroid, encounters }`, plus each
  concept's member list (the reverse mapping).
- Reprocessing the same pattern with an identical centroid is idempotent:
  membership, member counts and the concept centroid are unchanged (only the
  informational encounter count is refreshed if it changed).
- Reprocessing with an updated centroid **replaces** the previous
  contribution and recomputes the concept centroid from the current member
  centroids. Membership stays unique: every pattern belongs to at most one
  concept, appears at most once in it, and every stored concept centroid
  equals the mean of its member contributions.
- **Migration is not supported.** A pattern keeps its original concept for
  its lifetime, even if its centroid drifts. This is a deliberate, safe,
  deterministic policy: membership is stable and verifiable, at the cost
  that an early misassignment is never corrected. Pattern modality and
  dimension are likewise fixed; an update attempting to change either is
  rejected before any state is mutated.
- All inputs are validated (finite positive threshold; non-empty pattern id,
  modality and centroid; finite centroid values and encounter counts) before
  any map is modified, so a rejected call leaves state untouched.

Language decision (documented): ConceptFormation is implemented in
TypeScript inside the cognitive runtime, not Python. The algorithm is
incremental prototype clustering needing only simple vector distances; it
consumes AttentionSystem output directly and its state belongs to Arcon's
runtime. A Python worker round trip would add IPC, state-synchronization and
failure-handling complexity with no demonstrated numerical benefit. Python
remains optional for offline experiments only. No new dependency (e.g. NumPy)
is introduced, the NDJSON protocol is unchanged, and ConceptFormation owns
no SQLite tables.

Deterministic reconstruction:

- Concepts are derived state and are not persisted. On startup Arcon loads
  all persisted patterns from PatternStore, sorts them by `lastSeenAt`
  ascending then pattern ID, and replays them through ConceptFormation in
  that order. `StoredPattern` has no creation timestamp (`lastSeenAt` is
  updated on every encounter), so this is the best available stable ordering
  for a given persisted snapshot; it is deterministic for that snapshot but
  can shift as patterns are encountered again.
- Incremental clustering is order-sensitive in general. The same input order
  always yields identical membership sets and centroid values (verified by
  tests), and restart reconstruction reproduces the same partition, while a
  deliberately changed order can produce a different partition (also
  verified by tests on a crafted case).
- Concept IDs are random UUIDs, session-local to the ConceptFormation
  instance. They are never stored in EpisodicMemory or any persistent
  record; pattern IDs remain the durable references. Across a restart the
  same partition reappears under different concept IDs.

Integration and failure behavior:

- `Arcon` constructs a `ConceptFormation` (or accepts one via constructor
  option `conceptFormation`, with optional `conceptSimilarityThreshold`) and
  exposes it as `arcon.conceptFormation`. `Arcon.stop()` closes it with the
  other modules.
- After AttentionSystem produces a pattern, the observation handler reads
  the persisted pattern via `PatternStore.getPattern` and processes it in
  ConceptFormation inside an isolated try/catch. A ConceptFormation failure
  is logged with `console.error` (the existing convention) and never blocks
  association, prediction, learning, EpisodicMemory or SemanticMemory.
- The resulting `conceptId` (and `patternId`) are written into the current
  WorkingMemory observation entry's metadata, preserving unrelated metadata,
  using the existing `WorkingMemory.update` API (`observe()` captures the
  entry ID returned by `add()` and the handler updates that entry). The
  entry's `patternIds` becomes `[patternId]`. EpisodicMemory records are
  unchanged and never contain the transient concept ID.
- No new EventBus event types are introduced; existing
  `ATTENTION_UPDATED` / `PREDICTION_UPDATED` / `LEARNING_UPDATED` /
  `WORKSPACE_UPDATED` behavior is preserved.

Controlled experiment (Milestone 10.2 correction + Milestone 11):

- Five-dimensional vectors; two known categories (A, B), each with two
  sub-clusters 0.20 RMS apart (between the 0.15 pattern threshold and the
  0.25 concept threshold); categories are ≥0.40 RMS apart; bounded uniform
  noise ±0.015 per dimension; 10 training observations per sub-cluster in
  round-robin order; 3 fresh held-out observations per sub-cluster.
- The Milestone 10.1 unseen vector (~0.15 RMS from the completed concept
  centroids under that design) was invalid: at 0.15 ≤ 0.25 it would simply
  be absorbed into a known concept. The replacement unseen category U has
  sub-centers ≥0.50 RMS from the ideal known concept centroids (≥0.47 under
  worst-case noise), ≥0.40 RMS from every known pattern center, and its two
  sub-clusters are 0.20 RMS apart so it forms its own patterns and its own
  concept. Boundary probe `[0.4]×5` sits 0.20 from the nearest patterns and
  0.30 from both ideal concept centroids, so it forms an isolated pattern
  and concept; the category-A midpoint `[0.1]×5` reuses an A pattern and the
  A concept; far OOD `[1.6]×5` is isolated.
- Worst-case margins at ε=0.015: same-category pattern creation distance
  ∈ [0.17, 0.23] (> 0.15), same-category concept merge distance ≤ 0.23
  (≤ 0.25), within-pattern match distance ≤ 0.03, unseen-to-known-concept
  distance ≥ 0.47. Verified actuals (seeds 42/7/123, full Arcon pipeline):
  pattern-create distances 0.199–0.211, concept-merge distances at creation
  0.199–0.211, cross-category concept distance at creation ≈0.497, maximum
  within-pattern match distance ≤0.018, trained pattern-centroid distances
  0.198–0.202 within category and ≥0.399 across categories, unseen pattern
  centroids ≥0.4995 from the trained known concept centroids.
- Results per seed (42, 7, 123) and aggregate: exactly 4 training patterns
  in 2 concepts; pattern-level ARI 1.0; held-out observation accuracy 1.0
  (12/12 known per seed); observation-level ARI 1.0; 0 false merges and
  0 false splits; unseen isolation 1.0 (6/6 per seed); membership stability
  through held-out processing 1.0. Held-out observations are fresh noise
  draws continuing the seeded stream, not copies of training observations.
  Ground-truth labels exist only in the evaluator; Arcon never receives
  them. This demonstrates statistical grouping and generalization over
  synthetic vectors only — not semantic understanding or biological
  grounding.

Known limitations: flat (non-hierarchical) concepts only; no split/merge,
drift detection, multiple prototypes per concept, or migration (see above);
single configurable global threshold; order-sensitive incremental
assignment; session-local concept identity. Deferred improvements are listed
in `../../experiments/other/RESEARCH.md` and `../archive/BETA_STATUS.md`.

### Memory Consolidation (`src/memory/MemoryConsolidation.ts`)

Memory Consolidation is Arcon's system for periodically reviewing accumulated
experiences and producing persistent, evidence-backed statistical summaries.
Unlike Episodic Memory (raw experience history) and Semantic Memory (candidate
relationships), Memory Consolidation derives aggregate statistics from
episodes and stores them as consolidated records with full provenance.

Consolidated memory record:

- `id` — unique consolidated record identifier.
- `type` — consolidation type: `pattern_statistics`, `pattern_sequence`,
  `pattern_association`, or `prediction_outcome`.
- `patternId` — for pattern-centric consolidations (statistics, prediction
  outcomes).
- `subjectPatternId`, `predicate`, `objectPatternId` — for relationship
  consolidations (sequences, associations).
- `episodeCount` — number of episodes contributing to this consolidation.
- `firstObservedAt`, `lastObservedAt` — temporal bounds of contributing episodes.
- `avgFamiliarity`, `avgAttention`, `avgPredictionError` — aggregate cognitive
  metrics (null when evidence is missing).
- `successorPatternId`, `successorCount` — for sequence consolidations.
- `sourceEpisodeIds` — array of episode IDs providing the evidence (provenance).
- `timeRangeStart`, `timeRangeEnd` — time range covered by the evidence.
- `consolidatedAt` — when this consolidation was performed.
- `evidenceCount` — number of distinct episodes supporting this record.

Consolidation types:

1. **pattern_statistics** — per-pattern aggregates: encounter count, first/last
   observation timestamps, average familiarity, attention, and prediction error.
2. **pattern_sequence** — observed `followed_by` relationships between patterns
   with frequency and supporting episodes.
3. **pattern_association** — co-occurrence statistics (deferred).
4. **prediction_outcome** — prediction performance per pattern (deferred).

Language decision (documented): Memory Consolidation is implemented in
TypeScript as part of the cognitive runtime. It uses only standard
statistical operations (mean, weighted average, counting) on Arcon's own
recorded experiences. No LLM, embeddings, or external knowledge is used.
Python never owns or accesses it.

Capacity and lifecycle:

- Consolidated records are append-only and revisable; they are updated when
  new evidence arrives but never deleted in this milestone.
- Consolidation is explicitly triggered via `arcon.consolidateMemories()`;
  it does not run automatically on every observation.
- The operation processes a bounded batch of episodes (default 100) and can
  resume from a timestamp.
- Repeated consolidation on unchanged data is idempotent: no duplicate
  records are created, and statistics are merged incrementally.
- Original episodic records are never modified or deleted.
- All reads return deep-cloned snapshots; callers cannot mutate stored data.

Integration:

- `Arcon` constructs a `MemoryConsolidation` (or accepts one via constructor
  option `memoryConsolidation`) and exposes it as `arcon.memoryConsolidation`.
- `arcon.consolidateMemories(options?)` triggers consolidation on episodes
  within a time range (default: all episodes since last consolidation).
- The consolidation engine reads episodes from EpisodicMemory and patterns
  from PatternStore, computes aggregates, and upserts consolidated records.
- Consolidation runs in the foreground but does not block the observation
  pipeline; it is invoked explicitly by the caller.
- Failures are captured in the result and never crash Arcon or corrupt
  existing memories.
- `Arcon.stop()` closes the MemoryConsolidation connection.

### Goals and Intrinsic Motivation (`src/cognition/motivation/`, `src/cognition/goals/`)

Goals and Intrinsic Motivation is Arcon's system for identifying interesting, novel, or uncertain aspects of its experience and generating internal goals to investigate them. No LLM, embeddings, or external AI is used — motivation signals are computed from Arcon's own cognitive state.

#### Motivation System (`src/cognition/motivation/MotivationSystem.ts`)

The MotivationSystem computes five scalar signals (0–1) from the current cognitive state:

1. **Novelty** — how unfamiliar the current pattern is. 1.0 for brand-new patterns; decreases with familiarity and encounter count.
2. **Prediction Uncertainty** — how uncertain the prediction system is. High when no prediction is available or prediction probability is low.
3. **Prediction Error** — magnitude of the most recent prediction error (1 − probability of actual outcome).
4. **Knowledge Gap** — how much semantic knowledge is missing for the current pattern. High when few or no supported relationships exist.
5. **Exploration Opportunity** — whether the current pattern/concept is in a "sweet spot" for exploration (moderate encounters, emerging concept, unresolved relationships).

A weighted sum of these signals produces a priority score. Weights are configurable (defaults: novelty 0.25, uncertainty 0.25, prediction error 0.20, knowledge gap 0.15, exploration 0.15). The system maintains a rolling history of motivation snapshots.

#### Curiosity System (`src/cognition/motivation/CuriositySystem.ts`)

The CuriositySystem evaluates motivation signals and proposes investigation goals when priority exceeds a threshold (default 0.3). It proposes five goal types:

- **investigate_pattern** — for novel patterns with high novelty/exploration signals.
- **explore_concept** — for concepts with knowledge gaps or disputed relationships.
- **resolve_uncertainty** — for contexts where prediction uncertainty is high.
- **investigate_prediction_failure** — when a specific prediction error is large.
- **gather_evidence** — for patterns with low-confidence semantic knowledge.

Proposals include a target (pattern, concept, or relationship), supporting evidence (episode IDs, signal values, rationale), and a priority score. Deduplication prevents repeated proposals for the same target within a time window (default 1 hour). Maximum active proposals are capped (default 10).

**D1/D2 — Persistent goal deduplication:** `CuriositySystem.isGoalAlreadyPursued()` consults the persistent `GoalSystem` history as the source of truth (Arcon constructs `GoalSystem` before `CuriositySystem` and passes it in). A proposal is suppressed when any non-terminal (proposed/active/paused) goal already exists for the same target — matched by pattern id, concept id, target id, or related pattern/concept ids — regardless of goal type. Terminal (completed/abandoned) goals suppress re-proposal only for the *same evidence*: evidence identity is episode-based (`createdFromEpisodeId` / `evidenceEpisodeIds`), so reprocessing the same episode is blocked even at higher computed priority (priority alone is not new evidence), while a genuinely new episode may be reconsidered, subject to the normal signal thresholds. Terminal goals remain in history.

#### Goal System (`src/cognition/goals/GoalSystem.ts`)

The GoalSystem manages the full lifecycle of goals:

- **Statuses**: `proposed` → `active` → (`paused` ↔ `active`) → `completed` | `abandoned`. Same-status transitions (e.g. `active` → `active`) are permitted.
- Goals are created from CuriositySystem proposals or user-defined.
- **Persistence**: goals are stored in the shared `data/arcon.db` SQLite database in a `goals` table with full state (status, priority, progress, completion criteria, evidence episode IDs, motivation snapshot, `evidenceKnowledgeIds`, `createdFromEpisodeId`). Schema migrations add missing columns on load.
- **Capacity**: maximum goals (default 100) enforced by removing oldest completed/abandoned goals first (**D7 — atomic**: the goal upsert and any capacity deletions run in a single SQL transaction; if a deletion fails the transaction rolls back and the caller's in-memory change is rolled back too, so database and memory stay consistent; in-memory eviction happens only after commit).
- Active goals are also added to Working Memory as `type: "goal"` entries for cognitive access (**D5**: `syncGoalToWorkingMemory()` is invoked on `onGoalUpdated`; on restart, active and paused goals are reconstructed into Working Memory from the database).
- **D3**: `Goal.evidenceKnowledgeIds[]` tracks stable knowledge IDs per goal; `GoalEvaluator.evaluateEvidenceCount()` skips knowledge IDs already recorded, making `evidence_count` idempotent across repeated evaluations of the same evidence.
- **D4**: `Goal.createdFromEpisodeId` is persisted; `GoalEvaluator` skips the creation episode when evaluating progress, so a goal cannot complete from the same observation that created it.

#### Goal Evaluator (`src/cognition/goals/GoalEvaluator.ts`)

The GoalEvaluator evaluates goal progress whenever a new episode is recorded. It supports multiple completion criteria:

- **evidence_count** — number of supporting semantic knowledge entries (**D3 idempotent**: skips knowledge IDs already in `evidenceKnowledgeIds`).
- **observation_count** — number of observations of the target pattern (**D4**: skips the goal's `createdFromEpisodeId`).
- **prediction_accuracy** — whether prediction probability meets a threshold.
- **confidence_threshold** — whether semantic knowledge confidence meets a threshold.
- **custom** — generic counter.

Progress is updated in GoalSystem, and `GOAL_COMPLETED` events are published on the EventBus when a goal reaches completion.

**D6 — Failure isolation**: In `Arcon`'s EventBus `OBSERVATION_RECEIVED` handler, each M13 pipeline stage (MotivationSystem → CuriositySystem → Goal creation → GoalEvaluator → Working Memory sync) runs inside an independent `try/catch`. A failure in one stage is caught and logged; it does not prevent later stages from executing, and it cannot crash the observation pipeline.

#### Integration

- `Arcon` constructs `MotivationSystem`, `CuriositySystem`, `GoalSystem`, and `GoalEvaluator` on startup.
- On every `observe()`, after the existing cognitive pipeline:
  1. MotivationSystem evaluates signals from the new episode.
  2. CuriositySystem generates proposals from those signals (D1/D2 persistent dedup applied).
  3. Proposals are turned into active Goals and added to Working Memory (D5 sync).
  4. GoalEvaluator evaluates all active goals against the new episode (D3/D4 applied).
  5. Progress is updated; completed goals emit `GOAL_COMPLETED` events.
- Each pipeline stage runs in an independent `try/catch` (D6).
- New EventBus event types: `GOAL_CREATED`, `GOAL_COMPLETED`.
- All modules use the existing `data/arcon.db` SQLite file; no new database files.

#### Data flow (extended)

```
Observation (features)
      │
      ▼
Working Memory  (observation entry added to active context)
      │
      ▼
AttentionSystem  (match/create pattern, familiarity, novelty)
       │
       ├─► ConceptFormation  (group pattern into concept → WorkingMemory)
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
      ▼
MotivationSystem  (compute novelty, uncertainty, error, knowledge gap, exploration)
      │
      ▼
CuriositySystem   (propose investigation goals from motivation signals)
      │
      ▼
GoalSystem        (create/manage goals, persist to SQLite, add to Working Memory)
      │
      ▼
GoalEvaluator     (evaluate active goals against new episode)
      │
EventBus publishes: ATTENTION_UPDATED, PREDICTION_UPDATED, LEARNING_UPDATED,
WORKSPACE_UPDATED, GOAL_CREATED, GOAL_COMPLETED
```

### Lifecycle and shutdown (extended)

1. `new Arcon(options)` constructs the motivation and goal modules alongside existing systems.
2. `start()` — no additional initialization needed.
3. `observe(observation)` — extended to run motivation → curiosity → goal evaluation after episodic recording.
4. `stop()` — closes the GoalSystem database connection (in addition to existing closes).

### TypeScript and Python boundary (extended)

- Motivation, Curiosity, GoalSystem, GoalEvaluator: implemented entirely in TypeScript.
- Python worker is never involved in goal generation or evaluation.
- No LLM, embeddings, or external AI services are used at any point.

### Optional components (extended)

- Goals and Intrinsic Motivation are always active when Arcon runs; no separate flag needed.
- User-defined goals can be created via `arcon.goals.createUserGoal()` at any time.
- Evidence Retrieval and Reasoning (M14a) and Decision/Outcome (M14b) are library modules, not yet wired into the observation pipeline; see below.

### Evidence Retrieval and Reasoning — M14a (`src/cognition/reasoning/`)

M14a adds a read-only reasoning foundation. It owns no memory: EpisodicMemory, SemanticMemory, PatternStore, ConceptFormation, MemoryConsolidation, WorkingMemory and GoalSystem remain authoritative. No LLM/SLM, embeddings, vector store, network, shell or filesystem access is used, and M14a is not wired into `Arcon.observe()` — callers construct the retriever/engine explicitly.

- **EvidenceRetriever** (`EvidenceRetriever.ts`) — bounded, relevance-seeded retrieval into an `EvidenceBundle` (retrieval id/timestamp, optional goal and current episode, related episodes, semantic knowledge, patterns, concepts, consolidated memories, Working Memory entries, per-source provenance references, per-source status, limitations, and the limits applied). Seeds derive from the supplied goal target, current episode, and explicit ids, plus one bounded expansion through concepts containing seeded patterns. Defaults: 20 episodes / 20 semantic / 20 patterns / 10 concepts / 20 consolidated / 20 working-memory entries (configurable, validated 0–1000). Each source is queried independently via its existing API (`getByPatternId`, `getBySubject`, `get`, `getConceptForPattern`, …): a missing or failing source is recorded in `sourceStatus`/`limitations` and logged with source context, and never blocks the other sources or fabricates empty knowledge. `PatternStore.loadAll()` and `SemanticMemory.getAll()` are deliberately not used (no targeted bounded query; SemanticMemory also has no `getByObject`).
- **ReasoningEngine** (`ReasoningEngine.ts`) — six deterministic operations over a bundle, each returning a `ReasoningResult` whose conclusions carry typed `EvidenceReference` provenance: (1) relationship traversal (BFS over semantic + consolidated sequence edges, max depth 10, cycle-safe, provenance preserved); (2) evidence comparison (shared/differing recorded fields and episode sets; no semantic-equivalence claim); (3) similar-pattern identification reusing ConceptFormation's RMS centroid distance and similarity threshold (modality- and dimension-checked); (4) conservative contradiction identification (disputed/internal conflicts; multiple successors are branching, not contradictions, unless the caller declares a predicate functional); (5) evidence-strength assessment as an ordinal level (insufficient/weak/moderate/strong) over *distinct* supporting/contradicting episode counts — explicitly not a calibrated probability; (6) sequence projection via a new read-only `PredictionSystem.predictNext()` over already-learned transitions (predictions labelled as predictions, with candidate counts; `observe()` is never called by reasoning, so live prediction state cannot be mutated). Equivalent traversal edges (same `from`/`predicate`/`to` asserted by both a semantic record and a consolidated record, or by multiple semantic records) merge into one conclusion carrying all supporting references, counted in `duplicateEdgesMerged` metadata. Conclusion `details` is a discriminated union keyed by `kind` (e.g. prediction details carry `isObservedFact: false`), so consumers narrow by `kind` instead of casting untyped records. Retrieval seeds resolve the goal and current episode before deriving pattern/concept seeds, goal-recorded semantic evidence is fetched before subject-based queries, and all request/engine inputs are validated up front.
- **DecisionSystem and OutcomeEvaluator (M14b):** see the M14b section below. M14a results (`ReasoningResult` + `EvidenceReference[]`) are their inputs. A future Arcon-trained language model may consume these structured results but must not become the authority for memory or conclusions.

### Decision System and Outcome Evaluator — M14b (`src/cognition/decision/`)

M14b (`types.ts`, `DecisionSystem.ts`, `OutcomeEvaluator.ts`, `index.ts`) consumes M14a `EvidenceBundle`/`ReasoningResult` values and owns no memory. It is **not** wired into `Arcon.observe()` (runtime integration is M14c), performs no external action, and uses no network/shell/filesystem/LLM capability.

- **DecisionSystem** — generates internal candidate actions (discriminated union on `type`: `focus_attention`, `retrieve_memory`, `investigate_relationship`, `investigate_uncertainty`, `gather_evidence`, `propose_subgoal`, `await_evidence`), each with operation-specific payload fields, evidence references, originating reasoning-result/conclusion ids, a reason, and limitations. Generation is evidence-bound per conclusion kind: relationship → investigate relationship; comparison → retrieve both records; similar pattern → focus on the compared target; disputed/contradiction → investigate uncertainty; evidence strength insufficient/weak → gather evidence, moderate → retrieve matching knowledge (and investigate uncertainty if contradicting episodes coexist), strong → propose subgoal when goal-related else focus; prediction with recorded successor share < 0.6 → investigate uncertainty, otherwise focus on the predicted pattern; prediction unavailable → gather evidence. An unfinished goal with related bundle evidence also yields a goal-driven `retrieve_memory`. Equivalent candidates (same type and target key) merge their provenance; reasoning strength takes the maximum contributor so duplicates cannot inflate strength by summation. `await_evidence` is always generated as the explicit no-action fallback.
- **Scoring (transparent, deterministic)** — `score = clamp(0.35·goalRelevance + 0.30·evidenceSupport + 0.20·reasoningStrength + 0.15·uncertaintyValue − 0.35·contradictionPenalty − 0.15·cognitiveCost, 0, 1)`. Goal relevance is direct target/evidence overlap with the active goal (0 for no goal or a completed goal). Evidence support saturates over *distinct* refs (0→0, 1→0.4, 2→0.6, 3→0.8, ≥4→1). Reasoning strength maps ordinal evidence levels (insufficient 0 / weak 0.33 / moderate 0.66 / strong 1), relationship depth (0.8/0.6/0.4), pattern similarity, disputed/contradictory concreteness, and recorded prediction successor share — all for ranking only; **scores are not probabilities**. Contradiction penalty is `min(0.5, 0.25·n)` for every candidate except `investigate_uncertainty`; `propose_subgoal` is hard-blocked while any contradiction/disputed conclusion is present, and `focus_attention` on a directly disputed/contradicted pattern is likewise blocked, while evidence-resolving actions (`retrieve_memory`, `gather_evidence`, `investigate_relationship`) remain eligible but penalized. Candidate identity (used for merging and decision deduplication) includes every meaning-changing payload field (both focus targets, retrieval knowledge sets, relationship triples, uncertainty/gather targets, subgoal parent/target/description), with unordered ID lists normalized by sorting/deduplication. Candidates with zero evidence refs are capped at 0.25 and never eligible; candidates below `minSelectionUtility` (default 0.35) are deferred, in which case `await_evidence` is selected rather than forcing an action. Ties break by score, goal relevance, evidence support, cognitive cost, type, target key, then candidate id.
- **Deduplication** — a decision key fingerprints (goal id, candidate type, target key, sorted distinct evidence refs). Selected keys are remembered in a bounded in-memory history (default 100, FIFO eviction; seedable via `previousDecisionKeys`) for that instance only — M14b adds no persistence. The same evidence set cannot re-select the same action (mirroring M13's evidence-identity rule: shared goal alone is not a duplicate), while new distinct evidence legitimately permits reconsideration. Provenance chain: Decision → Candidate → ReasoningResult → EvidenceBundle → memory references; reasoning results whose `bundleRetrievalId` does not match the supplied bundle are rejected.
- **OutcomeEvaluator** — compares a `DecisionResult` against a subsequent `EvidenceBundle`. It categories outcomes as `success` / `partial_success` / `failure` / `inconclusive` / `awaiting_evidence` / `not_applicable`. For predictions (`isObservedFact: false` is enforced): later episodes are de-duplicated by id, every original-episode id (original bundle, decision refs, reasoning inputs, prediction refs) is excluded, and the remainder is ordered by timestamp. Only episodes whose immediately preceding later episode(s) exactly match the predicted context count — matching predicted pattern → matched; context follower with a different pattern → contradicting; both → partial; predicted pattern without verifiable preceding context → insufficient context (inconclusive); no later episodes → awaiting evidence. Absence is never failure, a prediction is never compared against itself or a pattern record, and the original episode can never confirm its own prediction. Without a prediction, the only bundle-observable criterion in M14b is `investigate_relationship` re-observed in later semantic knowledge with later-episode support (success); other internal intentions are inconclusive when later episodes exist and awaiting evidence when none do; `await_evidence` selections are not applicable. Goal progress delta (between two supplied GoalSystem-recorded snapshots) is reported as a separate dimension, never changes the category, and never implies causation; GoalEvaluator is not re-run because its per-episode inputs are not part of a bundle. Outcome ids are deterministic fingerprints of (decision, candidate, later episode ids, subsequent refs, prediction id, temporal cutoff, continuity, goal-snapshot values), so re-evaluation against the same evidence is identical and new evidence yields a new evaluation. Feedback preserves previous and subsequent evidence refs and modifies nothing. **Temporal eligibility (remediation):** an episode counts as subsequent evidence only if it is not an original episode *and* its observation timestamp is strictly greater than the evaluation cutoff. The default cutoff is `decision.createdAt` (selection time — retrieval precedes selection, so an observation after retrieval but before the decision is never subsequent evidence); a caller-supplied `evaluationCutoff` may move the boundary later but is rejected when earlier than the decision time. An episode exactly at the cutoff is ineligible, and missing/non-finite timestamps are rejected rather than treated as zero. Historical episodes absent from the original bounded bundle therefore cannot fabricate a match or contradiction. **Continuity:** bundle adjacency proves observation adjacency only when the caller declares `continuity: "contiguous"`; for `"filtered"`/`"unknown"` (default) prediction matching is downgraded to insufficient-context/inconclusive, because relevance-filtered retrieval can hide intervening observations (actual A → X → B retrieved as A → B). **Cross-binding:** decision, reasoning result, original bundle and prediction must demonstrably belong together (matching retrieval ids, listed reasoning-result ids, candidate conclusion ids, and resolution of candidate/prediction/conclusion references within the original bundle's references); mismatches are validation errors, never inconclusive outcomes.

Relationship with Episodic Memory:

- Episodic Memory = raw experience history (one episode per observation).
- Memory Consolidation = statistical summaries derived from episodes.
- Consolidated records reference episode IDs but never duplicate episode content.
- Episodic records remain the ground truth; consolidation is a derived view.

Relationship with Semantic Memory:

- Semantic Memory = candidate relationships (subject/predicate/object) with
  supporting/contradicting evidence and confidence.
- Memory Consolidation = aggregate statistics (counts, averages, frequencies)
  without confidence or status semantics.
- They are complementary: Semantic Memory tracks *relationships*;
  Consolidation tracks *statistics*.

Relationship with PatternStore:

- PatternStore = online cognitive state (patterns, transitions, associations).
- Memory Consolidation = offline statistical review of historical experience.
- Consolidation reads PatternStore for pattern metadata but computes its own
  aggregates from EpisodicMemory.

Evidence and provenance:

- Every consolidated record preserves the `sourceEpisodeIds` array, enabling
  full traceability from a consolidated statistic back to the raw episodes.
- No semantic meaning is inferred from pattern IDs; they remain opaque
  identifiers. Consolidation reports *what was observed how often*, not *what
  it means*.

## M14c-A: Cognitive runtime adapter (first M14a/M14b integration)

`src/cognition/runtime/CognitiveRuntimeAdapter.ts` connects the completed
M14a (`EvidenceRetriever`, `ReasoningEngine`) and M14b (`DecisionSystem`)
modules to `Arcon`'s existing observation lifecycle. `Arcon` constructs
long-lived instances once in its constructor and invokes the adapter as
stage 7 of the `OBSERVATION_RECEIVED` handler — after motivation, curiosity,
and goal creation/evaluation/completion, reusing the episode the existing
pipeline already persisted.

Per observation the adapter: retrieves bounded evidence seeded by that
episode, runs only the reasoning operations the bundle supports, asks
`DecisionSystem` (monotonic observation-timestamp clock) to select an
internal intention, records the selection as a WorkingMemory
`cognitive_result` marker, and publishes `DECISION_MADE`.

M14c-A is marker-only: no intention is executed, no goal is created or
mutated, attention/workspace state is untouched, and no episode or
prediction observation is recorded a second time. Every substage
(retrieval, reasoning operations, decision, marker, event publication) is
failure-isolated so `Arcon.observe()` always returns its normal workspace
snapshot. Deferred to later M14c phases: temporal evidence windows,
pending-decision tracking, runtime outcome evaluation, and actual
intention execution (including goal creation).

## M17 Production: Cognitive Context Bridge (`src/llm/arconLanguageBridge.ts`)

The production bridge connects Arcon's cognitive runtime to `LanguageInterface`
so real conversation turns receive current cognitive context without the
language interface calling `Arcon.observe()`.

- **`ArconLanguageBridge`** wraps an `Arcon` instance and a `LanguageInterface`.
  It subscribes to `Arcon`'s `OBSERVATION_RECEIVED` event to track the current
  observation id, then exposes a `CognitiveContextProvider` that reads — never
  writes — from the runtime:
  - evidence via `arcon.evidenceRetriever.retrieve()` → `EvidenceBundle`
  - reasoning via `arcon.reasoningEngine` → `ReasoningResult[]`
  - active goals via `arcon.goals.getActiveGoals()` → `Goal[]`
  - deterministic candidate type via `arcon.cognitiveRuntime.decisionSystem.decide()`

- **Turn lifecycle with stale-context prevention:** each `observe()` enables
  exactly one `converse()` turn. A second `converse()` without a new `observe()`
  returns `context_unavailable`. A `turnComplete` flag guarantees no stale
  context leaks across turns.

- **Authority boundaries:** the bridge never calls `Arcon.observe()`, never
  mutates WorkingMemory/EpisodicMemory/SemanticMemory/goals/any store, and
  never executes shadow proposals. `deterministicAgreement` is `null` when no
  correlated decision exists; `LanguageInterface.propose()` accepts an optional
  `deterministicCandidateType` parameter so agreement can be non-null when a
  correlated decision is supplied.

- **Feature flag:** the bridge and the production conversation path are
  disabled by default (`enableArconBridge: false`, feature flag OFF). Explicit
  enablement is required; no adapter is promoted to production.

See `../../guides/LANGUAGE_INTEGRATION.md` for the full M17 interface contract and the production cognitive context integration report.

## Persona System (`src/persona/`)

The Persona System is Arcon's independent identity and character subsystem,
maintained as editable files under `src/persona/` and integrated with the
cognitive runtime through `src/llm/`. It is a core architectural layer, not an
extension of any particular language model, and not merely a system prompt.

### Data contracts (`src/persona/types.ts`)

Defines `CharacterRecord` / `ArconCharacter`, `FoundationalIdentity`,
`PersonalityProfile`, `AdaptivePersonality`, `BehavioralTendencies`,
`ExpressionProfile`, `LoreMetadata` / `LoreDocument`, `PersonaEvent`,
`CharacterRelationship`, `Provenance` / `EvidenceReference`,
`PersonaChangeProposal` / `PersonaApproval`, `PersonaChangeRecord`, and
schema versioning (`PERSONA_SCHEMA_VERSION`).

### Repository (`src/persona/repository.ts`)

`PersonaRepository` provides file-backed, atomic, versioned persistence of
persona records under a configurable root directory (`data/persona` by
default):

- Safe path resolution with path-traversal prevention (`src/persona/paths.ts`)
- Atomic writes (temp file + rename)
- Schema validation on load (`validatePersonaData`)
- Expected-version checks for concurrent modification detection
- Change history appended to a JSONL file
- Rollback from before-change snapshots
- Malformed-file recovery (per-file try/catch; rejected items tracked)

### Retrieval (`src/persona/retrieval.ts`)

`PersonaRetrievalService` performs deterministic keyword/token search over
characters, personality information, lore, events, and relationships. Every
result carries provenance, evidence references, timestamp, and trust level
(`"untrusted"`). No embeddings or vector database are used; semantic search is
an optional future enhancement.

### Context Compiler (`src/persona/contextCompiler.ts`)

`PersonaContextCompiler` prepares bounded, provenance-preserving context for
language generation:

- Loads stable identity from the Arcon character record
- Loads current personality, behavioral tendencies, expression profile
- Retrieves relevant characters, lore, events, relationships via
  `PersonaRetrievalService`
- Receives cognitive memory context (evidence bundle, working memory entries,
  current episode)
- Preserves provenance for all retrieved items
- Enforces context budgets (token estimation + truncation)
- Distinguishes verified information from interpretations and unverified
  content

### Self-Evolution (`src/persona/proposals.ts`)

`PersonaChangeService` governs persona changes:

- Typed change proposals with evidence references
- Deterministic proposal validation
- Protected identity fields (e.g. `isArcon`)
- Adaptive trait boundaries (`permittedChangeDomains`, `supportStatus`)
- Human authorization required (`approveProposal`); the model cannot
  self-authorize
- Approved changes applied via `applyProposal` → repository updates
- Atomic persistence with change snapshots
- Rollback with provenance
- Stale proposal rejection (expected version + previous value checks)

Persistent proposal storage (in-memory `Map` only at present) and time-based
stale-context rejection are documented as future work.

### LLM integration

`src/llm/conversationalPrompt.ts` serializes persona context into a
`PERSONA CONTEXT` block injected into conversational prompts. `src/llm/
languageInterface.ts` passes `personaContextAvailable` and `personaContext`
into the prompt when a `PersonaContextCompiler` is available. `src/llm/
arconLanguageBridge.ts` constructs the `PersonaContextCompiler` lazily behind
a feature flag and degrades safely when persona data is unavailable.

The Persona Context Compiler does not authorize decisions or actions. The
LLM cannot directly write arbitrary persona file paths; changes flow through
the governed `PersonaChangeService` with human approval.

### Tool Execution Engine (`src/tools/`)

The Tool Execution Engine is a model-independent, deterministic pipeline that
mediates every tool call. It implements the controlled tool-access layer: the
LLM never owns memory, authorizes decisions, or directly modifies files.
Documentation: `../TOOL_EXECUTION_ARCHITECTURE.md`.

**Modules:**
- `src/tools/types.ts` — core contracts (`ToolDefinition`, `ToolCallRequest`,
  `ToolExecutionContext`, `ToolExecutionResult`, `ToolProvenance`, `ToolError`,
  `ToolStatus`, `TrustedPrincipal`, `AuditMetadata`)
- `src/tools/errors.ts` — `ToolErrorCode` enum and error factories
- `src/tools/validation.ts` — deterministic JSON Schema subset validator
- `src/tools/registry.ts` — `ToolRegistry` (allowlisted registration/lookup, no execution)
- `src/tools/policy.ts` — `PolicyEngine` (risk classification, permissions,
  `allow`/`require_approval`/`deny`, forbidden tool IDs)
- `src/tools/approval.ts` — `ApprovalService`, `ApprovalStore`,
  `MemoryApprovalStore` (application-facing, model-inaccessible),
  `FileApprovalStore` (durable JSONL-backed store)
- `src/tools/audit.ts` — `AuditLogger` (append-only JSONL, redacted args)
- `src/tools/executor.ts` — `ToolExecutor` (full pipeline: envelope validation
  → registry lookup → schema validation → context correlation → policy →
  approval gate → execution handler → output validation → provenance → audit)
- `src/tools/protocol.ts` — `ToolCallParser` (provider-neutral text-based
  tool-calling syntax: `TOOL_CALL:`/`TOOL_RESULT:` lines parsed from model
  output, results formatted for model feedback)
- `src/tools/providers/persona/` — Persona tool provider (read-only identity,
  character, lore, events, relationships, change history; proposal tools for
  governed persona changes)

**Security boundaries:** the model never participates in policy decisions,
approval creation, or audit writing. Model-supplied arguments are validated
against strict JSON Schema before reaching handlers. Per-call timeouts,
`AbortSignal` cancellation, per-turn call/duration budgets, and
request/response size caps bound execution. Forbidden tool IDs include
`persona.approve_proposal`, `persona.approve_rollback`,
`tools.grant_permission`, `tools.disable_policy`, and `tools.self_authorize`.

**Persona provider:** read-only tools (`persona.get_identity`,
`persona.get_character`, `persona.search_characters`, `persona.search_lore`,
`persona.search_events`, `persona.search_relationships`,
`persona.get_change_history`) and proposal tools
(`persona.propose_personality_change`, `persona.propose_lore_update`,
`persona.propose_relationship_update`) via `PersonaRepository`,
`PersonaRetrievalService`, and `PersonaChangeService`. Proposals are persisted
via `FileProposalStore` (append-only JSONL under the persona data root) or
`MemoryProposalStore` (in-memory).

### Tool-Calling Bridge (`src/llm/toolCallBridge.ts`)

The `ToolCallBridge` connects `LanguageInterface` to `ToolExecutor` through a
provider-neutral, text-based tool-calling protocol. Since the local model
(Qwen/Qwen3-1.7B-Base base) and the `NdjsonModelTransport` payload have no
native tool-call fields, the model emits tool calls as `TOOL_CALL:` lines in
its natural-language response. The bridge parses these, executes each through
`ToolExecutor` (policy + approval + audit), and feeds `TOOL_RESULT:` lines
back to the model in a bounded loop.

**Production wiring:** `src/llm/toolRuntime.ts` (`createToolRuntime()`) is the
production composition root. It constructs `ToolRegistry`, `PolicyEngine`,
`ApprovalService` (with durable `FileApprovalStore`), `AuditLogger`,
`ToolExecutor`, the Persona tool provider, and `ToolCallBridge`, then injects
the bridge into `LanguageInterface`. `LanguageInterface.converse()` delegates
to `ToolCallBridge.converse()` when a bridge is configured; otherwise it runs
a direct conversational model call without tool calling.

**Protocol:**
- `TOOL_CALL:{"tool":"<tool_id>","arguments":{...}}` — emitted by the model,
  parsed by `ToolCallParser`, executed through `ToolExecutor`
- `TOOL_RESULT:{"toolCallId":"...","tool":"...","status":"success|error","output":...,"error":...}` — formatted by the bridge and fed back to the model as a follow-up user message

**Bounded loop:** `maxToolIterations` (default 5) caps tool-call iterations per
conversation turn to prevent unbounded execution. The loop stops when the model
emits no tool calls, when the iteration cap is reached, or when a follow-up
`converseDirect()` returns a non-`ok` status.

**Authority boundaries:**
- The model principal (`{ type: "model" }`) cannot self-approve or bypass
  policy (enforced by `ToolExecutor.validateContext` and `requireApproval`).
- Only read-only, permission-free tools are executable by the model principal.
- Human/system principals may be granted capabilities through the trusted
  `grantCapability`/`revokeCapability` boundary (not model-callable).
- The bridge never calls `Arcon.observe()` and never mutates Arcon state.


