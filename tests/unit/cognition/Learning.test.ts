import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { LearningEngine } from "../../../src/cognition/learning/LearningEngine.js";
import { PatternStore } from "../../../src/memory/PatternStore.js";

describe("Arcon adaptive learning", () => {
  it("classifies unfamiliar pattern as novel", () => {
    const engine = new LearningEngine();
    const r = engine.process({
      actualPatternId: "A",
      previousPatternId: null,
      previousPatternId2: null,
      predictionError: null,
      isNewPattern: true,
    });
    expect(r.classification).toBe("novel");
  });

  it("classifies predictable experience", () => {
    const engine = new LearningEngine();
    const r = engine.process({
      actualPatternId: "B",
      previousPatternId: "A",
      previousPatternId2: null,
      predictionError: 0,
      isNewPattern: false,
    });
    expect(r.classification).toBe("predictable");
  });

  it("classifies sequence error when prediction error high", () => {
    const engine = new LearningEngine();
    const r = engine.process({
      actualPatternId: "C",
      previousPatternId: "A",
      previousPatternId2: null,
      predictionError: 1,
      isNewPattern: false,
    });
    expect(r.classification).toBe("sequence_error");
  });

  it("classifies unpredicted experience", () => {
    const engine = new LearningEngine();
    const r = engine.process({
      actualPatternId: "B",
      previousPatternId: "A",
      previousPatternId2: null,
      predictionError: null,
      isNewPattern: false,
    });
    expect(r.classification).toBe("unpredicted");
  });

  it("novelty takes precedence over sequence error", () => {
    const engine = new LearningEngine();
    const r = engine.process({
      actualPatternId: "C",
      previousPatternId: "A",
      previousPatternId2: null,
      predictionError: 1,
      isNewPattern: true,
    });
    expect(r.classification).toBe("novel");
  });

  it("increases learning rate after errors", () => {
    const engine = new LearningEngine({ baseLearningRate: 0.25, maxLearningRate: 0.9 });
    const base = engine.getLearningRate();
    engine.process({
      actualPatternId: "C",
      previousPatternId: "A",
      previousPatternId2: null,
      predictionError: 1,
      isNewPattern: false,
    });
    expect(engine.getLearningRate()).toBeGreaterThan(base);
  });

  it("recovery toward baseline after predictable observations", () => {
    const engine = new LearningEngine({ baseLearningRate: 0.25, maxLearningRate: 0.9, decayFactor: 0.5 });
    engine.process({
      actualPatternId: "C",
      previousPatternId: "A",
      previousPatternId2: null,
      predictionError: 1,
      isNewPattern: false,
    });
    const high = engine.getLearningRate();
    for (let i = 0; i < 5; i++) {
      engine.process({
        actualPatternId: "B",
        previousPatternId: "A",
        previousPatternId2: null,
        predictionError: 0,
        isNewPattern: false,
      });
    }
    expect(engine.getLearningRate()).toBeLessThan(high);
  });

  it("bounds rolling history", () => {
    const engine = new LearningEngine({ historyLimit: 3 });
    for (let i = 0; i < 5; i++) {
      engine.process({
        actualPatternId: `P${i}`,
        previousPatternId: null,
        previousPatternId2: null,
        predictionError: 0,
        isNewPattern: false,
      });
    }
    expect(engine.getHistorySize()).toBe(3);
  });

  it("retains bounded history in SQLite", () => {
    const dir = mkdtempSync(join(tmpdir(), "arcon-retain-"));
    const db = join(dir, "arcon.db");
    let store: PatternStore | undefined;
    try {
      store = new PatternStore(db);
      const engine = new LearningEngine({ store, historyLimit: 2 });
      for (let i = 0; i < 4; i++) {
        engine.process({
          actualPatternId: `P${i}`,
          previousPatternId: null,
          previousPatternId2: null,
          predictionError: 0,
          isNewPattern: false,
        });
      }
      store.close();
      store = undefined;
      const store2 = new PatternStore(db);
      expect(store2.loadPredictionErrors().length).toBe(2);
      store2.close();
    } finally {
      store?.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects invalid configuration", () => {
    expect(() => new LearningEngine({ baseLearningRate: 0 })).toThrow();
    expect(() => new LearningEngine({ historyLimit: 0 })).toThrow();
    expect(() => new LearningEngine({ decayFactor: 1 })).toThrow();
    expect(() => new LearningEngine({ errorThreshold: 2 })).toThrow();
  });

  it("persists and reconstructs adaptive state", () => {
    const dir = mkdtempSync(join(tmpdir(), "arcon-learn-"));
    const db = join(dir, "arcon.db");
    let store: PatternStore | undefined;
    try {
      store = new PatternStore(db);
      const engine = new LearningEngine({ store, historyLimit: 10 });
      engine.process({
        actualPatternId: "C",
        previousPatternId: "A",
        previousPatternId2: null,
        predictionError: 1,
        isNewPattern: false,
      });
      const rate = engine.getLearningRate();
      store.close();
      store = undefined;

      const store2 = new PatternStore(db);
      const engine2 = new LearningEngine({ store: store2, historyLimit: 10 });
      expect(engine2.getHistorySize()).toBe(1);
      expect(engine2.getLearningRate()).toBeCloseTo(rate, 5);
      store2.close();
    } finally {
      store?.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

