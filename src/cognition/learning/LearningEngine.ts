import { randomUUID } from "node:crypto";

import { PatternStore, type StoredPredictionError } from "../../memory/PatternStore.js";

export type ExperienceClassification = "novel" | "predictable" | "sequence_error" | "unpredicted";

export interface LearningObservation {
  actualPatternId: string;
  previousPatternId: string | null;
  previousPatternId2: string | null;
  predictionError: number | null;
  isNewPattern: boolean;
  timestamp?: number;
}

export interface LearningEngineOptions {
  store?: PatternStore;
  baseLearningRate?: number;
  maxLearningRate?: number;
  errorThreshold?: number;
  historyLimit?: number;
  decayFactor?: number;
  now?: () => number;
}

export class LearningEngine {
  private readonly store?: PatternStore;
  private readonly baseLearningRate: number;
  private readonly maxLearningRate: number;
  private readonly errorThreshold: number;
  private readonly historyLimit: number;
  private readonly decayFactor: number;
  private readonly now: () => number;

  private history: StoredPredictionError[] = [];
  private emaError = 0;

  constructor(options: LearningEngineOptions = {}) {
    this.store = options.store;
    this.baseLearningRate = options.baseLearningRate ?? 0.25;
    this.maxLearningRate = options.maxLearningRate ?? 0.9;
    this.errorThreshold = options.errorThreshold ?? 0.5;
    this.historyLimit = options.historyLimit ?? 100;
    this.decayFactor = options.decayFactor ?? 0.9;
    this.now = options.now ?? Date.now;

    if (this.baseLearningRate <= 0 || this.baseLearningRate > 1 || !Number.isFinite(this.baseLearningRate)) {
      throw new Error("Base learning rate must be in (0, 1].");
    }
    if (this.maxLearningRate < this.baseLearningRate || this.maxLearningRate > 1 || !Number.isFinite(this.maxLearningRate)) {
      throw new Error("Max learning rate must be >= base and <= 1.");
    }
    if (!Number.isFinite(this.errorThreshold) || this.errorThreshold < 0 || this.errorThreshold > 1) {
      throw new Error("Error threshold must be finite in [0, 1].");
    }
    if (!Number.isFinite(this.decayFactor) || this.decayFactor <= 0 || this.decayFactor >= 1) {
      throw new Error("Decay factor must be in (0, 1).");
    }
    if (!Number.isInteger(this.historyLimit) || this.historyLimit <= 0) {
      throw new Error("History limit must be a positive integer.");
    }

    const saved = this.store?.loadPredictionErrors(this.historyLimit) ?? [];
    this.history = saved;
    // Reconstruct EMA from persisted history.
    for (const record of this.history) {
      const valid =
        record.classification === "predictable" ||
        record.classification === "sequence_error";
      if (!valid) continue;
      this.emaError = this.emaError * this.decayFactor + record.predictionError * (1 - this.decayFactor);
    }
  }

  process(observation: LearningObservation): {
    classification: ExperienceClassification;
    learningRate: number;
    historySize: number;
  } {
    const timestamp = observation.timestamp ?? this.now();

    let classification: ExperienceClassification;
    if (observation.isNewPattern) {
      classification = "novel";
    } else if (observation.predictionError === null) {
      classification = "unpredicted";
    } else {
      const err = observation.predictionError;
      classification = err > this.errorThreshold ? "sequence_error" : "predictable";
    }

    const isValidSequenceError =
      classification === "predictable" || classification === "sequence_error";

    const errorValue = isValidSequenceError ? (observation.predictionError ?? 0) : 0;

    const record: StoredPredictionError = {
      id: randomUUID(),
      timestamp,
      actualPatternId: observation.actualPatternId,
      previousPatternId: observation.previousPatternId,
      previousPatternId2: observation.previousPatternId2,
      predictionError: observation.predictionError ?? 0,
      classification,
    };

    this.history.push(record);
    if (this.history.length > this.historyLimit) {
      this.history = this.history.slice(this.history.length - this.historyLimit);
    }

    this.store?.recordPredictionError(record);
    this.store?.trimPredictionErrors(this.historyLimit);

    if (isValidSequenceError) {
      this.emaError =
        this.emaError * this.decayFactor + errorValue * (1 - this.decayFactor);
    }

    const learningRate =
      this.baseLearningRate +
      (this.maxLearningRate - this.baseLearningRate) * this.emaError;

    const clamped = Math.min(this.maxLearningRate, Math.max(this.baseLearningRate, learningRate));

    return {
      classification,
      learningRate: clamped,
      historySize: this.history.length,
    };
  }

  getLearningRate(): number {
    const rate =
      this.baseLearningRate +
      (this.maxLearningRate - this.baseLearningRate) * this.emaError;
    return Math.min(this.maxLearningRate, Math.max(this.baseLearningRate, rate));
  }

  getHistory(): StoredPredictionError[] {
    return [...this.history];
  }

  getHistorySize(): number {
    return this.history.length;
  }
}
