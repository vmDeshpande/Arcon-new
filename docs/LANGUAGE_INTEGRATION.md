# Language/Cognition Integration — M17 Reference

**Status:** Authoritative consolidation of M17 readiness and Phase 1 implementation findings.
**Scope:** M17 language/cognition integration. The cognitive runtime itself is NOT described here; see `docs/COGNITIVE_RUNTIME.md`. Model training/evaluation history is NOT described here; see `docs/MODEL_DEVELOPMENT.md`.
**Governing documents:** `docs/ARCON_CORE_PRINCIPLE_v2.md`, `docs/ARCON_ROADMAP_v2.md`.

---

## Milestone status summary

| Milestone | Title | Verdict |
|---|---|---|
| M17 Phase 1 | Language interface & conversation context foundation | **COMPLETE** |
| M17 Phase 2 | Conversational model wiring & response generation | NOT STARTED |

M17 Phase 2 has NOT begun. The model is NOT integrated into live conversations. Nothing in this document claims a working conversational AI system.

---

## 1. Roadmap position

M17 is "Full Arcon language/cognition integration" (roadmap §16). It connects the adapted foundation model, live memory, Cognition Engine, and specialized engines into a complete conversational workflow:

```
Human input → input normalization → Arcon Language Model →
structured interpretation/plan → Cognition Engine validation →
memory retrieval and/or authorized tool execution → result/evidence
validation → response generation → human
```

Prerequisite status (from roadmap):
- LLM-0 (base model research/selection): design level. `Qwen/Qwen3-1.7B-Base` revision `ea980cb0a6c2ae4b936e82123acc929f1cec04c1` is the pinned, cache-verified base candidate used by v0.2/v0.3/v0.4. No fine-tuning required in LLM-0.
- LLM-1 (Arcon identity/language adaptation): v0.4 experiment complete, verdict `NO_MEANINGFUL_IMPROVEMENT`; v0.2 remains the only adapted reference adapter. None of the adapters demonstrated reliable grounded structured proposals.
- LLM-2 (structured tool use & multi-step planning): NOT STARTED. No Tool Execution Engine exists in the current runtime.
- LLM-3 (evaluation, improvement, model governance): NOT STARTED.
- M14c-F (integrated cognitive Beta): COMPLETE_WITH_LIMITATIONS (see `docs/COGNITIVE_RUNTIME.md`).
- M16 (grounded language and live context): NOT STARTED. Receptive capability before expressive generation.

**M17 acceptance criteria (roadmap §16):**
- Fluent English interaction with stable Arcon identity.
- Live memory is retrieved rather than guessed from model weights.
- Tool calls pass runtime validation and authorization.
- Decisions and tool outcomes are traceable.
- The model can ask for clarification and recover from tool errors.
- Local operation does not require an external LLM API.
- Existing M1–M14 cognitive behaviour remains intact.

---

## 2. M17 Phase 1 — complete

Phase 1 delivers the conversational interface boundary scaffold without connecting model-generated proposals to authoritative cognitive operations. It is deliberately independent of `Arcon`: constructing `Arcon` never touches this config, so the deterministic cognitive runtime is unaffected whether language integration is on or off.

### 2.1 Feature flag — default OFF, explicit opt-in

`src/llm/languageIntegration.ts` owns the single language-integration switch and model candidate selection:

- `LanguageModelCandidate = "base" | "v0.2" | "v0.3" | "v0.4"` — mirrors the four model candidates validated in the LLM1 pilot.
- `DEFAULT_LANGUAGE_INTEGRATION_CONFIG = { enabled: false, model: "base" }` — flag defaults OFF; model resolves to `base` when disabled.
- `resolveLanguageIntegrationConfig(input?)` merges caller overrides against defaults, validates `enabled` is boolean and `model` is one of the four candidates, throws a descriptive error on invalid input.
- **Single flag only** — no secondary toggles, no per-model flags, no opt-out heuristics.
- Invalid config degrades safely to disabled at the `LanguageInterface` boundary instead of breaking Arcon.

### 2.2 Bounded conversation history

`src/llm/conversationHistory.ts` — `ConversationHistory(maxMessagesPerConversation = 100, maxTotalCharactersPerConversation = 4000)`:

- In-memory, per-`conversationId` message store. `ConversationRole = "user" | "assistant" | "system"`.
- `addMessage(conversationId, role, content)` appends and enforces both bounds (oldest-first truncation across conversations for the character cap; oldest messages dropped within a conversation for the message cap).
- Consecutive identical messages from the same role in the same conversation are suppressed.
- `getSnapshot`/`getAllSnapshots` return read-only copies; `clear`/`clearAll` for reset.
- Bounds must be ≥ 1 (capped at 10000 / 1_000_000); invalid values throw.

**This is application state, not an Arcon observation. It never calls `Arcon.observe()`.**

### 2.3 Typed conversational interface

`src/llm/languageInterface.ts` — `LanguageInterface(config?)`:

- `ConversationRequest { conversationId, message }`; `ConversationResponse { conversationId, messageId, role, content, status, languageIntegrationEnabled, model, limitations, error? }`.
- `converse(request)`: validates `conversationId`; records the user message in bounded history only (never `Arcon.observe()`); when disabled returns a canned acknowledgment stating language integration is off and offering cognitive-context lookup via `requestCognitiveContext`.
- `requestCognitiveContext(input { observation })`: strict validation (`observation.id`, `observation.modality` ∈ {audio, vision, other}, `observation.timestamp` finite number, `observation.features` array); invalid → `status: "error"`, `error: "invalid_observation"`. Valid input returns `buildCognitiveContext(...)` wrapped in `CognitiveContextResponseOk`, or `CognitiveContextResponseError` on failure. Explicitly reports a missing/invalid observation instead of inventing content.
- `limitations` array documents the Phase 1 boundary: flag OFF means no model-generated proposals; conversation history is application state only; no `Arcon.observe()` is invoked from conversation.

**Phase 1 does not connect `converse` to the model transport.** When enabled, `converse` returns a structured placeholder acknowledging the disabled-by-default boundary; no expressive generation path is connected to the Cognition Engine.

### 2.4 Reused verified components

Phase 1 reuses existing shadow-mode assets (none modified):

| Component | File | Reuse role |
|---|---|---|
| Model worker (NDJSON v1) | `ml/arcon-slm/inference/model_worker.py` | Inference subprocess; initialize/health_check/propose/shutdown |
| NDJSON transport | `src/llm/transport.ts` | Spawn + serialize + timeout + request/response correlation |
| `buildCognitiveContext` | `src/llm/adapter.ts` | Bounded context snapshot for model input |
| `serializeContext` | `src/llm/adapter.ts` | Stable serialization |
| `validateProposal` + `parseProposalText` | `src/llm/adapter.ts` | Strict proposal validation + grounding + eligibility |
| `resolveCompactProposal` | `src/llm/contextSerializer.ts` | Compact-ref proposals mapped back + strict validation |
| `ShadowModeSession` | `src/llm/adapter.ts` | Non-authoritative proposal logging; disabled by default |
| `CognitiveRuntimeAdapter` | `src/cognition/runtime/CognitiveRuntimeAdapter.ts` | Authoritative cognitive flow |

---

## 3. Missing components (M17 Phase 2+)

These must be added before a model enters live conversation:

| Missing | Why | Implementation note |
|---|---|---|
| Response-generation stage | No TS component turns validated cognitive results into a user-facing answer | New bounded stage; model explains results, does not invent memory |
| Conversational model prompt contract | Worker has a `chat` path but no TS caller builds a conversational prompt from cognitive results | Define prompt assembly (user message + history + validated results + uncertainty), separate from proposal context |
| Tool Execution Engine | Core principle §7: separate engine validates tool identity/args/permissions/risk | Not in M17 initial scope (LLM-2); structured tool proposals cannot be executed yet |
| Runtime policy/permission checker | No component authorizes tool calls or memory writes | Needed before any model-initiated state change |
| Model-selection runtime config | Adapter path fixed at transport construction | Make candidate configurable via feature flag |
| Conversational metrics/evaluation harness | LLM-3 not started | Shadow log exists; no conversational correctness benchmark |

---

## 4. Model candidate assessment

Measured on the v0.4.1 test split (31 examples, greedy, identical prompts/decoding), from `docs/MODEL_DEVELOPMENT.md` §6:

| Model | Terminated | Grounded | Intention match | Exact match | Scenarios accepted |
|---|---|---|---|---|---|
| Base | 6/31 | 0/31 | 0/31 | 0/31 | 0/5 |
| v0.2 | 3/31 | 0/31 | 0/31 | 1/31 | 1/5 (S3) |
| v0.3 | 12/31 | 0/31 | 0/31 | 0/31 | 1/5 (S5) |
| v0.4 | 10/31 | 0/31 | 0/31 | 0/31 | 0/5 |

**Assessment:**
- No candidate is production-ready for structured cognitive proposals (grounded 0/31 across all four).
- **v0.2 is the most appropriate candidate for a controlled conversational integration experiment.** Lowest termination rate (3/31), fewest long/non-terminating answers, only scenario acceptance beyond chance (1/5, S3 `focus_attention`, agrees with deterministic). Termination rate is the strongest proxy for conversational usability.
- v0.4 is rejected (`NO_MEANINGFUL_IMPROVEMENT`): exact_match 0/31 < v0.2's 1/31; terminated 10/31 > 3/31; scenarios 0/5 < v0.2's 1/5. Never auto-promoted; shadow mode throughout.
- v0.3 has the highest non-termination rate (12/31) — least suitable for conversational use.
- **Recommendation:** configure the integration experiment with **v0.2 as the candidate adapter**, base as the ablation/comparison, kept configurable (base / v0.2 / v0.3 / v0.4). Do not auto-promote v0.4. All four candidates remain available in `ml/arcon-slm/outputs/`.
- v0.2 is **not** the best model across every metric (v0.3 has the highest termination count). No adapter is production-ready.

---

## 5. Model authority boundaries

- **Model may propose, never authorize.** The Cognition Engine validates evidence, manages goals and decisions, applies uncertainty and safety rules, and controls learning.
- **Memory independence:** Model weights are not authoritative or current memory. Live facts must be retrieved from Arcon-controlled stores with provenance.
- **Controlled tool execution:** The model emits structured tool requests. A separate Tool Execution Engine validates schemas, permissions, arguments and risk before execution. High-impact actions require explicit approval. The model is never the security boundary.
- **Evidence over fluency:** Fluent language, confidence or lower training loss does not establish factual correctness, understanding or safe tool use.

---

## 6. Integration risks

- Generation failures concentrate in free-form long answers and oversized contexts (bounded context + bounded `max_new_tokens` essential).
- All terminations use `eos_im_end` or `hit_max_new_tokens` only (no runaway repetition).
- None of the adapters demonstrated reliable grounded structured proposals (grounded 0/31).
- `Arcon.observe()` returns `void`; the model path only reads a serialized snapshot and returns text — nothing mutates cognitive state in shadow mode.
- No automatic `Arcon.observe()` from conversation (conversation ≠ observation).

---

## 7. Planned implementation sequence (M17 Phase 2)

Wire `converse` (when explicitly enabled behind the feature flag) to:
1. the NDJSON model transport (`src/llm/transport.ts`) + proposal validation (`validateProposal`), so an enabled model can propose — never authorize — and route validated proposals through the Cognition Engine;
2. a response-generation stage that explains validated results without inventing memory;
3. the Tool Execution Engine (LLM-2) before any structured tool proposal can be executed.

Requires LLM-2 tool execution engine and the human-review promotion gate first. M14c-B/M14c-F cognitive behavior must remain intact.
