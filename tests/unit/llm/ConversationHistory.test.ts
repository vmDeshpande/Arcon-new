import { describe, expect, it } from "vitest";

import {
  ConversationHistory,
  DEFAULT_CONVERSATION_HISTORY_CONFIG,
  type AddMessageResult,
  type ConversationRole,
} from "../../../src/llm/conversationHistory.js";

function add(history: ConversationHistory, id: string, role: ConversationRole, content: string) {
  return history.addMessage(id, role, content);
}

describe("conversation history", () => {
  it("starts empty", () => {
    const history = new ConversationHistory();
    expect(history.isEmpty()).toBe(true);
    expect(history.size()).toBe(0);
    expect(history.listConversations()).toEqual([]);
  });

  it("supports multiple isolated conversations", () => {
    const history = new ConversationHistory();
    add(history, "conv_a", "user", "hello from A");
    add(history, "conv_b", "user", "hello from B");

    expect(history.size()).toBe(2);
    expect(history.hasConversation("conv_a")).toBe(true);
    expect(history.hasConversation("conv_b")).toBe(true);

    const a = history.getHistory("conv_a");
    const b = history.getHistory("conv_b");
    expect(a.map((m) => m.content)).toEqual(["hello from A"]);
    expect(b.map((m) => m.content)).toEqual(["hello from B"]);
    expect(history.getHistory("nonexistent")).toEqual([]);
  });

  it("creates a conversation with a stable ID", () => {
    const history = new ConversationHistory();
    const created = history.createConversation("conv_stable");
    expect(created.id).toBe("conv_stable");
    expect(created.messages).toEqual([]);
    expect(history.getConversation("conv_stable")?.id).toBe("conv_stable");

    // Re-creating the same ID returns the existing conversation, not a duplicate.
    const again = history.createConversation("conv_stable");
    expect(again.id).toBe("conv_stable");
    expect(history.size()).toBe(1);
  });

  it("generates an ID when none is supplied", () => {
    const history = new ConversationHistory();
    const created = history.createConversation();
    expect(typeof created.id).toBe("string");
    expect(created.id.length).toBeGreaterThan(0);
    expect(history.size()).toBe(1);
  });

  it("preserves message ordering within a conversation", () => {
    const history = new ConversationHistory();
    add(history, "c", "user", "first");
    add(history, "c", "assistant", "second");
    add(history, "c", "user", "third");

    const contents = history.getHistory("c").map((m) => m.content);
    expect(contents).toEqual(["first", "second", "third"]);
  });

  it("validates roles and rejects invalid messages", () => {
    const history = new ConversationHistory();

    const badRole = add(history, "c", "narrator" as ConversationRole, "text");
    expect(badRole.added).toBe(false);
    expect(badRole.reason).toBe("invalid_message");
    expect(badRole.message).toBeNull();

    const emptyContent = add(history, "c", "user", "");
    expect(emptyContent.added).toBe(false);
    expect(emptyContent.reason).toBe("invalid_message");

    const invalidId = add(history, "", "user", "text");
    expect(invalidId.added).toBe(false);
    expect(invalidId.reason).toBe("invalid_message");

    expect(history.getHistory("c")).toEqual([]);
  });

  it("suppresses consecutive duplicate messages by default", () => {
    const history = new ConversationHistory();
    const first = add(history, "c", "user", "repeat me");
    const second = add(history, "c", "user", "repeat me");
    const third = add(history, "c", "user", "different");

    expect(first.added).toBe(true);
    expect(second.added).toBe(false);
    expect(second.reason).toBe("duplicate_consecutive");
    expect(third.added).toBe(true);

    expect(history.getHistory("c").map((m) => m.content)).toEqual(["repeat me", "different"]);
  });

  it("does not suppress non-consecutive duplicates", () => {
    const history = new ConversationHistory();
    add(history, "c", "user", "a");
    add(history, "c", "assistant", "b");
    const dup = add(history, "c", "user", "a");
    expect(dup.added).toBe(true);
    expect(history.getHistory("c").map((m) => m.content)).toEqual(["a", "b", "a"]);
  });

  it("bounds message count per conversation, dropping oldest first", () => {
    const history = new ConversationHistory({ maxMessagesPerConversation: 3 });
    add(history, "c", "user", "m1");
    add(history, "c", "user", "m2");
    add(history, "c", "user", "m3");
    add(history, "c", "user", "m4");

    expect(history.getHistory("c").map((m) => m.content)).toEqual(["m2", "m3", "m4"]);
  });

  it("bounds total characters per conversation, dropping oldest first", () => {
    const history = new ConversationHistory({ maxTotalCharactersPerConversation: 10 });
    add(history, "c", "user", "hello"); // 5 chars
    add(history, "c", "user", "world"); // 5 chars -> total 10 ok
    add(history, "c", "user", "!"); // 1 char -> total 11, drop "hello"

    const contents = history.getHistory("c").map((m) => m.content);
    expect(contents).toEqual(["world", "!"]);
  });

  it("enforces both count and character bounds", () => {
    const history = new ConversationHistory({
      maxMessagesPerConversation: 2,
      maxTotalCharactersPerConversation: 1000,
    });
    add(history, "c", "user", "one");
    add(history, "c", "user", "two");
    add(history, "c", "user", "three");
    expect(history.getHistory("c").map((m) => m.content)).toEqual(["two", "three"]);
  });

  it("returns a copy of history so callers cannot mutate internal state", () => {
    const history = new ConversationHistory();
    add(history, "c", "user", "original");
    const snapshot = history.getHistory("c");
    expect(snapshot[0]?.content).toBe("original");
    // The returned array is a copy; mutating it does not affect storage.
    snapshot[0] = { ...snapshot[0]!, content: "tampered" } as never;
    expect(history.getHistory("c")[0]?.content).toBe("original");
  });

  it("limits lookback via the limit argument", () => {
    const history = new ConversationHistory();
    add(history, "c", "user", "oldest");
    add(history, "c", "user", "middle");
    add(history, "c", "user", "newest");

    expect(history.getHistory("c", 2).map((m) => m.content)).toEqual(["middle", "newest"]);
    expect(history.getHistory("c", 1).map((m) => m.content)).toEqual(["newest"]);
  });

  it("deletes a conversation", () => {
    const history = new ConversationHistory();
    add(history, "c", "user", "to be deleted");
    expect(history.hasConversation("c")).toBe(true);
    expect(history.deleteConversation("c")).toBe(true);
    expect(history.hasConversation("c")).toBe(false);
    expect(history.deleteConversation("c")).toBe(false);
    expect(history.size()).toBe(0);
  });

  it("clears all conversations", () => {
    const history = new ConversationHistory();
    add(history, "a", "user", "x");
    add(history, "b", "user", "y");
    history.clear();
    expect(history.isEmpty()).toBe(true);
    expect(history.size()).toBe(0);
  });

  it("uses documented default limits", () => {
    expect(DEFAULT_CONVERSATION_HISTORY_CONFIG).toEqual({
      maxMessagesPerConversation: 100,
      maxTotalCharactersPerConversation: 4000,
      dedupeConsecutive: true,
    });
  });

  it("fails safely on invalid config bounds", () => {
    let error: Error | null = null;
    try {
      new ConversationHistory({ maxMessagesPerConversation: 0 });
    } catch (err) {
      error = err instanceof Error ? err : new Error(String(err));
    }
    expect(error).not.toBeNull();
    if (error) expect(error.message).toContain("maxMessagesPerConversation");
  });
});


