// Language integration configuration and feature flag.
//
// M17 Phase 1 establishes the conversational interface boundary without
// connecting model-generated proposals to authoritative cognitive operations.
// This module owns the single language-integration switch and the model
// candidate selection. It is deliberately independent of Arcon: constructing
// Arcon never touches this config, so the deterministic cognitive runtime is
// unaffected whether language integration is on or off.
//
// Configuration conventions mirror the existing codebase
// (e.g. InternalIntentionConfig / PendingDecisionConfig): a typed config
// interface, a DEFAULT_* constant, a resolving function that merges caller
// overrides with defaults and validates bounds, throwing a descriptive error
// on invalid input. Invalid config is resolved at the LanguageInterface
// boundary, where it degrades safely to disabled instead of breaking Arcon.

export type LanguageModelCandidate = "base" | "v0.2" | "v0.3" | "v0.4";

export const LANGUAGE_MODEL_CANDIDATES: readonly LanguageModelCandidate[] = [
  "base",
  "v0.2",
  "v0.3",
  "v0.4",
];

export interface LanguageIntegrationConfig {
  enabled: boolean;
  model: LanguageModelCandidate;
}

export const DEFAULT_LANGUAGE_INTEGRATION_CONFIG: LanguageIntegrationConfig = {
  enabled: false,
  model: "base",
};

export interface LanguageIntegrationConfigLimits {
  readonly model: ReadonlySet<LanguageModelCandidate>;
}

export const LANGUAGE_MODEL_CANDIDATE_SET: ReadonlySet<LanguageModelCandidate> = new Set(
  LANGUAGE_MODEL_CANDIDATES,
);

/** Resolve caller-supplied overrides against defaults and validate. Throws on invalid input. */
export function resolveLanguageIntegrationConfig(
  input?: Partial<LanguageIntegrationConfig> | null,
): LanguageIntegrationConfig {
  const merged: LanguageIntegrationConfig = {
    ...DEFAULT_LANGUAGE_INTEGRATION_CONFIG,
    ...(input ?? {}),
  };

  if (typeof merged.enabled !== "boolean") {
    throw new Error(
      `Language integration config 'enabled' must be a boolean; received ${String(merged.enabled)}.`,
    );
  }
  if (!LANGUAGE_MODEL_CANDIDATE_SET.has(merged.model)) {
    throw new Error(
      `Language integration config 'model' must be one of ${LANGUAGE_MODEL_CANDIDATES.join(
        ", ",
      )}; received ${String(merged.model)}.`,
    );
  }

  return { enabled: merged.enabled, model: merged.model };
}
