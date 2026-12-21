import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { PredictionSystem } from "../../../src/cognition/prediction/PredictionSystem.js";
import { PatternStore } from "../../../src/memory/PatternStore.js";

describe("Arcon sequence prediction (context=2)", () => {
  it("should learn and predict two-step sequences", () => {
    const prediction = new PredictionSystem(undefined, 2);

    // Learn A -> B -> C twice.
    prediction.observe("A");
    prediction.observe("B");
    prediction.observe("C");

    prediction.observe("A");
    prediction.observe("B");

    const result = prediction.observe("C");

    expect(result.predictionAvailable).toBe(true);
    expect(result.predictedPatternId).toBe("C");
    expect(result.probabilityOfActual).toBe(1);
    expect(result.predictionError).toBe(0);
  });

  it("should distinguish sequences with the same final pattern", () => {
    const prediction = new PredictionSystem(undefined, 2);

    // Learn A -> B -> C twice.
    prediction.observe("A");
    prediction.observe("B");
    prediction.observe("C");

    prediction.observe("A");
    prediction.observe("B");

    const result1 = prediction.observe("C");

    expect(result1.predictedPatternId).toBe("C");

    // Start a separate sequence.
    prediction.resetSequence();

    // Learn X -> B -> D twice.
    prediction.observe("X");
    prediction.observe("B");
    prediction.observe("D");

    prediction.observe("X");
    prediction.observe("B");

    const result2 = prediction.observe("D");

    expect(result2.predictedPatternId).toBe("D");
    expect(result2.probabilityOfActual).toBe(1);
  });

  it("should handle insufficient context", () => {
    const prediction = new PredictionSystem(undefined, 2);

    const result1 = prediction.observe("A");
    const result2 = prediction.observe("B");

    expect(result1.predictionAvailable).toBe(false);
    expect(result2.predictionAvailable).toBe(false);

    expect(result1.predictionError).toBeNull();
    expect(result2.predictionError).toBeNull();
  });

  it("should detect unexpected transitions", () => {
    const prediction = new PredictionSystem(undefined, 2);

    // Train A -> B -> C twice.
    prediction.observe("A");
    prediction.observe("B");
    prediction.observe("C");

    prediction.observe("A");
    prediction.observe("B");
    prediction.observe("C");

    prediction.resetSequence();

    // Present the known context, followed by an unexpected pattern.
    prediction.observe("A");
    prediction.observe("B");

    const result = prediction.observe("X");

    expect(result.predictionAvailable).toBe(true);
    expect(result.predictedPatternId).toBe("C");
    expect(result.probabilityOfActual).toBe(0);
    expect(result.predictionError).toBe(1);
  });

  it("should restore context transitions after restarting", () => {
    const directory = mkdtempSync(join(tmpdir(), "arcon-seq-test-"));

    const databasePath = join(directory, "arcon.db");

    let firstStore: PatternStore | undefined;
    let secondStore: PatternStore | undefined;

    try {
      // First session: learn A -> B -> C twice.
      firstStore = new PatternStore(databasePath);

      const firstSystem = new PredictionSystem(firstStore, 2);

      firstSystem.observe("A");
      firstSystem.observe("B");
      firstSystem.observe("C");

      firstSystem.observe("A");
      firstSystem.observe("B");
      firstSystem.observe("C");

      firstStore.close();
      firstStore = undefined;

      // Simulate a restart.
      secondStore = new PatternStore(databasePath);

      const secondSystem = new PredictionSystem(secondStore, 2);

      // New sequence context, but old learned transitions.
      secondSystem.observe("A");
      secondSystem.observe("B");

      const result = secondSystem.observe("C");

      expect(result.predictedPatternId).toBe("C");
      expect(result.probabilityOfActual).toBe(1);
      expect(result.predictionError).toBe(0);
    } finally {
      firstStore?.close();
      secondStore?.close();

      // Close SQLite connections before deleting the temporary database.
      rmSync(directory, { recursive: true, force: true });
    }
  });
});


