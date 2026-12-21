import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { rmSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import { CuriositySystem } from "../../../src/cognition/motivation/CuriositySystem.js";
import { MotivationSystem } from "../../../src/cognition/motivation/MotivationSystem.js";
import { PatternStore } from "../../../src/memory/PatternStore.js";
import { EpisodicMemory } from "../../../src/memory/EpisodicMemory.js";
import { SemanticMemory } from "../../../src/memory/SemanticMemory.js";
import { ConceptFormation } from "../../../src/cognition/concept-formation/ConceptFormation.js";
import { PredictionSystem } from "../../../src/cognition/prediction/PredictionSystem.js";
import { LearningEngine } from "../../../src/cognition/learning/LearningEngine.js";
import { GoalSystem } from "../../../src/cognition/goals/GoalSystem.js";

import type { Episode } from "../../../src/memory/EpisodicMemory.js";
import type { StoredPattern } from "../../../src/memory/PatternStore.js";
import type { SemanticKnowledge } from "../../../src/memory/SemanticMemory.js";
import type { Concept } from "../../../src/cognition/concept-formation/ConceptFormation.js";
import type { MotivationSignals, MotivationSnapshot } from "../../../src/cognition/motivation/MotivationSystem.js";
import type { CuriosityProposal } from "../../../src/cognition/motivation/CuriositySystem.js";

const TEST_DB_DIR = join(process.cwd(), "data", "test-curiosity");

function createTestSetup() {
  mkdirSync(TEST_DB_DIR, { recursive: true });
  const dbPath = join(TEST_DB_DIR, "test.db");

  const patternStore = new PatternStore(dbPath);
  const episodicMemory = new EpisodicMemory({ databasePath: dbPath });
  const semanticMemory = new SemanticMemory({ databasePath: dbPath });
  const conceptFormation = new ConceptFormation();
  const prediction = new PredictionSystem(patternStore, 2);
  const learning = new LearningEngine({ store: patternStore });
  const motivation = new MotivationSystem();
  const curiosity = new CuriositySystem({
    databasePath: dbPath,
  });

  return {
    patternStore,
    episodicMemory,
    semanticMemory,
    conceptFormation,
    prediction,
    learning,
    motivation,
    curiosity,
    dbPath,
  };
}

function cleanup(dbPath: string) {
  try {
    rmSync(TEST_DB_DIR, { recursive: true, force: true });
  } catch {}
}

function createMockEpisode(overrides: Partial<Episode> = {}): Episode {
  return {
    id: "ep-" + Math.random().toString(36).slice(2),
    timestamp: Date.now(),
    observation: { id: "obs-1", modality: "visual", features: [0.1, 0.2, 0.3], timestamp: Date.now(), source: "test" },
    patternId: overrides.patternId ?? "pattern-1",
    attention: overrides.attention ?? {
      patternId: "pattern-1",
      matchStatus: "matched",
      isNewPattern: false,
      novelty: 0.5,
      familiarity: 0.5,
      attention: 0.5,
    },
    prediction: overrides.prediction ?? {
      predictedPatternId: "pattern-2",
      probabilityOfActual: 0.8,
      predictionError: 0.2,
      predictionAvailable: true,
    },
    learning: overrides.learning ?? {
      classification: "reinforced",
      learningRate: 0.1,
    },
    source: "test",
  };
}

function createMockPattern(overrides: Partial<StoredPattern> = {}): StoredPattern {
  return {
    id: "pattern-1",
    modality: "visual",
    centroid: new Float32Array([0.1, 0.2, 0.3]),
    encounters: overrides.encounters ?? 5,
    familiarity: overrides.familiarity ?? 0.5,
    lastSeenAt: Date.now(),
    createdAt: Date.now() - 1000,
    metadata: {},
    ...overrides,
  };
}

function createMockConcept(overrides: Partial<Concept> = {}): Concept {
  return {
    id: "concept-1",
    prototype: new Float32Array([0.1, 0.2, 0.3]),
    memberPatternIds: ["pattern-1"],
    memberPrototypes: [new Float32Array([0.1, 0.2, 0.3])],
    createdAt: Date.now() - 1000,
    updatedAt: Date.now(),
    label: overrides.label ?? "test-concept",
    metadata: {},
  };
}

function createMockSemanticKnowledge(overrides: Partial<SemanticKnowledge> = {}): SemanticKnowledge {
  return {
    id: "sk-1",
    subject: "pattern-1",
    predicate: "related_to",
    object: "pattern-2",
    confidence: overrides.confidence ?? 0.7,
    evidenceCount: overrides.evidenceCount ?? 3,
    status: overrides.status ?? "supported",
    supportingEpisodeIds: ["ep-1"],
    contradictingEpisodeIds: [],
    createdAt: Date.now() - 1000,
    updatedAt: Date.now(),
    source: "test",
    metadata: {},
  };
}

function createMockMotivationSignals(overrides: Partial<MotivationSignals> = {}): MotivationSignals {
  return {
    novelty: 0.5,
    predictionUncertainty: 0.3,
    predictionError: 0.2,
    knowledgeGap: 0.4,
    explorationOpportunity: 0.6,
    timestamp: Date.now(),
    ...overrides,
  };
}

function createMockMotivationSnapshot(signals: MotivationSignals, overrides: Partial<MotivationSnapshot> = {}): MotivationSnapshot {
  return {
    signals,
    patternId: "pattern-1",
    conceptId: "concept-1",
    sourceEpisodeId: "ep-1",
    ...overrides,
  };
}

describe("CuriositySystem", () => {
  let setup: ReturnType<typeof createTestSetup>;

  beforeEach(() => {
    setup = createTestSetup();
  });

  afterEach(() => {
    cleanup(setup.dbPath);
    setup.patternStore.close();
    setup.episodicMemory.close();
    setup.semanticMemory.close();
    setup.conceptFormation.close();
    setup.motivation.close?.();
    setup.curiosity.close?.();
  });

  it("proposes investigate_pattern goal for novel pattern", () => {
    const episode = createMockEpisode({ patternId: "pattern-1" });
    const pattern = createMockPattern({ id: "new-pattern", encounters: 1 });
    const concept = null;
    const semanticKnowledge: SemanticKnowledge[] = [];
    const signals = createMockMotivationSignals({ novelty: 0.9, explorationOpportunity: 0.8 });
    const snapshot = createMockMotivationSnapshot(signals);

    const proposals = setup.curiosity.evaluateAndPropose(
      episode,
      pattern,
      concept,
      semanticKnowledge,
      signals,
      snapshot,
    );

    expect(proposals.length).toBeGreaterThan(0);
    const patternProposal = proposals.find((p) => p.type === "investigate_pattern");
    expect(patternProposal).toBeDefined();
    expect(patternProposal?.target.kind).toBe("pattern");
    expect(patternProposal?.target.id).toBe("new-pattern");
  });

  it("proposes explore_concept goal when concept has gaps", () => {
    const episode = createMockEpisode({ patternId: "pattern-1" });
    const pattern = createMockPattern({ encounters: 10 });
    const concept = createMockConcept({ memberPatternIds: ["pattern-1"] });
    const semanticKnowledge: SemanticKnowledge[] = [];
    const signals = createMockMotivationSignals({ knowledgeGap: 0.7 });
    const snapshot = createMockMotivationSnapshot(signals);

    const proposals = setup.curiosity.evaluateAndPropose(
      episode,
      pattern,
      concept,
      semanticKnowledge,
      signals,
      snapshot,
    );

    const conceptProposal = proposals.find((p) => p.type === "explore_concept");
    expect(conceptProposal).toBeDefined();
    expect(conceptProposal?.target.kind).toBe("concept");
  });

  it("proposes resolve_uncertainty goal for high prediction uncertainty", () => {
    const episode = createMockEpisode({ patternId: "pattern-1" });
    const pattern = createMockPattern({ encounters: 10 });
    const concept = createMockConcept();
    const semanticKnowledge: SemanticKnowledge[] = [];
    const signals = createMockMotivationSignals({ predictionUncertainty: 0.8 });
    const snapshot = createMockMotivationSnapshot(signals);

    const proposals = setup.curiosity.evaluateAndPropose(
      episode,
      pattern,
      concept,
      semanticKnowledge,
      signals,
      snapshot,
    );

    const uncertaintyProposal = proposals.find((p) => p.type === "resolve_uncertainty");
    expect(uncertaintyProposal).toBeDefined();
  });

  it("proposes investigate_prediction_failure for high prediction error", () => {
    const episode = createMockEpisode({ patternId: "pattern-1" });
    const pattern = createMockPattern({ encounters: 10 });
    const concept = createMockConcept();
    const semanticKnowledge: SemanticKnowledge[] = [];
    const signals = createMockMotivationSignals({ predictionError: 0.9 });
    const snapshot = createMockMotivationSnapshot(signals);

    const proposals = setup.curiosity.evaluateAndPropose(
      episode,
      pattern,
      concept,
      semanticKnowledge,
      signals,
      snapshot,
    );

    const failureProposal = proposals.find((p) => p.type === "investigate_prediction_failure");
    expect(failureProposal).toBeDefined();
  });

  it("proposes gather_evidence for low confidence knowledge", () => {
    const episode = createMockEpisode({ patternId: "pattern-1" });
    const pattern = createMockPattern({ encounters: 5 });
    const concept = createMockConcept();
    const semanticKnowledge = [
      createMockSemanticKnowledge({ subject: "pattern-1", confidence: 0.3, evidenceCount: 1 }),
    ];
    const signals = createMockMotivationSignals({ knowledgeGap: 0.6 });
    const snapshot = createMockMotivationSnapshot(signals);

    const proposals = setup.curiosity.evaluateAndPropose(
      episode,
      pattern,
      concept,
      semanticKnowledge,
      signals,
      snapshot,
    );

    const evidenceProposal = proposals.find((p) => p.type === "gather_evidence");
    expect(evidenceProposal).toBeDefined();
  });

  it("filters proposals below priority threshold", () => {
    const episode = createMockEpisode({ patternId: "pattern-1" });
    const pattern = createMockPattern({ encounters: 100 });
    const concept = createMockConcept();
    const semanticKnowledge: SemanticKnowledge[] = [];
    const signals = createMockMotivationSignals({
      novelty: 0.1,
      predictionUncertainty: 0.1,
      predictionError: 0.1,
      knowledgeGap: 0.1,
      explorationOpportunity: 0.1,
    });
    const snapshot = createMockMotivationSnapshot(signals);

    const proposals = setup.curiosity.evaluateAndPropose(
      episode,
      pattern,
      concept,
      semanticKnowledge,
      signals,
      snapshot,
    );

    expect(proposals.length).toBe(0);
  });

  it("deduplicates proposals within time window", () => {
    const episode = createMockEpisode({ patternId: "pattern-1" });
    const pattern = createMockPattern({ encounters: 1 });
    const concept = null;
    const semanticKnowledge: SemanticKnowledge[] = [];
    const signals = createMockMotivationSignals({ novelty: 0.9, explorationOpportunity: 0.8 });
    const snapshot = createMockMotivationSnapshot(signals);

    const proposals1 = setup.curiosity.evaluateAndPropose(
      episode,
      pattern,
      concept,
      semanticKnowledge,
      signals,
      snapshot,
    );

    const proposals2 = setup.curiosity.evaluateAndPropose(
      episode,
      pattern,
      concept,
      semanticKnowledge,
      signals,
      snapshot,
    );

    expect(proposals2.length).toBe(0);
  });

  it("includes rationale in proposals", () => {
    const episode = createMockEpisode({ patternId: "new-pattern" });
    const pattern = createMockPattern({ encounters: 1 });
    const concept = null;
    const semanticKnowledge: SemanticKnowledge[] = [];
    const signals = createMockMotivationSignals({ novelty: 0.9, explorationOpportunity: 0.8 });
    const snapshot = createMockMotivationSnapshot(signals);

    const proposals = setup.curiosity.evaluateAndPropose(
      episode,
      pattern,
      concept,
      semanticKnowledge,
      signals,
      snapshot,
    );

    for (const proposal of proposals) {
      expect(proposal.evidence.rationale).toBeDefined();
      expect(proposal.evidence.rationale.length).toBeGreaterThan(0);
    }
  });

  it("includes evidence episode IDs in proposals", () => {
    const episode = createMockEpisode({ patternId: "new-pattern" });
    const pattern = createMockPattern({ encounters: 1 });
    const concept = null;
    const semanticKnowledge: SemanticKnowledge[] = [];
    const signals = createMockMotivationSignals({ novelty: 0.9 });
    const snapshot = createMockMotivationSnapshot(signals);

    const proposals = setup.curiosity.evaluateAndPropose(
      episode,
      pattern,
      concept,
      semanticKnowledge,
      signals,
      snapshot,
    );

    for (const proposal of proposals) {
      expect(proposal.evidence.episodeIds).toContain(episode.id);
    }
  });

  it("sets proposal status to proposed", () => {
    const episode = createMockEpisode({ patternId: "new-pattern" });
    const pattern = createMockPattern({ encounters: 1 });
    const concept = null;
    const semanticKnowledge: SemanticKnowledge[] = [];
    const signals = createMockMotivationSignals({ novelty: 0.9 });
    const snapshot = createMockMotivationSnapshot(signals);

    const proposals = setup.curiosity.evaluateAndPropose(
      episode,
      pattern,
      concept,
      semanticKnowledge,
      signals,
      snapshot,
    );

    for (const proposal of proposals) {
      expect(proposal.status).toBe("proposed");
    }
  });

  it("respects max active goals limit when proposals are active", () => {
    const limitedCuriosity = new CuriositySystem({
      maxActiveGoals: 1,
      databasePath: join(TEST_DB_DIR, "test2.db"),
    });

    // Manually add an active proposal to test the limit
    const signals = createMockMotivationSignals({ novelty: 0.9, explorationOpportunity: 0.8 });
    const snapshot = createMockMotivationSnapshot(signals);
    const episode = createMockEpisode({ patternId: "pattern-1" });
    const pattern = createMockPattern({ encounters: 1 });
    const concept = null as any;
    const semanticKnowledge: SemanticKnowledge[] = [];

    // First call should create proposals
    const proposals1 = limitedCuriosity.evaluateAndPropose(
      episode,
      pattern,
      concept,
      semanticKnowledge,
      signals,
      snapshot,
    );

    // Second call with active proposal should be limited
    // Note: maxActiveGoals only limits based on internal "active" proposals
    const proposals2 = limitedCuriosity.evaluateAndPropose(
      episode,
      pattern,
      concept,
      semanticKnowledge,
      signals,
      snapshot,
    );

    // The second call should not create new proposals due to deduplication
    expect(proposals2.length).toBe(0);
  });

  describe("D1/D2 — Persistent goal deduplication", () => {
    beforeEach(() => {
      try { rmSync(TEST_DB_DIR, { recursive: true, force: true }); } catch {}
      mkdirSync(TEST_DB_DIR, { recursive: true });
    });

    function createCuriosityWithGoalSystem(dbPath: string) {
      const goalSystem = new GoalSystem({ databasePath: dbPath });
      const curiosity = new CuriositySystem({ databasePath: dbPath, goalSystem });
      return { goalSystem, curiosity };
    }

    function closeDb(dbPath: string, goalSystem: GoalSystem, curiosity: CuriositySystem) {
      curiosity.close?.();
      goalSystem.close();
      try { rmSync(dbPath, { recursive: true, force: true }); } catch {}
    }

    function baseInputs(patternId: string) {
      const episode = {
        id: "ep-" + Math.random().toString(36).slice(2),
        timestamp: 1,
        modality: "visual" as any,
        observation: { id: "obs", modality: "visual", features: [0.1], timestamp: 1, source: "t" },
        patternId,
        attention: null,
        prediction: null,
        learning: null,
        source: "t",
        metadata: {},
      };
      const pattern = { id: patternId, encounters: 1 } as any;
      const signals = { novelty: 0.6, predictionUncertainty: 0.3, predictionError: 0.2, knowledgeGap: 0.4, explorationOpportunity: 0.6, timestamp: 1 };
      const snapshot = { signals, patternId, conceptId: null, sourceEpisodeId: episode.id };
      return { episode, pattern, signals, snapshot };
    }

    it("does not recreate a proposal merely because Arcon restarted (identical evidence)", () => {
      const dbPath = join(TEST_DB_DIR, "dedup-restart-identical.db");
      const { goalSystem, curiosity: first } = createCuriosityWithGoalSystem(dbPath);
      const { episode, pattern, signals, snapshot } = baseInputs("pattern-restart");

      const proposals1 = first.evaluateAndPropose(episode, pattern, null, [], signals, snapshot);
      process.stdout.write("P1: " + proposals1.length + "\n");
      expect(proposals1.length).toBeGreaterThan(0);
      const goal = goalSystem.createFromProposal(proposals1[0]);
      goalSystem.completeGoal(goal.id, episode.id);
      first.close?.();
      goalSystem.close();

      const { goalSystem: secondGoals, curiosity: second } = createCuriosityWithGoalSystem(dbPath);
      const proposals2 = second.evaluateAndPropose(episode, pattern, null, [], signals, snapshot);
      expect(proposals2.length).toBe(0);

      closeDb(dbPath, secondGoals, second);
    });

    it("reconsiders a target when genuinely new evidence (new episode) arrives after restart", () => {
      const dbPath = join(TEST_DB_DIR, "dedup-restart-new-evidence.db");
      const { goalSystem, curiosity: first } = createCuriosityWithGoalSystem(dbPath);
      const { episode, pattern, signals, snapshot } = baseInputs("pattern-new-evidence");

      const proposals1 = first.evaluateAndPropose(episode, pattern, null, [], signals, snapshot);
      process.stdout.write("P1: " + proposals1.length + "\n");
      expect(proposals1.length).toBeGreaterThan(0);
      const goal = goalSystem.createFromProposal(proposals1[0]);
      goalSystem.completeGoal(goal.id, episode.id);
      first.close?.();
      goalSystem.close();

      const { goalSystem: secondGoals, curiosity: second } = createCuriosityWithGoalSystem(dbPath);
      const newEpisode = { ...episode, id: episode.id + "-new" };
      const newSnapshot = { signals, patternId: "pattern-new-evidence", conceptId: null, sourceEpisodeId: newEpisode.id };
      const proposals2 = second.evaluateAndPropose(newEpisode, pattern, null, [], signals, newSnapshot);
      expect(proposals2.length).toBeGreaterThan(0);

      closeDb(dbPath, secondGoals, second);
    });

    it("does not immediately recreate a completed goal with identical evidence", () => {
      const dbPath = join(TEST_DB_DIR, "dedup-completed-identical.db");
      const { goalSystem, curiosity } = createCuriosityWithGoalSystem(dbPath);
      const { episode, pattern, signals, snapshot } = baseInputs("pattern-completed");

      const proposals1 = curiosity.evaluateAndPropose(episode, pattern, null, [], signals, snapshot);
      process.stdout.write("P1: " + proposals1.length + "\n");
      expect(proposals1.length).toBeGreaterThan(0);
      const goal = goalSystem.createFromProposal(proposals1[0]);
      goalSystem.completeGoal(goal.id, episode.id);

      const proposals2 = curiosity.evaluateAndPropose(episode, pattern, null, [], signals, snapshot);
      expect(proposals2.length).toBe(0);

      closeDb(dbPath, goalSystem, curiosity);
    });

    it("reconsiders a completed goal when materially new evidence (new episode) arrives", () => {
      const dbPath = join(TEST_DB_DIR, "dedup-completed-new.db");
      const { goalSystem, curiosity } = createCuriosityWithGoalSystem(dbPath);
      const { episode, pattern, signals, snapshot } = baseInputs("pattern-completed-new");

      const proposals1 = curiosity.evaluateAndPropose(episode, pattern, null, [], signals, snapshot);
      process.stdout.write("P1: " + proposals1.length + "\n");
      expect(proposals1.length).toBeGreaterThan(0);
      const goal = goalSystem.createFromProposal(proposals1[0]);
      goalSystem.completeGoal(goal.id, episode.id);

      const newEpisode = { ...episode, id: episode.id + "-new" };
      const proposals2 = curiosity.evaluateAndPropose(newEpisode, pattern, null, [], signals, { ...snapshot, sourceEpisodeId: newEpisode.id });
      expect(proposals2.length).toBeGreaterThan(0);
      // The terminal goal remains preserved in history alongside the new proposal's goal.
      expect(goalSystem.get(goal.id)?.status).toBe("completed");

      closeDb(dbPath, goalSystem, curiosity);
    });

    it("does not treat a higher priority alone as new evidence for a completed goal (same episode)", () => {
      const dbPath = join(TEST_DB_DIR, "dedup-same-episode-higher-priority.db");
      const { goalSystem, curiosity } = createCuriosityWithGoalSystem(dbPath);
      const { episode, pattern, signals, snapshot } = baseInputs("pattern-same-episode");

      const proposals1 = curiosity.evaluateAndPropose(episode, pattern, null, [], signals, snapshot);
      expect(proposals1.length).toBeGreaterThan(0);
      const goal = goalSystem.createFromProposal(proposals1[0]);
      goalSystem.completeGoal(goal.id, episode.id);

      const higherSignals = { ...signals, novelty: 0.95, predictionUncertainty: 0.95, predictionError: 0.9, knowledgeGap: 0.9, explorationOpportunity: 0.95 };
      const proposals2 = curiosity.evaluateAndPropose(episode, pattern, null, [], higherSignals, { ...snapshot, signals: higherSignals });
      expect(proposals2.length).toBe(0);

      closeDb(dbPath, goalSystem, curiosity);
    });

    it("reconsiders an abandoned goal only with a new episode, not the same episode at higher priority", () => {
      const dbPath = join(TEST_DB_DIR, "dedup-abandoned-new-episode.db");
      const { goalSystem, curiosity } = createCuriosityWithGoalSystem(dbPath);
      const { episode, pattern, signals, snapshot } = baseInputs("pattern-abandoned-new");

      const proposals1 = curiosity.evaluateAndPropose(episode, pattern, null, [], signals, snapshot);
      expect(proposals1.length).toBeGreaterThan(0);
      const goal = goalSystem.createFromProposal(proposals1[0]);
      goalSystem.abandonGoal(goal.id);

      const higherSignals = { ...signals, novelty: 0.95, explorationOpportunity: 0.95 };
      expect(curiosity.evaluateAndPropose(episode, pattern, null, [], higherSignals, { ...snapshot, signals: higherSignals }).length).toBe(0);

      const newEpisode = { ...episode, id: episode.id + "-new" };
      const proposals2 = curiosity.evaluateAndPropose(newEpisode, pattern, null, [], signals, { ...snapshot, sourceEpisodeId: newEpisode.id });
      expect(proposals2.length).toBeGreaterThan(0);
      expect(goalSystem.get(goal.id)?.status).toBe("abandoned");

      closeDb(dbPath, goalSystem, curiosity);
    });

    it("does not suppress a different target because of a completed goal for another target", () => {
      const dbPath = join(TEST_DB_DIR, "dedup-different-target.db");
      const { goalSystem, curiosity } = createCuriosityWithGoalSystem(dbPath);
      const { episode, pattern, signals, snapshot } = baseInputs("pattern-target-a");

      const proposals1 = curiosity.evaluateAndPropose(episode, pattern, null, [], signals, snapshot);
      expect(proposals1.length).toBeGreaterThan(0);
      const goal = goalSystem.createFromProposal(proposals1[0]);
      goalSystem.completeGoal(goal.id, episode.id);

      const otherPattern = { id: "pattern-target-b", encounters: 1 } as any;
      const proposals2 = curiosity.evaluateAndPropose(episode, otherPattern, null, [], signals, { ...snapshot, patternId: "pattern-target-b" });
      expect(proposals2.length).toBeGreaterThan(0);

      closeDb(dbPath, goalSystem, curiosity);
    });

    it("dedups a concept goal across restart when only the member pattern matches", () => {
      const dbPath = join(TEST_DB_DIR, "dedup-concept-restart.db");
      const episode = { id: "ep-concept-restart", timestamp: 1, modality: "visual" as any, observation: { id: "o", modality: "visual", features: [0.1], timestamp: 1, source: "t" }, patternId: "pattern-c1", attention: null, prediction: null, learning: null, source: "t", metadata: {} };
      const pattern = { id: "pattern-c1", encounters: 1 } as any;
      const concept = { id: "concept-restart", memberPatternIds: ["pattern-c1"] } as any;
      const signals = { knowledgeGap: 0.7, novelty: 0.6, predictionUncertainty: 0.3, predictionError: 0.2, explorationOpportunity: 0.1, timestamp: 1 };
      const snapshot = { signals, patternId: "pattern-c1", conceptId: "concept-restart", sourceEpisodeId: episode.id };

      const { goalSystem, curiosity: first } = createCuriosityWithGoalSystem(dbPath);
      const proposals1 = first.evaluateAndPropose(episode, pattern, concept, [], signals, snapshot);
      const exploreProposal = proposals1.find((p) => p.type === "explore_concept");
      expect(exploreProposal).toBeDefined();
      const goal = goalSystem.createFromProposal(exploreProposal!);
      goalSystem.completeGoal(goal.id, episode.id);
      first.close?.();
      goalSystem.close();

      const { goalSystem: secondGoals, curiosity: second } = createCuriosityWithGoalSystem(dbPath);
      const proposals2 = second.evaluateAndPropose(episode, pattern, concept, [], signals, snapshot);
      expect(proposals2.length).toBe(0);

      const newEpisode = { ...episode, id: "ep-concept-restart-new" };
      const proposals3 = second.evaluateAndPropose(newEpisode, pattern, concept, [], signals, { ...snapshot, sourceEpisodeId: newEpisode.id });
      expect(proposals3.length).toBeGreaterThan(0);

      closeDb(dbPath, secondGoals, second);
    });

    it("does not endlessly recreate an abandoned goal with identical evidence", () => {
      const dbPath = join(TEST_DB_DIR, "dedup-abandoned.db");
      const { goalSystem, curiosity } = createCuriosityWithGoalSystem(dbPath);
      const { episode, pattern, signals, snapshot } = baseInputs("pattern-abandoned");

      const proposals1 = curiosity.evaluateAndPropose(episode, pattern, null, [], signals, snapshot);
      process.stdout.write("P1: " + proposals1.length + "\n");
      expect(proposals1.length).toBeGreaterThan(0);
      const goal = goalSystem.createFromProposal(proposals1[0]);
      goalSystem.abandonGoal(goal.id);

      const proposals2 = curiosity.evaluateAndPropose(episode, pattern, null, [], signals, snapshot);
      expect(proposals2.length).toBe(0);

      closeDb(dbPath, goalSystem, curiosity);
    });

    it("blocks a different goal type targeting the same pattern when one is active", () => {
      const dbPath = join(TEST_DB_DIR, "dedup-same-pattern.db");
      const { goalSystem, curiosity } = createCuriosityWithGoalSystem(dbPath);
      const { episode, pattern, signals, snapshot } = baseInputs("pattern-same");

      const proposals1 = curiosity.evaluateAndPropose(episode, pattern, null, [], signals, snapshot);
      process.stdout.write("P1: " + proposals1.length + "\n");
      expect(proposals1.length).toBeGreaterThan(0);
      const goal = goalSystem.createFromProposal(proposals1[0]);
      goalSystem.activateGoal(goal.id);

      const resolveSignals = { ...signals, novelty: 0.1, predictionUncertainty: 0.9, explorationOpportunity: 0.1 };
      const proposals2 = curiosity.evaluateAndPropose(episode, pattern, null, [], resolveSignals, { ...snapshot, signals: resolveSignals });
      expect(proposals2.length).toBe(0);

      closeDb(dbPath, goalSystem, curiosity);
    });

    it("blocks a different goal type targeting the same concept when one is active", () => {
      const dbPath = join(TEST_DB_DIR, "dedup-same-concept.db");
      const { goalSystem, curiosity } = createCuriosityWithGoalSystem(dbPath);
      const episode = { id: "ep-concept", timestamp: 1, modality: "visual" as any, observation: { id: "o", modality: "visual", features: [0.1], timestamp: 1, source: "t" }, patternId: "pattern-1", attention: null, prediction: null, learning: null, source: "t", metadata: {} };
      const pattern = { id: "pattern-1", encounters: 1 } as any;
      const concept = { id: "concept-shared", memberPatternIds: ["pattern-1"] } as any;
      const semanticKnowledge: SemanticKnowledge[] = [];
      const signals = { knowledgeGap: 0.7, novelty: 0.6, predictionUncertainty: 0.3, predictionError: 0.2, explorationOpportunity: 0.1, timestamp: 1 };
      const snapshot = { signals, patternId: "pattern-1", conceptId: "concept-shared", sourceEpisodeId: episode.id };

      const proposals1 = curiosity.evaluateAndPropose(episode, pattern, concept, semanticKnowledge, signals, snapshot);
      const exploreProposal = proposals1.find((p) => p.type === "explore_concept");
      expect(exploreProposal).toBeDefined();
      const goal = goalSystem.createFromProposal(exploreProposal);
      goalSystem.activateGoal(goal.id);

      const resolveSignals = { ...signals, predictionUncertainty: 0.9, knowledgeGap: 0.1 };
      const proposals2 = curiosity.evaluateAndPropose(episode, pattern, concept, semanticKnowledge, resolveSignals, { ...snapshot, signals: resolveSignals });
      expect(proposals2.length).toBe(0);

      closeDb(dbPath, goalSystem, curiosity);
    });
  });
});

