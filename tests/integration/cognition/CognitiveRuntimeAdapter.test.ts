import { afterEach, describe, expect, it, vi } from "vitest";

import { EventBus } from "../../../src/core/EventBus.js";
import type { Observation } from "../../../src/core/types.js";
import { WorkingMemory } from "../../../src/memory/WorkingMemory.js";
import type { Episode } from "../../../src/memory/EpisodicMemory.js";
import type { SemanticKnowledge } from "../../../src/memory/SemanticMemory.js";
import type { StoredPattern } from "../../../src/memory/PatternStore.js";
import { CognitiveRuntimeAdapter } from "../../../src/cognition/runtime/CognitiveRuntimeAdapter.js";
import type { CognitiveRuntimeAdapterDeps } from "../../../src/cognition/runtime/types.js";
import { ReasoningEngine } from "../../../src/cognition/reasoning/ReasoningEngine.js";
import { DecisionSystem } from "../../../src/cognition/decision/DecisionSystem.js";
import type {
  CandidateAction,
  CandidateActionType,
  DecisionResult,
} from "../../../src/cognition/decision/types.js";
import {
  DEFAULT_EVIDENCE_LIMITS,
  type EvidenceBundle,
  type EvidenceReference,
  type EvidenceRetrievalRequest,
  type ReasoningResult,
} from "../../../src/cognition/reasoning/types.js";

function ref(source: EvidenceReference["source"], sourceId: string): EvidenceReference {
  return { source, sourceId, retrievedAt: 1000 };
}

function pattern(id: string, centroid: number[]): StoredPattern {
  return { id, modality: "vision", centroid, encounters: 1, familiarity: 0.5, lastSeenAt: 100 };
}

function knowledge(id: string, supportingEpisodeIds: string[]): SemanticKnowledge {
  return {
    id, subject: "pA", predicate: "followed_by", object: "pB",
    createdAt: 100, updatedAt: 200, supportingEpisodeIds, contradictingEpisodeIds: [],
    evidenceCount: supportingEpisodeIds.length, confidence: 0.5, source: "test", status: "candidate",
  };
}

function episode(id: string, patternId: string | null, timestamp = 5000): Episode {
  return {
    id, timestamp, modality: "vision",
    observation: { id: `obs-${id}`, modality: "vision", features: [0.1], timestamp, source: "test" },
    patternId, attention: null, prediction: null, learning: null, source: "test", metadata: {},
  };
}

function observationFor(ep: Episode): Observation {
  return ep.observation;
}

// Two records for the same strong claim (4 distinct supporting episodes):
// assessEvidenceStrength yields "strong" with 2 distinct refs, so the real
// DecisionSystem selects focus_attention (score 0.41 >= default 0.35).
function strongBundle(current: Episode): EvidenceBundle {
  const semanticKnowledge = [knowledge("k1", ["ep-a", "ep-b"]), knowledge("k2", ["ep-c", "ep-d"])];
  const patterns = [pattern("pA", [0, 0, 0]), pattern("pB", [10, 10, 10])];
  return {
    retrievalId: "bundle-strong", retrievedAt: 1000, goal: null, currentEpisode: current,
    episodes: [current], semanticKnowledge, patterns,
    concepts: [], consolidatedMemories: [], workingMemoryEntries: [],
    references: [
      ref("episodic", current.id), ref("semantic", "k1"), ref("semantic", "k2"),
      ref("pattern", "pA"), ref("pattern", "pB"),
    ],
    sourceStatus: [], limitations: [], limits: { ...DEFAULT_EVIDENCE_LIMITS },
  };
}

function emptyBundle(current: Episode): EvidenceBundle {
  return {
    retrievalId: "bundle-empty", retrievedAt: 1000, goal: null, currentEpisode: current,
    episodes: [current], semanticKnowledge: [], patterns: [pattern("pA", [0, 0, 0])],
    concepts: [], consolidatedMemories: [], workingMemoryEntries: [],
    references: [ref("episodic", current.id), ref("pattern", "pA")],
    sourceStatus: [], limitations: [], limits: { ...DEFAULT_EVIDENCE_LIMITS },
  };
}

function cannedReasoning(bundle: EvidenceBundle): ReasoningResult {
  return {
    id: "rr-canned", operation: "traverse_relationships", timestamp: 1100,
    bundleRetrievalId: bundle.retrievalId, inputReferences: [], conclusions: [],
    limitations: [], metadata: {},
  };
}

function fakeDecision(
  bundle: EvidenceBundle,
  candidateType: CandidateActionType,
  extra: Record<string, unknown> = {},
): DecisionResult {
  const candidate = {
    id: "candidate-fake", type: candidateType, goalId: null,
    evidenceRefs: [ref("semantic", "k1")], reasoningResultIds: ["rr-canned"],
    conclusionIds: [], reason: "double", limitations: [], metadata: {},
    ...extra,
  } as unknown as CandidateAction;
  return {
    id: "decision-fake", createdAt: 5000, goalId: null, bundleRetrievalId: bundle.retrievalId,
    reasoningResultIds: ["rr-canned"],
    candidates: [{
      candidate, decisionKey: "key-fake",
      factors: {
        goalRelevance: 0, evidenceSupport: 0.4, reasoningStrength: 1,
        uncertaintyValue: 0.3, contradictionPenalty: 0, cognitiveCost: 0.1,
        score: 0.9, notes: [],
      },
      eligible: true, disposition: "selected", dispositionReason: "double",
    }],
    selectedCandidate: candidate, selectedDecisionKey: "key-fake", deferredCandidates: [],
    evidenceRefs: candidate.evidenceRefs, explanation: "double", limitations: [],
    config: { minSelectionUtility: 0.35, maxCandidates: 20 }, metadata: {},
  };
}

interface Harness {
  adapter: CognitiveRuntimeAdapter;
  workingMemory: WorkingMemory;
  events: EventBus;
  decisionEvents: Array<{ type: string; payload: Record<string, unknown> }>;
}

function makeAdapter(overrides: Partial<CognitiveRuntimeAdapterDeps> = {}): Harness {
  const workingMemory = new WorkingMemory();
  const events = new EventBus();
  const decisionEvents: Harness["decisionEvents"] = [];
  events.subscribe("DECISION_MADE", (e) => {
    decisionEvents.push({ type: e.type, payload: e.payload as Record<string, unknown> });
  });
  const deps: CognitiveRuntimeAdapterDeps = {
    retriever: overrides.retriever ?? { retrieve: vi.fn() },
    reasoningEngine: overrides.reasoningEngine ?? new ReasoningEngine({}),
    workingMemory: overrides.workingMemory ?? workingMemory,
    events: overrides.events ?? events,
  };
  if (overrides.decisionSystem) deps.decisionSystem = overrides.decisionSystem;
  const adapter = new CognitiveRuntimeAdapter(deps);
  return { adapter, workingMemory, events, decisionEvents };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("CognitiveRuntimeAdapter (real ReasoningEngine + DecisionSystem)", () => {
  it("valid evidence bundle produces reasoning results and one marker + one DECISION_MADE", () => {
    const current = episode("ep-current", "pA");
    const bundle = strongBundle(current);
    const retrieve = vi.fn<(request?: EvidenceRetrievalRequest) => EvidenceBundle>(() => bundle);
    const { adapter, workingMemory, decisionEvents } = makeAdapter({
      retriever: { retrieve } as CognitiveRuntimeAdapterDeps["retriever"],
    });

    const result = adapter.onObservation({ observation: observationFor(current), episode: current });

    expect(retrieve).toHaveBeenCalledTimes(1);
    expect(retrieve.mock.calls[0]![0]).toMatchObject({ episodeId: "ep-current", patternIds: ["pA"] });
    expect(result.status).toBe("decision");
    expect(result.reasoningResultIds.length).toBeGreaterThan(0);
    expect(result.candidateType).toBe("focus_attention");
    expect(result.score).toBeCloseTo(0.41, 5);
    expect(result.eventPublished).toBe(true);

    const markers = workingMemory.getByType("cognitive_result");
    expect(markers).toHaveLength(1);
    expect(markers[0]!.sourceObservationId).toBe("obs-ep-current");
    expect(decisionEvents).toHaveLength(1);
    expect(decisionEvents[0]!.payload).toMatchObject({
      candidateType: "focus_attention",
      episodeId: "ep-current",
      markerEntryId: markers[0]!.id,
    });
  });

  it("passes valid reasoning results (provenance-bound to the bundle) into DecisionSystem", () => {
    const current = episode("ep-current", "pA");
    const bundle = strongBundle(current);
    const { adapter } = makeAdapter({
      retriever: { retrieve: vi.fn(() => bundle) } as CognitiveRuntimeAdapterDeps["retriever"],
    });
    const ds = adapter.decisionSystem!;
    const decideSpy = vi.spyOn(ds as DecisionSystem, "decide");

    const result = adapter.onObservation({ observation: observationFor(current), episode: current });

    expect(result.status).toBe("decision");
    expect(decideSpy).toHaveBeenCalledTimes(1);
    const input = decideSpy.mock.calls[0]![0];
    expect(input.bundle.retrievalId).toBe("bundle-strong");
    expect(input.reasoningResults.length).toBeGreaterThan(0);
    for (const r of input.reasoningResults) {
      expect(r.bundleRetrievalId).toBe("bundle-strong");
    }
    expect(input.reasoningResults.map((r) => r.id)).toEqual(result.reasoningResultIds);
  });

  it("preserves evidence provenance in the marker and event", () => {
    const current = episode("ep-current", "pA");
    const bundle = strongBundle(current);
    const { adapter, workingMemory, decisionEvents } = makeAdapter({
      retriever: { retrieve: vi.fn(() => bundle) } as CognitiveRuntimeAdapterDeps["retriever"],
    });

    const result = adapter.onObservation({ observation: observationFor(current), episode: current });

    const marker = workingMemory.getByType("cognitive_result")[0]!;
    const content = marker.content as Record<string, unknown>;
    expect(content).toMatchObject({
      markerOnly: true,
      bundleRetrievalId: "bundle-strong",
      episodeId: "ep-current",
    });
    const refs = content.evidenceRefs as EvidenceReference[];
    expect(refs.map((r) => `${r.source}:${r.sourceId}`).sort()).toEqual(["semantic:k1", "semantic:k2"]);
    expect(result.evidenceRefs.map((r) => r.sourceId).sort()).toEqual(["k1", "k2"]);
    expect(decisionEvents[0]!.payload.bundleRetrievalId).toBe("bundle-strong");
  });

  it("monotonic clock: decision createdAt never moves backwards on out-of-order timestamps", () => {
    const first = episode("ep-1", "pA", 5000);
    const second = episode("ep-2", "pA", 3000);
    const bundles = [strongBundle(first), strongBundle(second)];
    const { adapter } = makeAdapter({
      retriever: { retrieve: vi.fn(() => bundles.shift()!) } as CognitiveRuntimeAdapterDeps["retriever"],
    });

    const r1 = adapter.onObservation({ observation: observationFor(first), episode: first });
    const r2 = adapter.onObservation({ observation: observationFor(second), episode: second });

    expect(r1.decision!.createdAt).toBe(5000);
    expect(r2.decision!.createdAt).toBe(5000);
    expect(adapter.now()).toBe(5000);
  });

  it("rejects non-finite observation timestamps without retrieving", () => {
    const current = episode("ep-current", "pA");
    const retrieve = vi.fn(() => strongBundle(current));
    const { adapter, workingMemory, decisionEvents } = makeAdapter({
      retriever: { retrieve } as CognitiveRuntimeAdapterDeps["retriever"],
    });
    const bad: Observation = { ...observationFor(current), timestamp: Number.NaN };

    const result = adapter.onObservation({ observation: bad, episode: current });

    expect(result.status).toBe("failed");
    expect(result.stage).toBe("timestamp");
    expect(retrieve).not.toHaveBeenCalled();
    expect(workingMemory.getByType("cognitive_result")).toHaveLength(0);
    expect(decisionEvents).toHaveLength(0);
  });

  it("duplicate invocation for the same episode does not publish twice", () => {
    const current = episode("ep-current", "pA");
    const retrieve = vi.fn(() => strongBundle(current));
    const { adapter, workingMemory, decisionEvents } = makeAdapter({
      retriever: { retrieve } as CognitiveRuntimeAdapterDeps["retriever"],
    });

    const first = adapter.onObservation({ observation: observationFor(current), episode: current });
    const second = adapter.onObservation({ observation: observationFor(current), episode: current });

    expect(first.status).toBe("decision");
    expect(second.status).toBe("duplicate");
    expect(retrieve).toHaveBeenCalledTimes(1);
    expect(workingMemory.getByType("cognitive_result")).toHaveLength(1);
    expect(decisionEvents).toHaveLength(1);
  });
});

describe("CognitiveRuntimeAdapter failure isolation (test doubles)", () => {
  it("retrieval failure is reported; no marker, no event", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const current = episode("ep-current", "pA");
    const { adapter, workingMemory, decisionEvents } = makeAdapter({
      retriever: {
        retrieve: vi.fn(() => { throw new Error("retrieval db unavailable"); }),
      } as unknown as CognitiveRuntimeAdapterDeps["retriever"],
    });

    const result = adapter.onObservation({ observation: observationFor(current), episode: current });

    expect(result.status).toBe("failed");
    expect(result.stage).toBe("retrieval");
    expect(result.error).toContain("retrieval db unavailable");
    expect(workingMemory.getByType("cognitive_result")).toHaveLength(0);
    expect(decisionEvents).toHaveLength(0);
  });

  it("reasoning operation failures are reported in limitations while other stages proceed", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const current = episode("ep-current", "pA");
    const bundle = emptyBundle(current);
    const failing = () => { throw new Error("engine exploded"); };
    const reasoningDouble = {
      traverseRelationships: vi.fn(failing),
      compareEvidence: vi.fn(failing),
      findSimilarPatterns: vi.fn(failing),
      identifyContradictions: vi.fn(failing),
      assessEvidenceStrength: vi.fn(failing),
      projectSequence: vi.fn(failing),
    };
    const { adapter, workingMemory, decisionEvents } = makeAdapter({
      retriever: { retrieve: vi.fn(() => bundle) } as CognitiveRuntimeAdapterDeps["retriever"],
      reasoningEngine: reasoningDouble as unknown as CognitiveRuntimeAdapterDeps["reasoningEngine"],
      decisionSystem: {
        decide: vi.fn(() => fakeDecision(bundle, "await_evidence")),
      } as unknown as NonNullable<CognitiveRuntimeAdapterDeps["decisionSystem"]>,
    });

    const result = adapter.onObservation({ observation: observationFor(current), episode: current });

    expect(result.status).toBe("decision");
    expect(result.limitations.some((l) => l.includes("Reasoning operation traverse_relationships failed"))).toBe(true);
    expect(result.limitations.some((l) => l.includes("identify_contradictions failed"))).toBe(true);
    expect(workingMemory.getByType("cognitive_result")).toHaveLength(1);
    expect(decisionEvents).toHaveLength(1);
  });

  it("decision failure is reported; no marker, no event", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const current = episode("ep-current", "pA");
    const bundle = emptyBundle(current);
    const { adapter, workingMemory, decisionEvents } = makeAdapter({
      retriever: { retrieve: vi.fn(() => bundle) } as CognitiveRuntimeAdapterDeps["retriever"],
      reasoningEngine: {
        traverseRelationships: vi.fn(() => cannedReasoning(bundle)),
        compareEvidence: vi.fn(() => cannedReasoning(bundle)),
        findSimilarPatterns: vi.fn(() => cannedReasoning(bundle)),
        identifyContradictions: vi.fn(() => cannedReasoning(bundle)),
        assessEvidenceStrength: vi.fn(() => cannedReasoning(bundle)),
        projectSequence: vi.fn(() => cannedReasoning(bundle)),
      } as unknown as CognitiveRuntimeAdapterDeps["reasoningEngine"],
      decisionSystem: {
        decide: vi.fn(() => { throw new Error("decision exploded"); }),
      } as unknown as NonNullable<CognitiveRuntimeAdapterDeps["decisionSystem"]>,
    });

    const result = adapter.onObservation({ observation: observationFor(current), episode: current });

    expect(result.status).toBe("failed");
    expect(result.stage).toBe("decision");
    expect(result.error).toContain("decision exploded");
    expect(workingMemory.getByType("cognitive_result")).toHaveLength(0);
    expect(decisionEvents).toHaveLength(0);
  });

  it("no-decision result produces no marker and no event", () => {
    const current = episode("ep-current", "pA");
    const bundle = emptyBundle(current);
    const { adapter, workingMemory, decisionEvents } = makeAdapter({
      retriever: { retrieve: vi.fn(() => bundle) } as CognitiveRuntimeAdapterDeps["retriever"],
      decisionSystem: {
        decide: vi.fn(() => ({ id: "decision-empty", selectedCandidate: undefined })),
      } as unknown as NonNullable<CognitiveRuntimeAdapterDeps["decisionSystem"]>,
    });

    const result = adapter.onObservation({ observation: observationFor(current), episode: current });

    expect(result.status).toBe("no_decision");
    expect(workingMemory.getByType("cognitive_result")).toHaveLength(0);
    expect(decisionEvents).toHaveLength(0);
  });

  it("marker failure is reported and suppresses the event", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const current = episode("ep-current", "pA");
    const bundle = emptyBundle(current);
    const { adapter, decisionEvents } = makeAdapter({
      retriever: { retrieve: vi.fn(() => bundle) } as CognitiveRuntimeAdapterDeps["retriever"],
      workingMemory: {
        add: vi.fn(() => { throw new Error("working memory full"); }),
      } as unknown as CognitiveRuntimeAdapterDeps["workingMemory"],
      decisionSystem: {
        decide: vi.fn(() => fakeDecision(bundle, "retrieve_memory", { targetPatternId: "pA", targetConceptId: null, knowledgeIds: ["k1"] })),
      } as unknown as NonNullable<CognitiveRuntimeAdapterDeps["decisionSystem"]>,
    });

    const result = adapter.onObservation({ observation: observationFor(current), episode: current });

    expect(result.status).toBe("failed");
    expect(result.stage).toBe("marker");
    expect(result.error).toContain("working memory full");
    expect(result.eventPublished).toBe(false);
    expect(decisionEvents).toHaveLength(0);
  });

  it("event publication failure is isolated: marker retained, decision reported", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const current = episode("ep-current", "pA");
    const bundle = emptyBundle(current);
    const realWM = new WorkingMemory();
    const { adapter } = makeAdapter({
      retriever: { retrieve: vi.fn(() => bundle) } as CognitiveRuntimeAdapterDeps["retriever"],
      workingMemory: realWM as unknown as CognitiveRuntimeAdapterDeps["workingMemory"],
      events: {
        publish: vi.fn(() => { throw new Error("subscriber exploded"); }),
      } as unknown as CognitiveRuntimeAdapterDeps["events"],
      decisionSystem: {
        decide: vi.fn(() => fakeDecision(bundle, "gather_evidence", { subject: "pA", predicate: "followed_by", object: "pB", relatedPatternIds: ["pA", "pB"], relatedKnowledgeIds: ["k1"] })),
      } as unknown as NonNullable<CognitiveRuntimeAdapterDeps["decisionSystem"]>,
    });

    const result = adapter.onObservation({ observation: observationFor(current), episode: current });

    expect(result.status).toBe("decision");
    expect(result.eventPublished).toBe(false);
    expect(result.limitations.some((l) => l.includes("DECISION_MADE publication failed"))).toBe(true);
    expect(realWM.getByType("cognitive_result")).toHaveLength(1);
  });
});

describe("CognitiveRuntimeAdapter marker-only intentions", () => {
  const cases: Array<[CandidateActionType, Record<string, unknown>]> = [
    ["focus_attention", { targetPatternId: "pA", targetConceptId: null }],
    ["retrieve_memory", { targetPatternId: "pA", targetConceptId: null, knowledgeIds: ["k1"] }],
    ["investigate_relationship", { subject: "pA", predicate: "followed_by", object: "pB", knowledgeIds: ["k1"] }],
    ["investigate_uncertainty", { uncertaintyKind: "disputed_evidence", subject: "pA", predicate: "followed_by", relatedPatternIds: ["pA", "pB"], relatedKnowledgeIds: ["k1"] }],
    ["gather_evidence", { subject: "pA", predicate: "followed_by", object: "pB", relatedPatternIds: ["pA", "pB"], relatedKnowledgeIds: ["k1"] }],
    ["propose_subgoal", { parentGoalId: "goal-1", description: "investigate further", targetPatternId: "pA", targetConceptId: null }],
    ["await_evidence", {}],
  ];

  it.each(cases)("%s produces a marker only (no other subsystem mutation surface)", (candidateType, extra) => {
    const current = episode("ep-current", "pA");
    const bundle = emptyBundle(current);
    const { adapter, workingMemory, decisionEvents } = makeAdapter({
      retriever: { retrieve: vi.fn(() => bundle) } as CognitiveRuntimeAdapterDeps["retriever"],
      reasoningEngine: {
        traverseRelationships: vi.fn(() => cannedReasoning(bundle)),
        compareEvidence: vi.fn(() => cannedReasoning(bundle)),
        findSimilarPatterns: vi.fn(() => cannedReasoning(bundle)),
        identifyContradictions: vi.fn(() => cannedReasoning(bundle)),
        assessEvidenceStrength: vi.fn(() => cannedReasoning(bundle)),
        projectSequence: vi.fn(() => cannedReasoning(bundle)),
      } as unknown as CognitiveRuntimeAdapterDeps["reasoningEngine"],
      decisionSystem: {
        decide: vi.fn(() => fakeDecision(bundle, candidateType, extra)),
      } as unknown as NonNullable<CognitiveRuntimeAdapterDeps["decisionSystem"]>,
    });

    const result = adapter.onObservation({ observation: observationFor(current), episode: current });

    expect(result.status).toBe("decision");
    expect(result.candidateType).toBe(candidateType);
    const markers = workingMemory.getByType("cognitive_result");
    expect(markers).toHaveLength(1);
    const content = markers[0]!.content as Record<string, unknown>;
    expect(content.candidateType).toBe(candidateType);
    expect(content.markerOnly).toBe(true);
    expect(decisionEvents).toHaveLength(1);
    expect(decisionEvents[0]!.payload.candidateType).toBe(candidateType);
  });
});


