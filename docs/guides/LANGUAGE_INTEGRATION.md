# Language/Cognition Integration — M17 Reference

**Status:** Authoritative consolidation of M17 readiness and Phase 1 implementation findings.
**Scope:** M17 language/cognition integration. The cognitive runtime itself is NOT described here; see `../reference/COGNITIVE_RUNTIME.md`. Model training/evaluation history is NOT described here; see `../../experiments/llm/MODEL_DEVELOPMENT.md`.
**Governing documents:** `../ARCON_CORE_PRINCIPLE_v2.md`, `../ARCON_ROADMAP_v2.md`.

---

## Milestone status summary

| Milestone | Title | Verdict |
|---|---|---|
| M17 Phase 1 | Language interface & conversation context foundation | **COMPLETE** |
| M17 Phase 2 | Conversational model wiring & response generation | **COMPLETE** (smoke-tested against local v0.2 adapter) |
| M17 Phase 3 | Cognitive context wiring & ShadowModeSession integration | **COMPLETE_WITH_LIMITATIONS** |
| M17 Production | Arcon → LanguageInterface bridge via CognitiveContextProvider | **COMPLETE** |
| LLM-2 Production | Tool Execution Engine → LanguageInterface integration | **COMPLETE_WITH_LIMITATIONS** |

M17 Phase 2 is complete. The `converse()` path connects through the NDJSON model transport to the persistent Python model worker for real local conversational inference, gated behind the feature flag (default OFF). Smoke test verified end-to-end against the v0.2 adapter on the local GPU.

M17 Phase 3 wiring is complete with limitations. The typed `EvidenceBundle` contract is enforced through `requestCognitiveContext()` and `buildCognitiveContext()` (no `unknown`/`as never`), `converse()` accepts a `CognitiveContextProvider` and returns `context_unavailable` when no context is available instead of fabricating an observation, and `ShadowModeSession` is imported and genuinely invoked by `propose()` — proposals are routed through the session with deterministic comparison (`deterministicAgreement: null` when no correlated decision is supplied).

**M17 Production bridge** (`src/llm/arconLanguageBridge.ts`): `ArconLanguageBridge` connects Arcon's production cognitive runtime to `LanguageInterface` via `CognitiveContextProvider`. The bridge subscribes to `Arcon`'s `OBSERVATION_RECEIVED` event to track the current observation, then provides a read-only provider that retrieves evidence via `arcon.evidenceRetriever.retrieve()`, runs reasoning via `arcon.reasoningEngine`, reads active goals via `arcon.goals.getActiveGoals()`, and computes the deterministic candidate type via `arcon.cognitiveRuntime.decisionSystem.decide()`. The bridge never calls `Arcon.observe()`, never mutates any cognitive store, and enforces stale-context prevention (each `observe()` enables exactly one `converse()` turn; a second `converse()` without a new `observe()` returns `context_unavailable`). `LanguageInterface.propose()` accepts an optional `deterministicCandidateType` parameter so `deterministicAgreement` can be non-null when a correlated decision exists.

Authority boundaries are preserved: the model never calls `Arcon.observe()`, never writes memory, never creates goals, never bypasses DecisionSystem.

---

## 1. Roadmap position

M17 is "Full Arcon language/cognition integration" (roadmap §16). It connects
the language model, live memory, Cognition Engine, and specialized engines
into a complete conversational workflow:

```
Human input → input normalization → Language Model →
structured interpretation/plan → Cognition Engine validation →
memory retrieval and/or authorized tool execution → result/evidence
validation → response generation → human
```

The language model is a replaceable component — it is not Arcon. The Persona
System under `src/persona/` maintains Arcon's identity, personality, and
character independently of any language model. Fine-tuning is optional and
is not a prerequisite for Arcon's personality or conversational capability.

Prerequisite status (from roadmap):
- LLM-0 (pluggable provider architecture): PROPOSED. `Qwen/Qwen3-1.7B-Base`
  revision `ea980cb0a6c2ae4b936e82123acc929f1cec04c1` is the pinned,
  cache-verified base candidate used by v0.2/v0.3/v0.4. No fine-tuning
  required in LLM-0.
- LLM-1 (Arcon model adaptation): OPTIONAL. v0.4 experiment complete, verdict
  `NO_MEANINGFUL_IMPROVEMENT`; v0.2 remains the only adapted reference adapter.
  None of the adapters demonstrated reliable grounded structured proposals.
  Fine-tuning does not define Arcon's personality and is not mandatory.
- LLM-2 (Tool Execution Engine): IMPLEMENTED (`src/tools/`, `../architecture/TOOL_EXECUTION_ARCHITECTURE.md`). Registry, policy, approval, audit, executor, and persona provider are complete.
- Tool-Calling Bridge: IMPLEMENTED AND WIRED INTO PRODUCTION (`src/llm/toolCallBridge.ts`, `src/tools/protocol.ts`, `src/llm/toolRuntime.ts`, `src/llm/languageInterface.ts`). Provider-neutral text-based tool-calling protocol (`TOOL_CALL:`/`TOOL_RESULT:`) connects `LanguageInterface` to `ToolExecutor` through a bounded loop. Production composition root `createToolRuntime()` wires `ToolRegistry`, `PolicyEngine`, `ApprovalService` (with durable `FileApprovalStore`), `AuditLogger`, `ToolExecutor`, Persona tool provider, and `ToolCallBridge` together. `LanguageInterface.converse()` delegates to `ToolCallBridge` when configured.
- Provider compatibility limitation: Qwen3-1.7B-Base base model does not reliably emit `TOOL_CALL:` format in response to user queries (smoke-tested; model echoes instruction text or produces unrelated output). Fine-tuning would be required for reliable tool execution but is optional per roadmap.
- LLM-3 (architecture evaluation): REDESIGNED. Not started.
- M14c-F (integrated cognitive Beta): COMPLETE_WITH_LIMITATIONS
  (see `../reference/COGNITIVE_RUNTIME.md`).
- M16 (grounded language): REDESIGNED. Not started. Receptive capability
  before expressive generation.
- Persona System: IMPLEMENTED (see `../architecture/PERSONA_ARCHITECTURE.md`).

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
- `converse(request)`: validates `conversationId`; records the user message in bounded history only (never `Arcon.observe()`); when disabled returns a canned acknowledgment; when enabled, assembles a conversational prompt from the identity contract + bounded history + current message and sends it through the persistent Python model worker via `NdjsonModelTransport.chat()`; validates the model response (empty → `invalid_response`, token-cap hit → `truncated_generation`, timeout → `timeout`, worker failure → `worker_failure`); appends the assistant message to history only after validation passes. When a `cognitiveContextProvider` is configured and enabled, `converse()` calls it before assembling the prompt; if no provider is configured or it returns `null`, `converse()` returns `status: "context_unavailable"` — never fabricating a synthetic observation.
- `requestCognitiveContext(input { observation })`: strict validation (`observation.id`, `observation.modality` ∈ {audio, vision, other}, `observation.timestamp` finite number, `observation.features` array); invalid → `status: "error"`, `error: "invalid_observation"`. Valid input returns `buildCognitiveContext(...)` wrapped in `CognitiveContextResponseOk`, or `CognitiveContextResponseError` on failure. Explicitly reports a missing/invalid observation instead of inventing content. `CognitiveContextRequest.bundle` is typed as `EvidenceBundle | null` and `reasoningResults` as `readonly ReasoningResult[]` — no `unknown`, no `as never`.
- `limitations` array documents the Phase 1 boundary: flag OFF means no model-generated proposals; conversation history is application state only; no `Arcon.observe()` is invoked from conversation.

**Phase 2 connects `converse` to the model transport.** When enabled, `converse` builds a conversational prompt via `createConversationalPrompt` and sends it through `NdjsonModelTransport.chat()` to the persistent Python model worker. Response validation gates assistant-message storage; failed/incomplete generations are not stored as successful assistant messages.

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
| `ShadowModeSession` | `src/llm/adapter.ts` | Non-authoritative proposal logging; genuinely wired into `LanguageInterface.propose()` via `ShadowModeSession.propose()` (transport: ModelWorker); enabled when language integration is enabled; records accepted/rejected/transport_error proposals; `deterministicAgreement` null when no correlated decision is supplied |
| `CognitiveRuntimeAdapter` | `src/cognition/runtime/CognitiveRuntimeAdapter.ts` | Authoritative cognitive flow |

---

## 3. Missing components (post-Phase-2)

These remain for post-M17 work:

| Missing | Why | Implementation note |
|---|---|---|
| Tool Execution Engine | Core principle §7: separate engine validates tool identity/args/permissions/risk | Implemented (`src/tools/`); structured tool proposals can be executed through the pipeline |
| Runtime policy/permission checker | No component authorizes tool calls or memory writes | Implemented (`src/tools/policy.ts`); authorizes tool calls before execution |
| Conversational metrics/evaluation harness | LLM-3 not started | Shadow log exists; no conversational correctness benchmark |

### Tool-Calling Bridge

`src/llm/toolCallBridge.ts` connects `LanguageInterface` to `ToolExecutor` via
a provider-neutral, text-based tool-calling protocol (`src/tools/protocol.ts`).
Since the local model and `NdjsonModelTransport` have no native tool-call
fields, the model emits `TOOL_CALL:` lines in natural language. The bridge
parses these, executes each through `ToolExecutor` (policy + approval + audit),
and feeds `TOOL_RESULT:` lines back to the model in a bounded loop
(`maxToolIterations`, default 5).

**Authority:** the model principal cannot self-approve or bypass policy. Only
read-only, permission-free tools are executable by the model principal.
Human/system principals may be granted capabilities through the trusted
`grantCapability`/`revokeCapability` boundary.

---

## 4. Model candidate assessment

Measured on the v0.4.1 test split (31 examples, greedy, identical prompts/decoding), from `../../experiments/llm/MODEL_DEVELOPMENT.md` §6:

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

## 7. Planned implementation sequence (M17 Phase 2 — complete)

M17 Phase 3 wiring is complete with limitations:

1. Typed `EvidenceBundle` contract: `CognitiveContextRequest.bundle` is `EvidenceBundle | null`, `reasoningResults` is `readonly ReasoningResult[]`, `observation` is `Observation`, `goals` is `readonly Goal[]`, `evaluatedCandidates` is `readonly EvaluatedCandidate[]` — no `unknown`, no `as never` casts.
2. `CognitiveContextProvider` added to `LanguageInterface` constructor; `converse()` calls it when enabled and returns `context_unavailable` when no provider or null result.
3. `ShadowModeSession` imported and genuinely invoked by `propose()` through `ShadowModeSession.propose(ctx.context, null)` with `ModelWorker` as `ProposalTransport`; `ShadowResult` mapped to return type; `deterministicAgreement: null` when no correlated decision supplied.
4. `LanguageInterface.propose()` accepts an optional `deterministicCandidateType` parameter; when supplied, `deterministicAgreement` reports whether the shadow proposal agrees with the deterministic decision.
5. Authority boundaries preserved: model never calls `Arcon.observe()`, never writes memory, never creates goals, never bypasses DecisionSystem; `propose_subgoal` remains marker-only (M14c-E BLOCKED).
6. `ArconLanguageBridge` (`src/llm/arconLanguageBridge.ts`): connects Arcon's production cognitive runtime to `LanguageInterface` via `CognitiveContextProvider`; subscribes to `OBSERVATION_RECEIVED`, retrieves evidence, runs reasoning, reads active goals, computes deterministic candidate type; enforces stale-context prevention (observe → converse → turn complete); never calls `Arcon.observe()`, never mutates state.

Smoke test (2026-12-17): v0.2 adapter loaded on local GPU (~10s, ~1385MB VRAM), `initialize`/`health_check`/`chat`/`shutdown` all returned valid protocol v1 NDJSON responses. Chat generated an Arcon-aligned response with promptTokens/outputTokens/finishReason correctly propagated. Live cognitive context integration verified: `converse()` fetches a bounded cognitive context snapshot and passes it to the model worker through the conversational prompt.

Tests: `tests/LiveCognitiveContext.test.ts` (9 tests), `tests/ShadowProposalIntegration.test.ts` (7 tests), `tests/GroundedLanguageResponse.test.ts` (6 tests), `tests/LanguageInterface.test.ts`, `tests/LiveModelInference.test.ts`, `tests/ArconLanguageBridge.test.ts` (15 tests) — all passing. Full regression suite (post-LLM-2): **1021 tests across 64 files, all passing** (verified 2026-12-21; includes LLM-2 Tool Execution Engine, bridge, proposal lifecycle/restart, and Phase 4 failure-path tests).

`npx tsc --noEmit` reports pre-existing TS1295/TS1287 configuration-class errors only; **zero new semantic errors** introduced in `src/llm/` or `tests/`.

Requires LLM-2 tool execution engine and the human-review promotion gate first. M14c-B/M14c-F cognitive behavior must remain intact.
