// Tests for ToolCallBridge - connects LanguageInterface to ToolExecutor.

import { describe, expect, it, vi } from "vitest";

import { ToolCallBridge } from "../../../src/llm/toolCallBridge.js";
import { ToolCallParser } from "../../../src/tools/protocol.js";
import type { ConversationResponse, LanguageInterface } from "../../../src/llm/languageInterface.js";
import type { ToolExecutor } from "../../../src/tools/executor.js";
import type { ToolExecutionResult, ToolStatus } from "../../../src/tools/types.js";
import type { TrustedPrincipal } from "../../../src/tools/types.js";

function mockLanguageInterface(responses: ConversationResponse[]): LanguageInterface {
  let index = 0;
  return {
    converseDirect: vi.fn(async (): Promise<ConversationResponse> => {
      if (responses.length === 0) throw new Error("no responses queued");
      const response = responses[Math.min(index, responses.length - 1)]!;
      index = Math.min(index + 1, responses.length - 1);
      return response;
    }),
  } as unknown as LanguageInterface;
}

function mockToolExecutor(results: ToolExecutionResult[]): ToolExecutor {
  let index = 0;
  return {
    execute: vi.fn(async (): Promise<ToolExecutionResult> => {
      if (results.length === 0) throw new Error("no results queued");
      const result = results[Math.min(index, results.length - 1)]!;
      index = Math.min(index + 1, results.length - 1);
      return result;
    }),
  } as unknown as ToolExecutor;
}

function makeSuccessResponse(content: string): ConversationResponse {
  return {
    conversationId: "conv_1",
    messageId: "msg_1",
    role: "assistant",
    content,
    status: "ok",
    languageIntegrationEnabled: false,
    model: "base",
    limitations: [],
  };
}

function makeToolExecutionResult(status: ToolStatus = "success", output: unknown = null): ToolExecutionResult {
  return {
    toolCallId: "call_1",
    executionId: "exec_1",
    toolId: "persona.get_identity",
    toolName: "persona.get_identity",
    status,
    startTime: Date.now(),
    endTime: Date.now(),
    durationMs: 10,
    output,
    error: status === "success" ? null : { code: "execution_failure", message: "failed", retryable: false, details: null },
    provenance: {
      toolId: "persona.get_identity",
      toolVersion: "1",
      category: "read",
      riskLevel: "low",
      validationOutcome: "passed",
      policyDecision: "allow",
      approvalReference: null,
    },
    approvalReference: null,
  };
}

const modelPrincipal: TrustedPrincipal = { id: "model", type: "model", label: "language model" };

describe("ToolCallBridge.converse", () => {
  it("returns model response when no tool calls are present", async () => {
    const li = mockLanguageInterface([makeSuccessResponse("Hello, how can I help?")]);
    const te = mockToolExecutor([]);
    const bridge = new ToolCallBridge(li, te);

    const response = await bridge.converse({ conversationId: "conv_1", message: "Hello" });

    expect(response.status).toBe("ok");
    expect(response.content).toBe("Hello, how can I help?");
    expect(te.execute).not.toHaveBeenCalled();
  });

  it("executes a tool call and feeds the result back", async () => {
    const toolCallText = "I'll look that up.\nTOOL_CALL:{\"tool\":\"persona.get_identity\",\"arguments\":{}}";
    const finalResponse = makeSuccessResponse("The identity is Arcon.");

    const li = mockLanguageInterface([makeSuccessResponse(toolCallText), finalResponse]);
    const te = mockToolExecutor([makeToolExecutionResult("success", { identity: "Arcon" })]);
    const bridge = new ToolCallBridge(li, te, { principal: modelPrincipal });

    const response = await bridge.converse({ conversationId: "conv_1", message: "Who are you?" });

    expect(response.status).toBe("ok");
    expect(response.content).toBe("The identity is Arcon.");
    expect(te.execute).toHaveBeenCalledTimes(1);
    expect(li.converseDirect).toHaveBeenCalledTimes(2);
  });

  it("handles tool execution errors gracefully", async () => {
    const toolCallText = "TOOL_CALL:{\"tool\":\"persona.get_identity\",\"arguments\":{}}";
    const finalResponse = makeSuccessResponse("The tool failed.");

    const li = mockLanguageInterface([makeSuccessResponse(toolCallText), finalResponse]);
    const te = mockToolExecutor([makeToolExecutionResult("execution_failure", null)]);
    const bridge = new ToolCallBridge(li, te, { principal: modelPrincipal });

    const response = await bridge.converse({ conversationId: "conv_1", message: "Who are you?" });

    expect(response.status).toBe("ok");
    expect(response.content).toBe("The tool failed.");
    expect(te.execute).toHaveBeenCalledTimes(1);
  });

  it("respects the max tool iteration bound", async () => {
    // Model keeps requesting tool calls; bridge should stop after max iterations.
    const toolCallText = "TOOL_CALL:{\"tool\":\"persona.get_identity\",\"arguments\":{}}";
    const responses = Array(10).fill(makeSuccessResponse(toolCallText));

    const li = mockLanguageInterface(responses);
    const te = mockToolExecutor(Array(10).fill(makeToolExecutionResult("success", {})));
    const bridge = new ToolCallBridge(li, te, { principal: modelPrincipal, maxToolIterations: 3 });

    const response = await bridge.converse({ conversationId: "conv_1", message: "Who are you?" });

    expect(response.status).toBe("ok");
    // Initial call + 3 tool iterations = 4 converse calls total
    expect(li.converseDirect).toHaveBeenCalledTimes(4);
    expect(te.execute).toHaveBeenCalledTimes(3);
  });

  it("returns an explicit incomplete response instead of unexecuted tool calls", async () => {
    // Model keeps requesting tool calls past the iteration budget; the final
    // unexecuted call must not be reported as completed or executed.
    const toolCallText = "TOOL_CALL:{\"tool\":\"persona.get_identity\",\"arguments\":{}}";
    const responses = Array(4).fill(makeSuccessResponse(toolCallText));

    const li = mockLanguageInterface(responses);
    const te = mockToolExecutor(Array(3).fill(makeToolExecutionResult("success", {})));
    const bridge = new ToolCallBridge(li, te, { principal: modelPrincipal, maxToolIterations: 2 });

    const response = await bridge.converse({ conversationId: "conv_1", message: "Who are you?" });

    expect(response.status).toBe("ok");
    // Only 2 tool calls executed; the 3rd+ requested call is not executed.
    expect(te.execute).toHaveBeenCalledTimes(2);
    expect(response.content).toContain("[Tool execution incomplete");
    expect(response.content).toContain("No unexecuted tool call was performed.");
    expect(response.content).not.toContain("TOOL_CALL:");
    expect(response.limitations).toContain("tool_iteration_exhausted");
  });

  it("stops when the follow-up converse returns non-ok status", async () => {
    const toolCallText = "TOOL_CALL:{\"tool\":\"persona.get_identity\",\"arguments\":{}}";
    const errorResponse: ConversationResponse = {
      conversationId: "conv_1",
      messageId: "msg_2",
      role: "assistant",
      content: "Context unavailable.",
      status: "context_unavailable",
      languageIntegrationEnabled: false,
      model: "base",
      limitations: ["context_unavailable"],
    };

    const li = mockLanguageInterface([makeSuccessResponse(toolCallText), errorResponse]);
    const te = mockToolExecutor([makeToolExecutionResult("success", {})]);
    const bridge = new ToolCallBridge(li, te, { principal: modelPrincipal });

    const response = await bridge.converse({ conversationId: "conv_1", message: "Who are you?" });

    expect(response.status).toBe("ok");
    expect(response.content).toBe(toolCallText);
    // Only 2 converse calls: initial + 1 follow-up that failed
    expect(li.converseDirect).toHaveBeenCalledTimes(2);
  });
});

describe("ToolCallBridge.capability management", () => {
  it("grants and revokes capabilities", async () => {
    const li = mockLanguageInterface([makeSuccessResponse("Hello")]);
    const te = mockToolExecutor([]);
    const bridge = new ToolCallBridge(li, te, { principal: modelPrincipal });

    expect(bridge.getApprovedCapabilities()).toEqual([]);

    bridge.grantCapability("persona.get_identity");
    expect(bridge.getApprovedCapabilities()).toContain("persona.get_identity");

    bridge.revokeCapability("persona.get_identity");
    expect(bridge.getApprovedCapabilities()).not.toContain("persona.get_identity");
  });

  it("does not duplicate capabilities on repeated grant", async () => {
    const li = mockLanguageInterface([makeSuccessResponse("Hello")]);
    const te = mockToolExecutor([]);
    const bridge = new ToolCallBridge(li, te, { principal: modelPrincipal });

    bridge.grantCapability("persona.get_identity");
    bridge.grantCapability("persona.get_identity");

    const caps = bridge.getApprovedCapabilities();
    expect(caps.filter((c) => c === "persona.get_identity")).toHaveLength(1);
  });
});

describe("ToolCallBridge principal", () => {
  it("defaults to a model principal", () => {
    const li = mockLanguageInterface([makeSuccessResponse("Hello")]);
    const te = mockToolExecutor([]);
    const bridge = new ToolCallBridge(li, te);

    expect(bridge.getPrincipal().type).toBe("model");
  });

  it("accepts a custom principal", () => {
    const humanPrincipal: TrustedPrincipal = { id: "user_1", type: "human", label: "Human" };
    const li = mockLanguageInterface([makeSuccessResponse("Hello")]);
    const te = mockToolExecutor([]);
    const bridge = new ToolCallBridge(li, te, { principal: humanPrincipal });

    expect(bridge.getPrincipal()).toEqual(humanPrincipal);
  });
});


