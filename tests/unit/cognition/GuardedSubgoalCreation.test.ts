import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { Arcon } from "../../../src/core/Arcon.js";
import { WorkingMemory } from "../../../src/memory/WorkingMemory.js";
import { GoalSystem, type Goal } from "../../../src/cognition/goals/GoalSystem.js";
import { CuriositySystem } from "../../../src/cognition/motivation/CuriositySystem.js";
import { ReasoningEngine } from "../../../src/cognition/reasoning/ReasoningEngine.js";
import { DecisionSystem } from "../../../src/cognition/decision/DecisionSystem.js";
import {
  InternalIntentionDispatcher,
  type InternalIntentionInput,
} from "../../../src/cognition/runtime/InternalIntentionHandlers.js";
import {
  DEFAULT_DECISION_CONFIG,
  type CandidateAction,
  type DecisionResult,
  type EvaluatedCandidate,
  type FocusAttentionCandidate,
  type ProposeSubgoalCandidate,
} from "../../../src/cognition/decision/types.js";
import {
  DEFAULT_EVIDENCE_LIMITS,
  type EvidenceBundle,
  type EvidenceReference,
  type ReasoningConclusion,
  type ReasoningResult,
} from "../../../src/cognition/reasoning/types.js";
import type { Episode } from "../../../src/memory/EpisodicMemory.js";
import type { StoredPattern } from "../../../src/memory/PatternStore.js";
import type { SemanticKnowledge } from "../../../src/memory/SemanticMemory.js";

// M14c-E guarded subgoal creation: BLOCKED verdict coverage.
//
// These tests prove the preserved marker-only contract: even a fully
// eligible `propose_subgoal` candidate whose parent goal exists and is
// active in a real (temporary-database) GoalSystem, whose evidence refs
// resolve in the decision bundle, and whose description/target are valid
// creates NO goal, because the existing CuriositySystem/GoalSystem
// contracts expose no subordinate creation path. Creation would require
// fabricating a CuriosityProposal or inventing hierarchy rules outside
// GoalSystem; both are prohibited. See
// ../../../docs/reference/COGNITIVE_RUNTIME.md §8.

function removeDir(dir: string): void {
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      rmSync(dir, { recursive: true, force: true });
      return;
    } catch {
      // Swallow cleanup failures only (Windows EBUSY pattern).
    }
  }
}

function ref(source: EvidenceReference["source"], sourceId: string): EvidenceReference {
  return { source, sourceId, retrievedAt: 1000 };
}

function pattern(id: string): StoredPattern {
  return { id, modality: "vision", centroid: [0, 0, 0], encounters: 1, familiarity: 0.5, lastSeenAt: 100 };
}

function episode(id: string, patternId: string | null, timestamp = 1000): Episode {
  return {
    id, timestamp, modality: "vision",
    observation: { id: `obs-${id}`, modality: "vision", features: [0.1], timestamp, source: "test" },
    patternId, attention: null, prediction: null, learning: null, source: "test", metadata: {},
  };
}

function knowledge(id: string, object = "pB"): SemanticKnowledge {
  return {
    id, subject: "pA", predicate: "followed_by", object,
    createdAt: 100, updatedAt: 200,
    supportingEpisodeIds: ["ep-a", "ep-b", "ep-c", "ep-d"], contradictingEpisodeIds: [],
    evidenceCount: 4, confidence: 0.5, source: "test", status: "candidate",
  };
}

function bundleWith(overrides: Partial<EvidenceBundle> = {}): EvidenceBundle {
  const source = episode("ep-src", "pA");
  return {
    retrievalId: "bundle-1",
    retrievedAt: 1000,
    goal: null,
    currentEpisode: source,
    episodes: [source],
    semanticKnowledge: [knowledge("k1")],
    patterns: [pattern("pA"), pattern("pB")],
    concepts: [],
    consolidatedMemories: [],
    workingMemoryEntries: [],
    references: [ref("episodic", "ep-src"), ref("pattern", "pA"), ref("pattern", "pB"), ref("semantic", "k1")],
    sourceStatus: [],
    limitations: [],
    limits: { ...DEFAULT_EVIDENCE_LIMITS },
    ...overrides,
  };
}

function proposeCandidate(parentGoalId: string | null): ProposeSubgoalCandidate {
  return {
    id: "cand-propose",
    type: "propose_subgoal",
    goalId: parentGoalId,
    evidenceRefs: [ref("episodic", "ep-src"), ref("semantic", "k1")],
    reasoningResultIds: ["rr-1"],
    conclusionIds: ["con-1"],
    reason: "Strong distinct-episode evidence supports pA --followed_by--> pB in support of the parent goal.",
    limitations: [],
    metadata: {},
    parentGoalId,
    description: "Investigate pA --followed_by--> pB in support of parent goal",
    targetPatternId: "pA",
    targetConceptId: null,
  };
}

function decisionFor(
  candidate: CandidateAction,
  opts: { id?: string; eligible?: boolean } = {},
): { decision: DecisionResult; evaluated: EvaluatedCandidate } {
  const evaluated: EvaluatedCandidate = {
    candidate,
    decisionKey: "key-1",
    factors: {
      goalRelevance: 0.5, evidenceSupport: 0.6, reasoningStrength: 1,
      uncertaintyValue: 0.2, contradictionPenalty: 0, cognitiveCost: 0.3, score: 0.9, notes: [],
    },
    eligible: opts.eligible ?? true,
    disposition: "selected",
    dispositionReason: "test",
  };
  const decision: DecisionResult = {
    id: opts.id ?? "dec-1",
    createdAt: 1500,
    goalId: candidate.goalId,
    bundleRetrievalId: "bundle-1",
    reasoningResultIds: ["rr-1"],
    candidates: [evaluated],
    selectedCandidate: candidate,
    selectedDecisionKey: "key-1",
    deferredCandidates: [],
    evidenceRefs: candidate.evidenceRefs,
    explanation: "test",
    limitations: [],
    config: { ...DEFAULT_DECISION_CONFIG },
    metadata: {},
  };
  return { decision, evaluated };
}

function inputFor(
  candidate: CandidateAction,
  bundle: EvidenceBundle,
  opts: { decisionId?: string; eligible?: boolean } = {},
): InternalIntentionInput {
  const decisionOpts: Parameters<typeof decisionFor>[1] = {};
  if (opts.decisionId !== undefined) decisionOpts.id = opts.decisionId;
  if (opts.eligible !== undefined) decisionOpts.eligible = opts.eligible;
  const { decision, evaluated } = decisionFor(candidate, decisionOpts);
  return {
    decision,
    evaluated,
    bundle,
    reasoningResults: [],
    episode: bundle.currentEpisode ?? episode("ep-src", "pA"),
    now: 1500,
    pendingRegistration: null,
  };
}

function makeDispatcher(workingMemory: WorkingMemory): InternalIntentionDispatcher {
  return new InternalIntentionDispatcher({
    workingMemory,
    reasoningEngine: new ReasoningEngine({}),
  });
}

function makeGoalWorld() {
  const dir = mkdtempSync(join(tmpdir(), "arcon-m14ce-"));
  const goals = new GoalSystem({ databasePath: join(dir, "goals.db") });
  const target = { kind: "pattern" as const, id: "pA", relatedPatternIds: ["pA"], relatedConceptIds: [] };
  const parent = goals.createUserGoal("Parent goal for pA", target, "user_defined", 0.6);
  goals.activateGoal(parent.id);
  const activeParent = goals.get(parent.id)!;
  return {
    dir,
    goals,
    parent: activeParent,
    target,
    cleanup: () => {
      goals.close();
      removeDir(dir);
    },
  };
}

function goalDescriptions(goals: GoalSystem): string[] {
  return goals.getAll().map((g) => g.description);
}

describe("guarded subgoal creation is blocked at the dispatcher seam", () => {
  it("an eligible propose_subgoal with a valid active parent creates no goal", () => {
    const world = makeGoalWorld();
    try {
      const wm = new WorkingMemory();
      const curiosity = new CuriositySystem({ goalSystem: world.goals });
      const dispatcher = makeDispatcher(wm);
      const candidate = proposeCandidate(world.parent.id);
      const before = world.goals.getEntryCount();

      const outcome = dispatcher.dispatch(inputFor(candidate, bundleWith(), { decisionId: "dec-valid-parent" }));

      expect(outcome.status).toBe("marker_only");
      expect(outcome.intention).toBe("propose_subgoal");
      expect(outcome.mutatedState).toBe(false);
      // No goal was confirmed by GoalSystem, so none is reported created:
      // count, descriptions, and target lookup are all unchanged.
      expect(world.goals.getEntryCount()).toBe(before);
      expect(goalDescriptions(world.goals)).not.toContain(candidate.description);
      expect(world.goals.getGoalsByTarget("pA")).toHaveLength(1);
      expect(world.goals.getGoalsByTarget("pA")[0]!.id).toBe(world.parent.id);
      // No workspace goal/focus state and no curiosity proposal either.
      expect(wm.getByType("goal")).toHaveLength(0);
      expect(wm.getByType("task_state")).toHaveLength(0);
      expect(curiosity.getProposals()).toHaveLength(0);
    } finally {
      world.cleanup();
    }
  });

  it("nonexistent and completed parents create nothing and do not crash dispatch", () => {
    const world = makeGoalWorld();
    try {
      const completed = world.goals.createUserGoal("Completed parent", world.target, "user_defined", 0.5);
      world.goals.activateGoal(completed.id);
      world.goals.completeGoal(completed.id);
      expect(world.goals.get(completed.id)?.status).toBe("completed");

      const dispatcher = makeDispatcher(new WorkingMemory());
      const before = world.goals.getEntryCount();

      const missing = dispatcher.dispatch(inputFor(
        proposeCandidate("goal-that-does-not-exist"), bundleWith(), { decisionId: "dec-missing-parent" },
      ));
      expect(missing.status).toBe("marker_only");

      const doneParent = dispatcher.dispatch(inputFor(
        proposeCandidate(completed.id), bundleWith(), { decisionId: "dec-completed-parent" },
      ));
      expect(doneParent.status).toBe("marker_only");

      expect(world.goals.getEntryCount()).toBe(before);
    } finally {
      world.cleanup();
    }
  });

  it("an ineligible propose_subgoal is stopped at the eligibility gate", () => {
    const world = makeGoalWorld();
    try {
      const dispatcher = makeDispatcher(new WorkingMemory());
      const outcome = dispatcher.dispatch(inputFor(
        proposeCandidate(world.parent.id), bundleWith(), { decisionId: "dec-ineligible", eligible: false },
      ));
      expect(outcome.status).toBe("ineligible");
      expect(outcome.mutatedState).toBe(false);
      expect(world.goals.getEntryCount()).toBe(1);
    } finally {
      world.cleanup();
    }
  });

  it("the same decision cannot be dispatched twice (duplicate creates nothing)", () => {
    const world = makeGoalWorld();
    try {
      const dispatcher = makeDispatcher(new WorkingMemory());
      const input = inputFor(proposeCandidate(world.parent.id), bundleWith(), { decisionId: "dec-dupe" });
      expect(dispatcher.dispatch(input).status).toBe("marker_only");
      expect(dispatcher.dispatch(input).status).toBe("duplicate");
      expect(world.goals.getEntryCount()).toBe(1);
    } finally {
      world.cleanup();
    }
  });

  it("other intentions are unaffected after a marker-only propose_subgoal", () => {
    const world = makeGoalWorld();
    try {
      const wm = new WorkingMemory();
      const dispatcher = makeDispatcher(wm);
      const proposed = dispatcher.dispatch(inputFor(
        proposeCandidate(world.parent.id), bundleWith(), { decisionId: "dec-before-focus" },
      ));
      expect(proposed.status).toBe("marker_only");

      const focus: FocusAttentionCandidate = {
        id: "cand-focus", type: "focus_attention", goalId: world.parent.id,
        evidenceRefs: [ref("episodic", "ep-src")], reasoningResultIds: ["rr-1"], conclusionIds: [],
        reason: "test", limitations: [], metadata: {},
        targetPatternId: "pA", targetConceptId: null,
      };
      const focused = dispatcher.dispatch(inputFor(focus, bundleWith(), { decisionId: "dec-after-propose" }));
      expect(focused.status).toBe("handled");
      expect(focused.mutatedState).toBe(true);
      expect(wm.getByType("task_state")).toHaveLength(1);
      expect(world.goals.getEntryCount()).toBe(1);
    } finally {
      world.cleanup();
    }
  });
});

function strongConclusion(): ReasoningConclusion {
  return {
    id: "str-1", kind: "evidence_strength", statement: "strong",
    evidenceRefs: [ref("semantic", "k1")],
    details: {
      claim: { subject: "pA", predicate: "followed_by", object: "pB" }, level: "strong",
      supportingDistinctEpisodeCount: 5, contradictingDistinctEpisodeCount: 0,
      supportingEpisodeIds: ["ep-a", "ep-b", "ep-c", "ep-d", "ep-e"], contradictingEpisodeIds: [],
      matchingKnowledgeIds: ["k1"],
    },
  };
}

function contradictionConclusion(): ReasoningConclusion {
  return {
    id: "con-1", kind: "contradiction", statement: "contradiction",
    evidenceRefs: [ref("semantic", "k1"), ref("semantic", "k2")],
    details: { subject: "pA", predicate: "followed_by", objects: ["pB", "pC"], knowledgeIds: ["k1", "k2"] },
  };
}

function resultFor(bundle: EvidenceBundle, conclusions: ReasoningConclusion[]): ReasoningResult {
  return {
    id: "rr-manual", operation: "assess_evidence_strength", timestamp: 1100,
    bundleRetrievalId: bundle.retrievalId,
    inputReferences: conclusions.flatMap((c) => c.evidenceRefs),
    conclusions, limitations: [], metadata: {},
  };
}

function decisionBundle(goal: Goal | null, semanticKnowledge: SemanticKnowledge[]): EvidenceBundle {
  return {
    retrievalId: "bundle-decision",
    retrievedAt: 1000,
    goal,
    currentEpisode: episode("ep-src", "pA"),
    episodes: [],
    semanticKnowledge,
    patterns: [],
    concepts: [],
    consolidatedMemories: [],
    workingMemoryEntries: [],
    references: semanticKnowledge.map((k) => ref("semantic", k.id)),
    sourceStatus: [],
    limitations: [],
    limits: { ...DEFAULT_EVIDENCE_LIMITS },
  };
}

describe("DecisionSystem propose_subgoal generation seam (M14c-E blocked)", () => {
  it("strong goal-related evidence selects an eligible propose_subgoal, yet dispatch creates no goal", () => {
    const world = makeGoalWorld();
    try {
      const bundle = decisionBundle(world.parent, [knowledge("k1")]);
      const result = resultFor(bundle, [strongConclusion()]);
      const decision = new DecisionSystem({ now: () => 5000 }).decide({
        bundle, reasoningResults: [result], goal: world.parent,
      });
      expect(decision.selectedCandidate.type).toBe("propose_subgoal");
      const evaluated = decision.candidates.find((c) => c.candidate.type === "propose_subgoal")!;
      expect(evaluated.eligible).toBe(true);
      expect(evaluated.disposition).toBe("selected");
      if (evaluated.candidate.type !== "propose_subgoal") throw new Error("expected propose_subgoal");
      expect(evaluated.candidate.parentGoalId).toBe(world.parent.id);

      const dispatcher = makeDispatcher(new WorkingMemory());
      const outcome = dispatcher.dispatch({
        decision, evaluated, bundle, reasoningResults: [result],
        episode: bundle.currentEpisode!, now: 5000, pendingRegistration: null,
      });
      expect(outcome.status).toBe("marker_only");
      expect(outcome.mutatedState).toBe(false);
      // The decision seam works; the goal-creation seam does not exist.
      expect(world.goals.getEntryCount()).toBe(1);
      expect(goalDescriptions(world.goals)).not.toContain(evaluated.candidate.description);
    } finally {
      world.cleanup();
    }
  });

  it("without a goal, strong evidence never generates propose_subgoal (runtime reachability gap)", () => {
    const bundle = decisionBundle(null, [knowledge("k1")]);
    const result = resultFor(bundle, [strongConclusion()]);
    const decision = new DecisionSystem({ now: () => 5000 }).decide({ bundle, reasoningResults: [result] });
    expect(decision.candidates.map((c) => c.candidate.type)).not.toContain("propose_subgoal");
    expect(decision.candidates.map((c) => c.candidate.type)).toContain("focus_attention");
  });

  it("contradiction hard-blocks propose_subgoal eligibility in DecisionSystem", () => {
    const world = makeGoalWorld();
    try {
      const bundle = decisionBundle(world.parent, [knowledge("k1"), knowledge("k2", "pC")]);
      const result = resultFor(bundle, [strongConclusion(), contradictionConclusion()]);
      const decision = new DecisionSystem({ now: () => 5000 }).decide({
        bundle, reasoningResults: [result], goal: world.parent,
      });
      const propose = decision.candidates.find((c) => c.candidate.type === "propose_subgoal");
      expect(propose).toBeDefined();
      expect(propose!.eligible).toBe(false);
      expect(propose!.dispositionReason).toContain("Blocked by unresolved contradiction");

      // And the dispatcher gate stops the ineligible shape without creation.
      const dispatcher = makeDispatcher(new WorkingMemory());
      const outcome = dispatcher.dispatch(inputFor(
        proposeCandidate(world.parent.id), bundleWith(), { decisionId: "dec-contradicted", eligible: false },
      ));
      expect(outcome.status).toBe("ineligible");
      expect(world.goals.getEntryCount()).toBe(1);
    } finally {
      world.cleanup();
    }
  });
});

describe("Arcon M14c-E integration (temp database)", () => {
  it("Arcon's dispatcher returns marker_only and creates no goal or episode", () => {
    const dir = mkdtempSync(join(tmpdir(), "arcon-m14ce-arcon-"));
    const arcon = new Arcon({ databasePath: join(dir, "arcon.db") });
    try {
      arcon.start();
      const parent = arcon.goals.createUserGoal(
        "Arcon parent goal",
        { kind: "pattern", id: "pA", relatedPatternIds: ["pA"], relatedConceptIds: [] },
        "user_defined",
        0.6,
      );
      arcon.goals.activateGoal(parent.id);
      expect(arcon.goals.getEntryCount()).toBe(1);
      expect(arcon.episodicMemory.getEntryCount()).toBe(0);
      // The parent's own creation legitimately syncs one WM goal entry.
      const wmGoalEntriesBefore = arcon.workingMemory.getByType("goal").length;

      const outcome = arcon.intentionDispatcher.dispatch(
        inputFor(proposeCandidate(parent.id), bundleWith(), { decisionId: "dec-arcon-propose" }),
      );
      expect(outcome.status).toBe("marker_only");
      expect(outcome.mutatedState).toBe(false);
      expect(arcon.goals.getEntryCount()).toBe(1);
      expect(arcon.episodicMemory.getEntryCount()).toBe(0);
      expect(arcon.workingMemory.getByType("goal")).toHaveLength(wmGoalEntriesBefore);
    } finally {
      arcon.stop();
      removeDir(dir);
    }
  });
});


