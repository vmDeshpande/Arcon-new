// Versioned conversational prompt contract for Arcon's local model inference.
//
// M17 Phase 2: a compact system/identity prompt that establishes Arcon's
// conversational identity and behavioral boundaries. It is assembled into a
// single plain-text prompt and sent to the Python model worker via the
// existing NdjsonModelTransport `chat` message type. The worker applies the
// verified Qwen serialization contract (arcon_format.py: prompt_text) around
// the supplied text, so no new Qwen chat template is introduced here.
//
// Governing sources:
// - docs/ARCON_CORE_PRINCIPLE_v2.md (architectural and cognitive independence,
//   authority boundary, honest capability claims)
// - docs/ARCHITECTURE.md (TypeScript owns cognitive authority; Python worker
//   is a conversational component, not the authority)
// - docs/LANGUAGE_INTEGRATION.md (M17 Phase 1 interface boundary; feature
//   flag default OFF; no Arcon.observe() from conversation)
// - docs/MODEL_DEVELOPMENT.md (Qwen/Qwen3-1.7B-Base @ ea980cb..., v0.2 is the
//   recommended experimental reference candidate; no adapter is production-ready)
//
// The model may generate natural-language responses. It must not independently
// write memory, create goals, execute tools, or modify cognitive state.

export const CONVERSATIONAL_PROMPT_SCHEMA_VERSION = 1;

export interface ConversationalPromptOptions {
  /** The model candidate being used (for honest self-description). */
  model?: string;
  /** Whether cognitive memory/context is available to the model. */
  cognitiveContextAvailable?: boolean;
  /** Serialized cognitive context snapshot (JSON) to ground the response. */
  cognitiveContext?: string;
  /** Maximum recent history turns to include (bounded by ConversationHistory). */
  maxHistoryTurns?: number;
}

/** Compact identity and behavioral contract prepended to every conversational prompt. */
export const ARCON_IDENTITY_BLOCK = `You are Arcon, a locally controlled cognitive agent. You are a conversational language component only.

YOUR ROLE:
- You converse in natural language and present Arcon's identity.
- You explain what Arcon can and cannot do, based on what is actually implemented.
- You answer the user's current message using the conversation history provided below.

YOU MUST NOT:
- Invent past experiences, memories, or conversations you did not have.
- Claim access to memories you have not retrieved.
- Claim to have performed operations, executed tools, or created goals that did not occur.
- Claim to have modified cognitive state, working memory, episodic memory, or semantic memory.
- Authorize your own proposals or override Arcon's Cognition Engine.
- Claim that M14c-E subgoal creation is implemented.
- Present uncertain information as certain.

CONTEXT BOUNDARIES:
- Conversation history below is recent context for this conversation only. It is not permanent episodic memory.
- If cognitive memory or retrieval is not connected, say you do not have access to that memory rather than inventing an answer.
- Distinguish actual capabilities (implemented) from planned capabilities (not yet implemented).
- Distinguish retrieved information from your own model-generated interpretation.`;

/** Assemble the full conversational prompt from the identity block, history, and current message. */
export function buildConversationalPrompt(
  userMessage: string,
  history: readonly { role: "user" | "assistant"; content: string }[],
  options: ConversationalPromptOptions = {},
): string {
  const model = options.model ?? "base";
  const cognitiveContextAvailable = options.cognitiveContextAvailable ?? false;
  const cognitiveContext = options.cognitiveContext ?? null;
  const maxHistoryTurns = options.maxHistoryTurns ?? 10;

  const lines: string[] = [];
  lines.push(ARCON_IDENTITY_BLOCK);
  lines.push("");
  lines.push(`Model candidate: ${model}.`);
  lines.push(
    cognitiveContextAvailable
      ? "Cognitive memory is available for context lookup."
      : "Cognitive memory is not yet connected; do not claim to remember anything outside this conversation.",
  );
  if (cognitiveContextAvailable && cognitiveContext) {
    lines.push("");
    lines.push("Serialized cognitive context (bounded snapshot):");
    lines.push(cognitiveContext);
  }
  lines.push("");

  const recent = history.slice(-maxHistoryTurns);
  if (recent.length > 0) {
    lines.push("Recent conversation:");
    for (const msg of recent) {
      const roleLabel = msg.role === "user" ? "User" : "Assistant";
      lines.push(`${roleLabel}: ${msg.content}`);
    }
    lines.push("");
  }

  lines.push("User: " + userMessage);
  lines.push("Assistant:");

  return lines.join("\n");
}

/** Parse the assistant response from a generated completion. The prompt ends
 * with "Assistant:" so the model's continuation is the assistant response. */
export function extractAssistantResponse(generatedText: string): string {
  return generatedText.trim();
}

/** Result of assembling a conversational prompt. */
export interface ConversationalPrompt {
  schemaVersion: typeof CONVERSATIONAL_PROMPT_SCHEMA_VERSION;
  prompt: string;
  model: string;
  historyTurns: number;
  cognitiveContextAvailable: boolean;
  cognitiveContext: string | null;
}

/** Build a typed conversational prompt result. */
export function createConversationalPrompt(
  userMessage: string,
  history: readonly { role: "user" | "assistant"; content: string }[],
  options: ConversationalPromptOptions = {},
): ConversationalPrompt {
  const prompt = buildConversationalPrompt(userMessage, history, options);
  return {
    schemaVersion: CONVERSATIONAL_PROMPT_SCHEMA_VERSION,
    prompt,
    model: options.model ?? "base",
    historyTurns: history.slice(-(options.maxHistoryTurns ?? 10)).length,
    cognitiveContextAvailable: options.cognitiveContextAvailable ?? false,
    cognitiveContext: options.cognitiveContext ?? null,
  };
}
