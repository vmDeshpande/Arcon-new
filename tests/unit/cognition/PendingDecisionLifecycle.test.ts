import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { EpisodicMemory, type Episode } from "../../../src/memory/EpisodicMemory.js";
import { Arcon } from "../../../src/core/Arcon.js";
import { EventBus } from "../../../src/core/EventBus.js";
import { WorkingMemory } from "../../../src/memory/WorkingMemory.js";
import {
  PendingDecisionStore,
  DEFAULT_PENDING_DECISION_CONFIG,
  type PendingDecisionRegistration,
} from "../../../src/cognition/decision/PendingDecisionStore.js";
import {
  TemporalEvidenceAdapter,
  TEMPORAL_EVIDENCE_TIMESTAMP_DOMAIN,
  type TemporalEvidenceResult,
} from "../../../src/cognition/decision/TemporalEvidenceAdapter.js";
import { DecisionSystem } from "../../../src/cognition/decision/DecisionSystem.js";
import { OutcomeEvaluator } from "../../../src/cognition/decision/OutcomeEvaluator.js";
import {
  PendingDecisionLifecycle,
  type PendingDecisionLifecycleLike,
} from "../../../src/cognition/runtime/PendingDecisionLifecycle.js";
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
  type PredictionConclusion,
  type ReasoningResult,
} from "../../../src/cognition/reasoning/types.js";
import type { SemanticKnowledge } from "../../../src/memory/SemanticMemory.js";
import type { StoredPattern } from "../../../src/memory/PatternStore.js";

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

function episode(id: string, patternId: string | null, timestamp: number): Episode {
  return {
    id,
    timestamp,
    modality: "vision",
    observation: { id: `obs-${id}`, modality: "vision", features: [0.1], timestamp, source: "test" },
    patternId,
    attention: null,
    prediction: null,
    learning: null,
    source: "test",
    metadata: {},
  };
}

function recordAt(em: EpisodicMemory, obsId: string, patternId: string, timestamp: number): Episode {
  return em.record({
    observation: { id: obsId, modality: "vision", timestamp, features: [0.1], source: "test" },
    patternId,
    attention: null,
    prediction: null,
    learning: null,
    source: "test",
  });
}

function makeBundle(overrides: Partial<EvidenceBundle> = {}): EvidenceBundle {
  const episodes = overrides.episodes ?? [];
  const patterns = overrides.patterns ?? [];
  const generated: EvidenceReference[] = [
    ...episodes.map((e) => ref("episodic", e.id)),
    ...patterns.map((p) => ref("pattern", p.id)),
  ];
  const seen = new Set<string>();
  const references: EvidenceReference[] = [];
  for (const r of [...(overrides.references ?? []), ...generated]) {
    const key = `${r.source}:${r.sourceId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    references.push(r);
  }
  if (overrides.currentEpisode) {
    const key = `episodic:${overrides.currentEpisode.id}`;
    if (!seen.has(key)) references.push(ref("episodic", overrides.currentEpisode.id));
  }
  return {
    retrievalId: "bundle-orig",
    retrievedAt: 1000,
    goal: null,
    currentEpisode: null,
    semanticKnowledge: [],
    concepts: [],
    consolidatedMemories: [],
    workingMemoryEntries: [],
    sourceStatus: [],
    limitations: [],
    limits: { ...DEFAULT_EVIDENCE_LIMITS },
    ...overrides,
    episodes,
    patterns,
    references,
  };
}

function fakeReasoning(bundleId = "bundle-orig", id = "rr-1"): ReasoningResult {
  return {
    id,
    operation: "project_sequence",
    timestamp: 1100,
    bundleRetrievalId: bundleId,
    inputReferences: [ref("episodic", "ep-orig")],
    conclusions: [],
    limitations: [],
    metadata: {},
  };
}

function fakeDecision(
  id = "dec-1",
  createdAt = 1500,
  bundleRetrievalId = "bundle-orig",
  overrides: { eligible?: boolean; disposition?: EvaluatedCandidate["disposition"]; type?: CandidateAction["type"] } = {},
): DecisionResult {
  const candidate = {
    id: `cand-${id}`,
    type: overrides.type ?? "focus_attention",
    goalId: null,
    evidenceRefs: [ref("episodic", "ep-orig")],
    reasoningResultIds: ["rr-1"],
    conclusionIds: [],
    reason: "test",
    limitations: [],
    metadata: {},
  } as unknown as CandidateAction;
  const evaluated: EvaluatedCandidate = {
    candidate,
    decisionKey: `key-${id}`,
    factors: {
      goalRelevance: 0, evidenceSupport: 0.6, reasoningStrength: 0.9,
      uncertaintyValue: 0.1, contradictionPenalty: 0, cognitiveCost: 0.05,
      score: 0.9, notes: [],
    },
    eligible: overrides.eligible ?? true,
    disposition: overrides.disposition ?? "selected",
    dispositionReason: "test",
  };
  return {
    id,
    createdAt,
    goalId: null,
    bundleRetrievalId,
    reasoningResultIds: ["rr-1"],
    candidates: [evaluated],
    selectedCandidate: candidate,
    selectedDecisionKey: `key-${id}`,
    deferredCandidates: [],
    evidenceRefs: candidate.evidenceRefs,
    explanation: "test",
    limitations: [],
    config: { ...DEFAULT_DECISION_CONFIG },
    metadata: {},
  };
}

function fakeRegistration(
  decision: DecisionResult,
  overrides: Partial<PendingDecisionRegistration> = {},
): PendingDecisionRegistration {
  return {
    decision,
    reasoningResults: [fakeReasoning(decision.bundleRetrievalId)],
    originalBundle: makeBundle({
      retrievalId: decision.bundleRetrievalId,
      episodes: [episode("ep-orig", "pPrev", 1000)],
      patterns: [pattern("pPrev"), pattern("pNext")],
    }),
    registeredAt: decision.createdAt,
    ...overrides,
  };
}

// Real DecisionSystem prediction fixture: pPrev -> pNext, decided at 1500.
function makePredictionFixture(now = 1500, bundleId = "bundle-orig", origId = "ep-orig", rrId = "rr-pred") {
  const originalEpisode = episode(origId, "pPrev", 1000);
  const originalBundle = makeBundle({
    retrievalId: bundleId,
    episodes: [originalEpisode],
    currentEpisode: originalEpisode,
    patterns: [pattern("pPrev"), pattern("pNext")],
  });
  const prediction: PredictionConclusion = {
    id: "pred-1",
    kind: "prediction",
    statement: "prediction (not an observed fact)",
    evidenceRefs: [ref("episodic", origId), ref("pattern", "pNext")],
    details: {
      previousPatternId: "pPrev",
      previousPatternId2: null,
      predictedPatternId: "pNext",
      predictedProbability: 0.9,
      totalOccurrences: 10,
      candidates: [{ patternId: "pNext", occurrences: 9 }],
      contextLength: 1,
      isObservedFact: false,
    },
  };
  const reasoningResult: ReasoningResult = {
    id: rrId,
    operation: "project_sequence",
    timestamp: 1100,
    bundleRetrievalId: bundleId,
    inputReferences: prediction.evidenceRefs,
    conclusions: [prediction],
    limitations: [],
    metadata: {},
  };
  const decision = new DecisionSystem({ now: () => now }).decide({
    bundle: originalBundle,
    reasoningResults: [reasoningResult],
    config: { minSelectionUtility: 0.1 },
  });
  expect(decision.selectedCandidate.type).toBe("focus_attention");
  return { decision, reasoningResult, reasoningResults: [reasoningResult], originalBundle, prediction };
}

interface EvaluatedEventPayload {
  decisionId: string;
  candidateId: string;
  candidateType: string;
  feedbackId: string;
  category: string;
  status: string;
  reason: string | null;
  continuity: string;
  waitCount: number;
  laterEpisodeIds: string[];
}

function makeLifecycleHarness(
  storeConfig: ConstructorParameters<typeof PendingDecisionStore>[0] = {},
  deps: {
    temporalAdapter?: ConstructorParameters<typeof PendingDecisionLifecycle>[0]["temporalAdapter"];
    outcomeEvaluator?: ConstructorParameters<typeof PendingDecisionLifecycle>[0]["outcomeEvaluator"];
  } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "arcon-pending-"));
  const em = new EpisodicMemory({ databasePath: join(dir, "episodes.db") });
  const store = new PendingDecisionStore(storeConfig);
  const events = new EventBus();
  const evaluatedEvents: EvaluatedEventPayload[] = [];
  events.subscribe<EvaluatedEventPayload>("DECISION_EVALUATED", (e) => {
    evaluatedEvents.push(e.payload);
  });
  const temporalAdapter = deps.temporalAdapter ?? new TemporalEvidenceAdapter(em);
  const outcomeEvaluator = deps.outcomeEvaluator ?? new OutcomeEvaluator({ now: () => 9000 });
  const lifecycle = new PendingDecisionLifecycle({
    store,
    temporalAdapter,
    outcomeEvaluator,
    events,
  });
  return {
    dir,
    em,
    store,
    temporalAdapter,
    outcomeEvaluator,
    lifecycle,
    evaluatedEvents,
    close() {
      try {
        em.close();
      } catch {
        // Already closed.
      }
      removeDir(dir);
    },
  };
}

function registerPrediction(h: ReturnType<typeof makeLifecycleHarness>, fixture = makePredictionFixture()) {
  return h.lifecycle.registerDecision({
    decision: fixture.decision,
    reasoningResults: fixture.reasoningResults,
    originalBundle: fixture.originalBundle,
    registeredAt: fixture.decision.createdAt,
  });
}

describe("PendingDecisionStore", () => {
  it("preserves decision, selected candidate, reasoning results and original bundle", () => {
    const store = new PendingDecisionStore();
    const decision = fakeDecision();
    const result = store.register(fakeRegistration(decision));
    expect(result.status).toBe("registered");
    const record = store.get(decision.id)!;
    expect(record.decisionId).toBe(decision.id);
    expect(record.decision.id).toBe(decision.id);
    expect(record.selectedCandidate.id).toBe(decision.selectedCandidate.id);
    expect(record.selectedCandidate.type).toBe("focus_attention");
    expect(record.reasoningResults.map((r) => r.id)).toEqual(["rr-1"]);
    expect(record.originalBundle.retrievalId).toBe("bundle-orig");
    expect(record.originalBundle.episodes.map((e) => e.id)).toEqual(["ep-orig"]);
    expect(record.cutoff).toBe(1500);
    expect(record.waitCount).toBe(0);
    expect(record.status).toBe("pending");
  });

  it("snapshots inputs and returns copies so caller mutation cannot rewrite history", () => {
    const store = new PendingDecisionStore();
    const decision = fakeDecision();
    const bundle = makeBundle({
      episodes: [episode("ep-orig", "pPrev", 1000)],
      patterns: [pattern("pPrev")],
    });
    const reasoning = fakeReasoning();
    store.register({ decision, reasoningResults: [reasoning], originalBundle: bundle, registeredAt: 1500 });

    (decision.selectedCandidate as { id: string }).id = "hacked";
    decision.createdAt = 9999;
    bundle.episodes[0]!.patternId = "hacked";
    reasoning.conclusions.push({
      id: "c-hacked", kind: "contradiction", statement: "x", evidenceRefs: [], details: {}, limitations: [],
    } as never);

    const stored = store.get("dec-1")!;
    expect(stored.selectedCandidate.id).toBe("cand-dec-1");
    expect(stored.cutoff).toBe(1500);
    expect(stored.originalBundle.episodes[0]!.patternId).toBe("pPrev");
    expect(stored.reasoningResults[0]!.conclusions).toHaveLength(0);

    stored.decision.id = "hacked-2";
    stored.processedEpisodeIds.push("hacked-ep");
    const again = store.get("dec-1")!;
    expect(again.decision.id).toBe("dec-1");
    expect(again.processedEpisodeIds).toEqual([]);
    expect(store.has("dec-1")).toBe(true);
    expect(store.has("hacked-2")).toBe(false);
  });

  it("duplicate registration is idempotent and does not reset wait state", () => {
    const store = new PendingDecisionStore();
    const decision = fakeDecision();
    expect(store.register(fakeRegistration(decision)).status).toBe("registered");
    store.recordProcessedEpisodes(decision.id, ["ep-later-1"]);
    const dup = store.register(fakeRegistration(fakeDecision()));
    expect(dup.status).toBe("duplicate");
    expect(store.size).toBe(1);
    expect(store.get(decision.id)!.waitCount).toBe(1);
    expect(store.get(decision.id)!.processedEpisodeIds).toEqual(["ep-later-1"]);
  });

  it("same id with conflicting content is rejected and the original is preserved", () => {
    const store = new PendingDecisionStore();
    store.register(fakeRegistration(fakeDecision("dec-1", 1500)));
    const conflict = store.register(fakeRegistration(fakeDecision("dec-1", 1600)));
    expect(conflict.status).toBe("rejected");
    expect(conflict.reason).toBe("identity_conflict");
    expect(store.size).toBe(1);
    expect(store.get("dec-1")!.cutoff).toBe(1500);
  });

  it("a no-decision result is not registered", () => {
    const store = new PendingDecisionStore();
    const broken = fakeDecision();
    (broken as { selectedCandidate: unknown }).selectedCandidate = undefined;
    const result = store.register(fakeRegistration(broken));
    expect(result.status).toBe("rejected");
    expect(result.reason).toBe("invalid_decision");
    expect(store.size).toBe(0);
    expect(store.register(null as never).status).toBe("rejected");
  });

  it("rejected alternatives are not registered as selected decisions", () => {
    const store = new PendingDecisionStore();
    const decision = fakeDecision("dec-1", 1500, "bundle-orig", { disposition: "deferred" });
    const result = store.register(fakeRegistration(decision));
    expect(result.status).toBe("rejected");
    expect(result.reason).toBe("invalid_decision");
    expect(store.size).toBe(0);
  });

  it("ineligible candidates are not registered", () => {
    const store = new PendingDecisionStore();
    const decision = fakeDecision("dec-1", 1500, "bundle-orig", { eligible: false });
    const result = store.register(fakeRegistration(decision));
    expect(result.status).toBe("rejected");
    expect(result.reason).toBe("not_eligible");
    expect(store.size).toBe(0);
  });

  it("await_evidence follows the actual eligibility flag in both directions", () => {
    // Real DecisionSystem: await_evidence fallback is disposition=selected
    // but eligible=false, so it must not be registered.
    const emptyBundle = makeBundle({
      episodes: [episode("ep-x", "pA", 100)],
      patterns: [pattern("pA")],
    });
    const awaitDecision = new DecisionSystem({ now: () => 500 }).decide({
      bundle: emptyBundle,
      reasoningResults: [],
    });
    expect(awaitDecision.selectedCandidate.type).toBe("await_evidence");
    const evaluated = awaitDecision.candidates.find((c) => c.candidate.id === awaitDecision.selectedCandidate.id)!;
    expect(evaluated.eligible).toBe(false);
    const store = new PendingDecisionStore();
    const rejected = store.register({
      decision: awaitDecision,
      reasoningResults: [],
      originalBundle: emptyBundle,
      registeredAt: 500,
    });
    expect(rejected.status).toBe("rejected");
    expect(rejected.reason).toBe("not_eligible");

    // Driven by the flag, not the type name: an eligible await_evidence
    // selection (not producible by current DecisionSystem) would register.
    const fakeAwait = fakeDecision("dec-await", 1500, "bundle-orig", { type: "await_evidence" });
    expect(store.register(fakeRegistration(fakeAwait)).status).toBe("registered");
  });

  it("default capacity is 20 and overflow is rejected without eviction", () => {
    expect(DEFAULT_PENDING_DECISION_CONFIG).toMatchObject({
      maxPendingDecisions: 20,
      maxWaitObservations: 50,
      evidenceWindow: 100,
    });
    const store = new PendingDecisionStore();
    for (let i = 0; i < 20; i++) {
      expect(store.register(fakeRegistration(fakeDecision(`dec-${i}`, 1500 + i))).status).toBe("registered");
    }
    expect(store.size).toBe(20);
    const overflow = store.register(fakeRegistration(fakeDecision("dec-overflow", 1600)));
    expect(overflow.status).toBe("rejected");
    expect(overflow.reason).toBe("capacity_limit");
    expect(store.size).toBe(20);
    expect(store.has("dec-0")).toBe(true);
    expect(store.has("dec-19")).toBe(true);
    expect(store.has("dec-overflow")).toBe(false);
  });

  it("invalid configuration cannot disable boundedness", () => {
    const badConfigs: ConstructorParameters<typeof PendingDecisionStore>[0][] = [
      { maxPendingDecisions: 0 },
      { maxPendingDecisions: -1 },
      { maxPendingDecisions: 1.5 },
      { maxPendingDecisions: NaN },
      { maxWaitObservations: 0 },
      { evidenceWindow: 0 },
      { evidenceWindow: Infinity },
      { evidenceWindow: 10, maxWaitObservations: 50 },
      { terminalRecordLimit: 0 },
    ];
    for (const bad of badConfigs) {
      expect(() => new PendingDecisionStore(bad)).toThrow();
    }
    expect(new PendingDecisionStore().getConfig()).toEqual({ ...DEFAULT_PENDING_DECISION_CONFIG });
  });

  it("terminal tombstones are bounded with deterministic FIFO eviction", () => {
    const store = new PendingDecisionStore({ terminalRecordLimit: 2 });
    for (const id of ["dec-a", "dec-b", "dec-c"]) {
      store.register(fakeRegistration(fakeDecision(id)));
      expect(store.markTerminal(id)).toBe(true);
    }
    expect(store.isTerminal("dec-a")).toBe(false);
    expect(store.isTerminal("dec-b")).toBe(true);
    expect(store.isTerminal("dec-c")).toBe(true);
    expect(store.size).toBe(0);
  });

  it("processed-episode batches larger than the evidence window are rejected before mutating", () => {
    const store = new PendingDecisionStore({ maxWaitObservations: 2, evidenceWindow: 2 });
    store.register(fakeRegistration(fakeDecision()));
    expect(() => store.recordProcessedEpisodes("dec-1", ["a", "b", "c"])).toThrow();
    expect(store.get("dec-1")!.waitCount).toBe(0);
    expect(store.recordProcessedEpisodes("dec-1", ["b", "a"])).toBe(2);
    expect(store.recordProcessedEpisodes("dec-1", ["a"])).toBe(2);
  });
});

describe("PendingDecisionLifecycle (real temporal adapter + evaluator)", () => {
  it("source, pre-decision and exactly-at-cutoff episodes never reach the evaluator", () => {
    const h = makeLifecycleHarness();
    try {
      const fixture = makePredictionFixture();
      expect(registerPrediction(h, fixture).status).toBe("registered");
      recordAt(h.em, "obs-source", "pNext", 1000);
      recordAt(h.em, "obs-before", "pPrev", 1499);
      recordAt(h.em, "obs-at", "pNext", 1500);
      const evaluateSpy = vi.spyOn(h.outcomeEvaluator, "evaluate");
      const outcomes = h.lifecycle.processPendingDecisions({ now: 2200 });
      expect(evaluateSpy).not.toHaveBeenCalled();
      expect(outcomes).toHaveLength(1);
      expect(outcomes[0]).toMatchObject({ status: "retained", reason: "no_new_later_evidence", waitCount: 0 });
      expect(h.store.get(fixture.decision.id)!.waitCount).toBe(0);
      expect(h.evaluatedEvents).toHaveLength(0);
    } finally {
      h.close();
    }
  });

  it("only strictly later temporal episodes are passed to OutcomeEvaluator", () => {
    const h = makeLifecycleHarness();
    try {
      const fixture = makePredictionFixture();
      registerPrediction(h, fixture);
      recordAt(h.em, "obs-at", "pNext", 1500);
      const later1 = recordAt(h.em, "obs-later-prev", "pPrev", 2000);
      const later2 = recordAt(h.em, "obs-later-next", "pNext", 2100);
      const evaluateSpy = vi.spyOn(h.outcomeEvaluator, "evaluate");
      const outcomes = h.lifecycle.processPendingDecisions({ now: 2200 });
      expect(evaluateSpy).toHaveBeenCalledTimes(1);
      const input = evaluateSpy.mock.calls[0]![0];
      expect(input.subsequentBundle.episodes.map((e) => e.id)).toEqual([later1.id, later2.id]);
      expect(input.subsequentBundle.episodes.every((e) => e.timestamp > 1500)).toBe(true);
      expect(outcomes[0]).toMatchObject({ status: "terminal", category: "success" });
      expect(h.evaluatedEvents).toHaveLength(1);
      expect(h.evaluatedEvents[0]).toMatchObject({
        decisionId: fixture.decision.id,
        category: "success",
        status: "terminal",
      });
    } finally {
      h.close();
    }
  });

  it("progresses across observations: inconclusive retains, then a matching follower terminates", () => {
    const h = makeLifecycleHarness();
    try {
      const fixture = makePredictionFixture();
      registerPrediction(h, fixture);
      recordAt(h.em, "obs-later-prev", "pPrev", 2000);
      const first = h.lifecycle.processPendingDecisions({ now: 2000 });
      expect(first[0]).toMatchObject({ status: "retained", category: "inconclusive", waitCount: 1 });
      expect(h.store.get(fixture.decision.id)).not.toBeNull();
      expect(h.evaluatedEvents).toHaveLength(0);

      recordAt(h.em, "obs-later-next", "pNext", 2100);
      const second = h.lifecycle.processPendingDecisions({ now: 2100 });
      expect(second[0]).toMatchObject({ status: "terminal", category: "success", waitCount: 2 });
      expect(h.store.get(fixture.decision.id)).toBeNull();
      expect(h.evaluatedEvents).toHaveLength(1);
    } finally {
      h.close();
    }
  });

  it("terminal partial_success (mixed followers) removes the entry exactly once", () => {
    const h = makeLifecycleHarness();
    try {
      const fixture = makePredictionFixture();
      registerPrediction(h, fixture);
      recordAt(h.em, "obs-1", "pPrev", 2000);
      recordAt(h.em, "obs-2", "pNext", 2100);
      recordAt(h.em, "obs-3", "pPrev", 2200);
      recordAt(h.em, "obs-4", "pOther", 2300);
      const outcomes = h.lifecycle.processPendingDecisions({ now: 2300 });
      expect(outcomes[0]).toMatchObject({ status: "terminal", category: "partial_success" });
      expect(h.store.size).toBe(0);
      expect(h.evaluatedEvents).toHaveLength(1);
      expect(h.evaluatedEvents[0]!.category).toBe("partial_success");
    } finally {
      h.close();
    }
  });

  it("terminal failure (contradicted follower, contiguous) removes the entry exactly once", () => {
    const h = makeLifecycleHarness();
    try {
      const fixture = makePredictionFixture();
      registerPrediction(h, fixture);
      recordAt(h.em, "obs-1", "pPrev", 2000);
      recordAt(h.em, "obs-2", "pOther", 2100);
      const outcomes = h.lifecycle.processPendingDecisions({ now: 2100 });
      expect(outcomes[0]).toMatchObject({ status: "terminal", category: "failure" });
      expect(h.store.size).toBe(0);
      expect(h.evaluatedEvents[0]).toMatchObject({ category: "failure", status: "terminal" });
    } finally {
      h.close();
    }
  });

  it("unrelated later episodes alone stay inconclusive and never become success/failure", () => {
    const h = makeLifecycleHarness();
    try {
      const fixture = makePredictionFixture();
      registerPrediction(h, fixture);
      recordAt(h.em, "obs-1", "pOther", 2000);
      recordAt(h.em, "obs-2", "pOther", 2100);
      const outcomes = h.lifecycle.processPendingDecisions({ now: 2100 });
      expect(outcomes[0]).toMatchObject({
        status: "retained",
        category: "inconclusive",
        reason: "insufficient_evidence",
        waitCount: 2,
      });
      expect(h.store.size).toBe(1);
      expect(h.evaluatedEvents).toHaveLength(0);
      const record = h.store.get(fixture.decision.id)!;
      expect(record.lastOutcomeCategory).toBe("inconclusive");
      expect(record.lastReason).toBe("insufficient_evidence");
    } finally {
      h.close();
    }
  });

  it("duplicate processing with unchanged storage does not re-evaluate or double-count", () => {
    const h = makeLifecycleHarness();
    try {
      const fixture = makePredictionFixture();
      registerPrediction(h, fixture);
      recordAt(h.em, "obs-1", "pPrev", 2000);
      const evaluateSpy = vi.spyOn(h.outcomeEvaluator, "evaluate");
      const first = h.lifecycle.processPendingDecisions({ now: 2000 });
      expect(first[0]).toMatchObject({ status: "retained", waitCount: 1, newEpisodeCount: 1 });
      const second = h.lifecycle.processPendingDecisions({ now: 2000 });
      expect(second[0]).toMatchObject({ status: "retained", reason: "no_new_later_evidence", waitCount: 1, newEpisodeCount: 0 });
      expect(evaluateSpy).toHaveBeenCalledTimes(1);
      expect(h.store.get(fixture.decision.id)!.processedEpisodeIds).toHaveLength(1);
    } finally {
      h.close();
    }
  });

  it("terminal feedback is published at most once and the decision cannot be re-registered", () => {
    const h = makeLifecycleHarness();
    try {
      const fixture = makePredictionFixture();
      registerPrediction(h, fixture);
      recordAt(h.em, "obs-1", "pPrev", 2000);
      recordAt(h.em, "obs-2", "pNext", 2100);
      h.lifecycle.processPendingDecisions({ now: 2100 });
      expect(h.evaluatedEvents).toHaveLength(1);
      expect(h.lifecycle.processPendingDecisions({ now: 2200 })).toEqual([]);
      expect(h.evaluatedEvents).toHaveLength(1);
      const again = h.lifecycle.registerDecision({
        decision: fixture.decision,
        reasoningResults: fixture.reasoningResults,
        originalBundle: fixture.originalBundle,
        registeredAt: 1500,
      });
      expect(again.status).toBe("rejected");
      expect(again.reason).toBe("already_terminal");
      expect(h.store.size).toBe(0);
    } finally {
      h.close();
    }
  });

  it("requests the default 100-episode evidence window from the temporal adapter", () => {
    const h = makeLifecycleHarness();
    try {
      const fixture = makePredictionFixture();
      registerPrediction(h, fixture);
      const temporalSpy = vi.spyOn(h.temporalAdapter, "retrieveAfterDecision");
      h.lifecycle.processPendingDecisions({ now: 2200 });
      expect(temporalSpy).toHaveBeenCalledTimes(1);
      expect(temporalSpy.mock.calls[0]![1]).toMatchObject({ limit: 100 });
    } finally {
      h.close();
    }
  });

  it("50th valid later observation is evaluated before inconclusive expiry", () => {
    const h = makeLifecycleHarness();
    try {
      const fixture = makePredictionFixture();
      registerPrediction(h, fixture);
      for (let i = 0; i < 49; i++) {
        recordAt(h.em, `obs-other-${i}`, "pOther", 2000 + i * 100);
      }
      const evaluateSpy = vi.spyOn(h.outcomeEvaluator, "evaluate");
      const at49 = h.lifecycle.processPendingDecisions({ now: 7000 });
      expect(at49[0]).toMatchObject({ status: "retained", category: "inconclusive", waitCount: 49 });
      expect(h.evaluatedEvents).toHaveLength(0);
      const callsAt49 = evaluateSpy.mock.calls.length;

      recordAt(h.em, "obs-other-49", "pOther", 7100);
      const at50 = h.lifecycle.processPendingDecisions({ now: 7100 });
      expect(evaluateSpy.mock.calls.length).toBe(callsAt49 + 1);
      expect(at50[0]).toMatchObject({
        status: "expired",
        category: "inconclusive",
        reason: "observation_limit_reached",
        waitCount: 50,
      });
      expect(h.store.get(fixture.decision.id)).toBeNull();
      expect(h.store.isTerminal(fixture.decision.id)).toBe(true);
      expect(h.evaluatedEvents).toHaveLength(1);
      expect(h.evaluatedEvents[0]).toMatchObject({
        decisionId: fixture.decision.id,
        category: "inconclusive",
        status: "expired",
        reason: "observation_limit_reached",
        waitCount: 50,
      });

      // No duplicate expiry/feedback on repeat delivery.
      expect(h.lifecycle.processPendingDecisions({ now: 7200 })).toEqual([]);
      expect(h.evaluatedEvents).toHaveLength(1);
    } finally {
      h.close();
    }
  });

  it("capacity rejection through the lifecycle preserves the existing pending decision", () => {
    const h = makeLifecycleHarness({ maxPendingDecisions: 1 });
    try {
      const first = makePredictionFixture(1500, "bundle-orig", "ep-orig", "rr-pred");
      const second = makePredictionFixture(1600, "bundle-orig-2", "ep-orig-2", "rr-pred-2");
      expect(registerPrediction(h, first).status).toBe("registered");
      const rejected = h.lifecycle.registerDecision({
        decision: second.decision,
        reasoningResults: second.reasoningResults,
        originalBundle: second.originalBundle,
        registeredAt: second.decision.createdAt,
      });
      expect(rejected).toMatchObject({ status: "rejected", reason: "capacity_limit" });
      expect(h.store.size).toBe(1);
      expect(h.store.has(first.decision.id)).toBe(true);
      expect(h.store.get(first.decision.id)!.waitCount).toBe(0);
    } finally {
      h.close();
    }
  });

  it("each pending decision is bound to its own decision context", () => {
    const h = makeLifecycleHarness();
    try {
      const first = makePredictionFixture(1500, "bundle-orig", "ep-orig", "rr-pred");
      const second = makePredictionFixture(1600, "bundle-orig-2", "ep-orig-2", "rr-pred-2");
      registerPrediction(h, first);
      registerPrediction(h, second);
      recordAt(h.em, "obs-prev", "pPrev", 2000);
      recordAt(h.em, "obs-next", "pNext", 2100);
      const outcomes = h.lifecycle.processPendingDecisions({ now: 2100 });
      expect(outcomes).toHaveLength(2);
      expect(outcomes.every((o) => o.status === "terminal" && o.category === "success")).toBe(true);
      expect(h.evaluatedEvents.map((e) => e.decisionId).sort()).toEqual(
        [first.decision.id, second.decision.id].sort(),
      );
      expect(h.store.size).toBe(0);
    } finally {
      h.close();
    }
  });

  it("filtered or malformed temporal evidence cannot produce a conclusive outcome", () => {
    const laterEpisodes = [episode("ep1", "pPrev", 2000), episode("ep2", "pNext", 2100)];
    const stubTemporal = (continuity: "filtered" | "unknown", malformed: number) => ({
      retrieveAfterDecision: (): TemporalEvidenceResult => ({
        episodes: laterEpisodes.map((e) => structuredClone(e)),
        cutoff: 1500,
        timestampDomain: TEMPORAL_EVIDENCE_TIMESTAMP_DOMAIN,
        continuity,
        limit: 100,
        limitReached: continuity === "filtered",
        diagnostics: {
          duplicateEpisodeIds: [],
          invalidTimestampEpisodeIds: [],
          excludedAtOrBeforeCutoffEpisodeIds: [],
          invalidEpisodeCount: 0,
          malformedDroppedCount: malformed,
          scannedRowCount: laterEpisodes.length,
        },
        limitations: ["stub"],
      }),
    });

    for (const [continuity, malformed, expectedReason] of [
      ["filtered", 0, "filtered_history"],
      ["unknown", 2, "malformed_evidence"],
    ] as const) {
      const h = makeLifecycleHarness({}, { temporalAdapter: stubTemporal(continuity, malformed) });
      try {
        const fixture = makePredictionFixture();
        registerPrediction(h, fixture);
        const outcomes = h.lifecycle.processPendingDecisions({ now: 2200 });
        expect(outcomes[0]).toMatchObject({ status: "retained", category: "inconclusive", reason: expectedReason });
        expect(h.store.size).toBe(1);
        expect(h.evaluatedEvents).toHaveLength(0);
      } finally {
        h.close();
      }
    }
  });

  it("temporal adapter failure isolates to that decision and preserves its state", () => {
    const failing = {
      retrieveAfterDecision: () => {
        throw new Error("temporal boom");
      },
    };
    const h = makeLifecycleHarness({}, { temporalAdapter: failing });
    try {
      const fixture = makePredictionFixture();
      registerPrediction(h, fixture);
      const outcomes = h.lifecycle.processPendingDecisions({ now: 2200 });
      expect(outcomes[0]).toMatchObject({ status: "failed", reason: "evaluation_failed", waitCount: 0 });
      expect(outcomes[0]!.error).toContain("temporal boom");
      const record = h.store.get(fixture.decision.id)!;
      expect(record.waitCount).toBe(0);
      expect(record.processedEpisodeIds).toEqual([]);
      expect(h.evaluatedEvents).toHaveLength(0);
    } finally {
      h.close();
    }
  });

  it("evaluator failure preserves the record unmarked and a retry succeeds", () => {
    const real = new OutcomeEvaluator({ now: () => 9000 });
    let fail = true;
    const flaky = {
      evaluate: (input: Parameters<OutcomeEvaluator["evaluate"]>[0]) => {
        if (fail) throw new Error("evaluator boom");
        return real.evaluate(input);
      },
    };
    const h = makeLifecycleHarness({}, { outcomeEvaluator: flaky });
    try {
      const fixture = makePredictionFixture();
      registerPrediction(h, fixture);
      recordAt(h.em, "obs-1", "pPrev", 2000);
      const failed = h.lifecycle.processPendingDecisions({ now: 2000 });
      expect(failed[0]).toMatchObject({ status: "failed", waitCount: 0 });
      expect(h.store.get(fixture.decision.id)!.processedEpisodeIds).toEqual([]);

      fail = false;
      const retried = h.lifecycle.processPendingDecisions({ now: 2000 });
      expect(retried[0]).toMatchObject({ status: "retained", category: "inconclusive", waitCount: 1 });
      expect(h.store.get(fixture.decision.id)!.waitCount).toBe(1);
    } finally {
      h.close();
    }
  });

  it("one decision's failure does not corrupt an unrelated pending decision", () => {
    const h = makeLifecycleHarness();
    try {
      const first = makePredictionFixture(1500, "bundle-orig", "ep-orig", "rr-pred");
      const second = makePredictionFixture(1600, "bundle-orig-2", "ep-orig-2", "rr-pred-2");
      registerPrediction(h, first);
      registerPrediction(h, second);
      recordAt(h.em, "obs-prev", "pPrev", 2000);
      recordAt(h.em, "obs-next", "pNext", 2100);

      const realAdapter = new TemporalEvidenceAdapter(h.em);
      const selective = {
        retrieveAfterDecision: (decision: { id: string; createdAt: number }, options?: { limit?: number }) => {
          if (decision.id === first.decision.id) throw new Error("first fails");
          return realAdapter.retrieveAfterDecision(decision, options);
        },
      };
      const lifecycle2 = new PendingDecisionLifecycle({
        store: h.store,
        temporalAdapter: selective,
        outcomeEvaluator: new OutcomeEvaluator({ now: () => 9000 }),
        events: { publish: (e) => h.evaluatedEvents.push(e.payload as EvaluatedEventPayload) },
      });
      const outcomes = lifecycle2.processPendingDecisions({ now: 2100 });
      const byId = new Map(outcomes.map((o) => [o.decisionId, o]));
      expect(byId.get(first.decision.id)).toMatchObject({ status: "failed", waitCount: 0 });
      expect(byId.get(second.decision.id)).toMatchObject({ status: "terminal", category: "success" });
      expect(h.store.get(first.decision.id)).not.toBeNull();
      expect(h.store.get(first.decision.id)!.processedEpisodeIds).toEqual([]);
      expect(h.evaluatedEvents).toHaveLength(1);
      expect(h.evaluatedEvents[0]!.decisionId).toBe(second.decision.id);
    } finally {
      h.close();
    }
  });
});

describe("CognitiveRuntimeAdapter pending lifecycle wiring", () => {
  function knowledge(id: string, supportingEpisodeIds: string[]): SemanticKnowledge {
    return {
      id, subject: "pA", predicate: "followed_by", object: "pB",
      createdAt: 100, updatedAt: 200, supportingEpisodeIds, contradictingEpisodeIds: [],
      evidenceCount: supportingEpisodeIds.length, confidence: 0.5, source: "test", status: "candidate",
    };
  }

  function strongBundle(current: Episode): EvidenceBundle {
    const patterns = [pattern("pA"), pattern("pB")];
    return {
      retrievalId: "bundle-strong", retrievedAt: 1000, goal: null, currentEpisode: current,
      episodes: [current],
      semanticKnowledge: [knowledge("k1", ["ep-a", "ep-b"]), knowledge("k2", ["ep-c", "ep-d"])],
      patterns,
      concepts: [], consolidatedMemories: [], workingMemoryEntries: [],
      references: [
        ref("episodic", current.id), ref("semantic", "k1"), ref("semantic", "k2"),
        ref("pattern", "pA"), ref("pattern", "pB"),
      ],
      sourceStatus: [], limitations: [], limits: { ...DEFAULT_EVIDENCE_LIMITS },
    };
  }

  function makeWiredAdapter(lifecycle?: PendingDecisionLifecycleLike) {
    const workingMemory = new WorkingMemory();
    const events = new EventBus();
    const decisionMade: unknown[] = [];
    events.subscribe("DECISION_MADE", (e) => decisionMade.push(e.payload));
    const current = episode("ep-current", "pA", 5000);
    const bundle = strongBundle(current);
    const retrieve = vi.fn(() => bundle);
    const deps: ConstructorParameters<typeof CognitiveRuntimeAdapter>[0] = {
      retriever: { retrieve },
      reasoningEngine: new ReasoningEngine({}),
      workingMemory,
      events,
    };
    if (lifecycle) deps.pendingDecisionLifecycle = lifecycle;
    const adapter = new CognitiveRuntimeAdapter(deps);
    return { adapter, workingMemory, decisionMade, current, bundle, retrieve };
  }

  it("processes pending decisions before retrieval and registers after decision generation", () => {
    const order: string[] = [];
    const lifecycle: PendingDecisionLifecycleLike = {
      processPendingDecisions: vi.fn(() => {
        order.push("process");
        return [];
      }),
      registerDecision: vi.fn((args) => {
        order.push("register");
        return { status: "registered" as const, reason: null, message: "ok", decisionId: args.decision.id };
      }),
    };
    const { adapter, current, retrieve } = makeWiredAdapter(lifecycle);
    retrieve.mockImplementation(() => {
      order.push("retrieve");
      return strongBundle(current);
    });

    const result = adapter.onObservation({ observation: current.observation, episode: current });

    expect(result.status).toBe("decision");
    expect(order).toEqual(["process", "retrieve", "register"]);
    expect(result.pendingOutcomes).toEqual([]);
    expect(result.pendingRegistration).toMatchObject({ status: "registered", decisionId: result.decision!.id });
    const registerMock = lifecycle.registerDecision as ReturnType<typeof vi.fn>;
    expect(registerMock.mock.calls[0]![0]).toMatchObject({
      originalBundle: { retrievalId: "bundle-strong" },
      reasoningResults: expect.any(Array),
    });
    expect(registerMock.mock.calls[0]![0].decision.id).toBe(result.decision!.id);
  });

  it("pending processing failure is isolated and preserves M14c-A marker/event behavior", () => {
    const lifecycle: PendingDecisionLifecycleLike = {
      processPendingDecisions: () => {
        throw new Error("pending process boom");
      },
      registerDecision: (args) => ({
        status: "registered", reason: null, message: "ok", decisionId: args.decision.id,
      }),
    };
    const { adapter, workingMemory, decisionMade, current } = makeWiredAdapter(lifecycle);
    const result = adapter.onObservation({ observation: current.observation, episode: current });
    expect(result.status).toBe("decision");
    expect(result.candidateType).toBe("focus_attention");
    expect(workingMemory.getByType("cognitive_result")).toHaveLength(1);
    expect(decisionMade).toHaveLength(1);
    expect(result.limitations.join(" ")).toContain("Pending decision processing failed");
  });

  it("registration failure is isolated and preserves the normal decision result", () => {
    const lifecycle: PendingDecisionLifecycleLike = {
      processPendingDecisions: () => [],
      registerDecision: () => {
        throw new Error("register boom");
      },
    };
    const { adapter, workingMemory, decisionMade, current } = makeWiredAdapter(lifecycle);
    const result = adapter.onObservation({ observation: current.observation, episode: current });
    expect(result.status).toBe("decision");
    expect(result.pendingRegistration).toBeNull();
    expect(workingMemory.getByType("cognitive_result")).toHaveLength(1);
    expect(decisionMade).toHaveLength(1);
    expect(result.limitations.join(" ")).toContain("Pending decision registration failed");
  });

  it("without a lifecycle dependency the result carries empty pending fields", () => {
    const { adapter, current } = makeWiredAdapter();
    const result = adapter.onObservation({ observation: current.observation, episode: current });
    expect(result.status).toBe("decision");
    expect(result.pendingOutcomes).toEqual([]);
    expect(result.pendingRegistration).toBeNull();
  });

  it("duplicate episode invocation does not process pending decisions twice", () => {
    const process = vi.fn(() => []);
    const lifecycle: PendingDecisionLifecycleLike = {
      processPendingDecisions: process,
      registerDecision: (args) => ({
        status: "registered", reason: null, message: "ok", decisionId: args.decision.id,
      }),
    };
    const { adapter, current } = makeWiredAdapter(lifecycle);
    const first = adapter.onObservation({ observation: current.observation, episode: current });
    const second = adapter.onObservation({ observation: current.observation, episode: current });
    expect(first.status).toBe("decision");
    expect(second.status).toBe("duplicate");
    expect(process).toHaveBeenCalledTimes(1);
  });
});

describe("Arcon M14c-C integration (temp database)", () => {
  it("a later observe() evaluates the pending decision once and creates no duplicate episode", () => {
    const dir = mkdtempSync(join(tmpdir(), "arcon-pending-arcon-"));
    const arcon = new Arcon({ databasePath: join(dir, "arcon.db") });
    try {
      const evaluated: EvaluatedEventPayload[] = [];
      arcon.events.subscribe<EvaluatedEventPayload>("DECISION_EVALUATED", (e) => {
        evaluated.push(e.payload);
      });
      arcon.start();

      const fixture = makePredictionFixture();
      const registration = arcon.pendingDecisionLifecycle.registerDecision({
        decision: fixture.decision,
        reasoningResults: fixture.reasoningResults,
        originalBundle: fixture.originalBundle,
        registeredAt: fixture.decision.createdAt,
      });
      expect(registration.status).toBe("registered");

      recordAt(arcon.episodicMemory, "obs-later-prev", "pPrev", 2000);
      recordAt(arcon.episodicMemory, "obs-later-next", "pNext", 2100);
      expect(arcon.episodicMemory.getEntryCount()).toBe(2);

      arcon.observe({
        id: "obs-new",
        modality: "vision",
        timestamp: 2200,
        features: [0.9, 0.1, 0.2],
        source: "test",
      });

      // Exactly one new episode (from observe itself); lifecycle created none.
      expect(arcon.episodicMemory.getEntryCount()).toBe(3);
      expect(arcon.pendingDecisionStore.get(fixture.decision.id)).toBeNull();
      expect(arcon.pendingDecisionStore.isTerminal(fixture.decision.id)).toBe(true);
      expect(evaluated).toHaveLength(1);
      expect(evaluated[0]).toMatchObject({
        decisionId: fixture.decision.id,
        category: "success",
        status: "terminal",
      });

      const again = arcon.pendingDecisionLifecycle.registerDecision({
        decision: fixture.decision,
        reasoningResults: fixture.reasoningResults,
        originalBundle: fixture.originalBundle,
        registeredAt: fixture.decision.createdAt,
      });
      expect(again).toMatchObject({ status: "rejected", reason: "already_terminal" });
    } finally {
      arcon.stop();
      removeDir(dir);
    }
  });
});


