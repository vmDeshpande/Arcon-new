import { describe, it, expect } from "vitest";

import { DecisionSystem } from "../../../src/cognition/decision/DecisionSystem.js";
import type { CandidateAction, CandidateActionType } from "../../../src/cognition/decision/types.js";
import { DEFAULT_EVIDENCE_LIMITS, type EvidenceBundle, type EvidenceReference, type ReasoningConclusion, type ReasoningResult } from "../../../src/cognition/reasoning/types.js";
import type { SemanticKnowledge } from "../../../src/memory/SemanticMemory.js";
import type { StoredPattern } from "../../../src/memory/PatternStore.js";
import type { Goal } from "../../../src/cognition/goals/GoalSystem.js";
import type { Episode } from "../../../src/memory/EpisodicMemory.js";

function ref(source: EvidenceReference["source"], sourceId: string): EvidenceReference {
  return { source, sourceId, retrievedAt: 1000 };
}

function knowledge(overrides: Partial<SemanticKnowledge> = {}): SemanticKnowledge {
  return {
    id: "k1", subject: "pA", predicate: "followed_by", object: "pB",
    createdAt: 100, updatedAt: 200, supportingEpisodeIds: ["ep1"], contradictingEpisodeIds: [],
    evidenceCount: 1, confidence: 0.5, source: "test", status: "candidate", ...overrides,
  };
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

function goal(overrides: Partial<Goal> = {}): Goal {
  return {
    id: "goal-1", type: "investigate_pattern", description: "investigate pA",
    target: { kind: "pattern", id: "pA", relatedPatternIds: ["pA"], relatedConceptIds: [] },
    status: "active", priority: 0.8, progress: 0.2,
    completionCriteria: { kind: "observation_count", targetValue: 5, currentValue: 1, relatedPatternIds: ["pA"], relatedConceptIds: [] },
    evidenceEpisodeIds: [], evidenceKnowledgeIds: [], source: "user", motivationSnapshot: null,
    createdFromEpisodeId: null, createdAt: 100, updatedAt: 200, completedAt: null, metadata: {},
    ...overrides,
  };
}

function makeBundle(overrides: Partial<EvidenceBundle> = {}): EvidenceBundle {
  const semanticKnowledge = overrides.semanticKnowledge ?? [];
  const patterns = overrides.patterns ?? [];
  const episodes = overrides.episodes ?? [];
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
  return {
    retrievalId: "bundle-1", retrievedAt: 1000, goal: null, currentEpisode: null,
    concepts: [], consolidatedMemories: [], workingMemoryEntries: [], sourceStatus: [], limitations: [],
    limits: { ...DEFAULT_EVIDENCE_LIMITS },
    ...overrides, semanticKnowledge, patterns, episodes, references,
  };
}

let conclusionCounter = 0;
function rid(prefix: string): string {
  return `${prefix}-${++conclusionCounter}`;
}

function relationshipConclusion(from = "pA", to = "pB", depth = 1, refs?: EvidenceReference[]): ReasoningConclusion {
  return {
    id: rid("rel"), kind: "relationship", statement: `${from}->${to}`,
    evidenceRefs: refs ?? [ref("semantic", "k1")],
    details: { from, predicate: "followed_by", to, depth },
  };
}

function resultFor(bundle: EvidenceBundle, conclusions: ReasoningConclusion[], id = "rr-1"): ReasoningResult {
  return {
    id, operation: "traverse_relationships", timestamp: 1100, bundleRetrievalId: bundle.retrievalId,
    inputReferences: conclusions.flatMap((c) => c.evidenceRefs), conclusions, limitations: [], metadata: {},
  };
}

function typesOf(result: ReturnType<DecisionSystem["decide"]>): CandidateActionType[] {
  return result.candidates.map((c) => c.candidate.type);
}

describe("DecisionSystem candidate generation from each M14a conclusion kind", () => {
  const system = new DecisionSystem({ now: () => 5000 });

  it("relationship -> investigate_relationship with typed payload", () => {
    const bundle = makeBundle({ semanticKnowledge: [knowledge({ id: "k1" })] });
    const decision = system.decide({ bundle, reasoningResults: [resultFor(bundle, [relationshipConclusion()])] });
    expect(typesOf(decision)).toContain("investigate_relationship");
    const evaluated = decision.candidates.find((c) => c.candidate.type === "investigate_relationship")!;
    if (evaluated.candidate.type !== "investigate_relationship") throw new Error("expected investigate_relationship");
    expect(evaluated.candidate).toMatchObject({ subject: "pA", predicate: "followed_by", object: "pB", knowledgeIds: ["k1"] });
  });

  it("comparison -> retrieve_memory for both knowledge records", () => {
    const bundle = makeBundle({ semanticKnowledge: [knowledge({ id: "kA" }), knowledge({ id: "kB", object: "pC" })] });
    const summary = (id: string, object: string) => ({
      id, subject: "pA", predicate: "followed_by", object, status: "candidate" as const,
      confidence: 0.5, evidenceCount: 1, supportingEpisodeCount: 1, contradictingEpisodeCount: 0,
    });
    const conclusion: ReasoningConclusion = {
      id: rid("cmp"), kind: "comparison", statement: "kA vs kB",
      evidenceRefs: [ref("semantic", "kA"), ref("semantic", "kB")],
      details: {
        knowledgeA: summary("kA", "pB"), knowledgeB: summary("kB", "pC"),
        sameSubject: true, samePredicate: true, sameObject: false,
        sharedSupportingEpisodeIds: [], sharedContradictingEpisodeIds: [],
        supportingOnlyInA: ["ep1"], supportingOnlyInB: [], identicalRecordedFields: false,
      },
    };
    const decision = system.decide({ bundle, reasoningResults: [resultFor(bundle, [conclusion])] });
    expect(typesOf(decision)).toContain("retrieve_memory");
    const evaluated = decision.candidates.find((c) => c.candidate.type === "retrieve_memory")!;
    if (evaluated.candidate.type !== "retrieve_memory") throw new Error("expected retrieve_memory");
    expect(evaluated.candidate.knowledgeIds).toEqual(["kA", "kB"]);
  });

  it("similar_pattern -> focus_attention on the target pattern", () => {
    const bundle = makeBundle({ patterns: [pattern("pA"), pattern("pNear")] });
    const conclusion: ReasoningConclusion = {
      id: rid("sim"), kind: "similar_pattern", statement: "similar",
      evidenceRefs: [ref("pattern", "pNear")],
      details: { patternId: "pNear", targetPatternId: "pA", distance: 0.05, threshold: 0.25, modality: "vision" },
    };
    const decision = system.decide({ bundle, reasoningResults: [resultFor(bundle, [conclusion])] });
    expect(typesOf(decision)).toContain("focus_attention");
    const evaluated = decision.candidates.find((c) => c.candidate.type === "focus_attention")!;
    if (evaluated.candidate.type !== "focus_attention") throw new Error("expected focus_attention");
    expect(evaluated.candidate.targetPatternId).toBe("pA");
  });

  it("disputed_evidence and contradiction -> investigate_uncertainty with distinct kinds", () => {
    const bundle = makeBundle({ semanticKnowledge: [knowledge({ id: "kD", status: "disputed" }), knowledge({ id: "k1" }), knowledge({ id: "k2", object: "pC" })] });
    const disputed: ReasoningConclusion = {
      id: rid("dis"), kind: "disputed_evidence", statement: "disputed",
      evidenceRefs: [ref("semantic", "kD")],
      details: { knowledgeId: "kD", subject: "pA", predicate: "followed_by", object: "pB", reasons: ["knowledge status is disputed"], supportingEpisodeIds: ["ep1"], contradictingEpisodeIds: ["ep2"], status: "disputed" },
    };
    const contradiction: ReasoningConclusion = {
      id: rid("con"), kind: "contradiction", statement: "contradiction",
      evidenceRefs: [ref("semantic", "k1"), ref("semantic", "k2")],
      details: { subject: "pA", predicate: "followed_by", objects: ["pB", "pC"], knowledgeIds: ["k1", "k2"] },
    };
    const decision = system.decide({ bundle, reasoningResults: [resultFor(bundle, [disputed, contradiction])] });
    const uncertainties = decision.candidates.filter((c) => c.candidate.type === "investigate_uncertainty");
    expect(uncertainties.length).toBe(2);
    const kinds = uncertainties.map((c) => (c.candidate.type === "investigate_uncertainty" ? c.candidate.uncertaintyKind : "")).sort();
    expect(kinds).toEqual(["contradiction", "disputed_evidence"]);
  });

  it("evidence_strength: insufficient/weak -> gather, moderate -> retrieve, strong goal-related -> propose_subgoal, strong unrelated -> focus", () => {
    const bundle = makeBundle({ semanticKnowledge: [knowledge({ id: "k1" })] });
    const strength = (level: "insufficient" | "weak" | "moderate" | "strong", refs: EvidenceReference[], sup = 0, con = 0): ReasoningConclusion => ({
      id: rid("str"), kind: "evidence_strength", statement: level, evidenceRefs: refs,
      details: {
        claim: { subject: "pA", predicate: "followed_by", object: "pB" }, level,
        supportingDistinctEpisodeCount: sup, contradictingDistinctEpisodeCount: con,
        supportingEpisodeIds: [], contradictingEpisodeIds: [],
        matchingKnowledgeIds: refs.length ? ["k1"] : [],
      },
    });
    const insufficient = system.decide({ bundle, reasoningResults: [resultFor(bundle, [strength("insufficient", [])])] });
    expect(typesOf(insufficient)).toContain("gather_evidence");
    const weak = system.decide({ bundle, reasoningResults: [resultFor(bundle, [strength("weak", [ref("semantic", "k1")], 1)])] });
    expect(typesOf(weak)).toContain("gather_evidence");
    const moderate = system.decide({ bundle, reasoningResults: [resultFor(bundle, [strength("moderate", [ref("semantic", "k1")], 2)])] });
    expect(typesOf(moderate)).toContain("retrieve_memory");
    const strongGoal = new DecisionSystem({ now: () => 5000 });
    const strong = strongGoal.decide({ bundle, reasoningResults: [resultFor(bundle, [strength("strong", [ref("semantic", "k1")], 5)])], goal: goal() });
    expect(typesOf(strong)).toContain("propose_subgoal");
    expect(strong.selectedCandidate.type).toBe("propose_subgoal");
    const strongNoGoal = system.decide({ bundle, reasoningResults: [resultFor(bundle, [strength("strong", [ref("semantic", "k1")], 5)])] });
    expect(typesOf(strongNoGoal)).toContain("focus_attention");
  });

  it("prediction: uncertain share -> investigate_uncertainty; confident share -> focus_attention; unavailable -> gather_evidence", () => {
    const bundle = makeBundle({ patterns: [pattern("pA"), pattern("pB")] });
    const prediction = (share: number): ReasoningConclusion => ({
      id: rid("pred"), kind: "prediction", statement: "prediction",
      evidenceRefs: [ref("pattern", "pA"), ref("pattern", "pB")],
      details: {
        previousPatternId: "pA", previousPatternId2: null, predictedPatternId: "pB",
        predictedProbability: share, totalOccurrences: 10,
        candidates: [{ patternId: "pB", occurrences: Math.round(share * 10) }], contextLength: 1, isObservedFact: false,
      },
    });
    const uncertain = system.decide({ bundle, reasoningResults: [resultFor(bundle, [prediction(0.4)])] });
    expect(typesOf(uncertain)).toContain("investigate_uncertainty");
    const confident = system.decide({ bundle, reasoningResults: [resultFor(bundle, [prediction(0.9)])] });
    expect(typesOf(confident)).toContain("focus_attention");

    const unavailable: ReasoningConclusion = {
      id: rid("unav"), kind: "prediction_unavailable", statement: "unavailable",
      evidenceRefs: [ref("pattern", "pA")],
      details: { previousPatternId: "pA", previousPatternId2: null },
    };
    const gathered = system.decide({ bundle, reasoningResults: [resultFor(bundle, [unavailable])] });
    expect(typesOf(gathered)).toContain("gather_evidence");
  });
});

describe("DecisionSystem provenance, scoring and selection", () => {
  it("preserves evidence provenance from conclusion to candidate to decision", () => {
    const bundle = makeBundle({ semanticKnowledge: [knowledge({ id: "k1" })], episodes: [episode("ep1", "pA")] });
    const conclusion = relationshipConclusion("pA", "pB", 1, [ref("semantic", "k1"), ref("episodic", "ep1")]);
    const result = resultFor(bundle, [conclusion]);
    const decision = new DecisionSystem({ now: () => 5000 }).decide({ bundle, reasoningResults: [result] });
    const evaluated = decision.candidates.find((c) => c.candidate.type === "investigate_relationship")!;
    expect(evaluated.candidate.evidenceRefs.map((r) => `${r.source}:${r.sourceId}`).sort()).toEqual(["episodic:ep1", "semantic:k1"]);
    expect(evaluated.candidate.conclusionIds).toEqual([conclusion.id]);
    expect(evaluated.candidate.reasoningResultIds).toEqual([result.id]);
    expect(decision.reasoningResultIds).toEqual([result.id]);
    expect(decision.bundleRetrievalId).toBe(bundle.retrievalId);
    expect(decision.evidenceRefs.map((r) => `${r.source}:${r.sourceId}`)).toContain("semantic:k1");
  });

  it("is deterministic for identical inputs (scores, ids, selection)", () => {
    const bundle = makeBundle({ semanticKnowledge: [knowledge({ id: "k1" })] });
    const input = { bundle, reasoningResults: [resultFor(bundle, [relationshipConclusion()], "rr-det")], goal: goal() };
    const first = new DecisionSystem({ now: () => 5000 }).decide(structuredClone(input));
    const second = new DecisionSystem({ now: () => 5000 }).decide(structuredClone(input));
    expect(second).toEqual(first);
  });

  it("goal relevance changes ranking: related candidate selected, unrelated ineligible at default threshold", () => {
    const bundle = makeBundle({
      semanticKnowledge: [
        knowledge({ id: "kRel", subject: "pA", object: "pB" }),
        knowledge({ id: "kUnrel", subject: "qX", object: "qY" }),
      ],
    });
    const conclusions = [
      relationshipConclusion("pA", "pB", 1, [ref("semantic", "kRel")]),
      relationshipConclusion("qX", "qY", 1, [ref("semantic", "kUnrel")]),
    ];
    const decision = new DecisionSystem({ now: () => 5000 }).decide({ bundle, reasoningResults: [resultFor(bundle, conclusions)], goal: goal() });
    expect(decision.selectedCandidate.type).toBe("investigate_relationship");
    if (decision.selectedCandidate.type !== "investigate_relationship") throw new Error("expected relationship");
    expect(decision.selectedCandidate.object).toBe("pB");
    const unrelated = decision.candidates.find((c) => c.candidate.type === "investigate_relationship" && (c.candidate.type === "investigate_relationship" && c.candidate.subject === "qX"))!;
    expect(unrelated.factors.goalRelevance).toBe(0);
    expect(unrelated.eligible).toBe(false);
    const related = decision.candidates.find((c) => c.candidate.type === "investigate_relationship" && (c.candidate.type === "investigate_relationship" && c.candidate.subject === "pA"))!;
    expect(related.factors.goalRelevance).toBeGreaterThan(0);
  });

  it("does not present ordinal strength or score as a probability", () => {
    const bundle = makeBundle({ semanticKnowledge: [knowledge({ id: "k1" })] });
    const conclusion: ReasoningConclusion = {
      id: rid("str"), kind: "evidence_strength", statement: "strong", evidenceRefs: [ref("semantic", "k1")],
      details: {
        claim: { subject: "pA", predicate: "followed_by", object: "pB" }, level: "strong",
        supportingDistinctEpisodeCount: 5, contradictingDistinctEpisodeCount: 0,
        supportingEpisodeIds: ["e1", "e2", "e3", "e4", "e5"], contradictingEpisodeIds: [], matchingKnowledgeIds: ["k1"],
      },
    };
    const decision = new DecisionSystem({ now: () => 5000 }).decide({ bundle, reasoningResults: [resultFor(bundle, [conclusion])] });
    for (const evaluated of decision.candidates) {
      expect(evaluated.factors.score).toBeGreaterThanOrEqual(0);
      expect(evaluated.factors.score).toBeLessThanOrEqual(1);
      expect(evaluated.factors).not.toHaveProperty("probability");
    }
    expect(decision.limitations.join(" ")).toContain("not calibrated probabilities");
  });

  it("contradiction penalizes non-uncertainty candidates and hard-blocks propose_subgoal", () => {
    const bundle = makeBundle({
      semanticKnowledge: [knowledge({ id: "k1" }), knowledge({ id: "k2", object: "pC" })],
    });
    const strong: ReasoningConclusion = {
      id: rid("str"), kind: "evidence_strength", statement: "strong", evidenceRefs: [ref("semantic", "k1")],
      details: {
        claim: { subject: "pA", predicate: "followed_by", object: "pB" }, level: "strong",
        supportingDistinctEpisodeCount: 5, contradictingDistinctEpisodeCount: 0,
        supportingEpisodeIds: ["e1"], contradictingEpisodeIds: [], matchingKnowledgeIds: ["k1"],
      },
    };
    const contradiction: ReasoningConclusion = {
      id: rid("con"), kind: "contradiction", statement: "contradiction",
      evidenceRefs: [ref("semantic", "k1"), ref("semantic", "k2")],
      details: { subject: "pA", predicate: "followed_by", objects: ["pB", "pC"], knowledgeIds: ["k1", "k2"] },
    };
    const rel = relationshipConclusion("pA", "pB", 1, [ref("semantic", "k1")]);
    const decision = new DecisionSystem({ now: () => 5000 }).decide({
      bundle, reasoningResults: [resultFor(bundle, [strong, contradiction, rel])], goal: goal(),
    });
    const propose = decision.candidates.find((c) => c.candidate.type === "propose_subgoal");
    expect(propose).toBeDefined();
    expect(propose!.eligible).toBe(false);
    expect(propose!.dispositionReason).toContain("Blocked by unresolved contradiction");
    expect(decision.selectedCandidate.type).toBe("investigate_uncertainty");
    for (const evaluated of decision.candidates) {
      if (evaluated.candidate.type === "investigate_uncertainty") {
        expect(evaluated.factors.contradictionPenalty).toBe(0);
      } else if (evaluated.candidate.type !== "await_evidence") {
        expect(evaluated.factors.contradictionPenalty).toBeGreaterThan(0);
      }
    }
  });

  it("await_evidence fallback: no reasoning results and unsupported-only candidates", () => {
    const bundle = makeBundle({ semanticKnowledge: [knowledge({ id: "k1" })] });
    const empty = new DecisionSystem({ now: () => 5000 }).decide({ bundle, reasoningResults: [] });
    expect(empty.selectedCandidate.type).toBe("await_evidence");
    expect(empty.explanation).toContain("await_evidence");

    const insufficient: ReasoningConclusion = {
      id: rid("str"), kind: "evidence_strength", statement: "insufficient", evidenceRefs: [],
      details: {
        claim: { subject: "pZ", predicate: "followed_by", object: "pQ" }, level: "insufficient",
        supportingDistinctEpisodeCount: 0, contradictingDistinctEpisodeCount: 0,
        supportingEpisodeIds: [], contradictingEpisodeIds: [], matchingKnowledgeIds: [],
      },
    };
    const decision = new DecisionSystem({ now: () => 5000 }).decide({ bundle, reasoningResults: [resultFor(bundle, [insufficient])] });
    const gather = decision.candidates.find((c) => c.candidate.type === "gather_evidence")!;
    expect(gather.candidate.evidenceRefs).toEqual([]);
    expect(gather.eligible).toBe(false);
    expect(gather.factors.score).toBeLessThanOrEqual(0.25);
    expect(decision.selectedCandidate.type).toBe("await_evidence");
  });

  it("deterministic tie-breaking by target key for equal scores", () => {
    const bundle = makeBundle({
      semanticKnowledge: [knowledge({ id: "kB", subject: "pA", object: "pB" }), knowledge({ id: "kC", subject: "pA", object: "pC" })],
    });
    const conclusions = [
      relationshipConclusion("pA", "pC", 1, [ref("semantic", "kC")]),
      relationshipConclusion("pA", "pB", 1, [ref("semantic", "kB")]),
    ];
    const input = { bundle, reasoningResults: [resultFor(bundle, conclusions)], config: { minSelectionUtility: 0.1 } };
    const decision = new DecisionSystem({ now: () => 5000 }).decide(input);
    const rels = decision.candidates.filter((c) => c.candidate.type === "investigate_relationship");
    expect(rels[0]!.factors.score).toBe(rels[1]!.factors.score);
    expect(decision.selectedCandidate.type).toBe("investigate_relationship");
    if (decision.selectedCandidate.type !== "investigate_relationship") throw new Error("expected relationship");
    expect(decision.selectedCandidate.object).toBe("pB");
    const again = new DecisionSystem({ now: () => 5000 }).decide(structuredClone(input));
    expect(again.selectedCandidate).toEqual(decision.selectedCandidate);
  });
});

describe("DecisionSystem deduplication", () => {
  it("prevents repeating the same selected decision for the same evidence set", () => {
    const bundle = makeBundle({ semanticKnowledge: [knowledge({ id: "k1" })] });
    const input = {
      bundle,
      reasoningResults: [resultFor(bundle, [relationshipConclusion()], "rr-dup")],
      config: { minSelectionUtility: 0.1 },
    };
    const system = new DecisionSystem({ now: () => 5000 });
    const first = system.decide(input);
    expect(first.selectedCandidate.type).toBe("investigate_relationship");
    expect(system.hasDecided(first.selectedDecisionKey)).toBe(true);

    const second = system.decide(input);
    expect(second.selectedCandidate.type).toBe("await_evidence");
    const deferred = second.deferredCandidates.find((d) => d.candidateType === "investigate_relationship");
    expect(deferred?.reason).toContain("Duplicate of previous decision");

    system.clearDecisionHistory();
    const third = system.decide(input);
    expect(third.selectedCandidate.type).toBe("investigate_relationship");
  });

  it("new evidence for the same goal/action/target permits reconsideration", () => {
    const bundle1 = makeBundle({ semanticKnowledge: [knowledge({ id: "k1" })] });
    const system = new DecisionSystem({ now: () => 5000 });
    const config = { minSelectionUtility: 0.1 };
    const first = system.decide({ bundle: bundle1, reasoningResults: [resultFor(bundle1, [relationshipConclusion()], "rr-a")], config });
    expect(first.selectedCandidate.type).toBe("investigate_relationship");

    const bundle2 = makeBundle({
      retrievalId: "bundle-2",
      semanticKnowledge: [knowledge({ id: "k1" })],
      episodes: [episode("ep2", "pA", 2000)],
    });
    const conclusion2 = relationshipConclusion("pA", "pB", 1, [ref("semantic", "k1"), ref("episodic", "ep2")]);
    const second = system.decide({ bundle: bundle2, reasoningResults: [resultFor(bundle2, [conclusion2], "rr-b")], config });
    expect(second.selectedCandidate.type).toBe("investigate_relationship");
    expect(second.selectedDecisionKey).not.toBe(first.selectedDecisionKey);
  });

  it("bounds decision history (FIFO eviction) without growing indefinitely", () => {
    const system = new DecisionSystem({ now: () => 5000, maxDecisionHistory: 2 });
    const make = (object: string, kid: string) => {
      const bundle = makeBundle({ semanticKnowledge: [knowledge({ id: kid, object })] });
      return system.decide({
        bundle,
        reasoningResults: [resultFor(bundle, [relationshipConclusion("pA", object, 1, [ref("semantic", kid)])], `rr-${kid}`)],
        config: { minSelectionUtility: 0.1 },
      });
    };
    const a = make("pB", "kA");
    make("pC", "kC");
    make("pD", "kD");
    expect(system.hasDecided(a.selectedDecisionKey)).toBe(false);
  });
});

describe("DecisionSystem validation, immutability and boundaries", () => {
  it("rejects malformed inputs with clear errors (no raw TypeErrors)", () => {
    const system = new DecisionSystem({ now: () => 5000 });
    const bundle = makeBundle({});
    expect(() => system.decide(null as unknown as never)).toThrow(/DecisionInput/);
    expect(() => system.decide({ bundle: null as unknown as never, reasoningResults: [] })).toThrow(/EvidenceBundle/);
    expect(() => system.decide({ bundle, reasoningResults: null as unknown as never })).toThrow(/reasoningResults/);
    expect(() => system.decide({ bundle, reasoningResults: [], config: { minSelectionUtility: 2 } })).toThrow(/minSelectionUtility/);
    expect(() => system.decide({ bundle, reasoningResults: [], config: { maxCandidates: 0 } })).toThrow(/maxCandidates/);

    const mismatched = resultFor(bundle, [], "rr-x");
    mismatched.bundleRetrievalId = "other-bundle";
    expect(() => system.decide({ bundle, reasoningResults: [mismatched] })).toThrow(/provenance mismatch/);

    const unknownKind = resultFor(bundle, [{
      id: "bad-1", kind: "mind_reading", statement: "?", evidenceRefs: [], details: {},
    } as unknown as ReasoningConclusion]);
    expect(() => system.decide({ bundle, reasoningResults: [unknownKind] })).toThrow(/unknown conclusion kind/);

    const badRefs = resultFor(bundle, [{
      id: "bad-2", kind: "relationship", statement: "?", evidenceRefs: [{ source: "", sourceId: "" }],
      details: { from: "pA", predicate: "followed_by", to: "pB", depth: 1 },
    } as unknown as ReasoningConclusion]);
    expect(() => system.decide({ bundle, reasoningResults: [badRefs] })).toThrow(/malformed evidence reference/);
  });

  it("does not mutate caller-owned bundle, reasoning results or goal", () => {
    const bundle = makeBundle({ semanticKnowledge: [knowledge({ id: "k1" })], episodes: [episode("ep1", "pA")] });
    const g = goal();
    const result = resultFor(bundle, [relationshipConclusion()]);
    const input = { bundle, reasoningResults: [result], goal: g };
    const before = JSON.stringify(input);
    const decision = new DecisionSystem({ now: () => 5000 }).decide(input);
    expect(JSON.stringify(input)).toBe(before);
    // Mutating the returned decision must not mutate the caller's conclusion refs.
    decision.selectedCandidate.evidenceRefs.push(ref("semantic", "injected"));
    expect(JSON.stringify(input)).toBe(before);
  });

  it("only produces internal cognitive intentions; no external execution vocabulary", () => {
    const allowed: CandidateActionType[] = [
      "focus_attention", "retrieve_memory", "investigate_relationship",
      "investigate_uncertainty", "gather_evidence", "propose_subgoal", "await_evidence",
    ];
    const bundle = makeBundle({ semanticKnowledge: [knowledge({ id: "k1" })] });
    const decision = new DecisionSystem({ now: () => 5000 }).decide({
      bundle, reasoningResults: [resultFor(bundle, [relationshipConclusion()])], config: { minSelectionUtility: 0.1 },
    });
    for (const evaluated of decision.candidates) {
      expect(allowed).toContain(evaluated.candidate.type);
    }
    const serialized = JSON.stringify(decision);
    for (const forbidden of ["command", "shell", "exec(", "spawn", "http://", "https://", "child_process"]) {
      expect(serialized.toLowerCase()).not.toContain(forbidden);
    }
  });
});

describe("DecisionSystem remediation: scoring identity and safeguards", () => {
  it("completed goal contributes zero goal relevance and no active selection", () => {
    const bundle = makeBundle({ semanticKnowledge: [knowledge({ id: "k1" })] });
    const completed = goal({ progress: 1, status: "completed" });
    const decision = new DecisionSystem({ now: () => 5000 }).decide({
      bundle, reasoningResults: [resultFor(bundle, [relationshipConclusion()])], goal: completed,
    });
    const rel = decision.candidates.find((c) => c.candidate.type === "investigate_relationship")!;
    expect(rel.factors.goalRelevance).toBe(0);
    expect(decision.selectedCandidate.type).toBe("await_evidence");
  });

  it("golden score arithmetic matches the documented formula exactly", () => {
    const bundle = makeBundle({
      semanticKnowledge: [knowledge({ id: "k1" })],
      episodes: [episode("ep1", "pA")],
    });
    const conclusion = relationshipConclusion("pA", "pB", 1, [ref("semantic", "k1"), ref("episodic", "ep1")]);
    const decision = new DecisionSystem({ now: () => 5000 }).decide({
      bundle, reasoningResults: [resultFor(bundle, [conclusion])], goal: goal(),
    });
    const rel = decision.candidates.find((c) => c.candidate.type === "investigate_relationship")!;
    // G=0.5 (subject overlaps goal pattern), E=0.6 (2 distinct refs),
    // R=0.8 (depth 1), U=0.4 (relationship), C=0, K=0.4 (relationship)
    expect(rel.factors.goalRelevance).toBe(0.5);
    expect(rel.factors.evidenceSupport).toBe(0.6);
    expect(rel.factors.reasoningStrength).toBe(0.8);
    expect(rel.factors.uncertaintyValue).toBe(0.4);
    expect(rel.factors.contradictionPenalty).toBe(0);
    expect(rel.factors.cognitiveCost).toBe(0.4);
    expect(rel.factors.score).toBeCloseTo(0.35 * 0.5 + 0.30 * 0.6 + 0.20 * 0.8 + 0.15 * 0.4 - 0.15 * 0.4, 10);
    expect(rel.factors.score).toBeCloseTo(0.515, 10);
  });

  it("strong contradiction blocks focus on contested target but not retrieve/gather evidence resolution", () => {
    const bundle = makeBundle({
      semanticKnowledge: [knowledge({ id: "k1" }), knowledge({ id: "k2", object: "pC" }), knowledge({ id: "kA" }), knowledge({ id: "kB", object: "pC" })],
      episodes: [episode("ep1", "pA")],
    });
    const strongFocus: ReasoningConclusion = {
      id: rid("str"), kind: "evidence_strength", statement: "strong",
      evidenceRefs: [ref("semantic", "k1"), ref("episodic", "ep1")],
      details: {
        claim: { subject: "pA", predicate: "followed_by", object: "pB" }, level: "strong",
        supportingDistinctEpisodeCount: 5, contradictingDistinctEpisodeCount: 0,
        supportingEpisodeIds: ["ep1"], contradictingEpisodeIds: [], matchingKnowledgeIds: ["k1"],
      },
    };
    const contradiction: ReasoningConclusion = {
      id: rid("con"), kind: "contradiction", statement: "contradiction",
      evidenceRefs: [ref("semantic", "k1"), ref("semantic", "k2")],
      details: { subject: "pA", predicate: "followed_by", objects: ["pB", "pC"], knowledgeIds: ["k1", "k2"] },
    };
    const summary = (id: string, object: string) => ({
      id, subject: "pA", predicate: "followed_by", object, status: "candidate" as const,
      confidence: 0.5, evidenceCount: 1, supportingEpisodeCount: 1, contradictingEpisodeCount: 0,
    });
    const comparison: ReasoningConclusion = {
      id: rid("cmp"), kind: "comparison", statement: "cmp",
      evidenceRefs: [ref("semantic", "kA"), ref("semantic", "kB")],
      details: {
        knowledgeA: summary("kA", "pB"), knowledgeB: summary("kB", "pC"),
        sameSubject: true, samePredicate: true, sameObject: false,
        sharedSupportingEpisodeIds: [], sharedContradictingEpisodeIds: [],
        supportingOnlyInA: ["ep1"], supportingOnlyInB: [], identicalRecordedFields: false,
      },
    };
    const weak: ReasoningConclusion = {
      id: rid("str"), kind: "evidence_strength", statement: "weak",
      evidenceRefs: [ref("semantic", "k1")],
      details: {
        claim: { subject: "pA", predicate: "followed_by", object: "pB" }, level: "weak",
        supportingDistinctEpisodeCount: 1, contradictingDistinctEpisodeCount: 2,
        supportingEpisodeIds: ["ep1"], contradictingEpisodeIds: ["epX"], matchingKnowledgeIds: ["k1"],
      },
    };
    const decision = new DecisionSystem({ now: () => 5000 }).decide({
      bundle,
      reasoningResults: [resultFor(bundle, [strongFocus, contradiction, comparison, weak])],
      config: { minSelectionUtility: 0.1 },
    });
    const focus = decision.candidates.find((c) => c.candidate.type === "focus_attention")!;
    expect(focus.eligible).toBe(false);
    expect(focus.dispositionReason).toContain("directly disputed/contradicted");
    const retrieve = decision.candidates.find((c) => c.candidate.type === "retrieve_memory")!;
    expect(retrieve.eligible).toBe(true);
    expect(retrieve.dispositionReason).not.toContain("directly disputed");
    expect(retrieve.factors.contradictionPenalty).toBe(0.25);
    const gather = decision.candidates.find((c) => c.candidate.type === "gather_evidence")!;
    expect(gather.eligible).toBe(true);
    expect(gather.factors.contradictionPenalty).toBe(0.25);
    const uncertainty = decision.candidates.find(
      (c) => c.candidate.type === "investigate_uncertainty" && c.candidate.uncertaintyKind === "contradiction",
    )!;
    expect(uncertainty.eligible).toBe(true);
    expect(uncertainty.factors.contradictionPenalty).toBe(0);
    expect(decision.limitations.join(" ")).toContain("focus_attention on a directly disputed/contradicted pattern is blocked");
  });

  it("without contradiction the same strong claim focus is eligible and selected", () => {
    const bundle = makeBundle({
      semanticKnowledge: [knowledge({ id: "k1" })],
      episodes: [episode("ep1", "pA")],
    });
    const strong: ReasoningConclusion = {
      id: rid("str"), kind: "evidence_strength", statement: "strong",
      evidenceRefs: [ref("semantic", "k1"), ref("episodic", "ep1")],
      details: {
        claim: { subject: "pA", predicate: "followed_by", object: "pB" }, level: "strong",
        supportingDistinctEpisodeCount: 5, contradictingDistinctEpisodeCount: 0,
        supportingEpisodeIds: ["ep1"], contradictingEpisodeIds: [], matchingKnowledgeIds: ["k1"],
      },
    };
    const decision = new DecisionSystem({ now: () => 5000 }).decide({
      bundle, reasoningResults: [resultFor(bundle, [strong])],
    });
    expect(decision.selectedCandidate.type).toBe("focus_attention");
  });

  it("merges equivalent candidates preserving all provenance with max (not summed) strength", () => {
    const bundle = makeBundle({
      semanticKnowledge: [knowledge({ id: "k1" }), knowledge({ id: "k2" })],
      episodes: [episode("ep9", "pA", 2000)],
    });
    const c1 = relationshipConclusion("pA", "pB", 1, [ref("semantic", "k1")]);
    const c2 = relationshipConclusion("pA", "pB", 3, [ref("semantic", "k2"), ref("episodic", "ep9")]);
    const decision = new DecisionSystem({ now: () => 5000 }).decide({
      bundle,
      reasoningResults: [resultFor(bundle, [c1], "rr-m1"), resultFor(bundle, [c2], "rr-m2")],
      config: { minSelectionUtility: 0.1 },
    });
    const rels = decision.candidates.filter((c) => c.candidate.type === "investigate_relationship");
    expect(rels.length).toBe(1);
    const merged = rels[0]!.candidate;
    if (merged.type !== "investigate_relationship") throw new Error("expected investigate_relationship");
    expect(merged.evidenceRefs.map((r) => `${r.source}:${r.sourceId}`).sort()).toEqual(["episodic:ep9", "semantic:k1", "semantic:k2"]);
    expect(merged.knowledgeIds).toEqual(["k1", "k2"]);
    expect(merged.conclusionIds).toEqual([c1.id, c2.id].sort());
    expect(merged.reasoningResultIds).toEqual(["rr-m1", "rr-m2"]);
    expect(rels[0]!.factors.reasoningStrength).toBe(0.8);
  });

  it("payload-distinct candidates have distinct identities; equivalent payloads collide only when identical", () => {
    const system = new DecisionSystem({ now: () => 5000 });
    const base = {
      id: "candidate-x", goalId: "goal-1", reasoningResultIds: ["rr-1"], conclusionIds: ["c-1"],
      reason: "r", limitations: [], metadata: {},
    };
    const focus = (concept: string | null, refs: EvidenceReference[]): CandidateAction => ({
      ...base, type: "focus_attention", targetPatternId: "pA", targetConceptId: concept, evidenceRefs: refs,
    });
    const focusC1 = focus("c1", [ref("pattern", "pA")]);
    const focusC2 = focus("c2", [ref("pattern", "pA")]);
    expect(system.decisionKeyFor(focusC1)).not.toBe(system.decisionKeyFor(focusC2));
    const reorderedDupRefs = focus("c1", [ref("pattern", "pA"), ref("pattern", "pA"), ref("episodic", "ep1")]);
    const orderedRefs = focus("c1", [ref("episodic", "ep1"), ref("pattern", "pA")]);
    expect(system.decisionKeyFor(reorderedDupRefs)).toBe(system.decisionKeyFor(orderedRefs));

    const retrieve = (knowledgeIds: string[]): CandidateAction => ({
      ...base, type: "retrieve_memory", targetPatternId: "pA", targetConceptId: null,
      knowledgeIds, evidenceRefs: [ref("semantic", "k1")],
    });
    expect(system.decisionKeyFor(retrieve(["k1", "k2"]))).not.toBe(system.decisionKeyFor(retrieve(["k1"])));
    expect(system.decisionKeyFor(retrieve(["k2", "k1", "k1"]))).toBe(system.decisionKeyFor(retrieve(["k1", "k2"])));

    const otherGoal: CandidateAction = { ...focusC1, goalId: "goal-2" };
    expect(system.decisionKeyFor(otherGoal)).not.toBe(system.decisionKeyFor(focusC1));
  });

  it("two strong claims with different objects produce distinct propose_subgoal candidates", () => {
    const bundle = makeBundle({ semanticKnowledge: [knowledge({ id: "k1" }), knowledge({ id: "k2", object: "pC" })] });
    const strong = (object: string, kid: string): ReasoningConclusion => ({
      id: rid("str"), kind: "evidence_strength", statement: "strong",
      evidenceRefs: [ref("semantic", kid)],
      details: {
        claim: { subject: "pA", predicate: "followed_by", object }, level: "strong",
        supportingDistinctEpisodeCount: 5, contradictingDistinctEpisodeCount: 0,
        supportingEpisodeIds: ["e1"], contradictingEpisodeIds: [], matchingKnowledgeIds: [kid],
      },
    });
    const decision = new DecisionSystem({ now: () => 5000 }).decide({
      bundle,
      reasoningResults: [resultFor(bundle, [strong("pB", "k1"), strong("pC", "k2")])],
      goal: goal(),
    });
    const proposes = decision.candidates.filter((c) => c.candidate.type === "propose_subgoal");
    expect(proposes.length).toBe(2);
    const descriptions = proposes.map((p) => (p.candidate.type === "propose_subgoal" ? p.candidate.description : "")).sort();
    expect(descriptions[0]).toContain("pB");
    expect(descriptions[1]).toContain("pC");
  });

  it("moderate evidence with contradicting episodes generates both uncertainty and retrieval candidates", () => {
    const bundle = makeBundle({ semanticKnowledge: [knowledge({ id: "k1" })] });
    const moderate: ReasoningConclusion = {
      id: rid("str"), kind: "evidence_strength", statement: "moderate",
      evidenceRefs: [ref("semantic", "k1")],
      details: {
        claim: { subject: "pA", predicate: "followed_by", object: "pB" }, level: "moderate",
        supportingDistinctEpisodeCount: 2, contradictingDistinctEpisodeCount: 1,
        supportingEpisodeIds: ["e1", "e2"], contradictingEpisodeIds: ["e3"], matchingKnowledgeIds: ["k1"],
      },
    };
    const decision = new DecisionSystem({ now: () => 5000 }).decide({
      bundle, reasoningResults: [resultFor(bundle, [moderate])], config: { minSelectionUtility: 0.1 },
    });
    expect(typesOf(decision)).toContain("investigate_uncertainty");
    expect(typesOf(decision)).toContain("retrieve_memory");
    const uncertainty = decision.candidates.find(
      (c) => c.candidate.type === "investigate_uncertainty" && c.candidate.uncertaintyKind === "evidence_strength",
    )!;
    expect(uncertainty).toBeDefined();
  });

  it("seeded previousDecisionKeys suppress the seeded decision; zero capacity disables deduplication", () => {
    const bundle = makeBundle({ semanticKnowledge: [knowledge({ id: "k1" })] });
    const input = {
      bundle,
      reasoningResults: [resultFor(bundle, [relationshipConclusion()], "rr-seed")],
      config: { minSelectionUtility: 0.1 },
    };
    const first = new DecisionSystem({ now: () => 5000 }).decide(input);
    expect(first.selectedCandidate.type).toBe("investigate_relationship");

    const seeded = new DecisionSystem({ now: () => 5000, previousDecisionKeys: [first.selectedDecisionKey] });
    const second = seeded.decide(input);
    expect(second.selectedCandidate.type).toBe("await_evidence");
    expect(second.deferredCandidates[0]!.reason).toContain("Duplicate of previous decision restored");

    const noHistory = new DecisionSystem({ now: () => 5000, maxDecisionHistory: 0 });
    const a = noHistory.decide(input);
    const b = noHistory.decide(input);
    expect(a.selectedCandidate.type).toBe("investigate_relationship");
    expect(b.selectedCandidate.type).toBe("investigate_relationship");
    expect(noHistory.hasDecided(a.selectedDecisionKey)).toBe(false);
  });

  it("maxCandidates truncation keeps deferredCandidates referencing only returned candidates", () => {
    const bundle = makeBundle({
      semanticKnowledge: [
        knowledge({ id: "k1" }), knowledge({ id: "k2", object: "pC" }),
        knowledge({ id: "kA" }), knowledge({ id: "kB", object: "pC" }),
        knowledge({ id: "kD", status: "disputed" }),
      ],
      patterns: [pattern("pA"), pattern("pNear")],
    });
    const summary = (id: string, object: string) => ({
      id, subject: "pA", predicate: "followed_by", object, status: "candidate" as const,
      confidence: 0.5, evidenceCount: 1, supportingEpisodeCount: 1, contradictingEpisodeCount: 0,
    });
    const conclusions: ReasoningConclusion[] = [
      relationshipConclusion("pA", "pB", 1, [ref("semantic", "k1")]),
      {
        id: rid("cmp"), kind: "comparison", statement: "cmp",
        evidenceRefs: [ref("semantic", "kA"), ref("semantic", "kB")],
        details: {
          knowledgeA: summary("kA", "pB"), knowledgeB: summary("kB", "pC"),
          sameSubject: true, samePredicate: true, sameObject: false,
          sharedSupportingEpisodeIds: [], sharedContradictingEpisodeIds: [],
          supportingOnlyInA: ["ep1"], supportingOnlyInB: [], identicalRecordedFields: false,
        },
      },
      {
        id: rid("sim"), kind: "similar_pattern", statement: "sim",
        evidenceRefs: [ref("pattern", "pNear")],
        details: { patternId: "pNear", targetPatternId: "pA", distance: 0.05, threshold: 0.25, modality: "vision" },
      },
      {
        id: rid("dis"), kind: "disputed_evidence", statement: "disputed",
        evidenceRefs: [ref("semantic", "kD")],
        details: { knowledgeId: "kD", subject: "pA", predicate: "followed_by", object: "pB", reasons: ["disputed"], supportingEpisodeIds: ["ep1"], contradictingEpisodeIds: [], status: "disputed" },
      },
    ];
    const decision = new DecisionSystem({ now: () => 5000 }).decide({
      bundle,
      reasoningResults: [resultFor(bundle, conclusions)],
      config: { minSelectionUtility: 0.1, maxCandidates: 2 },
    });
    expect(decision.candidates.length).toBe(2);
    expect(decision.candidates.map((c) => c.candidate.id)).toContain(decision.selectedCandidate.id);
    const returnedIds = new Set(decision.candidates.map((c) => c.candidate.id));
    for (const deferred of decision.deferredCandidates) {
      expect(returnedIds.has(deferred.candidateId)).toBe(true);
    }
    expect(decision.metadata.omittedCandidateCount).toBeGreaterThan(0);
    expect(decision.limitations.join(" ")).toContain("omitted from candidates[] by the maxCandidates cap");
  });
});


