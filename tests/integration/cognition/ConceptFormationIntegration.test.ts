import { describe, it, expect, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { Arcon } from "../../../src/core/Arcon.js";
import { ConceptFormation } from "../../../src/cognition/concept-formation/ConceptFormation.js";
import type { Observation } from "../../../src/core/types.js";

function makeDb(prefix: string): { dir: string; db: string } {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  return { dir, db: join(dir, "arcon.db") };
}

function obs(id: string, timestamp: number, features: number[]): Observation {
  return { id, modality: "other", timestamp, features, source: "cf-integration" };
}

function partitionOf(arcon: Arcon): string[] {
  return arcon.conceptFormation
    .getAllConcepts()
    .map((c) => [...c.memberPatternIds].sort().join(","))
    .sort();
}

function workspaceEntry(arcon: Arcon, observationId: string) {
  return arcon.workingMemory
    .getByType("observation")
    .find((e) => e.sourceObservationId === observationId);
}

class FailingConceptFormation extends ConceptFormation {
  override process(): never {
    throw new Error("injected ConceptFormation failure");
  }
}

describe("ConceptFormation Arcon integration", () => {
  it("exposes the concept assignment in WorkingMemory for each observation", () => {
    const { dir, db } = makeDb("arcon-cf-wm-");
    try {
      const arcon = new Arcon({ databasePath: db });
      arcon.start();
      arcon.observe(obs("o1", 1000, [0, 0, 0, 0, 0]));
      arcon.observe(obs("o2", 1001, [0.2, 0.2, 0.2, 0.2, 0.2]));
      arcon.observe(obs("o3", 1002, [0.6, 0.6, 0.6, 0.6, 0.6]));

      const e1 = workspaceEntry(arcon, "o1")!;
      const e2 = workspaceEntry(arcon, "o2")!;
      const e3 = workspaceEntry(arcon, "o3")!;
      expect(e1).not.toBeUndefined();
      const conceptA = e1.metadata.conceptId as string;
      expect(typeof conceptA).toBe("string");
      expect(e2.metadata.conceptId).toBe(conceptA);
      expect(e3.metadata.conceptId).not.toBe(conceptA);
      expect(e1.patternIds).toHaveLength(1);
      expect(e1.metadata.patternId).toBe(e1.patternIds[0]);
      expect(arcon.conceptFormation.getConcept(conceptA)).not.toBeNull();
      expect(
        arcon.conceptFormation.getConceptForPattern(e1.patternIds[0] as string)!.id,
      ).toBe(conceptA);
      expect(arcon.conceptFormation.getConceptCount()).toBe(2);
      arcon.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("preserves unrelated WorkingMemory metadata when adding the concept assignment", () => {
    const { dir, db } = makeDb("arcon-cf-meta-");
    try {
      const arcon = new Arcon({ databasePath: db });
      arcon.start();
      arcon.observe(obs("o1", 1000, [0, 0, 0, 0, 0]));
      const entry = workspaceEntry(arcon, "o1")!;
      arcon.workingMemory.update(entry.id, {
        metadata: { ...entry.metadata, custom: "keep-me" },
      });
      arcon.observe(obs("o2", 1001, [0.01, 0, 0, 0, 0]));
      const second = workspaceEntry(arcon, "o2")!;
      expect(typeof second.metadata.conceptId).toBe("string");
      const rechecked = workspaceEntry(arcon, "o1")!;
      expect(rechecked.metadata.custom).toBe("keep-me");
      expect(rechecked.metadata.conceptId).toBe(entry.metadata.conceptId);
      arcon.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("updates rather than duplicates membership on repeated observations", () => {
    const { dir, db } = makeDb("arcon-cf-repeat-");
    try {
      const arcon = new Arcon({ databasePath: db });
      arcon.start();
      let t = 1000;
      for (let i = 0; i < 10; i++) {
        arcon.observe(obs(`a1-${i}`, t++, [0, 0, 0, 0, 0]));
      }
      for (let i = 0; i < 10; i++) {
        arcon.observe(obs(`a2-${i}`, t++, [0.2, 0.2, 0.2, 0.2, 0.2]));
      }
      expect(arcon.attention.getPatternCount()).toBe(2);
      expect(arcon.conceptFormation.getConceptCount()).toBe(1);
      const concept = arcon.conceptFormation.getAllConcepts()[0]!;
      expect(concept.memberPatternIds).toHaveLength(2);
      expect(new Set(concept.memberPatternIds).size).toBe(2);
      expect(concept.encounterCount).toBe(20);
      expect(concept.centroid).toEqual([0.1, 0.1, 0.1, 0.1, 0.1]);
      arcon.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reconstructs equivalent concepts after restart with new session-local ids", () => {
    const { dir, db } = makeDb("arcon-cf-restart-");
    try {
      const first = new Arcon({ databasePath: db });
      first.start();
      let t = 1000;
      const sequence: Array<[string, number[]]> = [
        ["a1", [0, 0, 0, 0, 0]],
        ["a2", [0.2, 0.2, 0.2, 0.2, 0.2]],
        ["b1", [0.6, 0.6, 0.6, 0.6, 0.6]],
        ["b2", [0.8, 0.8, 0.8, 0.8, 0.8]],
        ["a1b", [0, 0, 0, 0, 0]],
        ["b1b", [0.6, 0.6, 0.6, 0.6, 0.6]],
      ];
      for (const [id, features] of sequence) first.observe(obs(id, t++, features));
      const partitionBefore = partitionOf(first);
      const idsBefore = first.conceptFormation.getAllConcepts().map((c) => c.id);
      const centroidsBefore = first.conceptFormation
        .getAllConcepts()
        .map((c) => c.centroid)
        .sort((x, y) => x[0]! - y[0]!);
      expect(partitionBefore).toHaveLength(2);
      first.stop();

      const second = new Arcon({ databasePath: db });
      second.start();
      expect(partitionOf(second)).toEqual(partitionBefore);
      const idsAfter = second.conceptFormation.getAllConcepts().map((c) => c.id);
      for (const id of idsAfter) expect(idsBefore).not.toContain(id);
      const centroidsAfter = second.conceptFormation
        .getAllConcepts()
        .map((c) => c.centroid)
        .sort((x, y) => x[0]! - y[0]!);
      expect(centroidsAfter).toEqual(centroidsBefore);
      second.stop();

      const third = new Arcon({ databasePath: db });
      third.start();
      expect(partitionOf(third)).toEqual(partitionBefore);
      third.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("does not store transient concept ids in EpisodicMemory", () => {
    const { dir, db } = makeDb("arcon-cf-episodic-");
    try {
      const arcon = new Arcon({ databasePath: db });
      arcon.start();
      arcon.observe(obs("o1", 1000, [0, 0, 0, 0, 0]));
      arcon.observe(obs("o2", 1001, [0.2, 0.2, 0.2, 0.2, 0.2]));
      const conceptIds = arcon.conceptFormation.getAllConcepts().map((c) => c.id);
      const episodes = arcon.episodicMemory.getRecent({ limit: 10 });
      expect(episodes).toHaveLength(2);
      const serialized = JSON.stringify(episodes);
      expect(serialized).not.toContain("conceptId");
      for (const id of conceptIds) expect(serialized).not.toContain(id);
      for (const episode of episodes) {
        expect(typeof episode.patternId).toBe("string");
      }
      arcon.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("isolates ConceptFormation failures from the existing observation pipeline", () => {
    const { dir, db } = makeDb("arcon-cf-failing-");
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const arcon = new Arcon({
        databasePath: db,
        conceptFormation: new FailingConceptFormation(),
      });
      arcon.start();
      let attentionCount = 0;
      let predictionCount = 0;
      arcon.events.subscribe("ATTENTION_UPDATED", () => {
        attentionCount++;
      });
      arcon.events.subscribe("PREDICTION_UPDATED", () => {
        predictionCount++;
      });

      expect(() => arcon.observe(obs("o1", 1000, [0, 0, 0, 0, 0]))).not.toThrow();
      expect(() => arcon.observe(obs("o2", 1001, [0.2, 0.2, 0.2, 0.2, 0.2]))).not.toThrow();

      expect(arcon.attention.getPatternCount()).toBe(2);
      expect(arcon.episodicMemory.getEntryCount()).toBe(2);
      expect(arcon.semanticMemory.getEntryCount()).toBeGreaterThanOrEqual(1);
      expect(attentionCount).toBe(2);
      expect(predictionCount).toBe(2);
      const entry = workspaceEntry(arcon, "o1")!;
      expect(entry).not.toBeUndefined();
      expect(entry.metadata.conceptId).toBeUndefined();
      expect(errorSpy).toHaveBeenCalled();
      arcon.stop();
    } finally {
      errorSpy.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("keeps EventBus cognitive events flowing with ConceptFormation active", () => {
    const { dir, db } = makeDb("arcon-cf-events-");
    try {
      const arcon = new Arcon({ databasePath: db });
      const seen: string[] = [];
      for (const type of [
        "ATTENTION_UPDATED",
        "PREDICTION_UPDATED",
        "LEARNING_UPDATED",
        "WORKSPACE_UPDATED",
      ]) {
        arcon.events.subscribe(type, () => {
          seen.push(type);
        });
      }
      arcon.start();
      arcon.observe(obs("o1", 1000, [0, 0, 0]));
      for (const type of [
        "ATTENTION_UPDATED",
        "PREDICTION_UPDATED",
        "LEARNING_UPDATED",
        "WORKSPACE_UPDATED",
      ]) {
        expect(seen).toContain(type);
      }
      arcon.stop();
      expect(arcon.conceptFormation.getConceptCount()).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("accepts an injected ConceptFormation and threshold", () => {
    const { dir, db } = makeDb("arcon-cf-inject-");
    try {
      const injected = new ConceptFormation({ similarityThreshold: 0.05 });
      const arcon = new Arcon({ databasePath: db, conceptFormation: injected });
      expect(arcon.conceptFormation).toBe(injected);
      arcon.start();
      arcon.observe(obs("o1", 1000, [0, 0, 0, 0, 0]));
      arcon.observe(obs("o2", 1001, [0.2, 0.2, 0.2, 0.2, 0.2]));
      expect(arcon.conceptFormation.getConceptCount()).toBe(2);
      arcon.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});


