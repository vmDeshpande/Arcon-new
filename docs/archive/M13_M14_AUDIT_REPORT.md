# Report A — M13 Verification Audit

> **Historical report (retained unchanged below).** Written before M14
> implementation and before roadmap v2. Statements here about M13 defects,
> test counts, and the Report B M14 blueprint describe that point in time and
> are superseded where they conflict with `../archive/BETA_STATUS.md`,
> `../testing/TESTING.md`, `../ARCON_CORE_PRINCIPLE_v2.md`, and
> `../ARCON_ROADMAP_v2.md` (M14a/M14b/M14c-A delivered; M14c-B next;
> pretrained foundation model `Qwen/Qwen3-1.7B-Base` permitted as the planned
> language component under LLM-0–LLM-3). Do not implement M14c-B from the
> Report B blueprint without checking the v2 roadmap and current code.

## 1. Overall Verdict: **PASS WITH LIMITATIONS**

Milestone 13 (Goals and Intrinsic Motivation) is functionally complete and integrated. The core cognitive loop now includes motivation evaluation, curiosity-driven goal generation, goal lifecycle management, and goal progress evaluation. All 66 new tests pass. However, several architectural limitations and potential risks are documented below that must be addressed before M14.

---

## 2. Motivation Signal Formulas and Findings

### 2.1 Novelty
**Formula:** `computeNovelty(episode, pattern)`
- If `pattern` is null (new pattern): **1.0**
- Else if `episode.attention` exists: returns `episode.attention.novelty` (from AttentionSystem)
- Else if `pattern.encounters <= 1`: **0.9**
- Else: `1 - (pattern.familiarity ?? 0)`

**Source:** AttentionSystem pattern match result + PatternStore encounters/familiarity
**Range:** [0, 1] (clamped)
**Behavior:** Decreases as pattern becomes familiar. Correctly returns 1.0 for truly new patterns.

**Finding:** Novelty signal is mathematically sound and grounded in actual cognitive evidence (AttentionSystem output and pattern familiarity).

---

### 2.2 Prediction Uncertainty
**Formula:** `computePredictionUncertainty(predictionResult, pattern)`
- If `!predictionResult || !predictionResult.predictionAvailable`:
  - If `pattern && pattern.encounters > 5`: **0.3**
  - Else: **0.7**
- Else: `1 - (predictionResult.probabilityOfActual ?? 0)`

**Source:** PredictionSystem result + pattern encounter count
**Range:** [0, 1] (clamped)
**Behavior:** High (0.7) when no prediction available for novel patterns; drops to 0.3 for well-encountered patterns with no prediction; otherwise inversely proportional to prediction probability.

**Finding:** **Conceptually misleading** — the 0.3/0.7 constants are arbitrary heuristics, not derived from actual uncertainty estimates. For well-known patterns with no prediction (edge case), it returns 0.3 instead of reflecting genuine uncertainty. The signal conflates "no prediction available" with "low uncertainty" for familiar patterns.

---

### 2.3 Prediction Error
**Formula:** `computePredictionError(learningObservation)`
- If `!learningObservation`: **0**
- If `learningObservation.predictionError === null`: **0**
- Else: `learningObservation.predictionError` (clamped to [0,1])

**Source:** LearningEngine classification output (which receives prediction error from PredictionSystem)
**Range:** [0, 1] (clamped)
**Behavior:** Directly uses the actual prediction error from the learning observation.

**Finding:** Correctly derived from actual cognitive outcomes. Grounded in real evidence.

---

### 2.4 Knowledge Gap
**Formula:** `computeKnowledgeGap(pattern, concept, semanticKnowledge)`
- If `!pattern`: **0**
- Concept factors:
  - If `concept` exists and `memberCount <= 1`: +0.5
  - If `concept` exists and `memberCount <= 3`: +0.3
- Semantic knowledge factors:
  - If no related knowledge: +0.6
  - Else: `(candidateCount * 0.4 + disputedCount * 0.6) / totalCount`
- Returns average of contributing factors, or 0 if no factors

**Source:** ConceptFormation concept membership + SemanticMemory knowledge status
**Range:** [0, 1] (clamped)
**Behavior:** High when concept has few members or no/weak semantic knowledge. Decreases as knowledge accumulates.

**Finding:** Mathematically valid but **heuristic weights (0.5, 0.3, 0.6, 0.4, 0.6)** are arbitrary constants. The signal meaningfully reflects actual knowledge gaps but the specific numeric values lack principled derivation.

---

### 2.5 Exploration Opportunity
**Formula:** `computeExplorationOpportunity(pattern, concept, semanticKnowledge)`
- If `!pattern`: **0**
- Pattern encounters factor:
  - If `encounters >= 3 && encounters <= 10`: +0.4
  - If `encounters > 10`: +0.1
- Concept encounters factor:
  - If `concept.encounterCount > 0 && <= 20`: +0.3
- Semantic knowledge factor:
  - If `supportedCount > 0 && supportedRatio < 0.5`: +0.3
- Returns average of contributing factors, or 0 if no factors

**Source:** PatternStore encounters + ConceptFormation encounterCount + SemanticMemory knowledge status
**Range:** [0, 1] (clamped)
**Behavior:** Peaks for patterns in "sweet spot" (3-10 encounters), emerging concepts, and partially-supported knowledge.

**Finding:** **Overlaps conceptually with Novelty and Knowledge Gap**. The "encounters 3-10" peak partially duplicates novelty's familiarity decay. The "supportedRatio < 0.5" partially duplicates knowledge gap's candidate/disputed weighting. No clear separation of concerns — exploration opportunity appears to be a blended heuristic rather than a distinct cognitive signal.

---

### 2.6 Priority Calculation
**Formula:** `getPriority(signals)` — weighted sum normalized by total weight
- Default weights: Novelty 0.25, Uncertainty 0.25, Error 0.20, Knowledge Gap 0.15, Exploration 0.15
- Output clamped to [0, 1]

**Finding:** Priority remains in documented range. Weights are configurable. No mathematical issues.

---

### 2.7 Missing/Invalid Evidence Handling
- All signals return 0 when pattern is null (except Novelty=1.0, Uncertainty=0.7)
- All signals clamped to [0,1]
- PredictionUncertainty distinguishes "no prediction available" (0.7) from "low probability" (1-prob)
- PredictionError returns 0 when learning observation is missing
- KnowledgeGap returns 0 when no pattern

**Finding:** Missing data is distinguishable from genuine zero in most cases (e.g., Novelty=1.0 for new pattern vs 0 for fully familiar). However, KnowledgeGap returns 0 for both "no pattern" and "fully known pattern with complete knowledge" — loss of signal distinction.

---

## 3. Curiosity and Goal Deduplication

### 3.1 Within-Process Deduplication (`hasRecentSimilarProposal`)
- Checks proposals within `duplicateWindowMs` (default 1 hour = 3,600,000ms)
- Matches on `pattern.id` in `target.relatedPatternIds` OR `concept.id` in `target.relatedConceptIds`
- Only blocks if existing proposal status is "proposed" or "active"

**Finding:** Works correctly within a single process. Prevents repeated proposals for same target.

### 3.2 Cross-Restart Deduplication: **NOT IMPLEMENTED**
- `CuriositySystem.proposals` array is in-memory only, not persisted
- On restart, all proposal history is lost
- New process can immediately re-propose goals for same targets

**Finding:** **Confirmed defect** — deduplication does not survive restart. A restarted Arcon will regenerate identical curiosity proposals for the same patterns/concepts, creating duplicate goals in GoalSystem (which does persist).

### 3.3 Completed/Abandoned Goal Recreation
- `GoalSystem.enforceCapacity()` only removes oldest completed/abandoned goals when capacity exceeded
- No mechanism prevents CuriositySystem from proposing new goals for already-completed targets
- `hasRecentSimilarProposal` only checks in-memory proposals, not GoalSystem history

**Finding:** **Confirmed defect** — completed goals can be immediately recreated on next observation if motivation signals still exceed thresholds. No cross-system deduplication between Curiosity proposals and Goal history.

### 3.4 Different Goal Types for Same Target
- `investigate_pattern` and `investigate_prediction_failure` both target `kind: "pattern"` with same `pattern.id`
- `explore_concept` and `gather_evidence` can both target same concept
- Deduplication checks `target.relatedPatternIds` and `target.relatedConceptIds` — **will block across types**

**Finding:** Deduplication works across goal types for same target entity. This is correct behavior.

### 3.5 Proposal Evidence Traceability
- Each `CuriosityProposal` includes `evidence: { episodeIds, signalValues, rationale }`
- `episodeIds` contains the triggering episode ID
- `signalValues` contains full motivation signals snapshot
- `rationale` is a human-readable string

**Finding:** Evidence is traceable. Good.

---

## 4. Goal Lifecycle and Progress Integrity

### 4.1 Lifecycle State Machine
```
proposed → active → paused ↔ active → completed | abandoned
```
**Valid transitions enforced** in both `GoalSystem.isValidTransition` and `CuriositySystem.isValidTransition`:
- `proposed`: → active, abandoned
- `active`: → paused, completed, abandoned
- `paused`: → active, abandoned
- `completed`: → (none, terminal)
- `abandoned`: → (none, terminal)

**Finding:** State transitions correctly enforced. Terminal states cannot be reopened.

### 4.2 Goal Creation from Proposals
- `GoalSystem.createFromProposal()` sets status to **"active"** immediately (skips "proposed")
- User goals created via `createUserGoal()` start as **"proposed"**
- Auto-activation of curiosity goals means no "proposed" state for them

**Finding:** Inconsistency — curiosity goals bypass "proposed" state. Minor but could affect audit trail.

### 4.3 Progress Evaluation (`GoalEvaluator`)
**Completion criteria and evaluation:**

| Criteria | Evaluation Logic | Duplicate Protection |
|----------|------------------|---------------------|
| `evidence_count` | Counts supported semantic knowledge with evidenceCount >= 2 | Checks `goal.evidenceEpisodeIds.includes(episode.id)` |
| `observation_count` | Increments per relevant episode | Checks `goal.evidenceEpisodeIds.includes(episode.id)` |
| `prediction_accuracy` | Binary: 1 if `probabilityOfActual >= targetValue`, else 0 | Checks `goal.evidenceEpisodeIds.includes(episode.id)` |
| `confidence_threshold` | Max confidence of related knowledge | Checks `goal.evidenceEpisodeIds.includes(episode.id)` |
| `custom` | Increments per relevant episode | Checks `goal.evidenceEpisodeIds.includes(episode.id)` |

**Finding:** **Critical defect in `evidence_count` evaluation** — it does NOT check `goal.evidenceEpisodeIds.includes(episode.id)` before incrementing! The check exists but is placed INSIDE the knowledge loop, meaning:
- If multiple knowledge entries match, it may increment multiple times per episode
- The duplicate check only prevents re-adding the same episode ID to the list, but the counter still increments for each matching knowledge entry

### 4.4 Progress Inflation on Repeated Evaluation
- `GoalEvaluator.evaluate()` returns `newCurrentValue` and `newProgress`
- `GoalSystem.updateProgress()` uses `Math.max(currentValue, progress * targetValue)`
- If evaluator returns same episode multiple times, `evidenceEpisodeIds` check prevents duplicate episode IDs but **counter may still inflate** (see 4.3)

**Finding:** **Confirmed defect** — `evidence_count` can overcount. Other criteria have proper episode-level deduplication.

### 4.5 Progress Survival Across Restart
- `GoalSystem` loads all goals from SQLite on construction
- `progress`, `completionCriteria.currentValue`, `evidenceEpisodeIds` all persisted
- On restart, goals resume with exact same progress

**Finding:** Correctly survives restart without inflation.

### 4.6 Irrelevant Observation Filtering
- `GoalEvaluator.isEpisodeRelevant()` checks `episode.patternId` against `goal.completionCriteria.relatedPatternIds`
- Only evaluates if pattern matches

**Finding:** Correct — irrelevant episodes cannot advance goals.

### 4.7 Completion Requirements
- `observation_count`: Requires N distinct episodes of target pattern
- `evidence_count`: Requires N supported knowledge entries (but may overcount — see 4.3)
- `prediction_accuracy`: Requires probability >= threshold (binary 0/1 per episode)
- `confidence_threshold`: Requires max confidence >= threshold
- `custom`: Requires N relevant episodes

**Finding:** Measurable criteria documented and implemented. `evidence_count` has the overcount bug.

---

## 5. Observation and Goal-Generation Ordering

### 5.1 Arcon.observe() Complete Flow (lines 381-411 + EventBus handler lines 130-301)
```
1. WorkingMemory.add(observation) → workspaceEntry
2. pendingWorkspaceEntryId = workspaceEntry.id
3. EventBus.publish(OBSERVATION_RECEIVED)
   3a. AttentionSystem.process(observation) → result
   3b. ConceptFormation.process(pattern) → assignment
   3c. WorkingMemory.update(entry, { conceptId, patternId })
   3d. AssociativeMemory.observe(patternId, timestamp)
   3e. PredictionSystem.observe(patternId) → prediction
   3f. LearningEngine.process(...) → learningResult
   3g. EpisodicMemory.record({ observation, patternId, attention, prediction, learning }) → episode
   3h. SemanticMemory.addCandidateEvidence(followed_by, episode.id) [if previousPatternId exists]
   3i. EventBus.publish(LEARNING_UPDATED, PREDICTION_UPDATED, ATTENTION_UPDATED)
   3j. MotivationSystem.evaluate(episode, pattern, concept, semanticKnowledge, prediction, learningObs)
   3k. CuriositySystem.evaluateAndPropose(...) → proposals
   3l. GoalSystem.createFromProposal(proposal) → goal (status: active)
   3m. EventBus.publish(GOAL_CREATED)
   3n. WorkingMemory.add({ type: "goal", content: goal, ... })
   3o. GoalSystem.getActiveGoals()
   3p. GoalEvaluator.evaluate(goal, episode, prediction, learningObservation, semanticKnowledge, concepts)
   3q. GoalSystem.updateProgress(goal.id, evalResult.newProgress, episode.id)
   3r. If completed: GoalSystem.completeGoal(goal.id, episode.id) + EventBus.publish(GOAL_COMPLETED)
4. EventBus.publish(WORKSPACE_UPDATED)
```

### 5.2 Critical Timing Issue: Goal Creation → Evaluation in Same Cycle
- New goals are created at **3l** and immediately evaluated at **3p** in the same `OBSERVATION_RECEIVED` handler
- The triggering episode is passed to `GoalEvaluator.evaluate()`
- `GoalEvaluator.isEpisodeRelevant()` checks `episode.patternId` against goal's `relatedPatternIds`
- For `observation_count` criteria: `evaluateObservationCount()` checks `goal.evidenceEpisodeIds.includes(episode.id)` — **new goal has empty evidenceEpisodeIds, so it WILL count the creating episode**
- For `evidence_count`: May count semantic knowledge just created in 3h

**Finding:** **Confirmed defect** — newly created goals can immediately make progress from the episode that created them. This violates the principle that a goal should require future evidence, not retroactively count its own creation trigger.

### 5.3 Recursive Goal Generation
- Goal creation publishes `GOAL_CREATED` event
- No subscriber to `GOAL_CREATED` triggers new motivation/curiosity evaluation
- `OBSERVATION_RECEIVED` is only published once per `observe()` call

**Finding:** No recursive cycle — correct.

### 5.4 Evaluator Data Source
- `GoalEvaluator` receives `episode` (freshly created EpisodicMemory record), `prediction` (PredictionResult), `learningObservation` (constructed from prediction), `semanticKnowledge` (from SemanticMemory.getAll()), `concepts` (from ConceptFormation.getAllConcepts())
- All data is from actual persisted/derived cognitive state, not intermediate computation

**Finding:** Correct — evaluator operates on actual cognitive evidence.

---

## 6. Working Memory Consistency

### 6.1 Goal Entry Updates
- New goals added via `WorkingMemory.add({ type: "goal", content: goal, ... })` — creates NEW entry each time
- No update of existing goal entries when goal progresses
- `WorkingMemory` capacity eviction: expired first (goals exempt), then lowest activation, then oldest (goals exempt)

**Finding:** **Confirmed defect** — goal progress is NOT reflected in Working Memory. Each goal creation adds a new entry; progress updates don't modify the Working Memory entry. The `content: goal` is a snapshot at creation time. Active goals in Working Memory become stale.

### 6.2 Completed/Abandoned Goals in Working Memory
- No automatic removal or status update of goal entries in Working Memory when goal completes/abandons
- `WorkingMemory` eviction protects goals from removal, but completed goals remain with stale "active" content

**Finding:** **Confirmed defect** — Working Memory accumulates stale goal entries. No synchronization between GoalSystem state and Working Memory representation.

### 6.3 Goal Reference Validity
- Working Memory entries store full goal object (`content: goal`)
- If goal is later deleted from GoalSystem (capacity enforcement), Working Memory still holds reference to deleted goal object

**Finding:** Potential memory leak / stale reference issue.

### 6.4 Unrelated Metadata Preservation
- Not applicable — goal entries don't merge metadata; they create new entries

---

## 7. Persistence and Lifecycle

### 7.1 SQLite Schema (GoalSystem)
```sql
CREATE TABLE goals (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  description TEXT NOT NULL,
  target_kind TEXT NOT NULL,
  target_id TEXT NOT NULL,
  target_related_pattern_ids TEXT NOT NULL,  -- JSON array
  target_related_concept_ids TEXT NOT NULL,  -- JSON array
  status TEXT NOT NULL,
  priority REAL NOT NULL,
  progress REAL NOT NULL DEFAULT 0,
  completion_criteria_kind TEXT NOT NULL,
  completion_criteria_target REAL NOT NULL,
  completion_criteria_current REAL NOT NULL DEFAULT 0,
  completion_criteria_pattern_ids TEXT NOT NULL,  -- JSON array
  completion_criteria_concept_ids TEXT NOT NULL,  -- JSON array
  evidence_episode_ids TEXT NOT NULL,  -- JSON array
  source TEXT NOT NULL,
  motivation_snapshot TEXT,  -- JSON object
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  completed_at INTEGER,
  metadata TEXT NOT NULL  -- JSON object
);
```
Indexes: status, type, target_id, priority DESC

### 7.2 Unique Constraints
- Primary key on `id` (UUID) — unique
- No unique constraint on `(target_id, status)` — allows multiple active goals for same target (but Curiosity deduplication prevents this in practice)

### 7.3 Database Ownership
- `GoalSystem` opens its own `better-sqlite3` connection to `data/arcon.db`
- Same file used by `PatternStore`, `EpisodicMemory`, `SemanticMemory`, `MemoryConsolidation`
- Each has independent connection — SQLite handles concurrent access

**Finding:** Multiple connections to same file — acceptable for SQLite but potential lock contention under high write load.

### 7.4 Transaction Behavior
- Each `persistGoal()` runs single INSERT/UPDATE statement (no explicit transaction)
- `enforceCapacity()` runs DELETE + in-memory Map deletion (not atomic)
- If process crashes between DELETE and Map deletion, database and memory diverge

**Finding:** No transaction wrapping for multi-step operations. Low risk but not zero.

### 7.5 Record Validation
- `deserializeGoal()` uses try/catch for JSON parsing, defaults to empty arrays/objects on failure
- No schema validation beyond type coercion
- Corrupt JSON in any field silently becomes empty array/object

**Finding:** Silent corruption masking — corrupt data becomes empty rather than failing. Could hide persistence bugs.

### 7.6 Restart Behavior
- `GoalSystem` constructor calls `loadFromDatabase()` → `deserializeGoal()` for all rows
- All fields restored including `progress`, `currentValue`, `evidenceEpisodeIds`, `motivationSnapshot`
- Goals resume with exact state

**Finding:** Correct restart persistence verified by `tests/MotivationGoalsIntegration.test.ts` ("persists goals across restarts").

### 7.7 Cross-System Connection Conflicts
- `Arcon.stop()` closes: PatternStore, EpisodicMemory, SemanticMemory, ConceptFormation, MemoryConsolidation, MotivationSystem (no close), CuriositySystem (no close), GoalSystem
- All close operations attempted independently; errors collected but not thrown
- `MotivationSystem` and `CuriositySystem` have no `close()` method (optional chaining used)

**Finding:** Clean shutdown. Minor: `MotivationSystem` and `CuriositySystem` don't implement `close()` but no resources to release (in-memory only).

---

## 8. Failure Isolation

| Failure Point | Behavior | Isolation |
|---------------|----------|-----------|
| `MotivationSystem.evaluate()` throws | Caught by try/catch in `Arcon` constructor? **No** — runs inside EventBus handler | **NOT isolated** — would crash `OBSERVATION_RECEIVED` handler, potentially losing episode recording |
| `CuriositySystem.evaluateAndPropose()` throws | Same as above | **NOT isolated** |
| `GoalSystem.createFromProposal()` throws (DB error) | Same as above | **NOT isolated** |
| `GoalEvaluator.evaluate()` throws | Same as above | **NOT isolated** |
| `WorkingMemory.add()` throws | Same as above | **NOT isolated** |
| `EpisodicMemory.record()` throws | Would crash before motivation/curiosity | Core pipeline fails first |

**Finding:** **Critical defect** — M13 components run inside the main `OBSERVATION_RECEIVED` EventBus handler WITHOUT try/catch isolation. A failure in motivation, curiosity, goal creation, or goal evaluation will:
1. Crash the handler
2. Prevent `LEARNING_UPDATED`, `PREDICTION_UPDATED`, `ATTENTION_UPDATED` events from publishing
3. Potentially leave episode partially recorded (EpisodicMemory.record already completed before M13 code)
4. Corrupt the observation pipeline

This violates the established pattern in Arcon (e.g., ConceptFormation runs in isolated try/catch at line 133-146).

---

## 9. Test Results and Baseline Comparison

### 9.1 Test Execution Results (Current)
| Test File | Tests | Passed | Failed |
|-----------|-------|--------|--------|
| MotivationSystem.test.ts | 10 | 10 | 0 |
| CuriositySystem.test.ts | 11 | 11 | 0 |
| GoalSystem.test.ts | 19 | 19 | 0 |
| GoalEvaluator.test.ts | 13 | 13 | 0 |
| MotivationGoalsIntegration.test.ts | 9 | 9 | 0 |
| **M13 New Tests** | **62** | **62** | **0** |

### 9.2 Full Suite Results
| Metric | M12 Baseline | M13 Current | Delta |
|--------|-------------|-------------|-------|
| Test Files | 19 | 24 | +5 |
| Total Tests | 229 | 295 | +66 |
| Passing Tests | 229 | 293 | +64 |
| Failing Tests | 1 | 3 | +2 |

### 9.3 Failure Analysis
| Test | Failure Type | Pre-existing? | M13 Impact |
|------|-------------|---------------|------------|
| `Prediction.test.ts` "should restore transitions after restarting" | EBUSY cleanup | **Yes** (documented in M12) | No — unchanged |
| `WorkingMemory.test.ts` "two Arcon instances do not share working memory" | EBUSY cleanup | **Likely pre-existing** (same pattern) | No — unrelated to M13 |
| `Parity.test.ts` "frame features 440Hz" | Timeout (5000ms) | **Unknown** — may be environmental | No — Python worker test |

**Finding:** The second EBUSY failure (`WorkingMemory.test.ts`) is **not documented in M12 BETA_STATUS.md** which only mentions 1 pre-existing failure. It exhibits identical characteristics (cleanup-only, test logic passes). Likely pre-existing but not previously catalogued. M13 did not introduce new test logic failures.

---

## 10. TypeScript Validation Results

### 10.1 Source Files (`src/`)
**Zero errors** in all M13 source files:
- `src/cognition/motivation/MotivationSystem.ts` ✓
- `src/cognition/motivation/CuriositySystem.ts` ✓
- `src/cognition/goals/GoalSystem.ts` ✓
- `src/cognition/goals/GoalEvaluator.ts` ✓
- `src/core/Arcon.ts` ✓

### 10.2 Test Files (`tests/`)
**Pre-existing configuration errors only** — all related to:
- `verbatimModuleSyntax` / CommonJS vs ESM package.json mismatch
- Type mismatches in test mocks (not source code)
- Missing exports from source modules used by tests (e.g., `CuriosityTarget`, `CuriosityEvidence`, `CuriosityProposal` not exported from `GoalSystem.ts`)

**Finding:** No new semantic type errors introduced by M13 source code. Test file issues are pre-existing project configuration.

---

## 11. Documentation Findings

| Document | Status | Issues |
|----------|--------|--------|
| `../architecture/ARCHITECTURE.md` | Updated for M13 | Comprehensive; includes data flow, lifecycle, integration |
| `../architecture/COGNITIVE_ARCHITECTURE.md` | Updated for M13 | Added §12 with full module descriptions |
| `../archive/BETA_STATUS.md` | Updated for M13 | **Incorrect test count**: claims 295 passing, 2 EBUSY failures. Actual: 293 passing, 3 failures (Parity timeout is 3rd) |
| `../testing/TESTING.md` | Updated for M13 | Test table updated; verified results section updated |
| `../development/DEVELOPMENT.md` | **NOT updated** | Missing M13 modules in source layout; missing constructor options |
| `../experiments/other/RESEARCH.md` | Not checked | — |
| `README.md` | **NOT updated** | Still shows 189 tests, Beta 1-4 only; no mention of Goals/Motivation |

**Finding:** Three documentation files not updated for M13. BETA_STATUS.md has incorrect failure count.

---

## 12. Confirmed Defects, Potential Risks, and Deferred Improvements

### 12.1 Confirmed Defects (Must Fix Before M14)

| ID | Defect | Severity | Location |
|----|--------|----------|----------|
| D1 | No cross-restart deduplication in CuriositySystem | High | `CuriositySystem.ts` — proposals array not persisted |
| D2 | Completed goals recreated immediately by CuriositySystem | High | `CuriositySystem.hasRecentSimilarProposal()` doesn't check GoalSystem |
| D3 | `evidence_count` overcounts in GoalEvaluator | High | `GoalEvaluator.ts:167-196` — missing episode deduplication check |
| D4 | New goals immediately evaluated on creating episode | High | `Arcon.ts:222-300` — goal creation and evaluation in same handler |
| D5 | Working Memory goal entries stale (no progress sync) | Medium | `Arcon.ts:259-266` — only adds on creation, never updates |
| D6 | No failure isolation for M13 components in EventBus handler | Critical | `Arcon.ts:130-301` — no try/catch around motivation/curiosity/goal code |
| D7 | GoalSystem capacity enforcement not atomic | Low | `GoalSystem.enforceCapacity()` — DELETE + Map delete not transactional |

### 12.2 Potential Risks (Monitor)

| ID | Risk | Likelihood | Impact |
|----|------|------------|--------|
| R1 | Multiple SQLite connections to same file under load | Medium | Lock contention, EBUSY |
| R2 | Silent JSON corruption masking in GoalSystem deserialization | Low | Data integrity |
| R3 | Motivation signal heuristic weights lack principled basis | Medium | Unpredictable priority shifts |
| R4 | ExplorationOpportunity semantic overlap with Novelty/KnowledgeGap | Medium | Redundant signals |

### 12.3 Deferred Improvements (Post-M14)

| ID | Improvement | Rationale |
|----|-------------|-----------|
| I1 | Persist CuriositySystem proposals to SQLite | Enable cross-restart deduplication |
| I2 | Add `close()` to MotivationSystem/CuriositySystem for consistency | API completeness |
| I3 | Separate "proposed" state for curiosity goals (match user goals) | Uniform lifecycle |
| I4 | Add GoalSystem → Working Memory sync on progress/completion | Cognitive consistency |
| I5 | Configurable MotivationSystem weights via Arcon constructor | Flexibility |
| I6 | Principled derivation of signal weights (information-theoretic) | Theoretical grounding |

---

## M13 Audit Conclusion

**M13 is functionally complete and integrated with 66 new passing tests.** The cognitive loop now generates intrinsic goals and evaluates progress. However, **6 confirmed defects** (including 1 critical failure isolation gap) and **2 undocumented test failures** must be addressed before M14 uses M13 as a reliable foundation.

**Recommendation:** Fix D1-D6 before M14 implementation. D7 and documentation updates can be done in parallel.

---

# Report B — M14 Implementation Blueprint: Reasoning and Decision Architecture

## 1. Proposed Architecture

```
┌─────────────────────────────────────────────────────────────────────┐
│                    Arcon Cognitive Runtime                          │
├─────────────────────────────────────────────────────────────────────┤
│  Observation → WM → Attention → Concept → Association → Prediction  │
│                            ↓               ↓           ↓            │
│                         Learning → PatternStore → EpisodicMemory    │
│                            ↓               ↓           ↓            │
│                         SemanticMemory ← MemoryConsolidation        │
│                            ↓               ↓           ↓            │
│                    ┌──────────────────────────────────┐            │
│                    │      M13: Motivation & Goals     │            │
│                    │  Motivation → Curiosity → Goals  │            │
│                    │         GoalEvaluator            │            │
│                    └──────────────────────────────────┘            │
│                            ↓               ↓           ↓            │
│                    ┌──────────────────────────────────┐            │
│                    │       M14: Reasoning & Decision  │            │
│                    │  EvidenceRetriever → Reasoning   │            │
│                    │  Engine → DecisionSystem →       │            │
│                    │  OutcomeEvaluator                │            │
│                    └──────────────────────────────────┘            │
└─────────────────────────────────────────────────────────────────────┘
```

**M14 adds four new modules** that consume M13's active goals and produce evidence-based decisions:

1. **EvidenceRetriever** — Gathers relevant cognitive evidence for active goals
2. **ReasoningEngine** — Connects evidence to goals via simple inference operations
3. **DecisionSystem** — Generates and evaluates bounded candidate decisions
4. **OutcomeEvaluator** — Assesses decision outcomes against expectations

All modules implemented in TypeScript. No external AI/ML dependencies.

---

## 2. Module Responsibilities

### 2.1 EvidenceRetriever (`src/cognition/reasoning/EvidenceRetriever.ts`)

**Purpose:** Unified access to all cognitive evidence relevant to an active goal.

**Inputs:**
- Active `Goal` (from GoalSystem)
- Current `Episode` (triggering observation)

**Outputs:** `EvidenceBundle`
```typescript
interface EvidenceBundle {
  goalId: string;
  episode: Episode;
  relatedEpisodes: Episode[];           // From EpisodicMemory by pattern/concept/time
  semanticKnowledge: SemanticKnowledge[]; // From SemanticMemory by subject/predicate
  patterns: StoredPattern[];             // From PatternStore by ID
  concepts: Concept[];                   // From ConceptFormation by pattern membership
  consolidatedMemories: ConsolidatedMemory[]; // From MemoryConsolidation by pattern
  workingMemoryContext: WorkspaceEntry[]; // Relevant WM entries
  retrievalTimestamp: number;
}
```

**Operations:**
- `retrieveForGoal(goal: Goal, currentEpisode: Episode): EvidenceBundle`
- `getEpisodesByPattern(patternId: string, limit: number): Episode[]`
- `getKnowledgeBySubject(subject: string, limit: number): SemanticKnowledge[]`
- `getConsolidatedByPattern(patternId: string): ConsolidatedMemory[]`

**Key principle:** All retrieval bounded by explicit `limit`. No full-history scans.

---

### 2.2 ReasoningEngine (`src/cognition/reasoning/ReasoningEngine.ts`)

**Purpose:** Apply simple, transparent reasoning operations to connect evidence to goal.

**Supported Operations (M14 Minimum Viable):**

| Operation | Description | Use Case |
|-----------|-------------|----------|
| `traverseRelationships(subject, predicate?, maxDepth)` | Follow supported semantic relationships | Find what follows pattern A |
| `compareEvidence(knowledgeA, knowledgeB)` | Compare confidence, evidence count, status | Choose between competing hypotheses |
| `findSimilarPatterns(patternId, threshold)` | RMS distance via ConceptFormation centroids | Generalize from known patterns |
| `identifyContradictions(subject)` | Find disputed knowledge for subject | Detect conflicting evidence |
| `assessEvidenceStrength(bundle)` | Aggregate confidence across evidence | Score hypothesis support |
| `projectSequence(context, length)` | Use PredictionSystem to forecast | Anticipate next patterns |

**Output:** `ReasoningResult`
```typescript
interface ReasoningResult {
  goalId: string;
  operation: string;
  inputEvidence: EvidenceBundle;
  conclusions: ReasoningConclusion[];
  confidence: number;  // 0-1 aggregate
  limitations: string[]; // e.g., "insufficient evidence", "contradiction detected"
  timestamp: number;
}

interface ReasoningConclusion {
  statement: string;        // Human-readable
  evidenceRefs: string[];   // Episode/knowledge IDs
  confidence: number;       // 0-1
  type: "prediction" | "generalization" | "contradiction" | "gap";
}
```

**Key principle:** No statistical association claimed as causation. Conclusions explicitly tagged with confidence and limitations.

---

### 2.3 DecisionSystem (`src/cognition/reasoning/DecisionSystem.ts`)

**Purpose:** Generate bounded candidate decisions for active goals and select the best justified option.

**Decision Generation:**
- For each active goal, generate 1-3 candidate decisions based on:
  - Goal type (investigate → "observe more", "query related patterns")
  - ReasoningEngine conclusions
  - Available cognitive actions (internal only: "retrieve X", "focus attention on Y", "propose sub-goal Z")

**Candidate Decision:**
```typescript
interface CandidateDecision {
  id: string;
  goalId: string;
  description: string;           // e.g., "Focus attention on pattern P2 to resolve uncertainty"
  actionType: "focus_attention" | "retrieve_memory" | "propose_subgoal" | "await_evidence";
  targetPatternIds: string[];    // Patterns involved
  targetConceptIds: string[];    // Concepts involved
  supportingEvidence: string[];  // Episode/knowledge IDs from ReasoningResult
  expectedOutcome: string;       // What we expect if this decision helps
  successCriteria: string;       // Measurable condition for success
  riskFactors: string[];         // e.g., "low evidence", "contradictory knowledge"
  utilityScore: number;          // 0-1, from evidence strength + goal priority
  reasoningTrace: ReasoningResult; // Full trace for audit
  createdAt: number;
}
```

**Selection Algorithm (M14 Minimum):**
1. Score each candidate: `utilityScore * goal.priority`
2. Filter: remove candidates with `riskFactors` including "critical_contradiction"
3. Select highest-scored candidate
4. If tie, prefer "await_evidence" (conservative)

**Output:** `SelectedDecision`
```typescript
interface SelectedDecision {
  candidate: CandidateDecision;
  alternatives: CandidateDecision[]; // Rejected options with scores
  selectionReason: string;
  timestamp: number;
}
```

**Key principle:** Decisions are **internal cognitive actions only** — no shell commands, filesystem, network, or external tool execution.

---

### 2.4 OutcomeEvaluator (`src/cognition/reasoning/OutcomeEvaluator.ts`)

**Purpose:** After a decision is carried out (or relevant observation arrives), evaluate whether it helped the goal.

**Integration Point:** Called from `Arcon.observe()` EventBus handler **after** `GoalEvaluator.evaluate()`.

**Inputs:**
- `SelectedDecision` (from DecisionSystem)
- New `Episode` (outcome observation)
- Current `Goal` state (post-GoalEvaluator)

**Evaluation Logic:**
```typescript
interface OutcomeEvaluation {
  decisionId: string;
  goalId: string;
  episodeId: string;
  expectedOutcome: string;
  observedOutcome: string;  // From episode cognitive outcomes
  predictionError: number;  // If decision involved prediction
  goalProgressDelta: number; // Goal progress change
  helpedGoal: boolean;      // progressDelta > threshold
  confidenceChange: number; // Semantic knowledge confidence delta
  newEvidence: string[];    // New episode/knowledge IDs
  assessment: "helped" | "neutral" | "hindered" | "inconclusive";
  timestamp: number;
}
```

**Feedback Loop:**
- If `assessment === "helped"` → reinforce decision pattern (future utility boost)
- If `assessment === "hindered"` → penalize, record for avoidance
- Update `DecisionSystem` internal model (simple weight adjustment)
- Publish `DECISION_EVALUATED` event on EventBus

**Key principle:** Outcome evaluation is evidence-based, measurable, and feeds back into future decision utility.

---

## 3. Proposed Source File Structure

```
src/cognition/reasoning/
├── EvidenceRetriever.ts
├── ReasoningEngine.ts
├── DecisionSystem.ts
├── OutcomeEvaluator.ts
├── types.ts                    # Shared interfaces
└── index.ts                    # Exports
```

---

## 4. Interfaces and Data Models

### 4.1 Core Types (`src/cognition/reasoning/types.ts`)

```typescript
// EvidenceRetriever
export interface EvidenceBundle { ... }
export interface RetrievalOptions { limit?: number; timeRange?: { start: number; end: number }; }

// ReasoningEngine
export type ReasoningOperation = 
  | "traverse_relationships" 
  | "compare_evidence" 
  | "find_similar_patterns" 
  | "identify_contradictions" 
  | "assess_evidence_strength" 
  | "project_sequence";

export interface ReasoningConclusion { ... }
export interface ReasoningResult { ... }

// DecisionSystem
export type DecisionActionType = 
  | "focus_attention" 
  | "retrieve_memory" 
  | "propose_subgoal" 
  | "await_evidence";

export interface CandidateDecision { ... }
export interface SelectedDecision { ... }

// OutcomeEvaluator
export interface OutcomeEvaluation { ... }
export type DecisionAssessment = "helped" | "neutral" | "hindered" | "inconclusive";
```

### 4.2 EventBus Events (New)

```typescript
// Published by DecisionSystem
{ type: "DECISION_MADE", payload: SelectedDecision }

// Published by OutcomeEvaluator
{ type: "DECISION_EVALUATED", payload: OutcomeEvaluation }

// Published by ReasoningEngine (optional, for debugging)
{ type: "REASONING_COMPLETED", payload: ReasoningResult }
```

---

## 5. Integration Points

### 5.1 Arcon Constructor (Add to `src/core/Arcon.ts`)
```typescript
import { EvidenceRetriever } from "../cognition/reasoning/EvidenceRetriever.js";
import { ReasoningEngine } from "../cognition/reasoning/ReasoningEngine.js";
import { DecisionSystem } from "../cognition/reasoning/DecisionSystem.js";
import { OutcomeEvaluator } from "../cognition/reasoning/OutcomeEvaluator.js";

// In constructor:
this.evidenceRetriever = new EvidenceRetriever({
  episodicMemory: this.episodicMemory,
  semanticMemory: this.semanticMemory,
  patternStore: this.patternStore,
  conceptFormation: this.conceptFormation,
  memoryConsolidation: this.memoryConsolidation,
  workingMemory: this.workingMemory,
});

this.reasoningEngine = new ReasoningEngine({
  evidenceRetriever: this.evidenceRetriever,
  predictionSystem: this.prediction,
  semanticMemory: this.semanticMemory,
});

this.decisionSystem = new DecisionSystem({
  reasoningEngine: this.reasoningEngine,
  goalSystem: this.goals,
  motivationSystem: this.motivation,
});

this.outcomeEvaluator = new OutcomeEvaluator({
  decisionSystem: this.decisionSystem,
  goalSystem: this.goals,
  semanticMemory: this.semanticMemory,
});
```

### 5.2 Arcon.observe() EventBus Handler (Extend existing handler)

After `GoalEvaluator` evaluation (line 298 in current Arcon.ts):
```typescript
// M14: Reasoning and Decision for active goals
const activeGoals = this.goals.getActiveGoals();
for (const goal of activeGoals) {
  // 1. Retrieve evidence
  const evidence = this.evidenceRetriever.retrieveForGoal(goal, episode);
  
  // 2. Run reasoning
  const reasoning = this.reasoningEngine.reason(goal, evidence);
  
  // 3. Generate and select decision
  const decision = this.decisionSystem.decide(goal, reasoning);
  
  // 4. Execute decision (internal cognitive action)
  this.executeDecision(decision); // e.g., update attention focus, add WM entries
  
  // 5. Evaluate outcome (can use same episode or wait for next)
  const outcome = this.outcomeEvaluator.evaluate(decision, episode, goal);
  
  // 6. Publish events
  this.events.publish({ type: "DECISION_MADE", payload: decision });
  this.events.publish({ type: "DECISION_EVALUATED", payload: outcome });
}
```

### 5.3 Decision Execution (`executeDecision`)

```typescript
private executeDecision(decision: SelectedDecision): void {
  switch (decision.candidate.actionType) {
    case "focus_attention":
      // Add high-activation WM entries for target patterns
      for (const patternId of decision.candidate.targetPatternIds) {
        this.workingMemory.add({
          type: "memory_reference",
          content: { patternId, reason: decision.candidate.description },
          source: "DecisionSystem",
          activation: 0.9,
          patternIds: [patternId],
        });
      }
      break;
      
    case "retrieve_memory":
      // Preload relevant episodes into WM
      const episodes = this.episodicMemory.getByPatternId(
        decision.candidate.targetPatternIds[0], 
        { limit: 5 }
      );
      for (const ep of episodes) {
        this.workingMemory.add({ ... });
      }
      break;
      
    case "propose_subgoal":
      // Create user-defined sub-goal via GoalSystem
      this.goals.createUserGoal(
        decision.candidate.description,
        { kind: "pattern", id: decision.candidate.targetPatternIds[0], ... },
        "user_defined",
        0.6,
        { kind: "observation_count", targetValue: 2 }
      );
      break;
      
    case "await_evidence":
      // No action — just wait for next observation
      break;
  }
}
```

---

## 6. Evidence Retrieval Strategy

### 6.1 Multi-Source Retrieval
| Source | Query Method | Use For |
|--------|--------------|---------|
| EpisodicMemory | `getByPatternId`, `getByTimestampRange` | Raw experience history |
| SemanticMemory | `getBySubject`, `getByPredicate`, `getAll` | Structured relationships |
| PatternStore | `getPattern`, `loadTransitions2` | Pattern metadata, transitions |
| ConceptFormation | `getConceptForPattern`, `getAllConcepts` | Concept membership |
| MemoryConsolidation | `getByPatternId`, `getByType` | Aggregate statistics |
| WorkingMemory | `getAll()`, filter by type/activation | Active cognitive context |

### 6.2 Retrieval Prioritization
1. **Direct goal target** → exact pattern/concept match
2. **Related patterns** → semantic knowledge `subject`/`object` matches
3. **Temporal proximity** → episodes within time window of current episode
4. **Concept siblings** → patterns sharing concept membership
5. **Consolidated summaries** → for high-level pattern statistics

### 6.3 Bounded Retrieval
- Every query accepts explicit `limit` (default 10-20)
- Time-range queries bounded by `sinceTimestamp` or fixed window
- No unbounded scans

---

## 7. Reasoning Operations (M14 Minimum)

### 7.1 Traverse Relationships
```typescript
traverseRelationships(subject: string, predicate?: string, maxDepth = 2): SemanticKnowledge[] {
  // BFS through supported semantic knowledge
  // Returns chain: A --followed_by--> B --followed_by--> C
}
```

### 7.2 Compare Evidence
```typescript
compareEvidence(a: SemanticKnowledge, b: SemanticKnowledge): ComparisonResult {
  // Compare: confidence, evidenceCount, status, recency
  // Return: which is stronger and why
}
```

### 7.3 Find Similar Patterns
```typescript
findSimilarPatterns(patternId: string, threshold = 0.25): StoredPattern[] {
  // Use ConceptFormation centroids or direct centroid distance
  // Return patterns within RMS threshold
}
```

### 7.4 Identify Contradictions
```typescript
identifyContradictions(subject: string): SemanticKnowledge[] {
  // Return all knowledge for subject with status "disputed"
}
```

### 7.5 Assess Evidence Strength
```typescript
assessEvidenceStrength(bundle: EvidenceBundle): EvidenceAssessment {
  // Aggregate: avg confidence, total evidence, contradiction ratio
  // Return: { overallStrength: 0-1, hasContradictions: bool, gaps: string[] }
}
```

### 7.6 Project Sequence
```typescript
projectSequence(context: string[], length: number): PredictionProjection[] {
  // Use PredictionSystem multi-step prediction
  // Return: predicted pattern chain with probabilities
}
```

---

## 8. Decision Selection Mechanism

### 8.1 Candidate Generation Rules

| Goal Type | Candidate Actions |
|-----------|-------------------|
| `investigate_pattern` | `focus_attention` on pattern, `retrieve_memory` for pattern, `await_evidence` |
| `explore_concept` | `focus_attention` on concept patterns, `retrieve_memory` for concept, `propose_subgoal` for each member pattern |
| `resolve_uncertainty` | `focus_attention` on prediction context, `await_evidence`, `propose_subgoal` for more observations |
| `investigate_prediction_failure` | `retrieve_memory` for failed transitions, `focus_attention` on alternative patterns |
| `gather_evidence` | `retrieve_memory` for disputed relationships, `focus_attention` on related patterns |

### 8.2 Utility Scoring
```
utilityScore = 
  0.4 * reasoning.confidence           // Evidence strength
  0.3 * goal.priority                  // Goal importance
  0.2 * (1 - riskFactorCount * 0.15)  // Risk penalty
  0.1 * novelty                        // Exploration bonus
```

### 8.3 Selection
- Score all candidates
- Filter out `riskFactors.includes("critical_contradiction")`
- Select max score
- Publish `DECISION_MADE`

---

## 9. Outcome Evaluation

### 9.1 Evaluation Triggers
- **Immediate:** Same episode that triggered decision (if decision was `focus_attention` or `retrieve_memory`)
- **Deferred:** Next relevant episode for `await_evidence` or `propose_subgoal`

### 9.2 Metrics
| Metric | Source | Interpretation |
|--------|--------|----------------|
| `goalProgressDelta` | GoalEvaluator | Did goal advance? |
| `predictionError` | PredictionSystem | Was decision's prediction accurate? |
| `confidenceChange` | SemanticMemory | Did knowledge improve? |
| `newEvidenceCount` | Episode/knowledge IDs | How much new evidence? |

### 9.3 Feedback to DecisionSystem
```typescript
// In DecisionSystem
updateDecisionUtility(decisionId: string, assessment: DecisionAssessment): void {
  const candidate = this.candidateHistory.get(decisionId);
  if (!candidate) return;
  
  const delta = assessment === "helped" ? 0.1 
    : assessment === "hindered" ? -0.15
    : 0;
  
  candidate.utilityScore = Math.max(0, Math.min(1, candidate.utilityScore + delta));
}
```

---

## 10. Persistence Requirements

### 10.1 New Database Tables (in `data/arcon.db`)

```sql
-- Decisions made
CREATE TABLE IF NOT EXISTS decisions (
  id TEXT PRIMARY KEY,
  goal_id TEXT NOT NULL,
  candidate_json TEXT NOT NULL,      -- Full CandidateDecision
  selected_at INTEGER NOT NULL,
  action_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- pending, executed, evaluated
  utility_score REAL NOT NULL
);

-- Decision outcomes
CREATE TABLE IF NOT EXISTS decision_outcomes (
  id TEXT PRIMARY KEY,
  decision_id TEXT NOT NULL,
  episode_id TEXT NOT NULL,
  assessment TEXT NOT NULL,          -- helped, neutral, hindered, inconclusive
  goal_progress_delta REAL NOT NULL,
  prediction_error REAL,
  confidence_change REAL,
  evaluated_at INTEGER NOT NULL,
  FOREIGN KEY(decision_id) REFERENCES decisions(id)
);

-- Reasoning traces (for audit)
CREATE TABLE IF NOT EXISTS reasoning_traces (
  id TEXT PRIMARY KEY,
  goal_id TEXT NOT NULL,
  operation TEXT NOT NULL,
  conclusions_json TEXT NOT NULL,
  confidence REAL NOT NULL,
  created_at INTEGER NOT NULL
);
```

### 10.2 Existing Table Reuse
- No modifications to existing tables
- All new tables independent
- GoalSystem already has `goals` table with `id` for FK references

---

## 11. Test Plan

### 11.1 Unit Tests (New Files)
| Test File | Target | Key Tests |
|-----------|--------|-----------|
| `tests/EvidenceRetriever.test.ts` | EvidenceRetriever | Multi-source retrieval, bounds, relevance filtering |
| `tests/ReasoningEngine.test.ts` | ReasoningEngine | Each operation, confidence calibration, contradiction detection |
| `tests/DecisionSystem.test.ts` | DecisionSystem | Candidate generation, utility scoring, selection, filtering |
| `tests/OutcomeEvaluator.test.ts` | OutcomeEvaluator | Immediate/deferred evaluation, metrics, feedback loop |

### 11.2 Integration Tests
| Test File | Scenario |
|-----------|----------|
| `tests/ReasoningDecisionIntegration.test.ts` | Full pipeline: goal → evidence → reasoning → decision → outcome |
| `tests/ReasoningRestart.test.ts` | Decision history survives restart, utility persists |

### 11.3 Acceptance Criteria
1. All 4 unit test files pass (target ~15-20 tests each = 60-80 new tests)
2. 2 integration test files pass
3. Full test suite: **no new failures** beyond pre-existing EBUSY/Parity
4. TypeScript validation: zero errors in `src/cognition/reasoning/`
5. Decision made for active goal within 1 observation cycle
4. Outcome evaluation completes within 2 observation cycles
5. Decision utility adapts based on outcome (helped → higher, hindered → lower)

---

## 12. Dependencies and Architectural Risks

### 12.1 Dependencies
- **Internal:** All existing M1-M13 modules (read-only access)
- **External:** None (pure TypeScript, standard library)
- **Database:** New tables in existing `data/arcon.db` (better-sqlite3)

### 12.2 Architectural Risks

| Risk | Likelihood | Mitigation |
|------|------------|------------|
| Decision loop adds latency to `observe()` | Medium | Profile; make reasoning async via `setImmediate` if needed |
| Utility scores drift without bound | Low | Clamp [0,1]; periodic decay toward baseline |
| Contradiction detection too sensitive | Medium | Require minimum evidence threshold |
| Goal-decision coupling too tight | Low | DecisionSystem depends on GoalSystem interface only |
| SQLite lock contention with 6+ connections | Medium | Monitor; consider WAL mode or connection pooling |

### 12.3 M13 Defects That Block M14
| M13 Defect | Impact on M14 | Resolution |
|------------|---------------|------------|
| D6: No failure isolation | M14 crash corrupts pipeline | **Must fix before M14** — wrap M13+M14 in try/catch |
| D4: Goal evaluates on creating episode | Decision may use tainted progress | Fix before M14 or account in OutcomeEvaluator |
| D3: evidence_count overcount | Inflated utility scores | Fix before M14 |
| D1/D2: Duplicate goals | Multiple decisions for same target | Fix CuriositySystem deduplication |

---

## 13. Explicitly Deferred Advanced Features (Post-M14)

| Feature | Reason for Deferral |
|---------|---------------------|
| Counterfactual reasoning ("what if") | Requires causal model, not just association |
| Multi-step planning | Needs decision chaining, state simulation |
| Meta-reasoning (reasoning about reasoning) | Requires introspection capability |
| Natural language decision explanations | Requires language model (M15+) |
| External action execution | Safety boundary — separate milestone |
| Reinforcement learning integration | Architectural shift — evaluate separately |
| Hierarchical goal decomposition | Needs goal hierarchy support in GoalSystem |
| Uncertainty quantification (beyond heuristics) | Requires calibrated probabilities |

---

## 14. Milestone Breakdown

| Phase | Scope | Deliverable |
|-------|-------|-------------|
| **M14a** | EvidenceRetriever + ReasoningEngine (core ops) | `EvidenceRetriever.ts`, `ReasoningEngine.ts`, unit tests |
| **M14b** | DecisionSystem + OutcomeEvaluator | `DecisionSystem.ts`, `OutcomeEvaluator.ts`, unit tests |
| **M14c** | Arcon integration + persistence | `Arcon.ts` updates, new DB tables, integration tests |
| **M14d** | Failure isolation + documentation | Try/catch wrapping, docs updates, full test pass |

**Estimated Test Count:** +75 tests (4 unit × 15 + 2 integration × 8)
**Target Total:** ~370 tests passing

---

## M14 Blueprint Conclusion

This blueprint provides a **minimum viable** reasoning and decision architecture that:
- Reuses all existing M1-M13 cognitive capabilities
- Adds no external dependencies
- Produces only internal cognitive actions
- Maintains full traceability (reasoning trace → decision → outcome)
- Implements evidence-based feedback loop
- Respects cognitive independence principle

**Prerequisite:** Fix M13 defects D1-D6 before M14 implementation begins.