import { describe, it, expect, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { EpisodicMemory, type Episode } from "../../../src/memory/EpisodicMemory.js";
import { Arcon } from "../../../src/core/Arcon.js";
import { EventBus } from "../../../src/core/EventBus.js";
import { WorkingMemory } from "../../../src/memory/WorkingMemory.js";
import type { StoredPattern } from "../../../src/memory/PatternStore.js";
import type { SemanticKnowledge } from "../../../src/memory/SemanticMemory.js";
import {
  InternalIntentionDispatcher,
  DEFAULT_INTERNAL_INTENTION_CONFIG,
  type InternalIntentionDeps,
  type InternalIntentionInput,
} from "../../../src/cognition/runtime/InternalIntentionHandlers.js";
import { PendingDecisionLifecycle } from "../../../src/cognition/runtime/PendingDecisionLifecycle.js";
import { PendingDecisionStore } from "../../../src/cognition/decision/PendingDecisionStore.js";
import { OutcomeEvaluator } from "../../../src/cognition/decision/OutcomeEvaluator.js";
import {
  TEMPORAL_EVIDENCE_TIMESTAMP_DOMAIN,
  type TemporalEvidenceResult,
} from "../../../src/cognition/decision/TemporalEvidenceAdapter.js";
import { CognitiveRuntimeAdapter } from "../../../src/cognition/runtime/CognitiveRuntimeAdapter.js";
import { ReasoningEngine } from "../../../src/cognition/reasoning/ReasoningEngine.js";
import {
  DEFAULT_DECISION_CONFIG,
  type CandidateAction,
  type DecisionResult,
  type EvaluatedCandidate,
} from "../../../src/cognition/decision/types.js";
import {
  DEFAULT_EVIDENCE_LIMITS,
  type EvidenceBundle,
  type EvidenceReference,
  type EvidenceRetrievalRequest,
} from "../../../src/cognition/reasoning/types.js";

function removeDir(dir: string): void {
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      rmSync(dir, { recursive: true, force: true });
      return;
    } catch {
      // Swallow cleanup failures only (Windows EBUSY pattern).
    }
  }
}

function ref(source: EvidenceReference["source"], sourceId: string): EvidenceReference {
  return { source, sourceId, retrievedAt: 1000 };
}

function pattern(id: string): StoredPattern {
  return { id, modality: "vision", centroid: [0, 0, 0], encounters: 1, familiarity: 0.5, lastSeenAt: 100 };
}

function episode(id: string, patternId: string | null, timestamp = 1000): Episode {
  return {
    id, timestamp, modality: "vision",
    observation: { id: `obs-${id}`, modality: "vision", features: [0.1], timestamp, source: "test" },
    patternId, attention: null, prediction: null, learning: null, source: "test", metadata: {},
  };
}

function knowledge(
  id: string,
  subject: string,
  predicate: string,
  object: string,
  supporting: string[],
  contradicting: string[] = [],
): SemanticKnowledge {
  return {
    id, subject, predicate, object,
    createdAt: 100, updatedAt: 200,
    supportingEpisodeIds: supporting, contradictingEpisodeIds: contradicting,
    evidenceCount: supporting.length, confidence: 0.5, source: "test", status: "candidate",
  };
}

function bundleWith(overrides: Partial<EvidenceBundle> = {}): EvidenceBundle {
  const source = episode("ep-src", "pA");
  return {
    retrievalId: "bundle-1",
    retrievedAt: 1000,
    goal: null,
    currentEpisode: source,
    episodes: [source],
    semanticKnowledge: [knowledge("k1", "pA", "followed_by", "pB", ["ep-a", "ep-b"], ["ep-x"])],
    patterns: [pattern("pA"), pattern("pB")],
    concepts: [],
    consolidatedMemories: [],
    workingMemoryEntries: [],
    references: [ref("episodic", "ep-src"), ref("pattern", "pA"), ref("pattern", "pB"), ref("semantic", "k1")],
    sourceStatus: [],
    limitations: [],
    limits: { ...DEFAULT_EVIDENCE_LIMITS },
    ...overrides,
  };
}

function decisionFor(
  candidate: CandidateAction,
  opts: { id?: string; eligible?: boolean; disposition?: EvaluatedCandidate["disposition"]; createdAt?: number } = {},
): { decision: DecisionResult; evaluated: EvaluatedCandidate } {
  const evaluated: EvaluatedCandidate = {
    candidate,
    decisionKey: "key-1",
    factors: {
      goalRelevance: 0, evidenceSupport: 0.6, reasoningStrength: 0.9,
      uncertaintyValue: 0.1, contradictionPenalty: 0, cognitiveCost: 0.05, score: 0.9, notes: [],
    },
    eligible: opts.eligible ?? true,
    disposition: opts.disposition ?? "selected",
    dispositionReason: "test",
  };
  const decision: DecisionResult = {
    id: opts.id ?? "dec-1",
    createdAt: opts.createdAt ?? 1500,
    goalId: null,
    bundleRetrievalId: "bundle-1",
    reasoningResultIds: ["rr-1"],
    candidates: [evaluated],
    selectedCandidate: candidate,
    selectedDecisionKey: "key-1",
    deferredCandidates: [],
    evidenceRefs: candidate.evidenceRefs,
    explanation: "test",
    limitations: [],
    config: { ...DEFAULT_DECISION_CONFIG },
    metadata: {},
  };
  return { decision, evaluated };
}

function candidateBase(type: CandidateAction["type"], extra: Record<string, unknown> = {}): CandidateAction {
  return {
    id: `cand-${type}`,
    type,
    goalId: null,
    evidenceRefs: [ref("episodic", "ep-src")],
    reasoningResultIds: ["rr-1"],
    conclusionIds: [],
    reason: "test",
    limitations: [],
    metadata: {},
    ...extra,
  } as unknown as CandidateAction;
}

function inputFor(
  candidate: CandidateAction,
  bundle: EvidenceBundle,
  opts: {
    eligible?: boolean;
    disposition?: EvaluatedCandidate["disposition"];
    decisionId?: string;
    pendingRegistration?: InternalIntentionInput["pendingRegistration"];
  } = {},
): InternalIntentionInput {
  const decisionOpts: Parameters<typeof decisionFor>[1] = {};
  if (opts.decisionId !== undefined) decisionOpts.id = opts.decisionId;
  if (opts.eligible !== undefined) decisionOpts.eligible = opts.eligible;
  if (opts.disposition !== undefined) decisionOpts.disposition = opts.disposition;
  const { decision, evaluated } = decisionFor(candidate, decisionOpts);
  return {
    decision,
    evaluated,
    bundle,
    reasoningResults: [],
    episode: bundle.currentEpisode ?? episode("ep-src", "pA"),
    now: 1500,
    pendingRegistration: opts.pendingRegistration ?? null,
  };
}

function makeDispatcher(deps: InternalIntentionDeps = {}, config = {}) {
  const resolved: InternalIntentionDeps = {
    workingMemory: deps.workingMemory ?? new WorkingMemory(),
    reasoningEngine: deps.reasoningEngine ?? new ReasoningEngine({}),
  };
  if (deps.retriever) resolved.retriever = deps.retriever;
  return new InternalIntentionDispatcher(resolved, config);
}

describe("InternalIntentionDispatcher dispatch rules", () => {
  it("maps each registered intention to its handler outcome", () => {
    const wm = new WorkingMemory();
    const dispatcher = makeDispatcher({ workingMemory: wm });
    const bundle = bundleWith();

    const focus = dispatcher.dispatch(inputFor(
      candidateBase("focus_attention", { targetPatternId: "pA", targetConceptId: null }),
      bundle, { decisionId: "dec-focus" },
    ));
    expect(focus).toMatchObject({ status: "handled", intention: "focus_attention", mutatedState: true });

    const retrieve = dispatcher.dispatch(inputFor(
      candidateBase("retrieve_memory", { targetPatternId: "pA", targetConceptId: null, knowledgeIds: [] }),
      bundle, { decisionId: "dec-retrieve" },
    ));
    // No retriever dep supplied in this dispatcher.
    expect(retrieve.status).toBe("unsupported");

    const relationship = dispatcher.dispatch(inputFor(
      candidateBase("investigate_relationship", { subject: "pA", predicate: "followed_by", object: "pB", knowledgeIds: ["k1"] }),
      bundle, { decisionId: "dec-rel" },
    ));
    expect(relationship.status).toBe("handled");

    const uncertainty = dispatcher.dispatch(inputFor(
      candidateBase("investigate_uncertainty", { uncertaintyKind: "evidence_strength", subject: "pA", predicate: "followed_by", relatedPatternIds: ["pA"], relatedKnowledgeIds: ["k1"] }),
      bundle, { decisionId: "dec-unc" },
    ));
    expect(uncertainty.status).toBe("handled");

    const gather = dispatcher.dispatch(inputFor(
      candidateBase("gather_evidence", { subject: "pA", predicate: "followed_by", object: "pB", relatedPatternIds: ["pA"], relatedKnowledgeIds: ["k1"] }),
      bundle, { decisionId: "dec-gather" },
    ));
    expect(gather.status).toBe("request_prepared");

    const propose = dispatcher.dispatch(inputFor(
      candidateBase("propose_subgoal", { parentGoalId: null, description: "x", targetPatternId: "pA", targetConceptId: null }),
      bundle, { decisionId: "dec-propose" },
    ));
    expect(propose).toMatchObject({ status: "marker_only", mutatedState: false });
    expect(wm.getByType("task_state")).toHaveLength(1);
  });

  it("unknown intentions are unsupported and execute nothing", () => {
    const wm = new WorkingMemory();
    const dispatcher = makeDispatcher({ workingMemory: wm });
    const unknown = candidateBase("focus_attention");
    (unknown as { type: string }).type = "teleport";
    const outcome = dispatcher.dispatch(inputFor(unknown, bundleWith(), { decisionId: "dec-unknown" }));
    expect(outcome.status).toBe("unsupported");
    expect(wm.getByType("task_state")).toHaveLength(0);
  });

  it("ineligible candidates are rejected before any handler runs", () => {
    const wm = new WorkingMemory();
    const dispatcher = makeDispatcher({ workingMemory: wm });
    const outcome = dispatcher.dispatch(inputFor(
      candidateBase("focus_attention", { targetPatternId: "pA", targetConceptId: null }),
      bundleWith(),
      { eligible: false },
    ));
    expect(outcome.status).toBe("ineligible");
    expect(wm.getByType("task_state")).toHaveLength(0);

    const deferred = dispatcher.dispatch(inputFor(
      candidateBase("focus_attention", { targetPatternId: "pA", targetConceptId: null }),
      bundleWith(),
      { disposition: "deferred", decisionId: "dec-deferred" },
    ));
    expect(deferred.status).toBe("ineligible");
  });

  it("invalid inputs are rejected without execution", () => {
    const dispatcher = makeDispatcher();
    const outcome = dispatcher.dispatch(null as never);
    expect(outcome.status).toBe("invalid_input");
    const badNow = inputFor(
      candidateBase("focus_attention", { targetPatternId: "pA", targetConceptId: null }),
      bundleWith(),
    );
    badNow.now = NaN;
    expect(dispatcher.dispatch(badNow).status).toBe("invalid_input");
  });

  it("invalid handler configuration cannot disable bounds", () => {
    expect(DEFAULT_INTERNAL_INTENTION_CONFIG).toMatchObject({
      maxRelationshipDepth: 2,
    });
    expect(() => new InternalIntentionDispatcher({}, { maxRetrievalEpisodes: 0 })).toThrow();
    expect(() => new InternalIntentionDispatcher({}, { maxRelationshipDepth: 99 })).toThrow();
    expect(() => new InternalIntentionDispatcher({}, { handledDecisionLimit: 1.5 })).toThrow();
  });

  it("a decision cannot be executed twice by the same dispatcher", () => {
    const wm = new WorkingMemory();
    const dispatcher = makeDispatcher({ workingMemory: wm });
    const input = inputFor(
      candidateBase("focus_attention", { targetPatternId: "pA", targetConceptId: null }),
      bundleWith(),
    );
    expect(dispatcher.dispatch(input).status).toBe("handled");
    expect(dispatcher.dispatch(input).status).toBe("duplicate");
    expect(wm.getByType("task_state")).toHaveLength(1);
  });

  it("handler failures are isolated and do not affect unrelated handlers", () => {
    const wm = new WorkingMemory();
    const failingRetriever = {
      retrieve: () => {
        throw new Error("retriever boom");
      },
    };
    const dispatcher = makeDispatcher({ workingMemory: wm, retriever: failingRetriever as never });
    const failed = dispatcher.dispatch(inputFor(
      candidateBase("retrieve_memory", { targetPatternId: "pA", targetConceptId: null, knowledgeIds: [] }),
      bundleWith(), { decisionId: "dec-fail" },
    ));
    expect(failed.status).toBe("failed");
    expect(failed.summary).toContain("retriever boom");

    const ok = dispatcher.dispatch(inputFor(
      candidateBase("focus_attention", { targetPatternId: "pA", targetConceptId: null }),
      bundleWith(), { decisionId: "dec-after-failure" },
    ));
    expect(ok.status).toBe("handled");
    expect(wm.getByType("task_state")).toHaveLength(1);
  });
});

describe("focus_attention handler", () => {
  it("applies one bounded WorkingMemory focus marker for a validated target", () => {
    const wm = new WorkingMemory();
    const dispatcher = makeDispatcher({ workingMemory: wm });
    const outcome = dispatcher.dispatch(inputFor(
      candidateBase("focus_attention", { targetPatternId: "pB", targetConceptId: null }),
      bundleWith(),
    ));
    expect(outcome).toMatchObject({ status: "handled", mutatedState: true, intention: "focus_attention" });
    const entries = wm.getByType("task_state");
    expect(entries).toHaveLength(1);
    expect(entries[0]!.patternIds).toEqual(["pB"]);
    expect((entries[0]!.content as Record<string, unknown>).targetPatternId).toBe("pB");
    expect((outcome.details as Record<string, unknown>).workingMemoryEntryId).toBe(entries[0]!.id);
    expect(outcome.evidenceRefs.map((r) => r.sourceId)).toContain("ep-src");
  });

  it("rejects invalid or unresolved focus targets without inventing one", () => {
    const wm = new WorkingMemory();
    const dispatcher = makeDispatcher({ workingMemory: wm });
    const empty = dispatcher.dispatch(inputFor(
      candidateBase("focus_attention", { targetPatternId: "", targetConceptId: null }),
      bundleWith(), { decisionId: "dec-empty" },
    ));
    expect(empty.status).toBe("invalid_input");
    const unresolved = dispatcher.dispatch(inputFor(
      candidateBase("focus_attention", { targetPatternId: "pZZZ", targetConceptId: null }),
      bundleWith(), { decisionId: "dec-unresolved" },
    ));
    expect(unresolved.status).toBe("invalid_input");
    expect(wm.getByType("task_state")).toHaveLength(0);
  });

  it("reports unsupported when the workspace API is not supplied", () => {
    const dispatcher = new InternalIntentionDispatcher({ reasoningEngine: new ReasoningEngine({}) });
    const outcome = dispatcher.dispatch(inputFor(
      candidateBase("focus_attention", { targetPatternId: "pA", targetConceptId: null }),
      bundleWith(),
    ));
    expect(outcome.status).toBe("unsupported");
  });
});

describe("retrieve_memory handler", () => {
  it("executes one bounded retrieval preserving provenance and source status", () => {
    const other = episode("ep-other", "pB", 2000);
    const resultBundle = bundleWith({
      retrievalId: "bundle-retrieved",
      episodes: [episode("ep-src", "pA"), other],
      references: [ref("episodic", "ep-src"), ref("episodic", "ep-other"), ref("semantic", "k1")],
      sourceStatus: [{ source: "episodic", status: "ok", retrievedCount: 2 }],
    });
    const retrieve = vi.fn<(request?: EvidenceRetrievalRequest) => EvidenceBundle>(() => resultBundle);
    const dispatcher = makeDispatcher(
      { retriever: { retrieve } as never },
      { maxRetrievalEpisodes: 3, maxRetrievalKnowledge: 4 },
    );
    const outcome = dispatcher.dispatch(inputFor(
      candidateBase("retrieve_memory", { targetPatternId: "pA", targetConceptId: null, knowledgeIds: [] }),
      bundleWith(),
    ));
    expect(retrieve).toHaveBeenCalledTimes(1);
    expect(retrieve.mock.calls[0]![0]).toMatchObject({
      episodeId: "ep-src",
      patternIds: ["pA"],
      limits: { maxEpisodes: 3, maxSemanticKnowledge: 4 },
    });
    expect(outcome).toMatchObject({ status: "handled", mutatedState: false });
    expect(outcome.evidenceRefs.map((r) => r.sourceId)).toEqual(["ep-src", "ep-other", "k1"]);
    expect((outcome.details as Record<string, unknown>).retrievalId).toBe("bundle-retrieved");
    expect((outcome.details as Record<string, unknown>).sourceStatus).toEqual([{ source: "episodic", status: "ok", retrievedCount: 2 }]);
  });

  it("returns insufficient_evidence when retrieval finds nothing beyond the source episode", () => {
    const sourceOnly = bundleWith({
      semanticKnowledge: [],
      patterns: [],
      concepts: [],
      consolidatedMemories: [],
      workingMemoryEntries: [],
      references: [ref("episodic", "ep-src")],
    });
    const retrieve = vi.fn(() => sourceOnly);
    const dispatcher = makeDispatcher({ retriever: { retrieve } as never });
    const outcome = dispatcher.dispatch(inputFor(
      candidateBase("retrieve_memory", { targetPatternId: null, targetConceptId: null, knowledgeIds: ["k1"] }),
      bundleWith(),
    ));
    expect(outcome.status).toBe("insufficient_evidence");
  });

  it("rejects a targetless retrieve_memory candidate", () => {
    const retrieve = vi.fn(() => bundleWith());
    const dispatcher = makeDispatcher({ retriever: { retrieve } as never });
    const outcome = dispatcher.dispatch(inputFor(
      candidateBase("retrieve_memory", { targetPatternId: null, targetConceptId: null, knowledgeIds: [] }),
      bundleWith(),
    ));
    expect(outcome.status).toBe("invalid_input");
    expect(retrieve).not.toHaveBeenCalled();
  });
});

describe("investigate_relationship handler", () => {
  it("confirms a stored relationship only via a real engine edge", () => {
    const dispatcher = makeDispatcher();
    const outcome = dispatcher.dispatch(inputFor(
      candidateBase("investigate_relationship", { subject: "pA", predicate: "followed_by", object: "pB", knowledgeIds: ["k1"] }),
      bundleWith(),
    ));
    expect(outcome.status).toBe("handled");
    const details = outcome.details as { matchingEdgeCount: number; edges: unknown[] };
    expect(details.matchingEdgeCount).toBe(1);
    expect(details.edges).toHaveLength(1);
    expect(outcome.evidenceRefs.map((r) => `${r.source}:${r.sourceId}`)).toContain("semantic:k1");
  });

  it("returns insufficient_evidence when the candidate object has no matching edge", () => {
    const dispatcher = makeDispatcher();
    const outcome = dispatcher.dispatch(inputFor(
      candidateBase("investigate_relationship", { subject: "pA", predicate: "followed_by", object: "pZZZ", knowledgeIds: ["k1"] }),
      bundleWith(),
    ));
    expect(outcome.status).toBe("insufficient_evidence");
    const details = outcome.details as { matchingEdgeCount: number; edges: unknown[] };
    expect(details.matchingEdgeCount).toBe(0);
    expect(details.edges).toHaveLength(1);
  });

  it("returns insufficient_evidence for a subject absent from the bundle without inventing edges", () => {
    const engine = new ReasoningEngine({});
    const traverseSpy = vi.spyOn(engine, "traverseRelationships");
    const dispatcher = makeDispatcher({ reasoningEngine: engine });
    const outcome = dispatcher.dispatch(inputFor(
      candidateBase("investigate_relationship", { subject: "pAbsent", predicate: "followed_by", object: "pB", knowledgeIds: [] }),
      bundleWith(),
    ));
    expect(outcome.status).toBe("insufficient_evidence");
    expect(traverseSpy).not.toHaveBeenCalled();
  });
});

describe("investigate_uncertainty handler", () => {
  it("preserves contradictory evidence and ordinal strength verbatim", () => {
    const dispatcher = makeDispatcher();
    const outcome = dispatcher.dispatch(inputFor(
      candidateBase("investigate_uncertainty", { uncertaintyKind: "evidence_strength", subject: "pA", predicate: "followed_by", relatedPatternIds: ["pA"], relatedKnowledgeIds: ["k1"] }),
      bundleWith(),
    ));
    expect(outcome.status).toBe("handled");
    const details = outcome.details as {
      strength: { level: string; supportingDistinctEpisodeCount: number; contradictingDistinctEpisodeCount: number; contradictingEpisodeIds: string[] };
      contradictionConclusionIds: string[];
    };
    expect(details.strength.supportingDistinctEpisodeCount).toBe(2);
    expect(details.strength.contradictingDistinctEpisodeCount).toBe(1);
    expect(details.strength.contradictingEpisodeIds).toEqual(["ep-x"]);
    expect(details.contradictionConclusionIds.length).toBeGreaterThan(0);
  });

  it("returns insufficient_evidence when no bundle knowledge scopes to the uncertainty", () => {
    const dispatcher = makeDispatcher();
    const outcome = dispatcher.dispatch(inputFor(
      candidateBase("investigate_uncertainty", { uncertaintyKind: "prediction", subject: "pAbsent", predicate: "followed_by", relatedPatternIds: [], relatedKnowledgeIds: [] }),
      bundleWith(),
    ));
    expect(outcome.status).toBe("insufficient_evidence");
  });
});

describe("gather_evidence handler", () => {
  it("prepares a bounded grounded request without executing retrieval", () => {
    const retrieve = vi.fn(() => bundleWith());
    const dispatcher = makeDispatcher({ retriever: { retrieve } as never });
    const outcome = dispatcher.dispatch(inputFor(
      candidateBase("gather_evidence", { subject: "pA", predicate: "followed_by", object: "pB", relatedPatternIds: ["pA", "pMissing"], relatedKnowledgeIds: ["k1", "kMissing"] }),
      bundleWith(),
    ));
    expect(outcome.status).toBe("request_prepared");
    expect(outcome.mutatedState).toBe(false);
    expect(retrieve).not.toHaveBeenCalled();
    const details = outcome.details as { request: { patternIds: string[]; knowledgeIds: string[]; decisionId: string; limits: unknown }; unresolvedPatternIds: string[]; unresolvedKnowledgeIds: string[] };
    expect(details.request.patternIds).toEqual(["pA"]);
    expect(details.request.knowledgeIds).toEqual(["k1"]);
    expect(details.request.decisionId).toBe("dec-1");
    expect(details.unresolvedPatternIds).toEqual(["pMissing"]);
    expect(details.unresolvedKnowledgeIds).toEqual(["kMissing"]);
    expect(outcome.summary).toContain("not proof that evidence was gathered");
  });

  it("rejects oversized prepared requests instead of truncating silently", () => {
    const dispatcher = makeDispatcher({}, { maxPreparedPatternIds: 2 });
    const outcome = dispatcher.dispatch(inputFor(
      candidateBase("gather_evidence", { subject: null, predicate: null, object: null, relatedPatternIds: ["pA", "pB", "pC"], relatedKnowledgeIds: [] }),
      bundleWith(),
    ));
    expect(outcome.status).toBe("invalid_input");
  });

  it("returns insufficient_evidence for an ungrounded request", () => {
    const dispatcher = makeDispatcher();
    const outcome = dispatcher.dispatch(inputFor(
      candidateBase("gather_evidence", { subject: null, predicate: null, object: null, relatedPatternIds: ["pMissing"], relatedKnowledgeIds: [] }),
      bundleWith(),
    ));
    expect(outcome.status).toBe("insufficient_evidence");
  });
});

describe("await_evidence and propose_subgoal handlers", () => {
  it("eligible await_evidence delegates to the M14c-C registration outcome without a second mechanism", () => {
    const dispatcher = makeDispatcher();
    const registered = dispatcher.dispatch(inputFor(
      candidateBase("await_evidence"),
      bundleWith(),
      { pendingRegistration: { status: "registered", reason: null, message: "ok", decisionId: "dec-1" } },
    ));
    expect(registered).toMatchObject({ status: "handled", mutatedState: false });
    expect(registered.summary).toContain("M14c-C PendingDecisionLifecycle");

    const rejected = dispatcher.dispatch(inputFor(
      candidateBase("await_evidence"),
      bundleWith(),
      {
        decisionId: "dec-await-2",
        pendingRegistration: { status: "rejected", reason: "capacity_limit", message: "full", decisionId: "dec-await-2" },
      },
    ));
    expect(rejected.status).toBe("failed");
  });

  it("the ineligible await_evidence fallback is stopped at the gate, never overridden", () => {
    const dispatcher = makeDispatcher();
    const outcome = dispatcher.dispatch(inputFor(
      candidateBase("await_evidence"),
      bundleWith(),
      { eligible: false },
    ));
    expect(outcome.status).toBe("ineligible");
  });

  it("propose_subgoal remains marker-only and creates no goal state", () => {
    const wm = new WorkingMemory();
    const dispatcher = makeDispatcher({ workingMemory: wm });
    const outcome = dispatcher.dispatch(inputFor(
      candidateBase("propose_subgoal", { parentGoalId: "goal-1", description: "do x", targetPatternId: "pA", targetConceptId: null }),
      bundleWith(),
    ));
    expect(outcome.status).toBe("marker_only");
    expect(outcome.mutatedState).toBe(false);
    expect(wm.getByType("goal")).toHaveLength(0);
    expect(wm.getByType("task_state")).toHaveLength(0);
  });
});

describe("CognitiveRuntimeAdapter intention wiring", () => {
  function strongBundleFor(current: Episode): EvidenceBundle {
    return {
      retrievalId: "bundle-strong",
      retrievedAt: 1000,
      goal: null,
      currentEpisode: current,
      episodes: [current],
      semanticKnowledge: [
        knowledge("k1", "pA", "followed_by", "pB", ["ep-a", "ep-b"]),
        knowledge("k2", "pA", "followed_by", "pB", ["ep-c", "ep-d"]),
      ],
      patterns: [pattern("pA"), pattern("pB")],
      concepts: [],
      consolidatedMemories: [],
      workingMemoryEntries: [],
      references: [
        ref("episodic", current.id), ref("semantic", "k1"), ref("semantic", "k2"),
        ref("pattern", "pA"), ref("pattern", "pB"),
      ],
      sourceStatus: [],
      limitations: [],
      limits: { ...DEFAULT_EVIDENCE_LIMITS },
    };
  }

  function emptyTemporal(): TemporalEvidenceResult {
    return {
      episodes: [],
      cutoff: 5000,
      timestampDomain: TEMPORAL_EVIDENCE_TIMESTAMP_DOMAIN,
      continuity: "contiguous",
      limit: 100,
      limitReached: false,
      diagnostics: {
        duplicateEpisodeIds: [], invalidTimestampEpisodeIds: [],
        excludedAtOrBeforeCutoffEpisodeIds: [], invalidEpisodeCount: 0,
        malformedDroppedCount: 0, scannedRowCount: 0,
      },
      limitations: [],
    };
  }

  function makeWiredAdapter(dispatcher?: InternalIntentionDispatcher) {
    const workingMemory = new WorkingMemory();
    const events = new EventBus();
    const made: unknown[] = [];
    events.subscribe("DECISION_MADE", (e) => made.push(e.payload));
    const current = episode("ep-current", "pA", 5000);
    const bundle = strongBundleFor(current);
    const retrieve = vi.fn(() => bundle);
    const realDispatcher = dispatcher ?? new InternalIntentionDispatcher({
      workingMemory,
      reasoningEngine: new ReasoningEngine({}),
    });
    const lifecycle = new PendingDecisionLifecycle({
      store: new PendingDecisionStore(),
      temporalAdapter: { retrieveAfterDecision: () => emptyTemporal() },
      outcomeEvaluator: new OutcomeEvaluator({ now: () => 9000 }),
      events,
    });
    const adapter = new CognitiveRuntimeAdapter({
      retriever: { retrieve },
      reasoningEngine: new ReasoningEngine({}),
      workingMemory,
      events,
      pendingDecisionLifecycle: lifecycle,
      intentionDispatcher: realDispatcher,
    });
    return { adapter, workingMemory, made, current, lifecycle };
  }

  it("executes the eligible focus intention once, after marker/event and registration", () => {
    const { adapter, workingMemory, made, current } = makeWiredAdapter();
    const result = adapter.onObservation({ observation: current.observation, episode: current });
    expect(result.status).toBe("decision");
    expect(result.candidateType).toBe("focus_attention");
    expect(result.pendingRegistration?.status).toBe("registered");
    expect(result.intentionOutcome).toMatchObject({ status: "handled", intention: "focus_attention" });
    expect(workingMemory.getByType("cognitive_result")).toHaveLength(1);
    expect(made).toHaveLength(1);
    expect(workingMemory.getByType("task_state")).toHaveLength(1);
    expect(workingMemory.getByType("task_state")[0]!.patternIds).toEqual(["pA"]);

    const second = adapter.onObservation({ observation: current.observation, episode: current });
    expect(second.status).toBe("duplicate");
    expect(second.intentionOutcome).toBeNull();
    expect(workingMemory.getByType("task_state")).toHaveLength(1);
  });

  it("isolates dispatcher failure from the normal decision path", () => {
    const throwing = {
      dispatch: () => {
        throw new Error("dispatcher boom");
      },
    } as never;
    const { adapter, workingMemory, made, current } = makeWiredAdapter(throwing as never);
    const result = adapter.onObservation({ observation: current.observation, episode: current });
    expect(result.status).toBe("decision");
    expect(result.intentionOutcome).toBeNull();
    expect(workingMemory.getByType("cognitive_result")).toHaveLength(1);
    expect(made).toHaveLength(1);
    expect(result.limitations.join(" ")).toContain("Intention handling failed");
  });

  it("without a dispatcher, intentionOutcome is null and M14c-A behavior is unchanged", () => {
    const workingMemory = new WorkingMemory();
    const events = new EventBus();
    const current = episode("ep-current", "pA", 5000);
    const bundle = strongBundleFor(current);
    const adapter = new CognitiveRuntimeAdapter({
      retriever: { retrieve: () => bundle },
      reasoningEngine: new ReasoningEngine({}),
      workingMemory,
      events,
    });
    const result = adapter.onObservation({ observation: current.observation, episode: current });
    expect(result.status).toBe("decision");
    expect(result.intentionOutcome).toBeNull();
    expect(workingMemory.getByType("task_state")).toHaveLength(0);
  });
});

describe("Arcon M14c-D integration (temp database)", () => {
  it("direct dispatch mutates only the workspace marker: no episodes, no recursion", () => {
    const dir = mkdtempSync(join(tmpdir(), "arcon-intention-"));
    const arcon = new Arcon({ databasePath: join(dir, "arcon.db") });
    try {
      arcon.start();
      const recorded = arcon.episodicMemory.record({
        observation: { id: "obs-1", modality: "vision", timestamp: 1000, features: [0.1], source: "test" },
        patternId: "pA",
        attention: null,
        prediction: null,
        learning: null,
        source: "test",
      });
      expect(arcon.episodicMemory.getEntryCount()).toBe(1);
      const bundle = bundleWith({
        currentEpisode: recorded,
        episodes: [recorded],
        patterns: [pattern("pA"), pattern("pB")],
      });
      const outcome = arcon.intentionDispatcher.dispatch(inputFor(
        candidateBase("focus_attention", { targetPatternId: "pA", targetConceptId: null }),
        bundle,
      ));
      expect(outcome.status).toBe("handled");
      expect(arcon.workingMemory.getByType("task_state")).toHaveLength(1);
      expect(arcon.episodicMemory.getEntryCount()).toBe(1);

      arcon.observe({
        id: "obs-2", modality: "vision", timestamp: 2000, features: [0.2], source: "test",
      });
      expect(arcon.episodicMemory.getEntryCount()).toBe(2);
    } finally {
      arcon.stop();
      removeDir(dir);
    }
  });
});


