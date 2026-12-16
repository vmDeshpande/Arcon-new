// Bounded, in-memory conversation history.
//
// M17 Phase 1: a small, independently testable conversation history layer
// that keeps conversational interaction distinct from authoritative cognitive
// observation. Conversation history is ephemeral application state, not
// episodic or semantic memory: it is never automatically promoted into
// EpisodicMemory, SemanticMemory, or any Arcon store, and it does not
// trigger Arcon.observe().
//
// Design:
// - Multiple conversations, each with a stable caller-supplied ID.
// - Ordered messages with explicit role validation (user | assistant | system).
// - Bounded message count and bounded total characters per conversation.
// - Deterministic truncation: when a bound is exceeded, oldest messages are
//   dropped first (newest retained).
// - Optional consecutive-duplicate suppression so a repeated identical user
//   utterance does not inflate history.
// - No database persistence in this phase; state is lost on restart.
//   Documented as a known limitation.

export type ConversationRole = "user" | "assistant" | "system";

export interface ConversationMessage {
  id: string;
  role: ConversationRole;
  content: string;
  timestamp: number;
}

export interface ConversationSnapshot {
  id: string;
  messages: readonly ConversationMessage[];
  createdAt: number;
  updatedAt: number;
}

export interface AddMessageResult {
  added: boolean;
  message: ConversationMessage | null;
  reason: "ok" | "duplicate_consecutive" | "invalid_message";
}

export interface ConversationHistoryConfig {
  maxMessagesPerConversation: number;
  maxTotalCharactersPerConversation: number;
  dedupeConsecutive: boolean;
}

export const DEFAULT_CONVERSATION_HISTORY_CONFIG: ConversationHistoryConfig = {
  maxMessagesPerConversation: 100,
  maxTotalCharactersPerConversation: 4000,
  dedupeConsecutive: true,
};

type NumericHistoryConfigKey = "maxMessagesPerConversation" | "maxTotalCharactersPerConversation";

const CONFIG_LIMITS: Record<NumericHistoryConfigKey, { min: number; max: number }> = {
  maxMessagesPerConversation: { min: 1, max: 10000 },
  maxTotalCharactersPerConversation: { min: 1, max: 1_000_000 },
};

interface ConversationState {
  id: string;
  messages: ConversationMessage[];
  createdAt: number;
  updatedAt: number;
  totalCharacters: number;
}

function resolveConversationHistoryConfig(
  input?: Partial<ConversationHistoryConfig> | null,
): ConversationHistoryConfig {
  const merged: ConversationHistoryConfig = {
    ...DEFAULT_CONVERSATION_HISTORY_CONFIG,
    ...(input ?? {}),
  };
  for (const key of Object.keys(CONFIG_LIMITS) as NumericHistoryConfigKey[]) {
    const value = merged[key];
    const { min, max } = CONFIG_LIMITS[key];
    if (!Number.isInteger(value) || value < min || value > max) {
      throw new Error(
        `Conversation history config '${key}' must be an integer between ${min} and ${max}; received ${String(
          value,
        )}.`,
      );
    }
  }
  return { ...merged };
}

function isValidRole(role: unknown): role is ConversationRole {
  return role === "user" || role === "assistant" || role === "system";
}

function generateId(): string {
  return crypto.randomUUID();
}

export class ConversationHistory {
  private readonly conversations = new Map<string, ConversationState>();
  private readonly config: ConversationHistoryConfig;

  constructor(config?: Partial<ConversationHistoryConfig> | null) {
    this.config = resolveConversationHistoryConfig(config ?? null);
  }

  getConfig(): ConversationHistoryConfig {
    return { ...this.config };
  }

  isEmpty(): boolean {
    return this.conversations.size === 0;
  }

  size(): number {
    return this.conversations.size;
  }

  listConversations(): readonly string[] {
    return [...this.conversations.keys()];
  }

  hasConversation(id: string): boolean {
    return this.conversations.has(id);
  }

  getConversation(id: string): ConversationSnapshot | undefined {
    const state = this.conversations.get(id);
    if (!state) return undefined;
    return this.snapshot(state);
  }

  createConversation(id?: string): ConversationSnapshot {
    const conversationId = typeof id === "string" && id.length > 0 ? id : generateId();
    if (this.conversations.has(conversationId)) {
      return this.snapshot(this.conversations.get(conversationId)!);
    }
    const now = Date.now();
    const state: ConversationState = {
      id: conversationId,
      messages: [],
      createdAt: now,
      updatedAt: now,
      totalCharacters: 0,
    };
    this.conversations.set(conversationId, state);
    return this.snapshot(state);
  }

  private snapshot(state: ConversationState): ConversationSnapshot {
    return {
      id: state.id,
      messages: [...state.messages],
      createdAt: state.createdAt,
      updatedAt: state.updatedAt,
    };
  }

  private enforceBounds(state: ConversationState): void {
    // Drop oldest messages first (deterministic, newest retained) until both
    // bounds are satisfied.
    while (
      state.messages.length > this.config.maxMessagesPerConversation ||
      state.totalCharacters > this.config.maxTotalCharactersPerConversation
    ) {
      const dropped = state.messages.shift();
      if (!dropped) break;
      state.totalCharacters -= dropped.content.length;
      state.updatedAt = Date.now();
    }
  }

  addMessage(
    conversationId: string,
    role: ConversationRole,
    content: string,
  ): AddMessageResult {
    if (typeof conversationId !== "string" || conversationId.length === 0) {
      return { added: false, message: null, reason: "invalid_message" };
    }
    if (!isValidRole(role)) {
      return { added: false, message: null, reason: "invalid_message" };
    }
    if (typeof content !== "string" || content.length === 0) {
      return { added: false, message: null, reason: "invalid_message" };
    }

    let state = this.conversations.get(conversationId);
    if (!state) {
      state = {
        id: conversationId,
        messages: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
        totalCharacters: 0,
      };
      this.conversations.set(conversationId, state);
    }

    const last = state.messages[state.messages.length - 1];
    if (
      this.config.dedupeConsecutive &&
      last !== undefined &&
      last.role === role &&
      last.content === content
    ) {
      return { added: false, message: null, reason: "duplicate_consecutive" };
    }

    const message: ConversationMessage = {
      id: generateId(),
      role,
      content,
      timestamp: Date.now(),
    };
    state.messages.push(message);
    state.totalCharacters += content.length;
    state.updatedAt = Date.now();
    this.enforceBounds(state);

    return { added: true, message, reason: "ok" };
  }

  getHistory(conversationId: string, limit?: number): readonly ConversationMessage[] {
    const state = this.conversations.get(conversationId);
    if (!state) return [];
    const messages = [...state.messages];
    if (typeof limit === "number" && Number.isFinite(limit) && limit >= 0) {
      return messages.slice(Math.max(0, messages.length - Math.floor(limit)));
    }
    return messages;
  }

  deleteConversation(conversationId: string): boolean {
    return this.conversations.delete(conversationId);
  }

  clear(): void {
    this.conversations.clear();
  }
}
