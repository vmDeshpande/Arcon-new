import { describe, expect, it, vi, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ArconLanguageBridge } from "../../../src/llm/arconLanguageBridge.js";
import { PersonaRepository } from "../../../src/persona/repository.js";
import { PersonaRetrievalService } from "../../../src/persona/retrieval.js";
import { PersonaContextCompiler } from "../../../src/persona/contextCompiler.js";
import type { Arcon } from "../../../src/core/Arcon.js";
import type { Observation } from "../../../src/core/types.js";
import type { EvidenceBundle } from "../../../src/cognition/reasoning/types.js";
import type { Goal } from "../../../src/cognition/goals/GoalSystem.js";
import type { CandidateActionType } from "../../../src/cognition/decision/types.js";

vi.mock("../../src/llm/modelWorker.js", () => {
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

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "arcon-persona-bridge-"));
}

function removeDir(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore
  }
}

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

function makeMockArcon(personaRepo: { root: string }): Arcon {
  const observeCallbacks: Array<(event: { payload: Observation }) => void> = [];
  const events = {
    subscribe: vi.fn((_type: string, callback: (payload: unknown) => void) => {
      observeCallbacks.push(callback as (event: { payload: Observation }) => void);
    }),
    publish: vi.fn(),
  };

  return {
    events,
    evidenceRetriever: {
      retrieve: vi.fn().mockReturnValue(makeBundle()),
    },
    reasoningEngine: {
      traverseRelationships: vi.fn().mockReturnValue({
        id: "rr_1",
        operation: "traverse_relationships",
        timestamp: 5000,
        bundleRetrievalId: "retrieval_1",
        inputReferences: [],
        conclusions: [],
        limitations: [],
        metadata: {},
      }),
      identifyContradictions: vi.fn().mockReturnValue({
        id: "rr_2",
        operation: "identify_contradictions",
        timestamp: 5000,
        bundleRetrievalId: "retrieval_1",
        inputReferences: [],
        conclusions: [],
        limitations: [],
        metadata: {},
      }),
      assessEvidenceStrength: vi.fn().mockReturnValue({
        id: "rr_3",
        operation: "assess_evidence_strength",
        timestamp: 5000,
        bundleRetrievalId: "retrieval_1",
        inputReferences: [],
        conclusions: [],
        limitations: [],
        metadata: {},
      }),
      compareEvidence: vi.fn().mockReturnValue({
        id: "rr_4",
        operation: "compare_evidence",
        timestamp: 5000,
        bundleRetrievalId: "retrieval_1",
        inputReferences: [],
        conclusions: [],
        limitations: [],
        metadata: {},
      }),
      findSimilarPatterns: vi.fn().mockReturnValue({
        id: "rr_5",
        operation: "find_similar_patterns",
        timestamp: 5000,
        bundleRetrievalId: "retrieval_1",
        inputReferences: [],
        conclusions: [],
        limitations: [],
        metadata: {},
      }),
      projectSequence: vi.fn().mockReturnValue({
        id: "rr_6",
        operation: "project_sequence",
        timestamp: 5000,
        bundleRetrievalId: "retrieval_1",
        inputReferences: [],
        conclusions: [],
        limitations: [],
        metadata: {},
      }),
    },
    goals: {
      getActiveGoals: vi.fn().mockReturnValue([] as Goal[]),
    },
    cognitiveRuntime: {
      decisionSystem: {
        decide: vi.fn().mockReturnValue({
          id: "decision_1",
          createdAt: 5000,
          goalId: null,
          bundleRetrievalId: "retrieval_1",
          reasoningResultIds: ["rr_1"],
          candidates: [],
          selectedCandidate: { id: "c_1", type: "await_evidence" as CandidateActionType, goalId: null, evidenceRefs: [], reasoningResultIds: [], conclusionIds: [], reason: "test", limitations: [], metadata: {} },
          selectedDecisionKey: "key_1",
          deferredCandidates: [],
          evidenceRefs: [],
          explanation: "await_evidence",
          limitations: [],
          config: { minSelectionUtility: 0.35, maxCandidates: 20 },
          metadata: {},
        }),
      },
    },
    episodicMemory: {
      getByTimestampRange: vi.fn().mockReturnValue([]),
    },
    __emitObservation: (observation: Observation) => {
      for (const cb of observeCallbacks) cb({ payload: observation });
    },
  } as unknown as Arcon & { __emitObservation: (obs: Observation) => void };
}

describe("bridge + persona integration", () => {
  let dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs) removeDir(dir);
    dirs = [];
  });

  it("bridge constructs persona compiler when persona is enabled", () => {
    const dir = makeTempDir();
    dirs.push(dir);
    const repo = new PersonaRepository({ root: dir });
    repo.initialize();
    const retrieval = new PersonaRetrievalService({ repository: repo });
    const compiler = new PersonaContextCompiler({ retrieval, repository: repo });

    const arcon = makeMockArcon({ root: dir });
    const bridge = new ArconLanguageBridge({
      arcon,
      persona: { enabled: true, root: dir, repository: repo, retrieval, compiler },
    });

    // Provider should include persona context
    (arcon as unknown as { __emitObservation: (obs: Observation) => void }).__emitObservation(makeObservation());
    const provider = bridge.cognitiveContextProvider;
    // provider is async; just verify it returns a promise
    const result = provider();
    expect(result).toBeInstanceOf(Promise);
  });

  it("bridge degrades safely when persona repository fails to initialize", () => {
    const dir = makeTempDir();
    dirs.push(dir);
    // Use a read-only path that will fail
    const arcon = makeMockArcon({ root: dir });
    const bridge = new ArconLanguageBridge({
      arcon,
      persona: { enabled: true, root: "/nonexistent/path/that/should/not/exist" },
    });
    // Should not throw; personaEnabled may be flipped to false
    expect(bridge).toBeDefined();
  });

  it("bridge is constructed with persona disabled by default", () => {
    const dir = makeTempDir();
    dirs.push(dir);
    const arcon = makeMockArcon({ root: dir });
    const bridge = new ArconLanguageBridge({ arcon });
    expect(bridge).toBeDefined();
  });

  it("converse delegation works with persona-enabled bridge", async () => {
    const dir = makeTempDir();
    dirs.push(dir);
    const repo = new PersonaRepository({ root: dir });
    repo.initialize();
    const retrieval = new PersonaRetrievalService({ repository: repo });
    const compiler = new PersonaContextCompiler({ retrieval, repository: repo });

    const arcon = makeMockArcon({ root: dir });
    const bridge = new ArconLanguageBridge({
      arcon,
      persona: { enabled: true, root: dir, repository: repo, retrieval, compiler },
    });

    (arcon as unknown as { __emitObservation: (obs: Observation) => void }).__emitObservation(makeObservation());

    const response = await bridge.converse({ conversationId: "conv_bridge", message: "Hello" });
    expect(response).toBeDefined();
    expect(response.conversationId).toBe("conv_bridge");
  });
});


