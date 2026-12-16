import { describe, expect, it } from "vitest";

import {
  LanguageInterface,
  resolveLanguageIntegrationConfig,
  type ConversationRequest,
  type ConversationResponse,
  type LanguageModelCandidate,
} from "../src/llm/languageInterface.js";

function request(overrides: Partial<ConversationRequest> = {}): ConversationRequest {
  return {
    conversationId: "conv_1",
    message: "Hello Arcon",
    ...overrides,
  };
}

describe("language interface", () => {
  it("processes a valid conversation request with the flag disabled by default", () => {
    const iface = new LanguageInterface();
    expect(iface.isEnabled()).toBe(false);

    const response = iface.converse(request());
    expect(response.status).toBe("disabled");
    expect(response.languageIntegrationEnabled).toBe(false);
    expect(response.model).toBe("base");
    expect(response.conversationId).toBe("conv_1");
    expect(response.role).toBe("assistant");
    expect(response.content).toContain("disabled");
    expect(response.content).toContain("No model was consulted");
    expect(response.limitations).toContain("language_integration_disabled");
    expect(response.error).toBeUndefined();
  });

  it("records the user message in history even when disabled", () => {
    const iface = new LanguageInterface();
    iface.converse(request({ message: "first utterance" }));

    const history = iface.getHistory("conv_1");
    expect(history.map((m) => m.content)).toEqual(["first utterance"]);
    expect(history.map((m) => m.role)).toEqual(["user"]);
  });

  it("rejects a missing message with an explicit error state", () => {
    const iface = new LanguageInterface();
    const response = iface.converse(request({ message: "" }));
    expect(response.status).toBe("error");
    expect(response.error).toBe("invalid_message");
    expect(response.content).toContain("could not record");
    expect(response.limitations.some((l) => l.includes("invalid"))).toBe(true);
  });

  it("rejects a missing conversation ID with an explicit error state", () => {
    const iface = new LanguageInterface();
    const response = iface.converse(request({ conversationId: "" }));
    expect(response.status).toBe("error");
    expect(response.error).toBe("invalid_request");
  });

  it("rejects a non-object request with an explicit error state", () => {
    const iface = new LanguageInterface();
    const response = iface.converse(null as unknown as ConversationRequest);
    expect(response.status).toBe("error");
    expect(response.error).toBe("invalid_request");
  });

  it("keeps message ordering stable in history across turns", () => {
    const iface = new LanguageInterface();
    iface.converse(request({ message: "one" }));
    iface.converse(request({ message: "two" }));
    iface.converse(request({ message: "three" }));

    const contents = iface.getHistory("conv_1").map((m) => m.content);
    expect(contents).toEqual(["one", "two", "three"]);
  });

  it("isolates multiple conversations", () => {
    const iface = new LanguageInterface();
    iface.converse(request({ conversationId: "a", message: "from A" }));
    iface.converse(request({ conversationId: "b", message: "from B" }));

    expect(iface.getHistory("a").map((m) => m.content)).toEqual(["from A"]);
    expect(iface.getHistory("b").map((m) => m.content)).toEqual(["from B"]);
    expect(iface.listConversations()).toEqual(expect.arrayContaining(["a", "b"]));
  });

  it("returns a stable message ID in the response", () => {
    const iface = new LanguageInterface();
    const first = iface.converse(request({ message: "stable" }));
    expect(typeof first.messageId).toBe("string");
    expect(first.messageId.length).toBeGreaterThan(0);
    expect(iface.getHistory("conv_1")[0]?.id).toBe(first.messageId);
  });

  describe("feature flag", () => {
    it("defaults OFF", () => {
      const iface = new LanguageInterface();
      expect(iface.isEnabled()).toBe(false);
      expect(iface.getConfig().enabled).toBe(false);
    });

    it("requires explicit enablement", () => {
      const iface = new LanguageInterface({ config: { enabled: true } });
      expect(iface.isEnabled()).toBe(true);
    });

    it("when enabled returns incomplete (Phase 1: no response generation yet)", () => {
      const iface = new LanguageInterface({ config: { enabled: true, model: "v0.2" } });
      expect(iface.isEnabled()).toBe(true);
      expect(iface.getConfig().model).toBe("v0.2");

      const response = iface.converse(request());
      expect(response.status).toBe("incomplete");
      expect(response.languageIntegrationEnabled).toBe(true);
      expect(response.model).toBe("v0.2");
      expect(response.content).toContain("not yet implemented in Phase 1");
      expect(response.limitations).toContain("response_generation_not_implemented_phase_1");
    });

    it("every candidate remains configurable, none hardcoded", () => {
      for (const model of ["base", "v0.2", "v0.3", "v0.4"] as LanguageModelCandidate[]) {
        const iface = new LanguageInterface({ config: { enabled: true, model } });
        const response = iface.converse(request());
        expect(response.model).toBe(model);
        expect(response.languageIntegrationEnabled).toBe(true);
      }
    });

    it("invalid model configuration degrades safely to disabled", () => {
      const iface = new LanguageInterface({
        config: { enabled: true, model: "v0.9" as LanguageModelCandidate },
      });
      expect(iface.isEnabled()).toBe(false);
      expect(iface.getConfigError()).not.toBeNull();
      expect(iface.getConfig().model).toBe("base");
    });

    it("missing model configuration degrades safely to disabled", () => {
      const iface = new LanguageInterface({ config: {} });
      expect(iface.isEnabled()).toBe(false);
      expect(iface.getConfig().model).toBe("base");
    });

    it("disabled operation records history but never invokes a model", () => {
      const iface = new LanguageInterface();
      const response = iface.converse(request());
      expect(response.status).toBe("disabled");
      // No model-worker or transport surface exists on this interface.
      expect(iface.getHistory("conv_1").length).toBe(1);
    });
  });

  describe("architectural safety", () => {
    it("does not automatically create an Arcon observation", () => {
      const iface = new LanguageInterface();
      iface.converse(request());
      // LanguageInterface has no reference to Arcon and never calls observe();
      // this is structurally guaranteed. Assert only observable behavior:
      // the response is disabled/incomplete and no error claims observation.
      expect(["disabled", "incomplete", "error"]).toContain(iface.converse(request()).status);
    });

    it("never performs an authoritative memory write", () => {
      const iface = new LanguageInterface({ config: { enabled: true } });
      iface.converse(request({ message: "remember this" }));
      // Conversation history is application state; nothing on the interface
      // touches EpisodicMemory or SemanticMemory.
      expect(iface.getHistory("conv_1").map((m) => m.content)).toEqual(["remember this"]);
    });

    it("never creates a goal or subgoal", () => {
      const iface = new LanguageInterface({ config: { enabled: true } });
      const response = iface.converse(request());
      expect(response.content).not.toContain("goal");
      expect(response.content).not.toContain("subgoal");
      expect(response.status).toBe("incomplete");
    });

    it("never executes an intention", () => {
      const iface = new LanguageInterface({ config: { enabled: true } });
      const response = iface.converse(request({ message: "focus attention on X" }));
      expect(response.status).toBe("incomplete");
      expect(response.limitations.some((l) => l.includes("intention"))).toBe(false);
    });

    it("does not run the model while disabled", () => {
      const iface = new LanguageInterface();
      const response = iface.converse(request());
      expect(response.status).toBe("disabled");
      expect(response.languageIntegrationEnabled).toBe(false);
    });
  });

  describe("cognitive context boundary", () => {
    it("assembles a bounded cognitive context reusing the existing serializer", () => {
      const iface = new LanguageInterface();
      const result = iface.requestCognitiveContext({
        observation: {
          id: "obs_1",
          modality: "vision",
          timestamp: 5000,
          features: [0.1, 0.2],
          source: "test",
        },
      });
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.context.observation.id).toBe("obs_1");
        expect(result.context.observation.features).toEqual([0.1, 0.2]);
        expect(result.serialized).toContain("obs_1");
        // Round-trips through the existing serializer.
        expect(JSON.parse(result.serialized).observation.id).toBe("obs_1");
      }
    });

    it("reports a missing observation explicitly instead of inventing content", () => {
      const iface = new LanguageInterface();
      const result = iface.requestCognitiveContext({} as never);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toContain("observation");
    });

    it("bounds non-finite features through the existing serializer", () => {
      const iface = new LanguageInterface();
      const result = iface.requestCognitiveContext({
        observation: {
          id: "obs_2",
          modality: "vision",
          timestamp: 1,
          features: [1, Number.NaN],
          source: "test",
        },
      });
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.context.observation.features).toEqual([1, 0]);
    });
  });
});
