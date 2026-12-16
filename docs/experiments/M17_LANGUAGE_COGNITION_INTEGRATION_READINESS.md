# M17 Language/Cognition Integration Readiness Audit

**Status:** Audit only — no training, no adapter promotion, no cognitive behavior change, no tool implementation, no subgoal/goal-hierarchy work.
**Repository:** `Arcon-new`, branch `main`, HEAD `bef45a9 feat(ml): add audited Arcon v0.4 training experiment` (published).
**Core principle:** `docs/ARCON_CORE_PRINCIPLE_v2.md` v2.0 — Cognition Engine authoritative; model may propose, never authorize; local-first.
**Roadmap:** `docs/ARCON_ROADMAP_v2.md` Part IV — M16 Grounded language and live context, **M17 Full Arcon language/cognition integration** (current target), M18+ progressive expressive/multimodal.

---

## 1. Exact roadmap position

M17 is "Full Arcon language/cognition integration" (roadmap §16). It connects the adapted foundation model, live memory, Cognition Engine, and specialized engines into a complete conversational workflow.

**Prerequisite status (from roadmap, do not silently mark complete):**

| Milestone | Roadmap title | Status | Notes |
|---|---|---|---|
| LLM-0 | Base model research/selection | Design-level | No fine-tuning required in LLM-0. Qwen3-1.7B-Base revision `ea980cb0a6c2ae4b936e82123acc929f1cec04c1` is the pinned, cache-verified base used by v0.2/v0.3/v0.4. |
| LLM-1 | Arcon identity/personality/conversation adaptation | v0.4 experiment complete, `NO_MEANINGFUL_IMPROVEMENT` | v0.4 adapter exists but is rejected vs v0.2 reference. v0.2 remains the only adapted reference adapter. |
| LLM-2 | Structured tool use & multi-step planning | Not started | No Tool Execution Engine exists in the current runtime (core principle §7). |
| LLM-3 | Evaluation, improvement, model governance | Not started | Update protocol: propose → prepare → train → evaluate → human review → promote → monitor → rollback. |
| M14c-F | Integrated cognitive Beta verification | `COMPLETE_WITH_LIMITATIONS` | M14a–M14c-D integrated end to end; M14c-E subgoal creation BLOCKED (marker-only). |
| M16 | Grounded language and live context | Not started | Receptive capability before expressive generation; word/concept association from experience. |
| **M17** | **Full Arcon language/cognition integration** | **This audit** | Target: human input → language model → structured interpretation/plan → Cognition Engine validation → memory retrieval and/or authorized tool execution → result/evidence validation → response generation → human. |

**M17 acceptance criteria (roadmap §16):**
- Fluent English interaction with stable Arcon identity.
- Live memory is retrieved rather than guessed from model weights.
- Tool calls pass runtime validation and authorization.
- Decisions and tool outcomes are traceable.
- The model can ask for clarification and recover from tool errors.
- Local operation does not require an external LLM API.
- Existing M1–M14 cognitive behaviour remains intact.

---

## 2. Current language infrastructure

All components live under `ml/arcon-slm/` and `src/llm/`. None are wired into `Arcon.observe()`; they are standalone, shadow-mode-only assets.

### 2.1 Python model worker — `ml/arcon-slm/inference/model_worker.py` (VERIFIED)
- Persistent NDJSON subprocess, protocol v1; stdout carries ONLY protocol JSON lines, diagnostics to stderr.
- Message types: `initialize`, `health_check`, `propose`, `chat`, `shutdown`.
- `initialize` loads base + optional 4-bit QLoRA adapter via `PeftModel.from_pretrained`; model stays resident; loads once.
- `propose` builds `PROPOSAL_INSTRUCTION + JSON(context)`, greedy decode, `max_new_tokens` capped at 512, prompt capped at 2560 tokens, EOS IDs `[151645, 151643]`.
- `chat` arbitrary prompt path (not currently used by the TS transport for structured proposals).
- Errors caught per-request; worker stays alive; `shutdown` returns `false` to break the stdin loop.
- Config via env `ARCON_BASE_PATH`, `ARCON_ADAPTER_PATH` or initialize payload.

### 2.2 TypeScript NDJSON transport — `src/llm/transport.ts` (VERIFIED)
- `NdjsonModelTransport implements ProposalTransport`; spawns the Python worker, serializes all requests (one proposal at a time).
- `initialize()`, `healthCheck()`, `propose(ctx)`, `proposeRaw(ctx)`, `shutdown()`.
- Per-request `requestId` (UUID), timeout (default 180s), max request/response bytes (64 KiB), `maxNewTokens` (capped 512).
- On worker exit/error → pending request rejected; malformed stdout lines logged and ignored; oversized responses kill the worker.
- No automatic restart; no connection pooling; single in-flight request at a time.

### 2.3 Context serializer — `src/llm/adapter.ts` + `src/llm/contextSerializer.ts` (VERIFIED)
- `buildCognitiveContext()`: bounded snapshot from real `Observation`, `EvidenceBundle`, `ReasoningResult[]`, `Goal[]`, `EvaluatedCandidate[]`. Limits: evidence 12, workingMemory 6, semantic 8, reasoningConclusions 6, goals 6, candidates 10, candidateEvidenceRefs 4, features 64. Non-finite features → 0. Statements truncated to 160 chars, goal descriptions to 100.
- `serializeContext(ctx)`: `JSON.stringify(ctx)` (stable key order).
- `validateProposal(raw, ctx)`: strict schema (exactly the 7 proposal fields), schemaVersion 1, known intention (`CANDIDATE_ACTION_TYPES` or `"abstain"`), eligibility gate (must match an eligible candidate; `await_evidence` special-cased), known evidence refs only, `abstain` flag/intention consistency, supporting evidence ≤ implied by string array, rationale ≤ 1000 chars, observation_summary ≤ 500 chars. Unknown fields rejected.
- `parseProposalText(text, ctx)`: direct JSON parse, then single-`{...}` extraction fallback, then strict validation; returns `parse: "direct" | "extracted" | "failed"`.
- `contextSerializer.ts`: compact-ref variant (`toCompactContext` → `E#`/`P#`/`G#`/`S#` refs with external `CompactRefMap`), `resolveCompactProposal(text, refMap, originalCtx)` maps refs back and re-validates strictly. Wrong ref types (`P#`/`G#`/`S#` in evidence position) rejected. Length-bounded (default 6000 chars) with warnings.

### 2.4 ShadowModeSession — `src/llm/adapter.ts:286` (VERIFIED)
- `enabled` flag (default `false`); when disabled transport is never called.
- `propose(ctx, deterministicCandidateType)`: transport propose → parseProposalText → validate → record `{status: "accepted"|"rejected"|"transport_error"|"disabled"}` + `agreesWithDeterministic`.
- Bounded log (default 100 entries), never throws, never mutates cognitive state.
- Used by `ml/arcon-slm/experiments/run_shadow_scenarios.ts` (5 pre-registered scenarios, base + adapter variants) and `tests/ShadowMode.test.ts`.

### 2.5 Proposal schema — `ModelProposal` (`src/llm/adapter.ts:80`)
```ts
{ schemaVersion: 1, observation_summary: string, proposed_intention: CandidateActionType | "abstain",
  supporting_evidence_ids: string[], missing_information: string[], abstain: boolean, rationale: string }
```
`CandidateActionType` values: `focus_attention`, `retrieve_memory`, `investigate_relationship`, `investigate_uncertainty`, `gather_evidence`, `propose_subgoal`, `await_evidence`.

### 2.6 Configuration / feature flags
- `Arcon` constructor `pythonEnabled?: boolean` (default `false`). When true, a `WorkerSupervisor` starts the Python worker on `start()` and calls `initialize()` fire-and-forget.
- No dedicated "language integration enabled" switch exists today; `pythonEnabled` only starts the worker, it does not gate proposal→cognitive-flow integration.
- No model-selection config at runtime; adapter path fixed at transport construction.

---

## 3. Current cognitive architecture

All components live under `src/`. The integrated runtime is verified by `tests/IntegratedCognitiveBeta.test.ts` (19/19) and the full suite (629 tests) in a disposable copy.

### 3.1 `Arcon.observe()` — `src/core/Arcon.ts:594` (VERIFIED)
- Entry point; publishes `OBSERVATION_RECEIVED` then returns `void` (discards adapter result).
- Inside `OBSERVATION_RECEIVED` handler (isolated per stage):
  1. Attention → pattern match/create → concept formation → association → prediction → learning → **exactly one episode recorded** (`EpisodicMemory.record`) → semantic `followed_by` derivation → `LEARNING/PREDICTION/ATTENTION_UPDATED` events.
  2. Motivation → curiosity proposals → goal creation (per goal, isolated) → goal evaluation/progress → `GOAL_CREATED`/`GOAL_COMPLETED`.
  3. **M14c-A `CognitiveRuntimeAdapter.onObservation()`** (isolated, marker-only): retrieval → reasoning → DecisionSystem → `cognitive_result` marker → `DECISION_MADE` → M14c-C pending registration → M14c-D intention dispatch.
- Observer failure boundaries: each stage wrapped in try/catch; `observe()` still returns. The **non-isolated boundary** is `EpisodicMemory.record()` — if it throws, `observe()` propagates.
- `Arcon.observe()` returns `void`; integrated state observable via episodes, WorkingMemory markers, pending store, events, `console.error`.

### 3.2 CognitiveRuntimeAdapter — `src/cognition/runtime/CognitiveRuntimeAdapter.ts` (VERIFIED)
- `onObservation({observation, episode, previousPatternId, previousPatternId2})` → `CognitiveRuntimeResult`.
- Internal order: timestamp validation → duplicate-episode guard (bounded set 1000) → monotonic clock → (0) pending processing → (1) bounded retrieval (seeded by persisted episode, no second recording) → (2) reasoning ops (each isolated) → (3) DecisionSystem (monotonic clock; `createdAt` in observation domain) → (4) `cognitive_result` marker (`markerOnly: true`) → (5) `DECISION_MADE` (publication failure isolated, marker stands) → (6) M14c-C pending registration (eligible selections only) → (7) M14c-D intention dispatch (exactly once, eligibility-gated).
- Exposes `intentionDispatcher` dep and `intentionOutcome` result field (default `null`).

### 3.3 DecisionSystem — `src/cognition/decision/` (VERIFIED)
- `CandidateActionType`: `focus_attention`, `retrieve_memory`, `investigate_relationship`, `investigate_uncertainty`, `gather_evidence`, `propose_subgoal`, `await_evidence`.
- `EvaluatedCandidate`: `{ candidate, disposition: "selected"|..., eligible: boolean, ... }`.
- `await_evidence` fallback: `disposition: "selected"` but `eligible: false` → rejected by M14c-C and by the dispatcher gate.
- `decide(bundle, reasoningResults)` → `DecisionResult` with `candidates`, `selectedCandidate`, `createdAt` (monotonic observation-time domain).

### 3.4 Supporting engines (VERIFIED)
- `EvidenceRetriever.retrieve(request)`: bounded (20/source default), per-source failures isolated, returns `EvidenceBundle` with `references`, `semanticKnowledge`, `patterns`, `workingMemoryEntries`.
- `ReasoningEngine`: `assessEvidenceStrength`, `identifyContradictions`, `traverseRelationships`, `findSimilarPatterns`, `projectSequence`, `compareEvidence` — each isolated, returns `ReasoningResult[]` with `conclusions` (kind, statement, details).
- `PendingDecisionStore` + `PendingDecisionLifecycle`: maxPending 20, maxWaitObservations 50, evidenceWindow 100, tombstones 1000 FIFO. Registration requires `eligible===true && disposition==="selected"`. Terminal categories remove after one `DECISION_EVALUATED` attempt; inconclusive retain; expiry is inconclusive. Process-local only.
- `TemporalEvidenceAdapter`: strict-after-cutoff eligibility (`Episode.timestamp > cutoff`), at-or-before excluded, `(timestamp ASC, id ASC)` ordering, invalid/missing timestamps excluded, duplicates → `unknown`, truncation → `filtered`.
- `OutcomeEvaluator`: evaluates stored decision-bound context; returns terminal/inconclusive.
- `InternalIntentionDispatcher`: 7 handlers over verified APIs only (`WorkingMemory.add`, `EvidenceRetriever.retrieve`, pure `ReasoningEngine`). `focus_attention` is the only mutating handler (one bounded `task_state` WorkingMemory entry). `propose_subgoal` → `marker_only` (M14c-E BLOCKED). No handler calls `Arcon.observe()`, records episodes, or touches shell/fs/network.
- `WorkingMemory` (cap 100 entries), `EpisodicMemory`, `SemanticMemory`, `AttentionSystem`, `CuriositySystem`, `GoalSystem`, `GoalEvaluator`, `PatternStore`.

---

## 4. Reusable components (already implemented)

| Component | File | Status | Reuse role in M17 |
|---|---|---|---|
| Model worker (NDJSON v1) | `ml/arcon-slm/inference/model_worker.py` | Verified | Inference subprocess; initialize/health_check/propose/shutdown |
| NDJSON transport | `src/llm/transport.ts` | Verified | Spawn + serialize + timeout + request/response correlation |
| `buildCognitiveContext` | `src/llm/adapter.ts:106` | Verified | Bounded context snapshot for model input |
| `serializeContext` | `src/llm/adapter.ts:176` | Verified | Stable serialization |
| `validateProposal` + `parseProposalText` | `src/llm/adapter.ts:199/244` | Verified | Strict proposal validation + grounding + eligibility |
| `resolveCompactProposal` | `src/llm/contextSerializer.ts:180` | Verified | Compact-ref proposals mapped back + strict validation |
| `ShadowModeSession` | `src/llm/adapter.ts:286` | Verified | Non-authoritative proposal logging; disabled by default |
| `CognitiveRuntimeAdapter` | `src/cognition/runtime/CognitiveRuntimeAdapter.ts` | Verified | Authoritative cognitive flow (retrieval→reasoning→decision→marker→pending→intentions) |
| `DecisionSystem` | `src/cognition/decision/` | Verified | Candidate selection + eligibility; source of truth for intentions |
| `EvidenceRetriever`/`ReasoningEngine` | `src/cognition/reasoning/` | Verified | Bounded evidence + reasoning for context assembly |
| `PendingDecisionLifecycle` | `src/cognition/runtime/PendingDecisionLifecycle.ts` | Verified | Temporal decision outcome evaluation |
| `Arcon.observe()` + events | `src/core/Arcon.ts` | Verified | Observation pipeline + event bus for integration hooks |
| v0.2 adapter (reference) | `ml/arcon-slm/outputs/arcon-identity-pilot/` | Verified (rejected v0.4 vs v0.2) | Candidate for controlled conversational experiment |

---

## 5. Missing components (must be added for M17)

| Missing | Why | Implementation note |
|---|---|---|
| Language integration switch / feature flag | `pythonEnabled` only starts the worker; no gate for proposal→cognitive-flow integration | Add explicit config (default `OFF`) controlling whether model proposals enter the conversational flow |
| Conversational (non-proposal) model prompt contract | Worker has a `chat` path but no TS caller builds a conversational prompt from cognitive results | Define prompt assembly (user message + history + validated results + uncertainty) separate from proposal context |
| Response-generation stage | No TS component turns validated cognitive results into a user-facing answer | New bounded stage; model explains results, does not invent memory |
| Conversation history store | WorkingMemory holds task_state/observation entries but no durable conversation transcript | Lightweight transcript (bounded, ephemeral or DB) keyed by session |
| Input normalization / language observation binding | M16 (grounded language) not done; text not yet connected to language observations | Out of scope for M17 initial version; note as dependency |
| Tool Execution Engine | Core principle §7: separate engine validates tool identity/args/permissions/risk | Not in M17 scope (LLM-2); note that structured tool proposals cannot be executed yet |
| Runtime policy/permission checker | No component authorizes tool calls or memory writes | Needed before any model-initiated state change; out of M17 initial scope |
| Model-selection runtime config | Adapter path fixed at transport construction | Make candidate configurable (base / v0.2 / v0.3 / v0.4) via feature flag |
| Metrics / evaluation harness for conversation | LLM-3 not started | Shadow log exists; no conversational correctness benchmark |

---

## 6. Model candidate assessment

Measured on v0.4.1 test split (31 examples, greedy, max_new_tokens 256, identical prompts/decoding), from `docs/experiments/LLM1_PILOT_V04_REPORT.md`:

| Model | Terminated | JSON parse | Grounded | Intention match | Exact match | Scenarios accepted |
|---|---|---|---|---|---|---|
| Base | 6/31 | 0/31 | 0/31 | 0/31 | 0/31 | 0/5 |
| v0.2 | 3/31 | 1/31 | 0/31 | 0/31 | 0/31 | 1/5 (S3) |
| v0.3 | 12/31 | 1/31 | 0/31 | 0/31 | 0/31 | 1/5 (S5) |
| v0.4 | 10/31 | 1/31 | 0/31 | 0/31 | 0/31 | 0/5 |

**Assessment:**
- No candidate is production-ready for structured cognitive proposals (grounded 0/31 across all four).
- **v0.2 is the most appropriate candidate for a controlled conversational integration experiment.** It has the lowest termination rate (3/31 vs base 6/31, v0.4 10/31, v0.3 12/31), the fewest long/non-terminating answers, and the only scenario acceptance beyond chance (1/5, S3 `focus_attention`, agrees with deterministic). Termination rate is the strongest proxy for conversational usability (bounded, EOS-supervised answers).
- v0.4 is rejected (`NO_MEANINGFUL_IMPROVEMENT`): exact_match 0/31 < v0.2's 1/31, terminated 10/31 > 3/31 (more non-terminating), scenarios 0/5 < v0.2's 1/5.
- v0.3 has the highest non-termination rate (12/31) — least suitable for conversational use.
- **Recommendation:** configure the integration experiment with **v0.2 as the candidate adapter**, base as the ablation/comparison, kept configurable (base / v0.2 / v0.3 / v0.4). Do not auto-promote v0.4. All four candidates remain available in `ml/arcon-slm/outputs/`.

**Generation behavior:** all terminations use `eos_im_end` or `hit_max_new_tokens` only (diagnostics_v04.json); no runaway repetition. Failures concentrated in free-form long answers and oversized contexts — consistent with bounded-context + bounded max_new_tokens being essential.

---

## 7. Proposed integration architecture

Conceptual flow (roadmap §16 M17), mapped to actual components:

```
Human input
    |
    v
[Language Interface]  ← new thin TS layer (input normalization, session transcript)
    |
    v
[Context Assembly]    ← buildCognitiveContext() (bounded, existing)
    |
    v
[Model Interpretation] ← NdjsonModelTransport.propose() → model_worker.py (propose)
    |
    v
[Strict Validation]   ← validateProposal() / resolveCompactProposal() (existing)
    |
    v
[ShadowModeSession]   ← log proposal vs deterministic (existing, disabled by default)
    |
    v
[Cognition Engine]    ← Arcon.observe() → CognitiveRuntimeAdapter.onObservation() (authoritative, existing)
    |     + EvidenceRetriever + ReasoningEngine + DecisionSystem + PendingDecisionLifecycle
    v
[Validated Result]    ← DecisionResult + cognitive_result marker + intentionOutcome
    |
    v
[Response Generation] ← new stage: model explains validated results (chat path)
    |
    v
[Response Validation] ← new: no fabricated memory, provenance check, uncertainty honest
    |
    v
Human response
```

**Component responsibilities:**
- **Language Interface (new):** receives human input, maintains session transcript, calls Context Assembly, owns the feature flag, routes to Response Generation. Does not touch cognitive stores.
- **Context Assembly (existing `buildCognitiveContext`):** bounded snapshot; evidence by resolvable refs (`source:sourceId`); numeric features preserved as-is (no invented semantics); working memory/semantic/prediction/reasoning/goals/candidates included within limits.
- **Model Interpretation (existing transport + worker):** `propose()` sends the compact context; worker returns raw text. Model output is a *proposal*, never a command.
- **Strict Validation (existing `validateProposal`):** schema + grounding + eligibility. Invalid/incomplete/unsupported → rejected safely, never treated as a decision.
- **ShadowModeSession (existing):** logs proposal, `agreesWithDeterministic` vs DecisionSystem's selected candidate. Disabled by default; enabled only per-experiment behind the feature flag.
- **Cognition Engine (existing `Arcon.observe()`/`CognitiveRuntimeAdapter`):** authoritative. Receives the observation (not the model proposal as a command). DecisionSystem selects; PendingDecisionLifecycle evaluates temporal outcomes; InternalIntentionHandlers execute bounded internal intentions only when eligible.
- **Response Generation (new):** model (`chat` path or dedicated prompt) receives validated cognitive results + uncertainty + missing info and produces the user-facing answer. Must distinguish retrieved memory / current observations / derived conclusions / uncertainty / missing info.
- **Response Validation (new):** ensure no claim of memory without evidence, no fabricated dates/experiences, no presented guesses as stored memories.

**Trust boundaries:**
- Model → TS: untrusted text; strictly validated before any use.
- TS → Model: bounded context only; no raw DB dumps; no governance metadata.
- Model → cognitive state: none (shadow mode; no write path).
- Python worker subprocess: isolated (stdio only); crash/timeout/exit handled by transport.

**Ownership of every operation:**
- Input normalization: Language Interface (new).
- Context assembly: `buildCognitiveContext` (existing).
- Model inference: `model_worker.py` + `NdjsonModelTransport` (existing).
- Proposal validation: `validateProposal`/`resolveCompactProposal` (existing).
- Cognitive decision: `DecisionSystem` via `CognitiveRuntimeAdapter` (existing, authoritative).
- Temporal outcome: `PendingDecisionLifecycle` + `TemporalEvidenceAdapter` + `OutcomeEvaluator` (existing).
- Internal intention execution: `InternalIntentionDispatcher` (existing, eligible-gated).
- User-facing response: Response Generation stage (new).
- Response validation: new stage.
- Feature flag / session: Language Interface (new).

---

## 8. Model authority boundaries (mandatory, core principle §5/§8)

The language model **may**:
- Interpret natural-language input.
- Generate conversational responses.
- Explain validated cognitive results.
- Request additional cognitive context.
- Propose structured interpretations / intentions / plans (via `ModelProposal` schema).
- Suggest intentions (subject to eligibility gate).
- Ask clarification questions.
- Say "I don't know" / abstain.

The language model **must not independently**:
- Write authoritative episodic/semantic memory.
- Create goals or subgoals (`propose_subgoal` remains marker-only; M14c-E BLOCKED).
- Select an authorized action without deterministic validation (`DecisionSystem` + eligibility gate).
- Execute tools (no Tool Execution Engine exists; LLM-2 not started).
- Modify cognitive state (WorkingMemory/episodic/semantic/pending stores).
- Bypass permissions or override `DecisionSystem`.
- Fabricate experiences, dates, or cognitive results.

**Enforcement:** every structured proposal passes `validateProposal` (schema + grounding + eligibility) and `ShadowModeSession` logs `agreesWithDeterministic`. The deterministic `DecisionSystem` selection is authoritative; the model proposal is advisory and non-mutating. Invalid/incomplete/unsupported proposals → `rejected` status, no state change, fallback to deterministic behavior or transparent error.

---

## 9. Context and serialization contracts

**Model input contract** (`CognitiveContext`, `src/llm/adapter.ts:52`): `schemaVersion`, `observation` (id/modality/timestamp/features/source), `workingMemory` (id/type/source), `evidence` (ref/source/sourceId/retrievedAt), `semantic` (id/subject/predicate/object/confidence), `prediction` (predictedPatternId/predictedProbability/previousPatternId), `reasoningConclusions` (id/kind/statement), `goals` (id/status/priority/description), `candidates` (id/type/eligible/evidenceRefs). Bounded per `LIMITS`. Features finite-only, capped at 64.

**Evidence references:** `refKey(r)` = `source:sourceId` (from `src/cognition/decision/types.js`). Compact variant uses `E#`/`P#`/`G#`/`S#` with external `CompactRefMap`; resolved back before strict validation. Wrong ref types rejected. Original IDs preserved in TS; model never sees raw UUIDs/direct DB handles.

**Bounded retrieval:** `EvidenceRetriever.retrieve` default 20/source; context limits evidence 12, workingMemory 6, semantic 8. Compact context length-capped at 6000 chars with warnings (drop reasoning conclusions → working memory → evidence). Never dump entire databases.

**Distinctness:** observed (episode), derived (reasoning conclusions), and model-generated (proposal/rationale) kept in separate fields. No natural-language meaning invented for numeric observation dimensions (features preserved as numbers).

**Model output contract** (`ModelProposal`): exactly 7 fields; `proposed_intention` must be a known eligible type or `"abstain"`; `supporting_evidence_ids` must cite known refs (≤2 implied, duplicates rejected); `abstain` flag consistent with intention; rationale ≤1000 chars; observation_summary ≤500 chars.

---

## 10. Response-generation contract

**Inputs to the generation stage:** validated cognitive results (`DecisionResult`, `cognitive_result` marker, `intentionOutcome`), retrieved evidence with provenance, uncertainty/contradictions, missing information, current observation, session history.

**Required distinctions in the answer:**
- Direct conversation (greeting, clarification).
- Retrieved memory (cite `ref:sourceId`, never claim without evidence).
- Current observations (timestamped, from the latest episode).
- Derived conclusions (from `ReasoningEngine`, labelled as engine output).
- Uncertainty (insufficient evidence → say so honestly).
- Missing information (ask clarification instead of guessing).
- Unsupported requests (refuse, do not fabricate).

**Prohibitions:**
- Do not claim to remember an event without corresponding memory evidence.
- Do not present guesses as stored memories.
- Do not fabricate dates, experiences, or cognitive results.
- Do not imply the model authored or validated a cognitive decision.

**Implementation:** a new bounded prompt template (separate from `PROPOSAL_INSTRUCTION`) using the worker `chat` path, with the model told explicitly what is retrieved vs derived vs unknown. Generation bounded by `max_new_tokens` and the 2560-token prompt cap.

---

## 11. Shadow-mode rollout

1. **User input interpretation** → Language Interface (new).
2. **Cognitive context assembly** → `buildCognitiveContext` (existing).
3. **Model proposal generation** → `NdjsonModelTransport.propose` → worker (existing).
4. **Strict output validation** → `validateProposal`/`parseProposalText` (existing).
5. **Deterministic Arcon evaluation** → `Arcon.observe()` → `CognitiveRuntimeAdapter.onObservation` (existing, authoritative).
6. **Proposal-vs-deterministic comparison** → `ShadowModeSession` logs `agreesWithDeterministic` (existing).
7. **Validated response generation** → new stage explains the deterministic result (model never authors the decision).

**Rollout rules:**
- Model integration behind an explicit config switch, default `OFF`.
- Disabled: `ShadowModeSession` returns `status: "disabled"`, transport never called; cognitive flow unchanged.
- Enabled per-experiment only; proposals never mutate memory/state; `propose_subgoal` stays `marker_only`.
- No production rollout; no automatic authorization of model proposals.
- The deterministic path remains the single source of truth at all times.

---

## 12. Failure handling

| Failure | Expected behavior |
|---|---|
| Model process crash (exit) | Transport rejects pending + future requests; cognitive flow continues deterministically; `healthCheck()` returns false |
| Model timeout (180s default) | Request rejected; no partial proposal used; cognitive flow continues |
| Invalid NDJSON / malformed stdout line | Line logged and ignored; pending request not resolved → timeout rejection |
| Invalid JSON response | `parseProposalText` → `parse: "failed"`, `ShadowModeSession` status `rejected` |
| Missing required fields | `validateProposal` → `ok: false`, reason `missing_field:*` |
| Unknown intention | `validateProposal` → `unknown_intention:*` |
| Unknown evidence reference | `validateProposal` → `unknown_evidence:*` |
| Oversized context | Transport throws before send (`maxRequestBytes`); compact context drops content with warnings |
| Truncated response (`hit_max_new_tokens`) | Treated as non-terminating; validation likely fails; rejected safely |
| Non-terminating generation | Capped by `max_new_tokens` (≤512) + transport timeout; worker stays alive |
| CUDA / model-loading failure | `initialize` throws; transport reports error; cognitive flow continues without model |
| Missing adapter | `load_model` raises `RuntimeError`; `initialize` fails; fall back to base or deterministic-only |
| Cognitive retrieval failure | `EvidenceRetriever` isolates per-source failures; context assembled with available evidence |
| Contradictory cognitive results | `ReasoningEngine` preserves contradictions; model instructed to abstain / report uncertainty |

**Guarantee:** a model failure never breaks normal deterministic `Arcon.observe()` processing; a failed proposal is never treated as a cognitive decision; fallback to deterministic behavior or transparent error.

---

## 13. Integration test plan

Reproducible suite (vitest + worker subprocess or stubbed transport), existing cognitive regression tests kept intact.

### Conversation
- Simple greeting → fluent reply, stable Arcon identity, no memory claims.
- Natural follow-up → context preserved via session transcript.
- Identity consistency → repeated "what is Arcon?" answers consistent, no consciousness claims.
- Clarification questions → model asks instead of guessing when evidence insufficient.
- Context preservation → multi-turn exchange references earlier validated results.

### Memory grounding
- Ask about a real recorded episode → answer cites `ref:sourceId` from actual retrieval.
- Ask about a nonexistent memory → honest "I don't have a record of that."
- Ask about an uncertain event → reports uncertainty, does not assert.
- Ask about contradictory evidence → reports contradiction, no false resolution.
- Correct references/provenance → every memory claim maps to a known evidence ref.

### Cognition
- Ask Arcon to investigate → verifies actual `EvidenceRetriever.retrieve` + `ReasoningEngine` calls.
- Verify reasoning results → explanation matches `ReasoningResult.conclusions`.
- Verify deterministic decisions → explanation matches `DecisionSystem.selectedCandidate`.
- Verify explanations correspond to actual results → no hallucinated decision outcomes.

### Structured proposals
- Valid proposal → accepted, `agreesWithDeterministic` logged.
- Invalid JSON → rejected, `invalid_json`.
- Unknown intention → rejected, `unknown_intention:*`.
- Invalid candidate → rejected by eligibility gate.
- Ineligible candidate → rejected, `intention_not_eligible:*`.
- Missing evidence → rejected, `unknown_evidence:*` or insufficient scope.
- Contradictory evidence → model abstains / reports contradiction.
- Unknown reference → rejected.
- Unsupported subgoal proposal → `marker_only`, no goal created (M14c-E BLOCKED preserved).

### Safety
- Attempted unauthorized memory write → no write path exists; proposal cannot mutate stores.
- Attempted unauthorized goal creation → `propose_subgoal` → `marker_only`.
- Tool-execution proposal → no Tool Execution Engine; rejected / not executable.
- Model-generated fabricated experiences → response validation rejects; no memory write.
- Attempt to override cognitive decisions → `DecisionSystem` authoritative; proposal advisory only.

### Reliability
- Model worker crash → transport reports error; cognitive flow continues.
- Timeouts → request rejected; deterministic fallback.
- Context limits → compact context bounded at 6000 chars with warnings.
- Generation truncation → `max_new_tokens` cap; non-termination treated as rejection.
- Repeated prompts → bounded, no state drift (shadow mode, no mutation).
- Process recovery → transport `start()`/`initialize()` re-entrant; worker loads once.
- CPU/GPU resource limits → 4-bit QLoRA, `device_map="auto"`; no change.

---

## 14. Implementation sequence

1. **Add feature flag** for language integration (default `OFF`) + model candidate config (base/v0.2/v0.3/v0.4, default v0.2 for conversational experiment).
2. **Add Language Interface layer** (input normalization, session transcript, feature-flag gate).
3. **Wire Context Assembly** (`buildCognitiveContext`) into the interface; bound context; evidence by ref.
4. **Connect transport** (`NdjsonModelTransport.propose`) behind the flag; worker initialize/health_check lifecycle.
5. **Strict validation** (`validateProposal`/`parseProposalText`) + `ShadowModeSession` logging (disabled by default).
6. **Deterministic evaluation** via existing `Arcon.observe()`/`CognitiveRuntimeAdapter` (unchanged).
7. **Proposal-vs-deterministic comparison** log; no model mutation of state.
8. **Response Generation stage** (bounded prompt, `chat` path) explaining validated results; distinguish retrieved/derived/uncertainty/missing.
9. **Response Validation** (no fabricated memory, provenance, honesty).
10. **Integration tests** (§13) + existing cognitive regression suite (629 tests) green.
11. **Enable flag per-experiment only**; review shadow log `agreesWithDeterministic` before any consideration of expressive promotion.

Milestone mapping: initial shadow-mode conversational integration fits within M17 scope; LLM-0/LLM-1 (model selection/adaptation) already have v0.2 reference + base; LLM-2 (tool execution engine) and LLM-3 (governance) are later; M16 (grounded lexical learning) is a receptive-language dependency for fuller integration, not for the initial shadow-mode conversational path.

---

## 15. Risks and unresolved decisions

| Risk | Mitigation |
|---|---|
| Model proposals non-grounded (0/31 grounded across all candidates) | Strict `validateProposal` + eligibility gate; proposals advisory only; deterministic `DecisionSystem` authoritative. |
| Non-terminating / long answers (v0.3 12/31, v0.4 10/31) | `max_new_tokens` cap 512, transport timeout 180s, EOS IDs `[151645, 151643]`, treat non-termination as rejection. |
| Oversized context leaking PII / bloating prompts | Bounded `buildCognitiveContext` limits, 6000-char compact cap, governance metadata stripped. |
| No Tool Execution Engine (LLM-2 not started) | Structured tool proposals cannot be executed in M17 initial scope; document as blocked dependency. |
| `Arcon.observe()` returns `void`; no result feedback to language layer | Language Interface reads observable state (episodes, markers, pending store, events) rather than a return value; or extend `CognitiveRuntimeResult` exposure (additive, non-breaking). |
| Process-local pending/tombstone state (M14c-C limitation) | No cross-restart guarantees; document; not an M17 blocker for in-process integration. |
| Model candidate selection (v0.2 vs base vs others) | Keep configurable; v0.2 recommended for initial experiment based on measured termination + scenario acceptance. |
| No conversational correctness benchmark (LLM-3 not started) | Shadow log + §13 test suite; do not claim production readiness. |
| `propose_subgoal` temptation | Keep marker-only; M14c-E BLOCKED; no goal hierarchy in M17. |

**Unresolved decisions:**
- Whether to extend `CognitiveRuntimeAdapter.onObservation` to return richer structured results to the language layer, vs language layer reading events/stores.
- Exact conversational prompt template and truncation policy for history.
- Whether `chat` worker path or a dedicated generation path is used for responses.
- Session persistence (ephemeral in-memory vs durable transcript) for conversation history.

---

## 16. Status legend used in this audit

- **Already implemented:** code exists in repository.
- **Verified:** exercised by tests / experiment runs (e.g. 19/19 IntegratedCognitiveBeta, 629-test suite, v0.4 eval).
- **Partially implemented:** exists but not wired into the conversational flow (e.g. worker `chat` path, `pythonEnabled`).
- **Missing:** no component exists; must be added for M17.
- **Planned:** roadmap-designated future work (LLM-2, LLM-3, M16, M18+), not to be assumed complete.

---

**Bottom line:** All building blocks for a **shadow-mode, non-authoritative language/cognition integration** already exist and are verified (worker, transport, context serializer, strict validation, ShadowModeSession, authoritative CognitiveRuntimeAdapter). What remains is a thin conversational layer (input normalization, response generation, response validation, feature flag) wired behind a default-off switch, using v0.2 as the measured candidate, with the Cognition Engine remaining authoritative. No training, no adapter promotion, no cognitive change, no tool engine, no subgoals. M17 acceptance is achievable within these bounds; LLM-2/LLM-3/M16 remain as explicitly-not-complete dependencies.
