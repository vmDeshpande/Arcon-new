import type { Episode } from "../../memory/EpisodicMemory.js";
import type { StoredPattern } from "../../memory/PatternStore.js";
import type { SemanticKnowledge } from "../../memory/SemanticMemory.js";
import type { Concept } from "../concept-formation/ConceptFormation.js";
import type { PredictionResult } from "../prediction/PredictionSystem.js";
import type { LearningObservation } from "../learning/LearningEngine.js";

export interface MotivationSignals {
  novelty: number;
  predictionUncertainty: number;
  predictionError: number;
  knowledgeGap: number;
  explorationOpportunity: number;
  timestamp: number;
}

export interface MotivationSnapshot {
  signals: MotivationSignals;
  patternId: string | null;
  conceptId: string | null;
  sourceEpisodeId: string | null;
}

export interface MotivationSystemOptions {
  noveltyWeight?: number;
  uncertaintyWeight?: number;
  predictionErrorWeight?: number;
  knowledgeGapWeight?: number;
  explorationWeight?: number;
  now?: () => number;
}

const DEFAULT_WEIGHTS = {
  noveltyWeight: 0.25,
  uncertaintyWeight: 0.25,
  predictionErrorWeight: 0.2,
  knowledgeGapWeight: 0.15,
  explorationWeight: 0.15,
};

const MAX_HISTORY = 1000;

export class MotivationSystem {
  private readonly weights: Required<MotivationSystemOptions>;
  private readonly now: () => number;
  private history: MotivationSnapshot[] = [];

  constructor(options: MotivationSystemOptions = {}) {
    this.weights = {
      noveltyWeight: options.noveltyWeight ?? DEFAULT_WEIGHTS.noveltyWeight,
      uncertaintyWeight: options.uncertaintyWeight ?? DEFAULT_WEIGHTS.uncertaintyWeight,
      predictionErrorWeight: options.predictionErrorWeight ?? DEFAULT_WEIGHTS.predictionErrorWeight,
      knowledgeGapWeight: options.knowledgeGapWeight ?? DEFAULT_WEIGHTS.knowledgeGapWeight,
      explorationWeight: options.explorationWeight ?? DEFAULT_WEIGHTS.explorationWeight,
      now: options.now ?? Date.now,
    };
    this.now = this.weights.now;
  }

  evaluate(
    episode: Episode,
    pattern: StoredPattern | null,
    concept: Concept | null,
    semanticKnowledge: SemanticKnowledge[],
    predictionResult: PredictionResult | null,
    learningObservation: LearningObservation | null,
  ): MotivationSignals {
    const timestamp = this.now();

    const novelty = this.computeNovelty(episode, pattern);
    const predictionUncertainty = this.computePredictionUncertainty(predictionResult, pattern);
    const predictionError = this.computePredictionError(learningObservation);
    const knowledgeGap = this.computeKnowledgeGap(pattern, concept, semanticKnowledge);
    const explorationOpportunity = this.computeExplorationOpportunity(pattern, concept, semanticKnowledge);

    const signals: MotivationSignals = {
      novelty: this.clamp(novelty),
      predictionUncertainty: this.clamp(predictionUncertainty),
      predictionError: this.clamp(predictionError),
      knowledgeGap: this.clamp(knowledgeGap),
      explorationOpportunity: this.clamp(explorationOpportunity),
      timestamp,
    };

    const snapshot: MotivationSnapshot = {
      signals,
      patternId: episode.patternId,
      conceptId: concept?.id ?? null,
      sourceEpisodeId: episode.id,
    };

    this.history.push(snapshot);
    if (this.history.length > MAX_HISTORY) {
      this.history = this.history.slice(-MAX_HISTORY);
    }

    return signals;
  }

  private computeNovelty(episode: Episode, pattern: StoredPattern | null): number {
    if (!pattern) {
      return 1.0;
    }

    if (episode.attention) {
      return episode.attention.novelty;
    }

    if (pattern.encounters <= 1) {
      return 0.9;
    }

    const familiarity = pattern.familiarity ?? 0;
    return 1 - familiarity;
  }

  private computePredictionUncertainty(
    predictionResult: PredictionResult | null,
    pattern: StoredPattern | null,
  ): number {
    if (!predictionResult || !predictionResult.predictionAvailable) {
      if (pattern && pattern.encounters > 5) {
        return 0.3;
      }
      return 0.7;
    }

    const prob = predictionResult.probabilityOfActual ?? 0;
    return 1 - prob;
  }

  private computePredictionError(learningObservation: LearningObservation | null): number {
    if (!learningObservation) {
      return 0;
    }

    if (learningObservation.predictionError === null) {
      return 0;
    }

    return learningObservation.predictionError;
  }

  private computeKnowledgeGap(
    pattern: StoredPattern | null,
    concept: Concept | null,
    semanticKnowledge: SemanticKnowledge[],
  ): number {
    if (!pattern) {
      return 0;
    }

    let gap = 0;
    let factors = 0;

    if (concept) {
      const memberCount = concept.memberPatternIds.length;
      if (memberCount <= 1) {
        gap += 0.5;
        factors++;
      } else if (memberCount <= 3) {
        gap += 0.3;
        factors++;
      }
    }

    const relatedKnowledge = semanticKnowledge.filter(
      (k) => k.subject === pattern.id || k.object === pattern.id,
    );

    if (relatedKnowledge.length === 0) {
      gap += 0.6;
      factors++;
    } else {
      const candidateCount = relatedKnowledge.filter((k) => k.status === "candidate").length;
      const disputedCount = relatedKnowledge.filter((k) => k.status === "disputed").length;
      const totalCount = relatedKnowledge.length;

      if (totalCount > 0) {
        gap += (candidateCount * 0.4 + disputedCount * 0.6) / totalCount;
        factors++;
      }
    }

    return factors > 0 ? gap / factors : 0;
  }

  private computeExplorationOpportunity(
    pattern: StoredPattern | null,
    concept: Concept | null,
    semanticKnowledge: SemanticKnowledge[],
  ): number {
    if (!pattern) {
      return 0;
    }

    let opportunity = 0;
    let factors = 0;

    if (pattern.encounters >= 3 && pattern.encounters <= 10) {
      opportunity += 0.4;
      factors++;
    } else if (pattern.encounters > 10) {
      opportunity += 0.1;
      factors++;
    }

    if (concept) {
      const conceptEncounters = concept.encounterCount;
      if (conceptEncounters > 0 && conceptEncounters <= 20) {
        opportunity += 0.3;
        factors++;
      }
    }

    const relatedKnowledge = semanticKnowledge.filter(
      (k) => k.subject === pattern.id || k.object === pattern.id,
    );

    const supportedCount = relatedKnowledge.filter((k) => k.status === "supported").length;
    if (supportedCount > 0 && relatedKnowledge.length > 0) {
      const supportedRatio = supportedCount / relatedKnowledge.length;
      if (supportedRatio < 0.5) {
        opportunity += 0.3;
        factors++;
      }
    }

    return factors > 0 ? opportunity / factors : 0;
  }

  private clamp(value: number): number {
    return Math.max(0, Math.min(1, value));
  }

  getPriority(signals: MotivationSignals): number {
    const { novelty, predictionUncertainty, predictionError, knowledgeGap, explorationOpportunity } = signals;
    const { noveltyWeight, uncertaintyWeight, predictionErrorWeight, knowledgeGapWeight, explorationWeight } = this.weights;

    const weightedSum =
      novelty * noveltyWeight +
      predictionUncertainty * uncertaintyWeight +
      predictionError * predictionErrorWeight +
      knowledgeGap * knowledgeGapWeight +
      explorationOpportunity * explorationWeight;

    const totalWeight =
      noveltyWeight +
      uncertaintyWeight +
      predictionErrorWeight +
      knowledgeGapWeight +
      explorationWeight;

    return totalWeight > 0 ? this.clamp(weightedSum / totalWeight) : 0;
  }

  getRecentSnapshots(limit = 10): MotivationSnapshot[] {
    return this.history.slice(-limit).reverse();
  }

  getHistory(): readonly MotivationSnapshot[] {
    return [...this.history];
  }

  clearHistory(): void {
    this.history = [];
  }
}