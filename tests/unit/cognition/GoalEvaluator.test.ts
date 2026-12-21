import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { rmSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import { GoalSystem } from "../../../src/cognition/goals/GoalSystem.js";
import { GoalEvaluator } from "../../../src/cognition/goals/GoalEvaluator.js";
import { MotivationSystem } from "../../../src/cognition/motivation/MotivationSystem.js";
import { CuriositySystem } from "../../../src/cognition/motivation/CuriositySystem.js";
import { PatternStore } from "../../../src/memory/PatternStore.js";
import { EpisodicMemory } from "../../../src/memory/EpisodicMemory.js";
import { SemanticMemory } from "../../../src/memory/SemanticMemory.js";
import { ConceptFormation } from "../../../src/cognition/concept-formation/ConceptFormation.js";
import { PredictionSystem } from "../../../src/cognition/prediction/PredictionSystem.js";
import { LearningEngine } from "../../../src/cognition/learning/LearningEngine.js";

import type { Goal, CuriosityTarget, CuriosityEvidence, CuriosityProposal } from "../../../src/cognition/goals/GoalSystem.js";
import type { Episode } from "../../../src/memory/EpisodicMemory.js";
import type { SemanticKnowledge } from "../../../src/memory/SemanticMemory.js";
import type { Concept } from "../../../src/cognition/concept-formation/ConceptFormation.js";
import type { PredictionResult } from "../../../src/cognition/prediction/PredictionSystem.js";
import type { LearningObservation } from "../../../src/cognition/learning/LearningEngine.js";
import type { MotivationSignals, MotivationSnapshot } from "../../../src/cognition/motivation/MotivationSystem.js";

const TEST_DB_DIR = join(process.cwd(), "data", "test-goal-evaluator");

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
  const curiosity = new CuriositySystem({ databasePath: dbPath });
  const goalSystem = new GoalSystem({ databasePath: dbPath });
  const goalEvaluator = new GoalEvaluator();

  return {
    patternStore,
    episodicMemory,
    semanticMemory,
    conceptFormation,
    prediction,
    learning,
    motivation,
    curiosity,
    goalSystem,
    goalEvaluator,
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
    id: overrides.id ?? "ep-" + Math.random().toString(36).slice(2),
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

function createMockPredictionResult(overrides: Partial<PredictionResult> = {}): PredictionResult {
  return {
    predictedPatternId: "pattern-2",
    probabilityOfActual: 0.8,
    predictionError: 0.2,
    predictionAvailable: true,
    previousPatternId: "pattern-1",
    previousPatternId2: null,
    ...overrides,
  };
}

function createMockLearningObservation(overrides: Partial<LearningObservation> = {}): LearningObservation {
  return {
    actualPatternId: "pattern-1",
    previousPatternId: "pattern-0",
    previousPatternId2: null,
    predictionError: 0.2,
    isNewPattern: false,
    timestamp: Date.now(),
    ...overrides,
  };
}

function createMockGoal(overrides: Partial<Goal> = {}): Goal {
  const target: CuriosityTarget = {
    kind: "pattern",
    id: "pattern-1",
    relatedPatternIds: ["pattern-1"],
    relatedConceptIds: [],
  };
  const criteria = {
    kind: "evidence_count" as const,
    targetValue: 3,
    currentValue: 0,
    relatedPatternIds: ["pattern-1"],
    relatedConceptIds: [],
  };
  const evidence: CuriosityEvidence = {
    episodeIds: [],
    signalValues: { novelty: 0.5, predictionUncertainty: 0.3, predictionError: 0.2, knowledgeGap: 0.4, explorationOpportunity: 0.6, timestamp: Date.now() },
    rationale: "Test",
  };

  return {
    id: "goal-" + Math.random().toString(36).slice(2),
    type: "investigate_pattern",
    description: "Test goal",
    target,
    status: "active",
    priority: 0.7,
    progress: 0,
    completionCriteria: criteria,
    evidenceEpisodeIds: [],
    source: "curiosity",
    motivationSnapshot: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    completedAt: null,
    metadata: {},
    ...overrides,
  };
}

describe("GoalEvaluator", () => {
  let setup: ReturnType<typeof createTestSetup>;

  beforeEach(() => {
    setup = createTestSetup();
  });

  afterEach(() => {
    setup.goalSystem.close();
    setup.patternStore.close();
    setup.episodicMemory.close();
    setup.semanticMemory.close();
    setup.conceptFormation.close();
    cleanup(setup.dbPath);
  });

  it("does not evaluate non-active goals", () => {
    const goal = createMockGoal({ status: "proposed" });
    const episode = createMockEpisode();
    const prediction = createMockPredictionResult();
    const learning = createMockLearningObservation();
    const semanticKnowledge = [createMockSemanticKnowledge()];
    const concepts = [createMockConcept()];

    const result = setup.goalEvaluator.evaluate(
      goal,
      episode,
      prediction,
      learning,
      semanticKnowledge,
      concepts,
    );

    expect(result.updated).toBe(false);
    expect(result.progressChanged).toBe(false);
    expect(result.completed).toBe(false);
  });

  it("does not evaluate completed goals", () => {
    const goal = createMockGoal({ status: "completed" });
    const episode = createMockEpisode();
    const prediction = createMockPredictionResult();
    const learning = createMockLearningObservation();
    const semanticKnowledge = [createMockSemanticKnowledge()];
    const concepts = [createMockConcept()];

    const result = setup.goalEvaluator.evaluate(
      goal,
      episode,
      prediction,
      learning,
      semanticKnowledge,
      concepts,
    );

    expect(result.updated).toBe(false);
  });

  it("does not evaluate abandoned goals", () => {
    const goal = createMockGoal({ status: "abandoned" });
    const episode = createMockEpisode();
    const prediction = createMockPredictionResult();
    const learning = createMockLearningObservation();
    const semanticKnowledge = [createMockSemanticKnowledge()];
    const concepts = [createMockConcept()];

    const result = setup.goalEvaluator.evaluate(
      goal,
      episode,
      prediction,
      learning,
      semanticKnowledge,
      concepts,
    );

    expect(result.updated).toBe(false);
  });

  it("evaluates evidence_count criteria", () => {
    const goal = createMockGoal({
      completionCriteria: {
        kind: "evidence_count",
        targetValue: 3,
        currentValue: 1,
        relatedPatternIds: ["pattern-1"],
        relatedConceptIds: [],
      },
    });
    const episode = createMockEpisode({ patternId: "pattern-1" });
    const prediction = createMockPredictionResult();
    const learning = createMockLearningObservation();
    const semanticKnowledge = [
      createMockSemanticKnowledge({ subject: "pattern-1", confidence: 0.8, evidenceCount: 3, status: "supported" }),
    ];
    const concepts = [createMockConcept()];

    const result = setup.goalEvaluator.evaluate(
      goal,
      episode,
      prediction,
      learning,
      semanticKnowledge,
      concepts,
    );

    expect(result.updated).toBe(true);
    expect(result.evidenceAdded).toContain(episode.id);
  });

  it("evaluates observation_count criteria", () => {
    const goal = createMockGoal({
      completionCriteria: {
        kind: "observation_count",
        targetValue: 5,
        currentValue: 2,
        relatedPatternIds: ["pattern-1"],
        relatedConceptIds: [],
      },
    });
    const episode = createMockEpisode({ patternId: "pattern-1" });
    const prediction = createMockPredictionResult();
    const learning = createMockLearningObservation();
    const semanticKnowledge = [createMockSemanticKnowledge()];
    const concepts = [createMockConcept()];

    const result = setup.goalEvaluator.evaluate(
      goal,
      episode,
      prediction,
      learning,
      semanticKnowledge,
      concepts,
    );

    expect(result.updated).toBe(true);
    expect(result.evidenceAdded).toContain(episode.id);
  });

  it("evaluates prediction_accuracy criteria with accurate prediction", () => {
    const goal = createMockGoal({
      completionCriteria: {
        kind: "prediction_accuracy",
        targetValue: 0.7,
        currentValue: 0,
        relatedPatternIds: ["pattern-1"],
        relatedConceptIds: [],
      },
    });
    const episode = createMockEpisode({ patternId: "pattern-1" });
    const prediction = createMockPredictionResult({ probabilityOfActual: 0.8 });
    const learning = createMockLearningObservation();
    const semanticKnowledge = [createMockSemanticKnowledge()];
    const concepts = [createMockConcept()];

    const result = setup.goalEvaluator.evaluate(
      goal,
      episode,
      prediction,
      learning,
      semanticKnowledge,
      concepts,
    );

    expect(result.updated).toBe(true);
  });

  it("evaluates prediction_accuracy criteria with inaccurate prediction", () => {
    const goal = createMockGoal({
      completionCriteria: {
        kind: "prediction_accuracy",
        targetValue: 0.7,
        currentValue: 0,
        relatedPatternIds: ["pattern-1"],
        relatedConceptIds: [],
      },
    });
    const episode = createMockEpisode({ patternId: "pattern-1" });
    const prediction = createMockPredictionResult({ probabilityOfActual: 0.5 });
    const learning = createMockLearningObservation();
    const semanticKnowledge = [createMockSemanticKnowledge()];
    const concepts = [createMockConcept()];

    const result = setup.goalEvaluator.evaluate(
      goal,
      episode,
      prediction,
      learning,
      semanticKnowledge,
      concepts,
    );

    expect(result.updated).toBe(true);
  });

  it("evaluates confidence_threshold criteria", () => {
    const goal = createMockGoal({
      completionCriteria: {
        kind: "confidence_threshold",
        targetValue: 0.7,
        currentValue: 0,
        relatedPatternIds: ["pattern-1"],
        relatedConceptIds: [],
      },
    });
    const episode = createMockEpisode({ patternId: "pattern-1" });
    const prediction = createMockPredictionResult();
    const learning = createMockLearningObservation();
    const semanticKnowledge = [
      createMockSemanticKnowledge({ subject: "pattern-1", confidence: 0.8 }),
    ];
    const concepts = [createMockConcept()];

    const result = setup.goalEvaluator.evaluate(
      goal,
      episode,
      prediction,
      learning,
      semanticKnowledge,
      concepts,
    );

    expect(result.updated).toBe(true);
  });

  it("evaluates custom criteria", () => {
    const goal = createMockGoal({
      completionCriteria: {
        kind: "custom",
        targetValue: 10,
        currentValue: 5,
        relatedPatternIds: ["pattern-1"],
        relatedConceptIds: [],
      },
    });
    const episode = createMockEpisode({ patternId: "pattern-1" });
    const prediction = createMockPredictionResult();
    const learning = createMockLearningObservation();
    const semanticKnowledge = [createMockSemanticKnowledge()];
    const concepts = [createMockConcept()];

    const result = setup.goalEvaluator.evaluate(
      goal,
      episode,
      prediction,
      learning,
      semanticKnowledge,
      concepts,
    );

    expect(result.updated).toBe(true);
  });

  it("marks goal completed when criteria met", () => {
    const goal = createMockGoal({
      completionCriteria: {
        kind: "evidence_count",
        targetValue: 1,
        currentValue: 0,
        relatedPatternIds: ["pattern-1"],
        relatedConceptIds: [],
      },
    });
    const episode = createMockEpisode({ patternId: "pattern-1" });
    const prediction = createMockPredictionResult();
    const learning = createMockLearningObservation();
    const semanticKnowledge = [
      createMockSemanticKnowledge({ subject: "pattern-1", confidence: 0.8, evidenceCount: 3, status: "supported" }),
    ];
    const concepts = [createMockConcept()];

    const result = setup.goalEvaluator.evaluate(
      goal,
      episode,
      prediction,
      learning,
      semanticKnowledge,
      concepts,
    );

    expect(result.completed).toBe(true);
    expect(result.progressChanged).toBe(true);
  });

  it("evaluates evidence even if episode already in goal evidence", () => {
    const goal = createMockGoal({
      evidenceEpisodeIds: ["ep-1"],
      completionCriteria: {
        kind: "evidence_count",
        targetValue: 3,
        currentValue: 1,
        relatedPatternIds: ["pattern-1"],
        relatedConceptIds: [],
      },
    });
    const episode = createMockEpisode({ id: "ep-1", patternId: "pattern-1" });
    const prediction = createMockPredictionResult();
    const learning = createMockLearningObservation();
    const semanticKnowledge = [
      createMockSemanticKnowledge({ subject: "pattern-1", confidence: 0.8, evidenceCount: 3, status: "supported" }),
    ];
    const concepts = [createMockConcept()];

    const result = setup.goalEvaluator.evaluate(
      goal,
      episode,
      prediction,
      learning,
      semanticKnowledge,
      concepts,
    );

    // GoalEvaluator evaluates evidence regardless of duplicate check
    // Duplicate checking is done in GoalSystem.updateProgress
    expect(result.updated).toBe(true);
  });

  it("ignores irrelevant episodes", () => {
    const goal = createMockGoal({
      completionCriteria: {
        kind: "evidence_count",
        targetValue: 3,
        currentValue: 0,
        relatedPatternIds: ["pattern-1"],
        relatedConceptIds: [],
      },
    });
    const episode = createMockEpisode({ patternId: "unrelated-pattern" });
    const prediction = createMockPredictionResult();
    const learning = createMockLearningObservation();
    const semanticKnowledge = [createMockSemanticKnowledge()];
    const concepts = [createMockConcept()];

    const result = setup.goalEvaluator.evaluate(
      goal,
      episode,
      prediction,
      learning,
      semanticKnowledge,
      concepts,
    );

    expect(result.updated).toBe(false);
  });

  it("returns reason for evaluation result", () => {
    const goal = createMockGoal({
      completionCriteria: {
        kind: "evidence_count",
        targetValue: 3,
        currentValue: 0,
        relatedPatternIds: ["pattern-1"],
        relatedConceptIds: [],
      },
    });
    const episode = createMockEpisode({ patternId: "pattern-1" });
    const prediction = createMockPredictionResult();
    const learning = createMockLearningObservation();
    const semanticKnowledge = [
      createMockSemanticKnowledge({ subject: "pattern-1", confidence: 0.8, evidenceCount: 3, status: "supported" }),
    ];
    const concepts = [createMockConcept()];

    const result = setup.goalEvaluator.evaluate(
      goal,
      episode,
      prediction,
      learning,
      semanticKnowledge,
      concepts,
    );

    expect(result.reason).toBeDefined();
    expect(result.reason.length).toBeGreaterThan(0);
  });

  // D4 — Creation-episode protection: a goal must never earn progress from the
  // episode that created it.
  describe("D4 — creation-episode protection", () => {
    function createCreationGoal(createdFromEpisodeId: string): Goal {
      return createMockGoal({
        createdFromEpisodeId,
        completionCriteria: {
          kind: "evidence_count",
          targetValue: 3,
          currentValue: 0,
          relatedPatternIds: ["pattern-1"],
          relatedConceptIds: [],
        },
        evidenceKnowledgeIds: [],
      });
    }

    it("does not advance evidence_count from the creation episode", () => {
      const goal = createCreationGoal("ep-1");
      const episode = createMockEpisode({ id: "ep-1", patternId: "pattern-1" });
      const prediction = createMockPredictionResult();
      const learning = createMockLearningObservation();
      const semanticKnowledge = [
        createMockSemanticKnowledge({ subject: "pattern-1", confidence: 0.8, evidenceCount: 3, status: "supported" }),
      ];
      const concepts = [createMockConcept()];

      const result = setup.goalEvaluator.evaluate(
        goal,
        episode,
        prediction,
        learning,
        semanticKnowledge,
        concepts,
      );

      expect(result.updated).toBe(false);
      expect(result.progressChanged).toBe(false);
      expect(result.reason).toContain("Creation episode");
    });

    it("advances evidence_count on a subsequent qualifying episode", () => {
      const goal = createCreationGoal("ep-1");
      const creationEpisode = createMockEpisode({ id: "ep-1", patternId: "pattern-1" });
      const subsequentEpisode = createMockEpisode({ id: "ep-2", patternId: "pattern-1" });
      const prediction = createMockPredictionResult();
      const learning = createMockLearningObservation();
      const semanticKnowledge = [
        createMockSemanticKnowledge({ subject: "pattern-1", confidence: 0.8, evidenceCount: 3, status: "supported" }),
      ];
      const concepts = [createMockConcept()];

      const creationResult = setup.goalEvaluator.evaluate(
        goal,
        creationEpisode,
        prediction,
        learning,
        semanticKnowledge,
        concepts,
      );
      expect(creationResult.updated).toBe(false);

      const subsequentResult = setup.goalEvaluator.evaluate(
        goal,
        subsequentEpisode,
        prediction,
        learning,
        semanticKnowledge,
        concepts,
      );
      expect(subsequentResult.updated).toBe(true);
      expect(subsequentResult.progressChanged).toBe(true);
    });

    it("does not advance observation_count from the creation episode", () => {
      const goal = createMockGoal({
        createdFromEpisodeId: "ep-1",
        completionCriteria: {
          kind: "observation_count",
          targetValue: 2,
          currentValue: 0,
          relatedPatternIds: ["pattern-1"],
          relatedConceptIds: [],
        },
        evidenceEpisodeIds: [],
      });
      const episode = createMockEpisode({ id: "ep-1", patternId: "pattern-1" });
      const prediction = createMockPredictionResult();
      const learning = createMockLearningObservation();
      const semanticKnowledge: SemanticKnowledge[] = [];
      const concepts: Concept[] = [];

      const result = setup.goalEvaluator.evaluate(
        goal,
        episode,
        prediction,
        learning,
        semanticKnowledge,
        concepts,
      );

      expect(result.updated).toBe(false);
      expect(result.reason).toContain("Creation episode");
    });

    it("does not advance prediction_accuracy from the creation episode", () => {
      const goal = createMockGoal({
        createdFromEpisodeId: "ep-1",
        completionCriteria: {
          kind: "prediction_accuracy",
          targetValue: 0.9,
          currentValue: 0,
          relatedPatternIds: ["pattern-1"],
          relatedConceptIds: [],
        },
      });
      const episode = createMockEpisode({ id: "ep-1", patternId: "pattern-1" });
      const prediction = createMockPredictionResult({ probabilityOfActual: 0.95 });
      const learning = createMockLearningObservation();
      const semanticKnowledge: SemanticKnowledge[] = [];
      const concepts: Concept[] = [];

      const result = setup.goalEvaluator.evaluate(
        goal,
        episode,
        prediction,
        learning,
        semanticKnowledge,
        concepts,
      );

      expect(result.updated).toBe(false);
      expect(result.reason).toContain("Creation episode");
    });

    it("does not advance confidence_threshold from the creation episode", () => {
      const goal = createMockGoal({
        createdFromEpisodeId: "ep-1",
        completionCriteria: {
          kind: "confidence_threshold",
          targetValue: 0.8,
          currentValue: 0,
          relatedPatternIds: ["pattern-1"],
          relatedConceptIds: [],
        },
      });
      const episode = createMockEpisode({ id: "ep-1", patternId: "pattern-1" });
      const prediction = createMockPredictionResult();
      const learning = createMockLearningObservation();
      const semanticKnowledge = [
        createMockSemanticKnowledge({ subject: "pattern-1", confidence: 0.9, evidenceCount: 3, status: "supported" }),
      ];
      const concepts: Concept[] = [];

      const result = setup.goalEvaluator.evaluate(
        goal,
        episode,
        prediction,
        learning,
        semanticKnowledge,
        concepts,
      );

      expect(result.updated).toBe(false);
      expect(result.reason).toContain("Creation episode");
    });

    it("does not advance custom criteria from the creation episode", () => {
      const goal = createMockGoal({
        createdFromEpisodeId: "ep-1",
        completionCriteria: {
          kind: "custom",
          targetValue: 2,
          currentValue: 0,
          relatedPatternIds: ["pattern-1"],
          relatedConceptIds: [],
        },
      });
      const episode = createMockEpisode({ id: "ep-1", patternId: "pattern-1" });
      const prediction = createMockPredictionResult();
      const learning = createMockLearningObservation();
      const semanticKnowledge: SemanticKnowledge[] = [];
      const concepts: Concept[] = [];

      const result = setup.goalEvaluator.evaluate(
        goal,
        episode,
        prediction,
        learning,
        semanticKnowledge,
        concepts,
      );

      expect(result.updated).toBe(false);
      expect(result.reason).toContain("Creation episode");
    });

    it("preserves creation-episode protection across restart", async () => {
      const { goalSystem, dbPath, patternStore, semanticMemory } = setup;
      const proposal: CuriosityProposal = {
        id: "proposal-restart",
        type: "investigate_pattern",
        description: "restart test",
        target: { kind: "pattern", id: "pattern-1", relatedPatternIds: ["pattern-1"], relatedConceptIds: [] },
        evidence: { episodeIds: ["ep-1"], signalValues: { novelty: 0.9, predictionUncertainty: 0.1, predictionError: 0.1, knowledgeGap: 0.1, explorationOpportunity: 0.1, timestamp: Date.now() }, rationale: "test" },
        motivationSnapshot: { signals: { novelty: 0.9, predictionUncertainty: 0.1, predictionError: 0.1, knowledgeGap: 0.1, explorationOpportunity: 0.1, timestamp: Date.now() }, patternId: "pattern-1", conceptId: null, sourceEpisodeId: "ep-1" },
        priority: 0.9,
        proposedAt: Date.now(),
        status: "active",
      };
      const goal = goalSystem.createFromProposal(proposal);
      expect(goal.createdFromEpisodeId).toBe("ep-1");

      // Simulate restart: close and reopen the GoalSystem on the same database.
      goalSystem.close();
      const restarted = new GoalSystem({ databasePath: dbPath });
      const reloaded = restarted.get(goal.id);
      expect(reloaded?.createdFromEpisodeId).toBe("ep-1");

      const evaluator = new GoalEvaluator();
      const episode = createMockEpisode({ id: "ep-1", patternId: "pattern-1" });
      const prediction = createMockPredictionResult();
      const learning = createMockLearningObservation();
      const semanticKnowledge = [
        createMockSemanticKnowledge({ subject: "pattern-1", confidence: 0.8, evidenceCount: 3, status: "supported" }),
      ];
      const concepts: Concept[] = [];

      const result = evaluator.evaluate(reloaded!, episode, prediction, learning, semanticKnowledge, concepts);
      expect(result.updated).toBe(false);
      expect(result.reason).toContain("Creation episode");

      restarted.close();
      patternStore.close();
      semanticMemory.close();
      try { rmSync(dbPath, { recursive: true, force: true }); } catch {}
    });
  });

  // D3 — evidence_count idempotent counting.
  describe("D3 — evidence_count idempotent counting", () => {
    it("counts each distinct knowledge entry at most once per episode", () => {
      const goal = createMockGoal({
        completionCriteria: {
          kind: "evidence_count",
          targetValue: 10,
          currentValue: 0,
          relatedPatternIds: ["pattern-1"],
          relatedConceptIds: [],
        },
        evidenceKnowledgeIds: [],
      });
      const episode = createMockEpisode({ patternId: "pattern-1" });
      const prediction = createMockPredictionResult();
      const learning = createMockLearningObservation();
      const semanticKnowledge = [
        createMockSemanticKnowledge({ id: "sk-a", subject: "pattern-1", status: "supported", evidenceCount: 3 }),
        createMockSemanticKnowledge({ id: "sk-b", subject: "pattern-1", status: "supported", evidenceCount: 3 }),
        createMockSemanticKnowledge({ id: "sk-c", subject: "pattern-1", status: "supported", evidenceCount: 3 }),
      ];
      const concepts = [createMockConcept()];

      const result = setup.goalEvaluator.evaluate(
        goal,
        episode,
        prediction,
        learning,
        semanticKnowledge,
        concepts,
      );

      expect(result.updated).toBe(true);
      expect(result.newCurrentValue).toBe(3); // three distinct knowledge entries
      expect(result.knowledgeAdded).toHaveLength(3);
    });

    it("does not inflate progress on repeated evaluation of the same episode", () => {
      const goal = createMockGoal({
        completionCriteria: {
          kind: "evidence_count",
          targetValue: 10,
          currentValue: 0,
          relatedPatternIds: ["pattern-1"],
          relatedConceptIds: [],
        },
        evidenceKnowledgeIds: [],
      });
      const episode = createMockEpisode({ patternId: "pattern-1" });
      const prediction = createMockPredictionResult();
      const learning = createMockLearningObservation();
      const semanticKnowledge = [
        createMockSemanticKnowledge({ id: "sk-a", subject: "pattern-1", status: "supported", evidenceCount: 3 }),
      ];
      const concepts = [createMockConcept()];

      const first = setup.goalEvaluator.evaluate(goal, episode, prediction, learning, semanticKnowledge, concepts);
      expect(first.newCurrentValue).toBe(1);

      // GoalSystem.updateProgress persists the counted knowledge ids; simulate
      // that here so re-evaluation sees them (idempotency boundary).
      goal.evidenceKnowledgeIds.push(...first.knowledgeAdded);

      const second = setup.goalEvaluator.evaluate(goal, episode, prediction, learning, semanticKnowledge, concepts);
      expect(second.updated).toBe(false);
      expect(second.knowledgeAdded).toEqual([]);
    });

    it("counts distinct evidence across distinct episodes", () => {
      const goal = createMockGoal({
        completionCriteria: {
          kind: "evidence_count",
          targetValue: 10,
          currentValue: 0,
          relatedPatternIds: ["pattern-1"],
          relatedConceptIds: [],
        },
        evidenceKnowledgeIds: [],
      });
      const prediction = createMockPredictionResult();
      const learning = createMockLearningObservation();
      const concepts = [createMockConcept()];
      const knowledge = [
        createMockSemanticKnowledge({ id: "sk-a", subject: "pattern-1", status: "supported", evidenceCount: 3 }),
        createMockSemanticKnowledge({ id: "sk-b", subject: "pattern-1", status: "supported", evidenceCount: 3 }),
      ];

      const ep1 = createMockEpisode({ id: "ep-1", patternId: "pattern-1" });
      const r1 = setup.goalEvaluator.evaluate(goal, ep1, prediction, learning, knowledge, concepts);
      expect(r1.newCurrentValue).toBe(2);
      goal.evidenceKnowledgeIds.push(...r1.knowledgeAdded);

      const ep2 = createMockEpisode({ id: "ep-2", patternId: "pattern-1" });
      const r2 = setup.goalEvaluator.evaluate(goal, ep2, prediction, learning, knowledge, concepts);
      // Same knowledge entries already counted; no new distinct evidence.
      expect(r2.updated).toBe(false);
      expect(r2.knowledgeAdded).toEqual([]);
    });

    it("completes at the exact target value", () => {
      const goal = createMockGoal({
        completionCriteria: {
          kind: "evidence_count",
          targetValue: 1,
          currentValue: 0,
          relatedPatternIds: ["pattern-1"],
          relatedConceptIds: [],
        },
        evidenceKnowledgeIds: [],
      });
      const episode = createMockEpisode({ patternId: "pattern-1" });
      const prediction = createMockPredictionResult();
      const learning = createMockLearningObservation();
      const semanticKnowledge = [
        createMockSemanticKnowledge({ id: "sk-a", subject: "pattern-1", status: "supported", evidenceCount: 3 }),
      ];
      const concepts = [createMockConcept()];

      const result = setup.goalEvaluator.evaluate(
        goal,
        episode,
        prediction,
        learning,
        semanticKnowledge,
        concepts,
      );

      expect(result.completed).toBe(true);
      expect(result.newProgress).toBe(1);
    });

    it("does not count unsupported or low-evidence knowledge", () => {
      const goal = createMockGoal({
        completionCriteria: {
          kind: "evidence_count",
          targetValue: 10,
          currentValue: 0,
          relatedPatternIds: ["pattern-1"],
          relatedConceptIds: [],
        },
        evidenceKnowledgeIds: [],
      });
      const episode = createMockEpisode({ patternId: "pattern-1" });
      const prediction = createMockPredictionResult();
      const learning = createMockLearningObservation();
      const semanticKnowledge = [
        createMockSemanticKnowledge({ id: "sk-a", subject: "pattern-1", status: "candidate", evidenceCount: 3 }),
        createMockSemanticKnowledge({ id: "sk-b", subject: "pattern-1", status: "supported", evidenceCount: 1 }),
        createMockSemanticKnowledge({ id: "sk-c", subject: "other-pattern", status: "supported", evidenceCount: 3 }),
      ];
      const concepts = [createMockConcept()];

      const result = setup.goalEvaluator.evaluate(
        goal,
        episode,
        prediction,
        learning,
        semanticKnowledge,
        concepts,
      );

      expect(result.updated).toBe(false);
      expect(result.newCurrentValue).toBe(0);
    });

    it("persists evidence identity across restart and does not recount", () => {
      const { goalSystem, dbPath } = setup;
      const proposal: CuriosityProposal = {
        id: "proposal-persist",
        type: "gather_evidence",
        description: "persist test",
        target: { kind: "pattern", id: "pattern-1", relatedPatternIds: ["pattern-1"], relatedConceptIds: [] },
        evidence: { episodeIds: ["ep-1"], signalValues: { novelty: 0.5, predictionUncertainty: 0.1, predictionError: 0.1, knowledgeGap: 0.1, explorationOpportunity: 0.1, timestamp: Date.now() }, rationale: "test" },
        motivationSnapshot: { signals: { novelty: 0.5, predictionUncertainty: 0.1, predictionError: 0.1, knowledgeGap: 0.1, explorationOpportunity: 0.1, timestamp: Date.now() }, patternId: "pattern-1", conceptId: null, sourceEpisodeId: "ep-1" },
        priority: 0.5,
        proposedAt: Date.now(),
        status: "active",
      };
      const goal = goalSystem.createFromProposal(proposal);

      const evaluator = new GoalEvaluator();
      const episode = createMockEpisode({ patternId: "pattern-1" });
      const prediction = createMockPredictionResult();
      const learning = createMockLearningObservation();
      const knowledge = [
        createMockSemanticKnowledge({ id: "sk-a", subject: "pattern-1", status: "supported", evidenceCount: 3 }),
      ];
      const concepts: Concept[] = [];

      const first = evaluator.evaluate(goal, episode, prediction, learning, knowledge, concepts);
      expect(first.newCurrentValue).toBe(1);

      // Persist the counted knowledge id exactly as GoalSystem.updateProgress would.
      setup.goalSystem.updateProgress(goal.id, first.newProgress, episode.id, first.knowledgeAdded);

      // Simulate restart: reload goal from the same database.
      setup.goalSystem.close();
      const restarted = new GoalSystem({ databasePath: dbPath });
      const reloaded = restarted.get(goal.id);
      expect(reloaded?.evidenceKnowledgeIds).toEqual(["sk-a"]);

      const second = evaluator.evaluate(reloaded!, episode, prediction, learning, knowledge, concepts);
      expect(second.updated).toBe(false);
      expect(second.newCurrentValue).toBe(1);

      restarted.close();
      try { rmSync(dbPath, { recursive: true, force: true }); } catch {}
    });
  });
});

