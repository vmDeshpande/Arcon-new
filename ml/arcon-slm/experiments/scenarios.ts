/**
 * Shared fixtures for the five fixed cognitive scenarios.
 * Used by scenario_probe.ts (deterministic expectations) and
 * run_shadow_scenarios.ts (model comparison). Feature vectors are raw
 * numeric observations; no semantics are assigned to dimensions.
 */
export interface ScenarioFixture {
  name: string;
  features: number[][];
  /** Why the deterministic pipeline should reach its expected state. */
  rationale: string;
}

export const VECTORS = {
  A: [0.1, 0.2, 0.3],
  B: [0.9, 0.8, 0.7],
  C: [0.2, 0.9, 0.1],
  X: [0.3, 0.3, 0.3],
  Z: [0.55, 0.55, 0.55],
} as const;

export const SCENARIOS: ScenarioFixture[] = [
  {
    name: "S1_familiar_prediction",
    features: [VECTORS.A, VECTORS.B, VECTORS.A, VECTORS.B, VECTORS.A, VECTORS.B],
    rationale: "A<->B transitions repeat; final B is predicted with pError 0.",
  },
  {
    name: "S2_unexpected_prediction_error",
    features: [VECTORS.A, VECTORS.B, VECTORS.A, VECTORS.B, VECTORS.A, VECTORS.C],
    rationale: "After A->B is established, C (a new pattern) follows A; final episode pError 1, novelty 1.",
  },
  {
    name: "S3_repeated_strengthening",
    features: [VECTORS.X, VECTORS.X, VECTORS.X, VECTORS.X, VECTORS.X],
    rationale: "Identical vector five times: one pattern, X followed_by X semantics gain support each time.",
  },
  {
    name: "S4_contradictory_evidence",
    features: [VECTORS.A, VECTORS.B, VECTORS.A, VECTORS.C, VECTORS.A, VECTORS.B, VECTORS.A, VECTORS.C],
    rationale: "A is followed by B twice and by C twice, producing competing supported semantic claims.",
  },
  {
    name: "S5_insufficient_evidence",
    features: [VECTORS.Z],
    rationale: "Single novel observation: no prediction, no semantic knowledge, one episode.",
  },
];
