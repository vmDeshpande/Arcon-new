import { describe, it, expect } from "vitest";
import { AttentionSystem } from "../../../src/cognition/attention/AttentionSystem.js";

describe("Arcon pattern generalization", () => {
  it("should recognize a slightly varied observation", () => {
    const attention = new AttentionSystem();

    const first = attention.process({
      id: "1",
      modality: "audio",
      timestamp: Date.now(),
      features: [0.10, 0.20, 0.30],
      source: "test"
    });

    const variation = attention.process({
      id: "2",
      modality: "audio",
      timestamp: Date.now(),
      features: [0.12, 0.21, 0.29],
      source: "test"
    });

    expect(first.isNewPattern).toBe(true);
    expect(variation.isNewPattern).toBe(false);
    expect(variation.patternId).toBe(first.patternId);
    expect(variation.encounters).toBe(2);
  });

  it("should create a new pattern for a sufficiently different observation", () => {
    const attention = new AttentionSystem();

    attention.process({
      id: "1",
      modality: "audio",
      timestamp: Date.now(),
      features: [0.10, 0.20, 0.30],
      source: "test"
    });

    const different = attention.process({
      id: "2",
      modality: "audio",
      timestamp: Date.now(),
      features: [0.30, 0.40, 0.50],
      source: "test"
    });

    expect(different.isNewPattern).toBe(true);
    expect(attention.getPatternCount()).toBe(2);
  });

  it("should respect the similarity threshold", () => {
    const attention = new AttentionSystem({
      similarityThreshold: 0.15
    });

    attention.process({
      id: "1",
      modality: "audio",
      timestamp: Date.now(),
      features: [0.10, 0.20, 0.30],
      source: "test"
    });

    // Each dimension differs by 0.16.
    // RMS distance = 0.16, which exceeds 0.15.
    const outsideBoundary = attention.process({
      id: "2",
      modality: "audio",
      timestamp: Date.now(),
      features: [0.26, 0.36, 0.46],
      source: "test"
    });

    expect(outsideBoundary.isNewPattern).toBe(true);
    expect(outsideBoundary.distance).toBeGreaterThan(0.15);
  });

  it("should not compare different sensory modalities", () => {
    const attention = new AttentionSystem();

    attention.process({
      id: "1",
      modality: "audio",
      timestamp: Date.now(),
      features: [0.1, 0.2, 0.3],
      source: "test"
    });

    const visual = attention.process({
      id: "2",
      modality: "vision",
      timestamp: Date.now(),
      features: [0.1, 0.2, 0.3],
      source: "test"
    });

    expect(visual.isNewPattern).toBe(true);
    expect(attention.getPatternCount()).toBe(2);
  });

  it("should not compare different feature dimensions", () => {
    const attention = new AttentionSystem();

    attention.process({
      id: "1",
      modality: "audio",
      timestamp: Date.now(),
      features: [0.1, 0.2, 0.3],
      source: "test"
    });

    const differentDimensions = attention.process({
      id: "2",
      modality: "audio",
      timestamp: Date.now(),
      features: [0.1, 0.2],
      source: "test"
    });

    expect(differentDimensions.isNewPattern).toBe(true);
    expect(attention.getPatternCount()).toBe(2);
  });
});

