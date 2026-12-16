# M14c-E Guarded Subgoal Creation — Blocked Report

**Milestone:** M14c-E (Guarded subgoal creation)
**Verdict:** **BLOCKED** — the existing `CuriositySystem`/`GoalSystem` contracts cannot support safe subordinate goal creation. Marker-only behavior for `propose_subgoal` is preserved exactly as delivered by M14c-D; no goal or subgoal is created by any path exercised here.
**Repository:** `Arcon-new`, branch `main`, HEAD `1205aa740eadca1a141fed61c9eea931681f17eb` (unchanged; no commit/push/staging performed)
**Governing documents:** `docs/ARCON_ROADMAP_v2.md` §8 (conditional milestone), `docs/ARCON_CORE_PRINCIPLE_v2.md`

## 1. Objective and scope

Decide whether an eligible `propose_subgoal` decision may create a real subordinate goal through existing deterministic Arcon systems, under guards for eligibility, evidence sufficiency/contradiction, valid parent, deduplication, capacity, hierarchy depth/recursion, and provenance — or whether those contracts cannot support safe creation, in which case M14c-E must preserve marker-only behavior and report blocked (roadmap §8).

Explicitly out of scope and not implemented: recursive autonomous planning, task execution, external tools, new persistent goal stores, a replacement `CuriositySystem`/`GoalSystem`, model-generated direct authorization, LLM adapter promotion, and M14c-F verification.

## 2. What was inspected (actual contracts)

| Contract | Actual behavior (verified in source) |
|---|---|
| `ProposeSubgoalCandidate` (`src/cognition/decision/types.ts:81-87`) | Carries only `parentGoalId`, `description`, `targetPatternId`, `targetConceptId` plus the shared base (`evidenceRefs`, `reasoningResultIds`, `conclusionIds`, `reason`). No motivation signals, no completion criteria, no priority, no depth. |
| Generation (`src/cognition/decision/DecisionSystem.ts:469-479`) | Created **only** when an `evidence_strength` conclusion is `strong` **and** `goalMatchesClaim` against a resolved non-null goal; `parentGoalId = goal.id`. Strong-unrelated instead yields `focus_attention`. |
| Eligibility (`DecisionSystem.ts:141-162`) | Hard-blocked while any contradiction/disputed conclusion exists; ineligible with zero evidence refs or below the selection-utility threshold. The dispatcher gate separately requires `eligible === true` + `disposition: "selected"` (`InternalIntentionHandlers.ts:185-200`). |
| `CuriosityProposal` (`src/cognition/motivation/CuriositySystem.ts:19-29`) | Requires a curiosity `type` (5 signal-derived kinds), `target`, `evidence.episodeIds`, **`evidence.signalValues: MotivationSignals`**, **`motivationSnapshot`**, `priority`, `proposedAt`. None of the signal fields exist on a `propose_subgoal` candidate. |
| Proposal factory (`CuriositySystem.ts:72-141` + private constructors `:244-409`) | The only public factory is `evaluateAndPropose(episode, pattern, concept, semanticKnowledge, signals, snapshot)`, gated by signal thresholds (e.g. novelty > 0.7 with encounters ≤ 2), a priority floor, an active-count cap over its own proposal list, a 1-hour recent-similar window, and GoalSystem target+episode deduplication (`:153-226`). All concrete constructors are private. |
| `Goal` (`src/cognition/goals/GoalSystem.ts:10-28`) and `goals` table (`:110-135`) | **No parent/depth/root fields.** A goal is a flat record; there is no hierarchy representation to attach a subordinate to, validate depth against, or propagate completion through. |
| `createFromProposal(proposal)` (`GoalSystem.ts:311-350`) | The only curiosity-sourced creation path. Performs **no validation** of the proposal (empty evidence still creates a goal; `createdFromEpisodeId` becomes `null`), sets `status: "active"` immediately, `source: "curiosity"`, `metadata: {}` (any parent reference would be discarded), and infers completion criteria from the curiosity type (`:352-406`). No deduplication beyond primary-key upsert by proposal id. |
| `createUserGoal(...)` (`GoalSystem.ts:408-455`) | The only other creation path. Hard-codes `source: "user"`, `status: "proposed"`, empty `evidenceEpisodeIds`, `motivationSnapshot: null`, `createdFromEpisodeId: null`. Using it for an internally generated subgoal would misattribute provenance to the user and drop all decision/evidence binding. |
| Capacity (`CuriositySystem.ts:87-90`, `GoalSystem.ts:530-545`) | Two disjoint, non-subgoal-aware caps: curiosity counts `status === "active"` in its own list (proposals are never transitioned to `active` in the Arcon flow — `updateProposalStatus` has no callers — so this cap does not bound created goals); GoalSystem evicts only oldest completed/abandoned goals over 100 and silently exceeds the cap when none are removable. No per-parent, depth, or creation-rate bound exists. |
| Runtime reachability (`CognitiveRuntimeAdapter.ts:179-185,212`; `EvidenceRetriever.ts:264-277`) | The wired adapter retrieves with `{currentEpisode, episodeId, patternIds}` — **no `goal`/`goalId`** — so `bundle.goal` is always `null`, `DecisionSystem` resolves `goal = null`, and `propose_subgoal` is **never generated from `Arcon.observe()`**. There is also no goal selector that would choose which active goal a future retrieval should be seeded with. |
| Dispatcher deps (`InternalIntentionHandlers.ts:127-134`) | `workingMemory`, `retriever`, `reasoningEngine` only. No `GoalSystem`/`CuriositySystem` access exists at the seam, and `propose_subgoal` returns `marker_only` without consulting either (`:227-235`). |

## 3. Why every creation path was rejected

1. **Fabricate a `CuriosityProposal` from the candidate** — rejected. It would require inventing `MotivationSignals`/`MotivationSnapshot`/`priority` values the candidate does not carry, choosing one of five curiosity types arbitrarily, and synthesizing a rationale. That is exactly the prohibited bypass of curiosity semantics. `createFromProposal` would then store it as an immediately-`active`, curiosity-sourced, top-level goal with type-inferred completion criteria and `metadata: {}` — the parent link, decision id, and candidate description semantics would be lost or misrepresented.
2. **Re-run `CuriositySystem.evaluateAndPropose` at dispatch time** — rejected. The dispatcher lacks the pipeline's prediction/learning inputs `MotivationSystem.evaluate` needs; Arcon already ran motivation→curiosity→goal creation earlier in the same observation, so a second evaluation would (a) duplicate side effects (motivation history, proposal list) and (b) be suppressed by the existing recent-similar/GoalSystem deduplication or produce proposals unrelated to the candidate's target/description/parent. A proposal so produced is not decision-bound: its existence would not be tied to the actual eligible selected candidate.
3. **`createUserGoal` + parent stored in `metadata`** — rejected. It misattributes the goal to `source: "user"`, records no evidence episodes or motivation, and stores hierarchy in free-form metadata that `GoalSystem`/`GoalEvaluator` do not interpret: the "subgoal" would be evaluated and completed as an independent top-level goal, with no GoalSystem parent validation, depth limit, or completion propagation. Inventing those rules in the dispatcher would create a shadow hierarchy outside the authoritative system.
4. **Direct `GoalSystem` mutation / new sub-model** — rejected as out of scope: no new goal store, no replacement `GoalSystem`, no hierarchy schema may be introduced under this milestone's contract ("through existing deterministic Arcon systems").

Net effect if any of the above were used: duplicates could be created per repeated decision (GoalSystem upsert is by proposal id only; decision-key deduplication lives in `DecisionSystem`'s bounded in-memory history and gates selection, not creation), capacity/depth would be unbounded by any authoritative rule, and a created goal would be executed/evaluated as top-level by `GoalEvaluator` with criteria unrelated to the candidate. That fails the milestone's own safety conditions.

## 4. Typed outcomes: current mapping (no creation attempted)

No creation path is authorized, so `created` is never reported (success may only be reported after `GoalSystem` confirms creation, and no confirmation API for subgoals exists). The preserved outcome vocabulary maps the required distinctions as follows; no new success semantics were introduced:

| Required outcome | Current disposition |
|---|---|
| `created` | **Unreachable.** `propose_subgoal` → `marker_only` (dispatcher), `mutatedState: false`. |
| `blocked` | The milestone verdict itself; represented in code by the preserved `marker_only` status and summary (updated to cite this report). |
| `duplicate` | Returnable: second dispatch of the same decision → `duplicate` (process-local handled set); repeated decisions are also ineligible via `DecisionSystem` decision-key history. |
| `ineligible` | Gate: `eligible !== true` or not `selected` → `ineligible`, no handler runs. |
| `insufficient_evidence` | Decided at the `DecisionSystem` layer (zero refs → ineligible; only `strong` goal-related evidence generates the candidate). The dispatcher does not re-decide evidence sufficiency for creation because no creation exists to guard. |
| `contradictory_evidence` | `DecisionSystem` hard-blocks `propose_subgoal` eligibility under contradiction/disputed conclusions (tested below); dispatcher sees the resulting `ineligible`. |
| `invalid_proposal` / `invalid_parent` / `capacity_limit` | Not applicable: no proposal is constructed, no parent is consulted, and no capacity is consumed. Nonexistent/completed parents dispatch harmlessly as `marker_only` (tested). |
| `unsupported` | Reserved for unknown intentions / missing handler capabilities (unchanged). |
| `failed` | Handler throws are caught → `failed`; propose handler cannot throw on goal state because it touches none. |

## 5. What was changed

Production change is documentation-only in behavior:

- `src/cognition/runtime/InternalIntentionHandlers.ts`: the `propose_subgoal` comment and outcome summary now record the M14c-E blocked verdict instead of deferring to a future milestone. Status (`marker_only`), `mutatedState: false`, evidence refs, and all other handlers are unchanged. `CuriositySystem`, `GoalSystem`, `DecisionSystem`, the runtime adapter, and `Arcon` wiring are **not** modified.
- New: `tests/GuardedSubgoalCreation.test.ts` (9 tests, §6).
- Docs: this report, `docs/ARCON_ROADMAP_v2.md`, `docs/TESTING.md`.

## 6. Tests executed

All tests use in-memory fixtures or temporary databases (`GoalSystem`/`Arcon` on `mkdtemp` paths).

| Command | Result |
|---|---|
| `npx vitest run tests/GuardedSubgoalCreation.test.ts` | **9 passed, 0 failed** (exit 0) |
| `npx vitest run tests/InternalIntentionHandlers.test.ts tests/DecisionSystem.test.ts tests/OutcomeEvaluator.test.ts tests/EvidenceRetriever.test.ts tests/ReasoningEngine.test.ts tests/TemporalEvidenceAdapter.test.ts tests/PendingDecisionLifecycle.test.ts tests/EpisodicMemory.test.ts tests/GoalSystem.test.ts tests/CuriositySystem.test.ts` | **295 passed, 0 failed** (exit 0) |
| `npx vitest run tests/CognitiveRuntimeAdapter.test.ts tests/CognitiveRuntimeIntegration.test.ts tests/FailureIsolation.test.ts tests/Attention.test.ts tests/WorkingMemory.test.ts tests/MotivationGoalsIntegration.test.ts` | **78 passed, 0 failed** (exit 0) |
| `npx tsc --noEmit --skipLibCheck` | exit 1, **857** diagnostics vs 841 M14c-D baseline (**+16**, all TS1295 module-configuration lines in the new test file); **zero semantic errors in any M14c-E changed file** |

New-test coverage: eligible `propose_subgoal` with a real active parent in a temporary `GoalSystem` creates nothing (count/descriptions/target lookup unchanged, no WM goal/task entries, no curiosity proposals); nonexistent and completed parents are harmless; ineligible shape stopped at the gate; duplicate dispatch creates nothing; `focus_attention` still handled after a marker-only propose on the same dispatcher; real `DecisionSystem` + manual strong conclusion with a real parent selects an eligible `propose_subgoal` (the decision seam works) yet dispatch still creates no goal; without a goal, strong evidence generates `focus_attention`, never `propose_subgoal` (the runtime reachability gap); contradiction hard-blocks `propose_subgoal` eligibility at the `DecisionSystem` layer; `Arcon` temp-database wiring creates no goal and no episode.

Intentionally **not** run: the full suite (rewrites tracked test-database artifacts; all touched surfaces ran on temp/in-memory databases), and no model/GPU tests.

## 7. TypeScript diagnostics

Command: `npx tsc --noEmit --skipLibCheck`, exit 1 (repository-wide, pre-existing). Baseline entering M14c-E: 841 (M14c-D final). Final: **857**. Delta +16 is entirely TS1295 configuration-class lines in `tests/GuardedSubgoalCreation.test.ts` (verified by code grouping: 16× TS1295 in that file); `src/cognition/runtime/InternalIntentionHandlers.ts` retains only its 2 pre-existing TS1287 lines. **Zero semantic diagnostics in any M14c-E changed file.** No configuration migration was performed. A passing targeted test run is not claimed as a successful repository-wide typecheck.

## 8. Prerequisites to unblock M14c-E (future milestone)

Guarded creation can be revisited only after `GoalSystem`/`CuriositySystem` grow an authoritative subordinate contract, minimally: (1) a `parentGoalId`/depth representation on `Goal` (schema + serialization) with GoalSystem-side validation (parent exists, is active/non-terminal, compatible target); (2) a decision-bound creation API on `GoalSystem` (not `createUserGoal`, not a fabricated `CuriosityProposal`) that validates evidence binding, deduplicates against existing goals by a stable candidate/decision key with durable idempotency, enforces per-parent/depth/capacity bounds, and returns the confirmed goal; (3) a public `CuriositySystem` decision-bound proposal constructor **or** an explicit decision that subgoals are not curiosity proposals, with provenance fields for decision/candidate/evidence refs; (4) runtime goal seeding (which active goal `EvidenceRetriever`/`DecisionSystem` should resolve) so `propose_subgoal` is reachable from `Arcon.observe()`; (5) `GoalEvaluator` semantics for subgoals (criteria derivation and parent/child completion relationship). Until then, any creation would bypass authoritative invariants.

## 9. Files changed

New: `tests/GuardedSubgoalCreation.test.ts`, `docs/experiments/M14C_E_GUARDED_SUBGOAL_CREATION_REPORT.md`.
Modified: `src/cognition/runtime/InternalIntentionHandlers.ts` (comment + `propose_subgoal` summary text only; file is part of the still-uncommitted M14c-D delta), `docs/ARCON_ROADMAP_v2.md`, `docs/TESTING.md`. No other production file was modified; adapters, weights, datasets, logs, checkpoints, evaluation outputs, and tracked database artifacts were not touched.

## 10. Git state and M14c-F readiness

Preflight: branch `main`, HEAD `1205aa740eadca1a141fed61c9eea931681f17eb`, with the complete unstaged M14c-C/M14c-D delta present (7 modified, 6 untracked at preflight) — preserved untouched. Final delta adds the 2 new M14c-E files plus the comment/summary edit inside the untracked M14c-D `InternalIntentionHandlers.ts`, on top of the intact prior delta. Nothing staged, committed, pushed, reset, cleaned, stashed, restored, branch-switched, or deleted; test runs used temp/in-memory databases only.

**M14c-F readiness:** Ready to begin as integrated Beta verification of the M14c-A→D runtime with `propose_subgoal` explicitly marker-only. M14c-F should verify the complete lifecycle (observation → retrieval/reasoning → decision → marker/event → pending registration/evaluation → intention handling) including the documented limitation that `propose_subgoal` neither is generated by the wired runtime (no goal seeding) nor creates goals (no subordinate contract). Subgoal creation remains blocked pending the §8 prerequisites; it is not required for M14c-F.
