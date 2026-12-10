import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { rmSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import { Arcon } from "../src/core/Arcon.js";
import type { Observation } from "../src/core/types.js";
import type { CuriosityProposal } from "../src/cognition/motivation/CuriositySystem.js";
import type { Goal } from "../src/cognition/goals/GoalSystem.js";

const TEST_DB_DIR = join(process.cwd(), "data", "test-failure-isolation");

function createTestSetup() {
  mkdirSync(TEST_DB_DIR, { recursive: true });
  const dbPath = join(TEST_DB_DIR, "test.db");
  const arcon = new Arcon({ databasePath: dbPath });
  arcon.start();
  return { arcon, dbPath };
}

function cleanup(dbPath: string) {
  try {
    rmSync(TEST_DB_DIR, { recursive: true, force: true });
  } catch {}
}

function createObservation(id: string, features: number[] = [0.1, 0.2, 0.3]): Observation {
  return {
    id,
    modality: "visual" as Observation["modality"],
    features: new Float32Array(features),
    timestamp: Date.now(),
    source: "test",
  };
}

function fakeProposal(): CuriosityProposal {
  return {
    id: "proposal-test",
    type: "investigate_pattern",
    description: "test proposal",
    target: {
      kind: "pattern",
      id: "pattern-test",
      relatedPatternIds: ["pattern-test"],
      relatedConceptIds: [],
    },
    evidence: {
      episodeIds: ["episode-test"],
      signalValues: { novelty: 0.9, predictionUncertainty: 0.1, predictionError: 0.1, knowledgeGap: 0.1, explorationOpportunity: 0.1, timestamp: Date.now() },
      rationale: "test",
    },
    motivationSnapshot: {
      signals: {
        novelty: 0.9,
        predictionUncertainty: 0.1,
        predictionError: 0.1,
        knowledgeGap: 0.1,
        explorationOpportunity: 0.1,
      },
      patternId: "pattern-test",
      conceptId: null,
      sourceEpisodeId: "episode-test",
    },
    priority: 0.9,
    proposedAt: Date.now(),
    status: "proposed",
  };
}

describe("D6 — Failure isolation in the observation pipeline", () => {
  let setup: ReturnType<typeof createTestSetup>;
  let coreEvents: { type: string; count: number }[];

  beforeEach(() => {
    setup = createTestSetup();
    coreEvents = [];
    for (const type of ["ATTENTION_UPDATED", "PREDICTION_UPDATED", "LEARNING_UPDATED", "WORKSPACE_UPDATED"]) {
      setup.arcon.events.subscribe(type, (event) => {
        coreEvents.push({ type, count: coreEvents.filter((c) => c.type === type).length + 1 });
      });
    }
  });

  afterEach(() => {
    setup.arcon.stop();
    cleanup(setup.dbPath);
  });

  function count(type: string): number {
    return coreEvents.filter((c) => c.type === type).length;
  }

  it("keeps processing when MotivationSystem evaluation throws", () => {
    const originalEvaluate = setup.arcon.motivation.evaluate.bind(setup.arcon.motivation);
    setup.arcon.motivation.evaluate = (() => {
      throw new Error("motivation boom");
    }) as any;

    const obs = createObservation("obs-1");
    expect(() => setup.arcon.observe(obs)).not.toThrow();

    // Core observation processing still completes.
    expect(count("LEARNING_UPDATED")).toBeGreaterThan(0);
    expect(count("PREDICTION_UPDATED")).toBeGreaterThan(0);
    expect(count("ATTENTION_UPDATED")).toBeGreaterThan(0);
    expect(count("WORKSPACE_UPDATED")).toBeGreaterThan(0);

    // No duplicate core events for a single observation.
    expect(count("LEARNING_UPDATED")).toBe(1);
    expect(count("PREDICTION_UPDATED")).toBe(1);
    expect(count("ATTENTION_UPDATED")).toBe(1);
    expect(count("WORKSPACE_UPDATED")).toBe(1);

    // Subsequent observations still work.
    setup.arcon.motivation.evaluate = originalEvaluate;
    const obs2 = createObservation("obs-2");
    expect(() => setup.arcon.observe(obs2)).not.toThrow();
    expect(count("LEARNING_UPDATED")).toBe(2);
  });

  it("keeps processing when CuriositySystem proposal generation throws", () => {
    setup.arcon.curiosity.evaluateAndPropose = (() => {
      throw new Error("curiosity boom");
    }) as any;

    const obs = createObservation("obs-1");
    expect(() => setup.arcon.observe(obs)).not.toThrow();

    expect(count("LEARNING_UPDATED")).toBe(1);
    expect(count("PREDICTION_UPDATED")).toBe(1);
    expect(count("ATTENTION_UPDATED")).toBe(1);
    expect(count("WORKSPACE_UPDATED")).toBe(1);
  });

  it("keeps processing when GoalSystem goal creation throws", () => {
    setup.arcon.curiosity.evaluateAndPropose = (() => [fakeProposal()]) as any;
    setup.arcon.goals.createFromProposal = (() => {
      throw new Error("goal creation boom");
    }) as any;

    const obs = createObservation("obs-1");
    expect(() => setup.arcon.observe(obs)).not.toThrow();

    expect(count("LEARNING_UPDATED")).toBe(1);
    expect(count("PREDICTION_UPDATED")).toBe(1);
    expect(count("ATTENTION_UPDATED")).toBe(1);
    expect(count("WORKSPACE_UPDATED")).toBe(1);
  });

  it("keeps processing when Working Memory goal synchronization throws", () => {
    const originalAdd = setup.arcon.workingMemory.add.bind(setup.arcon.workingMemory);
    setup.arcon.workingMemory.add = ((entry: any) => {
      if (entry.type === "goal") throw new Error("WM goal add boom");
      return originalAdd(entry);
    }) as any;

    setup.arcon.curiosity.evaluateAndPropose = (() => [fakeProposal()]) as any;

    const obs = createObservation("obs-1");
    expect(() => setup.arcon.observe(obs)).not.toThrow();

    expect(count("LEARNING_UPDATED")).toBe(1);
    expect(count("PREDICTION_UPDATED")).toBe(1);
    expect(count("ATTENTION_UPDATED")).toBe(1);
    expect(count("WORKSPACE_UPDATED")).toBe(1);

    setup.arcon.workingMemory.add = originalAdd;
  });

  it("keeps processing when GoalEvaluator evaluation throws", () => {
    setup.arcon.goalEvaluator.evaluate = (() => {
      throw new Error("evaluator boom");
    }) as any;

    const obs = createObservation("obs-1");
    expect(() => setup.arcon.observe(obs)).not.toThrow();

    expect(count("LEARNING_UPDATED")).toBe(1);
    expect(count("PREDICTION_UPDATED")).toBe(1);
    expect(count("ATTENTION_UPDATED")).toBe(1);
    expect(count("WORKSPACE_UPDATED")).toBe(1);

    // Subsequent observations still work.
    const obs2 = createObservation("obs-2");
    expect(() => setup.arcon.observe(obs2)).not.toThrow();
    expect(count("LEARNING_UPDATED")).toBe(2);
  });

  it("keeps processing when goal progress persistence throws", () => {
    const originalUpdateProgress = setup.arcon.goals.updateProgress.bind(setup.arcon.goals);
    setup.arcon.goals.updateProgress = (() => {
      throw new Error("progress persistence boom");
    }) as any;

    // Create an active goal first so there is something to evaluate.
    const goal = setup.arcon.goals.createUserGoal(
      "test",
      { kind: "pattern", id: "p", relatedPatternIds: ["p"], relatedConceptIds: [] },
      "investigate_pattern",
      0.5,
      { kind: "observation_count", targetValue: 1, currentValue: 0, relatedPatternIds: ["p"], relatedConceptIds: [] },
    );
    setup.arcon.goals.activateGoal(goal.id);

    const obs = createObservation("obs-1");
    expect(() => setup.arcon.observe(obs)).not.toThrow();

    expect(count("LEARNING_UPDATED")).toBe(1);
    expect(count("PREDICTION_UPDATED")).toBe(1);

    setup.arcon.goals.updateProgress = originalUpdateProgress;
  });

  it("does not emit duplicate core events when a stage fails", () => {
    setup.arcon.curiosity.evaluateAndPropose = (() => {
      throw new Error("curiosity boom");
    }) as any;

    const obs = createObservation("obs-1");
    setup.arcon.observe(obs);
    setup.arcon.observe(obs); // same id, still a separate observation call

    expect(count("LEARNING_UPDATED")).toBe(2);
    expect(count("PREDICTION_UPDATED")).toBe(2);
    expect(count("ATTENTION_UPDATED")).toBe(2);
    expect(count("WORKSPACE_UPDATED")).toBe(2);
  });
});
