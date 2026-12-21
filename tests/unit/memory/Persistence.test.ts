import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { PatternStore } from "../../../src/memory/PatternStore.js";
import { AttentionSystem } from "../../../src/cognition/attention/AttentionSystem.js";

describe("Arcon persistent learning", () => {
  it("should remember patterns after restarting and recover familiarity", () => {
    const directory = mkdtempSync(join(tmpdir(), "arcon-test-"));
    const databasePath = join(directory, "arcon.db");

    let currentTime = 1000;
    const halfLife = 60_000;

    let firstStore: PatternStore | undefined;
    let secondStore: PatternStore | undefined;

    const observation = {
      id: "test-1",
      modality: "audio" as const,
      timestamp: currentTime,
      features: [0.1, 0.2, 0.3],
      source: "test"
    };

    try {
      // First application session.
      firstStore = new PatternStore(databasePath);

      const firstSystem = new AttentionSystem({
        store: firstStore,
        now: () => currentTime,
        recoveryHalfLifeMs: halfLife
      });

      firstSystem.process(observation);

      const secondExposure = firstSystem.process({
        ...observation,
        id: "test-2"
      });

      expect(secondExposure.encounters).toBe(2);
      expect(secondExposure.familiarity).toBeCloseTo(0.25);

      // Close the first session.
      firstStore.close();
      firstStore = undefined;

      // Simulate one half-life passing and restart.
      currentTime += halfLife;

      secondStore = new PatternStore(databasePath);

      const restartedSystem = new AttentionSystem({
        store: secondStore,
        now: () => currentTime,
        recoveryHalfLifeMs: halfLife
      });

      expect(restartedSystem.getPatternCount()).toBe(1);

      const afterRestart = restartedSystem.process({
        ...observation,
        id: "test-3",
        timestamp: currentTime
      });

      expect(afterRestart.isNewPattern).toBe(false);
      expect(afterRestart.encounters).toBe(3);

      // 0.25 familiarity decays to 0.125.
      // The new encounter then reinforces it to 0.34375.
      expect(afterRestart.familiarity).toBeCloseTo(0.34375);

    } finally {
      // Always close database connections, even if an assertion fails.
      firstStore?.close();
      secondStore?.close();

      // Remove the temporary test database.
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

