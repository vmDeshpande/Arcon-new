# Tool Execution Architecture

## Overview

The Tool Execution Engine is a model-independent, deterministic pipeline that
mediates every tool call originating from the language model or any other
principal. It implements the controlled tool-access layer described in the
Arcon architecture: the LLM is a replaceable language engine and never owns
memory, authorizes decisions, or directly modifies persona files.

## Design Goals

1. **Model independence** — the engine has no dependency on any language
   model or provider. Model-generated input is treated as untrusted until
   validated.
2. **No self-authorization** — the model cannot approve its own tool calls,
   grant permissions, or disable policies. Forbidden tool IDs include
   `persona.approve_proposal`, `persona.approve_rollback`,
   `tools.grant_permission`, `tools.disable_policy`, and
   `tools.self_authorize`.
3. **Append-only audit** — every execution (success or failure) is recorded
   in an append-only JSONL audit log that the model cannot write to.
4. **Bounded execution** — per-call timeouts, per-turn call budgets, per-turn
   duration budgets, and request/response size limits prevent runaway
   execution.
5. **Human approval gating** — proposal and mutating tools require trusted
   human approval before execution; approvals cannot be fabricated by the
   model.

## Pipeline

Each `ToolExecutor.execute()` call runs through these stages, in order:

1. **Request envelope validation** — validates `toolCallId`, `toolName`,
   `arguments`, `conversationId`, `turnId`, `timestamp`.
2. **Request size bound** — rejects payloads exceeding `maxRequestBytes`.
3. **Tool registry lookup** — resolves the tool by ID; unknown tools are
   denied.
4. **Argument schema validation** — strict JSON Schema validation (rejects
   unexpected fields via `additionalProperties: false`).
5. **Context correlation** — validates principal, session, and correlation
   context; model approval claims are never trusted.
6. **Policy evaluation** — `PolicyEngine` classifies the tool, checks
   permissions, and returns `allow`, `require_approval`, or `deny`.
7. **Human approval gate** — when `require_approval`, the engine checks that
   a trusted capability token exists in `approvedCapabilities`. The model
   cannot self-approve.
8. **Execution handler** — runs the tool handler with per-call timeout and
   `AbortSignal` cancellation.
9. **Output schema validation** — validates the handler's raw output against
   the declared `outputSchema`.
10. **Response size bound** — rejects responses exceeding `maxResponseBytes`.
11. **Provenance + append-only audit** — records the result, policy decision,
    approval reference, and validation outcome to the audit log. Audit
    failure never bypasses the original result.

## Modules

| File | Responsibility |
|------|----------------|
| `src/tools/types.ts` | Core contracts: `ToolDefinition`, `ToolCallRequest`, `ToolExecutionContext`, `ToolExecutionResult`, `ToolProvenance`, `ToolError`, `ToolStatus`, `TrustedPrincipal`, `AuditMetadata` |
| `src/tools/errors.ts` | `ToolErrorCode` enum and error factory functions |
| `src/tools/validation.ts` | Deterministic JSON Schema subset validator |
| `src/tools/registry.ts` | `ToolRegistry` — explicit allowlisted tool registration and lookup (no execution) |
| `src/tools/policy.ts` | `PolicyEngine` — risk classification, permission checks, `allow`/`require_approval`/`deny` decisions, forbidden tool IDs |
| `src/tools/approval.ts` | `ApprovalService`, `ApprovalStore`, `MemoryApprovalStore`, `FileApprovalStore` — application-facing approval management (model-inaccessible); `FileApprovalStore` is durable JSONL-backed |
| `src/tools/audit.ts` | `AuditLogger` — append-only JSONL audit log with redacted/hashed arguments |
| `src/tools/executor.ts` | `ToolExecutor` — the full execution pipeline |
| `src/tools/protocol.ts` | `ToolCallParser` — provider-neutral text-based tool-calling syntax (`TOOL_CALL:`/`TOOL_RESULT:`) parsed from model output |
| `src/tools/providers/persona/` | Persona tool provider: definitions, handlers, and factory wiring `PersonaRepository`, `PersonaRetrievalService`, `PersonaChangeService` |
| `src/tools/index.ts` | Barrel export |

## Security Boundaries

- The language model never participates in policy decisions, approval
  creation, or audit writing.
- Tool handlers execute only after policy + approval checks pass.
- All model-supplied arguments are validated against a strict JSON Schema
  before reaching the handler.
- Per-call timeouts and `AbortSignal` cancellation bound handler execution.
- Per-turn call count and duration budgets prevent turn-level exhaustion.
- Request and response payload sizes are capped.
- Audit records are append-only; torn/corrupt lines are skipped on read.

## Persona Tool Provider

The first tool provider integrates the existing Persona System. Read-only
tools (`persona.get_identity`, `persona.get_character`,
`persona.search_characters`, `persona.search_lore`,
`persona.search_events`, `persona.search_relationships`,
`persona.get_change_history`) expose persona data to the model. Proposal
tools (`persona.propose_personality_change`,
`persona.propose_lore_update`, `persona.propose_relationship_update`)
allow the model to formulate governed persona change proposals that require
separate human approval before application through
`PersonaChangeService.applyProposal`.

Proposals are persisted via `FileProposalStore` (append-only JSONL under the
persona data root) or `MemoryProposalStore` (in-memory, for tests).

## Tool-Calling Bridge

The `ToolCallBridge` (`src/llm/toolCallBridge.ts`) connects `LanguageInterface`
to `ToolExecutor` through a provider-neutral, text-based tool-calling protocol
(`src/tools/protocol.ts`). Since the local model (Qwen/Qwen3-1.7B-Base base)
and the `NdjsonModelTransport` payload have no native tool-call fields, the
model emits tool calls as `TOOL_CALL:` lines embedded in natural language.

**Protocol syntax:**
```
TOOL_CALL:{"tool":"persona.get_identity","arguments":{}}
```
Results are fed back as:
```
TOOL_RESULT:{"toolCallId":"call_1","tool":"persona.get_identity","status":"success","output":{...},"error":null}
```

**Bounded loop:** `maxToolIterations` (default 5) caps tool-call iterations per
conversation turn. The loop stops when the model emits no tool calls, when the
cap is reached, or when a follow-up `converse()` returns non-`ok`.

**Authority boundaries:**
- The model principal cannot self-approve or bypass policy (enforced by
  `ToolExecutor`).
- Only read-only, permission-free tools are executable by the model principal.
- Human/system principals may be granted capabilities through the trusted
  `grantCapability`/`revokeCapability` boundary (not model-callable).
- The bridge never calls `Arcon.observe()` and never mutates Arcon state.

## Production Integration

The production composition root is `src/llm/toolRuntime.ts` (`createToolRuntime()`).
It constructs and wires all tool runtime components:

1. **ToolRegistry** — allowlist of registered tools
2. **PolicyEngine** — authorization decisions (model does not participate)
3. **ApprovalService + FileApprovalStore** — durable, restart-surviving approvals (not `MemoryApprovalStore`, which is test-only)
4. **AuditLogger** — append-only JSONL audit log outside model-accessible surfaces
5. **ToolExecutor** — full execution pipeline, created once and reused across turns
6. **Persona tool provider** — registers 10 tools (7 read-only, 3 proposal) into the shared registry
7. **ToolCallBridge** — bounded tool-calling loop between model and executor
8. **LanguageInterface** — conversation entry point, delegates to `ToolCallBridge` when configured

`LanguageInterface.converse()` delegates to `ToolCallBridge.converse()` when a bridge is configured. When no bridge is configured, it runs a direct conversational model call without tool calling.

**Provider compatibility:** Qwen3-1.7B-Base base model does not reliably emit `TOOL_CALL:` format in response to user queries (smoke-tested). Fine-tuning would be required for reliable tool execution but is optional per roadmap.
