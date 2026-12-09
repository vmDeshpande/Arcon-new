import { describe, it, expect } from "vitest";
import { PredictionSystem } from "../src/cognition/prediction/PredictionSystem.js";
import { PatternStore } from "../src/memory/PatternStore.js";
import { rmSync } from "node:fs";

describe("Arcon prediction system", () => {
  it("should learn a repeating transition", () => {
    const prediction = new PredictionSystem();

    prediction.observe("A");
    prediction.observe("B");
    prediction.observe("A");
    prediction.observe("B");

    // A -> B has now been observed twice.
    prediction.observe("A");

    const result = prediction.observe("B");

    expect(result.predictionAvailable).toBe(true);
    expect(result.predictedPatternId).toBe("B");
    expect(result.probabilityOfActual).toBe(1);
    expect(result.predictionError).toBe(0); 
  });

  it("should detect an unexpected transition", () => {
    const prediction = new PredictionSystem();

    prediction.observe("A");
    prediction.observe("B");
    prediction.observe("A");
    prediction.observe("B");

    prediction.observe("A");

    const result = prediction.observe("C");

    expect(result.predictionAvailable).toBe(true);
    expect(result.predictedPatternId).toBe("B");
    expect(result.probabilityOfActual).toBe(0);
    expect(result.predictionError).toBe(1);
  });

  it("should report no prediction when there is no history", () => {
    const prediction = new PredictionSystem();

    const result = prediction.observe("A");

    expect(result.predictionAvailable).toBe(false);
    expect(result.predictionError).toBeNull();
  });

  it("should restore transitions after restarting", () => {
    const directory = `./data/prediction-test-${crypto.randomUUID()}`;
    const databasePath = `${directory}/test.db`;

    const firstStore = new PatternStore(databasePath);

    try {
      const firstSystem = new PredictionSystem(firstStore);

      firstSystem.observe("A");
      firstSystem.observe("B");
      firstSystem.observe("A");
      firstSystem.observe("B");

      firstStore.close();

      const secondStore = new PatternStore(databasePath);

      try {
        const restartedSystem = new PredictionSystem(secondStore);

        // Start a new observation sequence after restart.
        restartedSystem.observe("A");

        const result = restartedSystem.observe("B");

        expect(result.predictedPatternId).toBe("B");
        expect(result.probabilityOfActual).toBe(1);
        expect(result.predictionError).toBe(0);
      } finally {
        secondStore.close();
      }
    } finally {
      // The test directory can be removed after closing both stores.
      rmSync(directory, { recursive: true, force: true });
    }
  });
});