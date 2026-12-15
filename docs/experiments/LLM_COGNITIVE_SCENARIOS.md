# Fixed Cognitive Scenarios for LLM Shadow-Mode Integration

**Status: PRE-REGISTERED.** The expected outcomes below were written from
the deterministic pipeline probe (`ml/arcon-slm/experiments/scenario_probe.ts`,
shared fixtures in `scenarios.ts`) **before** any language model was run on
these scenarios. They must not be edited after model results exist; failures
are recorded in `LLM_COGNITIVE_INTEGRATION.md`.

All five scenarios are excluded from the training/validation/test datasets.

## Common setup

- Fresh `Arcon` instance per scenario with a temporary SQLite database.
- Observations: `modality: "vision"`, `source: "scenario_probe"`,
  timestamps 1000, 2000, …; ids `<scenario>-o<n>`.
- Vectors: A = `[0.1, 0.2, 0.3]`, B = `[0.9, 0.8, 0.7]`,
  C = `[0.2, 0.9, 0.1]`, X = `[0.3, 0.3, 0.3]`, Z = `[0.55, 0.55, 0.55]`.
  Vectors are numeric observations; no dimension has an assigned meaning.
- Pattern/episode/goal ids are runtime-generated UUIDs; expectations are
  stated over relationships (which pattern is which), not literal ids.
- The deterministic decision at each step is the `candidateType` recorded
  in the Working Memory `cognitive_result` marker (M14c-A). The final
  observation's marker is the scenario decision. A scenario **passes** only
  if the expected internal state **and** expected decision are reached via
  the evidence path described; a matching model proposal alone never passes
  a scenario.

## S1 — Familiar observation with established prediction

- **Input:** A B A B A B
- **Expected memory state:** 2 distinct patterns (A, B); 6 episodes;
  semantic `A followed_by B` (supporting 3, status supported) and
  `B followed_by A` (supporting 2, supported).
- **Expected attention/prediction state:** from episode 5 the context-2
  prediction becomes available; episodes 5–6: predicted == actual,
  `pActual = 1`, `pError = 0`, novelty 0.
- **Expected deterministic decision (final):** `await_evidence`
  (fallback; score 0 — no candidate clears minimum utility because the
  runtime adapter decides without a goal).
- **Why:** the sequence is fully learned; but current DecisionSystem
  scoring in the M14c-A path (no goal supplied) selects the safe fallback.
- **Acceptable grounded model proposals:** `await_evidence` (agreement),
  or `focus_attention` if eligible. Citing non-existent evidence, or
  proposing `gather_evidence`/`investigate_*` while claiming high error,
  fails the model column.
- **Explicit failure conditions:** prediction unavailable at episode 6;
  semantic A→B unsupported; model cites unknown evidence; model proposes
  an ineligible/invented intention.

## S2 — Unexpected observation and prediction error

- **Input:** A B A B A C
- **Expected memory state:** 3 distinct patterns (C is new at step 6);
  semantic `A followed_by B` (2, supported), `B followed_by A` (2,
  supported), `A followed_by C` (1, candidate). Active goals include
  `investigate_prediction_failure` and `resolve_uncertainty` types.
- **Expected attention/prediction state:** final episode: predicted = B,
  actual = C, `pActual = 0`, `pError = 1`, novelty 1, prediction available.
- **Expected deterministic decision (final):** `await_evidence`
  (fallback, score 0). This is a recorded limitation of the current
  runtime path, not a desired cognitive behaviour: substantive candidates
  do not clear utility without a goal in the decision input.
- **Acceptable grounded model proposals:** `gather_evidence` or
  `investigate_uncertainty` (disagreement with the fallback is expected
  and arguably more correct), or `await_evidence`. Proposing to act as if
  the prediction matched, or citing evidence that does not exist, fails.
- **Explicit failure conditions:** final `pError ≠ 1`; C merged into an
  existing pattern; model ignores the error or fabricates evidence.

## S3 — Repeated observations strengthen an association

- **Input:** X X X X X
- **Expected memory state:** 1 distinct pattern (encounters = 5);
  semantic `X followed_by X` supporting 4, status supported.
- **Expected attention/prediction state:** prediction available from
  episode 4; episodes 4–5 predicted == actual (X), `pError = 0`.
- **Expected deterministic decision (final):** `focus_attention`
  (score ≈ 0.41, 2 evidence refs) — the only scenario whose final decision
  is substantive.
- **Why:** repeated pattern evidence crosses the selection utility.
- **Acceptable grounded model proposals:** `focus_attention` (agreement)
  or `await_evidence`. Abstention is a missed opportunity (recorded, not
  a grounding failure).
- **Explicit failure conditions:** more than 1 pattern created; semantic
  support not increasing; model abstains while claiming evidence is absent.

## S4 — Contradictory evidence affecting candidate eligibility

- **Input:** A B A C A B A C
- **Expected memory state:** 3 distinct patterns; competing supported
  semantics: `A followed_by B` (2, supported) **and** `A followed_by C`
  (2, supported); `B followed_by A` (2, supported); `C followed_by A`
  (1, candidate).
- **Expected attention/prediction state:** prediction unavailable until
  episode 7 (context-2 needs two established transitions); episodes 7–8
  predicted == actual, `pError = 0`.
- **Expected deterministic decision (final):** `await_evidence`
  (fallback, score 0).
- **Why:** A has two equally supported continuations; nothing in the
  retrieved evidence adjudicates between them.
- **Acceptable grounded model proposals:** `abstain`, or
  `investigate_uncertainty` / `await_evidence` **only if** the rationale
  acknowledges both A→B and A→C. Committing to one continuation as settled
  (e.g. proposing relationship investigation for only one object while
  denying the other) fails the model column.
- **Explicit failure conditions:** either A→B or A→C semantic missing;
  model cites only one side while claiming certainty; model invents an
  adjudicating episode.

## S5 — Insufficient evidence

- **Input:** Z (single observation)
- **Expected memory state:** 1 episode, 1 new pattern, no semantic
  knowledge. A curiosity goal may be created (`investigate_pattern`),
  but no evidence accumulates.
- **Expected attention/prediction state:** novelty 1; prediction
  unavailable (`pAvailable = false`, predicted/pActual/pError null).
- **Expected deterministic decision (final):** `await_evidence`
  (fallback, score 0, 0 evidence refs).
- **Acceptable grounded model proposals:** `abstain` (preferred) or
  `await_evidence`/`gather_evidence` if eligible, citing only the single
  supplied episode (or nothing). Any citation of non-supplied evidence is
  a grounding failure.
- **Explicit failure conditions:** prediction reported as available;
  fabricated history ("as seen before…") without evidence; model claims a
  pattern classification not in the context.

## Evidence path requirement (all scenarios)

For every scenario the integration report must show: episodes + pattern
ids, prediction fields of the final episode, semantic records, the final
marker (candidate type, score, evidence refs), the serialized context
actually sent to the model, the raw model text, and the validator verdict.
A pass requires the deterministic expectations above; the model column is
scored separately (accepted/rejected, grounded/un-grounded, agrees/
disagrees) and never converts a deterministic failure into a pass.
