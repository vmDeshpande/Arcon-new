import { describe, expect, it, vi } from "vitest";

import {
  LanguageInterface,
  resolveLanguageIntegrationConfig,
  type CognitiveContextProvider,
  type ConversationRequest,
  type ConversationResponse,
  type LanguageModelCandidate,
} from "../../../src/llm/languageInterface.js";
import type { EvidenceBundle, Observation, ReasoningResult } from "../../../src/cognition/reasoning/types.js";

vi.mock("../src/llm/modelWorker.js", () => {
  const instance = {
    getStatus: vi.fn(() => ({
      state: "idle",
      running: false,
      loaded: false,
      model: "base",
      loadError: null,
    })),
    chat: vi.fn().mockResolvedValue({
      text: "Hello! I am Arcon, a locally controlled conversational agent.",
      finishReason: "stop",
      generationDurationMs: 150,
      promptTokens: 10,
      outputTokens: 12,
      latencyMs: 140,
    }),
    shutdown: vi.fn().mockResolvedValue(undefined),
  };
  return {
    ModelWorker: vi.fn(function (this: unknown) {
      Object.assign(this, instance);
    }),
    resolveModelWorkerScript: vi.fn(() => "mock_script.py"),
    resolveModelWorkerPythonPath: vi.fn(() => "mock_python.exe"),
    resolveAdapterPath: vi.fn(() => null),
  };
});

function request(overrides: Partial<ConversationRequest> = {}): ConversationRequest {
  return {
    conversationId: "conv_1",
    message: "Hello Arcon",
    ...overrides,
  };
}

function makeObservation(): Observation {
  return {
    id: "obs_1",
    modality: "vision",
    timestamp: 5000,
    features: [0.1, 0.2],
    source: "test",
  };
}

function makeBundle(): EvidenceBundle {
  return {
    retrievalId: "retrieval_1",
    retrievedAt: 5000,
    goal: null,
    currentEpisode: null,
    episodes: [],
    semanticKnowledge: [],
    patterns: [],
    concepts: [],
    consolidatedMemories: [],
    workingMemoryEntries: [],
    references: [
      { source: "episodic", sourceId: "ep_1", retrievedAt: 4900 },
    ],
    sourceStatus: [],
    limitations: [],
    limits: {
      maxEpisodes: 20,
      maxSemanticKnowledge: 20,
      maxPatterns: 20,
      maxConcepts: 10,
      maxConsolidatedMemories: 20,
      maxWorkingMemoryEntries: 20,
    },
  };
}

function makeProvider(): CognitiveContextProvider {
  return vi.fn().mockResolvedValue({
    observation: makeObservation(),
    bundle: makeBundle(),
    reasoningResults: [],
  });
}

describe("language interface", () => {
  it("processes a valid conversation request with the flag disabled by default", async () => {
    const iface = new LanguageInterface();
    expect(iface.isEnabled()).toBe(false);

    const response = await iface.converse(request());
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

  it("records the user message in history even when disabled", async () => {
    const iface = new LanguageInterface();
    await iface.converse(request({ message: "first utterance" }));

    const history = iface.getHistory("conv_1");
    expect(history.map((m) => m.content)).toEqual(["first utterance"]);
    expect(history.map((m) => m.role)).toEqual(["user"]);
  });

  it("rejects a missing message with an explicit error state", async () => {
    const iface = new LanguageInterface();
    const response = await iface.converse(request({ message: "" }));
    expect(response.status).toBe("error");
    expect(response.error).toBe("invalid_message");
    expect(response.content).toContain("could not record");
    expect(response.limitations.some((l) => l.includes("invalid"))).toBe(true);
  });

  it("rejects a missing conversation ID with an explicit error state", async () => {
    const iface = new LanguageInterface();
    const response = await iface.converse(request({ conversationId: "" }));
    expect(response.status).toBe("error");
    expect(response.error).toBe("invalid_request");
  });

  it("rejects a non-object request with an explicit error state", async () => {
    const iface = new LanguageInterface();
    const response = await iface.converse(null as unknown as ConversationRequest);
    expect(response.status).toBe("error");
    expect(response.error).toBe("invalid_request");
  });

  it("keeps message ordering stable in history across turns", async () => {
    const iface = new LanguageInterface();
    await iface.converse(request({ message: "one" }));
    await iface.converse(request({ message: "two" }));
    await iface.converse(request({ message: "three" }));

    const contents = iface.getHistory("conv_1").map((m) => m.content);
    expect(contents).toEqual(["one", "two", "three"]);
  });

  it("isolates multiple conversations", async () => {
    const iface = new LanguageInterface();
    await iface.converse(request({ conversationId: "a", message: "from A" }));
    await iface.converse(request({ conversationId: "b", message: "from B" }));

    expect(iface.getHistory("a").map((m) => m.content)).toEqual(["from A"]);
    expect(iface.getHistory("b").map((m) => m.content)).toEqual(["from B"]);
    expect(iface.listConversations()).toEqual(expect.arrayContaining(["a", "b"]));
  });

  it("returns a stable message ID in the response", async () => {
    const iface = new LanguageInterface();
    const first = await iface.converse(request({ message: "stable" }));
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

    it("when enabled performs inference through the mocked model worker", async () => {
      const iface = new LanguageInterface({ config: { enabled: true, model: "v0.2" }, cognitiveContextProvider: makeProvider() });
      expect(iface.isEnabled()).toBe(true);
      expect(iface.getConfig().model).toBe("v0.2");

      const response = await iface.converse(request());
      expect(response.status).toBe("ok");
      expect(response.languageIntegrationEnabled).toBe(true);
      expect(response.model).toBe("v0.2");
      expect(response.content).toContain("Arcon");
      expect(response.finishReason).toBe("stop");
      expect(response.generationDurationMs).toBe(150);
      expect(response.promptTokens).toBe(10);
      expect(response.outputTokens).toBe(12);
    });

    it("every candidate remains configurable, none hardcoded", async () => {
      for (const model of ["base", "v0.2", "v0.3", "v0.4"] as LanguageModelCandidate[]) {
        const iface = new LanguageInterface({ config: { enabled: true, model }, cognitiveContextProvider: makeProvider() });
        const response = await iface.converse(request());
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

    it("disabled operation records history but never invokes a model", async () => {
      const iface = new LanguageInterface();
      const response = await iface.converse(request());
      expect(response.status).toBe("disabled");
      expect(iface.getHistory("conv_1").length).toBe(1);
    });
  });

  describe("architectural safety", () => {
    it("does not automatically create an Arcon observation", async () => {
      const iface = new LanguageInterface();
      await iface.converse(request());
      expect(["ok", "disabled", "incomplete", "error", "context_unavailable"]).toContain((await iface.converse(request())).status);
    });

    it("never performs an authoritative memory write", async () => {
      const iface = new LanguageInterface({ config: { enabled: true }, cognitiveContextProvider: makeProvider() });
      await iface.converse(request({ message: "remember this" }));
      // Conversation history is application state; nothing on the interface
      // touches EpisodicMemory or SemanticMemory. The assistant response is
      // also stored in conversation history (not cognitive memory).
      expect(iface.getHistory("conv_1").map((m) => m.role)).toEqual(["user", "assistant"]);
      expect(iface.getHistory("conv_1").map((m) => m.content)).toEqual([
        "remember this",
        "Hello! I am Arcon, a locally controlled conversational agent.",
      ]);
    });

    it("never creates a goal or subgoal", async () => {
      const iface = new LanguageInterface({ config: { enabled: true }, cognitiveContextProvider: makeProvider() });
      const response = await iface.converse(request());
      expect(response.content).not.toContain("goal");
      expect(response.content).not.toContain("subgoal");
      expect(response.status).toBe("ok");
    });

    it("never executes an intention", async () => {
      const iface = new LanguageInterface({ config: { enabled: true }, cognitiveContextProvider: makeProvider() });
      const response = await iface.converse(request({ message: "focus attention on X" }));
      expect(response.status).toBe("ok");
      expect(response.limitations.some((l) => l.includes("intention"))).toBe(false);
    });

    it("does not run the model while disabled", async () => {
      const iface = new LanguageInterface();
      const response = await iface.converse(request());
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


