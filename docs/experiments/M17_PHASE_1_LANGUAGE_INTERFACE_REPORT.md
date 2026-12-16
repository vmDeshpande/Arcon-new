# M17 Phase 1 — Language Interface & Conversation Context Foundation

**Status:** Complete — Phase 1 foundation only. No training, no adapter promotion, no cognitive behavior change, no tool execution engine, no subgoal/goal-hierarchy work, no commit, no push.
**Repository:** `Arcon-new`, branch `main`, HEAD `38517a2` (working tree clean except 2 untracked curated-dataset ZIPS kept local).
**Core principle:** `docs/ARCON_CORE_PRINCIPLE_v2.md` v2.0 — Cognition Engine authoritative; model may propose, never authorize; local-first. Language integration is a passive boundary; nothing here calls `Arcon.observe()` or mutates cognitive state.
**Prerequisite:** `M17_LANGUAGE_COGNITION_INTEGRATION_READINESS.md` (audit only). Phase 1 delivers the interface scaffold; LLM-2 (tool execution engine) remains not started.

---

## Scope delivered

Three new TS modules under `src/llm/`, plus three new test files:

| File | Responsibility |
|---|---|
| `src/llm/languageIntegration.ts` | Single language-integration feature flag + model candidate selection. |
| `src/llm/conversationHistory.ts` | Bounded, per-conversation in-memory message history (oldest-first truncation, consecutive-duplicate suppression). |
| `src/llm/languageInterface.ts` | Typed conversational interface (`converse`, `requestCognitiveContext`); reuses `buildCognitiveContext`/`serializeContext` from `src/llm/adapter.ts` + `src/llm/contextSerializer.ts`. |
| `tests/LanguageFeatureFlag.test.ts` | Flag default OFF, candidate validation, safe degradation, explicit opt-in. |
| `tests/ConversationHistory.test.ts` | Bounds, truncation, dedupe, roles, snapshots. |
| `tests/LanguageInterface.test.ts` | Typed requests/responses, flag behaviour, missing-observation boundary, invalid-message handling. |

All modules live under `src/llm/` alongside the existing verified shadow-mode assets (`adapter.ts`, `transport.ts`, `contextSerializer.ts`). None are wired into `Arcon.observe()`.

---

## 1. Feature flag — default OFF, explicit opt-in

### `src/llm/languageIntegration.ts`

- `LanguageModelCandidate = "base" | "v0.2" | "v0.3" | "v0.4"` — mirrors the four model candidates validated in the LLM1 pilot (v0.4 rejected: `NO_MEANINGFUL_IMPROVEMENT`; v0.2 is the reference adapter).
- `DEFAULT_LANGUAGE_INTEGRATION_CONFIG = { enabled: false, model: "base" }` — flag defaults OFF; model resolves to `base` when disabled.
- `resolveLanguageIntegrationConfig(input?)` merges caller overrides against defaults, validates `enabled` is boolean and `model` is one of the four candidates, throws a descriptive error on invalid input.
- **Single flag only** — no secondary toggles, no per-model flags, no opt-out heuristics.
- Invalid config degrades safely to disabled at the `LanguageInterface` boundary instead of breaking Arcon; constructing `Arcon` never touches this config, so the deterministic cognitive runtime is unaffected whether language integration is on or off.

### `tests/LanguageFeatureFlag.test.ts` — 4 tests

- default config is `{ enabled: false, model: "base" }`
- explicit opt-in `{ enabled: true, model: "v0.2" }` is accepted
- invalid `model` throws; invalid `enabled` throws
- `LanguageInterface` constructs with default flag OFF and reports `languageIntegrationEnabled: false`

---

## 2. Bounded conversation history

### `src/llm/conversationHistory.ts`

- `ConversationHistory(maxMessagesPerConversation = 100, maxTotalCharactersPerConversation = 4000)` — in-memory, per-`conversationId` message store.
- `ConversationRole = "user" | "assistant" | "system"`; `ConversationMessage { role, content, timestamp }`.
- `addMessage(conversationId, role, content)` appends and enforces both bounds (truncates oldest-first across all conversations when `maxTotalCharactersPerConversation` is exceeded; drops oldest messages within a conversation when `maxMessagesPerConversation` is exceeded).
- Consecutive identical messages from the same role in the same conversation are suppressed (no duplicate spam).
- `getSnapshot(conversationId)` / `getAllSnapshots()` return read-only snapshots; `clear(conversationId)` / `clearAll()` for reset.
- Validation: `maxMessagesPerConversation` and `maxTotalCharactersPerConversation` must be ≥ 1 (bounded by `10000` / `1_000_000`); invalid values throw.

### `tests/ConversationHistory.test.ts` — 14 tests

- add + retrieve; per-conversation isolation; `ConversationRole` values
- message-count truncation (oldest-first); character-total truncation across conversations
- consecutive-duplicate suppression (same role, same conversation)
- snapshot immutability (returned arrays are copies)
- clear / clearAll; validation throws on `maxMessagesPerConversation = 0` and negative character limit

---

## 3. Typed conversational interface

### `src/llm/languageInterface.ts`

- `ConversationRequest { conversationId, message }`; `ConversationResponse { conversationId, messageId, role, content, status, languageIntegrationEnabled, model, limitations, error? }`.
- `LanguageInterface(config?)` — constructed with an optional `LanguageIntegrationConfig` (defaults OFF).
- `converse(request)`:
  - validates `conversationId` (non-empty string); invalid → `status: "error"`, `error: "invalid_request"`.
  - records the user message in bounded conversation history **only** — application state, not an Arcon observation; never calls `Arcon.observe()`.
  - when disabled: returns a canned acknowledgment stating language integration is off and offering cognitive-context lookup via `requestCognitiveContext`.
  - when enabled: builds a cognitive context via `buildCognitiveContext`/`serializeContext` for model proposal (shadow-mode scaffold; model may propose, never authorize). No actual model call is made in Phase 1 — the interface returns a structured placeholder acknowledging the disabled-by-default boundary.
- `requestCognitiveContext(input { observation })`:
  - strict input validation (`observation.id`, `observation.modality` ∈ {audio, vision, other}, `observation.timestamp` finite number, `observation.features` array); invalid → `status: "error"`, `error: "invalid_observation"`.
  - returns `buildCognitiveContext(...)` result wrapped in `CognitiveContextResponseOk`, or `CognitiveContextResponseError` on failure.
  - explicitly reports a missing/invalid observation instead of inventing content.
- `limitations` array documents the Phase 1 boundary: flag OFF means no model-generated proposals; conversation history is application state only; no `Arcon.observe()` is invoked from conversation.

### `tests/LanguageInterface.test.ts` — 31 tests

- `ConversationRequest` / `ConversationResponse` shapes; `messageId` UUID format; `role: "assistant"`
- disabled-by-default: `languageIntegrationEnabled: false`, `limitations` non-empty
- invalid `conversationId` → `status: "error"`, `error: "invalid_request"`
- empty message recorded in history without erroring (message-only validation)
- `requestCognitiveContext` missing `observation` / missing `id` / non-finite `timestamp` / bad `modality` → `status: "error"`, `error: "invalid_observation"`
- valid observation → `status: "ok"` with bounded context fields
- `resolveLanguageIntegrationConfig` / `LanguageModelCandidate` re-exported for consumers

---

## 4. Verification results

| Check | Result |
|---|---|
| New-module tests (`LanguageFeatureFlag` + `ConversationHistory` + `LanguageInterface`) | 49 passed / 49 (3 files) |
| Full suite `npm test` | 678 passed / 678 (41 files) — baseline 629 preserved + 49 new |
| `npx tsc --noEmit --skipLibCheck` total | 914 error lines — all pre-existing TS1295/TS1287 config-class errors (matching the 880 baseline measured before Phase 1) |
| New semantic errors in Phase 1 files | **0** — fixed `TS2741`/`TS2365` (config limits typing), `TS2322` (modality type), `TS2459` (missing re-exports); only TS1295/TS1287 config-class remain, which are pre-existing across the whole codebase |

Exit codes: `npm test` → 0; `tsc` → non-zero solely due to pre-existing TS1295/TS1287 config-class errors (no new semantic errors introduced).

---

## 5. Constraints honored

- No commit, no push, no branch switch.
- No adapters/weights/datasets/checkpoints modified.
- `Arcon.observe()` never called from conversation; conversation history is application state, not cognitive observation.
- Model may propose, never authorize; shadow-mode-only scaffold; no expressive generation path connected to Cognition Engine.
- Existing M1–M14 cognitive behaviour intact (678-test baseline green).

---

## 6. What Phase 1 does NOT deliver (intentionally deferred)

- LLM-2 structured tool execution engine (no Tool Execution Engine exists in the runtime).
- Expressive model generation connected to `converse`; `converse` returns a scaffold acknowledgment when disabled.
- Persistence of conversation history (in-memory only; documented restart limitation).
- Automatic `Arcon.observe()` from conversation (conversation ≠ observation).
- Model candidate promotion or governance; v0.4 remains rejected.

---

## Next step (Phase 2 / M17 continuation)

Wire `converse` (when explicitly enabled) to the NDJSON model transport (`src/llm/transport.ts`) + proposal validation (`validateProposal`) so an enabled model can propose — never authorize — and route validated proposals through the Cognition Engine. Requires LLM-2 tool execution engine and human-review promotion gate first.
