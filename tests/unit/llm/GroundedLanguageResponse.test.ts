import { describe, expect, it, vi } from "vitest";

import {
  LanguageInterface,
  type CognitiveContextProvider,
  type ConversationRequest,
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
    chat: vi.fn().mockImplementation(async (prompt: string) => {
      const hasContext = prompt.includes("Serialized cognitive context");
      return {
        text: hasContext
          ? "Based on your cognitive context, I can see relevant information."
          : "Hello! I am Arcon, a locally controlled conversational agent.",
        finishReason: "stop",
        generationDurationMs: 150,
        promptTokens: 10,
        outputTokens: 12,
        latencyMs: 140,
      };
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

describe("grounded conversational response generation", () => {
  it("grounded response when cognitive context is available via provider", async () => {
    const provider: CognitiveContextProvider = vi.fn().mockResolvedValue({
      observation: makeObservation(),
      bundle: makeBundle(),
      reasoningResults: [],
    });
    const iface = new LanguageInterface({
      config: { enabled: true, model: "v0.2" },
      cognitiveContextProvider: provider,
    });

    const response = await iface.converse(request());
    expect(response.status).toBe("ok");
    expect(response.languageIntegrationEnabled).toBe(true);
    expect(response.content).toContain("cognitive context");
    expect(provider).toHaveBeenCalledTimes(1);
  });

  it("response acknowledges disabled state when flag is off", async () => {
    const iface = new LanguageInterface();

    const response = await iface.converse(request());
    expect(response.status).toBe("disabled");
    expect(response.content).toContain("disabled");
    expect(response.content).toContain("No model was consulted");
  });

  it("converse returns context_unavailable when enabled but no provider is configured", async () => {
    const iface = new LanguageInterface({ config: { enabled: true, model: "v0.2" } });

    const response = await iface.converse(request());
    expect(response.status).toBe("context_unavailable");
    expect(response.languageIntegrationEnabled).toBe(true);
    expect(response.limitations).toContain("cognitive_context_unavailable: no provider configured");
  });

  it("converse returns context_unavailable when provider returns null", async () => {
    const provider: CognitiveContextProvider = vi.fn().mockResolvedValue(null);
    const iface = new LanguageInterface({
      config: { enabled: true, model: "v0.2" },
      cognitiveContextProvider: provider,
    });

    const response = await iface.converse(request());
    expect(response.status).toBe("context_unavailable");
    expect(response.languageIntegrationEnabled).toBe(true);
    expect(provider).toHaveBeenCalledTimes(1);
  });

  it("user message is recorded before model is consulted", async () => {
    const provider: CognitiveContextProvider = vi.fn().mockResolvedValue({
      observation: makeObservation(),
      bundle: makeBundle(),
      reasoningResults: [],
    });
    const iface = new LanguageInterface({
      config: { enabled: true, model: "v0.2" },
      cognitiveContextProvider: provider,
    });
    await iface.converse(request({ message: "first utterance" }));

    const history = iface.getHistory("conv_1");
    expect(history.map((m) => m.content)[0]).toBe("first utterance");
    expect(history.map((m) => m.role)[0]).toBe("user");
  });

  it("assistant message is appended after successful response", async () => {
    const provider: CognitiveContextProvider = vi.fn().mockResolvedValue({
      observation: makeObservation(),
      bundle: makeBundle(),
      reasoningResults: [],
    });
    const iface = new LanguageInterface({
      config: { enabled: true, model: "v0.2" },
      cognitiveContextProvider: provider,
    });
    await iface.converse(request({ message: "second utterance" }));

    const history = iface.getHistory("conv_1");
    expect(history.map((m) => m.role)).toEqual(["user", "assistant"]);
  });
});


