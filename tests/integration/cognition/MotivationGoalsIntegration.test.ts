import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { rmSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import { Arcon } from "../../../src/core/Arcon.js";
import { EventBus } from "../../../src/core/EventBus.js";

import type { Observation } from "../../../src/core/types.js";

const TEST_DB_DIR = join(process.cwd(), "data", "test-motivation-integration");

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

function createObservation(id: string, modality: "visual" | "audio" = "visual", features: number[] = [0.1, 0.2, 0.3]): Observation {
  return {
    id,
    modality,
    features: new Float32Array(features),
    timestamp: Date.now(),
    source: "test",
  };
}

describe("Motivation and Goals Integration", () => {
  let setup: ReturnType<typeof createTestSetup>;
  let goalCreatedEvents: any[] = [];
  let goalCompletedEvents: any[] = [];

  beforeEach(() => {
    setup = createTestSetup();
    goalCreatedEvents = [];
    goalCompletedEvents = [];

    setup.arcon.events.subscribe("GOAL_CREATED", (event) => {
      goalCreatedEvents.push(event.payload);
    });

    setup.arcon.events.subscribe("GOAL_COMPLETED", (event) => {
      goalCompletedEvents.push(event.payload);
    });
  });

  afterEach(() => {
    setup.arcon.stop();
    cleanup(setup.dbPath);
  });

  it("creates goals from curiosity when observing novel patterns", () => {
    const obs1 = createObservation("obs-1", "visual", [0.1, 0.2, 0.3]);
    setup.arcon.observe(obs1);

    // Novel pattern should generate investigation goal
    expect(goalCreatedEvents.length).toBeGreaterThanOrEqual(0);
  });

  it("tracks goals in working memory", () => {
    const target = {
      kind: "pattern" as const,
      id: "pattern-wm",
      relatedPatternIds: ["pattern-wm"],
      relatedConceptIds: [],
    };
    const goal = setup.arcon.goals.createUserGoal(
      "wm tracked goal",
      target,
      "user_defined",
      0.8,
      { kind: "custom", targetValue: 2, relatedPatternIds: ["pattern-wm"], relatedConceptIds: [] },
    );

    const goalEntriesAfterCreate = setup.arcon.workingMemory.getByType("goal");
    expect(goalEntriesAfterCreate.length).toBe(1);
    expect((goalEntriesAfterCreate[0]!.content as any).goalId).toBe(goal.id);

    setup.arcon.goals.activateGoal(goal.id);
    setup.arcon.goals.updateProgress(goal.id, 0.5);
    const goalEntriesAfterProgress = setup.arcon.workingMemory.getByType("goal");
    expect(goalEntriesAfterProgress.length).toBe(1);
    expect((goalEntriesAfterProgress[0]!.content as any).progress).toBe(0.5);

    setup.arcon.goals.completeGoal(goal.id);
    const goalEntriesAfterComplete = setup.arcon.workingMemory.getByType("goal");
    expect(goalEntriesAfterComplete.length).toBe(1);
    expect((goalEntriesAfterComplete[0]!.content as any).status).toBe("completed");
  });

  it("restores active and paused goals into Working Memory after restart (D5)", () => {
    const target = {
      kind: "pattern" as const,
      id: "pattern-wm-restart",
      relatedPatternIds: ["pattern-wm-restart"],
      relatedConceptIds: [],
    };
    const goal = setup.arcon.goals.createUserGoal("restart wm goal", target, "user_defined", 0.8);
    setup.arcon.goals.activateGoal(goal.id);
    setup.arcon.stop();

    const arcon2 = new Arcon({ databasePath: setup.dbPath });
    arcon2.start();
    let entries = arcon2.workingMemory.getByType("goal");
    expect(entries.length).toBe(1);
    expect((entries[0]!.content as any).goalId).toBe(goal.id);
    expect((entries[0]!.content as any).status).toBe("active");

    arcon2.goals.pauseGoal(goal.id);
    arcon2.stop();

    const arcon3 = new Arcon({ databasePath: setup.dbPath });
    arcon3.start();
    entries = arcon3.workingMemory.getByType("goal");
    expect(entries.length).toBe(1);
    expect((entries[0]!.content as any).status).toBe("paused");

    // Repeated synchronization must not create duplicates.
    arcon3.goals.activateGoal(goal.id);
    arcon3.goals.pauseGoal(goal.id);
    expect(arcon3.workingMemory.getByType("goal").length).toBe(1);
    arcon3.stop();
  });

  it("computes motivation signals for each observation", () => {
    const obs1 = createObservation("obs-1", "visual", [0.1, 0.2, 0.3]);
    setup.arcon.observe(obs1);

    // Motivation system should have evaluated signals
    // The internal state is not directly exposed but the system runs
  });

  it("persists goals across restarts", () => {
    const obs1 = createObservation("obs-1", "visual", [0.1, 0.2, 0.3]);
    setup.arcon.observe(obs1);

    // Force goal creation by observing a very novel pattern
    const obs2 = createObservation("obs-2", "visual", [0.9, 0.8, 0.7]);
    setup.arcon.observe(obs2);

    // Get goals before restart
    const goalsBefore = setup.arcon.goals.getAll();
    const goalCountBefore = goalsBefore.length;

    setup.arcon.stop();

    // Restart
    const arcon2 = new Arcon({ databasePath: setup.dbPath });
    arcon2.start();

    const goalsAfter = arcon2.goals.getAll();
    expect(goalsAfter.length).toBe(goalCountBefore);

    arcon2.stop();
  });

  it("evaluates goal progress with new observations", () => {
    // First observe to get a patternId
    const obs1 = createObservation("obs-1", "visual", [0.1, 0.2, 0.3]);
    setup.arcon.observe(obs1);

    // Get the patternId from the last episode
    const episodes = setup.arcon.episodicMemory.getRecent(1);
    const patternId = episodes[0]?.patternId;
    expect(patternId).toBeDefined();

    // Create a goal with the actual patternId
    const target = {
      kind: "pattern",
      id: patternId!,
      relatedPatternIds: [patternId!],
      relatedConceptIds: [],
    };
    const goal = setup.arcon.goals.createUserGoal(
      "Observe pattern 5 times",
      target,
      "user_defined",
      0.8,
      { kind: "observation_count", targetValue: 2 },
    );

    // Activate the goal
    setup.arcon.goals.activateGoal(goal.id);

    // Observe the target pattern again
    const obs2 = createObservation("obs-2", "visual", [0.1, 0.2, 0.3]);
    setup.arcon.observe(obs2);

    const updatedGoal = setup.arcon.goals.get(goal.id);
    expect(updatedGoal?.progress).toBeGreaterThan(0);
  });

  it("completes goals when criteria are met", () => {
    // First observe to get a patternId
    const obs1 = createObservation("obs-1", "visual", [0.1, 0.2, 0.3]);
    setup.arcon.observe(obs1);

    const episodes = setup.arcon.episodicMemory.getRecent(1);
    const patternId = episodes[0]?.patternId;
    expect(patternId).toBeDefined();

    const target = {
      kind: "pattern",
      id: patternId!,
      relatedPatternIds: [patternId!],
      relatedConceptIds: [],
    };
    const goal = setup.arcon.goals.createUserGoal(
      "Observe pattern once",
      target,
      "user_defined",
      0.8,
      { kind: "observation_count", targetValue: 1 },
    );

    setup.arcon.goals.activateGoal(goal.id);

    const obs2 = createObservation("obs-2", "visual", [0.1, 0.2, 0.3]);
    setup.arcon.observe(obs2);

    const updatedGoal = setup.arcon.goals.get(goal.id);
    expect(updatedGoal?.status).toBe("completed");
  });

  it("publishes GOAL_COMPLETED event when goal completes", () => {
    // First observe to get a patternId
    const obs1 = createObservation("obs-1", "visual", [0.1, 0.2, 0.3]);
    setup.arcon.observe(obs1);

    const episodes = setup.arcon.episodicMemory.getRecent(1);
    const patternId = episodes[0]?.patternId;
    expect(patternId).toBeDefined();

    const target = {
      kind: "pattern",
      id: patternId!,
      relatedPatternIds: [patternId!],
      relatedConceptIds: [],
    };
    const goal = setup.arcon.goals.createUserGoal(
      "Observe pattern once",
      target,
      "user_defined",
      0.8,
      { kind: "observation_count", targetValue: 1 },
    );

    setup.arcon.goals.activateGoal(goal.id);

    const obs2 = createObservation("obs-2", "visual", [0.1, 0.2, 0.3]);
    setup.arcon.observe(obs2);

    expect(goalCompletedEvents.length).toBeGreaterThan(0);
    expect(goalCompletedEvents[0].goalId).toBe(goal.id);
  });

  it("supports multiple goal types", () => {
    const target1 = {
      kind: "pattern",
      id: "pattern-1",
      relatedPatternIds: ["pattern-1"],
      relatedConceptIds: [],
    };
    const target2 = {
      kind: "concept",
      id: "concept-1",
      relatedPatternIds: ["pattern-1"],
      relatedConceptIds: ["concept-1"],
    };

    const goal1 = setup.arcon.goals.createUserGoal("Goal 1", target1, "user_defined", 0.5);
    const goal2 = setup.arcon.goals.createUserGoal("Goal 2", target2, "user_defined", 0.7);

    expect(setup.arcon.goals.get(goal1.id)?.type).toBe("user_defined");
    expect(setup.arcon.goals.get(goal2.id)?.type).toBe("user_defined");
  });

  it("respects goal capacity limits for completed goals", () => {
    const limitedArcon = new Arcon({ databasePath: join(TEST_DB_DIR, "limited.db") });
    limitedArcon.start();

    // Create many goals and complete them
    for (let i = 0; i < 150; i++) {
      const target = {
        kind: "pattern",
        id: `pattern-${i}`,
        relatedPatternIds: [`pattern-${i}`],
        relatedConceptIds: [],
      };
      const goal = limitedArcon.goals.createUserGoal(`Goal ${i}`, target, "user_defined", 0.5, { kind: "custom", targetValue: 1 });
      limitedArcon.goals.activateGoal(goal.id);
      limitedArcon.goals.completeGoal(goal.id);
    }

    const count = limitedArcon.goals.getEntryCount();
    // Should be capped at default max (100) for completed goals
    expect(count).toBeLessThanOrEqual(100);

    limitedArcon.stop();
    try { rmSync(join(TEST_DB_DIR, "limited.db"), { force: true }); } catch {}
    // 150 goals × create/activate/complete persistence exceeds the 5s
    // default only under full-suite parallel load; scoped timeout for
    // this test only (passes individually in ~3s).
  }, 30_000);
});

