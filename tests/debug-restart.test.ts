import { it, expect } from "vitest";
import { GoalSystem } from "../src/cognition/goals/GoalSystem.js";
import { CuriositySystem } from "../src/cognition/motivation/CuriositySystem.js";
import { rmSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const DB = join(process.cwd(), "data", "debug-restart.db");

it("debug restart dedup", () => {
  mkdirSync(join(process.cwd(), "data"), { recursive: true });
  try { rmSync(DB, { recursive: true, force: true }); } catch {}
  const gs = new GoalSystem({ databasePath: DB });
  const cs = new CuriositySystem({ databasePath: DB, goalSystem: gs });

  const episode = {
    id: "ep-1",
    timestamp: 1,
    modality: "other" as any,
    observation: { id: "o", modality: "other", features: [0.1], timestamp: 1, source: "t" },
    patternId: "pattern-new-evidence",
    attention: null, prediction: null, learning: null, source: "t", metadata: {},
  };
  const pattern = { id: "pattern-new-evidence", encounters: 1, relatedPatternIds: [], metadata: {} } as any;
  const signals = { novelty: 0.6, predictionUncertainty: 0.3, predictionError: 0.2, knowledgeGap: 0.4, explorationOpportunity: 0.6, timestamp: 1 };
  const snapshot = { signals, patternId: "pattern-new-evidence", conceptId: null, sourceEpisodeId: "ep-1" };

  const p1 = cs.evaluateAndPropose(episode, pattern, null, [], signals, snapshot);
  console.log("p1 length:", p1.length, "type:", p1[0]?.type, "target.id:", p1[0]?.target.id, "priority:", p1[0]?.priority);
  const g = gs.createFromProposal(p1[0]);
  console.log("goal priority:", g.priority, "status:", g.status);
  gs.completeGoal(g.id, episode.id);
  console.log("after complete status:", gs.get(g.id)?.status, "priority:", gs.get(g.id)?.priority);
  gs.close();
  cs.close?.();

  const gs2 = new GoalSystem({ databasePath: DB });
  const all = gs2.getAll();
  console.log("reloaded goals:", all.length, all.map(g => ({ id: g.id, targetId: g.target.id, status: g.status, priority: g.priority })));
  const byTarget = gs2.getGoalsByTarget("pattern-new-evidence");
  console.log("getGoalsByTarget:", byTarget.length, byTarget.map(g => g.priority));
  const cs2 = new CuriositySystem({ databasePath: DB, goalSystem: gs2 });
  const newSignals = { novelty: 0.9, predictionUncertainty: 0.3, predictionError: 0.2, knowledgeGap: 0.4, explorationOpportunity: 0.9, timestamp: 1 };
  const snapshot2 = { signals: newSignals, patternId: "pattern-new-evidence", conceptId: null, sourceEpisodeId: "ep-2" };
  // Genuinely new evidence is a new episode; higher priority on the same
  // episode alone must not recreate the completed goal.
  expect(cs2.evaluateAndPropose(episode, pattern, null, [], newSignals, snapshot2).length).toBe(0);
  const newEpisode = { ...episode, id: "ep-2" };
  const p2 = cs2.evaluateAndPropose(newEpisode, pattern, null, [], newSignals, snapshot2);
  console.log("p2 length:", p2.length);
  expect(p2.length).toBeGreaterThan(0);
  gs2.close();
  cs2.close?.();
  try { rmSync(DB, { recursive: true, force: true }); } catch {}
});
