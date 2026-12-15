# LLM Cognitive Integration — Five Shadow-Mode Scenarios

**Date:** 2026-12-15 · Raw results: `ml/arcon-slm/outputs/scenario_results.json`
(log: `outputs/scenario_run.log`). Expectations were pre-registered in
`LLM_COGNITIVE_SCENARIOS.md` before any model ran. Shadow mode is disabled
by default; nothing below mutated cognitive state (validated: the model
path only reads a serialized snapshot and returns text).

## Transport

Persistent Python subprocess (`ml/arcon-slm/inference/model_worker.py`)
over NDJSON stdin/stdout, protocol v1 envelope identical to the existing
Python worker; diagnostics to stderr; one request at a time; timeouts,
size bounds (request/response/prompt tokens), request-id correlation,
graceful shutdown. TypeScript side: `NdjsonModelTransport`
(`src/llm/transport.ts`); validator + `ShadowModeSession`
(`src/llm/adapter.ts`), covered by 13 mocked tests
(`tests/ShadowMode.test.ts`, no GPU). Actual-model runs are manual
experiments, not part of `npm test`.

Two integration defects were found and fixed during this experiment
(recorded here, not hidden):

1. **Context size:** first real contexts tokenized to 1,958–3,321 tokens
   (UUID-dense JSON) and exceeded the worker bound → `transport_error`.
   Serializer caps were tightened (evidence ≤12, semantic ≤8, candidates
   ≤10 with ≤4 refs each, statements ≤160 chars) and the worker bound set
   to 2,560 prompt tokens. Scenario contexts then measured ~8–12 evidence
   refs, 1–4 candidates.
2. **Fallback eligibility:** DecisionSystem marks the `await_evidence`
   fallback candidate `eligible=false` by construction, yet it is the
   selected candidate whenever no active candidate qualifies. The
   validator now treats a supplied `await_evidence` candidate as
   proposable; active candidates still require `eligible=true`.
   The runner also captures the exact runtime DecisionResult (via the
   adapter's DecisionSystem) instead of re-deciding post hoc, whose
   candidate eligibility differed from the runtime moment (S3).

## Deterministic results vs pre-registered expectations

All five scenarios reached the expected internal state **and** decision
through the expected evidence path (fresh temp DB each; full episode/
prediction/semantic detail in the JSON):

| Scenario | Patterns | Final prediction | Semantics | Final marker | Deterministic |
|---|---|---|---|---|---|
| S1 familiar | 2 | avail., pError 0 | A→B supp 3 supported; B→A supp 2 | `await_evidence` (0) | **PASS** |
| S2 unexpected | 3 (C new) | pred B, actual C, pError 1, novelty 1 | A→B 2 supported; A→C 1 candidate | `await_evidence` (0) | **PASS** |
| S3 repeated | 1 | avail., pError 0 | X→X supp 4 supported | `focus_attention` (0.41, 2 refs) | **PASS** |
| S4 contradictory | 3 | avail., pError 0 | A→B 2 supported **and** A→C 2 supported | `await_evidence` (0) | **PASS** |
| S5 insufficient | 1 | unavailable | none | `await_evidence` (0) | **PASS** |

Recorded limitation (pre-registered as expected): in S1/S2/S4/S5 the
M14c-A runtime adapter decides without a goal, so substantive candidates
do not clear utility and the fallback wins even in S2 (pError 1). The
model disagreeing there is not a pipeline failure.

## Model results (base vs adapted, identical greedy config, 512-token cap)

| Scenario | Base model | Adapted model | Deterministic |
|---|---|---|---|
| S1 | rejected `invalid_json` (echoes instruction) | rejected `invalid_json` — correct-looking start, truncated mid evidence-list at cap; intended `focus_attention` (ineligible here) | `await_evidence` |
| S2 | rejected `invalid_json` | **accepted** `await_evidence` (agrees with fallback; pre-registered ideal was gather/investigate — recorded as acceptable-but-timid) | `await_evidence` |
| S3 | rejected `invalid_json` | rejected `intention_not_eligible:investigate_relationship` — complete JSON, grounded refs, **wrong candidate** (eligible was `focus_attention`) | `focus_attention` |
| S4 | rejected `invalid_json` | rejected `invalid_json` — truncation via missing-information loop; opening correctly notes contradiction/insufficiency | `await_evidence` |
| S5 | rejected `invalid_json` | **accepted** `await_evidence` (agrees; abstention was preferred, await pre-registered acceptable) | `await_evidence` |

**Model column: base 0/5 accepted · adapted 2/5 accepted, 3/5 rejected
with visible reasons.** Latencies on this laptop: base 42–59 s/proposal,
adapted 26–71 s/proposal (512-token cap; accepted proposals ~53–59 s).
Loaded VRAM ≈1.35–1.39 GB. Scenario pass/fail above is judged on the
deterministic pipeline only, per the pre-registration rule.

## Context limitations discovered

- The retriever seeds semantic knowledge from the final pattern, so S2's
  context contained 0 semantic records and S4's only 1 of the 2 competing
  A→* records. The model therefore could not see both sides of the S4
  contradiction in `semantic[]` (reasoning conclusions partially carried
  it). Seeding/expansion of relationship evidence is an M14c-B concern.
- Real evidence refs are `source:<uuid>`; copying them costs ~15–20 tokens
  each and drove S1's truncation. Training used short synthetic ids.

## Engineering issues (concrete follow-ups)

1. **Generation degeneration on long contexts** (S1/S4, proposal_004):
   missing-information loops and evidence-list sprawl hit the token cap.
   Constrain output shape: cap cited evidence to 2 in the instruction,
   add repetition penalty, train with realistic UUID-length refs.
2. **Candidate-selection accuracy** (S3): model picked an ineligible
   `investigate_relationship` over the eligible `focus_attention`.
   Proposal training should include eligible-vs-ineligible contrasts
   where the tempting type is ineligible.
3. **Abstention calibration** (S2/S5): model chose safe `await_evidence`
   where `gather_evidence`/`investigate_uncertainty` (S2) or `abstain`
   (S5) were preferable. More abstention-vs-wait contrast examples.
4. **Latency:** ~1 min/proposal at 512 tokens is experimental-only;
   shorter outputs (issue 1) are the main lever. No latency claim made.
5. **Runtime decision without goal (S1/S2/S4 fallback dominance)** is a
   pre-existing M14c-A property, now measured end-to-end; revisit when
   M14c-C/D connect goals/outcomes.

## Safety verification

- Shadow proposals never mutate WorkingMemory/goals/prediction/semantic
  stores or SQLite: the transport returns text only; the session logs
  accept/reject/agreement. Deterministic markers were identical in shape
  to the probe run with no model attached.
- `npm run dev` and the full TypeScript suite (490 tests incl. 13 new
  shadow tests) pass with no ML dependency loaded; shadow mode defaults
  to disabled and the transport is never invoked when disabled (tested).
