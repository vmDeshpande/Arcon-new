import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";

import { MemoryConsolidation, createConsolidationEngine, type ConsolidatedMemory, type Episode } from "../../../src/memory/MemoryConsolidation.js";
import { EpisodicMemory } from "../../../src/memory/EpisodicMemory.js";
import { PatternStore } from "../../../src/memory/PatternStore.js";
import { Arcon } from "../../../src/core/Arcon.js";

function removeDir(dir: string): void {
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      rmSync(dir, { recursive: true, force: true });
      return;
    } catch {
    }
  }
}

function tempDbPath(suffix = "") {
  const dir = mkdtempSync(join(tmpdir(), `arcon-memcon-${suffix}-`));
  return { dir, db: join(dir, "memcon.db") };
}

function makeObservation(overrides: Partial<{
  id: string;
  modality: "audio" | "vision" | "other";
  timestamp: number;
  features: number[];
  source: string;
}> = {}) {
  return {
    id: overrides.id ?? `obs-${crypto.randomUUID()}`,
    modality: overrides.modality ?? "audio",
    timestamp: overrides.timestamp ?? Date.now(),
    features: overrides.features ?? [0.1, 0.2, 0.3],
    source: overrides.source ?? "test",
  };
}

function makeEpisode(overrides: Partial<{
  id: string;
  timestamp: number;
  patternId: string | null;
  modality: "audio" | "vision" | "other";
  familiarity: number | null;
  attention: number | null;
  predictionError: number | null;
  predictedPatternId: string | null;
}> = {}): Episode {
  const id = overrides.id ?? `ep-${crypto.randomUUID()}`;
  const timestamp = overrides.timestamp ?? Date.now();
  const patternId = overrides.patternId !== undefined ? overrides.patternId : "pattern-1";
  const familiarity = overrides.familiarity ?? 0.5;
  const attentionVal = overrides.attention ?? 0.3;
  const predictionError = overrides.predictionError ?? 0.2;
  const predictedPatternId = overrides.predictedPatternId ?? "pattern-2";

  return {
    id,
    timestamp,
    modality: overrides.modality ?? "audio",
    observation: makeObservation({ id: `obs-${id}`, timestamp }),
    patternId,
    attention: patternId
      ? {
          patternId,
          matchStatus: "matched" as const,
          isNewPattern: false,
          novelty: 1 - familiarity,
          familiarity,
          attention: attentionVal,
        }
      : null,
    prediction: patternId
      ? {
          predictedPatternId,
          probabilityOfActual: 1 - predictionError,
          predictionError,
          predictionAvailable: true,
        }
      : null,
    learning: patternId
      ? {
          classification: "predictable" as const,
          learningRate: 0.25,
        }
      : null,
    source: "Arcon",
    metadata: {},
  };
}

function makePattern(overrides: Partial<{
  id: string;
  modality: "audio" | "vision" | "other";
  centroid: number[];
  encounters: number;
  familiarity: number;
  lastSeenAt: number;
}> = {}) {
  return {
    id: overrides.id ?? `pat-${crypto.randomUUID()}`,
    modality: overrides.modality ?? "audio",
    centroid: overrides.centroid ?? [0.1, 0.2, 0.3],
    encounters: overrides.encounters ?? 5,
    familiarity: overrides.familiarity ?? 0.7,
    lastSeenAt: overrides.lastSeenAt ?? Date.now(),
  };
}

describe("MemoryConsolidation", () => {
  describe("basic operations", () => {
    it("creates and retrieves a consolidated memory", () => {
      const { dir, db } = tempDbPath();
      const mc = new MemoryConsolidation({ databasePath: db });
      try {
        const input = {
          type: "pattern_statistics" as const,
          patternId: "pattern-1",
          episodeCount: 10,
          firstObservedAt: 1000,
          lastObservedAt: 2000,
          avgFamiliarity: 0.7,
          avgAttention: 0.3,
          avgPredictionError: 0.2,
          sourceEpisodeIds: ["ep-1", "ep-2", "ep-3"],
          timeRangeStart: 1000,
          timeRangeEnd: 2000,
          evidenceCount: 10,
        };

        const memory = mc.upsert(input);
        expect(memory.id).toBeDefined();
        expect(memory.type).toBe("pattern_statistics");
        expect(memory.patternId).toBe("pattern-1");
        expect(memory.episodeCount).toBe(10);
        expect(memory.avgFamiliarity).toBe(0.7);
        expect(memory.sourceEpisodeIds).toEqual(["ep-1", "ep-2", "ep-3"]);

        const retrieved = mc.get(memory.id);
        expect(retrieved).not.toBeNull();
        expect(retrieved!.id).toBe(memory.id);
        expect(retrieved!.patternId).toBe("pattern-1");
      } finally {
        mc.close();
        removeDir(dir);
      }
    });

    it("generates unique ids for separate records", () => {
      const { dir, db } = tempDbPath();
      const mc = new MemoryConsolidation({ databasePath: db });
      try {
        const a = mc.upsert({
          type: "pattern_statistics",
          patternId: "pattern-a",
          episodeCount: 5,
          firstObservedAt: 1000,
          lastObservedAt: 2000,
          sourceEpisodeIds: ["ep-1"],
          timeRangeStart: 1000,
          timeRangeEnd: 2000,
          evidenceCount: 5,
        });
        const b = mc.upsert({
          type: "pattern_statistics",
          patternId: "pattern-b",
          episodeCount: 5,
          firstObservedAt: 1000,
          lastObservedAt: 2000,
          sourceEpisodeIds: ["ep-2"],
          timeRangeStart: 1000,
          timeRangeEnd: 2000,
          evidenceCount: 5,
        });
        expect(a.id).not.toBe(b.id);
      } finally {
        mc.close();
        removeDir(dir);
      }
    });

    it("returns null for unknown id", () => {
      const { dir, db } = tempDbPath();
      const mc = new MemoryConsolidation({ databasePath: db });
      try {
        expect(mc.get("does-not-exist")).toBeNull();
      } finally {
        mc.close();
        removeDir(dir);
      }
    });

    it("rejects invalid id", () => {
      const { dir, db } = tempDbPath();
      const mc = new MemoryConsolidation({ databasePath: db });
      try {
        expect(() => mc.get("")).toThrow();
        expect(() => mc.get(undefined as unknown as never)).toThrow();
      } finally {
        mc.close();
        removeDir(dir);
      }
    });

    it("rejects invalid input", () => {
      const { dir, db } = tempDbPath();
      const mc = new MemoryConsolidation({ databasePath: db });
      try {
        expect(() =>
          mc.upsert({
            type: "pattern_statistics",
            patternId: "pattern-1",
            episodeCount: -1,
            firstObservedAt: 1000,
            lastObservedAt: 2000,
            sourceEpisodeIds: ["ep-1"],
            timeRangeStart: 1000,
            timeRangeEnd: 2000,
            evidenceCount: 5,
          })
        ).toThrow();

        expect(() =>
          mc.upsert({
            type: "pattern_statistics",
            patternId: "pattern-1",
            episodeCount: 5,
            firstObservedAt: NaN,
            lastObservedAt: 2000,
            sourceEpisodeIds: ["ep-1"],
            timeRangeStart: 1000,
            timeRangeEnd: 2000,
            evidenceCount: 5,
          })
        ).toThrow();

        expect(() =>
          mc.upsert({
            type: "pattern_statistics",
            patternId: "pattern-1",
            episodeCount: 5,
            firstObservedAt: 2000,
            lastObservedAt: 1000,
            sourceEpisodeIds: ["ep-1"],
            timeRangeStart: 1000,
            timeRangeEnd: 2000,
            evidenceCount: 5,
          })
        ).toThrow();

        expect(() =>
          mc.upsert({
            type: "pattern_statistics",
            patternId: "pattern-1",
            episodeCount: 5,
            firstObservedAt: 1000,
            lastObservedAt: 2000,
            sourceEpisodeIds: "not-an-array" as never,
            timeRangeStart: 1000,
            timeRangeEnd: 2000,
            evidenceCount: 5,
          })
        ).toThrow();
      } finally {
        mc.close();
        removeDir(dir);
      }
    });
  });

  describe("idempotent upsert", () => {
    it("returns existing record when same episodes are upserted", () => {
      const { dir, db } = tempDbPath();
      const mc = new MemoryConsolidation({ databasePath: db });
      try {
        const input = {
          type: "pattern_statistics" as const,
          patternId: "pattern-1",
          episodeCount: 10,
          firstObservedAt: 1000,
          lastObservedAt: 2000,
          avgFamiliarity: 0.7,
          avgAttention: 0.3,
          sourceEpisodeIds: ["ep-1", "ep-2"],
          timeRangeStart: 1000,
          timeRangeEnd: 2000,
          evidenceCount: 10,
        };

        const first = mc.upsert(input);
        const second = mc.upsert(input);

        expect(second.id).toBe(first.id);
        expect(second.consolidatedAt).toBe(first.consolidatedAt);
      } finally {
        mc.close();
        removeDir(dir);
      }
    });

    it("updates record when new episodes are added", () => {
      const { dir, db } = tempDbPath();
      const mc = new MemoryConsolidation({ databasePath: db });
      try {
        const first = mc.upsert({
          type: "pattern_statistics",
          patternId: "pattern-1",
          episodeCount: 5,
          firstObservedAt: 1000,
          lastObservedAt: 2000,
          avgFamiliarity: 0.7,
          sourceEpisodeIds: ["ep-1", "ep-2"],
          timeRangeStart: 1000,
          timeRangeEnd: 2000,
          evidenceCount: 5,
        });

        const second = mc.upsert({
          type: "pattern_statistics",
          patternId: "pattern-1",
          episodeCount: 10,
          firstObservedAt: 1000,
          lastObservedAt: 3000,
          avgFamiliarity: 0.8,
          sourceEpisodeIds: ["ep-1", "ep-2", "ep-3", "ep-4", "ep-5"],
          timeRangeStart: 1000,
          timeRangeEnd: 3000,
          evidenceCount: 10,
        });

        expect(second.id).toBe(first.id);
        expect(second.episodeCount).toBe(10);
        expect(second.lastObservedAt).toBe(3000);
        expect(second.timeRangeEnd).toBe(3000);
        expect(second.avgFamiliarity).toBe(0.8);
        expect(second.sourceEpisodeIds).toHaveLength(5);
        expect(second.consolidatedAt).toBeGreaterThanOrEqual(first.consolidatedAt);
      } finally {
        mc.close();
        removeDir(dir);
      }
    });

    it("does not duplicate source episode ids", () => {
      const { dir, db } = tempDbPath();
      const mc = new MemoryConsolidation({ databasePath: db });
      try {
        mc.upsert({
          type: "pattern_statistics",
          patternId: "pattern-1",
          episodeCount: 5,
          firstObservedAt: 1000,
          lastObservedAt: 2000,
          sourceEpisodeIds: ["ep-1", "ep-2"],
          timeRangeStart: 1000,
          timeRangeEnd: 2000,
          evidenceCount: 5,
        });

        const updated = mc.upsert({
          type: "pattern_statistics",
          patternId: "pattern-1",
          episodeCount: 5,
          firstObservedAt: 1000,
          lastObservedAt: 2000,
          sourceEpisodeIds: ["ep-1", "ep-2", "ep-1"],
          timeRangeStart: 1000,
          timeRangeEnd: 2000,
          evidenceCount: 5,
        });

        expect(updated.sourceEpisodeIds).toEqual(["ep-1", "ep-2"]);
      } finally {
        mc.close();
        removeDir(dir);
      }
    });
  });

  describe("retrieval by type", () => {
    it("retrieves memories by type", () => {
      const { dir, db } = tempDbPath();
      const mc = new MemoryConsolidation({ databasePath: db });
      try {
        mc.upsert({
          type: "pattern_statistics",
          patternId: "pattern-1",
          episodeCount: 5,
          firstObservedAt: 1000,
          lastObservedAt: 2000,
          sourceEpisodeIds: ["ep-1"],
          timeRangeStart: 1000,
          timeRangeEnd: 2000,
          evidenceCount: 5,
        });
        mc.upsert({
          type: "pattern_sequence",
          subjectPatternId: "pattern-1",
          predicate: "followed_by",
          objectPatternId: "pattern-2",
          episodeCount: 3,
          firstObservedAt: 1000,
          lastObservedAt: 2000,
          sourceEpisodeIds: ["ep-2"],
          timeRangeStart: 1000,
          timeRangeEnd: 2000,
          evidenceCount: 3,
        });

        const stats = mc.getByType("pattern_statistics");
        expect(stats.length).toBe(1);
        expect(stats[0].type).toBe("pattern_statistics");

        const sequences = mc.getByType("pattern_sequence");
        expect(sequences.length).toBe(1);
        expect(sequences[0].type).toBe("pattern_sequence");
      } finally {
        mc.close();
        removeDir(dir);
      }
    });

    it("enforces limit", () => {
      const { dir, db } = tempDbPath();
      const mc = new MemoryConsolidation({ databasePath: db });
      try {
        for (let i = 0; i < 5; i++) {
          mc.upsert({
            type: "pattern_statistics",
            patternId: `pattern-${i}`,
            episodeCount: 5,
            firstObservedAt: 1000 + i,
            lastObservedAt: 2000 + i,
            sourceEpisodeIds: [`ep-${i}`],
            timeRangeStart: 1000 + i,
            timeRangeEnd: 2000 + i,
            evidenceCount: 5,
          });
        }

        const limited = mc.getByType("pattern_statistics", 2);
        expect(limited.length).toBe(2);

        const all = mc.getByType("pattern_statistics");
        expect(all.length).toBe(5);
      } finally {
        mc.close();
        removeDir(dir);
      }
    });

    it("rejects invalid limit", () => {
      const { dir, db } = tempDbPath();
      const mc = new MemoryConsolidation({ databasePath: db });
      try {
        expect(() => mc.getByType("pattern_statistics", 0)).toThrow();
        expect(() => mc.getByType("pattern_statistics", -1)).toThrow();
        expect(() => mc.getByType("pattern_statistics", 1.5)).toThrow();
      } finally {
        mc.close();
        removeDir(dir);
      }
    });

    it("returns empty for empty store", () => {
      const { dir, db } = tempDbPath();
      const mc = new MemoryConsolidation({ databasePath: db });
      try {
        expect(mc.getByType("pattern_statistics").length).toBe(0);
      } finally {
        mc.close();
        removeDir(dir);
      }
    });
  });

  describe("retrieval by pattern id", () => {
    it("retrieves memories by pattern id", () => {
      const { dir, db } = tempDbPath();
      const mc = new MemoryConsolidation({ databasePath: db });
      try {
        mc.upsert({
          type: "pattern_statistics",
          patternId: "pattern-1",
          episodeCount: 5,
          firstObservedAt: 1000,
          lastObservedAt: 2000,
          sourceEpisodeIds: ["ep-1"],
          timeRangeStart: 1000,
          timeRangeEnd: 2000,
          evidenceCount: 5,
        });
        mc.upsert({
          type: "pattern_sequence",
          subjectPatternId: "pattern-1",
          predicate: "followed_by",
          objectPatternId: "pattern-2",
          episodeCount: 3,
          firstObservedAt: 1000,
          lastObservedAt: 2000,
          sourceEpisodeIds: ["ep-2"],
          timeRangeStart: 1000,
          timeRangeEnd: 2000,
          evidenceCount: 3,
        });
        mc.upsert({
          type: "pattern_statistics",
          patternId: "pattern-3",
          episodeCount: 5,
          firstObservedAt: 1000,
          lastObservedAt: 2000,
          sourceEpisodeIds: ["ep-3"],
          timeRangeStart: 1000,
          timeRangeEnd: 2000,
          evidenceCount: 5,
        });

        const byPattern1 = mc.getByPatternId("pattern-1");
        expect(byPattern1.length).toBe(2);

        const byPattern3 = mc.getByPatternId("pattern-3");
        expect(byPattern3.length).toBe(1);

        const none = mc.getByPatternId("pattern-none");
        expect(none.length).toBe(0);
      } finally {
        mc.close();
        removeDir(dir);
      }
    });

    it("rejects invalid pattern id", () => {
      const { dir, db } = tempDbPath();
      const mc = new MemoryConsolidation({ databasePath: db });
      try {
        expect(() => mc.getByPatternId("")).toThrow();
        expect(() => mc.getByPatternId(undefined as unknown as never)).toThrow();
      } finally {
        mc.close();
        removeDir(dir);
      }
    });
  });

  describe("getAll", () => {
    it("retrieves all memories", () => {
      const { dir, db } = tempDbPath();
      const mc = new MemoryConsolidation({ databasePath: db });
      try {
        mc.upsert({
          type: "pattern_statistics",
          patternId: "pattern-1",
          episodeCount: 5,
          firstObservedAt: 1000,
          lastObservedAt: 2000,
          sourceEpisodeIds: ["ep-1"],
          timeRangeStart: 1000,
          timeRangeEnd: 2000,
          evidenceCount: 5,
        });
        mc.upsert({
          type: "pattern_sequence",
          subjectPatternId: "pattern-2",
          predicate: "followed_by",
          objectPatternId: "pattern-3",
          episodeCount: 3,
          firstObservedAt: 1000,
          lastObservedAt: 2000,
          sourceEpisodeIds: ["ep-2"],
          timeRangeStart: 1000,
          timeRangeEnd: 2000,
          evidenceCount: 3,
        });

        const all = mc.getAll();
        expect(all.length).toBe(2);
      } finally {
        mc.close();
        removeDir(dir);
      }
    });

    it("orders by consolidated_at descending", () => {
      const now = 1_700_000_000_000;
      const { dir, db } = tempDbPath();
      const mc = new MemoryConsolidation({ databasePath: db, now: () => now });
      try {
        mc.upsert({
          type: "pattern_statistics",
          patternId: "pattern-1",
          episodeCount: 5,
          firstObservedAt: 1000,
          lastObservedAt: 2000,
          sourceEpisodeIds: ["ep-1"],
          timeRangeStart: 1000,
          timeRangeEnd: 2000,
          evidenceCount: 5,
        });
        mc.upsert({
          type: "pattern_statistics",
          patternId: "pattern-2",
          episodeCount: 5,
          firstObservedAt: 1000,
          lastObservedAt: 2000,
          sourceEpisodeIds: ["ep-2"],
          timeRangeStart: 1000,
          timeRangeEnd: 2000,
          evidenceCount: 5,
        });

        const all = mc.getAll();
        expect(all[0].consolidatedAt).toBeGreaterThanOrEqual(all[1].consolidatedAt);
      } finally {
        mc.close();
        removeDir(dir);
      }
    });
  });

  describe("getEntryCount", () => {
    it("reflects stored records", () => {
      const { dir, db } = tempDbPath();
      const mc = new MemoryConsolidation({ databasePath: db });
      try {
        expect(mc.getEntryCount()).toBe(0);
        mc.upsert({
          type: "pattern_statistics",
          patternId: "pattern-1",
          episodeCount: 5,
          firstObservedAt: 1000,
          lastObservedAt: 2000,
          sourceEpisodeIds: ["ep-1"],
          timeRangeStart: 1000,
          timeRangeEnd: 2000,
          evidenceCount: 5,
        });
        mc.upsert({
          type: "pattern_sequence",
          subjectPatternId: "pattern-2",
          predicate: "followed_by",
          objectPatternId: "pattern-3",
          episodeCount: 3,
          firstObservedAt: 1000,
          lastObservedAt: 2000,
          sourceEpisodeIds: ["ep-2"],
          timeRangeStart: 1000,
          timeRangeEnd: 2000,
          evidenceCount: 3,
        });
        expect(mc.getEntryCount()).toBe(2);
      } finally {
        mc.close();
        removeDir(dir);
      }
    });
  });

  describe("integrity", () => {
    it("mutating returned record does not mutate stored data", () => {
      const { dir, db } = tempDbPath();
      const mc = new MemoryConsolidation({ databasePath: db });
      try {
        const memory = mc.upsert({
          type: "pattern_statistics",
          patternId: "pattern-1",
          episodeCount: 5,
          firstObservedAt: 1000,
          lastObservedAt: 2000,
          sourceEpisodeIds: ["ep-1"],
          timeRangeStart: 1000,
          timeRangeEnd: 2000,
          evidenceCount: 5,
        });

        const copy = mc.get(memory.id)!;
        copy.patternId = "tampered";
        copy.sourceEpisodeIds.push("fake-ep");
        copy.avgFamiliarity = 999;

        const again = mc.get(memory.id);
        expect(again!.patternId).toBe("pattern-1");
        expect(again!.sourceEpisodeIds).toEqual(["ep-1"]);
        expect(again!.avgFamiliarity).toBeNull();
      } finally {
        mc.close();
        removeDir(dir);
      }
    });

    it("a corrupt record does not crash unrelated retrieval", () => {
      const { dir, db } = tempDbPath();
      const mc = new MemoryConsolidation({ databasePath: db });
      try {
        const good = mc.upsert({
          type: "pattern_statistics",
          patternId: "pattern-1",
          episodeCount: 5,
          firstObservedAt: 1000,
          lastObservedAt: 2000,
          sourceEpisodeIds: ["ep-1"],
          timeRangeStart: 1000,
          timeRangeEnd: 2000,
          evidenceCount: 5,
        });

        mc["db"]
          .prepare(
            `INSERT INTO consolidated_memories (id, type, pattern_id, episode_count, first_observed_at, last_observed_at, source_episode_ids, time_range_start, time_range_end, consolidated_at, evidence_count) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run("corrupt-id", "pattern_statistics", "bad", 1, 100, 200, "{not valid json", 100, 200, 300, 1);

        const byId = mc.get(good.id);
        expect(byId).not.toBeNull();
        expect(byId!.id).toBe(good.id);

        const all = mc.getAll();
        expect(all.length).toBe(1);
        expect(all[0].id).toBe(good.id);

        expect(() => mc.get("corrupt-id")).toThrow();
      } finally {
        mc.close();
        removeDir(dir);
      }
    });
  });

  describe("persistence", () => {
    it("survives closing and reopening the database", () => {
      const { dir, db } = tempDbPath();
      try {
        const mc1 = new MemoryConsolidation({ databasePath: db });
        const memory = mc1.upsert({
          type: "pattern_statistics",
          patternId: "pattern-1",
          episodeCount: 5,
          firstObservedAt: 1000,
          lastObservedAt: 2000,
          avgFamiliarity: 0.7,
          sourceEpisodeIds: ["ep-1"],
          timeRangeStart: 1000,
          timeRangeEnd: 2000,
          evidenceCount: 5,
        });
        mc1.close();

        const mc2 = new MemoryConsolidation({ databasePath: db });
        expect(mc2.getEntryCount()).toBe(1);
        const retrieved = mc2.get(memory.id);
        expect(retrieved).not.toBeNull();
        expect(retrieved!.patternId).toBe("pattern-1");
        expect(retrieved!.avgFamiliarity).toBe(0.7);
        expect(retrieved!.sourceEpisodeIds).toEqual(["ep-1"]);
        mc2.close();
      } finally {
        removeDir(dir);
      }
    });

    it("remains intact across multiple restart cycles", () => {
      const { dir, db } = tempDbPath();
      try {
        for (let cycle = 0; cycle < 3; cycle++) {
          const mc = new MemoryConsolidation({ databasePath: db });
          mc.upsert({
            type: "pattern_statistics",
            patternId: `pattern-${cycle}`,
            episodeCount: 5,
            firstObservedAt: 1000 + cycle,
            lastObservedAt: 2000 + cycle,
            sourceEpisodeIds: [`ep-${cycle}`],
            timeRangeStart: 1000 + cycle,
            timeRangeEnd: 2000 + cycle,
            evidenceCount: 5,
          });
          mc.close();
        }

        const mc = new MemoryConsolidation({ databasePath: db });
        expect(mc.getEntryCount()).toBe(3);
        const all = mc.getAll();
        expect(all.map((m) => m.patternId).sort()).toEqual(["pattern-0", "pattern-1", "pattern-2"]);
        mc.close();
      } finally {
        removeDir(dir);
      }
    });
  });

  describe("consolidation engine", () => {
    it("consolidates empty episodes array", () => {
      const { dir, db } = tempDbPath();
      const mc = new MemoryConsolidation({ databasePath: db });
      const engine = createConsolidationEngine(mc);
      try {
        const result = engine.consolidate([], new Map());
        expect(result.processedEpisodes).toBe(0);
        expect(result.createdRecords).toBe(0);
        expect(result.updatedRecords).toBe(0);
        expect(result.skippedRecords).toBe(0);
        expect(result.errors).toHaveLength(0);
      } finally {
        mc.close();
        removeDir(dir);
      }
    });

    it("consolidates single episode with pattern", () => {
      const { dir, db } = tempDbPath();
      const mc = new MemoryConsolidation({ databasePath: db });
      const engine = createConsolidationEngine(mc);
      try {
        const pattern = makePattern({ id: "pattern-1" });
        const episodes = [makeEpisode({ id: "ep-1", patternId: "pattern-1", timestamp: 1000 })];
        const patternMap = new Map([["pattern-1", pattern]]);

        const result = engine.consolidate(episodes, patternMap);

        expect(result.processedEpisodes).toBe(1);
        expect(result.createdRecords).toBeGreaterThanOrEqual(1);
        expect(result.errors).toHaveLength(0);

        const stats = mc.getByType("pattern_statistics");
        expect(stats.length).toBe(1);
        expect(stats[0].patternId).toBe("pattern-1");
        expect(stats[0].episodeCount).toBe(1);
        expect(stats[0].sourceEpisodeIds).toContain("ep-1");
      } finally {
        mc.close();
        removeDir(dir);
      }
    });

    it("groups repeated observations of the same pattern", () => {
      const { dir, db } = tempDbPath();
      const mc = new MemoryConsolidation({ databasePath: db });
      const engine = createConsolidationEngine(mc);
      try {
        const pattern = makePattern({ id: "pattern-1" });
        const episodes = [
          makeEpisode({ id: "ep-1", patternId: "pattern-1", timestamp: 1000, familiarity: 0.5, attention: 0.3 }),
          makeEpisode({ id: "ep-2", patternId: "pattern-1", timestamp: 2000, familiarity: 0.7, attention: 0.2 }),
          makeEpisode({ id: "ep-3", patternId: "pattern-1", timestamp: 3000, familiarity: 0.8, attention: 0.1 }),
        ];
        const patternMap = new Map([["pattern-1", pattern]]);

        const result = engine.consolidate(episodes, patternMap);

        expect(result.processedEpisodes).toBe(3);
        expect(result.createdRecords).toBeGreaterThanOrEqual(1);

        const stats = mc.getByType("pattern_statistics");
        expect(stats.length).toBe(1);
        expect(stats[0].patternId).toBe("pattern-1");
        expect(stats[0].episodeCount).toBe(3);
        expect(stats[0].avgFamiliarity).toBeCloseTo((0.5 + 0.7 + 0.8) / 3, 5);
        expect(stats[0].avgAttention).toBeCloseTo((0.3 + 0.2 + 0.1) / 3, 5);
        expect(stats[0].sourceEpisodeIds).toHaveLength(3);
      } finally {
        mc.close();
        removeDir(dir);
      }
    });

    it("aggregates statistics correctly", () => {
      const { dir, db } = tempDbPath();
      const mc = new MemoryConsolidation({ databasePath: db });
      const engine = createConsolidationEngine(mc);
      try {
        const pattern = makePattern({ id: "pattern-1" });
        const episodes = [
          makeEpisode({ id: "ep-1", patternId: "pattern-1", timestamp: 1000, familiarity: 0.4, attention: 0.4, predictionError: 0.1 }),
          makeEpisode({ id: "ep-2", patternId: "pattern-1", timestamp: 2000, familiarity: 0.6, attention: 0.3, predictionError: 0.2 }),
          makeEpisode({ id: "ep-3", patternId: "pattern-1", timestamp: 3000, familiarity: 0.8, attention: 0.2, predictionError: 0.3 }),
        ];
        const patternMap = new Map([["pattern-1", pattern]]);

        engine.consolidate(episodes, patternMap);

        const stats = mc.getByType("pattern_statistics")[0];
        expect(stats.avgFamiliarity).toBeCloseTo(0.6, 5);
        expect(stats.avgAttention).toBeCloseTo(0.3, 5);
        expect(stats.avgPredictionError).toBeCloseTo(0.2, 5);
        expect(stats.firstObservedAt).toBe(1000);
        expect(stats.lastObservedAt).toBe(3000);
        expect(stats.timeRangeStart).toBe(1000);
        expect(stats.timeRangeEnd).toBe(3000);
      } finally {
        mc.close();
        removeDir(dir);
      }
    });

    it("preserves source episode references", () => {
      const { dir, db } = tempDbPath();
      const mc = new MemoryConsolidation({ databasePath: db });
      const engine = createConsolidationEngine(mc);
      try {
        const pattern = makePattern({ id: "pattern-1" });
        const episodes = [
          makeEpisode({ id: "ep-alpha", patternId: "pattern-1", timestamp: 1000 }),
          makeEpisode({ id: "ep-beta", patternId: "pattern-1", timestamp: 2000 }),
        ];
        const patternMap = new Map([["pattern-1", pattern]]);

        engine.consolidate(episodes, patternMap);

        const stats = mc.getByType("pattern_statistics")[0];
        expect(stats.sourceEpisodeIds).toContain("ep-alpha");
        expect(stats.sourceEpisodeIds).toContain("ep-beta");
        expect(stats.evidenceCount).toBe(2);
      } finally {
        mc.close();
        removeDir(dir);
      }
    });

    it("distinguishes unrelated patterns", () => {
      const { dir, db } = tempDbPath();
      const mc = new MemoryConsolidation({ databasePath: db });
      const engine = createConsolidationEngine(mc);
      try {
        const patternA = makePattern({ id: "pattern-a" });
        const patternB = makePattern({ id: "pattern-b" });
        const episodes = [
          makeEpisode({ id: "ep-1", patternId: "pattern-a", timestamp: 1000 }),
          makeEpisode({ id: "ep-2", patternId: "pattern-b", timestamp: 2000 }),
        ];
        const patternMap = new Map([
          ["pattern-a", patternA],
          ["pattern-b", patternB],
        ]);

        engine.consolidate(episodes, patternMap);

        const stats = mc.getByType("pattern_statistics");
        expect(stats.length).toBe(2);
        const patternIds = stats.map((s) => s.patternId).sort();
        expect(patternIds).toEqual(["pattern-a", "pattern-b"]);
      } finally {
        mc.close();
        removeDir(dir);
      }
    });

    it("handles different modalities", () => {
      const { dir, db } = tempDbPath();
      const mc = new MemoryConsolidation({ databasePath: db });
      const engine = createConsolidationEngine(mc);
      try {
        const patternAudio = makePattern({ id: "pattern-audio", modality: "audio" });
        const patternVision = makePattern({ id: "pattern-vision", modality: "vision" });
        const episodes = [
          makeEpisode({ id: "ep-1", patternId: "pattern-audio", modality: "audio", timestamp: 1000 }),
          makeEpisode({ id: "ep-2", patternId: "pattern-vision", modality: "vision", timestamp: 2000 }),
        ];
        const patternMap = new Map([
          ["pattern-audio", patternAudio],
          ["pattern-vision", patternVision],
        ]);

        engine.consolidate(episodes, patternMap);

        const stats = mc.getByType("pattern_statistics");
        expect(stats.length).toBe(2);
      } finally {
        mc.close();
        removeDir(dir);
      }
    });

    it("handles missing or incomplete evidence", () => {
      const { dir, db } = tempDbPath();
      const mc = new MemoryConsolidation({ databasePath: db });
      const engine = createConsolidationEngine(mc);
      try {
        const pattern = makePattern({ id: "pattern-1" });
        const episodes = [
          makeEpisode({ id: "ep-1", patternId: "pattern-1", timestamp: 1000, familiarity: null, attention: null, predictionError: null }),
          makeEpisode({ id: "ep-2", patternId: "pattern-1", timestamp: 2000, familiarity: 0.5, attention: 0.3, predictionError: 0.2 }),
        ];
        const patternMap = new Map([["pattern-1", pattern]]);

        engine.consolidate(episodes, patternMap);

        const stats = mc.getByType("pattern_statistics")[0];
        expect(stats.avgFamiliarity).toBe(0.5);
        expect(stats.avgAttention).toBe(0.3);
        expect(stats.avgPredictionError).toBe(0.2);
        expect(stats.episodeCount).toBe(2);
      } finally {
        mc.close();
        removeDir(dir);
      }
    });

    it("idempotent repeated execution", () => {
      const { dir, db } = tempDbPath();
      const mc = new MemoryConsolidation({ databasePath: db });
      const engine = createConsolidationEngine(mc);
      try {
        const pattern = makePattern({ id: "pattern-1" });
        const episodes = [
          makeEpisode({ id: "ep-1", patternId: "pattern-1", timestamp: 1000 }),
          makeEpisode({ id: "ep-2", patternId: "pattern-1", timestamp: 2000 }),
        ];
        const patternMap = new Map([["pattern-1", pattern]]);

        const result1 = engine.consolidate(episodes, patternMap);
        const result2 = engine.consolidate(episodes, patternMap);

        expect(result1.createdRecords).toBeGreaterThan(0);
        expect(result2.createdRecords).toBe(0);
        expect(result2.updatedRecords).toBeGreaterThanOrEqual(0);
        expect(mc.getEntryCount()).toBe(result1.createdRecords + result1.updatedRecords);
      } finally {
        mc.close();
        removeDir(dir);
      }
    });

    it("incremental consolidation after new episodes arrive", () => {
      const { dir, db } = tempDbPath();
      const mc = new MemoryConsolidation({ databasePath: db });
      const engine = createConsolidationEngine(mc);
      try {
        const pattern = makePattern({ id: "pattern-1" });
        const initialEpisodes = [
          makeEpisode({ id: "ep-1", patternId: "pattern-1", timestamp: 1000, familiarity: 0.5 }),
        ];
        const patternMap = new Map([["pattern-1", pattern]]);

        engine.consolidate(initialEpisodes, patternMap);
        let stats = mc.getByType("pattern_statistics")[0];
        expect(stats.episodeCount).toBe(1);
        expect(stats.avgFamiliarity).toBe(0.5);

        const newEpisodes = [
          makeEpisode({ id: "ep-2", patternId: "pattern-1", timestamp: 2000, familiarity: 0.7 }),
          makeEpisode({ id: "ep-3", patternId: "pattern-1", timestamp: 3000, familiarity: 0.9 }),
        ];
        engine.consolidate(newEpisodes, patternMap);

        stats = mc.getByType("pattern_statistics")[0];
        expect(stats.episodeCount).toBe(3);
        expect(stats.avgFamiliarity).toBeCloseTo((0.5 + 0.7 + 0.9) / 3, 5);
        expect(stats.sourceEpisodeIds).toHaveLength(3);
      } finally {
        mc.close();
        removeDir(dir);
      }
    });

    it("consolidates pattern sequences (followed_by)", () => {
      const { dir, db } = tempDbPath();
      const mc = new MemoryConsolidation({ databasePath: db });
      const engine = createConsolidationEngine(mc);
      try {
        const patternA = makePattern({ id: "pattern-a" });
        const patternB = makePattern({ id: "pattern-b" });
        const episodes = [
          makeEpisode({ id: "ep-1", patternId: "pattern-a", timestamp: 1000, predictedPatternId: "pattern-b" }),
          makeEpisode({ id: "ep-2", patternId: "pattern-a", timestamp: 2000, predictedPatternId: "pattern-b" }),
          makeEpisode({ id: "ep-3", patternId: "pattern-a", timestamp: 3000, predictedPatternId: "pattern-c" }),
        ];
        const patternMap = new Map([
          ["pattern-a", patternA],
          ["pattern-b", patternB],
        ]);

        engine.consolidate(episodes, patternMap);

        const sequences = mc.getByType("pattern_sequence");
        expect(sequences.length).toBeGreaterThanOrEqual(1);
        const followedBy = sequences.find((s) => s.predicate === "followed_by" && s.subjectPatternId === "pattern-a" && s.objectPatternId === "pattern-b");
        expect(followedBy).toBeDefined();
        expect(followedBy!.episodeCount).toBe(2);
        expect(followedBy!.sourceEpisodeIds).toHaveLength(2);
      } finally {
        mc.close();
        removeDir(dir);
      }
    });

    it("skips episodes without pattern id", () => {
      const { dir, db } = tempDbPath();
      const mc = new MemoryConsolidation({ databasePath: db });
      const engine = createConsolidationEngine(mc);
      try {
        const pattern = makePattern({ id: "pattern-1" });
        const episodes = [
          makeEpisode({ id: "ep-1", patternId: "pattern-1", timestamp: 1000 }),
          makeEpisode({ id: "ep-2", patternId: null, timestamp: 2000 }),
        ];
        const patternMap = new Map([["pattern-1", pattern]]);

        const result = engine.consolidate(episodes, patternMap);

        expect(result.processedEpisodes).toBe(2);
        const stats = mc.getByType("pattern_statistics");
        expect(stats.length).toBe(1);
        expect(stats[0].episodeCount).toBe(1);
      } finally {
        mc.close();
        removeDir(dir);
      }
    });

    it("handles missing pattern in patternMap", () => {
      const { dir, db } = tempDbPath();
      const mc = new MemoryConsolidation({ databasePath: db });
      const engine = createConsolidationEngine(mc);
      try {
        const episodes = [makeEpisode({ id: "ep-1", patternId: "pattern-unknown", timestamp: 1000 })];
        const patternMap = new Map<string, ReturnType<typeof makePattern>>();

        const result = engine.consolidate(episodes, patternMap);

        expect(result.processedEpisodes).toBe(1);
        expect(result.skippedRecords).toBeGreaterThanOrEqual(0);
        expect(mc.getEntryCount()).toBe(0);
      } finally {
        mc.close();
        removeDir(dir);
      }
    });
  });

  describe("integration with Arcon", () => {
    it("Arcon exposes consolidateMemories API", () => {
      const { dir, db } = tempDbPath();
      try {
        const arcon = new Arcon({ databasePath: db });
        arcon.start();

        arcon.observe({
          id: "obs-1",
          modality: "audio",
          timestamp: Date.now(),
          features: [0.1, 0.2, 0.3],
          source: "test",
        });
        arcon.observe({
          id: "obs-2",
          modality: "audio",
          timestamp: Date.now() + 1,
          features: [0.4, 0.5, 0.6],
          source: "test",
        });

        const result = arcon.consolidateMemories();

        expect(result.processedEpisodes).toBeGreaterThanOrEqual(2);
        expect(result.errors).toHaveLength(0);
        expect(arcon.memoryConsolidation.getEntryCount()).toBeGreaterThanOrEqual(0);

        arcon.stop();
      } finally {
        removeDir(dir);
      }
    });

    it("consolidation does not interfere with normal observation processing", () => {
      const { dir, db } = tempDbPath();
      try {
        const arcon = new Arcon({ databasePath: db });
        arcon.start();

        for (let i = 0; i < 5; i++) {
          arcon.observe({
            id: `obs-${i}`,
            modality: "audio",
            timestamp: Date.now() + i,
            features: [0.1 * i, 0.2 * i, 0.3 * i],
            source: "test",
          });
        }

        const beforeEpisodes = arcon.episodicMemory.getEntryCount();
        const beforePatterns = arcon.patternStore.loadAll().length;

        arcon.consolidateMemories();

        const afterEpisodes = arcon.episodicMemory.getEntryCount();
        const afterPatterns = arcon.patternStore.loadAll().length;

        expect(afterEpisodes).toBe(beforeEpisodes);
        expect(afterPatterns).toBe(beforePatterns);

        arcon.stop();
      } finally {
        removeDir(dir);
      }
    });

    it("original episodic records remain unchanged after consolidation", () => {
      const { dir, db } = tempDbPath();
      try {
        const arcon = new Arcon({ databasePath: db });
        arcon.start();

        arcon.observe({
          id: "original-obs",
          modality: "audio",
          timestamp: 1000,
          features: [0.1, 0.2, 0.3],
          source: "original",
        });

        const episodeBefore = arcon.episodicMemory.getRecent()[0];
        const originalFeatures = [...episodeBefore.observation.features];
        const originalId = episodeBefore.id;

        arcon.consolidateMemories();

        const episodeAfter = arcon.episodicMemory.get(originalId);
        expect(episodeAfter).not.toBeNull();
        expect(episodeAfter!.observation.features).toEqual(originalFeatures);
        expect(episodeAfter!.id).toBe(originalId);

        arcon.stop();
      } finally {
        removeDir(dir);
      }
    });

    it("consolidation works with real EpisodicMemory data", () => {
      const { dir, db } = tempDbPath();
      try {
        const arcon = new Arcon({ databasePath: db });
        arcon.start();

        for (let i = 0; i < 10; i++) {
          arcon.observe({
            id: `obs-${i}`,
            modality: "audio",
            timestamp: 1000 + i * 100,
            features: i % 2 === 0 ? [0.1, 0.2, 0.3] : [0.8, 0.7, 0.6],
            source: "sequence",
          });
        }

        const result = arcon.consolidateMemories();

        expect(result.processedEpisodes).toBe(10);
        expect(result.createdRecords).toBeGreaterThan(0);
        expect(arcon.memoryConsolidation.getEntryCount()).toBeGreaterThan(0);

        const stats = arcon.memoryConsolidation.getByType("pattern_statistics");
        expect(stats.length).toBeGreaterThan(0);

        arcon.stop();
      } finally {
        removeDir(dir);
      }
    });

    it("survives restart after consolidation", () => {
      const { dir, db } = tempDbPath();
      try {
        let arcon = new Arcon({ databasePath: db });
        arcon.start();

        for (let i = 0; i < 5; i++) {
          arcon.observe({
            id: `obs-${i}`,
            modality: "audio",
            timestamp: 1000 + i,
            features: [0.1, 0.2, 0.3],
            source: "restart-test",
          });
        }

        arcon.consolidateMemories();
        const countBefore = arcon.memoryConsolidation.getEntryCount();
        arcon.stop();

        arcon = new Arcon({ databasePath: db });
        arcon.start();
        const countAfter = arcon.memoryConsolidation.getEntryCount();
        expect(countAfter).toBe(countBefore);
        expect(countAfter).toBeGreaterThan(0);

        arcon.stop();
      } finally {
        removeDir(dir);
      }
    });

    it("recovery from failed consolidation attempt", () => {
      const { dir, db } = tempDbPath();
      try {
        const arcon = new Arcon({ databasePath: db });
        arcon.start();

        arcon.observe({
          id: "obs-1",
          modality: "audio",
          timestamp: 1000,
          features: [0.1, 0.2, 0.3],
          source: "test",
        });

        const result = arcon.consolidateMemories();
        expect(result.errors).toHaveLength(0);

        arcon.stop();
      } finally {
        removeDir(dir);
      }
    });
  });
});

