import { randomUUID } from "node:crypto";

import type { Observation } from "../../core/types.js";
import {
  PatternStore,
  type StoredPattern
} from "../../memory/PatternStore.js";

export interface AttentionResult {
  patternId: string;
  matchStatus: "new" | "matched";
  isNewPattern: boolean;
  encounters: number;
  novelty: number;
  familiarity: number;
  attention: number;
  distance: number;
  threshold: number;
}

interface AttentionOptions {
  similarityThreshold?: number;
  learningRate?: number;
  recoveryHalfLifeMs?: number;
  store?: PatternStore;
  now?: () => number;
  learningRateProvider?: () => number;
}

export class AttentionSystem {
  private patterns: StoredPattern[];

  private readonly similarityThreshold: number;
  private readonly learningRate: number;
  private readonly recoveryHalfLifeMs: number;
  private readonly store?: PatternStore;
  private readonly now: () => number;

  private readonly learningRateProvider?: () => number;

  constructor(options: AttentionOptions = {}) {
    this.similarityThreshold = options.similarityThreshold ?? 0.15;
    this.learningRate = options.learningRate ?? 0.25;
    this.recoveryHalfLifeMs =
      options.recoveryHalfLifeMs ?? 60 * 60 * 1000;

    this.store = options.store;
    this.now = options.now ?? Date.now;
    this.learningRateProvider = options.learningRateProvider;

    if (this.similarityThreshold <= 0) {
      throw new Error("Similarity threshold must be positive.");
    }

    if (this.learningRate <= 0 || this.learningRate > 1) {
      throw new Error("Learning rate must be in the range (0, 1].");
    }

    if (this.recoveryHalfLifeMs <= 0) {
      throw new Error("Recovery half-life must be positive.");
    }

    this.patterns = this.store?.loadAll() ?? [];
  }

  process(observation: Observation): AttentionResult {
    const features = observation.features;

    if (
      features.length === 0 ||
      features.some(value => !Number.isFinite(value))
    ) {
      throw new Error("Observation must contain valid numeric features.");
    }

    const candidates = this.patterns
      .filter(
        pattern =>
          pattern.modality === observation.modality &&
          pattern.centroid.length === features.length
      )
      .map(pattern => ({
        pattern,
        distance: this.distance(features, pattern.centroid)
      }))
      .sort((a, b) => a.distance - b.distance);

    const nearest = candidates[0];

    // No existing pattern is sufficiently similar.
    if (
      !nearest ||
      nearest.distance > this.similarityThreshold
    ) {
      return this.createPattern(observation, nearest?.distance ?? 0);
    }

    const { pattern, distance } = nearest;
    const currentTime = this.now();

    // Familiarity recovers during periods without exposure.
    const elapsed = Math.max(0, currentTime - pattern.lastSeenAt);

    const decayFactor = Math.pow(
      0.5,
      elapsed / this.recoveryHalfLifeMs
    );

    const decayedFamiliarity =
      pattern.familiarity * decayFactor;

    const effectiveLearningRate = this.getEffectiveLearningRate();

    // A new encounter reinforces familiarity.
    pattern.familiarity =
      decayedFamiliarity +
      effectiveLearningRate * (1 - decayedFamiliarity);

    pattern.encounters++;

    // Move the prototype towards the new observation.
    pattern.centroid = pattern.centroid.map(
      (oldValue, index) =>
        oldValue +
        (features[index] - oldValue) / pattern.encounters
    );

    pattern.lastSeenAt = currentTime;

    this.store?.save(pattern);

    return {
      patternId: pattern.id,
      matchStatus: "matched",
      isNewPattern: false,
      encounters: pattern.encounters,
      novelty: Math.min(1, distance / this.similarityThreshold),
      familiarity: pattern.familiarity,
      attention: 1 - pattern.familiarity,
      distance,
      threshold: this.similarityThreshold
    };
  }

  private createPattern(
    observation: Observation,
    nearestDistance: number
  ): AttentionResult {
    const pattern: StoredPattern = {
      id: randomUUID(),
      modality: observation.modality,
      centroid: [...observation.features],
      encounters: 1,
      familiarity: 0,
      lastSeenAt: this.now()
    };

    this.patterns.push(pattern);
    this.store?.save(pattern);

    return {
      patternId: pattern.id,
      matchStatus: "new",
      isNewPattern: true,
      encounters: 1,
      novelty: 1,
      familiarity: 0,
      attention: 1,
      distance: nearestDistance,
      threshold: this.similarityThreshold
    };
  }

  private distance(a: number[], b: number[]): number {
    const squaredDifferences = a.map(
      (value, index) => (value - b[index]) ** 2
    );

    return Math.sqrt(
      squaredDifferences.reduce((sum, value) => sum + value, 0) /
      squaredDifferences.length
    );
  }

  private getEffectiveLearningRate(): number {
    const candidate = this.learningRateProvider
      ? this.learningRateProvider()
      : this.learningRate;

    if (!Number.isFinite(candidate) || candidate <= 0 || candidate > 1) {
      throw new Error("Learning rate provider returned an invalid value.");
    }

    return candidate;
  }

  getPatternCount(): number {
    return this.patterns.length;
  }
}