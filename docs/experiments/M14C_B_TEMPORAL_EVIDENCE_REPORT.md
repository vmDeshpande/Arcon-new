# M14c-B Temporal Evidence Adapter — Implementation Report

**Milestone:** M14c-B (Temporal Evidence Adapter)
**Verdict:** COMPLETE (all acceptance criteria demonstrated; see §10)
**Repository:** `Arcon-new`, branch `main`, HEAD `86f311871acdeadc5f2f0a08bd48ce6328df9e99` (unchanged; no commit/push/staging performed)
**Governing documents:** `docs/ARCON_ROADMAP_v2.md` §5, `docs/ARCON_CORE_PRINCIPLE_v2.md`

## 1. Objective and summary

Give outcome evaluation trustworthy observations that genuinely occurred after a decision was made, without confusing relevance-filtered retrieval, sorted results, missing records, or incomplete history with chronological continuity.

Delivered: a bounded, read-only `TemporalEvidenceAdapter` (`src/cognition/decision/TemporalEvidenceAdapter.ts`, exported from `src/cognition/decision/index.ts`) plus one minimal, additive storage scan on `EpisodicMemory` (`getEpisodesAfterTimestamp`). The adapter retrieves episodes strictly after a decision-time cutoff, validates timestamps at the boundary, returns deterministic chronological order, and reports an honest continuity status (`contiguous` / `filtered` / `unknown`, reusing the existing M14b `SequenceContinuity` type).

M14c-C (pending-decision lifecycle), M14c-D (intention handlers), M14c-E (guarded subgoal creation), and M14c-F (integrated Beta verification) were **not** implemented. No pending state is retained, no intention is executed, no goal is created, and no new database table, migration, or persistence was introduced. The M14c-A observation lifecycle and M14a `EvidenceRetriever` semantics are unchanged (no production wiring of the new adapter into `Arcon.observe()`; M14c-C will consume it).

## 2. Inspection findings (actual contracts, verified in source)

1. **Canonical episode timestamp:** `Episode.timestamp` (`src/memory/EpisodicMemory.ts`), copied unchanged from `Observation.timestamp` in `record()` and stored in the `episodes.timestamp` column (`INTEGER NOT NULL`, indexed). The separate `created_at` column (EpisodicMemory's `now()`, default `Date.now`) is not part of the returned `Episode` and plays no role in eligibility or ordering.
2. **Unit:** there is **no unit field anywhere** in `Episode`/`Observation`. Timestamps are plain finite numbers preserved exactly as supplied (no conversion, no rounding — a fractional value such as `2000.5` survives storage and retrieval). In practice real observations are stamped with `Date.now()` (epoch milliseconds), and tests also use small synthetic values. The enforced invariant is "finite number" (`record()` and `OutcomeEvaluator` agree), not a specific unit or integer type.
3. **Creation:** callers create `Observation` objects (`Arcon.observe()` receives them; examples use `Date.now()`). `EpisodicMemory.record()` copies `observation.timestamp` into both the column and the nested observation JSON.
4. **Decision cutoff:** `DecisionResult.createdAt` (number). `OutcomeEvaluator` defaults its temporal cutoff to `decision.createdAt`; an explicit `evaluationCutoff` earlier than `createdAt` is rejected.
5. **Same unit/clock basis?** Guaranteed **only in the integrated M14c-A path**: `CognitiveRuntimeAdapter` constructs its `DecisionSystem` with a monotonic clock `() => lastNow ?? 0` where `lastNow` is the maximum finite observation timestamp seen, so integrated `createdAt` values live in the observation-timestamp domain. A standalone `DecisionSystem` defaults to `Date.now()`; its `createdAt` is compatible only if observations use that same clock domain. The adapter therefore requires cutoffs in the observation-timestamp domain (see §4) and refuses to guess or convert when a caller declares a different domain.
6. **Bounded range query:** pre-existing `getByTimestampRange(start, end, {limit})` applies SQL `LIMIT` (default 100, positive-integer validation, no hard maximum) with inclusive bounds (`>=`, `<=`). It cannot express strict-after semantics or completeness.
7. **Ordering:** `getByTimestampRange` orders `timestamp ASC, id ASC`; `getRecent`/`getByPatternId` order `timestamp DESC, id DESC`. There is no sequence column; `id` (UUID, primary key) is the existing secondary key. The new scan uses the range order `(timestamp ASC, id ASC)`.
8. **Silent drops:** yes — `deserializeEpisodeSafe()` swallows all deserialization errors and the list queries simply omit such rows. A timestamp column containing a non-numeric value is likewise returned unvalidated by the old paths. Callers of the old APIs cannot distinguish complete from partially deserialized results.
9. **Completeness signal:** none existed. This is why one minimal additive API was added (§3): the old query surface cannot prove whether rows were dropped or a limit truncated the interval, and requirement 9 of the acceptance criteria (continuity only when guaranteed) cannot be met honestly without it.
10. **OutcomeEvaluator needs:** subsequent episodes carrying finite `Episode.timestamp` strictly greater than the cutoff (default `decision.createdAt`), excluding original episodes; a caller-declared `continuity` (default `unknown`); prediction matching is conclusive only for `contiguous`. All of this is preserved unchanged — the adapter's `continuity` value feeds that parameter directly (verified by integration tests).

## 3. Files created or modified

| Path | Change |
|---|---|
| `src/cognition/decision/TemporalEvidenceAdapter.ts` | **New.** `TemporalEvidenceAdapter`, request/result/diagnostics types, limit/domain constants |
| `src/memory/EpisodicMemory.ts` | Additive `EpisodesAfterTimestampResult` + `getEpisodesAfterTimestamp(cutoff, {limit})` bounded strict-after scan with malformed-row counting. No existing method changed. |
| `src/cognition/decision/index.ts` | One export line for the adapter |
| `tests/TemporalEvidenceAdapter.test.ts` | **New.** 40 focused tests (fake-source boundary, real temp-database storage, OutcomeEvaluator integration) |
| `docs/experiments/M14C_B_TEMPORAL_EVIDENCE_REPORT.md` | **New.** This report |
| `docs/ARCON_ROADMAP_v2.md` | Minimal status update marking M14c-B complete → ready for M14c-C (after criteria passed) |
| `docs/TESTING.md` | One inventory row for the new test file |
| `docs/experiments/LLM1_PILOT_V03_REPORT.md` | Documentation-only forensic correction (§9); pre-existing untracked file, edited in place |

No other production file was modified. `EvidenceRetriever`, `CognitiveRuntimeAdapter`, `Arcon.observe()`, `DecisionSystem`, and `OutcomeEvaluator` are untouched.

## 4. Adapter API and temporal contract

```ts
new TemporalEvidenceAdapter(source) // source: EpisodicMemory or any TemporalEpisodeSource
adapter.retrieveAfterCutoff({ cutoff, domain?, limit? })
adapter.retrieveAfterDecision({ createdAt }, { limit?, domain? })
```

Result:

```ts
{
  episodes: Episode[],          // validated, strictly-after, cloned snapshots
  cutoff: number,               // effective cutoff used, preserved exactly
  timestampDomain: "observation-timestamp",
  continuity: "contiguous" | "filtered" | "unknown",
  limit: number,                // effective limit
  limitReached: boolean,        // true iff truncation may have omitted eligible rows
  diagnostics: {
    duplicateEpisodeIds, invalidTimestampEpisodeIds,
    excludedAtOrBeforeCutoffEpisodeIds, invalidEpisodeCount,
    malformedDroppedCount, scannedRowCount
  },
  limitations: string[]
}
```

Contract points:

- **Strict cutoff:** eligibility is `episode.timestamp > cutoff`, applied in SQL (`WHERE timestamp > ?`) and re-validated at the adapter boundary. At-or-before episodes returned by a misbehaving source are excluded, reported in diagnostics, and downgrade continuity to `unknown` (source-contract violation).
- **Cutoff validation:** must be a finite `number` (`NaN`, infinities, numeric strings, `null`/missing are rejected with an error). The wall clock is never substituted. An explicit `domain` other than `"observation-timestamp"` is rejected rather than converted; omitting `domain` asserts the documented precondition that the caller supplies an observation-domain cutoff (as integrated M14c-A decisions do).
- **Timestamp validation:** episodes whose timestamp is missing, non-numeric, or non-finite are excluded and reported — never coerced (e.g. `"2000"` does not become `2000`). Valid values are preserved exactly, including fractions.
- **Ordering/identity:** `(timestamp ASC, id ASC)`, re-sorted at the boundary so output is deterministic for any source order and stable across repeated calls. Equal timestamps with distinct ids are all retained; `id` is a repeatability tie-breaker only and implies no causal order. Duplicate ids (impossible in the real store due to the primary key, possible from other sources) resolve deterministically — first in `(timestamp, id)` order wins — are reported in diagnostics, and force `unknown`.
- **Bounds:** caller limit default 100 (matching `EpisodicMemory`'s default and the roadmap's provisional 100-episode window), hard maximum 1000 (matching `EvidenceRetriever`'s ceiling); non-integer, `< 1`, or `> 1000` limits are rejected. The storage scan fetches at most `limit + 1` raw rows (`scannedRowCount ≤ limit + 1` proves an exact-fit vs truncated distinction without loading history). No caching, no persistence, no N+1 (single query per call).
- **Storage errors:** propagate as a thrown `TemporalEvidenceAdapter episode retrieval failed: …` error with no fabricated result, consistent with `EpisodicMemory`/`DecisionSystem`/`OutcomeEvaluator` throwing on invalid input; isolation on the observation path remains the caller's (M14c-C) responsibility, as with M14c-A substages.

## 5. Completeness guarantees — what can and cannot be proven

The new storage scan returns, for rows with `timestamp > cutoff` ordered `(timestamp ASC, id ASC)`: valid episodes (at most `limit`), `scannedRowCount` (raw rows fetched, at most `limit + 1`), `malformedDroppedCount` (rows in the scanned window whose JSON failed to deserialize **or** whose timestamp column is not a finite number), and `hasMore` (a raw probe row exists beyond `limit`).

Continuity is decided conservatively, in this precedence:

1. **`unknown`** if any uncertainty is present: malformed rows dropped (> 0), invalid/missing episode timestamps or ids at the boundary, duplicate ids, at/before-cutoff episodes returned by the source, or missing/invalid scan metadata, or a malformed scan result entirely.
2. **`filtered`** otherwise if the scan was truncated (`hasMore`, or more valid episodes than the limit) — the result is a known chronological prefix, not the complete interval.
3. **`contiguous`** only otherwise: the complete stored interval `(cutoff, ∞)` was retrieved within the limit with no dropped, invalid, duplicate, or truncated records. An empty result is `contiguous` under exactly these conditions (the SQL scan proved no eligible stored rows exist), and `unknown`/`filtered` when it cannot.

What `contiguous` does **not** claim: that observations were never lost before they were recorded, that timestamp gaps are impossible, or that equal-time episodes have a causal order. Adjacency means "consecutive stored episodes after the cutoff", the same meaning `OutcomeEvaluator` uses. Sorting alone never produces `contiguous` (see the sorted-but-dropped-rows test).

Known limitation carried forward honestly: malformed rows **beyond** the scanned `limit + 1` window are not counted (the scan is bounded by design), but any case where truncation interacts with drops is already `unknown`/`filtered`, never `contiguous`, so no false completeness claim can arise. The pre-existing list APIs (`getRecent`, `getByPatternId`, `getByTimestampRange`) still silently omit malformed rows; only the new scan exposes the count. Fixing those APIs' reporting is deferred as out of M14c-B scope (they would change M14a behaviour).

## 6. Tests run

All tests used in-memory fixtures or temporary databases (no tracked database artifacts touched).

| Command | Result |
|---|---|
| `npx vitest run tests/TemporalEvidenceAdapter.test.ts` | **40 passed, 0 failed** (exit 0) |
| `npx vitest run tests/EpisodicMemory.test.ts tests/OutcomeEvaluator.test.ts tests/DecisionSystem.test.ts tests/EvidenceRetriever.test.ts` | **125 passed, 0 failed** (exit 0) |
| `npx vitest run tests/CognitiveRuntimeAdapter.test.ts tests/CognitiveRuntimeIntegration.test.ts tests/FailureIsolation.test.ts tests/ReasoningEngine.test.ts` | **59 passed, 0 failed** (exit 0) |
| `npx tsc --noEmit --skipLibCheck` | exit 1, 778 diagnostics repo-wide (pre-existing configuration/tooling debt, TS1295/TS1287 class and other pre-existing findings in untouched files); **zero semantic (non-configuration-class) errors in any M14c-B changed file** |

Coverage of the required 26 cases: cutoff strictness incl. mixture and invalid/unit-mismatched cutoffs (fake source + real SQL); deterministic ordering, equal-timestamp tie-break, equal-time retention, duplicate handling, repeat-call stability; missing/invalid timestamps (`undefined`, `NaN`, `Infinity`, numeric string, `null`) without coercion, fractional preservation; malformed JSON rows and non-numeric timestamp columns over a real temp database (after-cutoff blocks `contiguous`, before-cutoff does not pollute the interval); missing scan metadata and malformed scan results → `unknown`; empty-history completeness only via the proving scan; genuine completeness → `contiguous` (including exact-fit at limit); truncation → `filtered`/`limitReached` (fake `hasMore` and real storage); sorted-but-incomplete → not `contiguous`; storage-level boundedness (`scannedRowCount ≤ limit + 1`, single bounded source call with the caller limit); hard-max limit rejection; OutcomeEvaluator integration (pre/at-cutoff patterns cannot confirm a prediction, empty evidence → `awaiting_evidence` never failure, `filtered` evidence downgrades to `inconclusive` never success/failure); storage-error propagation and constructor validation. Cases 24–25 (M14a/M14c-A unchanged) are demonstrated by the regression rows above rather than duplicated tests.

Intentionally **not** run: the full test suite (it rewrites tracked/ignored `data/test-*.db` artifacts; targeted suites above use temp/in-memory databases and cover every touched surface), and no v0.3 model evaluation, scenario, or training code (no GPU/model work in this milestone).

## 7. Interaction boundaries preserved

- M14a `EvidenceRetriever`: untouched; its tests pass unchanged (125-test batch includes `EvidenceRetriever.test.ts`).
- M14c-A `CognitiveRuntimeAdapter`/`Arcon.observe()`: untouched; marker-only behaviour, `DECISION_MADE` publication, monotonic observation clock, and per-substage failure isolation pass unchanged (59-test batch).
- `OutcomeEvaluator`: untouched. The adapter supplies its existing inputs (`episodes` + `continuity`); no lifecycle binding of decisions to later observations was added (that is M14c-C), no `OutcomeEvaluation` is fabricated, and missing/uncertain evidence cannot become success or failure through this adapter (tested).

## 8. Known limitations and deferred work

- Timestamp **unit is by convention, not by schema**: the observation-timestamp domain must be asserted by callers. Integrated M14c-A decisions satisfy it by construction; standalone `Date.now()` decisions are compatible only with `Date.now()`-domain observations. A schema-level unit/sequence column would be a storage redesign, explicitly out of scope; `unknown` remains available whenever a source cannot prove its metadata.
- No sequence counter exists, so `contiguous` means "complete stored interval retrieved", not "no observation was ever lost upstream of recording".
- Malformed-row counts cover the scanned window only (`≤ limit + 1` raw rows); beyond-window corruption is neither visible nor claimed — truncation/drops already force a non-contiguous status.
- The older silent-drop list APIs still hide dropped rows; exposing counts there is deferred (would alter M14a surface).
- Deferred to later milestones by design: pending-decision retention/binding/expiry (M14c-C), intention handlers (M14c-D), guarded subgoal creation (M14c-E), integrated Beta verification incl. a full-suite run under a safe database strategy (M14c-F).

## 9. v0.3 experiment record correction

`docs/experiments/LLM1_PILOT_V03_REPORT.md` (pre-existing untracked file) contained the inaccurate finalizer output: "training did not complete", execution verdict `FAILED`, model verdict `NOT_PRODUCED`, and an unpopulated regressions section. It was corrected **documentation-only**, using the supplied forensic audit: training completed 39/39 steps (Candidate A lr `1e-4`, 3 epochs, seed 42, 255.7 s, average training loss 3.312, final evaluation loss 3.731, peak CUDA allocated 3540.6 MB / reserved 5224.0 MB, peak host RSS 2496.1 MB, adapter reload on the pinned base succeeded, checkpoints preserved); base/v0.2/v0.3 test-split evaluations and all five held-out scenarios completed; all five regression commands exited successfully; the report stage failed at `00:38:03 +05:30` due to finalizer defects (on-disk terminal state `failed@report`, execution evidence `COMPLETE_WITH_FINDINGS`); no automatic Windows shutdown was executed; pre-registered model verdict `REJECTED_REGRESSION` with v0.2 remaining the reference adapter. The known finalizer defects and the PowerShell nested-history serialization issue are recorded in the report as future orchestration maintenance (fix and test before any further unattended overnight experiment); the v0.3 supervisor/finalizer code was not modified. No training, evaluation, scenario, or regression command was rerun, and no v0.3 adapter, dataset, checkpoint, hash, manifest, or raw evaluation artifact was modified (the pre-existing "Final Git state" snapshot inside the report is left as the historical record it was).

## 10. Acceptance criteria

1. Pre-decision observations cannot become outcome evidence — ✅ SQL strict `>` + boundary re-validation + integration test.
2. Exactly-at-cutoff observations remain ineligible — ✅ tested at both layers.
3. Later observations can be retrieved — ✅.
4. Timestamp validation uses the actual contract (finite number, exact preservation, no unit conversion; wrong declared domain rejected) — ✅.
5. Deterministic ordering including equal timestamps — ✅ `(timestamp, id)`.
6. Duplicate ids deterministic, uncertainty surfaced — ✅ diagnostics + `unknown`.
7. Gaps cannot be mistaken for adjacent observations — ✅ sorted-incomplete and filtered/unknown tests; `OutcomeEvaluator` downgrade verified.
8. Missing/malformed evidence cannot create false success/failure — ✅.
9. Continuity claimed only when completeness is guaranteed — ✅ precedence rules, §5.
10. Filtered/truncated/uncertain retrieval represented honestly — ✅.
11. Bounded at the storage/query layer — ✅ SQL `LIMIT limit+1` probe; no full-history load.
12. M14a retrieval unchanged — ✅ regression batch.
13. M14c-A behaviour and failure isolation unchanged — ✅ regression batch.
14. Focused + relevant regression tests pass — ✅ 40 + 184 (see §6; full suite intentionally not run, stated honestly).
15. Changed files type-check; pre-existing diagnostics separated — ✅ zero semantic errors in changed files; repo-wide 778 pre-existing diagnostics reported.
16. Documentation explains adapter and continuity contract — ✅ this report + module contract comments.
17. No later M14c milestone silently implemented — ✅ §1 boundaries.
18. Pre-existing work/artifacts preserved — ✅ §11.

## 11. Git state

Preflight (recorded before any edit): branch `main`, HEAD `86f311871acdeadc5f2f0a08bd48ce6328df9e99`, 4 modified files (`.gitignore`, `ml/arcon-slm/experiments/run_shadow_scenarios.ts`, `ml/arcon-slm/inference/model_worker.py`, `src/llm/transport.ts`) and 24 untracked v0.3/context-serializer paths (historical handoff said 25; the actual `git status --short --untracked-files=all` output is the baseline used).

Final delta attributable to M14c-B: modified `src/cognition/decision/index.ts`, `src/memory/EpisodicMemory.ts`, `docs/ARCON_ROADMAP_v2.md`, `docs/TESTING.md`; new `src/cognition/decision/TemporalEvidenceAdapter.ts`, `tests/TemporalEvidenceAdapter.test.ts`, `docs/experiments/M14C_B_TEMPORAL_EVIDENCE_REPORT.md`; in-place documentation correction to the already-untracked `docs/experiments/LLM1_PILOT_V03_REPORT.md`. Test runs used temp/in-memory databases only and added no files. Nothing was staged, committed, pushed, reset, cleaned, stashed, restored, branch-switched, or deleted; all pre-existing modified/untracked work (including every v0.2/v0.3 artifact) is preserved byte-for-byte outside the one authorized report correction.

## 12. Handoff

M14c-B is complete: outcome evaluation now has a bounded, strict-after, deterministically ordered evidence source whose continuity claims are backed by storage-level completeness signals (`hasMore`, malformed-drop counting) rather than by sortedness. M14c-C (pending-decision lifecycle) is safe to begin on top of this contract; it should consume `retrieveAfterDecision(...)` + `continuity`/`limitations` and isolate adapter/storage errors the way M14c-A isolates its substages. M14c itself is not complete — pending-decision binding, intention handling, subgoal policy, and integrated Beta verification remain ahead.
