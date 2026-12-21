import { describe, expect, it } from "vitest";

import {
  DEFAULT_LANGUAGE_INTEGRATION_CONFIG,
  LANGUAGE_MODEL_CANDIDATES,
  LanguageModelCandidate,
  resolveLanguageIntegrationConfig,
  type LanguageIntegrationConfig,
} from "../../../src/llm/languageIntegration.js";

describe("language integration feature flag", () => {
  it("defaults to OFF with the base model", () => {
    expect(DEFAULT_LANGUAGE_INTEGRATION_CONFIG).toEqual({
      enabled: false,
      model: "base",
    });
  });

  it("exposes all four model candidates", () => {
    expect(LANGUAGE_MODEL_CANDIDATES).toEqual(["base", "v0.2", "v0.3", "v0.4"]);
  });

  it("resolves explicit enablement with a chosen candidate", () => {
    const config = resolveLanguageIntegrationConfig({
      enabled: true,
      model: "v0.2",
    });
    expect(config).toEqual({ enabled: true, model: "v0.2" });
  });

  it("merges partial config with defaults", () => {
    const config = resolveLanguageIntegrationConfig({ enabled: true });
    expect(config.enabled).toBe(true);
    expect(config.model).toBe("base");
  });

  it("treats missing config as disabled defaults", () => {
    expect(resolveLanguageIntegrationConfig(undefined)).toEqual(DEFAULT_LANGUAGE_INTEGRATION_CONFIG);
    expect(resolveLanguageIntegrationConfig(null)).toEqual(DEFAULT_LANGUAGE_INTEGRATION_CONFIG);
    expect(resolveLanguageIntegrationConfig({})).toEqual(DEFAULT_LANGUAGE_INTEGRATION_CONFIG);
  });

  it("fails safely on an invalid model candidate", () => {
    let error: Error | null = null;
    try {
      resolveLanguageIntegrationConfig({ enabled: true, model: "v0.9" as LanguageModelCandidate });
    } catch (err) {
      error = err instanceof Error ? err : new Error(String(err));
    }
    expect(error).not.toBeNull();
    if (error) expect(error.message).toContain("model");
  });

  it("fails safely on a non-boolean enabled flag", () => {
    let error: Error | null = null;
    try {
      resolveLanguageIntegrationConfig({ enabled: "yes" as unknown as boolean });
    } catch (err) {
      error = err instanceof Error ? err : new Error(String(err));
    }
    expect(error).not.toBeNull();
    if (error) expect(error.message).toContain("enabled");
  });

  it("returns a copy so callers cannot mutate the default", () => {
    const a = resolveLanguageIntegrationConfig({ enabled: true });
    const b = resolveLanguageIntegrationConfig();
    a.enabled = false;
    expect(resolveLanguageIntegrationConfig().enabled).toBe(false);
    expect(b.enabled).toBe(false);
  });

  it("every candidate remains configurable, none hardcoded as production-ready", () => {
    for (const candidate of ["base", "v0.2", "v0.3", "v0.4"] as const) {
      const config = resolveLanguageIntegrationConfig({ enabled: true, model: candidate });
      expect(config.model).toBe(candidate);
      expect(config.enabled).toBe(true);
    }
  });
});


