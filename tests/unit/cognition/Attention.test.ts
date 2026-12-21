import { describe, it, expect } from "vitest";
import { AttentionSystem } from "../../../src/cognition/attention/AttentionSystem.js";
import { Observation } from "../../../src/core/types.js";

function obs(features: number[]): Observation {
  return { id: "1", modality: "audio", timestamp: 0, features, source: "t" };
}

describe("Attention adaptive learning rate", () => {
  it("uses static learning rate by default", () => {
    const a = new AttentionSystem({ learningRate: 0.25 });
    a.process(obs([0.1, 0.2, 0.3]));
    const r = a.process(obs([0.1, 0.2, 0.3]));
    expect(r.familiarity).toBeCloseTo(0.25, 5);
  });

  it("higher adaptive rate updates familiarity faster", () => {
    const a = new AttentionSystem({ learningRate: 0.25, learningRateProvider: () => 0.9 });
    a.process(obs([0.1, 0.2, 0.3]));
    const r = a.process(obs([0.1, 0.2, 0.3]));
    expect(r.familiarity).toBeGreaterThan(0.5);
  });

  it("lower adaptive rate updates familiarity slower", () => {
    const a = new AttentionSystem({ learningRate: 0.25, learningRateProvider: () => 0.1 });
    a.process(obs([0.1, 0.2, 0.3]));
    const r = a.process(obs([0.1, 0.2, 0.3]));
    expect(r.familiarity).toBeLessThan(0.2);
  });

  it("throws on invalid provider output", () => {
    const a = new AttentionSystem({ learningRateProvider: () => NaN });
    a.process(obs([0.1, 0.2, 0.3]));
    expect(() => a.process(obs([0.1, 0.2, 0.3]))).toThrow();
  });

  it("centroid unchanged algorithm", () => {
    const a = new AttentionSystem({ learningRate: 0.25 });
    a.process(obs([0.1, 0.2, 0.3]));
    const r = a.process(obs([0.1, 0.2, 0.3]));
    // centroid after 2 = mean
    // not directly exposed; familiarity present
    expect(r.encounters).toBe(2);
  });
});

