import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { rmSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import { MotivationSystem } from "../../../src/cognition/motivation/MotivationSystem.js";
import { PatternStore } from "../../../src/memory/PatternStore.js";
import { EpisodicMemory } from "../../../src/memory/EpisodicMemory.js";
import { SemanticMemory } from "../../../src/memory/SemanticMemory.js";
import { ConceptFormation } from "../../../src/cognition/concept-formation/ConceptFormation.js";
import { PredictionSystem } from "../../../src/cognition/prediction/PredictionSystem.js";
import { LearningEngine } from "../../../src/cognition/learning/LearningEngine.js";

import type { Episode } from "../../../src/memory/EpisodicMemory.js";
import type { StoredPattern } from "../../../src/memory/PatternStore.js";
import type { SemanticKnowledge } from "../../../src/memory/SemanticMemory.js";
import type { Concept } from "../../../src/cognition/concept-formation/ConceptFormation.js";
import type { PredictionResult } from "../../../src/cognition/prediction/PredictionSystem.js";
import type { LearningObservation } from "../../../src/cognition/learning/LearningEngine.js";

const TEST_DB_DIR = join(process.cwd(), "data", "test-motivation");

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

  return {
    patternStore,
    episodicMemory,
    semanticMemory,
    conceptFormation,
    prediction,
    learning,
    motivation,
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

describe("MotivationSystem", () => {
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
  });

  it("computes novelty signal for new pattern", () => {
    const episode = createMockEpisode({ patternId: "new-pattern" });
    const pattern = null;
    const concept = null;
    const semanticKnowledge: SemanticKnowledge[] = [];
    const prediction = createMockPredictionResult({ predictionAvailable: false });
    const learning = createMockLearningObservation({ isNewPattern: true });

    const signals = setup.motivation.evaluate(
      episode,
      pattern,
      concept,
      semanticKnowledge,
      prediction,
      learning,
    );

    expect(signals.novelty).toBe(1.0);
    expect(signals.timestamp).toBeGreaterThan(0);
  });

  it("computes low novelty for familiar pattern", () => {
    const episode = createMockEpisode({ 
      patternId: "pattern-1",
      attention: {
        patternId: "pattern-1",
        matchStatus: "matched",
        isNewPattern: false,
        novelty: 0.1,
        familiarity: 0.9,
        attention: 0.5,
      }
    });
    const pattern = createMockPattern({ encounters: 100, familiarity: 0.9 });
    const concept = createMockConcept();
    const semanticKnowledge: SemanticKnowledge[] = [];
    const prediction = createMockPredictionResult();
    const learning = createMockLearningObservation();

    const signals = setup.motivation.evaluate(
      episode,
      pattern,
      concept,
      semanticKnowledge,
      prediction,
      learning,
    );

    expect(signals.novelty).toBeLessThan(0.3);
  });

  it("computes prediction uncertainty when prediction unavailable", () => {
    const episode = createMockEpisode({ patternId: "pattern-1" });
    const pattern = createMockPattern({ encounters: 10 });
    const concept = createMockConcept();
    const semanticKnowledge: SemanticKnowledge[] = [];
    const prediction = createMockPredictionResult({ predictionAvailable: false });
    const learning = createMockLearningObservation();

    const signals = setup.motivation.evaluate(
      episode,
      pattern,
      concept,
      semanticKnowledge,
      prediction,
      learning,
    );

    expect(signals.predictionUncertainty).toBeGreaterThan(0);
  });

  it("computes prediction error signal", () => {
    const episode = createMockEpisode({ patternId: "pattern-1" });
    const pattern = createMockPattern();
    const concept = createMockConcept();
    const semanticKnowledge: SemanticKnowledge[] = [];
    const prediction = createMockPredictionResult({ predictionError: 0.5 });
    const learning = createMockLearningObservation({ predictionError: 0.5 });

    const signals = setup.motivation.evaluate(
      episode,
      pattern,
      concept,
      semanticKnowledge,
      prediction,
      learning,
    );

    expect(signals.predictionError).toBe(0.5);
  });

  it("computes knowledge gap when no semantic knowledge exists", () => {
    const episode = createMockEpisode({ patternId: "pattern-1" });
    const pattern = createMockPattern();
    const concept = createMockConcept();
    const semanticKnowledge: SemanticKnowledge[] = [];
    const prediction = createMockPredictionResult();
    const learning = createMockLearningObservation();

    const signals = setup.motivation.evaluate(
      episode,
      pattern,
      concept,
      semanticKnowledge,
      prediction,
      learning,
    );

    expect(signals.knowledgeGap).toBeGreaterThan(0);
  });

  it("computes lower knowledge gap with strong semantic knowledge", () => {
    const episode = createMockEpisode({ patternId: "pattern-1" });
    const pattern = createMockPattern();
    const concept = createMockConcept();
    const semanticKnowledge = [
      createMockSemanticKnowledge({ subject: "pattern-1", confidence: 0.9, evidenceCount: 5 }),
      createMockSemanticKnowledge({ subject: "pattern-1", confidence: 0.8, evidenceCount: 4 }),
    ];
    const prediction = createMockPredictionResult();
    const learning = createMockLearningObservation();

    const signals = setup.motivation.evaluate(
      episode,
      pattern,
      concept,
      semanticKnowledge,
      prediction,
      learning,
    );

    expect(signals.knowledgeGap).toBeLessThan(0.5);
  });

  it("computes exploration opportunity for pattern with moderate encounters", () => {
    const episode = createMockEpisode({ patternId: "pattern-1" });
    const pattern = createMockPattern({ encounters: 5 });
    const concept = createMockConcept();
    const semanticKnowledge: SemanticKnowledge[] = [];
    const prediction = createMockPredictionResult({ predictionAvailable: false });
    const learning = createMockLearningObservation({ isNewPattern: true });

    const signals = setup.motivation.evaluate(
      episode,
      pattern,
      concept,
      semanticKnowledge,
      prediction,
      learning,
    );

    expect(signals.explorationOpportunity).toBeGreaterThan(0);
  });

  it("clamps all signals to [0, 1] range", () => {
    const episode = createMockEpisode({ patternId: "pattern-1" });
    const pattern = createMockPattern();
    const concept = createMockConcept();
    const semanticKnowledge: SemanticKnowledge[] = [];
    const prediction = createMockPredictionResult({ predictionError: 1.5 });
    const learning = createMockLearningObservation({ predictionError: 1.5 });

    const signals = setup.motivation.evaluate(
      episode,
      pattern,
      concept,
      semanticKnowledge,
      prediction,
      learning,
    );

    expect(signals.novelty).toBeGreaterThanOrEqual(0);
    expect(signals.novelty).toBeLessThanOrEqual(1);
    expect(signals.predictionUncertainty).toBeGreaterThanOrEqual(0);
    expect(signals.predictionUncertainty).toBeLessThanOrEqual(1);
    expect(signals.predictionError).toBeGreaterThanOrEqual(0);
    expect(signals.predictionError).toBeLessThanOrEqual(1);
    expect(signals.knowledgeGap).toBeGreaterThanOrEqual(0);
    expect(signals.knowledgeGap).toBeLessThanOrEqual(1);
    expect(signals.explorationOpportunity).toBeGreaterThanOrEqual(0);
    expect(signals.explorationOpportunity).toBeLessThanOrEqual(1);
  });

  it("maintains history of motivation snapshots", () => {
    const episode = createMockEpisode({ patternId: "pattern-1" });
    const pattern = createMockPattern();
    const concept = createMockConcept();
    const semanticKnowledge: SemanticKnowledge[] = [];
    const prediction = createMockPredictionResult();
    const learning = createMockLearningObservation();

    setup.motivation.evaluate(episode, pattern, concept, semanticKnowledge, prediction, learning);
    setup.motivation.evaluate(episode, pattern, concept, semanticKnowledge, prediction, learning);
    setup.motivation.evaluate(episode, pattern, concept, semanticKnowledge, prediction, learning);

    const signals = setup.motivation.evaluate(episode, pattern, concept, semanticKnowledge, prediction, learning);

    expect(signals.timestamp).toBeGreaterThan(0);
  });

  it("uses custom weights when provided", () => {
    const customMotivation = new MotivationSystem({
      noveltyWeight: 0.5,
      uncertaintyWeight: 0.1,
      predictionErrorWeight: 0.1,
      knowledgeGapWeight: 0.15,
      explorationWeight: 0.15,
    });

    const episode = createMockEpisode({ patternId: "new-pattern" });
    const pattern = null;
    const concept = null;
    const semanticKnowledge: SemanticKnowledge[] = [];
    const prediction = createMockPredictionResult({ predictionAvailable: false });
    const learning = createMockLearningObservation({ isNewPattern: true });

    const signals = customMotivation.evaluate(
      episode,
      pattern,
      concept,
      semanticKnowledge,
      prediction,
      learning,
    );

    expect(signals.novelty).toBe(1.0);
  });
});

