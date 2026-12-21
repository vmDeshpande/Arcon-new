// Provider-neutral tool-calling protocol.
//
// The language model has no native structured tool-calling support (the Qwen
// base model and the NdjsonModelTransport payload have no tool-call fields).
// This protocol defines a text-based tool-calling syntax that the model can
// emit in its natural-language responses. A bridge layer parses these calls
// and executes them through the ToolExecutionEngine.
//
// Model-originated text is untrusted: every tool call is validated,
// policy-checked, and approval-gated by the ToolExecutor before execution.
// The model cannot self-approve or bypass the pipeline.

export const TOOL_CALL_PREFIX = "TOOL_CALL:";
export const TOOL_RESULT_PREFIX = "TOOL_RESULT:";

/** A tool call extracted from model-generated text. All fields are untrusted
 * until validated by the ToolExecutionEngine. */
export interface ToolCall {
  /** Tool name/ID requested by the model. */
  tool: string;
  /** Structured arguments supplied by the model (untrusted). */
  arguments: Record<string, unknown>;
  /** Optional model-supplied correlation ID (untrusted, display only). */
  callId: string | null;
}

/** The result of executing a tool call, to be fed back to the model. */
export interface ToolCallResult {
  /** Engine-assigned tool call ID. */
  toolCallId: string;
  /** Tool name that was executed. */
  tool: string;
  status: "success" | "error";
  /** Tool output (only present on success). */
  output: unknown | null;
  /** Error message (only present on error). */
  error: string | null;
}

/** Options for the tool-calling protocol. */
export interface ToolCallProtocolOptions {
  /** Maximum tool-call iterations per conversation turn (bounded loop). */
  maxToolIterations?: number;
}

/** Parses tool calls from model-generated text and formats results for
 * feedback to the model. The syntax is line-based:
 *
 *   TOOL_CALL:{"tool":"persona.get_identity","arguments":{}}
 *
 * Results are formatted as:
 *
 *   TOOL_RESULT:{"toolCallId":"...","tool":"persona.get_identity","status":"success","output":{...}}
 */
export class ToolCallParser {
  private static readonly toolCallRegex = /^TOOL_CALL:\s*(\{.*\})\s*$/m;

  /** Extract all tool calls from text. Returns the tool calls and the
   * remaining plain text with tool-call lines removed. */
  static parse(text: string): { toolCalls: ToolCall[]; plainText: string } {
    const toolCalls: ToolCall[] = [];
    let plainText = text;

    const lines = text.split(/\r?\n/);
    const keptLines: string[] = [];

    for (const line of lines) {
      const match = line.match(this.toolCallRegex);
      if (!match) {
        keptLines.push(line);
        continue;
      }
      const jsonStr = match[1];
      if (typeof jsonStr !== "string") {
        keptLines.push(line);
        continue;
      }
      try {
        const parsed = JSON.parse(jsonStr);
        if (parsed && typeof parsed === "object" && typeof parsed.tool === "string") {
          toolCalls.push({
            tool: parsed.tool,
            arguments:
              parsed.arguments && typeof parsed.arguments === "object" && !Array.isArray(parsed.arguments)
                ? (parsed.arguments as Record<string, unknown>)
                : {},
            callId: typeof parsed.callId === "string" ? parsed.callId : null,
          });
        }
      } catch {
        // Malformed JSON in tool call: skip it, keep the line in plain text.
        keptLines.push(line);
      }
    }

    plainText = keptLines.join("\n").trim();
    return { toolCalls, plainText };
  }

  /** Format a tool result as a TOOL_RESULT line for feedback to the model. */
  static formatResult(result: ToolCallResult): string {
    return `${TOOL_RESULT_PREFIX}${JSON.stringify({
      toolCallId: result.toolCallId,
      tool: result.tool,
      status: result.status,
      output: result.output,
      error: result.error,
    })}`;
  }

  /** Parse TOOL_RESULT lines from model-generated text. */
  static parseResults(text: string): ToolCallResult[] {
    const results: ToolCallResult[] = [];
    const lines = text.split(/\r?\n/);
    for (const line of lines) {
      if (!line.startsWith(TOOL_RESULT_PREFIX)) continue;
      const jsonStr = line.slice(TOOL_RESULT_PREFIX.length).trim();
      try {
        const parsed = JSON.parse(jsonStr);
        if (parsed && typeof parsed === "object" && typeof parsed.toolCallId === "string") {
          results.push({
            toolCallId: parsed.toolCallId,
            tool: typeof parsed.tool === "string" ? parsed.tool : "",
            status: parsed.status === "success" ? "success" : "error",
            output: parsed.output ?? null,
            error: typeof parsed.error === "string" ? parsed.error : null,
          });
        }
      } catch {
        // Skip malformed results.
      }
    }
    return results;
  }
}
