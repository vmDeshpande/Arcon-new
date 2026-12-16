# M14c-F Integrated Cognitive Beta Verification — Report

**Milestone:** M14c-F (Integrated Cognitive Beta Verification)
**Verdict:** **COMPLETE_WITH_LIMITATIONS** — the integrated cognitive runtime is verified end to end (all §19 acceptance criteria met); limitations are the explicitly documented M14c-E **BLOCKED** subgoal capability, process-local pending/handler state, and pre-existing repository-wide TypeScript debt (see §10–§14).
**Repository:** `Arcon-new`, branch `main`, HEAD `1205aa740eadca1a141fed61c9eea931681f17eb` (unchanged; no commit/push/staging performed)
**Governing documents:** `docs/ARCON_CORE_PRINCIPLE_v2.md`, `docs/ARCON_ROADMAP_v2.md` §9, `docs/TESTING.md`
**New verification suite:** `tests/IntegratedCognitiveBeta.test.ts` (19 tests, mostly through the real `Arcon.observe()` on temporary databases)
**Production code changed by M14c-F:** none. Verification only; no defect requiring a production fix was found.

## 1. Baseline (inspected before any test or edit)

- Branch `main`, HEAD `1205aa740eadca1a141fed61c9eea931681f17eb` — identical to the handoff.
- Working tree at entry: 7 modified (`docs/ARCON_ROADMAP_v2.md`, `docs/TESTING.md`, `src/cognition/decision/index.ts`, `src/cognition/runtime/CognitiveRuntimeAdapter.ts`, `src/cognition/runtime/index.ts`, `src/cognition/runtime/types.ts`, `src/core/Arcon.ts`) and 9 untracked (M14c-C/D/E reports, `PendingDecisionStore.ts`, `PendingDecisionLifecycle.ts`, `InternalIntentionHandlers.ts`, and the three M14c-C/D/E test files). All preserved untouched.
- Tracked database artifacts: `git ls-files` shows only `data/.gitkeep` under `data/`; `data/*.db` and `data/test-*/` are git-ignored (`.gitignore` lines 39/49, following the 2026-12-14 hygiene cleanup). SHA-256 of the three ignored on-disk databases before all runs: `data/arcon.db` `184366A4…C12C77`, `data/test-curiosity/test.db` and `data/test-motivation/test.db` `84F95B39…2665F` (full hashes in §8).
- TypeScript baseline at entry: `npx tsc --noEmit --skipLibCheck` → exit 1, **857** `error TS` lines (511×TS1295, 67×TS1287, remainder pre-existing strict-mode findings in untouched files), matching the M14c-E final count exactly. The one semantic error in M14c-adjacent production code is the pre-existing `src/core/Arcon.ts:121` TS2339 (`options.memoryConsolidation`, predates M14c-A).
- No LLM dependency was introduced; verification is independent of any language-model adapter, per the core principle (Cognition Engine authoritative; model may propose, never authorize).

## 2. Actual integrated architecture and runtime ordering (verified in source)

Construction (`src/core/Arcon.ts:147-185`): one long-lived `EvidenceRetriever`, `ReasoningEngine`, `PendingDecisionStore` + `PendingDecisionLifecycle` (temporal adapter over the same `EpisodicMemory`, a default `OutcomeEvaluator`, the shared `EventBus`), and one `InternalIntentionDispatcher` (over the existing `WorkingMemory`/`EvidenceRetriever`/`ReasoningEngine`) are built once and handed to one `CognitiveRuntimeAdapter`.

Per `Arcon.observe()` (existing pipeline in the `OBSERVATION_RECEIVED` handler, then the adapter):

| Step | Location | Behavior |
|---|---|---|
| 0 | `Arcon.ts:202-257` | Attention → concept formation → association → prediction → learning → **exactly one episode recorded** → semantic `followed_by` derivation → `LEARNING/PREDICTION/ATTENTION_UPDATED` |
| 1–6 | `Arcon.ts:310-446` | Motivation → curiosity proposals → goal creation (curiosity path only) → goal evaluation/progress, each stage failure-isolated (pre-existing M13 boundaries) |
| 7 | `Arcon.ts:454-471` → `CognitiveRuntimeAdapter.ts:78-407` | Adapter invoked with the already-persisted episode; any adapter failure is caught here and `observe()` still returns |

Adapter internal order (`CognitiveRuntimeAdapter.ts`): timestamp validation (`:115`) → duplicate-episode guard, bounded set of 1000 (`:12,129-141`) → monotonic observation clock update (`:145`) → **(0) pending processing** for pre-existing decisions (`:154-175`) → **(1) bounded retrieval** seeded by the persisted episode, no second recording (`:181-185`) → **(2) reasoning** operations the bundle supports, each isolated (`:205,418-494`; sequence projection is non-recording) → **(3) DecisionSystem** with the monotonic clock, so `DecisionResult.createdAt` is in the observation-timestamp domain (`:65-66,212`) → **(4) `cognitive_result` marker** with `markerOnly: true` (`:251-276`) → **(5) `DECISION_MADE`** (`:298-313`, publication failure isolated, marker stands) → **(6) M14c-C pending registration** of eligible selections only (`:333-354`) → **(7) M14c-D intention dispatch**, exactly once, eligibility-gated by the dispatcher (`:364-390`). Because (0) precedes (6), a decision can never be evaluated against its own source episode; the strict temporal rule independently forbids it.

Observability limitation (pre-existing, documented): `Arcon.observe()` returns `void` and discards the adapter's `CognitiveRuntimeResult`; integrated state is observable through episodes, WorkingMemory markers, the pending store, events, and `console.error` diagnostics — the channels the M14c-F suite asserts on.

## 3. End-to-end scenario results (expected vs actual)

Suite: `tests/IntegratedCognitiveBeta.test.ts` (19 tests). Scenarios A–J below, plus the five pre-registered scenarios from `ml/arcon-slm/experiments/scenarios.ts` (definitions and expectations in `docs/experiments/LLM_COGNITIVE_SCENARIOS.md`, unchanged and imported, not edited).

**Registered scenarios (fresh temp-database `Arcon` each, timestamps 1000,2000,…):** final-marker expectations hold exactly — S1 `await_evidence`, S2 `await_evidence`, S3 `focus_attention` (1 pattern, 5 episodes), S4 `await_evidence`, S5 `await_evidence` (1 episode, 0 semantic records, 0 pending). Episode count equals observation count in every scenario; one marker and one `DECISION_MADE` per observation; every marker has `goalId: null` and none is `propose_subgoal` (see §6). Note: S1/S2/S4 also produce *intermediate* eligible `focus_attention` decisions (steps 3–4) that register, dispatch, and later terminate — the pre-registration judged only the final marker, and the final expectations hold.

| Scenario | Expected | Actual | Result |
|---|---|---|---|
| A eligible decision | marker+event, pending registration, one handled dispatch, no duplicate episode/prediction | S3: focus decisions pending-registered (incl. cutoff 5000, wait 0), `task_state` count == handled-focus count, distinct decision ids, 5 episodes/5 markers | ✅ |
| B no eligible decision | fallback only, no pending record, normal completion | S5: `await_evidence` marker, dispatcher outcome `ineligible`, pending size 0, no `DECISION_EVALUATED` | ✅ |
| C later evidence → terminal | temporal retrieval, decision-bound evaluation, one publication attempt, removal | S1 + later A,B,A: two `success`/contiguous terminal decisions, exactly one `DECISION_EVALUATED` each, removed + tombstoned, all later-episode timestamps > cutoff, no re-emission on a further observation | ✅ |
| D pre/at-cutoff evidence | neither influences outcome | Real pipeline: pending cutoff 3000; observations at 3000 (equal) and 2000 (earlier) recorded but excluded by `TemporalEvidenceAdapter`; waitCount stays 0; a 4000 observation is the sole eligible later episode | ✅ |
| E incomplete/contradictory | no invented success/failure | S4: final fallback; competing supported `followed_by` claims from one subject preserved. Isolated lifecycle: `filtered` and `unknown`+malformed temporal results → `retained`, still pending, zero terminal events | ✅ |
| F expiry | final permitted observation evaluated, then inconclusive expiry | Isolated lifecycle, wait limit 3: retained at waits 1–2, evaluator called a 3rd time, then `expired`/`observation_limit_reached`, one `expired` event (inconclusive category), removed+tombstoned, no duplicate feedback. (Default-limit 50 behavior is covered by the M14c-C suite, green in §8.) | ✅ |
| G duplicate delivery | no duplicate episode/evaluation/dispatch | Adapter re-invocation with the same episode → `duplicate`, marker/episode counts unchanged; lifecycle re-processing with unchanged evidence → evaluator not re-called; dispatcher re-dispatch → `duplicate`; real-observe dispatches have unique decision ids | ✅ |
| H handler failure | marker intact, others usable, processing continues | Throwing focus handler isolated by adapter: episodes/markers/pending registration intact, failure logged (`intention handling failed`), later observations succeed after restore | ✅ |
| I subgoal limitation | marker-only, no goal creation | No real-`observe()` marker is ever `propose_subgoal` (all five scenarios + repeated runs); isolated eligible `propose_subgoal` dispatch → `marker_only`, no WorkingMemory mutation (§6) | ✅ (blocked capability, §6) |
| J failure isolation | one boundary failure cannot corrupt the pipeline | Retrieval, reasoning-op, decision, pending-processing, temporal-access, and `DECISION_EVALUATED`-publication failures each injected on the real pipeline: `observe()` returns, authoritative state valid, pending retryable where applicable. Sole non-isolated boundary is the pre-existing episode-`record()` stage (§7) | ✅ |

A correct final marker for the wrong internal reason would have failed these tests: each asserts internal state (episode identity/counts, pending records/wait counts/cutoffs, tombstones, event counts and payloads, WorkingMemory entry types) in addition to final candidate types.

## 4. Temporal evidence (M14c-B) and pending lifecycle (M14c-C)

- **Contract re-verified in source and tests:** cutoff = `DecisionResult.createdAt`; eligibility `Episode.timestamp > cutoff` in SQL and re-validated at the adapter (`TemporalEvidenceAdapter.ts:211`, `EpisodicMemory.ts:307`); at-or-before excluded and reported; ordering `(timestamp ASC, id ASC)` with id as non-causal tie-breaker; invalid/missing timestamps excluded without coercion; duplicates deterministically resolved and forced `unknown`; truncation → `filtered`; malformed rows counted in the bounded `limit+1` scan; `contiguous` only when the complete stored interval was retrieved with no drops/duplicates/truncation. Real-database checks in the new suite cover before/at/after, equal timestamps, and invalid domain/limit; the exhaustive boundary matrix remains `tests/TemporalEvidenceAdapter.test.ts` (40 tests, green).
- **Pending lifecycle:** actual defaults confirmed in `PendingDecisionStore.ts:51-56` — maxPending **20**, maxWaitObservations **50**, evidenceWindow **100**, terminal tombstones **1000** (FIFO). Registration requires `eligible === true` + `disposition: "selected"`; the `await_evidence` fallback (selected but ineligible) is rejected `not_eligible` and never registered — verified live in Scenario B. Only the M14c-B adapter supplies later evidence; the evaluator receives the stored decision-bound context. Terminal categories (`success`, `partial_success`, `failure`, `not_applicable`) remove the record after one `DECISION_EVALUATED` publication attempt; inconclusive/awaiting retain; expiry is inconclusive, never failure. Publication failure leaves the tombstone/removal standing and reports `eventPublished: false` in the (internal) adapter result — no guaranteed delivery is claimed. **Restart limitation stands:** pending/tombstone/dedupe state is process-local; no cross-restart or exactly-once claim is made.

## 5. Internal intentions (M14c-D)

| Intention | Verified behavior |
|---|---|
| `focus_attention` | One bounded `task_state` WorkingMemory marker (`handled`, mutating); target must resolve in the bundle; **not** an AttentionSystem pattern update (verified: no pattern API is called) |
| `retrieve_memory` | One bounded `EvidenceRetriever.retrieve` (handler limits 10 episodes / 10 knowledge), provenance preserved, read-only; `insufficient_evidence` when nothing beyond the source episode exists |
| `investigate_relationship` | Bounded real `traverseRelationships` (depth default 2); `handled` only on an exact subject/predicate/object engine edge |
| `investigate_uncertainty` | Contradiction identification + ordinal strength over scoped knowledge; supporting/contradicting ids preserved |
| `gather_evidence` | `request_prepared` only — retriever spy proves nothing was executed; preparation is never reported as gathered evidence |
| `await_evidence` | Eligible shape reports the M14c-C registration outcome with no state change; the current fallback shape (`eligible === false`) is stopped at the gate as `ineligible` — behavior deliberately unchanged |
| `propose_subgoal` | `marker_only`, blocked (§6) |
| Unknown / missing capability | `unsupported`; invalid input `invalid_input`; handler throws `failed` |

Eligibility (`eligible === true` + selected, matching candidate) is enforced by the dispatcher before any handler runs and is never inferred from the intention name. No handler calls `Arcon.observe()`, records episodes/predictions, or touches shell/filesystem/network.

## 6. M14c-E remains BLOCKED (explicit)

Guarded subgoal creation was **not** implemented, repaired, or simulated in M14c-F. Verified blockers (unchanged since M14c-E):

1. `Goal` (`src/cognition/goals/GoalSystem.ts:10-28`) and the `goals` table have no parent/depth fields.
2. `GoalSystem.createFromProposal` requires a fully-formed `CuriosityProposal` (motivation signals/snapshot, `src/cognition/motivation/CuriositySystem.ts:19-29`) that a `propose_subgoal` candidate does not carry; fabricating one would bypass curiosity semantics, and creation would discard any parent link (`metadata: {}`).
3. `createUserGoal` misattributes provenance (`source: "user"`, empty evidence) for cognitive creation.
4. No decision-bound proposal factory exists on `CuriositySystem`.
5. The wired runtime never seeds `bundle.goal` (retrieval request at `CognitiveRuntimeAdapter.ts:181-185` carries no goal), so `propose_subgoal` is never generated from `Arcon.observe()` — empirically confirmed: zero `propose_subgoal` markers and all `goalId: null` across every real-pipeline run in this milestone.

M14c-F verification: eligible `propose_subgoal` dispatch (isolated-interface test, clearly labeled as such) returns `marker_only` with `mutatedState: false`, creates no goal, modifies no existing goal, and constructs no fabricated proposal. **To unblock:** (1) parent/depth representation on `Goal` with GoalSystem-side validation; (2) a decision-bound creation API with evidence binding, durable deduplication, and per-parent/depth/capacity bounds returning the confirmed goal; (3) a `CuriositySystem` decision-bound constructor or an explicit decision that subgoals are not curiosity proposals; (4) runtime goal seeding in retrieval; (5) `GoalEvaluator` subgoal semantics. M14c-E is conditional in the roadmap and is not required for the rest of M14c.

## 7. Failure isolation and observability

Injected on the real pipeline (new suite, Scenario H/J): EvidenceRetriever throw → episode stands, no marker, recovery on next observation; single reasoning-operation throw → other operations and the decision survive; DecisionSystem throw → episode stands, no marker; pending-processing throw → current retrieval/decision/marker unaffected; temporal-access throw (`getEpisodesAfterTimestamp`) → per-decision failure, record retained and retryable, other decisions continue; individual handler throw → marker/registration intact, failure logged; `DECISION_EVALUATED` publication throw → terminal record still removed/tombstoned, exactly one attempt, no republication. Existing per-stage isolation (M13 pipeline, adapter substages, EvidenceRetriever sources) is green in the full suite. **Documented non-isolated boundary (pre-existing, unchanged):** `EpisodicMemory.record()` itself — if recording throws, `observe()` propagates the error before the adapter stage; this is asserted as current behavior, not silently converted to success. No new logging/telemetry subsystem was added; diagnostics use the existing `console.error`/limitations/store/event contracts. Failures never became successful outcomes in any test.

## 8. Tests: targeted regression and safe full-suite verification

**Safe full-suite strategy (new for M14c-F):** inspection showed no tracked database artifacts remain (`git ls-files data/` → only `.gitkeep`; all `*.db` paths git-ignored). To guarantee the original on-disk databases could not be touched regardless, the complete suite was run in a **disposable copy** of the working tree (including all uncommitted M14c-C/D/E/F changes) at `%TEMP%\arcon-m14cf-fullsuite`: robocopy of the tree excluding `.git` and `*.db`, `node_modules` junctioned, the 6.3 GB `ml/` workspace excluded except the single source fixture `ml/arcon-slm/experiments/scenarios.ts` (imported by the new suite; no weights/datasets are loaded by the TypeScript suite). Original-file SHA-256 before and after, unchanged:

| File | SHA-256 |
|---|---|
| `data/arcon.db` | `184366A4209D4CA144EDFB3140B5A97C3A9E979D16730C978E89420039C12C77` |
| `data/test-curiosity/test.db` | `84F95B39EFAEA0B4DF3921C631A380DEE1945D82DC5F774AD243F87C87C2665F` |
| `data/test-motivation/test.db` | `84F95B39EFAEA0B4DF3921C631A380DEE1945D82DC5F774AD243F87C87C2665F` |

| Command | Result |
|---|---|
| `npx vitest run tests/IntegratedCognitiveBeta.test.ts` (original tree) | **19 passed, 0 failed** (exit 0) |
| `npx vitest run` on the 17 targeted files (EpisodicMemory, EvidenceRetriever, ReasoningEngine, DecisionSystem, OutcomeEvaluator, TemporalEvidenceAdapter, PendingDecisionLifecycle, InternalIntentionHandlers, CognitiveRuntimeAdapter, CognitiveRuntimeIntegration, FailureIsolation, WorkingMemory, Attention, SemanticMemory, GoalSystem, CuriositySystem, GuardedSubgoalCreation) | **407 passed, 0 failed** (exit 0) |
| `npm test` in the disposable copy (complete suite) | **629 passed, 0 failed, 38 files** (exit 0): 610 pre-existing + 19 new |

Earlier milestones' "full suite not run" caveat no longer applies; its cause (tracked test databases) was removed by the 2026-12-14 hygiene cleanup and the disposable-copy strategy above. Python worker tests were not separately invoked (the copy carried `python/.venv`; `Parity.test.ts` passed within the 629).

## 9. Bounded state and operational observations

Configured bounds verified in source and exercised under repetition: pending decisions **20** (21st registration rejected `capacity_limit`, no eviction); wait **50** observations (boundary behavior verified at reduced limit 3 in-suite and at 50 in the M14c-C suite); evidence window **100** (temporal hard max 1000); terminal tombstones / handler dedupe **1000** FIFO (eviction-at-bound behavior asserted explicitly — after eviction an ancient id may re-register/re-dispatch in-process; documented limitation, not a silent guarantee); adapter processed-episode set **1000**; EvidenceRetriever defaults 20/source; handler retrieval 10/10, depth 2, refs 50; WorkingMemory **100** entries.

Repeated-input check (real pipeline): 40 alternating observations → 40 unique episodes, pending ≤ 20 throughout, WorkingMemory ≤ capacity (89/100 observed), exactly ≤1 `DECISION_EVALUATED` per decision, no duplicate episodes/goals, no recursive observation processing. Indicative single-run timings (same machine, temp DBs, not a benchmark): S3 (5 obs) 164 ms, S1 (6 obs) 205 ms, 40 observations 1910 ms (≈48 ms/obs, growing with stored history/pending processing). No unbounded operation was found; no optimization was performed.

Known limitations carried forward: process-local pending/dedupe state; FIFO-eviction theoretical re-registration beyond 1000 tombstones/handles; monotonic adapter clock never decreases, so out-of-order timestamps keep later decision cutoffs at the historical maximum (such episodes are recorded by the existing pipeline but are never outcome evidence); older silent-drop list APIs still hide malformed rows outside the M14c-B scan; `focus_attention` marks workspace focus only; `gather_evidence` preparation is inert; handler results are not fed back into a second decision round within the same observation; the `cognitive_result` marker retains `markerOnly: true` semantics (it records the decision; handler outcome is the separate typed result).

## 10. TypeScript diagnostics (honest)

Command: `npx tsc --noEmit --skipLibCheck`, exit **1** (repository-wide typecheck does **not** pass; this is pre-existing debt, not an M14c-F regression).

- Baseline at M14c-F entry: **857** `error TS` lines. Final: **880**. Delta **+23**, entirely TS1295 module-configuration-class lines in the new test file (the class every repository file produces).
- **Zero semantic (non-configuration-class) errors in `tests/IntegratedCognitiveBeta.test.ts`** and in all M14c production files. Pre-existing semantic errors unchanged, e.g. `src/core/Arcon.ts:121` TS2339 and `ml/arcon-slm/experiments/run_shadow_scenarios.ts` TS18048.
- No configuration migration was performed, per scope. A passing test suite is not claimed as a successful repository-wide typecheck.

## 11. Beta readiness assessment

**Safe to claim:** Arcon's cognitive runtime is an integrated, deterministic, bounded, evidence-grounded system in which the real observation pipeline, M14a retrieval/reasoning, M14b decision/outcome semantics, M14c-A adapter, M14c-B strictly-subsequent temporal evidence, M14c-C pending lifecycle with terminal/expiry feedback, and M14c-D eligibility-gated internal intentions operate together without duplicate episodes/predictions, pre-decision evidence contamination, unbounded state growth, or cross-boundary failure corruption — verified end to end through `Arcon.observe()` and by a complete 629-test suite run under a database-safe strategy.

**Not proven / not claimed:** natural-language understanding, consciousness, or human-like intelligence (out of scope by the core principle); subgoal creation (M14c-E BLOCKED, §6); cross-restart persistence or exactly-once delivery (process-local by design); guaranteed event delivery (publication is attempted once per contract); autonomous planning or external tool execution (none exists); repository-wide type safety (880 pre-existing-configuration-dominated diagnostics remain).

**Verdict rationale:** all seventeen M14c-F acceptance criteria are met (real pipeline e2e; M14a/M14b/M14c-A unchanged; M14c-B/C/D verified including expiry and strict cutoffs; M14c-E explicitly BLOCKED and marker-only; no duplicates or false outcomes; bounded state; failure isolation; honest publication semantics; scenarios A–J pass; full suite verified safely at 629 tests; TypeScript honestly reported; git/artifacts preserved). The verdict is `COMPLETE_WITH_LIMITATIONS` rather than plain `COMPLETE` solely to keep the blocked optional capability, process-local guarantees, and pre-existing type debt unmistakable in the headline.

## 12. Git state and files changed

Preflight and final state both on `main` @ `1205aa740eadca1a141fed61c9eea931681f17eb`. M14c-F delta (all unstaged; nothing staged, committed, pushed, reset, cleaned, stashed, restored, branch-switched, or deleted):

- New: `tests/IntegratedCognitiveBeta.test.ts`, `docs/experiments/M14C_F_INTEGRATED_COGNITIVE_BETA_REPORT.md`.
- Modified (documentation only): `docs/ARCON_ROADMAP_v2.md`, `docs/TESTING.md` (on top of their pre-existing M14c-C/D/E modifications, which are preserved).
- No production source file was modified; no experiment output, model artifact, or database file was changed (hashes in §8). Temporary probe scripts used during verification were removed; the disposable full-suite copy lives outside the repository in `%TEMP%`.

## 13. Recommended next phase

Proceed per roadmap Part II/III, independence preserved: **M15-A** language architecture and data contracts (definitions only, no neural training), with **LLM-0** base-model research/selection prepared in parallel at the design level (license review, tokenizer/chat-template contract, RTX 3050 6 GB benchmarking, fixed Arcon evaluation set) before any fine-tuning. Revisit M14c-E subgoal creation only if/when the §6 subordinate-contract prerequisites are scheduled as their own milestone. Repository-wide TypeScript configuration debt remains a separately schedulable hygiene item and is not a blocker for M15 design work. M14c is complete as an integrated cognitive Beta runtime; it does not by itself confer any language capability.
