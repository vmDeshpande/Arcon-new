import { describe, it, expect } from "vitest";
import { ConceptFormation } from "../../../src/cognition/concept-formation/ConceptFormation.js";
import type { SensoryModality } from "../../../src/core/types.js";

function partitionOf(cf: ConceptFormation): string[] {
  return cf
    .getAllConcepts()
    .map((c) => [...c.memberPatternIds].sort().join(","))
    .sort();
}

function expectInvariants(
  cf: ConceptFormation,
  expectedCentroids: Map<string, number[]>,
): void {
  const allMembers: string[] = [];
  for (const concept of cf.getAllConcepts()) {
    expect(new Set(concept.memberPatternIds).size).toBe(
      concept.memberPatternIds.length,
    );
    allMembers.push(...concept.memberPatternIds);
    const expected = expectedCentroids
      .get(concept.memberPatternIds[0] as string)!
      .map((_, index) => {
        const sum = concept.memberPatternIds.reduce(
          (s, pid) => s + expectedCentroids.get(pid)![index]!,
          0,
        );
        return sum / concept.memberPatternIds.length;
      });
    concept.centroid.forEach((value, index) => {
      expect(value).toBeCloseTo(expected[index]!, 12);
    });
    for (const pid of concept.memberPatternIds) {
      const owner = cf.getConceptForPattern(pid);
      expect(owner).not.toBeNull();
      expect(owner!.id).toBe(concept.id);
    }
  }
  expect(new Set(allMembers).size).toBe(allMembers.length);
  expect([...allMembers].sort()).toEqual(
    [...expectedCentroids.keys()].sort(),
  );
}

describe("ConceptFormation", () => {
  it("creates a first concept for the first pattern", () => {
    const cf = new ConceptFormation();
    const assignment = cf.process("p1", "other", [0, 0], 1);
    expect(assignment.isNewConcept).toBe(true);
    expect(assignment.conceptId).not.toBeNull();
    expect(assignment.distance).toBeNull();
    expect(assignment.threshold).toBe(0.25);
    expect(assignment.status).toBe("assigned");

    const concept = cf.getConcept(assignment.conceptId!);
    expect(concept).not.toBeNull();
    expect(concept!.modality).toBe("other");
    expect(concept!.centroid).toEqual([0, 0]);
    expect(concept!.memberPatternIds).toEqual(["p1"]);
    expect(concept!.encounterCount).toBe(1);
    expect(cf.getConceptCount()).toBe(1);
    expect(cf.getConceptForPattern("p1")!.id).toBe(concept!.id);
  });

  it("assigns a pattern within threshold to the existing concept", () => {
    const cf = new ConceptFormation();
    const first = cf.process("p1", "other", [0, 0], 1);
    const second = cf.process("p2", "other", [0.2, 0.2], 3);
    expect(second.isNewConcept).toBe(false);
    expect(second.conceptId).toBe(first.conceptId);
    expect(second.distance).toBeCloseTo(0.2, 12);
    expect(cf.getConceptCount()).toBe(1);
    expect(cf.getConcept(first.conceptId!)!.memberPatternIds).toEqual([
      "p1",
      "p2",
    ]);
  });

  it("creates a new concept beyond threshold and reports nearest distance", () => {
    const cf = new ConceptFormation();
    const first = cf.process("p1", "other", [0], 1);
    cf.process("p2", "other", [0.2], 1);
    const third = cf.process("p3", "other", [1.0], 1);
    expect(third.isNewConcept).toBe(true);
    expect(third.conceptId).not.toBe(first.conceptId);
    expect(third.distance).toBeCloseTo(0.9, 12);
    expect(cf.getConceptCount()).toBe(2);
  });

  it("assigns at exactly the threshold distance", () => {
    const cf = new ConceptFormation({ similarityThreshold: 0.25 });
    const first = cf.process("p1", "other", [0], 1);
    const atBoundary = cf.process("p2", "other", [0.25], 1);
    expect(atBoundary.isNewConcept).toBe(false);
    expect(atBoundary.conceptId).toBe(first.conceptId);
    expect(atBoundary.distance).toBe(0.25);
  });

  it("creates a new concept just beyond the threshold distance", () => {
    const cf = new ConceptFormation({ similarityThreshold: 0.25 });
    cf.process("p1", "other", [0], 1);
    const beyond = cf.process("p2", "other", [0.250001], 1);
    expect(beyond.isNewConcept).toBe(true);
    expect(cf.getConceptCount()).toBe(2);
  });

  it("uses RMS Euclidean distance", () => {
    const cf = new ConceptFormation({ similarityThreshold: 0.25 });
    cf.process("p1", "other", [0, 0, 0, 0, 0], 1);
    const assignment = cf.process("p2", "other", [0.25, 0.25, 0.25, 0.25, 0.25], 1);
    expect(assignment.distance).toBeCloseTo(0.25, 12);
    expect(assignment.isNewConcept).toBe(false);
  });

  it("computes the unweighted mean of member pattern centroids", () => {
    const cf = new ConceptFormation();
    cf.process("p1", "other", [0, 0], 1);
    cf.process("p2", "other", [0.2, 0.2], 1);
    const assignment = cf.process("p3", "other", [0.1, 0.3], 1);
    const concept = cf.getConcept(assignment.conceptId!)!;
    expect(concept.centroid[0]).toBeCloseTo(0.1, 12);
    expect(concept.centroid[1]).toBeCloseTo(0.5 / 3, 12);
  });

  it("does not weight member centroids by encounter counts", () => {
    const cf = new ConceptFormation();
    cf.process("p1", "other", [0, 0], 100);
    const second = cf.process("p2", "other", [0.2, 0.2], 1);
    const concept = cf.getConcept(second.conceptId!)!;
    expect(concept.centroid).toEqual([0.1, 0.1]);
    expect(concept.encounterCount).toBe(101);
  });

  it("is idempotent for repeated identical pattern processing", () => {
    const cf = new ConceptFormation();
    const first = cf.process("p1", "other", [0.3, 0.3], 2);
    const again = cf.process("p1", "other", [0.3, 0.3], 2);
    const third = cf.process("p1", "other", [0.3, 0.3], 2);
    expect(again.conceptId).toBe(first.conceptId);
    expect(third.conceptId).toBe(first.conceptId);
    expect(again.isNewConcept).toBe(false);
    const concept = cf.getConcept(first.conceptId!)!;
    expect(concept.memberPatternIds).toEqual(["p1"]);
    expect(concept.centroid).toEqual([0.3, 0.3]);
    expect(concept.encounterCount).toBe(2);
    expect(cf.getConceptCount()).toBe(1);
  });

  it("updates only informational encounter count for identical centroid", () => {
    let t = 1000;
    const cf = new ConceptFormation({ now: () => t });
    const first = cf.process("p1", "other", [0], 1);
    expect(cf.getConcept(first.conceptId!)!.updatedAt).toBe(1000);
    t = 2000;
    cf.process("p1", "other", [0], 7);
    const concept = cf.getConcept(first.conceptId!)!;
    expect(concept.memberPatternIds).toEqual(["p1"]);
    expect(concept.centroid).toEqual([0]);
    expect(concept.encounterCount).toBe(7);
    expect(concept.updatedAt).toBe(2000);
    expect(concept.createdAt).toBe(1000);
  });

  it("replaces the previous centroid contribution when a pattern centroid moves", () => {
    const cf = new ConceptFormation();
    const first = cf.process("p1", "other", [0, 0], 1);
    cf.process("p2", "other", [0.2, 0.2], 1);
    expect(cf.getConcept(first.conceptId!)!.centroid).toEqual([0.1, 0.1]);

    const moved = cf.process("p1", "other", [0.1, 0.1], 5);
    expect(moved.conceptId).toBe(first.conceptId);
    expect(moved.isNewConcept).toBe(false);
    const concept = cf.getConcept(first.conceptId!)!;
    expect(concept.centroid[0]).toBeCloseTo(0.15, 12);
    expect(concept.centroid[1]).toBeCloseTo(0.15, 12);
    expect(concept.memberPatternIds).toEqual(["p1", "p2"]);
    expect(concept.encounterCount).toBe(6);
  });

  it("maintains unique membership with consistent reverse mapping", () => {
    const cf = new ConceptFormation();
    const centroids = new Map<string, number[]>([
      ["p1", [0, 0]],
      ["p2", [0.2, 0.2]],
      ["p3", [0.8, 0.8]],
      ["p4", [0.9, 0.9]],
    ]);
    for (const [pid, centroid] of centroids) {
      cf.process(pid, "other", centroid, 1);
    }
    cf.process("p1", "other", [0, 0], 1);
    cf.process("p3", "other", [0.85, 0.85], 2);
    centroids.set("p3", [0.85, 0.85]);
    expectInvariants(cf, centroids);
    expect(partitionOf(cf)).toEqual(["p1,p2", "p3,p4"]);
  });

  it("does not migrate a pattern to another concept when its centroid moves", () => {
    const cf = new ConceptFormation();
    const first = cf.process("p1", "other", [0], 1);
    cf.process("p2", "other", [0.2], 1);
    const far = cf.process("p3", "other", [1.0], 1);
    const moved = cf.process("p1", "other", [0.95], 9);
    expect(moved.conceptId).toBe(first.conceptId);
    const home = cf.getConcept(first.conceptId!)!;
    expect(home.memberPatternIds).toEqual(["p1", "p2"]);
    expect(home.centroid).toEqual([(0.95 + 0.2) / 2]);
    const farConcept = cf.getConcept(far.conceptId!)!;
    expect(farConcept.memberPatternIds).toEqual(["p3"]);
    expect(farConcept.centroid).toEqual([1.0]);
  });

  it("isolates an unseen far pattern into its own concept", () => {
    const cf = new ConceptFormation();
    cf.process("p1", "other", [0], 1);
    cf.process("p2", "other", [0.2], 1);
    const unseen = cf.process("p3", "other", [0.6], 1);
    expect(unseen.isNewConcept).toBe(true);
    expect(cf.getConcept(unseen.conceptId!)!.memberPatternIds).toEqual(["p3"]);
    expect(cf.getConceptCount()).toBe(2);
  });

  it("separates modalities even for identical centroids", () => {
    const cf = new ConceptFormation();
    const audio = cf.process("p1", "audio", [0, 0], 1);
    const vision = cf.process("p2", "vision", [0, 0], 1);
    expect(vision.conceptId).not.toBe(audio.conceptId);
    expect(cf.getConceptCount()).toBe(2);
    expect(cf.getConcept(vision.conceptId!)!.modality).toBe("vision");
  });

  it("separates incompatible dimensions into different concepts", () => {
    const cf = new ConceptFormation();
    const two = cf.process("p1", "other", [0, 0], 1);
    const three = cf.process("p2", "other", [0, 0, 0], 1);
    expect(three.conceptId).not.toBe(two.conceptId);
    expect(cf.getConcept(three.conceptId!)!.centroid).toEqual([0, 0, 0]);
    expect(cf.getConceptCount()).toBe(2);
  });

  it("rejects empty and non-finite centroids without mutating state", () => {
    const cf = new ConceptFormation();
    cf.process("p1", "other", [0, 0], 1);
    const before = JSON.stringify(cf.getAllConcepts());
    expect(() => cf.process("p2", "other", [], 1)).toThrow();
    expect(() => cf.process("p2", "other", [NaN, 0], 1)).toThrow();
    expect(() => cf.process("p2", "other", [Infinity, 0], 1)).toThrow();
    expect(() => cf.process("p2", "other", [0, -Infinity], 1)).toThrow();
    expect(() => cf.process("p1", "other", [NaN, 0], 1)).toThrow();
    expect(JSON.stringify(cf.getAllConcepts())).toBe(before);
    expect(cf.getConceptForPattern("p2")).toBeNull();
  });

  it("rejects invalid pattern id, modality and encounters without mutating state", () => {
    const cf = new ConceptFormation();
    cf.process("p1", "other", [0], 1);
    const before = JSON.stringify(cf.getAllConcepts());
    expect(() => cf.process("", "other", [0], 1)).toThrow();
    expect(() =>
      cf.process("p2", "" as unknown as SensoryModality, [0], 1),
    ).toThrow();
    expect(() => cf.process("p2", "other", [0], -1)).toThrow();
    expect(() => cf.process("p2", "other", [0], NaN)).toThrow();
    expect(() => cf.process("p2", "other", [0], Infinity)).toThrow();
    expect(JSON.stringify(cf.getAllConcepts())).toBe(before);
  });

  it("rejects modality and dimension changes for an existing pattern", () => {
    const cf = new ConceptFormation();
    cf.process("p1", "audio", [0, 0], 1);
    const before = JSON.stringify(cf.getAllConcepts());
    expect(() => cf.process("p1", "vision", [0, 0], 1)).toThrow();
    expect(() => cf.process("p1", "audio", [0, 0, 0], 1)).toThrow();
    expect(JSON.stringify(cf.getAllConcepts())).toBe(before);
  });

  it("rejects invalid similarity thresholds", () => {
    expect(() => new ConceptFormation({ similarityThreshold: 0 })).toThrow();
    expect(() => new ConceptFormation({ similarityThreshold: -0.1 })).toThrow();
    expect(() => new ConceptFormation({ similarityThreshold: NaN })).toThrow();
    expect(
      () => new ConceptFormation({ similarityThreshold: Infinity }),
    ).toThrow();
  });

  it("returns immutable snapshots", () => {
    const cf = new ConceptFormation();
    const input = [0.1, 0.1];
    const assignment = cf.process("p1", "other", input, 1);
    input[0] = 99;
    const snapshot = cf.getConcept(assignment.conceptId!)!;
    expect(snapshot.centroid).toEqual([0.1, 0.1]);

    snapshot.centroid[0] = 99;
    snapshot.memberPatternIds.push("injected");
    const reread = cf.getConcept(assignment.conceptId!)!;
    expect(reread.centroid).toEqual([0.1, 0.1]);
    expect(reread.memberPatternIds).toEqual(["p1"]);

    const all = cf.getAllConcepts();
    all[0]!.centroid[0] = 99;
    expect(cf.getConcept(assignment.conceptId!)!.centroid).toEqual([0.1, 0.1]);
  });

  it("reconstructs identical partitions and centroids from the same order", () => {
    const inputs: Array<[string, number[]]> = [
      ["p1", [0, 0]],
      ["p2", [0.2, 0.2]],
      ["p3", [0.8, 0.8]],
      ["p4", [0.9, 0.9]],
    ];
    const build = () => {
      const cf = new ConceptFormation();
      for (const [pid, centroid] of inputs) cf.process(pid, "other", centroid, 1);
      return cf;
    };
    const a = build();
    const b = build();
    expect(partitionOf(b)).toEqual(partitionOf(a));
    const centroidsOf = (cf: ConceptFormation) =>
      cf
        .getAllConcepts()
        .map((c) => c.centroid)
        .sort((x, y) => x[0]! - y[0]!);
    expect(centroidsOf(b)).toEqual(centroidsOf(a));
  });

  it("can produce a different partition under a changed processing order", () => {
    const orderA = new ConceptFormation();
    orderA.process("p1", "other", [0], 1);
    orderA.process("p2", "other", [0.24], 1);
    orderA.process("p3", "other", [0.48], 1);
    expect(partitionOf(orderA)).toEqual(["p1,p2", "p3"]);

    const orderB = new ConceptFormation();
    orderB.process("p3", "other", [0.48], 1);
    orderB.process("p2", "other", [0.24], 1);
    orderB.process("p1", "other", [0], 1);
    expect(partitionOf(orderB)).toEqual(["p1", "p2,p3"]);
    expect(partitionOf(orderB)).not.toEqual(partitionOf(orderA));
  });

  it("returns null for unknown concepts and patterns", () => {
    const cf = new ConceptFormation();
    expect(cf.getConcept("missing")).toBeNull();
    expect(cf.getConceptForPattern("missing")).toBeNull();
    expect(() => cf.getConcept("")).toThrow();
    expect(() => cf.getConceptForPattern("")).toThrow();
  });

  it("closes idempotently and rejects processing after close", () => {
    const cf = new ConceptFormation();
    const assignment = cf.process("p1", "other", [0], 1);
    cf.close();
    expect(cf.getConceptCount()).toBe(0);
    expect(cf.getAllConcepts()).toEqual([]);
    expect(cf.getConcept(assignment.conceptId!)).toBeNull();
    expect(cf.getConceptForPattern("p1")).toBeNull();
    expect(() => cf.process("p2", "other", [0], 1)).toThrow(/closed/);
    expect(() => cf.close()).not.toThrow();
  });

  it("sums latest member encounters as informational encounterCount", () => {
    const cf = new ConceptFormation();
    cf.process("p1", "other", [0], 3);
    const second = cf.process("p2", "other", [0.1], 4);
    expect(cf.getConcept(second.conceptId!)!.encounterCount).toBe(7);
    cf.process("p1", "other", [0], 10);
    expect(cf.getConcept(second.conceptId!)!.encounterCount).toBe(14);
    cf.process("p2", "other", [0.05], 1);
    expect(cf.getConcept(second.conceptId!)!.encounterCount).toBe(11);
  });
});


