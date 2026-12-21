import { describe, it, expect } from "vitest";

import { DecisionSystem } from "../../../src/cognition/decision/DecisionSystem.js";
import { OutcomeEvaluator } from "../../../src/cognition/decision/OutcomeEvaluator.js";
import type { DecisionResult } from "../../../src/cognition/decision/types.js";
import { DEFAULT_EVIDENCE_LIMITS, type EvidenceBundle, type EvidenceReference, type PredictionConclusion, type ReasoningConclusion, type ReasoningResult } from "../../../src/cognition/reasoning/types.js";
import type { SemanticKnowledge } from "../../../src/memory/SemanticMemory.js";
import type { StoredPattern } from "../../../src/memory/PatternStore.js";
import type { Goal } from "../../../src/cognition/goals/GoalSystem.js";
import type { Episode } from "../../../src/memory/EpisodicMemory.js";

function ref(source: EvidenceReference["source"], sourceId: string): EvidenceReference {
  return { source, sourceId, retrievedAt: 1000 };
}

function pattern(id: string): StoredPattern {
  return { id, modality: "vision", centroid: [0, 0, 0], encounters: 1, familiarity: 0.5, lastSeenAt: 100 };
}

function episode(id: string, patternId: string | null, timestamp: number): Episode {
  return {
    id, timestamp, modality: "vision",
    observation: { id: `obs-${id}`, modality: "vision", features: [0.1], timestamp, source: "test" },
    patternId, attention: null, prediction: null, learning: null, source: "test", metadata: {},
  };
}

function knowledge(overrides: Partial<SemanticKnowledge> = {}): SemanticKnowledge {
  return {
    id: "k1", subject: "pA", predicate: "followed_by", object: "pB",
    createdAt: 100, updatedAt: 200, supportingEpisodeIds: ["ep1"], contradictingEpisodeIds: [],
    evidenceCount: 1, confidence: 0.5, source: "test", status: "candidate", ...overrides,
  };
}

function goal(progress: number, status: Goal["status"] = "active"): Goal {
  return {
    id: "goal-1", type: "investigate_pattern", description: "investigate pA",
    target: { kind: "pattern", id: "pA", relatedPatternIds: ["pA"], relatedConceptIds: [] },
    status, priority: 0.8, progress,
    completionCriteria: { kind: "observation_count", targetValue: 5, currentValue: 1, relatedPatternIds: ["pA"], relatedConceptIds: [] },
    evidenceEpisodeIds: [], evidenceKnowledgeIds: [], source: "user", motivationSnapshot: null,
    createdFromEpisodeId: null, createdAt: 100, updatedAt: 200, completedAt: null, metadata: {},
  };
}

function makeBundle(overrides: Partial<EvidenceBundle> = {}): EvidenceBundle {
  const episodes = overrides.episodes ?? [];
  const semanticKnowledge = overrides.semanticKnowledge ?? [];
  const patterns = overrides.patterns ?? [];
  const generated: EvidenceReference[] = [
    ...episodes.map((e) => ref("episodic", e.id)),
    ...semanticKnowledge.map((k) => ref("semantic", k.id)),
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
    const key = refKeyOf(ref("episodic", overrides.currentEpisode.id));
    if (!seen.has(key)) references.push(ref("episodic", overrides.currentEpisode.id));
  }
  return {
    retrievalId: "bundle-orig", retrievedAt: 1000, goal: null, currentEpisode: null,
    concepts: [], consolidatedMemories: [], workingMemoryEntries: [], sourceStatus: [], limitations: [],
    limits: { ...DEFAULT_EVIDENCE_LIMITS },
    ...overrides, episodes, semanticKnowledge, patterns, references,
  };
}

function refKeyOf(r: EvidenceReference): string {
  return `${r.source}:${r.sourceId}`;
}

function predictionConclusion(overrides: Partial<PredictionConclusion["details"]> = {}): PredictionConclusion {
  return {
    id: "pred-1", kind: "prediction", statement: "prediction (not an observed fact)",
    evidenceRefs: [ref("episodic", "ep-orig"), ref("pattern", "pNext")],
    details: {
      previousPatternId: "pPrev", previousPatternId2: null, predictedPatternId: "pNext",
      predictedProbability: 0.9, totalOccurrences: 10,
      candidates: [{ patternId: "pNext", occurrences: 9 }, { patternId: "pOther", occurrences: 1 }],
      contextLength: 1, isObservedFact: false, ...overrides,
    },
  };
}

function resultFor(bundle: EvidenceBundle, conclusions: ReasoningConclusion[], id = "rr-pred"): ReasoningResult {
  return {
    id, operation: "project_sequence", timestamp: 1100, bundleRetrievalId: bundle.retrievalId,
    inputReferences: conclusions.flatMap((c) => c.evidenceRefs), conclusions, limitations: [], metadata: {},
  };
}

interface Fixture {
  decision: DecisionResult;
  reasoningResult: ReasoningResult;
  originalBundle: EvidenceBundle;
  prediction: PredictionConclusion;
}

function makePredictionFixture(): Fixture {
  const originalEpisode = episode("ep-orig", "pPrev", 1000);
  const originalBundle = makeBundle({
    retrievalId: "bundle-orig",
    episodes: [originalEpisode],
    currentEpisode: originalEpisode,
    patterns: [pattern("pPrev"), pattern("pNext")],
  });
  const prediction = predictionConclusion();
  const reasoningResult = resultFor(originalBundle, [prediction]);
  // Decision time 1500: after original retrieval (1000), before later episodes (2000+).
  const decision = new DecisionSystem({ now: () => 1500 }).decide({
    bundle: originalBundle,
    reasoningResults: [reasoningResult],
    config: { minSelectionUtility: 0.1 },
  });
  // Confident prediction -> focus_attention on the predicted pattern.
  expect(decision.selectedCandidate.type).toBe("focus_attention");
  return { decision, reasoningResult, originalBundle, prediction };
}

function subsequentBundle(episodes: Episode[], overrides: Partial<EvidenceBundle> = {}): EvidenceBundle {
  return makeBundle({
    retrievalId: "bundle-later",
    episodes,
    patterns: [pattern("pPrev"), pattern("pNext"), pattern("pOther")],
    ...overrides,
  });
}

function evaluator(): OutcomeEvaluator {
  return new OutcomeEvaluator({ now: () => 9000 });
}

describe("OutcomeEvaluator prediction comparison", () => {
  it("correct prediction matching a later observation is success", () => {
    const fx = makePredictionFixture();
    const feedback = evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult, predictionConclusionId: fx.prediction.id,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([episode("ep1", "pPrev", 2000), episode("ep2", "pNext", 2100)]),
      continuity: "contiguous" as const,
    });
    expect(feedback.category).toBe("success");
    expect(feedback.predictionComparison?.kind).toBe("matched");
    expect(feedback.predictionComparison?.matchedEpisodeIds).toEqual(["ep2"]);
    expect(feedback.candidateId).toBe(fx.decision.selectedCandidate.id);
    expect(feedback.supportingRefs.map((r) => r.sourceId)).toContain("ep2");
  });

  it("prediction contradicted by a later context follower is failure", () => {
    const fx = makePredictionFixture();
    const feedback = evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([episode("ep1", "pPrev", 2000), episode("ep2", "pOther", 2100)]),
      continuity: "contiguous" as const,
    });
    expect(feedback.category).toBe("failure");
    expect(feedback.predictionComparison?.kind).toBe("contradicted");
    expect(feedback.predictionComparison?.contradictingEpisodeIds).toEqual(["ep2"]);
    expect(feedback.contradictingRefs.map((r) => r.sourceId)).toContain("ep2");
  });

  it("mixed context followers are partial_success", () => {
    const fx = makePredictionFixture();
    const feedback = evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([
        episode("ep1", "pPrev", 2000), episode("ep2", "pNext", 2100),
        episode("ep3", "pPrev", 2200), episode("ep4", "pOther", 2300),
      ]),
      continuity: "contiguous" as const,
    });
    expect(feedback.category).toBe("partial_success");
    expect(feedback.predictionComparison?.kind).toBe("partially_matched");
    expect(feedback.predictionComparison?.matchedEpisodeIds).toEqual(["ep2"]);
    expect(feedback.predictionComparison?.contradictingEpisodeIds).toEqual(["ep4"]);
  });

  it("missing later observation is awaiting_evidence, never failure", () => {
    const fx = makePredictionFixture();
    const feedback = evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([]),
    });
    expect(feedback.category).toBe("awaiting_evidence");
    expect(feedback.predictionComparison?.kind).toBe("no_observation");
    expect(feedback.explanation).toContain("not a failed prediction");
  });

  it("original episode is excluded from later evidence and cannot confirm its own prediction", () => {
    const fx = makePredictionFixture();
    const origPredicted = episode("ep-orig", "pNext", 1000);
    const feedback = evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([origPredicted]),
    });
    expect(feedback.category).toBe("awaiting_evidence");
    expect(feedback.laterEpisodeIds).toEqual([]);
    expect(feedback.excludedOriginalEpisodeIds).toContain("ep-orig");
  });

  it("same prediction is not compared against itself or a pattern record", () => {
    const fx = makePredictionFixture();
    const feedback = evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      // Bundle contains the predicted pattern record but no later episodes.
      subsequentBundle: subsequentBundle([], { patterns: [pattern("pNext")] }),
    });
    expect(feedback.category).toBe("awaiting_evidence");
    expect(feedback.predictionComparison?.matchedEpisodeIds).toEqual([]);
  });

  it("predicted pattern at sequence start without verifiable context is inconclusive, not success", () => {
    const fx = makePredictionFixture();
    const feedback = evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([episode("ep1", "pNext", 2000)]),
    });
    expect(feedback.category).toBe("inconclusive");
    expect(feedback.predictionComparison?.kind).toBe("insufficient_context");
  });

  it("duplicate later episodes are counted once", () => {
    const fx = makePredictionFixture();
    const e1 = episode("ep1", "pPrev", 2000);
    const e2 = episode("ep2", "pNext", 2100);
    const feedback = evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([e1, e1, e2, e2]),
      continuity: "contiguous" as const,
    });
    expect(feedback.laterEpisodeIds).toEqual(["ep1", "ep2"]);
    expect(feedback.predictionComparison?.matchedEpisodeIds).toEqual(["ep2"]);
    expect(feedback.category).toBe("success");
  });
});

describe("OutcomeEvaluator goal progress, causation and feedback identity", () => {
  it("reports goal progress delta as a separate dimension without changing a contradicted outcome", () => {
    const fx = makePredictionFixture();
    const feedback = evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([episode("ep1", "pPrev", 2000), episode("ep2", "pOther", 2100)]),
      continuity: "contiguous" as const,
      originalGoal: goal(0.2), currentGoal: goal(0.5),
    });
    expect(feedback.category).toBe("failure");
    expect(feedback.goalProgress?.goalId).toBe("goal-1");
    expect(feedback.goalProgress?.delta).toBeCloseTo(0.3, 10);
    expect(feedback.limitations.join(" ")).toContain("does not show that the evaluated decision caused");
  });

  it("goal progress alone never upgrades an inconclusive outcome to success and makes no causal claim", () => {
    const fx = makePredictionFixture();
    const feedback = evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([episode("ep1", "pUnrelated", 2000)]),
      originalGoal: goal(0.1), currentGoal: goal(0.9),
    });
    expect(feedback.category).toBe("inconclusive");
    expect(feedback.goalProgress?.delta).toBeCloseTo(0.8, 10);
    expect(feedback.limitations.join(" ")).toContain("does not establish that the decision caused");
    expect(feedback.explanation.toLowerCase()).not.toContain("because the decision caused");
  });

  it("does not mutate decision, bundles or goal snapshots", () => {
    const fx = makePredictionFixture();
    const input = {
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([episode("ep1", "pPrev", 2000), episode("ep2", "pNext", 2100)]),
      continuity: "contiguous" as const,
      originalGoal: goal(0.2), currentGoal: goal(0.5),
    };
    const before = JSON.stringify(input);
    evaluator().evaluate(input);
    expect(JSON.stringify(input)).toBe(before);
  });

  it("repeated evaluation of the same decision against the same evidence is deterministic", () => {
    const fx = makePredictionFixture();
    const input = {
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([episode("ep1", "pPrev", 2000), episode("ep2", "pNext", 2100)]),
      continuity: "contiguous" as const,
    };
    const first = evaluator().evaluate(input, { evaluatedAt: 7777 });
    const second = evaluator().evaluate(structuredClone(input), { evaluatedAt: 7777 });
    expect(second).toEqual(first);
    expect(second.id).toBe(first.id);
  });

  it("new later evidence legitimately produces a new evaluation", () => {
    const fx = makePredictionFixture();
    const first = evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle, subsequentBundle: subsequentBundle([]),
    });
    const second = evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([episode("ep1", "pPrev", 2000), episode("ep2", "pNext", 2100)]),
      continuity: "contiguous" as const,
    });
    expect(first.category).toBe("awaiting_evidence");
    expect(second.category).toBe("success");
    expect(second.id).not.toBe(first.id);
    expect(second.evaluationKey).not.toBe(first.evaluationKey);
    // Historical first feedback is not overwritten; both preserve provenance.
    expect(first.laterEpisodeIds).toEqual([]);
    expect(second.laterEpisodeIds).toEqual(["ep1", "ep2"]);
  });

  it("preserves previous and subsequent evidence provenance in feedback", () => {
    const fx = makePredictionFixture();
    const feedback = evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([episode("ep1", "pPrev", 2000), episode("ep2", "pNext", 2100)]),
      continuity: "contiguous" as const,
    });
    expect(feedback.previousEvidenceRefs.map((r) => `${r.source}:${r.sourceId}`)).toContain("episodic:ep-orig");
    expect(feedback.subsequentEvidenceRefs.map((r) => `${r.source}:${r.sourceId}`)).toContain("episodic:ep2");
    expect(feedback.decisionId).toBe(fx.decision.id);
    expect(feedback.evaluatedAt).toBe(9000);
  });
});

describe("OutcomeEvaluator without predictions and edge categories", () => {
  function relationshipFixture(): { decision: DecisionResult; reasoningResult: ReasoningResult; originalBundle: EvidenceBundle } {
    const originalBundle = makeBundle({
      retrievalId: "bundle-orig",
      semanticKnowledge: [knowledge({ id: "k1", subject: "pA", predicate: "followed_by", object: "pB", supportingEpisodeIds: ["ep-orig"] })],
      episodes: [episode("ep-orig", "pA", 1000)],
    });
    const conclusion: ReasoningConclusion = {
      id: "rel-1", kind: "relationship", statement: "pA->pB", evidenceRefs: [ref("semantic", "k1")],
      details: { from: "pA", predicate: "followed_by", to: "pB", depth: 1 },
    };
    const reasoningResult: ReasoningResult = {
      id: "rr-rel", operation: "traverse_relationships", timestamp: 1100,
      bundleRetrievalId: "bundle-orig", inputReferences: [ref("semantic", "k1")],
      conclusions: [conclusion], limitations: [], metadata: {},
    };
    const decision = new DecisionSystem({ now: () => 2000 }).decide({
      bundle: originalBundle, reasoningResults: [reasoningResult], config: { minSelectionUtility: 0.1 },
    });
    expect(decision.selectedCandidate.type).toBe("investigate_relationship");
    return { decision, reasoningResult, originalBundle };
  }

  it("missing prediction: relationship re-observed with later support is success with no prediction comparison", () => {
    const fx = relationshipFixture();
    const laterEpisode = episode("ep-later", "pB", 3000);
    const feedback = evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([laterEpisode], {
        semanticKnowledge: [knowledge({
          id: "k-later", subject: "pA", predicate: "followed_by", object: "pB",
          supportingEpisodeIds: ["ep-later"], evidenceCount: 1,
        })],
      }),
    });
    expect(feedback.predictionComparison).toBeNull();
    expect(feedback.category).toBe("success");
    expect(feedback.supportingRefs.map((r) => `${r.source}:${r.sourceId}`)).toContain("semantic:k-later");
  });

  it("missing prediction and no re-observation is inconclusive, not failure", () => {
    const fx = relationshipFixture();
    const feedback = evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([episode("ep-later", "pZ", 3000)]),
    });
    expect(feedback.predictionComparison).toBeNull();
    expect(feedback.category).toBe("inconclusive");
  });

  it("await_evidence decisions are not_applicable", () => {
    const bundle = makeBundle({ retrievalId: "bundle-empty" });
    const decision = new DecisionSystem({ now: () => 2000 }).decide({ bundle, reasoningResults: [] });
    expect(decision.selectedCandidate.type).toBe("await_evidence");
    const feedback = evaluator().evaluate({
      decision, reasoningResult: null, originalBundle: bundle,
      subsequentBundle: subsequentBundle([episode("ep1", "pPrev", 2000), episode("ep2", "pNext", 2100)]),
      continuity: "contiguous" as const,
    });
    expect(feedback.category).toBe("not_applicable");
    expect(feedback.predictionComparison).toBeNull();
  });

  it("unrelated later episodes without a verifiable prediction context are inconclusive", () => {
    const fx = makePredictionFixture();
    const feedback = evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([episode("ep1", "pX", 2000), episode("ep2", "pY", 2100)]),
    });
    expect(feedback.category).toBe("inconclusive");
    expect(feedback.predictionComparison?.kind).toBe("insufficient_context");
  });
});

describe("OutcomeEvaluator validation", () => {
  it("rejects malformed inputs with clear errors", () => {
    const fx = makePredictionFixture();
    const ev = evaluator();
    const good = {
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle, subsequentBundle: subsequentBundle([]),
    };
    expect(() => ev.evaluate(null as unknown as never)).toThrow(/OutcomeEvaluationInput/);
    expect(() => ev.evaluate({ ...good, decision: null as unknown as never })).toThrow(/DecisionResult/);
    expect(() => ev.evaluate({ ...good, subsequentBundle: undefined as unknown as never })).toThrow(/EvidenceBundle/);
    expect(() => ev.evaluate({ ...good, subsequentBundle: { ...good.subsequentBundle, patterns: undefined } as unknown as never })).toThrow(/EvidenceBundle.patterns/);
    expect(() => ev.evaluate({ ...good, predictionConclusionId: "missing-id" })).toThrow(/not present/);
    expect(() => ev.evaluate({ ...good, reasoningResult: null, predictionConclusionId: "pred-1" })).toThrow(/no reasoningResult/);

    const tampered = structuredClone(fx.decision);
    tampered.selectedCandidate = { ...tampered.selectedCandidate, id: "candidate-not-in-list" };
    expect(() => ev.evaluate({ ...good, decision: tampered })).toThrow(/not present among/);

    const badPrediction = structuredClone(fx.reasoningResult);
    const badConclusion = badPrediction.conclusions[0] as PredictionConclusion;
    (badConclusion.details as unknown as Record<string, unknown>).isObservedFact = true;
    expect(() => ev.evaluate({ ...good, reasoningResult: badPrediction })).toThrow(/isObservedFact: false/);

    expect(() => ev.evaluate({ ...good, originalGoal: goal(0.1) })).not.toThrow();
    const oneSided = ev.evaluate({ ...good, originalGoal: goal(0.1) });
    expect(oneSided.goalProgress).toBeNull();
    expect(oneSided.limitations.join(" ")).toContain("Only one goal snapshot");
  });
});

describe("OutcomeEvaluator remediation: temporal eligibility", () => {
  it("historical matching A->B before the cutoff cannot produce success", () => {
    const fx = makePredictionFixture();
    const feedback = evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([episode("hist1", "pPrev", 500), episode("hist2", "pNext", 600)]),
      continuity: "contiguous" as const,
    });
    expect(feedback.category).toBe("awaiting_evidence");
    expect(feedback.category).not.toBe("success");
    expect(feedback.laterEpisodeIds).toEqual([]);
    expect(feedback.excludedPreCutoffEpisodeIds).toEqual(["hist1", "hist2"]);
    expect(feedback.temporalCutoff).toBe(1500);
  });

  it("historical contradicting A->C before the cutoff cannot produce failure", () => {
    const fx = makePredictionFixture();
    const feedback = evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([episode("hist1", "pPrev", 500), episode("hist2", "pOther", 600)]),
      continuity: "contiguous" as const,
    });
    expect(feedback.category).toBe("awaiting_evidence");
    expect(feedback.category).not.toBe("failure");
    expect(feedback.predictionComparison?.contradictingEpisodeIds).toEqual([]);
  });

  it("episodes exactly at the decision-time cutoff are not eligible (strictly-greater rule)", () => {
    const fx = makePredictionFixture();
    // Fixture decision time is 1500 (original retrieval was at 1000).
    const feedback = evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([episode("ep1", "pPrev", 1500), episode("ep2", "pNext", 1500)]),
      continuity: "contiguous" as const,
    });
    expect(feedback.category).toBe("awaiting_evidence");
    expect(feedback.excludedPreCutoffEpisodeIds).toEqual(["ep1", "ep2"]);
    // Explicit cutoff overrides the derived boundary.
    const explicit = evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([episode("ep1", "pPrev", 1500), episode("ep2", "pNext", 1600)]),
      continuity: "contiguous" as const,
      evaluationCutoff: 1550,
    });
    expect(explicit.temporalCutoff).toBe(1550);
    expect(explicit.category).toBe("inconclusive");
    expect(explicit.laterEpisodeIds).toEqual(["ep2"]);
  });

  it("missing or non-finite episode timestamps are rejected, never treated as zero", () => {
    const fx = makePredictionFixture();
    const nanEpisode = { ...episode("ep1", "pPrev", 2000), timestamp: Number.NaN };
    expect(() => evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([nanEpisode]),
      continuity: "contiguous" as const,
    })).toThrow(/finite numeric observation timestamp/);

    const missing = episode("ep1", "pPrev", 2000) as unknown as Record<string, unknown>;
    delete missing.timestamp;
    expect(() => evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([missing as unknown as Episode]),
      continuity: "contiguous" as const,
    })).toThrow(/finite numeric observation timestamp/);
  });

  it("shuffled subsequent episodes still order deterministically after temporal filtering", () => {
    const fx = makePredictionFixture();
    const feedback = evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([
        episode("ep2", "pNext", 2100), episode("ep1", "pPrev", 2000), episode("ep2", "pNext", 2100), episode("hist", "pPrev", 10),
      ]),
      continuity: "contiguous" as const,
    });
    expect(feedback.category).toBe("success");
    expect(feedback.laterEpisodeIds).toEqual(["ep1", "ep2"]);
    expect(feedback.excludedPreCutoffEpisodeIds).toEqual(["hist"]);
  });

  it("equal timestamps order deterministically by episode id", () => {
    const fx = makePredictionFixture();
    const ordered = evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([episode("ep-b", "pNext", 2000), episode("ep-a", "pPrev", 2000)]),
      continuity: "contiguous" as const,
    });
    expect(ordered.category).toBe("success");
    expect(ordered.laterEpisodeIds).toEqual(["ep-a", "ep-b"]);

    const reversedIds = evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([episode("ep-z", "pPrev", 2000), episode("ep-a", "pNext", 2000)]),
      continuity: "contiguous" as const,
    });
    expect(reversedIds.category).toBe("inconclusive");
  });
});

describe("OutcomeEvaluator remediation: continuity", () => {
  it("filtered continuity downgrades an apparent A->B match to inconclusive", () => {
    const fx = makePredictionFixture();
    const feedback = evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([episode("ep1", "pPrev", 2000), episode("ep2", "pNext", 2100)]),
      continuity: "filtered",
    });
    expect(feedback.category).toBe("inconclusive");
    expect(feedback.predictionComparison?.kind).toBe("insufficient_context");
    expect(feedback.predictionComparison?.matchedEpisodeIds).toEqual([]);
    expect(feedback.limitations.join(" ")).toContain('continuity is "filtered"');
    expect(feedback.explanation).toContain("does not prove");
  });

  it("unknown continuity (default) is also inconclusive for an apparent match", () => {
    const fx = makePredictionFixture();
    const feedback = evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([episode("ep1", "pPrev", 2000), episode("ep2", "pNext", 2100)]),
    });
    expect(feedback.category).toBe("inconclusive");
    expect(feedback.continuity).toBe("unknown");
  });

  it("actual A->X->B gap: filtered A,B is inconclusive; contiguous A,X,B contradicts the A->B prediction", () => {
    const fx = makePredictionFixture();
    const filtered = evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([episode("ep1", "pPrev", 2000), episode("ep3", "pNext", 2200)]),
      continuity: "filtered",
    });
    expect(filtered.category).toBe("inconclusive");

    const contiguousGap = evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([
        episode("ep1", "pPrev", 2000), episode("ep2", "pOther", 2100), episode("ep3", "pNext", 2200),
      ]),
      continuity: "contiguous" as const,
    });
    expect(contiguousGap.category).toBe("failure");
    expect(contiguousGap.predictionComparison?.contradictingEpisodeIds).toEqual(["ep2"]);
  });

  function twoStepFixture() {
    const originalEpisode = episode("ep-orig", "pP2", 1000);
    const originalBundle = makeBundle({
      retrievalId: "bundle-orig",
      episodes: [originalEpisode],
      currentEpisode: originalEpisode,
      patterns: [pattern("pP2"), pattern("pPrev"), pattern("pNext"), pattern("pOther")],
    });
    const prediction = predictionConclusion({ previousPatternId2: "pP2", contextLength: 2 });
    const reasoningResult = resultFor(originalBundle, [prediction]);
    const decision = new DecisionSystem({ now: () => 1500 }).decide({
      bundle: originalBundle, reasoningResults: [reasoningResult], config: { minSelectionUtility: 0.1 },
    });
    return { decision, reasoningResult, originalBundle, prediction };
  }

  it("two-step context: P2,P1 -> predicted matches after the cutoff", () => {
    const fx = twoStepFixture();
    const feedback = evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult, predictionConclusionId: fx.prediction.id,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([
        episode("ep1", "pP2", 2000), episode("ep2", "pPrev", 2100), episode("ep3", "pNext", 2200),
      ]),
      continuity: "contiguous" as const,
    });
    expect(feedback.category).toBe("success");
    expect(feedback.predictionComparison?.matchedEpisodeIds).toEqual(["ep3"]);
    expect(feedback.predictionComparison?.contextEpisodeIds).toEqual(["ep1", "ep2"]);
  });

  it("two-step context: P2,P1 -> other contradicts", () => {
    const fx = twoStepFixture();
    const feedback = evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([
        episode("ep1", "pP2", 2000), episode("ep2", "pPrev", 2100), episode("ep3", "pOther", 2200),
      ]),
      continuity: "contiguous" as const,
    });
    expect(feedback.category).toBe("failure");
    expect(feedback.predictionComparison?.contradictingEpisodeIds).toEqual(["ep3"]);
  });

  it("two-step context with only one predecessor available is insufficient, not success", () => {
    const fx = twoStepFixture();
    const feedback = evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([episode("ep1", "pPrev", 2000), episode("ep2", "pNext", 2100)]),
      continuity: "contiguous" as const,
    });
    expect(feedback.category).toBe("inconclusive");
    expect(feedback.predictionComparison?.kind).toBe("insufficient_context");
  });

  it("invalid continuity value is rejected", () => {
    const fx = makePredictionFixture();
    expect(() => evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([]),
      continuity: "sorted-ish" as never,
    })).toThrow(/continuity must be/);
  });
});

describe("OutcomeEvaluator remediation: cross-binding", () => {
  it("rejects original bundle whose retrievalId does not match the decision", () => {
    const fx = makePredictionFixture();
    const wrongBundle = makeBundle({ retrievalId: "bundle-other" });
    expect(() => evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: wrongBundle, subsequentBundle: subsequentBundle([]), continuity: "contiguous",
    })).toThrow(/does not match decision bundleRetrievalId/);
  });

  it("rejects a reasoning result not listed in the decision", () => {
    const fx = makePredictionFixture();
    const other = structuredClone(fx.reasoningResult);
    other.id = "rr-unrelated";
    expect(() => evaluator().evaluate({
      decision: fx.decision, reasoningResult: other,
      originalBundle: fx.originalBundle, subsequentBundle: subsequentBundle([]), continuity: "contiguous",
    })).toThrow(/not listed in DecisionResult\.reasoningResultIds/);
  });

  it("rejects a reasoning result belonging to another bundle", () => {
    const fx = makePredictionFixture();
    const other = structuredClone(fx.reasoningResult);
    other.bundleRetrievalId = "bundle-elsewhere";
    expect(() => evaluator().evaluate({
      decision: fx.decision, reasoningResult: other,
      originalBundle: fx.originalBundle, subsequentBundle: subsequentBundle([]), continuity: "contiguous",
    })).toThrow(/belongs to bundle/);
  });

  it("rejects an explicit prediction not listed by the selected candidate", () => {
    const fx = makePredictionFixture();
    // Same decision/result ids, but the result now carries a different prediction.
    const other = structuredClone(fx.reasoningResult);
    const swapped = structuredClone(other.conclusions[0] as PredictionConclusion);
    swapped.id = "pred-other";
    other.conclusions = [swapped];
    expect(() => evaluator().evaluate({
      decision: fx.decision, reasoningResult: other, predictionConclusionId: "pred-other",
      originalBundle: fx.originalBundle, subsequentBundle: subsequentBundle([]), continuity: "contiguous",
    })).toThrow(/not listed in selected candidate/);
  });

  it("rejects candidate evidence references absent from the original bundle", () => {
    const fx = makePredictionFixture();
    const tampered = structuredClone(fx.decision);
    const ghost = ref("semantic", "ghost-knowledge");
    tampered.selectedCandidate.evidenceRefs.push(ghost);
    for (const entry of tampered.candidates) {
      if (entry.candidate.id === tampered.selectedCandidate.id) entry.candidate.evidenceRefs.push({ ...ghost });
    }
    expect(() => evaluator().evaluate({
      decision: tampered, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle, subsequentBundle: subsequentBundle([]), continuity: "contiguous",
    })).toThrow(/absent from original bundle/);
  });

  it("rejects reasoning conclusions referencing evidence absent from the original bundle", () => {
    const fx = makePredictionFixture();
    const tampered = structuredClone(fx.reasoningResult);
    (tampered.conclusions[0]!.evidenceRefs as EvidenceReference[]).push(ref("semantic", "ghost-knowledge"));
    expect(() => evaluator().evaluate({
      decision: fx.decision, reasoningResult: tampered,
      originalBundle: fx.originalBundle, subsequentBundle: subsequentBundle([]), continuity: "contiguous",
    })).toThrow(/absent from original bundle/);
  });

  it("rejects a candidate whose conclusion does not resolve in the supplied reasoning result", () => {
    const fx = makePredictionFixture();
    const tampered = structuredClone(fx.decision);
    tampered.selectedCandidate.conclusionIds = ["conclusion-not-in-result"];
    for (const entry of tampered.candidates) {
      if (entry.candidate.id === tampered.selectedCandidate.id) entry.candidate.conclusionIds = ["conclusion-not-in-result"];
    }
    expect(() => evaluator().evaluate({
      decision: tampered, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle, subsequentBundle: subsequentBundle([]), continuity: "contiguous",
    })).toThrow(/does not resolve in supplied ReasoningResult/);
  });

  it("valid bound combination still evaluates successfully", () => {
    const fx = makePredictionFixture();
    const feedback = evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult, predictionConclusionId: fx.prediction.id,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([episode("ep1", "pPrev", 2000), episode("ep2", "pNext", 2100)]),
      continuity: "contiguous" as const,
    });
    expect(feedback.category).toBe("success");
  });
});

describe("OutcomeEvaluator remediation: goal identity and remaining categories", () => {
  it("different goal snapshots produce different outcome identities; identical snapshots are deterministic", () => {
    const fx = makePredictionFixture();
    const base = {
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([episode("ep1", "pPrev", 2000), episode("ep2", "pNext", 2100)]),
      continuity: "contiguous" as const,
    };
    const a = evaluator().evaluate({ ...base, originalGoal: goal(0.2), currentGoal: goal(0.5) }, { evaluatedAt: 7777 });
    const b = evaluator().evaluate({ ...base, originalGoal: goal(0.2), currentGoal: goal(0.5) }, { evaluatedAt: 7777 });
    const c = evaluator().evaluate({ ...base, originalGoal: goal(0.2), currentGoal: goal(0.6) }, { evaluatedAt: 7777 });
    expect(b.id).toBe(a.id);
    expect(c.id).not.toBe(a.id);
    expect(a.goalProgress?.delta).toBeCloseTo(0.3, 10);
    expect(c.goalProgress?.delta).toBeCloseTo(0.4, 10);
  });

  it("rejects out-of-range progress and goal snapshots mismatched to the decision goal", () => {
    const fx = makePredictionFixture();
    expect(() => evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle, subsequentBundle: subsequentBundle([]),
      originalGoal: goal(0.2), currentGoal: goal(1.5),
    })).toThrow(/within \[0, 1\]/);

    const originalEpisode = episode("ep-orig", "pPrev", 1000);
    const bundle = makeBundle({
      retrievalId: "bundle-orig", episodes: [originalEpisode], currentEpisode: originalEpisode,
      patterns: [pattern("pPrev"), pattern("pNext")],
    });
    const prediction = predictionConclusion();
    const reasoningResult = resultFor(bundle, [prediction]);
    const decisionWithGoal = new DecisionSystem({ now: () => 2000 }).decide({
      bundle, reasoningResults: [reasoningResult], goal: goal(0.2), config: { minSelectionUtility: 0.1 },
    });
    const otherGoal = { ...goal(0.5), id: "goal-2" };
    expect(() => evaluator().evaluate({
      decision: decisionWithGoal, reasoningResult,
      originalBundle: bundle, subsequentBundle: subsequentBundle([]),
      originalGoal: { ...goal(0.2), id: "goal-2" }, currentGoal: otherGoal,
    })).toThrow(/decision belongs to goal goal-1/);
  });

  it("relationship match without later-episode support is inconclusive, not success", () => {
    const originalBundle = makeBundle({
      retrievalId: "bundle-orig",
      semanticKnowledge: [knowledge({ id: "k1", subject: "pA", predicate: "followed_by", object: "pB", supportingEpisodeIds: ["ep-orig"] })],
      episodes: [episode("ep-orig", "pA", 1000)],
    });
    const conclusion: ReasoningConclusion = {
      id: "rel-1", kind: "relationship", statement: "pA->pB", evidenceRefs: [ref("semantic", "k1")],
      details: { from: "pA", predicate: "followed_by", to: "pB", depth: 1 },
    };
    const reasoningResult: ReasoningResult = {
      id: "rr-rel", operation: "traverse_relationships", timestamp: 1100,
      bundleRetrievalId: "bundle-orig", inputReferences: [ref("semantic", "k1")],
      conclusions: [conclusion], limitations: [], metadata: {},
    };
    const decision = new DecisionSystem({ now: () => 2000 }).decide({
      bundle: originalBundle, reasoningResults: [reasoningResult], config: { minSelectionUtility: 0.1 },
    });
    const feedback = evaluator().evaluate({
      decision, reasoningResult, originalBundle,
      subsequentBundle: subsequentBundle([episode("ep-later", "pB", 3000)], {
        semanticKnowledge: [knowledge({
          id: "k-later", subject: "pA", predicate: "followed_by", object: "pB",
          supportingEpisodeIds: ["ep-orig"], evidenceCount: 1,
        })],
      }),
      continuity: "contiguous" as const,
    });
    expect(feedback.category).toBe("inconclusive");
    expect(feedback.explanation).toContain("none of its supporting episodes are later episodes");
  });

  it("await_evidence decision with a bound explicit prediction is not_applicable but reports the comparison", () => {
    const originalEpisode = episode("ep-orig", "pPrev", 1000);
    const bundle = makeBundle({
      retrievalId: "bundle-orig", episodes: [originalEpisode], currentEpisode: originalEpisode,
      patterns: [pattern("pPrev"), pattern("pNext")],
    });
    const prediction = predictionConclusion();
    const reasoningResult = resultFor(bundle, [prediction]);
    const decision = new DecisionSystem({ now: () => 1500 }).decide({
      bundle, reasoningResults: [reasoningResult], config: { minSelectionUtility: 1 },
    });
    expect(decision.selectedCandidate.type).toBe("await_evidence");
    const feedback = evaluator().evaluate({
      decision, reasoningResult, predictionConclusionId: prediction.id, originalBundle: bundle,
      subsequentBundle: subsequentBundle([episode("ep1", "pPrev", 2000), episode("ep2", "pNext", 2100)]),
      continuity: "contiguous" as const,
    });
    expect(feedback.category).toBe("not_applicable");
    expect(feedback.predictionComparison?.kind).toBe("matched");
    expect(feedback.predictionComparison?.matchedEpisodeIds).toEqual(["ep2"]);
  });
});

describe("OutcomeEvaluator final correction: decision-time cutoff", () => {
  function decisionTimeFixture() {
    const originalEpisode = episode("ep-orig", "pPrev", 900);
    const originalBundle = makeBundle({
      retrievalId: "bundle-orig", retrievedAt: 1000,
      episodes: [originalEpisode], currentEpisode: originalEpisode,
      patterns: [pattern("pPrev"), pattern("pNext")],
    });
    const prediction = predictionConclusion();
    const reasoningResult = resultFor(originalBundle, [prediction]);
    // Retrieval at 1000, decision created at 2000.
    const decision = new DecisionSystem({ now: () => 2000 }).decide({
      bundle: originalBundle, reasoningResults: [reasoningResult], config: { minSelectionUtility: 0.1 },
    });
    expect(decision.createdAt).toBe(2000);
    return { decision, reasoningResult, originalBundle };
  }

  it("episode observed after retrieval but before decision selection is excluded", () => {
    const fx = decisionTimeFixture();
    const feedback = evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([episode("ep1", "pPrev", 1100), episode("ep2", "pNext", 1200)]),
      continuity: "contiguous",
    });
    expect(feedback.temporalCutoff).toBe(2000);
    expect(feedback.category).toBe("awaiting_evidence");
    expect(feedback.category).not.toBe("success");
    expect(feedback.excludedPreCutoffEpisodeIds).toEqual(["ep1", "ep2"]);
    expect(feedback.laterEpisodeIds).toEqual([]);
  });

  it("episode observed after decision creation may be eligible and confirms", () => {
    const fx = decisionTimeFixture();
    const feedback = evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([episode("ep1", "pPrev", 2100), episode("ep2", "pNext", 2200)]),
      continuity: "contiguous",
    });
    expect(feedback.category).toBe("success");
    expect(feedback.predictionComparison?.matchedEpisodeIds).toEqual(["ep2"]);
  });

  it("episode timestamp exactly equal to decision timestamp is excluded", () => {
    const fx = decisionTimeFixture();
    const feedback = evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([episode("ep1", "pPrev", 2000), episode("ep2", "pNext", 2000)]),
      continuity: "contiguous",
    });
    expect(feedback.category).toBe("awaiting_evidence");
    expect(feedback.excludedPreCutoffEpisodeIds).toEqual(["ep1", "ep2"]);
  });

  it("explicit cutoff later than decision time is respected", () => {
    const fx = decisionTimeFixture();
    const feedback = evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([episode("ep1", "pPrev", 2100), episode("ep2", "pNext", 2200)]),
      continuity: "contiguous",
      evaluationCutoff: 2150,
    });
    expect(feedback.temporalCutoff).toBe(2150);
    expect(feedback.excludedPreCutoffEpisodeIds).toEqual(["ep1"]);
    expect(feedback.category).toBe("inconclusive");
  });

  it("explicit cutoff earlier than decision time is rejected", () => {
    const fx = decisionTimeFixture();
    expect(() => evaluator().evaluate({
      decision: fx.decision, reasoningResult: fx.reasoningResult,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentBundle([episode("ep1", "pPrev", 2100), episode("ep2", "pNext", 2200)]),
      continuity: "contiguous",
      evaluationCutoff: 1500,
    })).toThrow(/earlier than decision\.createdAt 2000/);
  });
});


