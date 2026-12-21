import { describe, it, expect, expectTypeOf } from "vitest";

import { ReasoningEngine } from "../../../src/cognition/reasoning/ReasoningEngine.js";
import type {
  EvidenceBundle,
  EvidenceReference,
  ReasoningConclusion,
  RelationshipConclusion,
  RelationshipConclusionDetails,
  SimilarPatternConclusion,
  DisputedEvidenceConclusion,
  ContradictionConclusion,
  EvidenceStrengthConclusion,
} from "../../../src/cognition/reasoning/types.js";
import { DEFAULT_EVIDENCE_LIMITS } from "../../../src/cognition/reasoning/types.js";
import type { SemanticKnowledge } from "../../../src/memory/SemanticMemory.js";
import type { StoredPattern } from "../../../src/memory/PatternStore.js";
import { PredictionSystem } from "../../../src/cognition/prediction/PredictionSystem.js";
import { ConceptFormation } from "../../../src/cognition/concept-formation/ConceptFormation.js";
import type { ConsolidatedMemory } from "../../../src/memory/MemoryConsolidation.js";

function ref(source: EvidenceReference["source"], sourceId: string): EvidenceReference {
  return { source, sourceId, retrievedAt: 1000 };
}

function knowledge(overrides: Partial<SemanticKnowledge>): SemanticKnowledge {
  return {
    id: "k1",
    subject: "pA",
    predicate: "followed_by",
    object: "pB",
    createdAt: 100,
    updatedAt: 200,
    supportingEpisodeIds: ["ep1"],
    contradictingEpisodeIds: [],
    evidenceCount: 1,
    confidence: 0.5,
    source: "test",
    status: "candidate",
    ...overrides,
  };
}

function pattern(id: string, centroid: number[], modality: StoredPattern["modality"] = "vision"): StoredPattern {
  return { id, modality, centroid, encounters: 1, familiarity: 0.5, lastSeenAt: 100 };
}

function makeBundle(overrides: Partial<EvidenceBundle> = {}): EvidenceBundle {
  const semanticKnowledge = overrides.semanticKnowledge ?? [];
  const patterns = overrides.patterns ?? [];
  const consolidatedMemories = overrides.consolidatedMemories ?? [];
  const generated: EvidenceReference[] = [
    ...semanticKnowledge.map((k) => ref("semantic", k.id)),
    ...patterns.map((p) => ref("pattern", p.id)),
    ...consolidatedMemories.map((m) => ref("consolidated", m.id)),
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
    retrievalId: "bundle-1",
    retrievedAt: 1000,
    goal: null,
    currentEpisode: null,
    episodes: [],
    concepts: [],
    workingMemoryEntries: [],
    sourceStatus: [],
    limitations: [],
    limits: { ...DEFAULT_EVIDENCE_LIMITS },
    ...overrides,
    semanticKnowledge,
    patterns,
    consolidatedMemories,
    references,
  };
}

function relationshipsOf(conclusions: ReasoningConclusion[]): RelationshipConclusion[] {
  return conclusions.filter((c): c is RelationshipConclusion => c.kind === "relationship");
}

function similarOf(conclusions: ReasoningConclusion[]): SimilarPatternConclusion[] {
  return conclusions.filter((c): c is SimilarPatternConclusion => c.kind === "similar_pattern");
}

function disputedOf(conclusions: ReasoningConclusion[]): DisputedEvidenceConclusion[] {
  return conclusions.filter((c): c is DisputedEvidenceConclusion => c.kind === "disputed_evidence");
}

function contradictionsOf(conclusions: ReasoningConclusion[]): ContradictionConclusion[] {
  return conclusions.filter((c): c is ContradictionConclusion => c.kind === "contradiction");
}

function strengthOf(conclusions: ReasoningConclusion[]): EvidenceStrengthConclusion[] {
  return conclusions.filter((c): c is EvidenceStrengthConclusion => c.kind === "evidence_strength");
}

describe("ReasoningEngine.traverseRelationships", () => {
  const engine = new ReasoningEngine();
  const bundle = makeBundle({
    semanticKnowledge: [
      knowledge({ id: "kAB", subject: "pA", predicate: "followed_by", object: "pB" }),
      knowledge({ id: "kBC", subject: "pB", predicate: "followed_by", object: "pC" }),
      knowledge({ id: "kCA", subject: "pC", predicate: "followed_by", object: "pA" }),
      knowledge({ id: "kBD", subject: "pB", predicate: "associated_with", object: "cD" }),
    ],
  });

  it("traverses to the requested depth with provenance", () => {
    const shallow = engine.traverseRelationships(bundle, { subjectId: "pA", maxDepth: 1 });
    expect(shallow.conclusions.length).toBe(1);
    const shallowRel = relationshipsOf(shallow.conclusions);
    expect(shallowRel[0]!.details).toMatchObject({ from: "pA", to: "pB", depth: 1 });
    expect(shallowRel[0]!.evidenceRefs[0]).toMatchObject({ source: "semantic", sourceId: "kAB" });

    const deep = engine.traverseRelationships(bundle, { subjectId: "pA", maxDepth: 2 });
    expect(relationshipsOf(deep.conclusions).map((c) => c.details.to)).toEqual(expect.arrayContaining(["pB", "pC", "cD"]));
  });

  it("prevents cycles and terminates", () => {
    const result = engine.traverseRelationships(bundle, { subjectId: "pA", maxDepth: 10 });
    // A->B, B->C, B->cD, C->A: the cycle edge is reported once, A is not re-expanded.
    expect(result.conclusions.length).toBe(4);
    const targets = relationshipsOf(result.conclusions).map((c) => c.details.to);
    expect(targets.filter((t) => t === "pA").length).toBe(1);
  });

  it("filters by predicate and validates input", () => {
    const filtered = engine.traverseRelationships(bundle, { subjectId: "pA", predicate: "associated_with", maxDepth: 3 });
    expect(filtered.conclusions).toEqual([]);
    expect(filtered.limitations.join(" ")).toContain("No relationships");

    expect(() => engine.traverseRelationships(bundle, { subjectId: "" })).toThrow(/subjectId/);
    expect(() => engine.traverseRelationships(bundle, { subjectId: "pA", maxDepth: 11 })).toThrow(/maxDepth/);
    expect(() => engine.traverseRelationships(null as unknown as EvidenceBundle, { subjectId: "pA" })).toThrow(/EvidenceBundle/);
  });

  it("traverses consolidated sequence edges with consolidated provenance", () => {
    const consolidated: ConsolidatedMemory = {
      id: "cm1", type: "pattern_sequence", patternId: "pA", subjectPatternId: "pA", predicate: "followed_by",
      objectPatternId: "pB", episodeCount: 2, firstObservedAt: 1, lastObservedAt: 2, avgFamiliarity: null,
      avgAttention: null, avgPredictionError: null, successorPatternId: "pB", successorCount: 2,
      sourceEpisodeIds: [], timeRangeStart: 1, timeRangeEnd: 2, consolidatedAt: 3, evidenceCount: 2,
    };
    const b = makeBundle({ consolidatedMemories: [consolidated] });
    const result = engine.traverseRelationships(b, { subjectId: "pA", maxDepth: 1 });
    expect(result.conclusions.length).toBe(1);
    expect(result.conclusions[0]!.evidenceRefs[0]).toMatchObject({ source: "consolidated", sourceId: "cm1" });
  });
});

describe("ReasoningEngine.compareEvidence", () => {
  it("reports shared and differing evidence without claiming equivalence", () => {
    const engine = new ReasoningEngine();
    const bundle = makeBundle({
      semanticKnowledge: [
        knowledge({ id: "kA", supportingEpisodeIds: ["ep1", "ep2"], contradictingEpisodeIds: ["ep9"] }),
        knowledge({ id: "kB", object: "pC", confidence: 0.9, supportingEpisodeIds: ["ep2", "ep3"] }),
      ],
    });
    const result = engine.compareEvidence(bundle, { knowledgeIdA: "kA", knowledgeIdB: "kB" });
    expect(result.conclusions.length).toBe(1);
    const comparison = result.conclusions[0]!;
    if (comparison.kind !== "comparison") throw new Error("expected comparison conclusion");
    const details = comparison.details;
    expect(details.sameSubject).toBe(true);
    expect(details.sameObject).toBe(false);
    expect(details.sharedSupportingEpisodeIds).toEqual(["ep2"]);
    expect(details.supportingOnlyInA).toEqual(["ep1"]);
    expect(details.identicalRecordedFields).toBe(false);
    expect(result.conclusions[0]!.evidenceRefs.map((r) => r.sourceId).sort()).toEqual(["kA", "kB"]);

    expect(() => engine.compareEvidence(bundle, { knowledgeIdA: "kA", knowledgeIdB: "missing" })).toThrow(/not present/);
  });
});

describe("ReasoningEngine.findSimilarPatterns", () => {
  const bundle = makeBundle({
    patterns: [
      pattern("pA", [0, 0, 0]),
      pattern("pNear", [0.05, 0.05, 0.05]),
      pattern("pFar", [2, 2, 2]),
      pattern("pAudio", [0, 0, 0], "audio"),
      pattern("pDim", [0, 0]),
    ],
  });

  it("returns similar patterns with distance, respecting modality and dimensionality", () => {
    const formation = new ConceptFormation({ similarityThreshold: 0.25 });
    const engine = new ReasoningEngine({ conceptFormation: formation });
    const result = engine.findSimilarPatterns(bundle, { patternId: "pA" });
    const similar = similarOf(result.conclusions);
    expect(similar.map((c) => c.details.patternId)).toEqual(["pNear"]);
    const details = similar[0]!.details;
    expect(details.distance).toBeCloseTo(0.05, 10);
    expect(details.threshold).toBe(0.25);
    expect(similar[0]!.evidenceRefs[0]).toMatchObject({ source: "pattern", sourceId: "pNear" });
  });

  it("respects an explicit threshold and validates input", () => {
    const engine = new ReasoningEngine();
    const strict = engine.findSimilarPatterns(bundle, { patternId: "pA", threshold: 0.01 });
    expect(strict.conclusions).toEqual([]);
    expect(strict.limitations.join(" ")).toContain("threshold");

    expect(() => engine.findSimilarPatterns(bundle, { patternId: "missing" })).toThrow(/not present/);
    expect(() => engine.findSimilarPatterns(bundle, { patternId: "pA", threshold: 0 })).toThrow(/threshold/);
  });
});

describe("ReasoningEngine.identifyContradictions", () => {
  const engine = new ReasoningEngine();

  it("does not treat multiple successors as contradictions by default", () => {
    const bundle = makeBundle({
      semanticKnowledge: [
        knowledge({ id: "k1", subject: "pA", object: "pB" }),
        knowledge({ id: "k2", subject: "pA", object: "pC" }),
      ],
    });
    const result = engine.identifyContradictions(bundle, {});
    expect(result.conclusions.filter((c) => c.kind === "contradiction")).toEqual([]);
    expect(result.limitations.join(" ")).toContain("functional");
  });

  it("flags contradictions only for caller-declared functional predicates", () => {
    const bundle = makeBundle({
      semanticKnowledge: [
        knowledge({ id: "k1", subject: "pA", object: "pB" }),
        knowledge({ id: "k2", subject: "pA", object: "pC" }),
      ],
    });
    const result = engine.identifyContradictions(bundle, { functionalPredicates: ["followed_by"] });
    const contradictions = contradictionsOf(result.conclusions);
    expect(contradictions.length).toBe(1);
    expect(contradictions[0]!.details.objects).toEqual(["pB", "pC"]);
    expect(contradictions[0]!.evidenceRefs.map((r) => r.sourceId).sort()).toEqual(["k1", "k2"]);
  });

  it("flags disputed and internally conflicting evidence with provenance", () => {
    const bundle = makeBundle({
      semanticKnowledge: [
        knowledge({ id: "kD", status: "disputed", supportingEpisodeIds: ["ep1"], contradictingEpisodeIds: ["ep2"] }),
        knowledge({ id: "kBoth", subject: "pX", supportingEpisodeIds: ["ep1"], contradictingEpisodeIds: ["ep1"] }),
        knowledge({ id: "kOk", subject: "pY" }),
      ],
    });
    const result = engine.identifyContradictions(bundle, {});
    const disputed = disputedOf(result.conclusions);
    expect(disputed.map((c) => c.details.knowledgeId).sort()).toEqual(["kBoth", "kD"]);
    for (const conclusion of disputed) {
      expect(conclusion.evidenceRefs.length).toBe(1);
    }
  });
});

describe("ReasoningEngine.assessEvidenceStrength", () => {
  const engine = new ReasoningEngine();

  it("counts distinct episodes, not repeated processing of one episode", () => {
    const bundle = makeBundle({
      semanticKnowledge: [
        knowledge({ id: "k1", supportingEpisodeIds: ["ep1", "ep2"] }),
        knowledge({ id: "k2", supportingEpisodeIds: ["ep2", "ep3"] }),
      ],
    });
    const result = engine.assessEvidenceStrength(bundle, { subject: "pA", predicate: "followed_by", object: "pB" });
    const details = strengthOf(result.conclusions)[0]!.details;
    expect(details.level).toBe("moderate");
    expect(details.supportingDistinctEpisodeCount).toBe(3);
    expect(details.supportingEpisodeIds).toEqual(["ep1", "ep2", "ep3"]);
    expect(details).not.toHaveProperty("probability");
    expect(result.limitations.join(" ")).toContain("not a calibrated probability");
  });

  it("returns insufficient evidence when nothing matches", () => {
    const bundle = makeBundle({ semanticKnowledge: [knowledge({ id: "k1" })] });
    const result = engine.assessEvidenceStrength(bundle, { subject: "pZ", predicate: "followed_by", object: "pQ" });
    expect(strengthOf(result.conclusions)[0]!.details.level).toBe("insufficient");
    expect(result.conclusions[0]!.evidenceRefs).toEqual([]);
    expect(result.limitations.join(" ")).toContain("insufficient");
  });

  it("downgrades strength when contradicting evidence rivals supporting evidence", () => {
    const bundle = makeBundle({
      semanticKnowledge: [
        knowledge({ id: "k1", supportingEpisodeIds: ["ep1", "ep2"], contradictingEpisodeIds: ["ep8", "ep9"] }),
      ],
    });
    const result = engine.assessEvidenceStrength(bundle, { subject: "pA", predicate: "followed_by", object: "pB" });
    expect(strengthOf(result.conclusions)[0]!.details.level).toBe("weak");

    expect(() => engine.assessEvidenceStrength(bundle, { subject: "", predicate: "followed_by", object: "pB" })).toThrow(/claim/);
  });
});

describe("ReasoningEngine.projectSequence", () => {
  function trainedSystem(): PredictionSystem {
    const system = new PredictionSystem(undefined, 2);
    for (const id of ["A", "B", "A", "B", "A"]) system.observe(id);
    return system;
  }

  it("projects from learned transitions without claiming observed fact and without mutating prediction state", () => {
    const system = trainedSystem();
    const before = system.predictNext({ previousPatternId: "B", previousPatternId2: "A" });
    expect(before?.predictedPatternId).toBe("A");

    const engine = new ReasoningEngine({ predictionSystem: system });
    const bundle = makeBundle({ patterns: [pattern("A", [0]), pattern("B", [1])] });
    const result = engine.projectSequence(bundle, { previousPatternId: "B", previousPatternId2: "A" });

    expect(result.conclusions.length).toBe(1);
    expect(result.conclusions[0]!.kind).toBe("prediction");
    expect(result.conclusions[0]!.statement).toContain("not an observed fact");
    expect(result.conclusions[0]!.details).toMatchObject({
      predictedPatternId: "A",
      isObservedFact: false,
      totalOccurrences: 2,
    });

    const after = system.predictNext({ previousPatternId: "B", previousPatternId2: "A" });
    expect(after).toEqual(before);
    // Live sequence state untouched: training ended with context (B,A), so
    // observing B predicts B. Had projection advanced/mutated state to the
    // projected context (A,B), this prediction would have been A instead.
    const observed = system.observe("B");
    expect(observed.predictedPatternId).toBe("B");
  });

  it("returns an explicit unavailable result when prediction data or system is missing", () => {
    const empty = new PredictionSystem(undefined, 1);
    const engine = new ReasoningEngine({ predictionSystem: empty });
    const bundle = makeBundle({});
    const missing = engine.projectSequence(bundle, { previousPatternId: "X" });
    expect(missing.conclusions[0]!.kind).toBe("prediction_unavailable");

    const noSystem = new ReasoningEngine().projectSequence(bundle, { previousPatternId: "X" });
    expect(noSystem.conclusions[0]!.kind).toBe("prediction_unavailable");
    expect(noSystem.limitations.join(" ")).toContain("unavailable");

    expect(() => engine.projectSequence(bundle, { previousPatternId: 42 as unknown as string })).toThrow(/previousPatternId/);
  });
});

describe("Reasoning traceability", () => {
  it("keeps every conclusion traceable to bundle references", () => {
    const engine = new ReasoningEngine();
    const bundle = makeBundle({
      semanticKnowledge: [
        knowledge({ id: "kAB", subject: "pA", object: "pB", supportingEpisodeIds: ["ep1", "ep2"] }),
      ],
      patterns: [pattern("pA", [0, 0, 0]), pattern("pNear", [0.05, 0.05, 0.05])],
    });
    const refKeys = new Set(bundle.references.map((r) => `${r.source}:${r.sourceId}`));
    const results = [
      engine.traverseRelationships(bundle, { subjectId: "pA", maxDepth: 1 }),
      engine.findSimilarPatterns(bundle, { patternId: "pA" }),
      engine.assessEvidenceStrength(bundle, { subject: "pA", predicate: "followed_by", object: "pB" }),
    ];
    for (const result of results) {
      expect(result.bundleRetrievalId).toBe(bundle.retrievalId);
      for (const conclusion of result.conclusions) {
        expect(conclusion.evidenceRefs.length).toBeGreaterThan(0);
        for (const refItem of conclusion.evidenceRefs) {
          expect(refKeys.has(`${refItem.source}:${refItem.sourceId}`)).toBe(true);
        }
      }
      for (const refItem of result.inputReferences) {
        expect(refKeys.has(`${refItem.source}:${refItem.sourceId}`)).toBe(true);
      }
    }
  });
});

describe("M1: equivalent relationship deduplication", () => {
  const engine = new ReasoningEngine();
  const consolidatedAB: ConsolidatedMemory = {
    id: "cmAB", type: "pattern_sequence", patternId: "pA", subjectPatternId: "pA", predicate: "followed_by",
    objectPatternId: "pB", episodeCount: 2, firstObservedAt: 1, lastObservedAt: 2, avgFamiliarity: null,
    avgAttention: null, avgPredictionError: null, successorPatternId: "pB", successorCount: 2,
    sourceEpisodeIds: ["ep1"], timeRangeStart: 1, timeRangeEnd: 2, consolidatedAt: 3, evidenceCount: 2,
  };

  it("merges semantic and consolidated records of the same relationship into one conclusion with both refs", () => {
    const bundle = makeBundle({
      semanticKnowledge: [knowledge({ id: "kAB", subject: "pA", predicate: "followed_by", object: "pB" })],
      consolidatedMemories: [consolidatedAB],
    });
    const result = engine.traverseRelationships(bundle, { subjectId: "pA", maxDepth: 1 });
    const rels = relationshipsOf(result.conclusions);
    expect(rels.length).toBe(1);
    expect(rels[0]!.details).toMatchObject({ from: "pA", predicate: "followed_by", to: "pB" });
    expect(rels[0]!.evidenceRefs.map((r) => `${r.source}:${r.sourceId}`).sort()).toEqual([
      "consolidated:cmAB",
      "semantic:kAB",
    ]);
    expect(result.metadata.edgesTraversed).toBe(1);
    expect(result.metadata.duplicateEdgesMerged).toBe(1);
    expect(result.inputReferences.map((r) => r.sourceId).sort()).toEqual(["cmAB", "kAB"]);
  });

  it("merges multiple semantic records describing the same relationship", () => {
    const bundle = makeBundle({
      semanticKnowledge: [
        knowledge({ id: "kAB1", subject: "pA", predicate: "followed_by", object: "pB" }),
        knowledge({ id: "kAB2", subject: "pA", predicate: "followed_by", object: "pB" }),
      ],
    });
    const rels = relationshipsOf(engine.traverseRelationships(bundle, { subjectId: "pA", maxDepth: 1 }).conclusions);
    expect(rels.length).toBe(1);
    expect(rels[0]!.evidenceRefs.map((r) => r.sourceId).sort()).toEqual(["kAB1", "kAB2"]);
  });

  it("does not merge different predicates or different destinations", () => {
    const bundle = makeBundle({
      semanticKnowledge: [
        knowledge({ id: "k1", subject: "pA", predicate: "followed_by", object: "pB" }),
        knowledge({ id: "k2", subject: "pA", predicate: "associated_with", object: "pB" }),
        knowledge({ id: "k3", subject: "pA", predicate: "followed_by", object: "pC" }),
      ],
    });
    const rels = relationshipsOf(engine.traverseRelationships(bundle, { subjectId: "pA", maxDepth: 1 }).conclusions);
    expect(rels.length).toBe(3);
  });
});

describe("M2: discriminated typed conclusion details", () => {
  it("narrows relationship and prediction conclusions by kind at runtime and compile time", () => {
    const trained = new PredictionSystem(undefined, 2);
    for (const id of ["A", "B", "A", "B", "A"]) trained.observe(id);
    const engine = new ReasoningEngine({ predictionSystem: trained });
    const bundle = makeBundle({
      semanticKnowledge: [knowledge({ id: "kAB", subject: "A", predicate: "followed_by", object: "B" })],
      patterns: [pattern("A", [0]), pattern("B", [1])],
    });

    const rel = relationshipsOf(engine.traverseRelationships(bundle, { subjectId: "A", maxDepth: 1 }).conclusions)[0]!;
    expectTypeOf(rel.details.depth).toEqualTypeOf<number>();
    expectTypeOf(rel.details.to).toEqualTypeOf<string>();
    expect(rel.details.from).toBe("A");
    expect(rel.details.to).toBe("B");

    const projected = engine.projectSequence(bundle, { previousPatternId: "B", previousPatternId2: "A" });
    const prediction = projected.conclusions[0]!;
    if (prediction.kind !== "prediction") throw new Error("expected prediction conclusion");
    expectTypeOf(prediction.details.isObservedFact).toEqualTypeOf<false>();
    expectTypeOf(prediction.details.predictedPatternId).toEqualTypeOf<string>();
    expect(prediction.details.predictedPatternId).toBe("A");
    expect(prediction.details.isObservedFact).toBe(false);

    // @ts-expect-error relationship details have no predictedPatternId field
    const badAccess = rel.details.predictedPatternId;
    void badAccess;
    // @ts-expect-error prediction details are not assignable to relationship details
    const badAssign: RelationshipConclusionDetails = { predictedPatternId: "B", isObservedFact: false };
    void badAssign;
  });

  it("narrows every conclusion kind through a consumer switch", () => {
    function label(c: ReasoningConclusion): string {
      switch (c.kind) {
        case "relationship":
          return `${c.details.from}->${c.details.to}`;
        case "prediction":
          return c.details.predictedPatternId;
        case "similar_pattern":
          return c.details.patternId;
        case "evidence_strength":
          return c.details.level;
        case "contradiction":
          return c.details.objects.join(",");
        case "disputed_evidence":
          return c.details.knowledgeId;
        case "comparison":
          return c.details.knowledgeA.id;
        case "prediction_unavailable":
          return c.details.previousPatternId ?? "none";
      }
    }

    const engine = new ReasoningEngine();
    const bundle = makeBundle({
      semanticKnowledge: [knowledge({ id: "kAB", subject: "pA", predicate: "followed_by", object: "pB" })],
      patterns: [pattern("pA", [0, 0, 0]), pattern("pNear", [0.05, 0.05, 0.05])],
    });
    const relLabel = label(engine.traverseRelationships(bundle, { subjectId: "pA", maxDepth: 1 }).conclusions[0]!);
    expect(relLabel).toBe("pA->pB");
    const simLabel = label(engine.findSimilarPatterns(bundle, { patternId: "pA" }).conclusions[0]!);
    expect(simLabel).toBe("pNear");
    const strengthLabel = label(
      engine.assessEvidenceStrength(bundle, { subject: "pA", predicate: "followed_by", object: "pB" }).conclusions[0]!,
    );
    expect(strengthLabel).toBe("weak");
  });
});

describe("L7: ReasoningEngine input validation", () => {
  const engine = new ReasoningEngine();

  it("rejects malformed bundles with clear errors", () => {
    const good = makeBundle({});
    const missingPatterns = { ...good, patterns: undefined } as unknown as EvidenceBundle;
    expect(() => engine.traverseRelationships(missingPatterns, { subjectId: "pA" })).toThrow(/EvidenceBundle.patterns/);

    const missingRefs = { ...good, references: undefined } as unknown as EvidenceBundle;
    expect(() => engine.findSimilarPatterns(missingRefs, { patternId: "pA" })).toThrow(/EvidenceBundle.references/);

    const badId = { ...good, retrievalId: "" } as unknown as EvidenceBundle;
    expect(() => engine.identifyContradictions(badId, {})).toThrow(/retrievalId/);
  });

  it("rejects invalid claim and option shapes", () => {
    const bundle = makeBundle({});
    expect(() =>
      engine.assessEvidenceStrength(bundle, { subject: 42 as unknown as string, predicate: "followed_by", object: "pB" }),
    ).toThrow(/claim/);
    expect(() =>
      engine.assessEvidenceStrength(bundle, { subject: "pA", predicate: "", object: "pB" }),
    ).toThrow(/claim/);
    expect(() => engine.identifyContradictions(bundle, { functionalPredicates: [""] })).toThrow(/functionalPredicates/);
    expect(() => engine.identifyContradictions(bundle, { functionalPredicates: "followed_by" as unknown as string[] })).toThrow(/functionalPredicates/);
    expect(() => engine.compareEvidence(bundle, { knowledgeIdA: "", knowledgeIdB: "k1" })).toThrow(/knowledgeIdA/);
  });
});


