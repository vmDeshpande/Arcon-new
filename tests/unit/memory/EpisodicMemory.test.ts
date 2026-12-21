import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";

import { EpisodicMemory } from "../../../src/memory/EpisodicMemory.js";
import { Arcon } from "../../../src/core/Arcon.js";

// Windows briefly holds a SQLite file lock after close(), so directory cleanup
// can race with EBUSY. Retry briefly so test logic failures are not masked by
// the pre-existing Windows cleanup flake (same as tests/Prediction.test.ts).
function removeDir(dir: string): void {
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      rmSync(dir, { recursive: true, force: true });
      return;
    } catch {
      // Swallow cleanup failures: the pre-existing Windows EBUSY file-lock
      // flake (same as tests/Prediction.test.ts) must not fail test logic
      // assertions. Follows the pattern used by BetaIntegration.test.ts etc.
    }
  }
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

function makeEpisodeInput(overrides: Partial<{
  observation: ReturnType<typeof makeObservation>;
  patternId: string | null;
  source: string;
}> = {}) {
  return {
    observation: overrides.observation ?? makeObservation(),
    patternId: overrides.patternId ?? "pattern-1",
    attention: {
      patternId: "pattern-1",
      matchStatus: "matched" as const,
      isNewPattern: false,
      novelty: 0.1,
      familiarity: 0.9,
      attention: 0.1,
    },
    prediction: {
      predictedPatternId: "pattern-2",
      probabilityOfActual: 0.8,
      predictionError: 0.2,
      predictionAvailable: true,
    },
    learning: {
      classification: "predictable" as const,
      learningRate: 0.25,
    },
    source: overrides.source ?? "Arcon",
    ...overrides,
  };
}

function tempDbPath(suffix = "") {
  const dir = mkdtempSync(join(tmpdir(), `arcon-ep-${suffix}-`));
  return { dir, db: join(dir, "episodes.db") };
}

describe("Episodic Memory", () => {
  describe("recording", () => {
    it("stores a valid episode and returns it", () => {
      const { db } = tempDbPath();
      const em = new EpisodicMemory({ databasePath: db });
      try {
        const input = makeEpisodeInput();
        const episode = em.record(input);

        expect(episode.id).toBeDefined();
        expect(typeof episode.id).toBe("string");
        expect(episode.timestamp).toBe(input.observation.timestamp);
        expect(episode.modality).toBe(input.observation.modality);
        expect(episode.observation).toEqual(input.observation);
        expect(episode.patternId).toBe("pattern-1");
        expect(episode.source).toBe("Arcon");
        expect(episode.attention).not.toBeNull();
        expect(episode.prediction).not.toBeNull();
        expect(episode.learning).not.toBeNull();
        expect(em.getEntryCount()).toBe(1);
      } finally {
        em.close();
        removeDir(join(dirname(db)));
      }
    });

    it("generates unique ids for separate episodes", () => {
      const { db } = tempDbPath();
      const em = new EpisodicMemory({ databasePath: db });
      try {
        const a = em.record(makeEpisodeInput());
        const b = em.record(makeEpisodeInput());
        expect(a.id).not.toBe(b.id);
        expect(em.getEntryCount()).toBe(2);
      } finally {
        em.close();
        removeDir(join(dirname(db)));
      }
    });

    it("preserves timestamps and provenance", () => {
      const now = 1_700_000_000_000;
      const { db } = tempDbPath();
      const em = new EpisodicMemory({ databasePath: db, now: () => now });
      try {
        const obs = makeObservation({ timestamp: 1_699_999_999_000 });
        const episode = em.record(makeEpisodeInput({ observation: obs, source: "lab" }));

        expect(episode.timestamp).toBe(1_699_999_999_000);
        expect(episode.source).toBe("lab");
        const retrieved = em.get(episode.id);
        expect(retrieved!.timestamp).toBe(1_699_999_999_000);
        expect(retrieved!.source).toBe("lab");
      } finally {
        em.close();
        removeDir(join(dirname(db)));
      }
    });

    it("preserves associated pattern references", () => {
      const { db } = tempDbPath();
      const em = new EpisodicMemory({ databasePath: db });
      try {
        const episode = em.record(makeEpisodeInput({ patternId: "pat-42" }));
        expect(episode.patternId).toBe("pat-42");
        const retrieved = em.get(episode.id);
        expect(retrieved!.patternId).toBe("pat-42");
      } finally {
        em.close();
        removeDir(join(dirname(db)));
      }
    });

    it("handles missing optional cognitive results", () => {
      const { db } = tempDbPath();
      const em = new EpisodicMemory({ databasePath: db });
      try {
        const episode = em.record({
          observation: makeObservation(),
          patternId: null,
          attention: null,
          prediction: null,
          learning: null,
          source: "minimal",
        });

        expect(episode.patternId).toBeNull();
        expect(episode.attention).toBeNull();
        expect(episode.prediction).toBeNull();
        expect(episode.learning).toBeNull();
        expect(em.getEntryCount()).toBe(1);
      } finally {
        em.close();
        removeDir(join(dirname(db)));
      }
    });

    it("rejects missing observation", () => {
      const { db } = tempDbPath();
      const em = new EpisodicMemory({ databasePath: db });
      try {
        expect(() =>
          em.record({
            observation: undefined as unknown as never,
            patternId: null,
            attention: null,
            prediction: null,
            learning: null,
            source: "x",
          })
        ).toThrow();
      } finally {
        em.close();
        removeDir(join(dirname(db)));
      }
    });

    it("rejects non-finite timestamp", () => {
      const { db } = tempDbPath();
      const em = new EpisodicMemory({ databasePath: db });
      try {
        expect(() =>
          em.record({
            observation: makeObservation({ timestamp: NaN }),
            patternId: null,
            attention: null,
            prediction: null,
            learning: null,
            source: "x",
          })
        ).toThrow();
      } finally {
        em.close();
        removeDir(join(dirname(db)));
      }
    });

    it("rejects empty source", () => {
      const { db } = tempDbPath();
      const em = new EpisodicMemory({ databasePath: db });
      try {
        expect(() =>
          em.record({
            observation: makeObservation(),
            patternId: null,
            attention: null,
            prediction: null,
            learning: null,
            source: "",
          })
        ).toThrow();
      } finally {
        em.close();
        removeDir(join(dirname(db)));
      }
    });
  });

  describe("retrieval", () => {
    it("retrieves an episode by id", () => {
      const { db } = tempDbPath();
      const em = new EpisodicMemory({ databasePath: db });
      try {
        const episode = em.record(makeEpisodeInput());
        const retrieved = em.get(episode.id);
        expect(retrieved).not.toBeNull();
        expect(retrieved!.id).toBe(episode.id);
        expect(retrieved!.observation.id).toBe(episode.observation.id);
      } finally {
        em.close();
        removeDir(join(dirname(db)));
      }
    });

    it("returns null for unknown id", () => {
      const { db } = tempDbPath();
      const em = new EpisodicMemory({ databasePath: db });
      try {
        expect(em.get("does-not-exist")).toBeNull();
      } finally {
        em.close();
        removeDir(join(dirname(db)));
      }
    });

    it("retrieves recent episodes in deterministic order", () => {
      const { db } = tempDbPath();
      const em = new EpisodicMemory({ databasePath: db });
      try {
        const t1 = 1_000;
        const t2 = 2_000;
        const t3 = 3_000;
        em.record(makeEpisodeInput({ observation: makeObservation({ timestamp: t1 }) }));
        em.record(makeEpisodeInput({ observation: makeObservation({ timestamp: t2 }) }));
        em.record(makeEpisodeInput({ observation: makeObservation({ timestamp: t3 }) }));

        const recent = em.getRecent({ limit: 10 });
        expect(recent.length).toBe(3);
        // Most recent first.
        expect(recent[0].timestamp).toBe(t3);
        expect(recent[1].timestamp).toBe(t2);
        expect(recent[2].timestamp).toBe(t1);
      } finally {
        em.close();
        removeDir(join(dirname(db)));
      }
    });

    it("retrieves episodes by pattern id", () => {
      const { db } = tempDbPath();
      const em = new EpisodicMemory({ databasePath: db });
      try {
        em.record(makeEpisodeInput({ patternId: "pat-a" }));
        em.record(makeEpisodeInput({ patternId: "pat-b" }));
        em.record(makeEpisodeInput({ patternId: "pat-a" }));

        const byA = em.getByPatternId("pat-a");
        expect(byA.length).toBe(2);
        expect(byA.every((e) => e.patternId === "pat-a")).toBe(true);

        const byB = em.getByPatternId("pat-b");
        expect(byB.length).toBe(1);

        const none = em.getByPatternId("pat-none");
        expect(none.length).toBe(0);
      } finally {
        em.close();
        removeDir(join(dirname(db)));
      }
    });

    it("retrieves episodes by timestamp range", () => {
      const { db } = tempDbPath();
      const em = new EpisodicMemory({ databasePath: db });
      try {
        em.record(makeEpisodeInput({ observation: makeObservation({ timestamp: 100 }) }));
        em.record(makeEpisodeInput({ observation: makeObservation({ timestamp: 200 }) }));
        em.record(makeEpisodeInput({ observation: makeObservation({ timestamp: 300 }) }));

        const inRange = em.getByTimestampRange(150, 250);
        expect(inRange.length).toBe(1);
        expect(inRange[0].timestamp).toBe(200);

        const all = em.getByTimestampRange(0, 9999);
        expect(all.length).toBe(3);
        // Ascending order within range.
        expect(all.map((e) => e.timestamp)).toEqual([100, 200, 300]);
      } finally {
        em.close();
        removeDir(join(dirname(db)));
      }
    });

    it("enforces result limits", () => {
      const { db } = tempDbPath();
      const em = new EpisodicMemory({ databasePath: db });
      try {
        for (let i = 0; i < 5; i++) {
          em.record(makeEpisodeInput({ observation: makeObservation({ timestamp: i }) }));
        }

        const limited = em.getRecent({ limit: 2 });
        expect(limited.length).toBe(2);

        const unlimited = em.getRecent();
        expect(unlimited.length).toBe(5);
      } finally {
        em.close();
        removeDir(join(dirname(db)));
      }
    });

    it("rejects invalid limit", () => {
      const { db } = tempDbPath();
      const em = new EpisodicMemory({ databasePath: db });
      try {
        expect(() => em.getRecent({ limit: 0 })).toThrow();
        expect(() => em.getRecent({ limit: -1 })).toThrow();
        expect(() => em.getRecent({ limit: 1.5 })).toThrow();
      } finally {
        em.close();
        removeDir(join(dirname(db)));
      }
    });

    it("returns empty results for empty store", () => {
      const { db } = tempDbPath();
      const em = new EpisodicMemory({ databasePath: db });
      try {
        expect(em.getEntryCount()).toBe(0);
        expect(em.getRecent().length).toBe(0);
        expect(em.getByPatternId("anything").length).toBe(0);
        expect(em.getByTimestampRange(0, 9999).length).toBe(0);
      } finally {
        em.close();
        removeDir(join(dirname(db)));
      }
    });

    it("rejects invalid pattern id for getByPatternId", () => {
      const { db } = tempDbPath();
      const em = new EpisodicMemory({ databasePath: db });
      try {
        expect(() => em.getByPatternId("")).toThrow();
        expect(() => em.getByPatternId(undefined as unknown as never)).toThrow();
      } finally {
        em.close();
        removeDir(join(dirname(db)));
      }
    });

    it("rejects invalid timestamp range", () => {
      const { db } = tempDbPath();
      const em = new EpisodicMemory({ databasePath: db });
      try {
        expect(() => em.getByTimestampRange(NaN, 100)).toThrow();
        expect(() => em.getByTimestampRange(100, NaN)).toThrow();
        expect(() => em.getByTimestampRange(200, 100)).toThrow();
      } finally {
        em.close();
        removeDir(join(dirname(db)));
      }
    });
  });

  describe("integrity", () => {
    it("mutating the original input after insertion does not mutate stored data", () => {
      const { db } = tempDbPath();
      const em = new EpisodicMemory({ databasePath: db });
      try {
        const obs = makeObservation({ features: [1, 2, 3] });
        const input = makeEpisodeInput({ observation: obs });
        em.record(input);

    obs.features.push(999);
    obs.source = "mutated";

    // Retrieve all and match by observation id.
    const all = em.getRecent();
    const storedEpisode = all.find((e) => e.observation.id === obs.id);
    expect(storedEpisode).toBeDefined();
    expect(storedEpisode!.observation.features).toEqual([1, 2, 3]);
    expect(storedEpisode!.observation.source).toBe("test");
      } finally {
        em.close();
        removeDir(join(dirname(db)));
      }
    });

    it("mutating a returned record does not mutate stored data", () => {
      const { db } = tempDbPath();
      const em = new EpisodicMemory({ databasePath: db });
      try {
        const episode = em.record(makeEpisodeInput());
        const copy = em.get(episode.id)!;
        copy.observation.features.push(999);
        copy.patternId = "tampered";
        if (copy.attention) copy.attention.novelty = 999;

        const again = em.get(episode.id);
        expect(again!.observation.features).toEqual([0.1, 0.2, 0.3]);
        expect(again!.patternId).toBe("pattern-1");
        expect(again!.attention!.novelty).toBe(0.1);
      } finally {
        em.close();
        removeDir(join(dirname(db)));
      }
    });

    it("a corrupt record does not crash unrelated retrieval", () => {
      const { db } = tempDbPath();
      const em = new EpisodicMemory({ databasePath: db });
      try {
        const good = em.record(makeEpisodeInput());

        // Directly insert a corrupt row into the episodes table.
        em["db"]
          .prepare(
            "INSERT INTO episodes (id, timestamp, modality, observation, pattern_id, attention, prediction, learning, source, metadata, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
          )
          .run("corrupt-id", 500, "audio", "{not valid json", null, null, null, null, "bad", "{}", 500);

        const byId = em.get(good.id);
        expect(byId).not.toBeNull();
        expect(byId!.id).toBe(good.id);

        const recent = em.getRecent();
        expect(recent.length).toBe(1);
        expect(recent[0].id).toBe(good.id);

        // Fetching the corrupt record directly should surface a clear error.
        expect(() => em.get("corrupt-id")).toThrow();
      } finally {
        em.close();
        removeDir(join(dirname(db)));
      }
    });

    it("getEntryCount reflects stored records", () => {
      const { db } = tempDbPath();
      const em = new EpisodicMemory({ databasePath: db });
      try {
        expect(em.getEntryCount()).toBe(0);
        em.record(makeEpisodeInput());
        em.record(makeEpisodeInput());
        expect(em.getEntryCount()).toBe(2);
      } finally {
        em.close();
        removeDir(join(dirname(db)));
      }
    });
  });

  describe("persistence", () => {
    it("survives closing and reopening the database", () => {
      const { dir, db } = tempDbPath();
      try {
        const em1 = new EpisodicMemory({ databasePath: db });
        const episode = em1.record(makeEpisodeInput({ patternId: "pat-persist" }));
        em1.close();

        const em2 = new EpisodicMemory({ databasePath: db });
        expect(em2.getEntryCount()).toBe(1);
        const retrieved = em2.get(episode.id);
        expect(retrieved).not.toBeNull();
        expect(retrieved!.patternId).toBe("pat-persist");
        expect(retrieved!.observation.id).toBe(episode.observation.id);
        em2.close();
      } finally {
        removeDir(dir);
      }
    });

    it("remains intact across multiple restart cycles", () => {
      const { dir, db } = tempDbPath();
      try {
        for (let cycle = 0; cycle < 3; cycle++) {
          const em = new EpisodicMemory({ databasePath: db });
          em.record(makeEpisodeInput({ observation: makeObservation({ timestamp: cycle }) }));
          em.close();
        }

        const em = new EpisodicMemory({ databasePath: db });
        expect(em.getEntryCount()).toBe(3);
        const all = em.getRecent();
        expect(all.map((e) => e.timestamp).sort((a, b) => a - b)).toEqual([0, 1, 2]);
        em.close();
      } finally {
        removeDir(dir);
      }
    });
  });

  describe("integration with Arcon", () => {
    it("an observation processed through Arcon creates one episodic record", () => {
      const { dir, db } = tempDbPath();
      try {
        const arcon = new Arcon({ databasePath: db });
        arcon.start();

        const obs = {
          id: "integration-obs",
          modality: "audio" as const,
          timestamp: Date.now(),
          features: [0.5, 0.6, 0.7],
          source: "integration",
        };
        arcon.observe(obs);

        expect(arcon.episodicMemory.getEntryCount()).toBe(1);
        const episode = arcon.episodicMemory.getByPatternId(arcon.episodicMemory.getRecent()[0].id ?? "");
        // Fetch the single episode by id.
        const recent = arcon.episodicMemory.getRecent();
        expect(recent.length).toBe(1);
        expect(recent[0].observation.id).toBe("integration-obs");
        expect(recent[0].observation.features).toEqual([0.5, 0.6, 0.7]);
        expect(recent[0].patternId).not.toBeNull();
        expect(recent[0].attention).not.toBeNull();
        expect(recent[0].prediction).not.toBeNull();
        expect(recent[0].learning).not.toBeNull();
        expect(recent[0].source).toBe("Arcon");

        arcon.stop();
      } finally {
        removeDir(dir);
      }
    });

    it("one observation does not create multiple episodes", () => {
      const { dir, db } = tempDbPath();
      try {
        const arcon = new Arcon({ databasePath: db });
        arcon.start();

        for (let i = 0; i < 3; i++) {
          arcon.observe({
            id: `multi-${i}`,
            modality: "audio",
            timestamp: Date.now() + i,
            features: [0.1, 0.2, 0.3],
            source: "multi",
          });
        }

        expect(arcon.episodicMemory.getEntryCount()).toBe(3);
        arcon.stop();
      } finally {
        removeDir(dir);
      }
    });

    it("cognitive outcomes are associated with the correct observation", () => {
      const { dir, db } = tempDbPath();
      try {
        const arcon = new Arcon({ databasePath: db });
        arcon.start();

        arcon.observe({
          id: "outcome-obs",
          modality: "audio",
          timestamp: Date.now(),
          features: [0.1, 0.2, 0.3],
          source: "outcome",
        });

        const episode = arcon.episodicMemory.getRecent()[0];
        expect(episode.observation.id).toBe("outcome-obs");
        expect(episode.attention!.patternId).toBe(episode.patternId);
        expect(episode.learning!.classification).toBeDefined();
        expect(typeof episode.learning!.learningRate).toBe("number");

        arcon.stop();
      } finally {
        removeDir(dir);
      }
    });

    it("existing working memory functionality remains unaffected", () => {
      const { dir, db } = tempDbPath();
      try {
        const arcon = new Arcon({ databasePath: db });
        arcon.start();

        arcon.observe({
          id: "wm-obs",
          modality: "audio",
          timestamp: Date.now(),
          features: [0.1, 0.2, 0.3],
          source: "wm",
        });

        expect(arcon.workingMemory.getEntryCount()).toBeGreaterThan(0);
        expect(arcon.episodicMemory.getEntryCount()).toBe(1);
        arcon.stop();
      } finally {
        removeDir(dir);
      }
    });
  });
});


