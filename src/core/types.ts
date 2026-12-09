export type SensoryModality = "audio" | "vision" | "other";

export interface Observation {
  id: string;
  modality: SensoryModality;
  timestamp: number;

  // Numeric features extracted from the input.
  // These are observations, not semantic meanings.
  features: number[];

  source: string;
}

export interface CognitiveEvent<T = unknown> {
  id: string;
  type: string;
  timestamp: number;
  payload: T;
}