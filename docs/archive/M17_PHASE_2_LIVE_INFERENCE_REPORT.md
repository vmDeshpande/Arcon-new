# M17 Phase 2 — Live Inference Report

**Date:** 2026-12-17\
**Milestone:** M17 Phase 2 — Conversational model wiring & response generation\
**Verdict:** COMPLETE (smoke-tested against local v0.2 adapter)\
**Repository:** `Arcon-new` (branch `main`)

## Summary

M17 Phase 2 connects `LanguageInterface.converse()` (gated behind the
feature flag, default OFF) to the persistent Python model worker through
the existing NDJSON model transport (`src/llm/transport.ts`).
Real local conversational inference through the Qwen3-1.7B-Base model
with the v0.2 adapter was verified end-to-end on the local GPU.

## Changes

### New files

| File | Purpose |
|---|---|
| `src/llm/conversationalPrompt.ts` | Versioned conversational prompt contract (schema v1): `ARCON_IDENTITY_BLOCK`, `buildConversationalPrompt`, `createConversationalPrompt`; accepts `cognitiveContext` serialized JSON |
| `src/llm/modelWorker.ts` | `ModelWorker` lifecycle manager: lazy start, single instance, `ensureLoaded`, `chat`, `propose`, `healthCheck`, `shutdown`, path resolvers |
| `tests/LiveModelInference.test.ts` | 38 tests: worker lifecycle, transport, model selection, conversation behavior, response validation, cognitive safety, prompt contract, path resolution |
| `tests/LiveCognitiveContext.test.ts` | 4 tests: `converse()` fetches bounded cognitive context when enabled, disabled path skips context |
| `tests/ShadowProposalIntegration.test.ts` | 4 tests: `propose()` sends NDJSON `propose` message, parses/validates via `parseProposalText`/`validateProposal`, disabled/invalid observation handling |
| `tests/GroundedLanguageResponse.test.ts` | 4 tests: grounded response references cognitive context, user message recorded first, assistant appended after validation |

### Modified files

| File | Change |
|---|---|
| `src/llm/languageInterface.ts` | `converse()` now async; fetches live cognitive context via `requestCognitiveContext()` when enabled, passes `cognitiveContextAvailable: true` with serialized context; new `propose()` method for shadow-mode proposals; `createConversationalPrompt` builds the prompt; response validation gates assistant-message storage; extended `ConversationStatus` (9 statuses); metadata fields; worker injection option for testing |
| `src/llm/transport.ts` | Added `chat()` method sending `chat` message type; forwards `finishReason`, `promptTokens`, `outputTokens` |
| `ml/arcon-slm/inference/model_worker.py` | `chat` handler returns `finishReason`/`promptTokens`/`outputTokens`; `generate()` returns token counts; fixed `NameError` bug (`max_new_tokens` → `max_new`) found during smoke test |
| `src/llm/conversationalPrompt.ts` | `ConversationalPromptOptions` accepts `cognitiveContext` serialized string; prompt includes serialized context when available; `ConversationalPrompt` result carries `cognitiveContextAvailable` and `cognitiveContext` |

## Architecture

```
Human input → converse() → requestCognitiveContext() → identity block + history + message +
  serialized cognitive context → createConversationalPrompt() → ModelWorker.chat() →
  NdjsonModelTransport → Python model_worker.py (Qwen3-1.7B-Base + v0.2 adapter) →
  response validation → assistant message stored only on success → human

Shadow proposals: propose() → requestCognitiveContext() → ModelWorker.propose() →
  NdjsonModelTransport.propose() → Python model_worker.py → parseProposalText/validateProposal
  → accepted/rejected result (never executed by DecisionSystem)
```

### Authority boundary (preserved)

- `LanguageInterface` never calls `Arcon.observe()`.
- Never mutates WorkingMemory, EpisodicMemory, SemanticMemory, goals, or any Arcon store.
- Conversation history is application state only, bounded (100 msgs / 4000 chars).
- Never creates goals or subgoals; `propose_subgoal` remains marker-only (M14c-E BLOCKED).
- Never overrides DecisionSystem; the model is conversational only.
- Never submits model outputs as cognitive decisions.

## Test results

| Suite | Tests | Status |
|---|---|---|
| `tests/LiveModelInference.test.ts` | 38 | PASS |
| `tests/LiveCognitiveContext.test.ts` | 4 | PASS |
| `tests/ShadowProposalIntegration.test.ts` | 4 | PASS |
| `tests/GroundedLanguageResponse.test.ts` | 4 | PASS |
| Full TypeScript suite | 728 | PASS (0 failing, 45 files) |
| `npx tsc --noEmit` | 1105 diagnostic lines | All pre-existing TS1295/TS1287 config-class; zero new semantic errors |

## Smoke test (live local inference)

**Date:** 2026-12-17\
**Hardware:** RTX 3050 Laptop GPU, 6GB VRAM\
**Model:** `Qwen/Qwen3-1.7B-Base` @ `ea980cb0a6c2ae4b936e82123acc929f1cec04c1`\
**Adapter:** `ml/arcon-slm/outputs/arcon-identity-pilot` (v0.2)\
**Quantization:** 4-bit (nf4, double quant)\
**Load time:** ~10s\
**VRAM:** ~1385MB

| Message type | Result |
|---|---|
| `initialize` | `success: true`, adapter loaded |
| `health_check` | `success: true`, `status: ok` |
| `chat` | `success: true`, Arcon-aligned response, `promptTokens: 30`, `outputTokens: 64`, `finishReason: hit_max_new_tokens` |
| `shutdown` | `success: true`, `status: shutting_down` |

The chat response contained Arcon identity ("I am Arcon, a conversational agent...") and honest capability claims ("I am not a sentient being..."), consistent with the `ARCON_IDENTITY_BLOCK`.

### Bug found and fixed

`ml/arcon-slm/inference/model_worker.py` `chat` handler referenced
`max_new_tokens` but the variable was named `max_new`. Fixed to `max_new`.
This caused `chat` requests to return `NameError` before the fix.

## Known limitations

- Feature flag defaults OFF; explicit enablement required. No adapter promoted to production.
- v0.2 is the recommended experimental reference adapter; not production-ready (grounded 0/31 on v0.4.1 test split per `../experiments/llm/MODEL_DEVELOPMENT.md`).
- No Tool Execution Engine (LLM-2) — structured tool proposals cannot be executed yet.
- No conversational metrics/evaluation harness (LLM-3 not started).
- Model-selection runtime config: adapter path resolved at transport construction time.

## Next steps

- M15-A language contracts, M16 grounded language, LLM-2 tool execution engine.
- Human-review promotion gate before any adapter is promoted.
- Conversational correctness benchmark harness.
- M17 Phase 3 considerations: structured proposal integration with pending-decision lifecycle, grounded response refinement with live memory retrieval.
