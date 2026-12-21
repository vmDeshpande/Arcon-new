# Cognitive Architecture

Direction (v2): **Persona-first architecture with a pluggable language engine.**
The Persona System maintains Arcon's identity, personality, character
profiles, lore, events, relationships, and governed self-evolution through
editable files under `src/persona/` — independently of any language model.
Fine-tuning is optional and is not a prerequisite for Arcon's personality or
conversational capability. Arcon remains architecturally and cognitively
independent, not pretrained-weight independent. See
`../ARCON_CORE_PRINCIPLE_v2.md`, `../ARCON_ROADMAP_v2.md`,
`../../experiments/llm/MODEL_DEVELOPMENT.md`, `../PERSONA_ARCHITECTURE.md`.

A language model may be used for conversation, instruction interpretation,
structured proposals, and explanation of cognitive results. It may propose;
it does not override the Cognition Engine and is not the sole authority.
Local models are primary; cloud APIs are optional and opt-in.

Implemented cognitive loop (M1–M14c-A):

```
Observation → Working Memory → Attention → ConceptFormation → Association → Prediction → Learning → PatternStore → EpisodicMemory → SemanticMemory → MemoryConsolidation (explicit) → Motivation → Curiosity → GoalSystem → GoalEvaluator → CognitiveRuntimeAdapter (M14c-A: EvidenceRetriever → ReasoningEngine → DecisionSystem marker)
```

Each step runs on every observation received by the Arcon runtime
(`src/core/Arcon.ts`), except MemoryConsolidation which is explicitly
triggered via `arcon.consolidateMemories()`. M14c-A is marker-only: no
intention execution, goal creation from decisions, pending-decision
tracking, or runtime outcome evaluation yet (M14c-B–M14c-F).

## 1. Observation

An `Observation` (`src/core/types.ts`) carries an id, a sensory modality
(`audio` | `vision` | `other`), a timestamp, numeric feature values and a
source string. Features are observations, not semantic meanings. Arcon does
not currently perform speech recognition or vision understanding, and no
pretrained model inference is integrated in the current runtime. A future
adapted foundation model (LLM-1/LLM-2) would handle language interpretation
and proposals only, under Cognition Engine validation — see the v2 documents.

## 2. Working Memory / Global Workspace (`src/memory/WorkingMemory.ts`)

Working Memory is Arcon's active, bounded cognitive workspace. On every
`observe()`, the incoming observation is added to Working Memory as active
context before the cognitive pipeline processes it.

Working Memory:

- Maintains recent contextual information (observations, goals, memory
  references, cognitive results, task state) as typed workspace entries.
- Tracks each entry's origin (`source` module), `sourceObservationId`,
  creation and activation timestamps.
- Maintains an activation/relevance score (0–1) per entry.
- Enforces a configurable capacity limit (`maxEntries`, default 100) with
  deterministic eviction: expired entries first (active goals exempt), then
  lowest activation, then oldest creation timestamp.
- Protects the currently active goal (set via `setGoal()`) from eviction.
- Returns immutable snapshots so callers cannot mutate internal state.
- Is in-memory and ephemeral; it is not persisted to SQLite.

Working Memory does not replace the EventBus. Arcon publishes a
`WORKSPACE_UPDATED` event on the existing EventBus whenever the workspace
changes. It provides a shared, controlled context through which cognitive
modules can exchange relevant information.

Entry type: `observation` | `goal` | `memory_reference` | `cognitive_result` |
`task_state`.

## 3. Attention (`src/cognition/attention/AttentionSystem.ts`)

Online prototype clustering:

- Compares the incoming features against stored prototypes of the same
  modality and dimension using root-mean-square Euclidean distance.
- If the nearest prototype is within the similarity threshold (0.15), the
  observation is matched: encounters increment, familiarity is reinforced with
  an adaptive learning rate, the centroid moves incrementally toward the new
  observation, and familiarity recovers during periods without exposure
  (half-life 1 hour).
- Otherwise a new prototype is created with familiarity 0, novelty 1 and
  attention 1.
- Produces `patternId`, `matchStatus` (`new` | `matched`), `isNewPattern`,
  `novelty`, `familiarity`, `attention`, `distance` and `threshold`.

## 4. Association (`src/cognition/association/AssociativeMemory.ts`)

Sliding-window co-occurrence memory: each observation forms associations with
other patterns observed within the configurable time gap and observation
window. Pair keys are canonical (sorted), self-association is excluded.
Strength is count-normalized with time decay. Persisted to SQLite.

## 5. Prediction (`src/cognition/prediction/PredictionSystem.ts`)

First- and second-order successor-count prediction (Arcon runs with context
length 2):

- Maintains transition counts per context (previous pattern, or previous
  pattern pair).
- Before learning the current transition, predicts the most frequent successor
  for the current context and reports `probabilityOfActual` (observed
  frequency of the actual successor) and `predictionError` =
  `1 − probabilityOfActual`.
- Evaluation happens before learning so the actual observation cannot leak
  into its own prediction.
- Reports `predictionAvailable` (false when there is no history for the
  context), `previousPatternId`, `previousPatternId2`.

## 6. Learning (`src/cognition/learning/LearningEngine.ts`)

Classifies each experience:

- `novel` — the pattern was new (novelty takes precedence).
- `predictable` — prediction error at or below threshold (0.5).
- `sequence_error` — prediction error above threshold.
- `unpredicted` — no prediction was available and the pattern was known.

Tracks an exponentially weighted moving average of prediction error and
derives an adaptive learning rate between `baseLearningRate` (0.25) and
`maxLearningRate` (0.9). Errors raise the rate; predictable observations
decay it back toward baseline. History is bounded (default 100 records) and
persisted in SQLite.

## 7. PatternStore (`src/memory/PatternStore.ts`)

SQLite (`better-sqlite3`) persistence, default `data/arcon.db`. Stores
patterns, second-order transitions, prediction errors and associations. The
PatternStore is the sole owner of the database; state survives restart.

## 8. Episodic Memory (`src/memory/EpisodicMemory.ts`)

Episodic Memory is Arcon's persistent experience history. On every
`observe()`, the `OBSERVATION_RECEIVED` handler records one episode after
computing attention, prediction and learning results. One observation =
exactly one episode; no duplicates.

An episode captures:

- The original observation (deep-copied, immutable).
- The resulting pattern id (from Attention), when available.
- Attention outcome: match status, novelty, familiarity, attention score.
- Prediction outcome: predicted pattern, probability of actual, prediction error.
- Learning outcome: classification (`novel` | `predictable` |
  `sequence_error` | `unpredicted`), learning rate.
- Source/provenance and optional metadata.

Cognitive outcome blocks are `null` when not applicable; missing information
is never fabricated. Episodes are stored in an `episodes` table in the
`data/arcon.db` SQLite file (EpisodicMemory owns its own connection), so they
survive process restarts. Retrieval is by id, recency, pattern id, or
timestamp range, each with an explicit limit. All reads return deep-cloned
snapshots. Episodes are append-only; no automatic pruning or summarization in
this milestone.

Episodic Memory is implemented in TypeScript (cognitive runtime), not Python,
for the same reasons as Working Memory. Python never owns or accesses it.

## 9. Semantic Memory (`src/memory/SemanticMemory.ts`)

Semantic Memory is Arcon's evidence-backed candidate knowledge system. On every
`observe()`, after recording the episode, Arcon derives a temporal
`followed_by` candidate relationship from `previousPatternId` to the current
pattern, when a previous pattern exists. This is an observed sequence, not a
causal claim. One observation results in at most one knowledge record update.

A knowledge record captures:

- `subject` — pattern id (subject of the relationship).
- `predicate` — relationship type (e.g., `followed_by`).
- `object` — pattern id (object of the relationship).
- `supportingEpisodeIds` — episode IDs supporting this relationship.
- `contradictingEpisodeIds` — episode IDs contradicting this relationship.
- `evidenceCount` — total supporting + contradicting episodes.
- `confidence` — supportingEvidence / totalEvidence (0 to 1). Not a calibrated
  probability; high confidence does not imply causation.
- `status` — `candidate` | `supported` | `disputed`.

Status rules:

- `disputed` — contradicting evidence exists AND confidence <= 0.5.
- `supported` — evidenceCount >= 2 AND confidence > 0.5.
- `candidate` — everything else.

Supported candidates remain revisable: new contradictory evidence can change
status back to disputed or candidate. Missing information is never fabricated.

Semantic Memory is implemented in TypeScript (cognitive runtime), not Python,
for the same reasons as Working Memory and Episodic Memory. Python never owns
or accesses it.

## 10. Concept Formation (`src/cognition/concept-formation/ConceptFormation.ts`)

After AttentionSystem produces (or updates) a pattern, ConceptFormation
groups that distinct pattern into a higher-level concept. It learns only
from Arcon's own pattern centroids — no labels or external semantics.

- **Assignment:** RMS Euclidean distance from the pattern centroid to each
  concept centroid of the same modality and dimension. Nearest concept wins
  when `distance <= threshold` (default 0.25); otherwise a new concept is
  created. Unseen categories therefore form their own concepts instead of
  being forced into known ones.
- **Centroid:** unweighted mean of member pattern centroids. Encounter
  counts never weight the geometry; they are summed only as informational
  `encounterCount`.
- **Repeated patterns:** an explicit `patternId -> { conceptId, centroid }`
  membership record makes reprocessing idempotent for identical centroids
  and replaces (recomputes) the contribution for updated centroids.
  Membership is unique and stable — patterns do not migrate between
  concepts (documented limitation), and modality/dimension changes for an
  existing pattern are rejected atomically.
- **Working Memory:** the current observation entry gains `conceptId` and
  `patternId` metadata (and `patternIds: [patternId]`) via the existing
  `WorkingMemory.update` API. The concept ID is session-local derived
  state: it is never written to persistent EpisodicMemory.
- **Restart:** concepts are rebuilt on startup by replaying persisted
  patterns sorted by `lastSeenAt`, then pattern ID. Identical order yields
  identical partitions and centroids; the algorithm is order-sensitive in
  general, and concept IDs differ across sessions while the partition is
  preserved.
- **Failure isolation:** ConceptFormation runs in an isolated try/catch in
  the observation handler. Its failure cannot block association, prediction,
  learning, or episodic/semantic recording.
- **Language:** TypeScript in the cognitive runtime (simple vector math,
  direct Attention output, Arcon-owned state); Python remains optional and
  offline-only for this capability. No SQLite ownership, no new EventBus
  types, no new dependencies.

The controlled experiment (seeds 42/7/123) groups two sub-clusters per
known category into one concept each (pattern ARI 1.0, held-out accuracy
1.0, no false merges/splits), isolates a corrected unseen category ≥0.47
RMS (worst-case) from known concept centroids into its own concept, and
isolates boundary/OOD probes. It demonstrates statistical grouping only,
not semantic understanding. Full numerical details are in
`../ARCHITECTURE.md` ("Concept Formation").

## 11. Memory Consolidation (`src/memory/MemoryConsolidation.ts`)

Memory Consolidation is Arcon's system for periodically reviewing accumulated
experiences and producing persistent, evidence-backed statistical summaries.
Unlike the online cognitive pipeline (which processes each observation once),
consolidation is an explicit, batch-oriented operation that reads historical
episodes and computes aggregate statistics.

A consolidated memory record captures:

- `id` — unique consolidated record identifier.
- `type` — consolidation type: `pattern_statistics`, `pattern_sequence`,
  `pattern_association`, or `prediction_outcome`.
- `patternId` / `subjectPatternId` / `predicate` / `objectPatternId` — the
  pattern(s) and relationship this consolidation covers.
- `episodeCount` — number of episodes contributing to this consolidation.
- `firstObservedAt`, `lastObservedAt` — temporal bounds of contributing episodes.
- `avgFamiliarity`, `avgAttention`, `avgPredictionError` — aggregate cognitive
  metrics (null when evidence is missing).
- `successorPatternId`, `successorCount` — for sequence consolidations.
- `sourceEpisodeIds` — array of episode IDs providing the evidence (provenance).
- `timeRangeStart`, `timeRangeEnd` — time range covered by the evidence.
- `consolidatedAt` — when this consolidation was performed.
- `evidenceCount` — number of distinct episodes supporting this record.

Consolidation types implemented in Milestone 12:

1. **pattern_statistics** — per-pattern aggregates: encounter count, first/last
   observation timestamps, average familiarity, attention, and prediction error.
2. **pattern_sequence** — observed `followed_by` relationships between patterns
   with frequency and supporting episodes.

Deferred types: `pattern_association`, `prediction_outcome`.

Consolidation behavior:

- **Explicit trigger**: `arcon.consolidateMemories({ limit?, sinceTimestamp? })`
  processes a bounded batch of episodes (default 100) from a time range.
- **Idempotent**: repeated execution on unchanged data creates no duplicates;
  statistics are merged incrementally using weighted averages.
- **Incremental**: new episodes are merged with existing consolidated records
  without reprocessing the full history.
- **Provenance**: every consolidated record preserves `sourceEpisodeIds`,
  enabling traceability from statistics back to raw episodes.
- **No semantic inference**: pattern IDs remain opaque; consolidation reports
  *what was observed how often*, not *what it means*.
- **Failure isolation**: consolidation errors are captured in the result and
  never crash Arcon or corrupt existing memories.
- **Non-blocking**: consolidation runs in the foreground but is explicitly
  invoked; it does not run on every observation and does not block the
  observation pipeline.

Language decision (documented): Memory Consolidation is implemented in
TypeScript as part of the cognitive runtime. It uses only standard
statistical operations (mean, weighted average, counting) on Arcon's own
recorded experiences. No LLM, embeddings, or external knowledge is used.
Python never owns or accesses it.

Integration:

- `Arcon` constructs a `MemoryConsolidation` (or accepts one via constructor
  option `memoryConsolidation`) and exposes it as `arcon.memoryConsolidation`.
- `arcon.consolidateMemories()` reads episodes from EpisodicMemory and
  patterns from PatternStore, computes aggregates, and upserts consolidated
  records.
- `Arcon.stop()` closes the MemoryConsolidation connection.

Relationship with other memory systems:

- **Episodic Memory** = raw experience history (one episode per observation).
  Consolidation derives statistics from episodes; episodes remain the ground
  truth and are never modified.
- **Semantic Memory** = candidate relationships with confidence/status.
  Consolidation tracks aggregate statistics (counts, averages, frequencies)
  without confidence semantics. They are complementary.
- **PatternStore** = online cognitive state. Consolidation reads PatternStore
  for pattern metadata but computes its own aggregates from EpisodicMemory.

## 12. Goals and Intrinsic Motivation (`src/cognition/motivation/`, `src/cognition/goals/`)

Goals and Intrinsic Motivation is Arcon's system for identifying interesting,
novel, or uncertain aspects of its experience and generating internal goals to
investigate them. No LLM, embeddings, or external AI is used — motivation
signals are computed from Arcon's own cognitive state.

### 12.1 Motivation System (`src/cognition/motivation/MotivationSystem.ts`)

The MotivationSystem computes five scalar signals (0–1) from the current
cognitive state:

1. **Novelty** — how unfamiliar the current pattern is. 1.0 for brand-new
   patterns; decreases with familiarity and encounter count.
2. **Prediction Uncertainty** — how uncertain the prediction system is. High
   when no prediction is available or prediction probability is low.
3. **Prediction Error** — magnitude of the most recent prediction error
   (1 − probability of actual outcome).
4. **Knowledge Gap** — how much semantic knowledge is missing for the current
   pattern. High when few or no supported relationships exist.
5. **Exploration Opportunity** — whether the current pattern/concept is in a
   "sweet spot" for exploration (moderate encounters, emerging concept,
   unresolved relationships).

A weighted sum of these signals produces a priority score. Weights are
configurable (defaults: novelty 0.25, uncertainty 0.25, prediction error 0.20,
knowledge gap 0.15, exploration 0.15). The system maintains a rolling history
of motivation snapshots.

### 12.2 Curiosity System (`src/cognition/motivation/CuriositySystem.ts`)

The CuriositySystem evaluates motivation signals and proposes investigation
goals when priority exceeds a threshold (default 0.3). It proposes five goal
types:

- **investigate_pattern** — for novel patterns with high novelty/exploration
  signals.
- **explore_concept** — for concepts with knowledge gaps or disputed
  relationships.
- **resolve_uncertainty** — for contexts where prediction uncertainty is high.
- **investigate_prediction_failure** — when a specific prediction error is
  large.
- **gather_evidence** — for patterns with low-confidence semantic knowledge.

Proposals include a target (pattern, concept, or relationship), supporting
evidence (episode IDs, signal values, rationale), and a priority score.
Deduplication prevents repeated proposals for the same target within a time
window (default 1 hour). Maximum active proposals are capped (default 10).

**Persistent deduplication (D1/D2):** `CuriositySystem.isGoalAlreadyPursued()`
consults the persistent `GoalSystem` history as the source of truth (Arcon
constructs `GoalSystem` before `CuriositySystem` and passes it in). A
proposal is suppressed when any non-terminal (proposed/active/paused) goal
already exists for the same target — matched by pattern id, concept id,
target id, or related pattern/concept ids — regardless of goal type.
Terminal (completed/abandoned) goals suppress re-proposal only for the
*same evidence*: evidence identity is episode-based
(`createdFromEpisodeId` / `evidenceEpisodeIds`), so reprocessing the same
episode is blocked even at higher computed priority (priority alone is not
new evidence), while a genuinely new episode may be reconsidered, subject
to the normal signal thresholds. Terminal goals remain in history.

### 12.3 Goal System (`src/cognition/goals/GoalSystem.ts`)

The GoalSystem manages the full lifecycle of goals:

- **Statuses**: `proposed` → `active` → (`paused` ↔ `active`) → `completed`
  | `abandoned`. Same-status transitions (e.g. `active` → `active`) are permitted.
- Goals are created from CuriositySystem proposals or user-defined.
- **Persistence**: goals are stored in the shared `data/arcon.db` SQLite database
  in a `goals` table with full state (status, priority, progress, completion
  criteria, evidence episode IDs, motivation snapshot, `evidenceKnowledgeIds`,
  `createdFromEpisodeId`). Schema migrations add missing columns on load.
- **Capacity**: maximum goals (default 100) enforced by removing oldest
  completed/abandoned goals first (**D7 — atomic**: the goal upsert and any
  capacity deletions run in a single SQL transaction; if a deletion fails
  the transaction rolls back and the caller's in-memory change is rolled
  back too, so database and memory stay consistent; in-memory eviction
  happens only after commit).
- Active goals are also added to Working Memory as `type: "goal"` entries for
  cognitive access (**D5**: `syncGoalToWorkingMemory()` is invoked on
  `onGoalUpdated`; on restart, active and paused goals are reconstructed into
  Working Memory from the database).
- **D3**: `Goal.evidenceKnowledgeIds[]` tracks stable knowledge IDs per goal;
  `GoalEvaluator.evaluateEvidenceCount()` skips knowledge IDs already recorded,
  making `evidence_count` idempotent across repeated evaluations of the same
  evidence.
- **D4**: `Goal.createdFromEpisodeId` is persisted; `GoalEvaluator` skips the
  creation episode when evaluating progress, so a goal cannot complete from the
  same observation that created it.

### 12.4 Goal Evaluator (`src/cognition/goals/GoalEvaluator.ts`)

The GoalEvaluator evaluates goal progress whenever a new episode is recorded.
It supports multiple completion criteria:

- **evidence_count** — number of supporting semantic knowledge entries (**D3
  idempotent**: skips knowledge IDs already in `evidenceKnowledgeIds`).
- **observation_count** — number of observations of the target pattern (**D4**:
  skips the goal's `createdFromEpisodeId`).
- **prediction_accuracy** — whether prediction probability meets a threshold.
- **confidence_threshold** — whether semantic knowledge confidence meets a
  threshold.
- **custom** — generic counter.

Progress is updated in GoalSystem, and `GOAL_COMPLETED` events are published on
the EventBus when a goal reaches completion.

**Failure isolation (D6):** In `Arcon`'s EventBus `OBSERVATION_RECEIVED`
handler, each M13 pipeline stage runs inside an independent `try/catch`. A
failure in one stage is caught and logged; it does not prevent later stages
from executing, and it cannot crash the observation pipeline.

### 12.5 Integration

- `Arcon` constructs `MotivationSystem`, `CuriositySystem`, `GoalSystem`, and
  `GoalEvaluator` on startup.
- On every `observe()`, after the existing cognitive pipeline:
  1. MotivationSystem evaluates signals from the new episode.
  2. CuriositySystem generates proposals from those signals (D1/D2 persistent
     dedup applied).
  3. Proposals are turned into active Goals and added to Working Memory (D5
     sync).
  4. GoalEvaluator evaluates all active goals against the new episode (D3/D4
     applied).
  5. Progress is updated; completed goals emit `GOAL_COMPLETED` events.
- Each pipeline stage runs in an independent `try/catch` (D6).
- New EventBus event types: `GOAL_CREATED`, `GOAL_COMPLETED`.
- All modules use the existing `data/arcon.db` SQLite file; no new database
  files.

### Cognitive loop (extended)

```
Observation → Working Memory → Attention → ConceptFormation → Association →
Prediction → Learning → PatternStore → EpisodicMemory → SemanticMemory →
MemoryConsolidation → Motivation → Curiosity → GoalSystem → GoalEvaluator
```

### 12.6 Evidence Retrieval and Reasoning — M14a (`src/cognition/reasoning/`)

M14a is a read-only reasoning layer over existing memory. It does not own or modify EpisodicMemory, SemanticMemory, PatternStore, ConceptFormation, MemoryConsolidation, WorkingMemory, or goals. At M14a delivery it was not invoked from the observation pipeline; M14c-A now invokes it via `CognitiveRuntimeAdapter` after the goal lifecycle.

- **EvidenceRetriever** gathers a bounded `EvidenceBundle` seeded by a goal's target, a current episode, and/or explicit pattern/concept/entry ids (one bounded expansion via concepts containing seeded patterns). Defaults are 20/20/20/10/20/20 items per source, configurable and validated. Every item keeps an `EvidenceReference {source, sourceId, retrievedAt}`; per-source status (`ok`/`unavailable`/`error`/`not_found`) and limitations are recorded in the bundle. A failing or absent source is logged with its source name and does not block other sources. Retrieval is relationship-based only — no embeddings, and relationship matching is not semantic understanding. Known API limits: SemanticMemory has no `getByObject` query (relevance is by subject and by a goal's recorded knowledge ids), and PatternStore has no bounded list query, so `loadAll()` is not used.
- **ReasoningEngine** performs six deterministic operations — relationship traversal (depth-capped, cycle-safe BFS over semantic and consolidated sequence edges), evidence comparison (shared/differing recorded fields; no equivalence claim from id/timestamp matches), similar-pattern identification (ConceptFormation RMS centroid distance and threshold, modality/dimension checked), conservative contradiction identification (multiple successors are branching unless a predicate is declared functional; disputed/internal conflicts are flagged with provenance), evidence-strength assessment (ordinal insufficient→strong over distinct episode counts, never a calibrated probability, repeated processing of one episode counted once), and sequence projection (read-only `PredictionSystem.predictNext()` over learned transitions, labelled as prediction rather than fact, with an explicit unavailable result when no transitions exist). Every conclusion carries the `EvidenceReference`s that support it; conclusions without evidence are reported as insufficient/unavailable, not as knowledge. Equivalent edges from different sources (same from/predicate/to) merge into a single conclusion with all references, and conclusion details are typed per `kind` — prediction conclusions are structurally barred from carrying fact fields (`isObservedFact: false`).
- **Not in M14a:** multi-step planning and any language model. A future Arcon-adapted foundation model (selected candidate `Qwen/Qwen3-1.7B-Base`, LLM-1/LLM-2) may read `ReasoningResult`s and evidence references to communicate conclusions and propose plans/tools, but reasoning authority stays with these deterministic mechanisms and the memory systems behind them.

### 12.7 Decision System and Outcome Evaluator — M14b (`src/cognition/decision/`)

M14b builds on M14a results without owning or modifying any memory, and is not yet invoked from `Arcon.observe()` (M14c owns runtime integration). It executes nothing externally and uses no LLM/SLM, embeddings, network, shell, or filesystem.

- **DecisionSystem** selects an internal cognitive intention (`focus_attention`, `retrieve_memory`, `investigate_relationship`, `investigate_uncertainty`, `gather_evidence`, `propose_subgoal`, or the `await_evidence` fallback) from evidence-bound candidates generated per M14a conclusion kind, preserving Decision → Candidate → ReasoningResult → EvidenceBundle → memory-reference provenance. Scoring is the documented deterministic formula `0.35·goalRelevance + 0.30·evidenceSupport + 0.20·reasoningStrength + 0.15·uncertaintyValue − 0.35·contradictionPenalty − 0.15·cognitiveCost` (clamped to [0,1]); ordinal strength and prediction successor share are ranking inputs only, never probabilities. Contradictions penalize non-uncertainty actions, hard-block `propose_subgoal` and `focus_attention` on a directly disputed/contradicted pattern (evidence-resolving retrieve/gather/investigate actions remain eligible but penalized); zero-evidence candidates are capped and ineligible; below-threshold supported sets yield `await_evidence`. Deduplication keys on (goal, action type, target, distinct evidence set) in a bounded in-memory history (default 100) — same evidence cannot repeat a selection, new evidence may reconsider — mirroring M13's evidence-identity principle without new persistence.
- **OutcomeEvaluator** distinguishes predictions from observations strictly: a prediction conclusion (`isObservedFact: false`, verified) is compared only against later episodes in a subsequent bundle, with all original episode ids excluded and duplicates removed. A later episode counts only when its preceding later episode(s) exactly match the predicted context; matched / contradicted / partial / insufficient-context / no-observation map to `success` / `failure` / `partial_success` / `inconclusive` / `awaiting_evidence`. Missing evidence is never failure, and an original episode or pattern record can never confirm a prediction. Without a prediction, only relationship re-observation with later-episode support is a success criterion in M14b; other intentions are inconclusive/awaiting, and `await_evidence` decisions are not applicable. Goal progress delta is a separate, non-causal dimension (GoalSystem-recorded snapshots; GoalEvaluator is not re-run on fabricated inputs). Temporal eligibility is explicit: only episodes whose observation timestamps are strictly greater than the evaluation cutoff (default `decision.createdAt` — retrieval precedes selection, so post-retrieval/pre-decision observations never count; a caller-supplied `evaluationCutoff` may move the boundary later but is rejected when earlier than the decision time) can count as subsequent evidence, so historical episodes outside the original bounded bundle cannot confirm or contradict a prediction. Prediction matching is conclusive only when the caller declares the episode sequence `contiguous`; for `filtered`/`unknown` continuity, bundle adjacency may skip intervening observations and matching downgrades to inconclusive. Decision, reasoning result, original bundle and prediction are cross-bound (matching retrieval/result/conclusion ids and original-bundle reference resolution) before any evaluation. Feedback is deterministic per (decision, candidate, later evidence, cutoff, continuity, goal snapshots) identity and modifies nothing — later runtime integration decides how feedback is consumed; there is no automatic learning update in M14b.

## Distinctions

- **Pattern recognition** (Attention): matching an observation to a known
  prototype or creating a new one.
- **Temporal prediction** (Prediction): forecasting the next pattern from
  learned successor counts.
- **Learning from prediction errors** (LearningEngine): classifying
  experience and adjusting the learning rate from the EMA of prediction
  error.
- **Associative memory** (AssociativeMemory): co-occurrence links between
  patterns within a time window.
- **Active cognitive context** (Working Memory): the bounded, currently
  relevant workspace distinct from persistent pattern memory.
- **Persistent experience history** (EpisodicMemory): one recorded episode per
  observation, including cognitive outcomes, stored durably in SQLite.
- **Evidence-backed candidate knowledge** (SemanticMemory): structured
  relationships between patterns derived from experience, with supporting and
  contradicting evidence, provenance, and confidence.
- **Concept formation** (ConceptFormation): flat grouping of distinct
  patterns into higher-level concepts by centroid proximity; derived,
  in-memory, session-local grouping with no names or semantics.

## Cognitive independence principle (v2)

> Arcon must remain architecturally and cognitively independent, not
> necessarily pretrained-weight independent. It owns its cognitive
> architecture, memory, goals, evidence, decisions, tools, permissions,
> runtime and model lifecycle. A locally deployed, Arcon-adapted foundation
> model is an allowed component, not the authority over the entire agent.

Source: `../ARCON_CORE_PRINCIPLE_v2.md` (supersedes
`research/CORE PRINCIPLE RULE.txt`, retained as historical).

The current cognitive core is implemented through Arcon's own software
mechanisms and uses no pretrained LLM. Under v2, a pretrained foundation
model (`Qwen/Qwen3-1.7B-Base` candidate, LLM-0 pending) may serve as the
*language* foundation after Arcon-specific fine-tuning, but must never
replace perception, memory, learning, reasoning, evidence, decisions or
tool governance, and must never become the cognitive authority. TypeScript
owns the cognitive runtime and persistent cognitive state; Python perception
is optional and experimental.

## What is NOT implemented

- Hierarchical composition (multiple levels beyond flat pattern→concept grouping).
- Concept split/merge, migration between concepts, or drift detection.
- Variable-order or calibrated-uncertainty prediction.
- Semantic understanding or speech recognition.
- A real microphone backend; audio input is synthetic only.
- Automatic background scheduling of memory consolidation.
- Natural-language memory summaries or LLM-based extraction.
- Advanced hierarchical memory consolidation.
- Vector embeddings or semantic search for consolidated memories.
- Automatic deletion or forgetting of episodic memories.
- Runtime execution of M14b decision intentions, pending-decision outcome
  evaluation, or goal creation from decisions (M14c-A records internal
  intention markers and emits `DECISION_MADE` only; execution and outcome
  feedback are later M14c phases).
- Any language model / natural-language conversation. Planned under roadmap
  v2 (M15, LLM-0–LLM-3, M16, M17) with selected candidate
  `Qwen/Qwen3-1.7B-Base`; not implemented, fine-tuned, or integrated.
- Tool execution of any kind. Future tool use requires a separate
  validating executor (schema/permissions/risk/approval); the language
  model may only propose structured requests.

These are future research directions, documented in `../../experiments/other/RESEARCH.md`, and are not
presented as implemented functionality.
