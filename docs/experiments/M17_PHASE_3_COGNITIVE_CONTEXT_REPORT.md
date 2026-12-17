# M17 Phase 3: Cognitive Context and Shadow-Mode Wiring Completion Report

**Status:** COMPLETE_WITH_LIMITATIONS  
**Date:** 2026-12-17  
**Repository:** C:\Projects\Arcon-new  
**Branch:** main (HEAD: 8992697)

---

## 1. Original Wiring Defects

Two critical integration defects were identified during the M17 Phase 3 verification audit:

### Defect 1 — No real EvidenceBundle reaches the model

- `CognitiveContextRequest.bundle` was typed as `unknown`, bypassing the type contract.
- `LanguageInterface.converse()` passed only a synthetic observation with no bundle.
- `LanguageInterface.propose()` used `input.bundle as never`, so `buildCognitiveContext()` received `null` instead of actual cognitive evidence.
- `requestCognitiveContext()` used `as never` casts for `bundle`, `reasoningResults`, `goals`, and `evaluatedCandidates`.

**Result:** Qwen received synthetic observation context rather than real episodic, semantic, working-memory, and reasoning information.

### Defect 2 — ShadowModeSession is disconnected

- `ShadowModeSession` exists in `src/llm/adapter.ts:286` but was never imported anywhere in `src/`.
- `LanguageInterface.propose()` directly invoked `worker.propose()` + `parseProposalText()`, bypassing `ShadowModeSession` entirely.
- Proposals were neither routed through nor recorded by `ShadowModeSession`. No shadow log, no deterministic comparison.

---

## 2. Fixes Applied

### 2.1 Typed EvidenceBundle integration (Defect 1)

**File modified:** `src/llm/languageInterface.ts`

- Replaced `bundle?: unknown` with `bundle?: EvidenceBundle | null`, importing the actual `EvidenceBundle` type from `src/cognition/reasoning/types.js`.
- Replaced `reasoningResults?: readonly unknown[]` with `reasoningResults?: readonly ReasoningResult[]`, importing the actual `ReasoningResult` type.
- Replaced inline observation object with `observation?: Observation`, importing `Observation` from `src/core/types.js`.
- Typed `goals?: readonly Goal[]` and `evaluatedCandidates?: readonly EvaluatedCandidate[]` using real types.
- Removed all `as never` casts in `requestCognitiveContext()`.
- `buildCognitiveContext()` now receives real, typed `EvidenceBundle`, `ReasoningResult[]`, `Goal[]`, and `EvaluatedCandidate[]` values.
- `exactOptionalPropertyTypes`-safe conditional property construction used for optional fields.

### 2.2 Cognitive context provider (Defect 1, conversational path)

- Added `CognitiveContextProvider` type: a read-only callback supplying `{ observation, bundle, reasoningResults } | null` without calling `Arcon.observe()`.
- `LanguageInterface` constructor accepts optional `cognitiveContextProvider`.
- `converse()` calls the provider when the feature flag is enabled.
- When no provider is configured, or the provider returns `null`, `converse()` returns `status: "context_unavailable"` — never fabricating a synthetic observation.
- Added `"context_unavailable"` to `ConversationStatus`.

### 2.3 ShadowModeSession wiring (Defect 2)

**File modified:** `src/llm/languageInterface.ts`

- Imported `ShadowModeSession` from `./adapter.js`.
- `LanguageInterface` holds a lazily-created `ShadowModeSession` instance.
- `propose()` routes through `ShadowModeSession.propose(ctx.context, null)`, using the `ModelWorker` as the `ProposalTransport`.
- `ShadowResult` is mapped to the `LanguageInterface.propose()` return type: `accepted` → `ok: true`, `rejected` → `ok: false` with reason, `transport_error` → `ok: false` with reason, `disabled` → `ok: false`.
- `deterministicAgreement` field reports `null` when no correlated deterministic decision is supplied (comparison unavailable).

---

## 3. Proposal Lifecycle

```
Actual EvidenceBundle + ReasoningResult
        |
        v
requestCognitiveContext() [typed, no casts]
        |
        v
buildCognitiveContext() [real cognitive evidence]
        |
        v
serializeContext()
        |
        v
ShadowModeSession [transport = ModelWorker]
        |
        v
transport.propose(ctx) [NDJSON propose to Python worker]
        |
        v
Raw model output
        |
        v
parseProposalText() + validateProposal() [inside ShadowModeSession]
        |
        v
ShadowResult recorded [accepted / rejected / transport_error]
        |
        v
deterministicAgreement [null when no correlated decision]
        |
        v
LanguageInterface.propose() returns mapped result
```

Proposals remain non-authoritative: never executed by `DecisionSystem`, never mutate WorkingMemory/EpisodicMemory/SemanticMemory/goals/predictions/attention, never registered with `PendingDecisionLifecycle`, never dispatched to `InternalIntentionHandlers`. M14c-E remains BLOCKED.

---

## 4. Deterministic Comparison

- `ShadowModeSession.propose(ctx, deterministicCandidateType)` is called with `null` from `LanguageInterface.propose()` (no correlated decision available through the language interface boundary).
- `agreesWithDeterministic` is `null` → reported as `deterministicAgreement: null` (comparison unavailable).
- Comparison requires legitimate correlation (same observation/evidence/decision context). No fake deterministic decision is created.
- Unrelated decisions cannot be compared because no `deterministicCandidateType` is supplied.

---

## 5. Authority Boundaries Preserved

- Model never calls `Arcon.observe()`.
- Model never writes WorkingMemory, EpisodicMemory, SemanticMemory, goals, predictions, or attention state.
- Model never creates goals or subgoals (`propose_subgoal` marker-only, M14c-E BLOCKED).
- Model never registers pending decisions or dispatches internal intentions.
- Model never executes tools.
- `ShadowModeSession` records proposals through its designated non-authoritative mechanism only.
- `ConversationHistory` remains application state only, not cognitive memory.

---

## 6. Test Coverage

**Test files:**
- `tests/LiveCognitiveContext.test.ts` — 9 tests
- `tests/ShadowProposalIntegration.test.ts` — 7 tests
- `tests/GroundedLanguageResponse.test.ts` — 6 tests

**Test categories covered:**
- Typed cognitive context: real `EvidenceBundle` accepted, real `ReasoningResult` type, missing bundle, invalid context, mismatched observation IDs, provenance preservation, no unchecked casts.
- Conversational context: `converse()` receives actual cognitive context via provider, real episode IDs in serialized context, missing context returns `context_unavailable`, context limits enforced, no `Arcon.observe()` call.
- Proposal generation: valid local proposal, valid abstention, invalid observation, missing context, real EvidenceBundle + reasoning results.
- ShadowModeSession integration: session invoked, proposal recorded, `deterministicAgreement` null when no correlated decision.
- Authority isolation: no memory writes, no goal/subgoal creation, no intention execution.

**Full suite: 738/738 passing (45 files)** — up from 728 (10 new tests).

---

## 7. TypeScript Diagnostics

- Zero new semantic errors introduced in `src/llm/` or `tests/`.
- Pre-existing TS1295/TS1287 configuration-class errors unchanged (CommonJS vs ESM under `verbatimModuleSyntax`).
- Pre-existing TS2375/TS2345 errors unchanged.

---

## 8. Known Limitations

1. **No real local-model verification completed:** The Python model worker / GPU was not available for a live end-to-end inference test during this session. Mock-based tests verify the TypeScript wiring, but Flow A (grounded conversation with real model) and Flow B (structured proposal with real model) from the mission requirements could not be executed.

2. **`deterministicAgreement` is always `null`:** `LanguageInterface.propose()` passes `null` as `deterministicCandidateType` because no correlated `DecisionResult` is available through the language interface boundary. Deterministic comparison requires a caller to supply a correlated decision through a future integration point.

3. **`cognitiveContextProvider` must be explicitly configured:** `converse()` returns `context_unavailable` when enabled but no provider is configured. This is intentional — the language interface does not reach into Arcon's cognitive runtime to fetch evidence; the caller must supply a provider.

4. **ShadowModeSession enabled by default:** When the language integration flag is enabled, `ShadowModeSession` is created with `enabled: true`. There is no separate shadow-mode toggle; it follows the language integration flag.

---

## 9. Files Created and Modified

### Created:
- `docs/experiments/M17_PHASE_3_COGNITIVE_CONTEXT_REPORT.md` (this report)

### Modified:
- `src/llm/languageInterface.ts` — typed `CognitiveContextRequest`, added `CognitiveContextProvider`, `context_unavailable` status, wired `ShadowModeSession` into `propose()`, updated `converse()` to use provider
- `tests/LiveCognitiveContext.test.ts` — updated for typed context, provider, `context_unavailable`
- `tests/ShadowProposalIntegration.test.ts` — updated for ShadowModeSession wiring, `deterministicAgreement`
- `tests/GroundedLanguageResponse.test.ts` — updated for provider, `context_unavailable`
- `tests/LanguageInterface.test.ts` — added `cognitiveContextProvider` to enabled tests
- `tests/LiveModelInference.test.ts` — added `cognitiveContextProvider` to enabled tests

---

## 10. Phase 4 Readiness

M17 Phase 3 is **COMPLETE_WITH_LIMITATIONS**. The wiring defects are resolved:
- Real typed `EvidenceBundle` reaches `buildCognitiveContext()`.
- `ShadowModeSession` is imported and genuinely invoked.
- Model proposals are non-authoritative.

**Phase 4 readiness:** The language/cognition interface is now correctly wired. Phase 4 work (M15 language contracts, M16 grounded language, LLM-2 tool execution engine) can proceed on top of this foundation. The remaining limitation is the absence of live local-model verification (Flow A and Flow B), which requires GPU/Python worker availability.

---

## 11. Git State

- Branch: `main`
- HEAD: `8992697`
- Status: Modified files listed above; no commits or pushes made.
