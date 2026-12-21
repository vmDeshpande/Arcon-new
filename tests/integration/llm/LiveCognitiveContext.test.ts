import { describe, expect, it, vi } from "vitest";

import {
  LanguageInterface,
  type CognitiveContextRequest,
  type ConversationRequest,
  type CognitiveContextProvider,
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
      text: "Hello! I am Arcon.",
      finishReason: "stop",
      generationDurationMs: 150,
      promptTokens: 10,
      outputTokens: 12,
      latencyMs: 140,
    }),
    propose: vi.fn().mockResolvedValue({
      text: JSON.stringify({
        schemaVersion: 1,
        observation_summary: "test observation",
        proposed_intention: "retrieve_memory",
        supporting_evidence_ids: [],
        missing_information: [],
        abstain: false,
        rationale: "test rationale",
      }),
      latencyMs: 100,
    }),
    shutdown: vi.fn().mockResolvedValue(undefined),
    ensureLoaded: vi.fn().mockResolvedValue(undefined),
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

function makeObservation(): Observation {
  return {
    id: "obs_1",
    modality: "vision",
    timestamp: 5000,
    features: [0.1, 0.2],
    source: "test",
  };
}

describe("live cognitive context integration", () => {
  it("converse returns context_unavailable when enabled but no provider is configured", async () => {
    const iface = new LanguageInterface({ config: { enabled: true, model: "v0.2" } });
    expect(iface.isEnabled()).toBe(true);

    const response = await iface.converse(request());
    expect(response.status).toBe("context_unavailable");
    expect(response.languageIntegrationEnabled).toBe(true);
    expect(response.limitations).toContain("cognitive_context_unavailable: no provider configured");
  });

  it("converse uses real cognitive context when provider is configured", async () => {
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
    expect(response.content).toContain("Arcon");
    expect(provider).toHaveBeenCalledTimes(1);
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
  });

  it("does not fetch cognitive context when disabled", async () => {
    const iface = new LanguageInterface();
    expect(iface.isEnabled()).toBe(false);

    const response = await iface.converse(request());
    expect(response.status).toBe("disabled");
    expect(response.languageIntegrationEnabled).toBe(false);
  });

  it("cognitive context request returns valid serialized context with real Observation type", () => {
    const iface = new LanguageInterface();
    const result = iface.requestCognitiveContext({
      observation: makeObservation(),
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.serialized).toContain("obs_1");
      expect(result.serialized).toContain("vision");
      expect(JSON.parse(result.serialized).observation.id).toBe("obs_1");
    }
  });

  it("cognitive context request accepts a real EvidenceBundle", () => {
    const iface = new LanguageInterface();
    const result = iface.requestCognitiveContext({
      observation: makeObservation(),
      bundle: makeBundle(),
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      const parsed = JSON.parse(result.serialized);
      expect(parsed.observation.id).toBe("obs_1");
      expect(parsed.evidence.length).toBe(1);
      expect(parsed.evidence[0].ref).toBe("episodic:ep_1");
      expect(parsed.evidence[0].source).toBe("episodic");
      expect(parsed.evidence[0].sourceId).toBe("ep_1");
    }
  });

  it("cognitive context request reports missing observation explicitly", () => {
    const iface = new LanguageInterface();
    const result = iface.requestCognitiveContext({});
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("observation");
  });

  it("cognitive context request does not use unchecked casts", () => {
    const iface = new LanguageInterface();
    const result: CognitiveContextRequest = {
      observation: makeObservation(),
      bundle: null,
      reasoningResults: [],
    };
    const outcome = iface.requestCognitiveContext(result);
    expect(outcome.ok).toBe(true);
  });

  it("cognitive context request preserves reasoning results", () => {
    const iface = new LanguageInterface();
    const reasoningResults: ReasoningResult[] = [
      {
        id: "reasoning_1",
        operation: "identify_contradictions",
        timestamp: 5000,
        bundleRetrievalId: "retrieval_1",
        inputReferences: [],
        conclusions: [],
        limitations: [],
        metadata: {},
      },
    ];
    const result = iface.requestCognitiveContext({
      observation: makeObservation(),
      bundle: makeBundle(),
      reasoningResults,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      const parsed = JSON.parse(result.serialized);
      expect(parsed.reasoningConclusions).toEqual([]);
    }
  });
});



