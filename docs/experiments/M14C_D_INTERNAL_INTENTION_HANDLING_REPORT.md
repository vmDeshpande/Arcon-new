# M14c-D Internal Intention Handling — Implementation Report

**Milestone:** M14c-D (Internal Intention Handlers)
**Verdict:** COMPLETE (all acceptance criteria demonstrated; see §11)
**Repository:** `Arcon-new`, branch `main`, HEAD `1205aa740eadca1a141fed61c9eea931681f17eb` (unchanged; no commit/push/staging performed)
**Governing documents:** `docs/ARCON_ROADMAP_v2.md` §7, `docs/ARCON_CORE_PRINCIPLE_v2.md`

## 1. Objective and scope

Give selected internal intentions limited, explicitly controlled behavior through verified Arcon APIs — moving beyond marker-only behavior without autonomous tool execution, goal creation, recursive observation processing, or bypassing DecisionSystem eligibility.

Delivered: `InternalIntentionDispatcher` with seven intention handlers in `src/cognition/runtime/InternalIntentionHandlers.ts` (exported from `runtime/index.ts`), wired additively into `CognitiveRuntimeAdapter` and `Arcon`.

Explicitly **not** implemented: M14c-E subgoal creation (propose_subgoal stays marker-only), M14c-F verification, persistent pending storage, cross-restart guarantees, goal/curiosity changes, external tools/shell/filesystem/network, LLM authority over decisions, and any change to M14a/M14b/M14c-A/B/C semantics.

## 2. Verified target APIs (inspected before implementation)

| Candidate | Verified API used | Mutates? | Bounds / failure behavior |
|---|---|---|---|
| `focus_attention` | `WorkingMemory.add` (workspace "task_state" entry) | Yes — exactly one bounded workspace entry | Target must resolve in decision bundle; WM capacity (default 100 entries) bounds growth; throws on invalid entry input → dispatcher `failed` |
| `retrieve_memory` | `EvidenceRetriever.retrieve(request)` | No (read-only) | Handler limits `maxEpisodes≤10`, `maxSemanticKnowledge≤10` by default (config ≤1000); per-source failures already isolated inside the retriever and preserved as source statuses |
| `investigate_relationship` | `ReasoningEngine.traverseRelationships(bundle, {subjectId, predicate, maxDepth})` | No (pure over bundle) | Depth config default 2 (engine hard bound 0–10); no matching edge → `insufficient_evidence`, never invented |
| `investigate_uncertainty` | `ReasoningEngine.identifyContradictions` + `assessEvidenceStrength` | No (pure over bundle) | Scoped to candidate subject/predicate/knowledge; strength ordinal only, supporting/contradicting ids preserved |
| `gather_evidence` | Request construction only (no execution) | No | `maxPreparedPatternIds` default 20 (oversize rejected, not truncated); only bundle-resolvable targets enter the prepared request |
| `await_evidence` | None of its own — reports the M14c-C registration outcome | No | Reachable only through the eligibility gate (see §4) |
| `propose_subgoal` | None — existing M14c-A `cognitive_result` marker only | No | Marker-only by design (M14c-E) |

**AttentionSystem finding (important):** `AttentionSystem` has no focus setter. Its only public mutator besides construction is `process(observation)`, which matches/creates patterns, increments encounters, moves centroids, and persists to `PatternStore`. Replaying it from a handler would fabricate or double-count encounters and corrupt pattern learning, so it is deliberately **not** used. The verified workspace surface for an explicit internal focus marker is `WorkingMemory.add` (the same store M14c-A markers already use, with activation/capacity semantics). The focus handler validates the candidate's `targetPatternId` (and `targetConceptId` when present) against the decision bundle's patterns/episodes/concepts and refuses unresolved targets.

Candidate target shapes (actual `src/cognition/decision/types.ts`): focus carries `targetPatternId`/`targetConceptId`; retrieve carries nullable pattern/concept targets plus `knowledgeIds`; relationship carries `subject`/`predicate`/`object`/`knowledgeIds`; uncertainty carries kind, nullable subject/predicate, `relatedPatternIds`/`relatedKnowledgeIds`; gather carries nullable subject/predicate/object plus related ids. Handlers consume exactly these fields.

## 3. Handler architecture and typed outcomes

`InternalIntentionDispatcher(deps, config?)` — deps are optional capabilities (`workingMemory`, `retriever`, `reasoningEngine`); a missing capability yields an explicit `unsupported` outcome for that intention instead of a fabricated success. `dispatch(input)` never throws for input/handler problems and returns `InternalIntentionOutcome`:

```ts
{ decisionId, candidateId, intention,
  status: "handled" | "request_prepared" | "unsupported" | "invalid_input"
        | "ineligible" | "insufficient_evidence" | "failed" | "marker_only" | "duplicate",
  summary, mutatedState, evidenceRefs (deduped, capped), limitations (≤20), details }
```

Gate order inside `dispatch`: (1) structural input validation → `invalid_input`; (2) eligibility gate — evaluated candidate must exist, match the selected candidate, be `disposition: "selected"` and `eligible === true`, else `ineligible` with no handler run; (3) bounded handled-decision dedupe → `duplicate`; (4) routing by candidate type (unknown types → `unsupported`); (5) handler execution, with any throw caught → `failed`.

Config (validated integers, defaults shown): `maxRetrievalEpisodes: 10`, `maxRetrievalKnowledge: 10`, `maxRelationshipDepth: 2`, `maxPreparedPatternIds: 20`, `maxEvidenceRefs: 50`, `handledDecisionLimit: 1000` (FIFO dedupe set — the single documented bound beyond which an ancient decision id could dispatch again in-process).

Per-handler contracts:

- **focus_attention → handled/invalid_input/unsupported.** One `task_state` WorkingMemory entry per decision: content carries phase/intention/decision/candidate/targets/evidence refs, `patternIds: [targetPatternId]`, source `cognitive-runtime-intention`, no expiry (WorkingMemory's clock is wall-clock while handler `now` is observation-domain; capacity, not TTL, bounds it — documented in code). Details: working-memory entry id + targets. Pattern/attention learning state is **not** modified, and no broader task completion is claimed.
- **retrieve_memory → handled/insufficient_evidence/invalid_input/unsupported.** One `EvidenceRetriever.retrieve` seeded by the source episode and the candidate's resolved target pattern/concept with handler limits. `handled` only when evidence beyond the source episode exists; otherwise `insufficient_evidence` with source statuses preserved in details. Read-only: nothing is written to episodic/semantic/working memory, and retrieved items keep original ids/timestamps/provenance (they are the retriever's own bundle references).
- **investigate_relationship → handled/insufficient_evidence/invalid_input/unsupported.** Subject must be present in bundle knowledge/patterns/concepts (otherwise `insufficient_evidence` without calling the engine). One bounded traversal (`subjectId`, `predicate`, configured depth). `handled` only when an engine edge matches subject+predicate+object exactly; other found edges are listed in details without claiming the candidate relationship.
- **investigate_uncertainty → handled/insufficient_evidence/unsupported.** Scopes bundle knowledge by candidate subject/predicate/relatedKnowledgeIds (empty scope → `insufficient_evidence`). Runs `identifyContradictions` over that scope and, when exactly one claim is resolvable from the scoped knowledge, `assessEvidenceStrength`. Details preserve contradiction conclusion ids and, when assessed, ordinal level plus supporting/contradicting distinct counts and episode ids (capped). Uncertainty is reported, never upgraded to a confident conclusion beyond the engine's own ordinal summary.
- **gather_evidence → request_prepared/insufficient_evidence/invalid_input.** Builds a bounded request object (originating decision/candidate ids, source episode id, bundle-resolved pattern/knowledge ids, candidate subject/predicate/object, retrieval limits, operation named as prepared-not-executed). Unresolved ids are disclosed, oversized requests rejected. No retrieval executes; the summary states preparation is not gathered evidence.
- **await_evidence → handled/failed (eligible path only).** Performs no state change. With a supplied M14c-C registration outcome it reports that outcome (`registered`/`duplicate` → handled; `rejected` → failed with the lifecycle reason); without one it reports delegation to the registration path. This is the sole pending mechanism — no second store, no double counting, original cutoff untouched (the lifecycle owns it).
- **propose_subgoal → marker_only** always (when eligible): no goal/subgoal created, Curiosity/GoalSystem untouched; the M14c-A marker remains the only artifact.

## 4. The await_evidence resolution (eligibility)

DecisionSystem marks the `await_evidence` fallback `disposition: "selected"` but `eligible: false`. The dispatcher gate therefore stops it as `ineligible` — exactly like `PendingDecisionStore` rejects it as `not_eligible` — and the name alone never overrides the flag. If a future DecisionSystem ever marks `await_evidence` eligible, the same handler reports the M14c-C registration outcome with no code change to authorization. No second pending mechanism exists: pending maintenance remains exclusively `PendingDecisionStore`/`PendingDecisionLifecycle`, invoked by the runtime adapter before dispatch.

## 5. Runtime integration and ordering

Additive optional dep `intentionDispatcher` and result field `intentionOutcome` (default `null`) on `CognitiveRuntimeAdapter`. `Arcon` constructs one dispatcher over its existing `WorkingMemory`/`EvidenceRetriever`/`ReasoningEngine` and exposes it read-only as `arcon.intentionDispatcher`.

Per observation, the full order is now:

0. Pending processing for pre-existing decisions (M14c-C, isolated)
1. M14c-A bounded retrieval → 2. reasoning → 3. decision selection → 4. `cognitive_result` marker → 5. `DECISION_MADE`
6. M14c-C pending registration of the newly selected decision (isolated)
7. **M14c-D intention dispatch (isolated):** exactly once for the selected candidate, with the decision, its evaluated candidate, the original bundle, reasoning results, source episode, monotonic `now`, and the registration outcome from step 6.

Consequences: handlers only ever see eligible selected decisions whose pending state already exists; a decision is never evaluated by its own handler against its source episode (handlers receive the decision-time bundle, and temporal outcome evaluation remains the M14c-C path at step 0 of later observations); duplicate-episode invocations return before step 7 (duplicate guard intact, `intentionOutcome: null`); `failed`/`invalid_input` handler outcomes add one limitation line, while the expected `ineligible` await fallback is carried only in the outcome field (no noise on the normal no-decision path). When no dispatcher is injected (existing tests/doubles), behavior is byte-identical to M14c-C apart from the new null field.

## 6. Safety, bounds, and failure isolation

- **No recursion:** handlers call only `WorkingMemory.add`, `EvidenceRetriever.retrieve`, and pure `ReasoningEngine` operations. Nothing calls `Arcon.observe()`, records episodes/predictions, publishes observation events, or re-dispatches (Arcon integration test proves episode count is unchanged by dispatch and increments by exactly one per real `observe()`).
- **Bounds:** one handler execution per dispatch; per-decision dedupe set (bounded FIFO); retrieval/depth/request/refs caps in §3; no retries, timers, queues, or loops beyond the engines' own bounded internals.
- **Isolation:** handler throws → `failed` outcome (dispatcher catch, console.error, structured summary); dispatcher defects → adapter catch → limitation, normal decision result preserved; missing capability → `unsupported`. Focus is the only mutating handler and its single WM add is validated before mutation; a failure there cannot corrupt episodes, patterns, pending records, or other handlers (tested: retriever failure followed by successful focus on the same dispatcher).
- **Provenance:** evidence refs are carried deduped and capped with original source/sourceId; retrieved bundles pass through untouched; derived reasoning conclusions keep engine ids/statements and are reported as engine outputs, never as observed facts; missing evidence yields `insufficient_evidence`, never a negative fact; chronological order is never presented as causation (no new temporal logic was introduced at all).

## 7. Tests executed

All tests use in-memory fixtures or temporary databases.

| Command | Result |
|---|---|
| `npx vitest run tests/InternalIntentionHandlers.test.ts` | **28 passed, 0 failed** (exit 0) |
| `npx vitest run tests/EpisodicMemory.test.ts tests/TemporalEvidenceAdapter.test.ts tests/PendingDecisionLifecycle.test.ts tests/OutcomeEvaluator.test.ts tests/DecisionSystem.test.ts tests/EvidenceRetriever.test.ts` | **199 passed, 0 failed** (exit 0) |
| `npx vitest run tests/CognitiveRuntimeAdapter.test.ts tests/CognitiveRuntimeIntegration.test.ts tests/FailureIsolation.test.ts tests/ReasoningEngine.test.ts tests/Attention.test.ts tests/WorkingMemory.test.ts` | **91 passed, 0 failed** (exit 0) |
| `npx tsc --noEmit --skipLibCheck` | exit 1, **841** diagnostics vs 816 M14c-C baseline (+25 configuration-class TS1295/TS1287 lines in new/changed files); **zero semantic errors in any M14c-D changed file** |

New-test coverage: dispatch mapping for all seven intentions plus unknown; eligibility gate (ineligible/deferred) and invalid input/now; config bounds; duplicate dispatch; handler-failure isolation with unrelated-handler recovery; focus valid/invalid-target/missing-workspace; bounded retrieval with provenance + source-status preservation, insufficient retrieval, targetless rejection; relationship confirmed/missing-object/absent-subject (engine spy proves no call); uncertainty with contradicting ids preserved and empty-scope insufficiency; gather preparation (retriever spy proves no execution, unresolved ids disclosed), oversize rejection, ungrounded insufficiency; await eligible-registered/eligible-rejected/ineligible-fallback; propose_subgoal marker-only with no goal/task entries; runtime wiring (handled focus after marker/event/registration exactly once, dispatcher-throw isolation, no-dispatcher default); Arcon temp-database no-recursion/no-duplicate-episode proof. Regression batches cover M14a–M14c-C plus Attention/WorkingMemory.

Intentionally **not** run: the full suite (rewrites tracked test-database artifacts; all touched surfaces ran on temp/in-memory databases), and no model/GPU tests.

## 8. TypeScript diagnostics

Command: `npx tsc --noEmit --skipLibCheck`, exit 1 (repository-wide, pre-existing). Baseline entering M14c-D: 816 (M14c-C final). Final: **841**. Delta +25 is entirely the pre-existing TS1295/TS1287 module-configuration class that every repository file produces (new files/imports), verified by filtering changed files for all other codes: **zero semantic diagnostics in any M14c-D changed file** (one exhaustive-switch narrowing, two exact-optional-property, one mock-tuple, and one source-status shape error found during development were fixed and re-verified; tests pass with a successful type-level run in the filtered view). No configuration migration was performed. A passing targeted test run is not claimed as a successful repository-wide typecheck.

## 9. Known limitations

- `focus_attention` marks workspace focus only; it does not (and safely cannot, with today's AttentionSystem) steer pattern-level attention learning. If a future milestone adds a verified focus API to AttentionSystem, the handler should migrate to it.
- `retrieve_memory`/`investigate_*` results are returned in the outcome record for the caller/future milestones; they are not fed back into a second reasoning/decision round within the same observation (that would change M14c-A ordering semantics and risk loops).
- `gather_evidence` preparation is inert by design; executing prepared requests is a later integration decision.
- The await handler is dormant for the current fallback-only `await_evidence` (ineligible by contract) — implemented and tested for the eligible shape, active only if DecisionSystem's contract changes.
- Handled-decision dedupe is process-local FIFO (default 1000), consistent with the M14c-C tombstone limitation.

## 10. Files changed

New: `src/cognition/runtime/InternalIntentionHandlers.ts`, `tests/InternalIntentionHandlers.test.ts`, `docs/experiments/M14C_D_INTERNAL_INTENTION_HANDLING_REPORT.md`.
Modified (all additive): `src/cognition/runtime/types.ts` (optional dep + result field), `src/cognition/runtime/CognitiveRuntimeAdapter.ts` (isolated stage 7), `src/cognition/runtime/index.ts` (export), `src/core/Arcon.ts` (construction/exposure/wiring), `docs/ARCON_ROADMAP_v2.md`, `docs/TESTING.md`. No M14a/M14b/M14c-A/B/C implementation file was modified.

## 11. Acceptance criteria

1. Every implemented handler uses a verified existing API — ✅ §2 (focus deliberately via WorkingMemory, with the AttentionSystem constraint documented). 2. Inputs/outputs/bounds explicit — ✅ §3 typed outcomes + config. 3. Unsupported intentions marker-only — ✅ propose_subgoal `marker_only`, unknown `unsupported`, missing capability `unsupported`. 4. Eligibility cannot be bypassed — ✅ dispatcher gate + DecisionSystem flag (§4). 5. Pending behavior reuses M14c-C — ✅ await handler performs no state change; registration ordering (§5). 6. Temporal behavior reuses M14c-B — ✅ no new temporal code; outcome evaluation remains the lifecycle path. 7. No recursive observation processing — ✅ §6 + Arcon test. 8. Provenance preserved — ✅ §6/§7 tests. 9. Failures isolated — ✅ dispatcher + adapter catches, tested. 10. M14a–M14c-C regressions pass — ✅ 199 + 91 (§7). 11. New handler tests pass — ✅ 28. 12. Documentation distinguishes implemented vs planned — ✅ this report + roadmap. 13. No unrelated changes lost — ✅ §12.

## 12. Git state and M14c-E readiness

Preflight: branch `main`, HEAD `1205aa740eadca1a141fed61c9eea931681f17eb`, with the complete unstaged M14c-C delta present (7 modified, 4 untracked) — preserved untouched. Final M14c-D delta (all unstaged): the 3 new + 6 modified paths in §10, on top of the intact M14c-C delta. Nothing staged, committed, pushed, reset, cleaned, stashed, restored, branch-switched, or deleted; test runs used temp/in-memory databases only.

**M14c-E readiness:** Ready to begin. Guarded subgoal creation can now consume `propose_subgoal` selections that are already marker-recorded, pending-registered when eligible, and explicitly handed off as `marker_only` by M14c-D — the seam M14c-E needs is in place without M14c-D having created any goal. M14c as a whole is **not** complete (M14c-E and M14c-F remain).
