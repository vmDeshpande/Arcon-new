// Tests for ToolCallParser (provider-neutral tool-calling protocol).

import { describe, expect, it } from "vitest";

import { ToolCallParser, type ToolCall, type ToolCallResult } from "../../../src/tools/protocol.js";

describe("ToolCallParser.parse", () => {
  it("extracts a single tool call from text", () => {
    const text = "I will look that up.\nTOOL_CALL:{\"tool\":\"persona.get_identity\",\"arguments\":{}}\nOne moment.";
    const { toolCalls, plainText } = ToolCallParser.parse(text);

    expect(toolCalls).toHaveLength(1);
    expect(toolCalls[0].tool).toBe("persona.get_identity");
    expect(toolCalls[0].arguments).toEqual({});
    expect(toolCalls[0].callId).toBeNull();
    expect(plainText).toContain("I will look that up.");
    expect(plainText).toContain("One moment.");
    expect(plainText).not.toContain("TOOL_CALL:");
  });

  it("extracts multiple tool calls from text", () => {
    const text =
      "TOOL_CALL:{\"tool\":\"persona.get_identity\",\"arguments\":{}}\nTOOL_CALL:{\"tool\":\"persona.get_personality\",\"arguments\":{}}";
    const { toolCalls, plainText } = ToolCallParser.parse(text);

    expect(toolCalls).toHaveLength(2);
    expect(toolCalls[0].tool).toBe("persona.get_identity");
    expect(toolCalls[1].tool).toBe("persona.get_personality");
    expect(plainText).toBe("");
  });

  it("parses callId when provided", () => {
    const text = "TOOL_CALL:{\"tool\":\"persona.get_identity\",\"arguments\":{},\"callId\":\"model_call_1\"}";
    const { toolCalls } = ToolCallParser.parse(text);

    expect(toolCalls[0].callId).toBe("model_call_1");
  });

  it("ignores malformed JSON in tool call lines", () => {
    const text = "TOOL_CALL:not json at all\nTOOL_CALL:{\"tool\":\"persona.get_identity\",\"arguments\":{}}";
    const { toolCalls, plainText } = ToolCallParser.parse(text);

    expect(toolCalls).toHaveLength(1);
    expect(toolCalls[0].tool).toBe("persona.get_identity");
    // Malformed line stays in plain text
    expect(plainText).toContain("not json at all");
  });

  it("ignores lines that are not tool calls", () => {
    const text = "Hello world\nJust some text";
    const { toolCalls, plainText } = ToolCallParser.parse(text);

    expect(toolCalls).toHaveLength(0);
    expect(plainText).toBe("Hello world\nJust some text");
  });

  it("handles empty input", () => {
    const { toolCalls, plainText } = ToolCallParser.parse("");
    expect(toolCalls).toHaveLength(0);
    expect(plainText).toBe("");
  });

  it("parses tool calls with nested argument objects", () => {
    const text = 'TOOL_CALL:{"tool":"persona.get_identity","arguments":{"key":"value","nested":{"a":1}}}';
    const { toolCalls } = ToolCallParser.parse(text);

    expect(toolCalls[0].arguments).toEqual({ key: "value", nested: { a: 1 } });
  });
});

describe("ToolCallParser.formatResult", () => {
  it("formats a successful result", () => {
    const result: ToolCallResult = {
      toolCallId: "call_1",
      tool: "persona.get_identity",
      status: "success",
      output: { identity: "Arcon" },
      error: null,
    };
    const line = ToolCallParser.formatResult(result);

    expect(line.startsWith("TOOL_RESULT:")).toBe(true);
    const parsed = JSON.parse(line.slice("TOOL_RESULT:".length));
    expect(parsed.toolCallId).toBe("call_1");
    expect(parsed.tool).toBe("persona.get_identity");
    expect(parsed.status).toBe("success");
    expect(parsed.output).toEqual({ identity: "Arcon" });
    expect(parsed.error).toBeNull();
  });

  it("formats an error result", () => {
    const result: ToolCallResult = {
      toolCallId: "call_2",
      tool: "persona.get_identity",
      status: "error",
      output: null,
      error: "Unknown tool",
    };
    const line = ToolCallParser.formatResult(result);

    expect(line.startsWith("TOOL_RESULT:")).toBe(true);
    const parsed = JSON.parse(line.slice("TOOL_RESULT:".length));
    expect(parsed.status).toBe("error");
    expect(parsed.error).toBe("Unknown tool");
  });
});

describe("ToolCallParser.parseResults", () => {
  it("parses multiple tool results from text", () => {
    const text =
      "TOOL_RESULT:{\"toolCallId\":\"call_1\",\"tool\":\"persona.get_identity\",\"status\":\"success\",\"output\":{},\"error\":null}\nTOOL_RESULT:{\"toolCallId\":\"call_2\",\"tool\":\"persona.get_identity\",\"status\":\"error\",\"output\":null,\"error\":\"failed\"}";
    const results = ToolCallParser.parseResults(text);

    expect(results).toHaveLength(2);
    expect(results[0].toolCallId).toBe("call_1");
    expect(results[0].status).toBe("success");
    expect(results[1].toolCallId).toBe("call_2");
    expect(results[1].status).toBe("error");
    expect(results[1].error).toBe("failed");
  });

  it("ignores non-result lines", () => {
    const text = "Hello\nTOOL_RESULT:{\"toolCallId\":\"call_1\",\"tool\":\"test\",\"status\":\"success\",\"output\":null,\"error\":null}\nWorld";
    const results = ToolCallParser.parseResults(text);
    expect(results).toHaveLength(1);
  });

  it("returns empty array for empty input", () => {
    expect(ToolCallParser.parseResults("")).toHaveLength(0);
  });
});


