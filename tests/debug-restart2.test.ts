import { it, expect } from "vitest";
import { GoalSystem } from "../src/cognition/goals/GoalSystem.js";
import { CuriositySystem } from "../src/cognition/motivation/CuriositySystem.js";
import { rmSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const DB = join(process.cwd(), "data", "debug-restart2.db");

function createMockMotivationSignals(overrides: any = {}) {
  return { novelty: 0.5, predictionUncertainty: 0.3, predictionError: 0.2, knowledgeGap: 0.4, explorationOpportunity: 0.6, timestamp: Date.now(), ...overrides };
}
function createMockMotivationSnapshot(signals: any, overrides: any = {}) {
  return { signals, patternId: "pattern-1", conceptId: "concept-1", sourceEpisodeId: "ep-1", ...overrides };
}
function createMockPattern(overrides: any = {}) {
  return { id: "pattern-1", modality: "visual", centroid: new Float32Array([0.1, 0.2, 0.3]), encounters: 5, familiarity: 0.5, lastSeenAt: Date.now(), createdAt: Date.now() - 1000, metadata: {}, ...overrides };
}
function createMockEpisode(overrides: any = {}) {
  return { id: "ep-" + Math.random().toString(36).slice(2), timestamp: Date.now(), observation: { id: "o", modality: "visual", features: [0.1, 0.2, 0.3], timestamp: Date.now(), source: "t" }, patternId: overrides.patternId ?? "pattern-1", attention: null, prediction: null, learning: null, source: "t", metadata: {} };
}

it("debug restart2", () => {
  mkdirSync(join(process.cwd(), "data"), { recursive: true });
  try { rmSync(DB, { recursive: true, force: true }); } catch {}
  const gs = new GoalSystem({ databasePath: DB });
  const cs = new CuriositySystem({ databasePath: DB, goalSystem: gs });

  const episode = createMockEpisode({ patternId: "pattern-new-evidence" });
  const pattern = createMockPattern({ id: "pattern-new-evidence", encounters: 1 });
  const signals = createMockMotivationSignals({ novelty: 0.6, explorationOpportunity: 0.6 });
  const snapshot = createMockMotivationSnapshot(signals, { conceptId: null });

  const p1 = cs.evaluateAndPropose(episode, pattern, null, [], signals, snapshot);
  console.log("p1 length:", p1.length, "type:", p1[0]?.type);
  const g = gs.createFromProposal(p1[0]);
  gs.completeGoal(g.id, episode.id);
  gs.close();
  cs.close?.();

  const gs2 = new GoalSystem({ databasePath: DB });
  console.log("reloaded:", gs2.getAll().map(g => ({ id: g.id, targetId: g.target.id, status: g.status, priority: g.priority })));
  console.log("byTarget:", gs2.getGoalsByTarget("pattern-new-evidence").map(g => g.priority));
  const cs2 = new CuriositySystem({ databasePath: DB, goalSystem: gs2 });
  const newSignals = createMockMotivationSignals({ novelty: 0.9, explorationOpportunity: 0.9 });
  // Genuinely new evidence is a new episode; higher priority on the same
  // episode alone must not recreate the completed goal.
  expect(cs2.evaluateAndPropose(episode, pattern, null, [], newSignals, createMockMotivationSnapshot(newSignals, { conceptId: null })).length).toBe(0);
  const newEpisode = createMockEpisode({ patternId: "pattern-new-evidence" });
  const p2 = cs2.evaluateAndPropose(newEpisode, pattern, null, [], newSignals, createMockMotivationSnapshot(newSignals, { conceptId: null, sourceEpisodeId: newEpisode.id }));
  console.log("p2 length:", p2.length);
  expect(p2.length).toBeGreaterThan(0);
  gs2.close();
  cs2.close?.();
  try { rmSync(DB, { recursive: true, force: true }); } catch {}
});
