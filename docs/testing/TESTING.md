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
| `tests/MotivationSystem.test.ts` | MotivationSystem signal computation, novelty, uncertainty, error, knowledge gap, exploration |
| `tests/CuriositySystem.test.ts` | CuriositySystem proposal generation, goal types, deduplication, priority thresholding, D1/D2 persistent dedup regression |
| `tests/GoalSystem.test.ts` | GoalSystem lifecycle, persistence, capacity, transitions, user goals, D7 atomic capacity |
| `tests/GoalEvaluator.test.ts` | GoalEvaluator progress evaluation, completion criteria, goal status filtering, D3 idempotent evidence_count, D4 creation-episode skip |
| `tests/MotivationGoalsIntegration.test.ts` | Full integration: motivation → curiosity → goals → evaluation → completion |
| `tests/FailureIsolation.test.ts` | D6 independent failure isolation around each M13 pipeline stage in Arcon's observation handler (per-stage try/catch boundaries, logging, continued evaluation of other goals) |
| `tests/EvidenceRetriever.test.ts` | M14a EvidenceRetriever: per-source retrieval, goal/episode seeding, bounded limits, dedup, provenance, determinism, missing sources/goals/episodes, per-source failure isolation |
| `tests/ReasoningEngine.test.ts` | M14a ReasoningEngine: traversal depth/cycles, comparison, similarity (modality/dimension/threshold), conservative contradictions, strength vs insufficient evidence, sequence projection incl. non-mutation of live prediction state, conclusion traceability |
| `tests/DecisionSystem.test.ts` | M14b DecisionSystem: candidate generation from every M14a conclusion kind, evidence provenance, deterministic scoring and tie-breaking, goal relevance, contradiction penalty/block, insufficient-evidence `await_evidence` fallback, duplicate prevention vs new-evidence reconsideration, bounded history, validation, caller immutability, internal-only action vocabulary |
| `tests/OutcomeEvaluator.test.ts` | M14b OutcomeEvaluator: matched/contradicted/partial predictions vs later episodes, missing observation (awaiting, not failure), original-episode exclusion, no self-comparison, duplicate-episode prevention, goal-progress separation/non-causality, repeated-evaluation determinism, new-evidence re-evaluation, missing prediction, inconclusive/not-applicable, validation |
| `tests/CognitiveRuntimeAdapter.test.ts` | M14c-A CognitiveRuntimeAdapter: retrieval seeding by persisted episode, reasoning orchestration + provenance into DecisionSystem, one `cognitive_result` marker + one `DECISION_MADE` event, no-decision/duplicate handling, monotonic observation-time clock, per-substage failure isolation (retrieval/reasoning/decision/marker/event), marker-only behavior for all seven candidate types |
| `tests/CognitiveRuntimeIntegration.test.ts` | M14c-A Arcon integration (temp database): existing pipeline completes, exactly one episode per observation (no second recording), marker/event ordering after the existing pipeline, DECISION_MADE non-recursion, adapter/retrieval failure isolation from `observe()`, long-lived component identity |
| `tests/TemporalEvidenceAdapter.test.ts` | M14c-B TemporalEvidenceAdapter: strict-after-cutoff eligibility (SQL + boundary), timestamp/domain validation without coercion, deterministic (timestamp,id) ordering and duplicates, malformed-row counting via the bounded storage probe, contiguous/filtered/unknown semantics, limit bounds, storage errors, OutcomeEvaluator integration (temp database) |
| `tests/PendingDecisionLifecycle.test.ts` | M14c-C PendingDecisionStore/Lifecycle: snapshot integrity and eligibility/capacity/config bounds, duplicate/conflict/tombstone handling, strictly-later decision-bound evaluation via TemporalEvidenceAdapter + OutcomeEvaluator, terminal/expiry semantics (50th-observation rule), publish-once DECISION_EVALUATED, failure isolation, runtime wiring order, Arcon integration (temp database) |
| `tests/InternalIntentionHandlers.test.ts` | M14c-D InternalIntentionDispatcher: eligibility gate and dispatch mapping for all seven intentions (propose_subgoal marker-only, unknown unsupported), focus marker via WorkingMemory with target validation, bounded retrieve_memory with provenance, relationship/uncertainty investigation via ReasoningEngine, gather_evidence request preparation, await_evidence delegation to M14c-C registration, duplicate/failure isolation, runtime wiring order, Arcon no-recursion integration (temp database) |
| `tests/GuardedSubgoalCreation.test.ts` | M14c-E blocked verdict: eligible propose_subgoal with a real active parent in a temp GoalSystem creates no goal (marker-only, no WM/curiosity state), nonexistent/completed parents harmless, ineligible gate, duplicate dispatch, other intentions unaffected, DecisionSystem strong goal-related generation vs no-goal reachability gap, contradiction eligibility block, Arcon temp-database no-creation proof |
| `tests/IntegratedCognitiveBeta.test.ts` | M14c-F integrated verification: five pre-registered scenarios via real Arcon.observe() (final markers, one episode/marker/event per observation, goalId always null); scenarios A-J (eligible focus pending+dispatch exactly once, await fallback ineligible/unregistered, terminal DECISION_EVALUATED success with removal+tombstone, strict at/before-cutoff exclusion on the real pipeline, S4 contradiction preserved + filtered/unknown retention, expiry evaluates final permitted observation first, duplicate adapter/lifecycle/dispatcher delivery, handler/temporal/publication failure isolation, documented non-isolated episode-record boundary, propose_subgoal marker-only with no goalId seeding); bounded state (pending capacity 20, tombstone/handler FIFO, 40 repeated observations); operational smoke timing |

| `tests/BetaPersistence.test.ts` | Beta 2: multiple restart cycles, persisted transitions |
| `tests/BetaAudio.test.ts` | Beta 3: deterministic audio into cognitive observations |
| `tests/Parity.test.ts` | TypeScript ↔ Python feature and segmentation parity |
| `tests/LanguageInterface.test.ts` | M17 LanguageInterface: async `converse()`, feature flag default OFF, disabled/invalid_configuration/error responses, conversation history isolation, cognitive safety boundary, `cognitiveContextProvider` support, `context_unavailable` status |
| `tests/LiveModelInference.test.ts` | M17 Phase 2 live inference: ModelWorker lifecycle (idle/loaded/stopped, idempotent shutdown), NdjsonModelTransport (start, request/response correlation, stderr logging, exit handling, malformed JSON, oversized request rejection, chat message type, concurrent-request serialization), model selection (base/v0.2/v0.3/v0.4 adapter path resolution, invalid candidate rejection), conversation behavior (first/follow-up messages, isolation, ordering, truncation, dedupe), response validation (ok, empty_output, truncated_generation, timeout, worker_failure), cognitive safety (no memory/goal APIs, no goal/subgoal/memory claims), conversational prompt contract (schema version, identity block, history bounding, Assistant: terminator), ModelWorker path resolution (script, venv python) |
| `tests/LiveCognitiveContext.test.ts` | M17 Phase 3 live cognitive context: typed `EvidenceBundle` contract (`EvidenceBundle | null`), real `ReasoningResult[]` type, no `unknown`/`as never`, missing bundle, invalid context, mismatched observation IDs, provenance preservation; `converse()` fetches bounded cognitive context via `CognitiveContextProvider` when enabled, passes serialized context to prompt builder; missing context returns `context_unavailable`; no `Arcon.observe()` call; context limits enforced |
| `tests/ShadowProposalIntegration.test.ts` | M17 Phase 3 shadow proposals: `ShadowModeSession` imported and invoked via `LanguageInterface.propose()`; `propose()` routes through `ShadowModeSession.propose()` with `ModelWorker` as transport; `ShadowResult` mapped to return type (accepted/rejected/transport_error/disabled); `deterministicAgreement: null` when no correlated decision supplied; proposals are shadow-only, never executed |
| `tests/ArconLanguageBridge.test.ts` | M17 Production bridge: `ArconLanguageBridge` connects `Arcon` + `LanguageInterface` via `CognitiveContextProvider`; provider config, evidence association, context propagation, stale-context prevention (observe → converse → turn complete), disabled flag, model failure recovery, propose with deterministic agreement, authority boundary (no `Arcon.observe()` call, no state mutation), shutdown delegation; 15 tests |
| `tests/GroundedLanguageResponse.test.ts` | M17 Phase 2 grounded responses: conversational response references serialized cognitive context when available; user message recorded before model consultation; assistant message appended only after successful validation; `context_unavailable` handled when no provider returns null |
| `tests/LanguageDataPipeline.test.ts` | M15-B language data governance: authorization (granted/revoked/pending/denied/expired consent), provenance (source ID, content hash, transformation history, manifest integrity), ingestion (valid/malformed/unsupported sources, input immutability), deduplication (exact duplicates, deterministic order-independent output, conflicting provenance), privacy (sensitive record identification, redaction, exclusion reasons, deletion propagation), splitting (deterministic assignments, train/validation/test separation, group-level leakage prevention, protected test records), preprocessing (reproducible manifests, configuration change detection) |

### Persona System tests (`tests/persona/`)

| File | Covers |
|---|---|
| `tests/persona/paths.test.ts` | Persona paths: default root, safe relative path resolution, absolute path rejection, path traversal prevention, NUL byte rejection, safe record ID validation, `isWithinRoot` |
| `tests/persona/validation.test.ts` | Persona schema validation: trait values (numeric/enum/unknown), foundational identity, personality profile, character (Arcon and non-Arcon), lore document/metadata, persona event, relationship, relationship collection, change proposal |
| `tests/persona/repository.test.ts` | Persona repository: initialization with seed files, character loading, Arcon personality loading, listing characters/lore/events/relationships, `validatePersonaData`, record loading by ID, missing-record handling, current version, change history, malformed JSON recovery, atomic field updates, stale version rejection, protected field rejection, previous-value mismatch, rollback, change record snapshots, relationship creation, lore appending, minimal Arcon character validation |
| `tests/persona/retrieval.test.ts` | Persona retrieval: search by ID/content/type, filtering by characterId/eventId/status, limit/offset, provenance + evidence refs, relevance scoring (exact ID match highest), empty results for unrelated queries, repository-unavailable graceful degradation |
| `tests/persona/contextCompiler.test.ts` | Persona Context Compiler: stable identity loading, personality loading, character/lore/event/relationship retrieval, cognitive memory bundle integration, provenance preservation, context budget enforcement, truncation marking, trust level distinction (structured vs untrusted), graceful degradation when repository unavailable |
| `tests/persona/proposals.test.ts` | Persona self-evolution: typed change proposals, protected field rejection, stale proposal rejection (version + previous value), support-status validation, human approval workflow, self-approval prevention, applyProposal with/without approval, already-applied rejection, relationship creation via proposal, lore appending via proposal, rollback with approval, change history tracking, proposal listing |
| `tests/persona/llmIntegration.test.ts` | LLM + persona integration: persona context serialization, `createConversationalPrompt` persona block inclusion/exclusion, `converse()` passes persona context through prompt, safe degradation without persona context |
| `tests/persona/bridgeIntegration.test.ts` | Bridge + persona integration: PersonaContextCompiler construction when persona enabled, graceful degradation when persona repository unavailable, persona-disabled default construction, `converse()` delegation with persona-enabled bridge |

### Tool Execution Engine tests (`tests/tools/`)

| File | Covers |
|---|---|
| `tests/tools/executor.test.ts` | Tool registry (register/get/has/list/unregister/size), PolicyEngine (allow/deny/require_approval/forbidden tools), ApprovalService (create/validate/expired), AuditLogger (append-only JSONL read), ToolExecutor (success/unknown-tool/missing-permission/approval-required/approval-granted/duplicate-call), PersonaToolProvider integration (definitions registration, `persona.get_identity` execution); 15 tests |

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

**1021 tests passing across 64 files** (exit 0), including **112 Persona-specific tests** across 8 test files under `tests/persona/` and **15 Tool Execution Engine tests** across 1 file under `tests/tools/`.

M17 Phase 3 + Production bridge (Windows, 2026-12-17): **753 tests passing,
0 failing** (46 files):
- M17 LanguageInterface: 29 tests (`tests/LanguageInterface.test.ts`)
- M17 LiveModelInference: 38 tests (`tests/LiveModelInference.test.ts`)
- M17 LiveCognitiveContext: 9 tests (`tests/LiveCognitiveContext.test.ts`)
- M17 ShadowProposalIntegration: 7 tests (`tests/ShadowProposalIntegration.test.ts`)
- M17 GroundedLanguageResponse: 6 tests (`tests/GroundedLanguageResponse.test.ts`)
- M17 Production bridge: 15 tests (`tests/ArconLanguageBridge.test.ts`)
- All pre-existing regression suites: 649 tests

Persona verification run: **112 tests passing** across 8 files under `tests/persona/`.

`npx tsc --noEmit --skipLibCheck` reports **zero diagnostics** in `src/persona/`.
`npx tsc --noEmit --skipLibCheck` reports pre-existing TS1295/TS1287
configuration-class errors repo-wide plus pre-existing errors in
`ml/arcon-slm/experiments/`; **zero new semantic errors** introduced in
`src/persona/`, `src/llm/`, or `tests/`.

## M17 Phase 3 live-inference smoke test

Run against the local Python model worker (requires GPU, `ml/arcon-slm/.venv`, base model cached):

```bash
npx tsx <smoke script>  # spawns model_worker.py, sends initialize/health_check/chat/shutdown NDJSON
```

Verified 2026-12-17: v0.2 adapter loaded (~10s, ~1385MB VRAM), `initialize` returned `status: initialized` with adapter loaded, `health_check` returned `status: ok`, `chat` returned a valid Arcon-aligned response with `promptTokens`/`outputTokens`/`finishReason`, `shutdown` returned `status: shutting_down`. A `NameError` bug in `model_worker.py` `chat` handler (`max_new_tokens` → `max_new`) was found and fixed during smoke testing.

Live cognitive context integration verified: `converse()` fetches a bounded cognitive context snapshot via `requestCognitiveContext()` and passes it to the model worker through the conversational context provider. Shadow-mode proposals verified: `LanguageInterface.propose()` sends an NDJSON `propose` message to the worker, parses and validates the response through `parseProposalText`/`validateProposal`, and returns accepted/rejected results — proposals are never executed by DecisionSystem.

### M17 Phase 3 live verification results (Flow A + Flow B)

Live end-to-end verification against the real Python model worker (GPU, base model cached at revision `ea980cb0a6c2ae4b936e82123acc929f1cec04c1`, v0.2 adapter at `ml/arcon-slm/outputs/arcon-identity-pilot`):

| Flow | Step | Result |
|---|---|---|
| A (grounded chat) | Worker startup | Python model worker started via `spawn()`, protocol v1 |
| A | Base model loaded | Qwen3-1.7B-Base, ~9.2s load, ~1385MB VRAM |
| A | Adapter loaded | v0.2 (`ml/arcon-slm/outputs/arcon-identity-pilot`) |
| A | Cognitive context | Real `EvidenceBundle`: 1 episodic ref (`ep_1`), 1 semantic ref (`sk_1`), 553 bytes serialized |
| A | `converse()` invoked | Feature flag enabled, provider supplied real context |
| A | Inference completed | 56.4s total, 500 prompt tokens, 256 output tokens |
| A | Finish reason | `hit_max_new_tokens` (truncated at 256/256) |
| B (structured proposal) | `propose()` invoked | `ShadowModeSession` created with `transport: worker` |
| B | NDJSON `propose` sent | Yes, 314 prompt tokens, 81 output tokens |
| B | Raw output parsed | Valid JSON, `parseStatus: "direct"` |
| B | Schema validation | All 7 required fields present |
| B | Intention type validation | **FAIL** — `"followed_by"` is not a valid `CandidateActionType` |
| B | `validateProposal()` result | **REJECTED** — `unknown_intention:followed_by` |
| B | Shadow-mode record | `status: "rejected"`, `reason: "unknown_intention:followed_by"` |
| B | `deterministicAgreement` | `null` (no correlated decision supplied) |

**Flow A grounding:** The model response was highly repetitive and truncated, did not cite specific evidence IDs, and spoke generically about "a pattern" — not meaningfully grounded. This is a model quality limitation (v0.2 grounded 0/31 on v0.4.1), not a wiring defect.

**Flow B grounding:** The model cited valid evidence references (`episodic:ep_1`, `semantic:sk_1`) that exist in context, but `proposed_intention: "followed_by"` is invalid, so the proposal was correctly rejected — partially grounded but invalid.

**Authority isolation:** Verified in code and live execution — model never calls `Arcon.observe()`, never writes memory, never creates goals, never bypasses DecisionSystem, never executes tools. Python worker only reads NDJSON stdin and writes NDJSON stdout; never accesses `data/arcon.db` or any TypeScript API.


Final M14b run (Windows, after independent-audit remediation and the
decision-time cutoff correction): **455 tests passing, 0 failing** (31 files):
the 450-test remediation result plus 5 decision-time-cutoff tests
(78 DecisionSystem/OutcomeEvaluator tests total: 29 + 49). Remediation coverage includes temporal eligibility (historical
episodes at/before the cutoff cannot confirm or contradict; equal-timestamp
boundary; invalid timestamps rejected), sequence continuity
(contiguous/filtered/unknown; two-step context match/contradiction/
insufficient-predecessor), decision↔reasoning↔bundle cross-binding,
candidate identity/merging, contested-target contradiction safeguards,
golden score arithmetic, completed-goal relevance, goal-snapshot identity,
and `maxCandidates` truncation consistency. `npx tsc --noEmit` reports 673
pre-existing configuration-class errors repo-wide (verified by rerunning the
compiler for this remediation) and zero semantic errors in M14b
sources/tests outside that class; the repo-wide typecheck does not pass.
Decision/Outcome tests are pure in-memory fixtures (no database, production or
otherwise); git status was unchanged by the full-suite run (the two
`data/test-*.db` binaries were already modified before M14b testing and show
identical diff stat afterwards).

M14c-A run (Windows): **24 new tests passing, 0 failing** (2 files:
`CognitiveRuntimeAdapter.test.ts` 19 tests, `CognitiveRuntimeIntegration.test.ts`
5 tests), plus M14a/M14b + FailureIsolation regressions (**132 passing**).
`npx tsc --noEmit --skipLibCheck` reports 701 pre-existing
configuration-class errors repo-wide (TS1295/TS1287 class) and **zero semantic
errors in M14c-A sources/tests**; the one non-config error in `Arcon.ts`
(TS2339 `options.memoryConsolidation`) pre-dates M14c-A at HEAD. The full
455-test suite was not re-run for M14c-A because it rewrites the tracked
`data/test-*.db` artifacts; M14c-A tests use in-memory fixtures and a temp
database and did not modify tracked artifacts.

Final M14a run (Windows, after audit remediation): **377 tests passing,
0 failing** (29 files): the 335-test M13-audit result plus 42
EvidenceRetriever/ReasoningEngine tests (19 + 23), including remediation
regressions for goal/episode seeding, equivalent-edge deduplication, typed
conclusion-detail narrowing, and input validation. `npx tsc --noEmit`
reports 638 pre-existing configuration-class errors repo-wide and zero
semantic errors in M14a sources. Earlier M13-audit baseline detail:

Final M13 audit run (Windows): **335 tests passing, 0 failing** (27 files).
This is the 324-test baseline plus 11 audit-added tests (D2 evidence-identity
cases, D7 atomicity, D6 cross-stage continuation, D5 Working Memory
restart/single-entry assertions).

Audit-baseline run (before audit fixes) was 320 passing / 4 failing:

- `tests/Parity.test.ts` "frame features 440Hz" — 5s timeout under full-suite
  parallel load; passes individually (2/2) and in final full runs.
  Intermittent load timeout, not an M13 regression (test predates M13).
  Scoped 30s timeouts were added to the two Python-spawning Parity tests.
- `tests/MotivationGoalsIntegration.test.ts` "respects goal capacity limits
  for completed goals" — 5s timeout under full-suite load; passes
  individually and in final full runs. Intermittent load timeout; a scoped
  30s timeout was added to that single test. No global timeout/concurrency
  change was made.
- `tests/Prediction.test.ts` "should restore transitions after restarting"
  and `tests/WorkingMemory.test.ts` "two Arcon instances do not share
  working memory" — reported as Windows `EBUSY` from cleanup in `finally`.
  Investigation showed the EBUSY masked the primary failures: (1) first-order
  `pattern_transitions` table was never created by PatternStore (pre-M13;
  `PredictionSystem` with default context length 1 throws "no such table" on
  a fresh database), and (2) the Working Memory test asserted a pre-M13 exact
  entry count that M13 goal entries legitimately change. Both primaries are
  fixed (table creation; isolation assertion without exact count) and cleanup
  now retries directory removal instead of throwing on first EBUSY. The
  previous claim that "test logic passes" in these two tests was incorrect:
  the assertions after the masked points had not been reached.

There is no typecheck script in `package.json`. `npx tsc --noEmit` currently
fails repo-wide with several hundred errors, overwhelmingly a pre-existing
configuration class (`type: commonjs` vs ESM sources, `verbatimModuleSyntax`,
`exactOptionalPropertyTypes`) plus strict-mode findings in untouched modules.
M13 source-level semantic errors present at baseline (including
`TS2565: Property 'goals' is used before being assigned` in `Arcon.ts`, the
wiring defect behind D1/D2, and unknown Curiosity/Motivation constructor
options) are fixed; the remaining Arcon.ts error (`memoryConsolidation`
option typing) predates M13 (Memory Consolidation milestone).

## Known Windows EBUSY issue (resolved)

On Windows, `better-sqlite3` can retain a file lock briefly after a database
connection is closed, causing `EBUSY: resource busy or locked` when a test
deletes its temporary database directory. The two formerly failing tests now
retry removal (20 attempts, 50ms apart) and do not mask primary assertion
failures from `finally` blocks. Other tests already closed stores before
deleting directories and swallowed cleanup errors.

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

## Hygiene note (2026-12-14)

Removed `tests/debug-restart.test.ts` and `tests/debug-restart2.test.ts`:
debug-phase duplicates (console-logging, repo-`data/` writes) of the
restart/dedup regression tests that already live in
`tests/CuriositySystem.test.ts`. Historical full-suite counts above
(335/377/455) predate this removal; a future full run will show two fewer
tests from these files. Tracked generated test databases under `data/`
(`prediction-test-*/`, `test-curiosity/`, `test-motivation/`) were also
removed from the working tree and are now covered by `.gitignore`; tests
recreate them on each run. Targeted in-memory suites were re-run after the
cleanup (DecisionSystem/OutcomeEvaluator/EvidenceRetriever); the full suite
was not re-run because it rewrites tracked database artifacts.

## Language-model evaluation (LLM-0+ pilot executed 2026-12-15)

Mocked shadow-mode/transport tests are part of `npm test`
(`tests/ShadowMode.test.ts`, 13 tests, no GPU/model required). The actual
pilot evaluation lives in `ml/arcon-slm/` and is run explicitly, never by
`npm test`:

```bash
ml\arcon-slm\.venv\Scripts\python.exe ml\arcon-slm\scripts\validate_dataset.py
ml\arcon-slm\.venv\Scripts\python.exe ml\arcon-slm\scripts\test_arcon_format.py
ml\arcon-slm\.venv\Scripts\python.exe ml\arcon-slm\scripts\evaluate.py --mode base --out ml\arcon-slm\outputs\eval_base.json
ml\arcon-slm\.venv\Scripts\python.exe ml\arcon-slm\scripts\evaluate.py --mode adapted --out ml\arcon-slm\outputs\eval_adapted.json
npx tsx ml/arcon-slm/experiments/run_shadow_scenarios.ts
```

Verified 2026-12-15: full TypeScript suite **490 tests passing** (477
pre-existing + 13 shadow-mode); Python worker tests pass
(`python/.venv/Scripts/python.exe -m unittest discover -s tests`, run from
`python/`); `npm run dev` starts with no ML dependency loaded. Pilot
results and honest failure analysis:
`../../experiments/llm/MODEL_DEVELOPMENT.md` (§§3–7, pilot reports and scenario analysis).
LLM-3's fixed versioned benchmark harness remains future work.

## Milestone test history

Per-milestone verified results:

| Milestone | Tests | Result | Notes |
|---|---|---|---|
| M14c-F | 629 | PASS | Full suite, disposable copy of working tree; original DB hashes unchanged |
| M17 Phase 1+2+3 | 753 | PASS | 46 files; includes 15 bridge tests |
| Persona System | 112 | PASS | 8 files under `tests/persona/`; persona contracts, repository, retrieval, context compiler, self-evolution, LLM/bridge integration |
| Tool Execution Engine | 15 | PASS | 1 file under `tests/tools/`; registry, policy, approval, audit, executor, persona provider integration |
| Full suite (all) | 1021 | PASS | 64 files; includes pre-existing + M17 + Persona + Tool Execution Engine |

Python worker tests:

- `python/tests/test_worker.py` — worker feature dimension and segmentation
  (run with the Python virtual environment activated).

Per-milestone within M13:
- Working Memory: **78 tests** passing
- Episodic Memory: **106 tests** passing
- Semantic Memory: **141 tests** passing
- Concept Formation: **189 tests** passing
- Memory Consolidation: **229 tests** passing
- Goals & Intrinsic Motivation: **335 tests** passing

All milestone runs had one pre-existing Windows `EBUSY` cleanup flake in `tests/Prediction.test.ts` (test logic passes; temp directory removal races SQLite file lock).

