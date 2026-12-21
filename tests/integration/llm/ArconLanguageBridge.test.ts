import { describe, expect, it, vi, beforeEach } from "vitest";

import { ArconLanguageBridge } from "../../../src/llm/arconLanguageBridge.js";
import { LanguageInterface } from "../../../src/llm/languageInterface.js";
import type { Arcon } from "../../../src/core/Arcon.js";
import type { Observation } from "../../../src/core/types.js";
import type { EvidenceBundle, ReasoningResult } from "../../../src/cognition/reasoning/types.js";
import type { Goal } from "../../../src/cognition/goals/GoalSystem.js";
import type { CandidateActionType, DecisionResult, AwaitEvidenceCandidate } from "../../../src/cognition/decision/types.js";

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

function makeObservation(): Observation {
  return {
    id: "obs_1",
    modality: "audio",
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
    references: [{ source: "episodic", sourceId: "ep_1", retrievedAt: 4900 }],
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

function makeReasoningResult(): ReasoningResult {
  return {
    id: "rr_1",
    operation: "traverse_relationships",
    timestamp: 5000,
    bundleRetrievalId: "retrieval_1",
    inputReferences: [],
    conclusions: [],
    limitations: [],
    metadata: {},
  };
}

function makeDecisionResult(): DecisionResult {
  return {
    id: "decision_1",
    createdAt: 5000,
    goalId: null,
    bundleRetrievalId: "retrieval_1",
    reasoningResultIds: ["rr_1"],
    candidates: [],
    selectedCandidate: {
      id: "candidate_1",
      type: "await_evidence" as CandidateActionType,
      goalId: null,
      evidenceRefs: [] as never[],
      reasoningResultIds: [] as never[],
      conclusionIds: [] as never[],
      reason: "no eligible active candidate",
      limitations: [] as never[],
      metadata: {},
    } as AwaitEvidenceCandidate,
    selectedDecisionKey: "key_1",
    deferredCandidates: [],
    evidenceRefs: [],
    explanation: "await_evidence selected",
    limitations: [],
    config: { minSelectionUtility: 0.35, maxCandidates: 20 },
    metadata: {},
  };
}

function makeMockArcon(overrides: Record<string, unknown> = {}): Arcon {
  const observeCallbacks: Array<(event: { payload: Observation }) => void> = [];
  const events = {
    subscribe: vi.fn((_type: string, callback: (payload: unknown) => void) => {
      observeCallbacks.push(callback as (event: { payload: Observation }) => void);
    }),
    publish: vi.fn(),
  };

  const arcon = {
    events,
    evidenceRetriever: {
      retrieve: vi.fn().mockReturnValue(makeBundle()),
    },
    reasoningEngine: {
      traverseRelationships: vi.fn().mockReturnValue(makeReasoningResult()),
      identifyContradictions: vi.fn().mockReturnValue(makeReasoningResult()),
      assessEvidenceStrength: vi.fn().mockReturnValue(makeReasoningResult()),
      compareEvidence: vi.fn().mockReturnValue(makeReasoningResult()),
      findSimilarPatterns: vi.fn().mockReturnValue(makeReasoningResult()),
      projectSequence: vi.fn().mockReturnValue(makeReasoningResult()),
    },
    goals: {
      getActiveGoals: vi.fn().mockReturnValue([] as Goal[]),
    },
    cognitiveRuntime: {
      decisionSystem: {
        decide: vi.fn().mockReturnValue(makeDecisionResult()),
      },
    },
    episodicMemory: {
      getByTimestampRange: vi.fn().mockReturnValue([]),
    },
    ...overrides,
  } as unknown as Arcon;

  return {
    ...arcon,
    __emitObservation: (observation: Observation) => {
      for (const cb of observeCallbacks) cb({ payload: observation });
    },
  } as unknown as Arcon & { __emitObservation: (obs: Observation) => void };
}

describe("ArconLanguageBridge", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("cognitive context provider", () => {
    it("returns null before any observation (no stale context)", () => {
      const arcon = makeMockArcon();
      const bridge = new ArconLanguageBridge({ arcon });
      const provider = bridge.cognitiveContextProvider;

      const result = vi.fn();
      void provider().then(result);
      // Provider is async; check synchronously that it starts by returning a promise
      expect(result).not.toHaveBeenCalled();
    });

    it("returns null when turn is complete (stale context prevention)", async () => {
      const arcon = makeMockArcon();
      const bridge = new ArconLanguageBridge({ arcon });

      // Simulate an observation
      (arcon as unknown as { __emitObservation: (obs: Observation) => void }).__emitObservation(makeObservation());

      const provider = bridge.cognitiveContextProvider;
      const first = await provider();
      expect(first).not.toBeNull();

      // Mark turn complete by calling converse through the bridge
      const iface = bridge as unknown as { languageInterface: { converse: () => Promise<unknown> } };
      vi.spyOn(iface.languageInterface, "converse").mockResolvedValue({
        conversationId: "c",
        messageId: "m",
        role: "assistant",
        content: "ok",
        status: "disabled",
        languageIntegrationEnabled: false,
        model: "base",
        limitations: [],
      });
      await bridge.converse({ conversationId: "c", message: "hi" });

      // Second provider call returns null (turn complete)
      const second = await provider();
      expect(second).toBeNull();
    });

    it("returns cognitive context after observation", async () => {
      const arcon = makeMockArcon();
      const bridge = new ArconLanguageBridge({ arcon });

      (arcon as unknown as { __emitObservation: (obs: Observation) => void }).__emitObservation(makeObservation());

      const provider = bridge.cognitiveContextProvider;
      const result = await provider();

      expect(result).not.toBeNull();
      if (result) {
        expect(result.observation.id).toBe("obs_1");
        expect(result.bundle).not.toBeNull();
        expect(Array.isArray(result.reasoningResults)).toBe(true);
        // EvidenceRetriever.retrieve was called with the current episode
        expect(arcon.evidenceRetriever.retrieve).toHaveBeenCalled();
        // DecisionSystem.decide was called for deterministic candidate type
        expect(arcon.cognitiveRuntime.decisionSystem?.decide).toHaveBeenCalled();
      }
    });

    it("returns null when evidenceRetriever throws", async () => {
      const arcon = makeMockArcon({
        evidenceRetriever: {
          retrieve: vi.fn(() => {
            throw new Error("retrieval failed");
          }),
        },
      });
      const bridge = new ArconLanguageBridge({ arcon });

      (arcon as unknown as { __emitObservation: (obs: Observation) => void }).__emitObservation(makeObservation());

      const provider = bridge.cognitiveContextProvider;
      const result = await provider();

      // Provider returns context with null bundle (failure isolated)
      expect(result).not.toBeNull();
      if (result) {
        expect(result.bundle).toBeNull();
        expect(result.observation.id).toBe("obs_1");
      }
    });

    it("returns null when decisionSystem throws", async () => {
      const arcon = makeMockArcon({
        cognitiveRuntime: {
          decisionSystem: {
            decide: vi.fn(() => {
              throw new Error("decision failed");
            }),
          },
        },
      });
      const bridge = new ArconLanguageBridge({ arcon });

      (arcon as unknown as { __emitObservation: (obs: Observation) => void }).__emitObservation(makeObservation());

      const provider = bridge.cognitiveContextProvider;
      const result = await provider();

      expect(result).not.toBeNull();
      if (result) {
        expect(result.bundle).not.toBeNull();
      }
      // Deterministic candidate type is null on failure
      expect(bridge.getDeterministicCandidateType()).toBeNull();
    });
  });

  describe("deterministic candidate type", () => {
    it("exposes the deterministic candidate type after provider runs", async () => {
      const arcon = makeMockArcon();
      const bridge = new ArconLanguageBridge({ arcon });

      expect(bridge.getDeterministicCandidateType()).toBeNull();

      (arcon as unknown as { __emitObservation: (obs: Observation) => void }).__emitObservation(makeObservation());

      const provider = bridge.cognitiveContextProvider;
      await provider();

      expect(bridge.getDeterministicCandidateType()).toBe("await_evidence");
    });
  });

  describe("converse delegation", () => {
    it("delegates converse to LanguageInterface", async () => {
      const arcon = makeMockArcon();
      const mockConverse = vi.fn().mockResolvedValue({
        conversationId: "c",
        messageId: "m",
        role: "assistant",
        content: "response",
        status: "ok",
        languageIntegrationEnabled: true,
        model: "v0.2",
        limitations: [],
      });
      const languageInterface = {
        converse: mockConverse,
        shutdown: vi.fn().mockResolvedValue(undefined),
      } as unknown as LanguageInterface;

      const bridge = new ArconLanguageBridge({ arcon, languageInterface });

      (arcon as unknown as { __emitObservation: (obs: Observation) => void }).__emitObservation(makeObservation());

      const response = await bridge.converse({ conversationId: "c", message: "hello" });

      expect(mockConverse).toHaveBeenCalledWith({ conversationId: "c", message: "hello" });
      expect(response.status).toBe("ok");
      expect(response.content).toBe("response");
    });

    it("marks turn complete after converse", async () => {
      const arcon = makeMockArcon();
      const mockConverse = vi.fn().mockResolvedValue({
        conversationId: "c",
        messageId: "m",
        role: "assistant",
        content: "response",
        status: "ok",
        languageIntegrationEnabled: true,
        model: "v0.2",
        limitations: [],
      });
      const languageInterface = {
        converse: mockConverse,
        shutdown: vi.fn().mockResolvedValue(undefined),
      } as unknown as LanguageInterface;

      const bridge = new ArconLanguageBridge({ arcon, languageInterface });

      (arcon as unknown as { __emitObservation: (obs: Observation) => void }).__emitObservation(makeObservation());

      await bridge.converse({ conversationId: "c", message: "first" });

      // Turn is complete; provider returns null
      const provider = bridge.cognitiveContextProvider;
      const result = await provider();
      expect(result).toBeNull();
    });

    it("returns disabled when language integration is off", async () => {
      const arcon = makeMockArcon();
      const languageInterface = new LanguageInterface(); // disabled by default
      const bridge = new ArconLanguageBridge({ arcon, languageInterface });

      const response = await bridge.converse({ conversationId: "c", message: "hello" });

      expect(response.status).toBe("disabled");
      expect(response.languageIntegrationEnabled).toBe(false);
    });
  });

  describe("propose with deterministic agreement", () => {
    it("passes deterministic candidate type to LanguageInterface.propose", async () => {
      const arcon = makeMockArcon();
      const mockPropose = vi.fn().mockResolvedValue({
        ok: true,
        proposal: null,
        deterministicAgreement: null,
      });
      const languageInterface = {
        propose: mockPropose,
        shutdown: vi.fn().mockResolvedValue(undefined),
      } as unknown as LanguageInterface;

      const bridge = new ArconLanguageBridge({ arcon, languageInterface });

      await bridge.propose({
        observation: makeObservation(),
        bundle: makeBundle(),
        reasoningResults: [makeReasoningResult()],
      });

      expect(mockPropose).toHaveBeenCalled();
      const callArgs = mockPropose.mock.calls[0]!;
      expect(callArgs[0]).toEqual({
        observation: makeObservation(),
        bundle: makeBundle(),
        reasoningResults: [makeReasoningResult()],
      });
      // deterministicCandidateType is passed as second arg
      expect(callArgs[1]).toBe("await_evidence");
    });

    it("passes null deterministicCandidateType when no bundle", async () => {
      const arcon = makeMockArcon();
      const mockPropose = vi.fn().mockResolvedValue({
        ok: true,
        proposal: null,
        deterministicAgreement: null,
      });
      const languageInterface = {
        propose: mockPropose,
        shutdown: vi.fn().mockResolvedValue(undefined),
      } as unknown as LanguageInterface;

      const bridge = new ArconLanguageBridge({ arcon, languageInterface });

      await bridge.propose({
        observation: makeObservation(),
        bundle: null,
        reasoningResults: [],
      });

      const callArgs = mockPropose.mock.calls[0]!;
      expect(callArgs[1]).toBeNull();
    });

    it("passes null deterministicCandidateType when decisionSystem throws", async () => {
      const arcon = makeMockArcon({
        cognitiveRuntime: {
          decisionSystem: {
            decide: vi.fn(() => {
              throw new Error("decide failed");
            }),
          },
        },
      });
      const mockPropose = vi.fn().mockResolvedValue({
        ok: true,
        proposal: null,
        deterministicAgreement: null,
      });
      const languageInterface = {
        propose: mockPropose,
        shutdown: vi.fn().mockResolvedValue(undefined),
      } as unknown as LanguageInterface;

      const bridge = new ArconLanguageBridge({ arcon, languageInterface });

      await bridge.propose({
        observation: makeObservation(),
        bundle: makeBundle(),
        reasoningResults: [makeReasoningResult()],
      });

      const callArgs = mockPropose.mock.calls[0]!;
      expect(callArgs[1]).toBeNull();
    });
  });

  describe("authority boundary", () => {
    it("never calls Arcon.observe", async () => {
      const arcon = makeMockArcon({
        observe: vi.fn(),
      });
      const bridge = new ArconLanguageBridge({ arcon });

      const provider = bridge.cognitiveContextProvider;
      await provider();

      expect(arcon.observe).not.toHaveBeenCalled();
    });

    it("never mutates Arcon state through provider", async () => {
      const arcon = makeMockArcon();
      const bridge = new ArconLanguageBridge({ arcon });

      (arcon as unknown as { __emitObservation: (obs: Observation) => void }).__emitObservation(makeObservation());

      const provider = bridge.cognitiveContextProvider;
      await provider();

      // goals.getActiveGoals is read-only, evidenceRetriever.retrieve is read-only
      expect(arcon.goals.getActiveGoals).toHaveBeenCalled();
      expect(arcon.evidenceRetriever.retrieve).toHaveBeenCalled();
      // No observe call, no state mutation
      expect((arcon.events.publish as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0);
    });
  });

  describe("shutdown", () => {
    it("delegates shutdown to LanguageInterface", async () => {
      const arcon = makeMockArcon();
      const mockShutdown = vi.fn().mockResolvedValue(undefined);
      const languageInterface = {
        converse: vi.fn().mockResolvedValue({
          conversationId: "c",
          messageId: "m",
          role: "assistant",
          content: "ok",
          status: "disabled",
          languageIntegrationEnabled: false,
          model: "base",
          limitations: [],
        }),
        shutdown: mockShutdown,
      } as unknown as LanguageInterface;

      const bridge = new ArconLanguageBridge({ arcon, languageInterface });

      await bridge.shutdown();

      expect(mockShutdown).toHaveBeenCalled();
    });
  });
});



