import type { Goal, CompletionCriteria, GoalStatus } from "./GoalSystem.js";
import type { Episode } from "../../memory/EpisodicMemory.js";
import type { SemanticKnowledge } from "../../memory/SemanticMemory.js";
import type { PredictionResult } from "../prediction/PredictionSystem.js";
import type { LearningObservation } from "../learning/LearningEngine.js";
import type { Concept } from "../concept-formation/ConceptFormation.js";

export interface EvaluationResult {
  goalId: string;
  updated: boolean;
  progressChanged: boolean;
  completed: boolean;
  newProgress: number;
  newCurrentValue: number;
  evidenceAdded: string[];
  knowledgeAdded: string[];
  reason: string;
}

export interface GoalEvaluatorOptions {
  now?: () => number;
}

export class GoalEvaluator {
  private readonly now: () => number;

  constructor(options: GoalEvaluatorOptions = {}) {
    this.now = options.now ?? Date.now;
  }

  evaluate(
    goal: Goal,
    episode: Episode,
    predictionResult: PredictionResult | null,
    learningObservation: LearningObservation | null,
    semanticKnowledge: SemanticKnowledge[],
    concepts: Concept[],
  ): EvaluationResult {
    if (goal.status !== "active" && goal.status !== "paused") {
      return {
        goalId: goal.id,
        updated: false,
        progressChanged: false,
        completed: false,
        newProgress: goal.progress,
        newCurrentValue: goal.completionCriteria.currentValue,
        evidenceAdded: [],
        knowledgeAdded: [],
        reason: `Goal status is ${goal.status}, not evaluable`,
      };
    }

    // D4: a goal must never earn progress from the episode that created it.
    // The creation episode remains available as proposal evidence but does not
    // count toward completion criteria. This survives restart because
    // createdFromEpisodeId is persisted on the goal.
    if (goal.createdFromEpisodeId && episode.id === goal.createdFromEpisodeId) {
      return {
        goalId: goal.id,
        updated: false,
        progressChanged: false,
        completed: false,
        newProgress: goal.progress,
        newCurrentValue: goal.completionCriteria.currentValue,
        evidenceAdded: [],
        knowledgeAdded: [],
        reason: "Creation episode excluded from goal progress",
      };
    }

    if (!this.isEpisodeRelevant(goal, episode)) {
      return {
        goalId: goal.id,
        updated: false,
        progressChanged: false,
        completed: false,
        newProgress: goal.progress,
        newCurrentValue: goal.completionCriteria.currentValue,
        evidenceAdded: [],
        knowledgeAdded: [],
        reason: "Episode not relevant to goal target",
      };
    }

    const evidenceAdded: string[] = [];
    const knowledgeAdded: string[] = [];
    let progressChanged = false;
    let completed = false;
    let newProgress = goal.progress;
    let newCurrentValue = goal.completionCriteria.currentValue;

    switch (goal.completionCriteria.kind) {
      case "evidence_count":
        const evidenceResult = this.evaluateEvidenceCount(
          goal,
          episode,
          semanticKnowledge,
          concepts,
        );
        if (evidenceResult.added) {
          evidenceAdded.push(episode.id);
          knowledgeAdded.push(...evidenceResult.knowledgeIds);
          newCurrentValue = evidenceResult.currentCount;
          progressChanged = true;
        }
        break;

      case "observation_count":
        const obsResult = this.evaluateObservationCount(goal, episode);
        if (obsResult.added) {
          evidenceAdded.push(episode.id);
          newCurrentValue = obsResult.currentCount;
          progressChanged = true;
        }
        break;

      case "prediction_accuracy":
        const predResult = this.evaluatePredictionAccuracy(
          goal,
          episode,
          predictionResult,
          learningObservation,
        );
        if (predResult.added) {
          evidenceAdded.push(episode.id);
          newCurrentValue = predResult.currentAccuracy;
          progressChanged = true;
        }
        break;

      case "confidence_threshold":
        const confResult = this.evaluateConfidenceThreshold(
          goal,
          episode,
          semanticKnowledge,
        );
        if (confResult.added) {
          evidenceAdded.push(episode.id);
          newCurrentValue = confResult.currentConfidence;
          progressChanged = true;
        }
        break;

      case "custom":
        const customResult = this.evaluateCustom(goal, episode);
        if (customResult.added) {
          evidenceAdded.push(episode.id);
          newCurrentValue = customResult.currentValue;
          progressChanged = true;
        }
        break;
    }

    if (progressChanged) {
      const targetValue = goal.completionCriteria.targetValue;
      if (targetValue > 0) {
        newProgress = Math.min(1, newCurrentValue / targetValue);
      }

      if (newProgress >= 1 || newCurrentValue >= targetValue) {
        newProgress = 1;
        completed = true;
      }
    }

    return {
      goalId: goal.id,
      updated: progressChanged || evidenceAdded.length > 0,
      progressChanged,
      completed,
      newProgress,
      newCurrentValue,
      evidenceAdded,
      knowledgeAdded,
      reason: progressChanged
        ? `Progress updated: ${goal.progress.toFixed(2)} -> ${newProgress.toFixed(2)}`
        : "No progress change",
    };
  }

  private isEpisodeRelevant(goal: Goal, episode: Episode): boolean {
    const { relatedPatternIds, relatedConceptIds } = goal.completionCriteria;

    if (episode.patternId && relatedPatternIds.includes(episode.patternId)) {
      return true;
    }

    return false;
  }

  private evaluateEvidenceCount(
    goal: Goal,
    episode: Episode,
    semanticKnowledge: SemanticKnowledge[],
    concepts: Concept[],
  ): { added: boolean; currentCount: number; knowledgeIds: string[] } {
    if (!episode.patternId) {
      return { added: false, currentCount: goal.completionCriteria.currentValue, knowledgeIds: [] };
    }

    const relatedKnowledge = semanticKnowledge.filter(
      (k) =>
        (k.subject === episode.patternId || k.object === episode.patternId) &&
        goal.target.relatedPatternIds.includes(k.subject),
    );

    let currentCount = goal.completionCriteria.currentValue;
    const knowledgeIds: string[] = [];

    // D3: evidence_count measures distinct supported knowledge evidence, not
    // repeated evaluation of the same episode. Each knowledge entry contributes
    // at most once per goal, tracked by stable knowledge id across restarts.
    // Re-evaluating the same episode cannot inflate progress.
    const knownKnowledgeIds = goal.evidenceKnowledgeIds ?? [];
    for (const knowledge of relatedKnowledge) {
      if (knowledge.status !== "supported" || knowledge.evidenceCount < 2) {
        continue;
      }
      if (knownKnowledgeIds.includes(knowledge.id)) {
        continue;
      }
      currentCount++;
      knowledgeIds.push(knowledge.id);
    }

    return { added: knowledgeIds.length > 0, currentCount, knowledgeIds };
  }

  private evaluateObservationCount(
    goal: Goal,
    episode: Episode,
  ): { added: boolean; currentCount: number } {
    if (!episode.patternId || !goal.target.relatedPatternIds.includes(episode.patternId)) {
      return { added: false, currentCount: goal.completionCriteria.currentValue };
    }

    if (goal.evidenceEpisodeIds.includes(episode.id)) {
      return { added: false, currentCount: goal.completionCriteria.currentValue };
    }

    return {
      added: true,
      currentCount: goal.completionCriteria.currentValue + 1,
    };
  }

  private evaluatePredictionAccuracy(
    goal: Goal,
    episode: Episode,
    predictionResult: PredictionResult | null,
    learningObservation: LearningObservation | null,
  ): { added: boolean; currentAccuracy: number } {
    if (!episode.patternId || !goal.target.relatedPatternIds.includes(episode.patternId)) {
      return { added: false, currentAccuracy: goal.completionCriteria.currentValue };
    }

    if (!predictionResult || !predictionResult.predictionAvailable) {
      return { added: false, currentAccuracy: goal.completionCriteria.currentValue };
    }

    if (goal.evidenceEpisodeIds.includes(episode.id)) {
      return { added: false, currentAccuracy: goal.completionCriteria.currentValue };
    }

    const prob = predictionResult.probabilityOfActual ?? 0;
    const isAccurate = prob >= goal.completionCriteria.targetValue;

    return {
      added: true,
      currentAccuracy: isAccurate ? 1 : 0,
    };
  }

  private evaluateConfidenceThreshold(
    goal: Goal,
    episode: Episode,
    semanticKnowledge: SemanticKnowledge[],
  ): { added: boolean; currentConfidence: number } {
    if (!episode.patternId) {
      return { added: false, currentConfidence: goal.completionCriteria.currentValue };
    }

    const relatedKnowledge = semanticKnowledge.filter(
      (k) =>
        (k.subject === episode.patternId || k.object === episode.patternId) &&
        goal.target.relatedPatternIds.includes(k.subject),
    );

    if (relatedKnowledge.length === 0) {
      return { added: false, currentConfidence: goal.completionCriteria.currentValue };
    }

    let maxConfidence = 0;
    for (const knowledge of relatedKnowledge) {
      maxConfidence = Math.max(maxConfidence, knowledge.confidence);
    }

    const meetsThreshold = maxConfidence >= goal.completionCriteria.targetValue;
    const added = !goal.evidenceEpisodeIds.includes(episode.id);

    return {
      added,
      currentConfidence: maxConfidence,
    };
  }

  private evaluateCustom(
    goal: Goal,
    episode: Episode,
  ): { added: boolean; currentValue: number } {
    if (!episode.patternId || !goal.target.relatedPatternIds.includes(episode.patternId)) {
      return { added: false, currentValue: goal.completionCriteria.currentValue };
    }

    if (goal.evidenceEpisodeIds.includes(episode.id)) {
      return { added: false, currentValue: goal.completionCriteria.currentValue };
    }

    return {
      added: true,
      currentValue: goal.completionCriteria.currentValue + 1,
    };
  }
}