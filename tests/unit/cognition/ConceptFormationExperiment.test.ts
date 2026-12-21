import { describe, it, expect, beforeAll } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { Arcon } from "../../../src/core/Arcon.js";
import { PatternStore } from "../../../src/memory/PatternStore.js";
import { WorkingMemory } from "../../../src/memory/WorkingMemory.js";
import type { Observation } from "../../../src/core/types.js";

const CENTERS: Record<string, number[]> = {
  A1: [0, 0, 0, 0, 0],
  A2: [0.2, 0.2, 0.2, 0.2, 0.2],
  B1: [0.6, 0.6, 0.6, 0.6, 0.6],
  B2: [0.8, 0.8, 0.8, 0.8, 0.8],
  U1: [-0.6, -0.6, -0.6, -0.6, -0.6],
  U2: [-0.4, -0.4, -0.4, -0.4, -0.4],
};
const EPS = 0.015;
const SEEDS = [42, 7, 123];
const TRAIN_REPS = 10;
const HELD_REPS = 3;
const ATTENTION_THRESHOLD = 0.15;
const CONCEPT_THRESHOLD = 0.25;

interface LabeledObservation {
  subcluster: string;
  category: string;
  features: number[];
}

interface SeedMetrics {
  seed: number;
  trainingPatterns: number;
  trainingConcepts: number;
  patternAri: number;
  observationAri: number;
  heldOutAccuracy: number;
  unseenIsolationRate: number;
  falseMerges: number;
  falseSplits: number;
  membershipStability: number;
  sameCategoryDistances: number[];
  crossCategoryMinDistance: number;
  unseenMinToKnownConceptDistance: number;
  boundaryIsolated: boolean;
  boundaryConceptIsNew: boolean;
  midCategoryReusesPattern: boolean;
  midCategoryInCategoryA: boolean;
  oodIsolated: boolean;
}

function mulberry32(a: number): () => number {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rms(a: number[], b: number[]): number {
  return Math.sqrt(
    a.reduce((sum, value, index) => sum + (value - b[index]!) ** 2, 0) /
      a.length,
  );
}

function generate(seed: number): {
  train: LabeledObservation[];
  held: LabeledObservation[];
} {
  const random = mulberry32(seed);
  const noisy = (subcluster: string): LabeledObservation => ({
    subcluster,
    category: subcluster[0]!,
    features: CENTERS[subcluster]!.map(
      (value) => value + (random() * 2 - 1) * EPS,
    ),
  });
  const train: LabeledObservation[] = [];
  const known = ["A1", "A2", "B1", "B2"];
  for (let rep = 0; rep < TRAIN_REPS; rep++) {
    for (const name of known) train.push(noisy(name));
  }
  const held: LabeledObservation[] = [];
  for (const name of [...known, "U1", "U2"]) {
    for (let i = 0; i < HELD_REPS; i++) held.push(noisy(name));
  }
  return { train, held };
}

function comb2(n: number): number {
  return (n * (n - 1)) / 2;
}

function adjustedRandIndex(trueLabels: string[], predLabels: string[]): number {
  const n = trueLabels.length;
  if (n < 2) return 1;
  const contingency = new Map<string, number>();
  const trueCounts = new Map<string, number>();
  const predCounts = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const t = trueLabels[i]!;
    const p = predLabels[i]!;
    contingency.set(`${t}|${p}`, (contingency.get(`${t}|${p}`) ?? 0) + 1);
    trueCounts.set(t, (trueCounts.get(t) ?? 0) + 1);
    predCounts.set(p, (predCounts.get(p) ?? 0) + 1);
  }
  const sumCombCij = [...contingency.values()].reduce(
    (s, v) => s + comb2(v),
    0,
  );
  const sumCombA = [...trueCounts.values()].reduce((s, v) => s + comb2(v), 0);
  const sumCombB = [...predCounts.values()].reduce((s, v) => s + comb2(v), 0);
  const total = comb2(n);
  const expected = (sumCombA * sumCombB) / total;
  const maxIndex = 0.5 * (sumCombA + sumCombB);
  const denominator = maxIndex - expected;
  if (denominator === 0) {
    return sumCombCij === sumCombA && sumCombA === sumCombB ? 1 : 0;
  }
  return (sumCombCij - expected) / denominator;
}

function runExperiment(seed: number): SeedMetrics {
  const { train, held } = generate(seed);
  const dir = mkdtempSync(join(tmpdir(), `arcon-cf-exp-${seed}-`));
  const db = join(dir, "arcon.db");
  const arcon = new Arcon({
    databasePath: db,
    workingMemory: new WorkingMemory({ maxEntries: 1000 }),
  });
  try {
    arcon.start();
    const patternTruth = new Map<
      string,
      { subcluster: string; category: string }
    >();
    const trainingPatternIds: string[] = [];
    let counter = 0;
    let timestamp = 1000000;

    const observeLabeled = (item: LabeledObservation) => {
      const id = `exp-${seed}-${counter++}`;
      const observation: Observation = {
        id,
        modality: "other",
        timestamp: timestamp++,
        features: [...item.features],
        source: "concept-formation-experiment",
      };
      arcon.observe(observation);
      const entry = arcon.workingMemory
        .getByType("observation")
        .find((e) => e.sourceObservationId === id)!;
      const patternId = entry.metadata.patternId as string;
      const conceptId = entry.metadata.conceptId as string;
      if (!patternTruth.has(patternId)) {
        patternTruth.set(patternId, {
          subcluster: item.subcluster,
          category: item.category,
        });
      }
      return { patternId, conceptId };
    };

    for (const item of train) {
      const { patternId } = observeLabeled(item);
      if (!trainingPatternIds.includes(patternId)) {
        trainingPatternIds.push(patternId);
      }
    }

    const conceptOf = (patternId: string) =>
      arcon.conceptFormation.getConceptForPattern(patternId)!.id;
    const coMembership = (patternIds: string[]) => {
      const pairs: string[] = [];
      for (let i = 0; i < patternIds.length; i++) {
        for (let j = i + 1; j < patternIds.length; j++) {
          if (conceptOf(patternIds[i]!) === conceptOf(patternIds[j]!)) {
            pairs.push(`${patternIds[i]}|${patternIds[j]}`);
          }
        }
      }
      return pairs.sort();
    };

    const trainingConcepts = arcon.conceptFormation.getAllConcepts();
    const patternAri = adjustedRandIndex(
      trainingPatternIds.map((pid) => patternTruth.get(pid)!.category),
      trainingPatternIds.map((pid) => conceptOf(pid)),
    );

    let falseMerges = 0;
    let falseSplits = 0;
    for (let i = 0; i < trainingPatternIds.length; i++) {
      for (let j = i + 1; j < trainingPatternIds.length; j++) {
        const a = trainingPatternIds[i]!;
        const b = trainingPatternIds[j]!;
        const sameCategory =
          patternTruth.get(a)!.category === patternTruth.get(b)!.category;
        const sameConcept = conceptOf(a) === conceptOf(b);
        if (!sameCategory && sameConcept) falseMerges++;
        if (sameCategory && !sameConcept) falseSplits++;
      }
    }

    const majorityByConcept = new Map<string, string>();
    for (const concept of trainingConcepts) {
      const counts = new Map<string, number>();
      for (const pid of concept.memberPatternIds) {
        const category = patternTruth.get(pid)!.category;
        counts.set(category, (counts.get(category) ?? 0) + 1);
      }
      let best = "";
      let bestCount = -1;
      for (const [category, count] of counts) {
        if (count > bestCount) {
          best = category;
          bestCount = count;
        }
      }
      majorityByConcept.set(concept.id, best);
    }

    const knownConceptsAfterTrain = trainingConcepts.map((c) => ({
      id: c.id,
      centroid: [...c.centroid],
    }));
    const coMembershipAfterTrain = coMembership(trainingPatternIds);

    const heldResults: Array<{
      category: string;
      conceptId: string;
      predicted: string;
      isolated: boolean;
    }> = [];
    for (const item of held) {
      const { conceptId } = observeLabeled(item);
      const members =
        arcon.conceptFormation.getConcept(conceptId)!.memberPatternIds;
      const memberCategories = members.map(
        (pid) => patternTruth.get(pid)!.category,
      );
      heldResults.push({
        category: item.category,
        conceptId,
        predicted: majorityByConcept.get(conceptId) ?? "unseen",
        isolated: memberCategories.every((c) => c === "U"),
      });
    }

    const knownHeld = heldResults.filter(
      (r) => r.category === "A" || r.category === "B",
    );
    const heldOutAccuracy =
      knownHeld.filter((r) => r.predicted === r.category).length /
      knownHeld.length;
    const unseenHeld = heldResults.filter((r) => r.category === "U");
    const unseenIsolationRate =
      unseenHeld.filter((r) => r.isolated).length / unseenHeld.length;
    const observationAri = adjustedRandIndex(
      heldResults.map((r) => r.category),
      heldResults.map((r) => r.conceptId),
    );

    const coMembershipAfterHeld = coMembership(trainingPatternIds);
    const allPairs: Array<[string, string]> = [];
    for (let i = 0; i < trainingPatternIds.length; i++) {
      for (let j = i + 1; j < trainingPatternIds.length; j++) {
        allPairs.push([trainingPatternIds[i]!, trainingPatternIds[j]!]);
      }
    }
    const membershipStability =
      allPairs.filter(([a, b]) => {
        const before = coMembershipAfterTrain.includes(`${a}|${b}`);
        const after = coMembershipAfterHeld.includes(`${a}|${b}`);
        return before === after;
      }).length / allPairs.length;

    const patternsBeforeBoundary = arcon.attention.getPatternCount();
    const boundary = observeLabeled({
      subcluster: "boundary",
      category: "other",
      features: [0.4, 0.4, 0.4, 0.4, 0.4],
    });
    const boundaryIsolated =
      arcon.attention.getPatternCount() === patternsBeforeBoundary + 1 &&
      arcon.conceptFormation.getConcept(boundary.conceptId)!.memberPatternIds
        .length === 1;
    const boundaryConceptIsNew = !knownConceptsAfterTrain.some(
      (c) => c.id === boundary.conceptId,
    );

    const patternsBeforeMid = arcon.attention.getPatternCount();
    const mid = observeLabeled({
      subcluster: "midA",
      category: "A",
      features: [0.1, 0.1, 0.1, 0.1, 0.1],
    });
    const midMembers =
      arcon.conceptFormation.getConcept(mid.conceptId)!.memberPatternIds;
    const midCategoryReusesPattern =
      arcon.attention.getPatternCount() === patternsBeforeMid;
    const midCategoryInCategoryA = midMembers.every(
      (pid) => patternTruth.get(pid)!.category === "A",
    );

    const patternsBeforeOod = arcon.attention.getPatternCount();
    const ood = observeLabeled({
      subcluster: "ood",
      category: "other",
      features: [1.6, 1.6, 1.6, 1.6, 1.6],
    });
    const oodIsolated =
      arcon.attention.getPatternCount() === patternsBeforeOod + 1 &&
      arcon.conceptFormation.getConcept(ood.conceptId)!.memberPatternIds
        .length === 1;

    const metrics: SeedMetrics = {
      seed,
      trainingPatterns: trainingPatternIds.length,
      trainingConcepts: trainingConcepts.length,
      patternAri,
      observationAri,
      heldOutAccuracy,
      unseenIsolationRate,
      falseMerges,
      falseSplits,
      membershipStability,
      sameCategoryDistances: [],
      crossCategoryMinDistance: Infinity,
      unseenMinToKnownConceptDistance: Infinity,
      boundaryIsolated,
      boundaryConceptIsNew,
      midCategoryReusesPattern,
      midCategoryInCategoryA,
      oodIsolated,
    };

    arcon.stop();

    const store = new PatternStore(db);
    try {
      const persisted = new Map(
        store.loadAll().map((p) => [p.id, p.centroid]),
      );
      const sameCategory: number[] = [];
      let crossMin = Infinity;
      for (let i = 0; i < trainingPatternIds.length; i++) {
        for (let j = i + 1; j < trainingPatternIds.length; j++) {
          const a = trainingPatternIds[i]!;
          const b = trainingPatternIds[j]!;
          const d = rms(persisted.get(a)!, persisted.get(b)!);
          if (patternTruth.get(a)!.category === patternTruth.get(b)!.category) {
            sameCategory.push(d);
          } else {
            crossMin = Math.min(crossMin, d);
          }
        }
      }
      metrics.sameCategoryDistances = sameCategory.sort((x, y) => x - y);
      metrics.crossCategoryMinDistance = crossMin;

      let unseenMin = Infinity;
      for (const [pid, truth] of patternTruth) {
        if (truth.category !== "U") continue;
        const centroid = persisted.get(pid)!;
        for (const known of knownConceptsAfterTrain) {
          unseenMin = Math.min(unseenMin, rms(centroid, known.centroid));
        }
      }
      metrics.unseenMinToKnownConceptDistance = unseenMin;
    } finally {
      store.close();
    }

    return metrics;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("Corrected controlled dataset geometry", () => {
  it("places same-category subclusters 0.20 RMS apart, between the pattern and concept thresholds", () => {
    for (const [a, b] of [
      ["A1", "A2"],
      ["B1", "B2"],
      ["U1", "U2"],
    ] as const) {
      const d = rms(CENTERS[a]!, CENTERS[b]!);
      expect(d).toBeCloseTo(0.2, 12);
      expect(d).toBeGreaterThan(ATTENTION_THRESHOLD);
      expect(d).toBeLessThanOrEqual(CONCEPT_THRESHOLD);
    }
  });

  it("places different known categories far apart", () => {
    expect(rms(CENTERS.A1!, CENTERS.B1!)).toBeCloseTo(0.6, 12);
    expect(rms(CENTERS.A2!, CENTERS.B1!)).toBeCloseTo(0.4, 12);
    expect(rms(CENTERS.A1!, CENTERS.B2!)).toBeCloseTo(0.8, 12);
    expect(rms(CENTERS.A2!, CENTERS.B2!)).toBeCloseTo(0.6, 12);
    expect(rms(CENTERS.A2!, CENTERS.B1!)).toBeGreaterThan(0.25);
  });

  it("places the unseen category safely outside both thresholds from known centers", () => {
    for (const knownName of ["A1", "A2", "B1", "B2"]) {
      for (const unseenName of ["U1", "U2"]) {
        expect(rms(CENTERS[knownName]!, CENTERS[unseenName]!)).toBeGreaterThan(
          0.35,
        );
      }
    }
    const idealConceptA = [0.1, 0.1, 0.1, 0.1, 0.1];
    const idealConceptB = [0.7, 0.7, 0.7, 0.7, 0.7];
    expect(rms(CENTERS.U1!, idealConceptA)).toBeCloseTo(0.7, 12);
    expect(rms(CENTERS.U2!, idealConceptA)).toBeCloseTo(0.5, 12);
    expect(rms(CENTERS.U1!, idealConceptB)).toBeCloseTo(1.3, 12);
    expect(rms(CENTERS.U2!, idealConceptB)).toBeCloseTo(1.1, 12);
    for (const centroid of [idealConceptA, idealConceptB]) {
      expect(rms(CENTERS.U1!, centroid)).toBeGreaterThan(0.45);
      expect(rms(CENTERS.U2!, centroid)).toBeGreaterThan(0.45);
    }
  });

  it("keeps worst-case bounded-noise margins inside every threshold", () => {
    expect(0.2 - 2 * EPS).toBeGreaterThan(ATTENTION_THRESHOLD);
    expect(0.2 + 2 * EPS).toBeLessThanOrEqual(CONCEPT_THRESHOLD);
    expect(0.5 - 2 * EPS).toBeGreaterThan(CONCEPT_THRESHOLD);
    expect(0.4 - 2 * EPS).toBeGreaterThan(ATTENTION_THRESHOLD);
    expect(2 * EPS).toBeLessThanOrEqual(ATTENTION_THRESHOLD);
    expect(0.3 - 2 * EPS).toBeGreaterThan(CONCEPT_THRESHOLD);
  });

  it("places boundary and out-of-distribution probes outside the concept threshold", () => {
    const boundary = [0.4, 0.4, 0.4, 0.4, 0.4];
    const idealConceptA = [0.1, 0.1, 0.1, 0.1, 0.1];
    const idealConceptB = [0.7, 0.7, 0.7, 0.7, 0.7];
    expect(rms(boundary, CENTERS.A2!)).toBeCloseTo(0.2, 12);
    expect(rms(boundary, CENTERS.B1!)).toBeCloseTo(0.2, 12);
    expect(rms(boundary, idealConceptA)).toBeCloseTo(0.3, 12);
    expect(rms(boundary, idealConceptB)).toBeCloseTo(0.3, 12);
    expect(rms([1.6, 1.6, 1.6, 1.6, 1.6], idealConceptB)).toBeCloseTo(0.9, 12);
    expect(rms([0.1, 0.1, 0.1, 0.1, 0.1], CENTERS.A1!)).toBeCloseTo(0.1, 12);
    expect(rms([0.1, 0.1, 0.1, 0.1, 0.1], CENTERS.A2!)).toBeCloseTo(0.1, 12);
  });
});

describe("ConceptFormation controlled experiment through Arcon", () => {
  let results: SeedMetrics[] = [];

  beforeAll(() => {
    results = SEEDS.map((seed) => runExperiment(seed));
    console.log(
      "CF experiment metrics:",
      JSON.stringify(
        results.map((r) => ({
          seed: r.seed,
          patterns: r.trainingPatterns,
          concepts: r.trainingConcepts,
          patternAri: r.patternAri,
          observationAri: r.observationAri,
          heldOutAccuracy: r.heldOutAccuracy,
          unseenIsolationRate: r.unseenIsolationRate,
          falseMerges: r.falseMerges,
          falseSplits: r.falseSplits,
          membershipStability: r.membershipStability,
          sameCategoryDistances: r.sameCategoryDistances.map((d) =>
            +d.toFixed(4),
          ),
          crossCategoryMinDistance: +r.crossCategoryMinDistance.toFixed(4),
          unseenMinToKnownConceptDistance:
            +r.unseenMinToKnownConceptDistance.toFixed(4),
          boundaryIsolated: r.boundaryIsolated,
          midCategoryReusesPattern: r.midCategoryReusesPattern,
          midCategoryInCategoryA: r.midCategoryInCategoryA,
          oodIsolated: r.oodIsolated,
        })),
        null,
        1,
      ),
    );
  }, 120000);

  it("forms exactly four patterns in two concepts from training per seed", () => {
    expect(results.map((r) => r.trainingPatterns)).toEqual([4, 4, 4]);
    expect(results.map((r) => r.trainingConcepts)).toEqual([2, 2, 2]);
  });

  it("achieves perfect pattern-level ARI against hidden category labels per seed", () => {
    for (const r of results) expect(r.patternAri).toBe(1);
  });

  it("achieves perfect held-out accuracy and observation-level ARI per seed", () => {
    for (const r of results) {
      expect(r.heldOutAccuracy).toBe(1);
      expect(r.observationAri).toBe(1);
    }
  });

  it("has no false merges or false splits per seed", () => {
    for (const r of results) {
      expect(r.falseMerges).toBe(0);
      expect(r.falseSplits).toBe(0);
    }
  });

  it("isolates every unseen-category held-out observation per seed", () => {
    for (const r of results) expect(r.unseenIsolationRate).toBe(1);
  });

  it("keeps training membership stable through held-out processing per seed", () => {
    for (const r of results) expect(r.membershipStability).toBe(1);
  });

  it("verifies empirical pattern-centroid margins per seed", () => {
    for (const r of results) {
      expect(r.sameCategoryDistances).toHaveLength(2);
      for (const d of r.sameCategoryDistances) {
        expect(d).toBeGreaterThan(ATTENTION_THRESHOLD);
        expect(d).toBeLessThanOrEqual(CONCEPT_THRESHOLD);
      }
      expect(r.crossCategoryMinDistance).toBeGreaterThan(0.3);
      expect(r.unseenMinToKnownConceptDistance).toBeGreaterThan(0.4);
    }
  });

  it("isolates boundary and OOD probes while assigning the category midpoint to category A", () => {
    for (const r of results) {
      expect(r.boundaryIsolated).toBe(true);
      expect(r.boundaryConceptIsNew).toBe(true);
      expect(r.midCategoryReusesPattern).toBe(true);
      expect(r.midCategoryInCategoryA).toBe(true);
      expect(r.oodIsolated).toBe(true);
    }
  });

  it("reproduces identical metrics for a repeated seed 42 run", () => {
    const repeated = runExperiment(42);
    const original = results[0]!;
    expect(repeated.trainingPatterns).toBe(original.trainingPatterns);
    expect(repeated.trainingConcepts).toBe(original.trainingConcepts);
    expect(repeated.patternAri).toBe(original.patternAri);
    expect(repeated.observationAri).toBe(original.observationAri);
    expect(repeated.heldOutAccuracy).toBe(original.heldOutAccuracy);
    expect(repeated.unseenIsolationRate).toBe(original.unseenIsolationRate);
    expect(repeated.sameCategoryDistances).toEqual(
      original.sameCategoryDistances,
    );
    expect(repeated.crossCategoryMinDistance).toBe(
      original.crossCategoryMinDistance,
    );
  }, 120000);
});


