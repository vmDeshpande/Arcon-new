// Bridge connecting LanguageInterface to the ToolExecutionEngine.
//
// Implements a provider-neutral tool-calling loop: the language model emits
// TOOL_CALL lines in its natural-language response, the bridge parses them,
// executes each through ToolExecutor (policy + approval + audit), and feeds
// TOOL_RESULT lines back to the model. The loop is bounded to prevent
// unbounded execution.
//
// Authority boundaries:
// - The model principal cannot self-approve or bypass policy (enforced by
//   ToolExecutor).
// - Only read-only, permission-free tools are executable by the model
//   principal. Human/system principals may be granted capabilities through
//   the trusted grantCapability/revokeCapability boundary.
// - The bridge never calls Arcon.observe() and never mutates Arcon state.

import type { ConversationRequest, ConversationResponse } from "./languageInterface.js";
import type { LanguageInterface } from "./languageInterface.js";
import type { ToolExecutor } from "../tools/executor.js";
import type { ToolExecutionResult, TrustedPrincipal } from "../tools/types.js";
import { ToolCallParser, type ToolCallResult } from "../tools/protocol.js";

export interface ToolCallBridgeOptions {
  /** Maximum tool-call iterations per conversation turn (bounded loop). Default 5. */
  maxToolIterations?: number;
  /** Trusted principal initiating tool calls. Defaults to a model principal. */
  principal?: TrustedPrincipal;
  /** Permissions granted to the principal. */
  permissions?: readonly string[];
  /** Capabilities explicitly approved for this session. */
  approvedCapabilities?: readonly string[];
  /** Session ID for audit correlation. */
  sessionId?: string;
}

export class ToolCallBridge {
  private readonly languageInterface: LanguageInterface;
  private readonly toolExecutor: ToolExecutor;
  private readonly maxToolIterations: number;
  private readonly sessionId: string;
  private principal: TrustedPrincipal;
  private permissions: string[];
  private approvedCapabilities: string[];

  constructor(
    languageInterface: LanguageInterface,
    toolExecutor: ToolExecutor,
    options: ToolCallBridgeOptions = {},
  ) {
    this.languageInterface = languageInterface;
    this.toolExecutor = toolExecutor;
    this.maxToolIterations = options.maxToolIterations ?? 5;
    this.sessionId = options.sessionId ?? `session_${crypto.randomUUID()}`;
    this.principal = options.principal ?? {
      id: "model",
      type: "model",
      label: "language model",
    };
    this.permissions = [...(options.permissions ?? [])];
    this.approvedCapabilities = [...(options.approvedCapabilities ?? [])];
  }

  /** Process a conversation request with tool-calling support. Executes a
   * bounded loop: model generates -> parse tool calls -> execute -> feed
   * results back -> repeat. Returns the final model response. */
  async converse(request: ConversationRequest): Promise<ConversationResponse> {
    const turnId = `turn_${crypto.randomUUID()}`;
    const correlationId = `corr_${crypto.randomUUID()}`;

    // Initial turn through LanguageInterface (converseDirect to avoid recursion
    // through converse()->toolCallBridge->converse()).
    let response = await this.languageInterface.converseDirect(
      request,
      turnId,
      [],
      false,
    );

    // Bounded tool-calling loop.
    let iterations = 0;
    while (iterations < this.maxToolIterations) {
      const { toolCalls } = ToolCallParser.parse(response.content);
      if (toolCalls.length === 0) break;

      // Execute tool calls sequentially through the ToolExecutor.
      const results: ToolCallResult[] = [];
      for (const toolCall of toolCalls) {
        results.push(
          await this.executeToolCall(toolCall, request.conversationId, turnId, correlationId),
        );
      }

      // Feed results back to the model as a follow-up user message.
      const followUp = results.map((r) => ToolCallParser.formatResult(r)).join("\n");

      const nextResponse = await this.languageInterface.converseDirect(
        {
          conversationId: request.conversationId,
          message: followUp,
        },
        turnId,
        [],
        false,
      );

      // If the follow-up failed (e.g. context unavailable), stop and return
      // the last successful response.
      if (nextResponse.status !== "ok") {
        return response;
      }

      response = nextResponse;
      iterations += 1;
    }

    // If the loop exited on the iteration budget and the final response still
    // contains tool calls, they were NOT executed. Report an explicit incomplete
    // result rather than presenting unexecuted tool calls as completed. No retry
    // and no execution is introduced here.
    if (ToolCallParser.parse(response.content).toolCalls.length > 0) {
      return this.incompleteResponse(response);
    }
    return response;
  }

  /** Build an explicit incomplete response when the iteration budget was
   * reached with unexecuted tool calls. Strips unexecuted TOOL_CALL lines and
   * appends a clear notice. Does not execute or retry anything. */
  private incompleteResponse(response: ConversationResponse): ConversationResponse {
    const unexecuted = ToolCallParser.parse(response.content).toolCalls.length;
    const stripped = response.content
      .split("\n")
      .filter((line) => !/^\s*TOOL_CALL:\s*\{/.test(line))
      .join("\n")
      .trim();
    const notice = `\n\n[Tool execution incomplete: iteration limit reached before ${unexecuted} tool call(s) could be executed. No unexecuted tool call was performed.]`;
    return {
      ...response,
      content: `${stripped}${notice}`,
      limitations: [...response.limitations, "tool_iteration_exhausted"],
    };
  }

  /** Execute a single tool call through the ToolExecutor pipeline. */
  private async executeToolCall(
    toolCall: { tool: string; arguments: Record<string, unknown>; callId: string | null },
    conversationId: string,
    turnId: string,
    correlationId: string,
  ): Promise<ToolCallResult> {
    const toolCallId = `call_${crypto.randomUUID()}`;
    const startTime = Date.now();

    try {
      const result: ToolExecutionResult = await this.toolExecutor.execute({
        request: {
          toolCallId,
          providerRequestId: toolCall.callId ?? "",
          toolName: toolCall.tool,
          arguments: toolCall.arguments,
          conversationId,
          turnId,
          timestamp: startTime,
          cognitiveContextRef: null,
          personaContextRef: null,
        },
        principal: this.principal,
        permissions: this.permissions,
        approvedCapabilities: this.approvedCapabilities,
        sessionId: this.sessionId,
        correlationId,
        auditMetadata: {
          recordedAt: startTime,
          recordedBy: this.principal.id,
          provenance: "tool_call_bridge",
        },
      });

      return {
        toolCallId,
        tool: result.toolName,
        status: result.status === "success" ? "success" : "error",
        output: result.output,
        error: result.error?.message ?? null,
      };
    } catch (err) {
      return {
        toolCallId,
        tool: toolCall.tool,
        status: "error",
        output: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /** Trusted application boundary: grant a capability to the session principal.
   * Not model-callable. */
  grantCapability(toolId: string): void {
    if (!this.approvedCapabilities.includes(toolId)) {
      this.approvedCapabilities.push(toolId);
    }
  }

  /** Trusted application boundary: revoke a capability from the session
   * principal. Not model-callable. */
  revokeCapability(toolId: string): void {
    this.approvedCapabilities = this.approvedCapabilities.filter((id) => id !== toolId);
  }

  /** Get the currently approved capabilities (read-only). */
  getApprovedCapabilities(): readonly string[] {
    return [...this.approvedCapabilities];
  }

  /** Get the current principal (read-only). */
  getPrincipal(): TrustedPrincipal {
    return { ...this.principal };
  }
}
