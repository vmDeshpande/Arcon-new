import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { rmSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import { GoalSystem } from "../../../src/cognition/goals/GoalSystem.js";
import type { Goal, GoalStatus, CompletionCriteria, CuriosityTarget, CuriosityEvidence, CuriosityProposal } from "../../../src/cognition/goals/GoalSystem.js";
import type { MotivationSnapshot } from "../../../src/cognition/motivation/MotivationSystem.js";
import type { CuriosityGoalType } from "../../../src/cognition/motivation/CuriositySystem.js";

const TEST_DB_DIR = join(process.cwd(), "data", "test-goals");

function createTestSetup() {
  mkdirSync(TEST_DB_DIR, { recursive: true });
  const dbPath = join(TEST_DB_DIR, "test.db");

  const goalSystem = new GoalSystem({
    databasePath: dbPath,
    maxGoals: 100,
  });

  return { goalSystem, dbPath };
}

function cleanup(dbPath: string) {
  try {
    rmSync(TEST_DB_DIR, { recursive: true, force: true });
  } catch {}
}

function createMockProposal(overrides: Partial<CuriosityProposal> = {}): CuriosityProposal {
  const signals = {
    novelty: 0.5,
    predictionUncertainty: 0.3,
    predictionError: 0.2,
    knowledgeGap: 0.4,
    explorationOpportunity: 0.6,
    timestamp: Date.now(),
  };
  const target: CuriosityTarget = {
    kind: "pattern",
    id: "pattern-1",
    relatedPatternIds: ["pattern-1"],
    relatedConceptIds: [],
  };
  const evidence: CuriosityEvidence = {
    episodeIds: ["ep-1"],
    signalValues: signals,
    rationale: "Test rationale",
  };
  const snapshot: MotivationSnapshot = {
    signals,
    patternId: "pattern-1",
    conceptId: null,
    sourceEpisodeId: "ep-1",
  };

  return {
    id: "prop-" + Math.random().toString(36).slice(2),
    type: "investigate_pattern",
    description: "Investigate pattern",
    target,
    evidence,
    motivationSnapshot: snapshot,
    priority: 0.7,
    proposedAt: Date.now(),
    status: "proposed",
    ...overrides,
  };
}

describe("GoalSystem", () => {
  let setup: ReturnType<typeof createTestSetup>;

  beforeEach(() => {
    setup = createTestSetup();
  });

  afterEach(() => {
    setup.goalSystem.close();
    cleanup(setup.dbPath);
  });

  it("creates goal from curiosity proposal", () => {
    const proposal = createMockProposal({ type: "investigate_pattern" });
    const goal = setup.goalSystem.createFromProposal(proposal);

    expect(goal.id).toBe(proposal.id);
    expect(goal.type).toBe("investigate_pattern");
    expect(goal.status).toBe("active");
    expect(goal.priority).toBe(proposal.priority);
    expect(goal.source).toBe("curiosity");
    expect(goal.motivationSnapshot).toBeDefined();
    expect(goal.completionCriteria).toBeDefined();
  });

  it("creates user-defined goal", () => {
    const target: CuriosityTarget = {
      kind: "concept",
      id: "concept-1",
      relatedPatternIds: ["pattern-1"],
      relatedConceptIds: ["concept-1"],
    };
    const goal = setup.goalSystem.createUserGoal(
      "Test user goal",
      target,
      "user_defined",
      0.8,
      { kind: "evidence_count", targetValue: 5 },
      { custom: "metadata" },
    );

    expect(goal.type).toBe("user_defined");
    expect(goal.status).toBe("proposed");
    expect(goal.source).toBe("user");
    expect(goal.priority).toBe(0.8);
    expect(goal.completionCriteria.kind).toBe("evidence_count");
    expect(goal.metadata.custom).toBe("metadata");
  });

  it("retrieves goal by ID", () => {
    const proposal = createMockProposal();
    const created = setup.goalSystem.createFromProposal(proposal);
    const retrieved = setup.goalSystem.get(created.id);

    expect(retrieved).not.toBeNull();
    expect(retrieved?.id).toBe(created.id);
  });

  it("returns null for non-existent goal", () => {
    const goal = setup.goalSystem.get("non-existent");
    expect(goal).toBeNull();
  });

  it("gets all goals sorted by priority", () => {
    const p1 = createMockProposal({ priority: 0.5 });
    const p2 = createMockProposal({ priority: 0.9 });
    const p3 = createMockProposal({ priority: 0.2 });

    setup.goalSystem.createFromProposal(p1);
    setup.goalSystem.createFromProposal(p2);
    setup.goalSystem.createFromProposal(p3);

    const all = setup.goalSystem.getAll();
    expect(all[0].priority).toBe(0.9);
    expect(all[1].priority).toBe(0.5);
    expect(all[2].priority).toBe(0.2);
  });

  it("gets goals by status", () => {
    const p1 = createMockProposal({ priority: 0.5 });
    const p2 = createMockProposal({ priority: 0.9 });
    const goal1 = setup.goalSystem.createFromProposal(p1);
    const goal2 = setup.goalSystem.createFromProposal(p2);

    setup.goalSystem.updateGoal(goal1.id, { status: "completed" });
    setup.goalSystem.updateGoal(goal2.id, { status: "abandoned" });

    const active = setup.goalSystem.getGoalsByStatus(["active"]);
    expect(active.length).toBe(0);

    const completed = setup.goalSystem.getGoalsByStatus(["completed"]);
    expect(completed.length).toBe(1);

    const abandoned = setup.goalSystem.getGoalsByStatus(["abandoned"]);
    expect(abandoned.length).toBe(1);
  });

  it("gets active goals", () => {
    const p1 = createMockProposal();
    const p2 = createMockProposal();
    const goal1 = setup.goalSystem.createFromProposal(p1);
    const goal2 = setup.goalSystem.createFromProposal(p2);

    setup.goalSystem.updateGoal(goal1.id, { status: "paused" });
    setup.goalSystem.updateGoal(goal2.id, { status: "completed" });

    const active = setup.goalSystem.getActiveGoals();
    expect(active.length).toBe(1);
    expect(active[0].id).toBe(goal1.id);
  });

  it("gets goals by target", () => {
    const target: CuriosityTarget = {
      kind: "pattern",
      id: "shared-pattern",
      relatedPatternIds: ["shared-pattern"],
      relatedConceptIds: [],
    };
    const p1 = createMockProposal({ target });
    const p2 = createMockProposal({ target });
    const p3 = createMockProposal({ target: { ...target, id: "other-pattern" } });

    setup.goalSystem.createFromProposal(p1);
    setup.goalSystem.createFromProposal(p2);
    setup.goalSystem.createFromProposal(p3);

    const goals = setup.goalSystem.getGoalsByTarget("shared-pattern");
    expect(goals.length).toBe(2);
  });

  it("updates goal status with valid transitions", () => {
    const proposal = createMockProposal();
    const goal = setup.goalSystem.createFromProposal(proposal);

    const paused = setup.goalSystem.updateGoal(goal.id, { status: "paused" });
    expect(paused?.status).toBe("paused");

    const activated = setup.goalSystem.updateGoal(goal.id, { status: "active" });
    expect(activated?.status).toBe("active");

    const completed = setup.goalSystem.updateGoal(goal.id, { status: "completed" });
    expect(completed?.status).toBe("completed");
    expect(completed?.completedAt).not.toBeNull();
  });

  it("rejects invalid status transitions", () => {
    const proposal = createMockProposal();
    const goal = setup.goalSystem.createFromProposal(proposal);

    setup.goalSystem.updateGoal(goal.id, { status: "completed" });

    expect(() => {
      setup.goalSystem.updateGoal(goal.id, { status: "active" });
    }).toThrow("Invalid status transition");
  });

  it("updates goal priority", () => {
    const proposal = createMockProposal({ priority: 0.5 });
    const goal = setup.goalSystem.createFromProposal(proposal);

    const updated = setup.goalSystem.updateGoal(goal.id, { priority: 0.9 });
    expect(updated?.priority).toBe(0.9);
  });

  it("clamps priority to [0, 1]", () => {
    const proposal = createMockProposal({ priority: 0.5 });
    const goal = setup.goalSystem.createFromProposal(proposal);

    const updated = setup.goalSystem.updateGoal(goal.id, { priority: 1.5 });
    expect(updated?.priority).toBe(1);

    const updated2 = setup.goalSystem.updateGoal(goal.id, { priority: -0.5 });
    expect(updated2?.priority).toBe(0);
  });

  it("updates goal progress", () => {
    const proposal = createMockProposal();
    const goal = setup.goalSystem.createFromProposal(proposal);

    const updated = setup.goalSystem.updateProgress(goal.id, 0.5, "ep-2");
    expect(updated?.progress).toBe(0.5);
    expect(updated?.evidenceEpisodeIds).toContain("ep-2");
  });

  it("completes goal when progress reaches 1", () => {
    const proposal = createMockProposal();
    const goal = setup.goalSystem.createFromProposal(proposal);

    const completed = setup.goalSystem.updateProgress(goal.id, 1.0, "ep-2");
    expect(completed?.status).toBe("completed");
    expect(completed?.progress).toBe(1);
    expect(completed?.completedAt).not.toBeNull();
  });

  it("completes goal via completeGoal", () => {
    const proposal = createMockProposal();
    const goal = setup.goalSystem.createFromProposal(proposal);

    const completed = setup.goalSystem.completeGoal(goal.id, "ep-2");
    expect(completed?.status).toBe("completed");
    expect(completed?.progress).toBe(1);
  });

  it("abandons goal", () => {
    const proposal = createMockProposal();
    const goal = setup.goalSystem.createFromProposal(proposal);

    const abandoned = setup.goalSystem.abandonGoal(goal.id);
    expect(abandoned?.status).toBe("abandoned");
  });

  it("pauses goal", () => {
    const proposal = createMockProposal();
    const goal = setup.goalSystem.createFromProposal(proposal);

    const paused = setup.goalSystem.pauseGoal(goal.id);
    expect(paused?.status).toBe("paused");
  });

  it("activates paused goal", () => {
    const proposal = createMockProposal();
    const goal = setup.goalSystem.createFromProposal(proposal);

    setup.goalSystem.pauseGoal(goal.id);
    const activated = setup.goalSystem.activateGoal(goal.id);
    expect(activated?.status).toBe("active");
  });

  it("persists goals to database", () => {
    const proposal = createMockProposal();
    const goal = setup.goalSystem.createFromProposal(proposal);

    setup.goalSystem.close();

    const newSystem = new GoalSystem({ databasePath: setup.dbPath });
    const retrieved = newSystem.get(goal.id);
    newSystem.close();

    expect(retrieved).not.toBeNull();
    expect(retrieved?.id).toBe(goal.id);
    expect(retrieved?.type).toBe(goal.type);
    expect(retrieved?.status).toBe(goal.status);
  });

  it("enforces max goals capacity", () => {
    const limitedSystem = new GoalSystem({
      databasePath: join(TEST_DB_DIR, "test2.db"),
      maxGoals: 3,
    });

    for (let i = 0; i < 5; i++) {
      const proposal = createMockProposal({ type: "investigate_pattern" });
      limitedSystem.createFromProposal(proposal);
      limitedSystem.updateGoal(proposal.id, { status: "completed" });
    }

    const all = limitedSystem.getAll();
    expect(all.length).toBeLessThanOrEqual(3);
    limitedSystem.close();
  });

  it("is atomic when a database deletion fails during capacity enforcement (D7)", () => {
    const dbPath = join(TEST_DB_DIR, "d7-atomic.db");
    const limitedSystem = new GoalSystem({ databasePath: dbPath, maxGoals: 3 });

    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const proposal = createMockProposal();
      limitedSystem.createFromProposal(proposal);
      limitedSystem.updateGoal(proposal.id, { status: "completed" });
      ids.push(proposal.id);
    }
    expect(limitedSystem.getEntryCount()).toBe(3);

    const db = (limitedSystem as any).db;
    db.exec("CREATE TRIGGER fail_goal_delete BEFORE DELETE ON goals BEGIN SELECT RAISE(ABORT, 'delete failed'); END;");

    const overflow = createMockProposal();
    expect(() => limitedSystem.createFromProposal(overflow)).toThrow();

    // Neither the new goal nor the eviction may be visible in memory.
    expect(limitedSystem.getEntryCount()).toBe(3);
    expect(limitedSystem.get(overflow.id)).toBeNull();
    for (const id of ids) {
      expect(limitedSystem.get(id)?.status).toBe("completed");
    }
    limitedSystem.close();

    // The database must agree: the rolled-back goal is absent after reopen.
    const reopened = new GoalSystem({ databasePath: dbPath, maxGoals: 3 });
    expect(reopened.getEntryCount()).toBe(3);
    expect(reopened.get(overflow.id)).toBeNull();
    reopened.close();
  });

  it("infers completion criteria from goal type", () => {
    const types: CuriosityGoalType[] = [
      "investigate_pattern",
      "explore_concept",
      "resolve_uncertainty",
      "investigate_prediction_failure",
      "gather_evidence",
    ];

    for (const type of types) {
      const proposal = createMockProposal({ type });
      const goal = setup.goalSystem.createFromProposal(proposal);

      expect(goal.completionCriteria).toBeDefined();
      expect(goal.completionCriteria.targetValue).toBeGreaterThan(0);
    }
  });

  it("returns entry count", () => {
    expect(setup.goalSystem.getEntryCount()).toBe(0);

    const p1 = createMockProposal();
    setup.goalSystem.createFromProposal(p1);
    expect(setup.goalSystem.getEntryCount()).toBe(1);

    const p2 = createMockProposal();
    setup.goalSystem.createFromProposal(p2);
    expect(setup.goalSystem.getEntryCount()).toBe(2);
  });
});

