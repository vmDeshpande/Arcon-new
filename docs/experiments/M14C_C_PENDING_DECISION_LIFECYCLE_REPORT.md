# M14c-C Pending Decision Lifecycle — Implementation Report

**Milestone:** M14c-C (Pending Decision Lifecycle)
**Verdict:** COMPLETE (all acceptance criteria demonstrated; see §12)
**Repository:** `Arcon-new`, branch `main`, HEAD `1205aa740eadca1a141fed61c9eea931681f17eb` (M14c-B committed by the user between milestones; no commit/push/staging performed in this task)
**Governing documents:** `docs/ARCON_ROADMAP_v2.md` §6, `docs/ARCON_CORE_PRINCIPLE_v2.md`

## 1. Objective and scope

Retain eligible selected decisions in bounded in-memory state until genuinely later evidence exists, evaluate that evidence exclusively through the M14c-B `TemporalEvidenceAdapter` and the existing M14b `OutcomeEvaluator`, and remove or expire entries deterministically — without executing intentions, creating goals/subgoals, persisting state, or disturbing the normal observation pipeline.

Delivered: `PendingDecisionStore` (`src/cognition/decision/PendingDecisionStore.ts`, exported from `decision/index.ts`), `PendingDecisionLifecycle` processor (`src/cognition/runtime/PendingDecisionLifecycle.ts`, exported from `runtime/index.ts`), additive wiring in `CognitiveRuntimeAdapter` and `Arcon`, and one additive typed event (`DECISION_EVALUATED`, §7).

Explicitly **not** implemented: M14c-D intention handlers, M14c-E guarded subgoal creation, M14c-F Beta verification, any intention execution, goal creation/mutation, persistence (no table/file/queue), cross-restart retention, wall-clock timeouts, background workers/timers/retries, or any change to M14a `EvidenceRetriever`, M14b `DecisionSystem`/`OutcomeEvaluator` semantics, or M14c-B temporal semantics.

## 2. Sources inspected (exact paths)

- `docs/ARCON_CORE_PRINCIPLE_v2.md`, `docs/ARCON_ROADMAP_v2.md` (§§2, 6, 24)
- `docs/experiments/M14C_B_TEMPORAL_EVIDENCE_REPORT.md` (M14c-B; verified against source — no discrepancies found)
- M14c-A integration record: `docs/BETA_STATUS.md`/`docs/TESTING.md` M14c-A sections plus live source `src/cognition/runtime/CognitiveRuntimeAdapter.ts` and `types.ts` (no standalone M14c-A report file exists)
- `src/cognition/decision/types.ts` (DecisionResult, EvaluatedCandidate, OutcomeFeedback, SequenceContinuity), `DecisionSystem.ts` (selection/eligibility), `OutcomeEvaluator.ts` (cross-binding, categories, purity: it consults and modifies no store), `TemporalEvidenceAdapter.ts`
- `src/memory/EpisodicMemory.ts` (`getEpisodesAfterTimestamp`), `src/core/Arcon.ts` (pipeline order: episode record → semantic derivation → motivation/curiosity/goals → goal evaluation → M14c-A adapter), `src/core/EventBus.ts`/`types.ts`
- Tests: `DecisionSystem`, `OutcomeEvaluator`, `EvidenceRetriever`, `CognitiveRuntimeAdapter`, `CognitiveRuntimeIntegration`, `FailureIsolation`, `TemporalEvidenceAdapter`, `EpisodicMemory`

The corrected v0.3 report was not reopened; no model/GPU work was performed.

## 3. Actual selected-decision eligibility contract

`DecisionSystem.decide()` always returns a `DecisionResult` with a selected candidate. Eligibility lives on the matching `EvaluatedCandidate`: `eligible === true` only for active candidates passing every gate, with `disposition: "selected"` for the winner. The `await_evidence` fallback is forced to `disposition: "selected"` with `eligible === false` ("Fallback only") when nothing qualifies. Registration therefore keys off the evaluated `eligible` flag — never the score and never the type name: an eligible `await_evidence` (not producible by current DecisionSystem) would register, and the current fallback never does. A no-decision runtime result (missing/invalid selected candidate in `CognitiveRuntimeAdapter`) never reaches registration.

## 4. Pending record schema and ownership

`PendingDecisionRecord` (stored record; all reads/writes deep-copied via `structuredClone`):

| Field | Source |
|---|---|
| `decisionId`, `decision` | `DecisionResult.id` and a cloned snapshot of the full result |
| `selectedCandidate` | cloned `decision.selectedCandidate` (the winner only, never deferred/rejected alternatives) |
| `reasoningResults` | cloned snapshots of the reasoning results passed to DecisionSystem (each validated to belong to the original bundle) |
| `originalBundle` | cloned `EvidenceBundle` the decision was made from (cross-binding context) |
| `goalId`, `goalSnapshot` | `decision.goalId`; cloned `bundle.goal` when present (preserved context; no live Goal reference is held) |
| `cutoff` | `decision.createdAt`, preserved unchanged |
| `registeredAt`, `status: "pending"` | registration metadata |
| `waitCount`, `processedEpisodeIds` | distinct strictly-later episode ids already evaluated for this decision (bounded, §6) |
| `lastContinuity`, `lastOutcomeCategory`, `lastReason`, `lastEvaluatedAt`, `lastLimitations` | last non-terminal evaluation outcome (bounded to 20 limitation strings) |

Ownership: the store owns the only mutable copies. Inputs are cloned on registration; `get`/`list` return fresh clones, so caller mutation and snapshot mutation cannot rewrite history (tested). The lifecycle passes clones into `OutcomeEvaluator` (which is pure) so evaluator-side handling cannot mutate stored context either.

## 5. Store API, bounds, capacity

`PendingDecisionStore(config?)` with validated config (integers only, bounded ranges; `evidenceWindow ≥ maxWaitObservations` enforced so every waited observation stays inside the returned window):

| Config | Default | Range |
|---|---:|---|
| `maxPendingDecisions` | **20** | 1–1000 |
| `maxWaitObservations` | **50** | 1–1000 |
| `evidenceWindow` | **100** | 1–1000 |
| `terminalRecordLimit` | 1000 | 1–10000 |

API: `register(...)` → structured result (`registered`/`duplicate`/`rejected` + reason code), `get`, `list`, `has`, `size`, `getConfig`, `recordProcessedEpisodes`, `updateAfterEvaluation`, `markTerminal`, `isTerminal`.

**Capacity:** at 20 pending entries a new registration is rejected with reason `capacity_limit`; existing entries are never evicted or replaced. **Registration rejections** are structured, never thrown for ordinary ineligibility: `invalid_decision` (malformed/no selected candidate/non-selected disposition), `not_eligible`, `missing_context` (invalid bundle, bundle/decision retrieval-id mismatch, reasoning results from another bundle), `identity_conflict`, `already_terminal`, `capacity_limit`.

**In-memory lifetime:** no SQLite/JSON/file writes anywhere; state is process-local and lost on restart. Exactly-once guarantees are within-process only.

## 6. Runtime integration point and processing order

Wiring is additive and optional in `CognitiveRuntimeAdapter` (new optional dep `pendingDecisionLifecycle`; new result fields `pendingOutcomes`, `pendingRegistration` defaulting to `[]`/`null`). `Arcon` constructs the real store/lifecycle once (temporal adapter over its `EpisodicMemory`, a default `OutcomeEvaluator`, its `EventBus`) and passes it in; `arcon.pendingDecisionStore`/`pendingDecisionLifecycle` are exposed read-only for diagnostics and tests.

Per `Arcon.observe()` → `CognitiveRuntimeAdapter.onObservation()`:

1. Existing pipeline has already persisted the current episode (unchanged).
2. Timestamp/monotonic-clock validation and the existing duplicate-episode guard run first (a duplicate invocation returns before any pending processing, so it cannot double-count).
3. **Pending processing (new, isolated):** `processPendingDecisions({now})` evaluates pre-existing pending decisions against stored evidence, which now includes the current episode if strictly after their cutoffs. Failures become limitations; normal flow continues.
4. Existing M14c-A retrieval → reasoning → decision → `cognitive_result` marker → `DECISION_MADE` (unchanged).
5. **Registration (new, isolated):** only on the decision success path, after marker/event, the selected decision is offered to the lifecycle with the exact bundle/reasoning results just used. Rejection (e.g. `await_evidence` fallback → `not_eligible`, or `capacity_limit`) is a limitation string, not a failure.

Because step 3 precedes step 5, a decision can never be evaluated against the episode that created it; the strict `timestamp > cutoff` rule additionally forbids it temporally.

## 7. Temporal evidence, binding, evaluation, and the outcome event

Per pending decision and invocation, the lifecycle calls **only** `TemporalEvidenceAdapter.retrieveAfterDecision(record.decision, {limit: evidenceWindow})`. It applies no second timestamp filter and never queries `EpisodicMemory` directly. Episodes already in the record's processed set are skipped; with no new episodes the evaluator is not called at all (duplicate delivery with unchanged storage is a no-op — tested with an evaluator spy).

Evaluation input is built decision-bound: the stored decision snapshot, the deterministically picked bound reasoning result (decision-bound, preferring one containing the selected candidate's conclusion ids; omitted when none binds), the stored original bundle, a subsequent bundle assembled solely from temporal episodes (episodic references only, no fabricated semantic/pattern evidence), and the temporal result's `continuity` verbatim. All existing `OutcomeEvaluator` cross-binding/temporal rules then apply unmodified; identity mismatches surface as isolated per-decision failures, never as outcomes.

Terminal categories under the real evaluator contract are `success`, `partial_success`, `failure`, and `not_applicable` (defensive; unreachable for registered decisions today since `await_evidence` is ineligible). `inconclusive` and `awaiting_evidence` are non-terminal. Missing/filtered/unknown/malformed evidence can only retain or expire a decision — never success/failure (tested for `filtered` and malformed-`unknown` temporal results, and for completely absent evidence).

**Event:** no `DECISION_EVALUATED` event existed in the EventBus vocabulary, and terminal feedback needed exactly one durable-within-process publication path, so the lifecycle publishes a single additive `DECISION_EVALUATED` event per terminal or expired decision (payload: decision/candidate ids, feedback id, category, status, reason, continuity, wait count, later episode ids, bounded limitations). Publication is attempted once, after the pure evaluator has returned and processed-evidence bookkeeping is done, before tombstoning/removal; a publication failure is isolated and reported (`eventPublished: false`) exactly like M14c-A's `DECISION_MADE` handling — the captured feedback in the returned outcome record stands and is tombstoned, never republished.

## 8. Duplicate prevention

- **Registration:** stable `DecisionResult.id`. Identical re-registration → `duplicate` (no new entry, wait state preserved, verified against a content fingerprint); same id with different content → `identity_conflict`, original preserved. Terminal decisions leave bounded tombstones (`terminalRecordLimit`, FIFO eviction — the one documented bound at which an ancient id could re-register in-process); re-registration while tombstoned → `already_terminal`.
- **Observation counting:** distinct episode ids only, marked processed **after** a successful evaluation; adapter/evaluator failures leave the processed set untouched so a retry re-evaluates safely. The adapter itself returns each stored episode once, ordered `(timestamp, id)`.
- **Feedback:** terminal/expired decisions are tombstoned and removed in the same step that follows their single publication attempt; repeat invocations find no pending record and emit nothing (tested, including the 50-observation expiry).

Processed tracking is bounded by construction: ids are added only from temporal results capped at `evidenceWindow` (≤1000) and expiry at `maxWaitObservations` (default 50) removes the entry; batch sizes above `evidenceWindow` are rejected before mutation.

## 9. Lifecycle states, expiry, reasons

Active records carry `status: "pending"` plus last-evaluation fields. Outcomes returned per decision per invocation: `terminal`, `expired`, `retained`, `failed`. Terminal removal and expiry both tombstone (above). **Expiry:** when an evaluation succeeds non-terminally and the distinct-wait count reaches `maxWaitObservations` (default 50), the decision expires as **inconclusive** with reason `observation_limit_reached` — the 50th observation always receives its evaluation first (tested at exactly 49-retained → 50th-evaluated-then-expired). No wall-clock timeout exists. Retained reasons are typed: `awaiting_evidence`, `insufficient_evidence`, `filtered_history`, `unknown_continuity`, `malformed_evidence`, `no_new_later_evidence`, `observation_limit_reached`. Capacity rejection is separate from expiry and never expires or evicts an existing entry.

Goal-progress snapshots are intentionally not passed to the evaluator (no second snapshot is fabricated or fetched); the preserved `goalSnapshot` remains context for later milestones. No goal, semantic-memory, learning, or DecisionSystem state is updated by this lifecycle.

## 10. Failure isolation

The lifecycle isolates per decision (adapter throw, evaluator throw, bundle assembly, store update): the failing record is left pending and unmarked, other pending decisions still process, and a `failed` outcome with the error is returned. `CognitiveRuntimeAdapter` additionally isolates the whole processing and registration stages (console.error + limitation), so `Arcon.observe()` always returns normally; M14c-A marker/event behavior is unchanged (tested with throwing lifecycle doubles). No recursion into the observation pipeline exists; the processor is synchronous, single-pass, with no queue/timer/worker.

## 11. Tests and verification

All new tests use in-memory fixtures or temporary databases.

| Command | Result |
|---|---|
| `npx vitest run tests/PendingDecisionLifecycle.test.ts` | **34 passed, 0 failed** (exit 0) |
| `npx vitest run tests/EpisodicMemory.test.ts tests/TemporalEvidenceAdapter.test.ts tests/OutcomeEvaluator.test.ts tests/DecisionSystem.test.ts tests/EvidenceRetriever.test.ts` | **165 passed, 0 failed** (exit 0) |
| `npx vitest run tests/CognitiveRuntimeAdapter.test.ts tests/CognitiveRuntimeIntegration.test.ts tests/FailureIsolation.test.ts tests/ReasoningEngine.test.ts` | **59 passed, 0 failed** (exit 0) |
| `npx tsc --noEmit --skipLibCheck` | exit 1, **816** diagnostics repo-wide vs the 778 pre-existing M14c-B baseline (delta is configuration-class TS1295/TS1287 lines in the new files, present in every repo file); **zero semantic (non-configuration-class) errors in any M14c-C changed file**. The one semantic-class hit mentioning the runtime (`TS18048` in `ml/arcon-slm/experiments/run_shadow_scenarios.ts`) is pre-existing in the M14c-B baseline log and untouched. |

The 34 new tests map to the required cases: record integrity/copy isolation (2), duplicate/conflict/no-decision/rejected-alternative/ineligible/await-contract/capacity/config/tombstone bounds (9 store tests), source/pre/at-cutoff exclusion with evaluator spy (1), strictly-later-only delivery (1), progression retained→terminal (1), terminal success/partial/failure removal (3), unrelated-later inconclusive retention (1), duplicate-processing no-op (1), publish-once + no re-registration (1), window limit forwarded to adapter (1), 50th-observation evaluation-then-expiry with no duplicate feedback (1), capacity without eviction (1), per-decision binding with two decisions (1), filtered/malformed non-conclusive (1), adapter failure isolation (1), evaluator failure retry (1), cross-decision failure isolation (1), runtime wiring order/spy + processing-failure isolation + registration-failure isolation + no-dep defaults + duplicate-invocation guard (5), and a full Arcon temp-database integration proving terminal evaluation on a later `observe()` with exactly one new episode (1). M14a/M14b/M14c-A/M14c-B regression rows above cover cases 40–43.

Intentionally **not** run: the full suite (rewrites tracked test-database artifacts; every touched surface is covered by the targeted batches, all on temp/in-memory databases), and no model/GPU tests.

## 12. Acceptance criteria

1. Typed bounded in-memory store exists — ✅ §5. 2. Only eligible selected decisions registered — ✅ §3 (flag-driven; await fallback rejected `not_eligible`). 3. Duplicate registration idempotent, conflicts visible — ✅ §8. 4. Record preserves decision/candidate/reasoning/original context — ✅ §4. 5. Defaults 20/50/100 with validated config — ✅ §5. 6. Later evidence only via M14c-B adapter — ✅ §7 (sole temporal boundary, spy-verified limit). 7. Only decision-bound evidence reaches the evaluator — ✅ §7 (stored original bundle/reasoning + temporal window; evaluator cross-binding unmodified). 8. Creating/pre/at-cutoff episodes cannot become outcome evidence — ✅ §6 ordering + strict adapter rule, spy-tested. 9. Existing evaluator semantics reused — ✅ untouched, pure. 10. Inconclusive/absent/incomplete never false failure — ✅ §7/§9 tests. 11. Terminal removal once, no duplicate feedback — ✅ §8. 12. 50th observation evaluated before expiry — ✅ §9 test. 13. Capacity/expiry deterministic and observable — ✅ structured reasons/results/events. 14. Lifecycle errors isolated from observation processing — ✅ §10 tests. 15. No persistence/intention/goal/tool execution — ✅ §1 (grep-verifiable: no new store writes, no handler dispatch). 16. Focused M14a/M14b/M14c-A/M14c-B regressions pass — ✅ §11 (165 + 59). 17. Tests/diagnostics reported honestly — ✅ §11 (full suite not run, stated). 18. Documentation/roadmap accurate — ✅ this report + roadmap §2/§24 update. 19. Pre-existing work preserved — ✅ §13.

## 13. Git state

Preflight: branch `main`, HEAD `1205aa740eadca1a141fed61c9eea931681f17eb` (the user committed M14c-B + v0.3 as `feat(arcon): add v0.3 experiment and M14c-B temporal evidence` after the M14c-B handoff; working tree was completely clean — no modified or untracked files). No other sessions existed on the board/Agent Manager.

M14c-C delta (all unstaged, nothing committed): new `src/cognition/decision/PendingDecisionStore.ts`, `src/cognition/runtime/PendingDecisionLifecycle.ts`, `tests/PendingDecisionLifecycle.test.ts`, `docs/experiments/M14C_C_PENDING_DECISION_LIFECYCLE_REPORT.md`; modified `src/cognition/decision/index.ts` (+1 export), `src/cognition/runtime/index.ts` (+1 export), `src/cognition/runtime/types.ts` (additive dep/result fields), `src/cognition/runtime/CognitiveRuntimeAdapter.ts` (additive isolated stages), `src/core/Arcon.ts` (additive construction/exposure), `docs/ARCON_ROADMAP_v2.md`, `docs/TESTING.md`. Targeted test runs used temp/in-memory databases and added no artifacts. No reset/clean/restore/stash/branch-switch/delete/stage/commit/push was performed; the v0.3 report and all experiment artifacts are untouched.

## 14. Known limitations and handoff

- Pending state is process-local: restart loses all pending decisions and tombstones (by design for this Beta; no exactly-once claim across restarts).
- Terminal tombstones are FIFO-bounded (default 1000); beyond that bound an ancient decision id could theoretically re-register — accepted, documented in §8.
- `evidenceWindow ≥ maxWaitObservations` is enforced so the earliest-first temporal prefix cannot starve the wait counter; non-default configurations must respect it.
- Evaluator goal-progress remains unused by the lifecycle (no fabricated snapshots); `not_applicable` terminality is defensive for a future eligible `await_evidence`.
- The legacy silent-drop list APIs still hide malformed rows outside the M14c-B scan (unchanged M14a surface, previously documented).

M14c-D (internal intention handlers) is safe to begin: selected intentions now have a retained, decision-bound lifecycle with terminal feedback published once via `DECISION_EVALUATED`, on which handlers can act without re-deriving temporal binding. M14c as a whole is **not** complete.
