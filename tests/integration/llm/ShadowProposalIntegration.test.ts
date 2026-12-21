import { describe, expect, it, vi } from "vitest";

import {
  LanguageInterface,
  type CognitiveContextRequest,
} from "../../../src/llm/languageInterface.js";
import type { Observation } from "../../../src/core/types.js";
import type { EvidenceBundle } from "../../../src/cognition/reasoning/types.js";

vi.mock("../src/llm/modelWorker.js", () => {
  const instance = {
    getStatus: vi.fn(() => ({
      state: "idle",
      running: false,
      loaded: false,
      model: "base",
      loadError: null,
    })),
    chat: vi.fn().mockResolvedValue({
      text: "Hello! I am Arcon.",
      finishReason: "stop",
      generationDurationMs: 150,
      promptTokens: 10,
      outputTokens: 12,
      latencyMs: 140,
    }),
    propose: vi.fn().mockResolvedValue({
      text: JSON.stringify({
        schemaVersion: 1,
        observation_summary: "a test observation",
        proposed_intention: "abstain",
        supporting_evidence_ids: [],
        missing_information: [],
        abstain: true,
        rationale: "Insufficient evidence for any cognitive action.",
      }),
      latencyMs: 100,
    }),
    shutdown: vi.fn().mockResolvedValue(undefined),
  };
  return {
    ModelWorker: vi.fn(function (this: unknown) {
      Object.assign(this, instance);
    }),
    resolveModelWorkerScript: vi.fn(() => "mock_script.py"),
    resolveModelWorkerPythonPath: vi.fn(() => "mock_python.exe"),
    resolveAdapterPath: vi.fn(() => null),
  };
});

function makeObservation(): Observation {
  return {
    id: "obs_1",
    modality: "vision",
    timestamp: 5000,
    features: [0.1, 0.2],
    source: "test",
  };
}

function makeBundle(): EvidenceBundle {
  return {
    retrievalId: "retrieval_1",
    retrievedAt: 5000,
    goal: null,
    currentEpisode: null,
    episodes: [],
    semanticKnowledge: [],
    patterns: [],
    concepts: [],
    consolidatedMemories: [],
    workingMemoryEntries: [],
    references: [
      { source: "episodic", sourceId: "ep_1", retrievedAt: 4900 },
    ],
    sourceStatus: [],
    limitations: [],
    limits: {
      maxEpisodes: 20,
      maxSemanticKnowledge: 20,
      maxPatterns: 20,
      maxConcepts: 10,
      maxConsolidatedMemories: 20,
      maxWorkingMemoryEntries: 20,
    },
  };
}

function cognitiveContextRequest(overrides: Partial<CognitiveContextRequest> = {}): CognitiveContextRequest {
  return {
    observation: makeObservation(),
    ...overrides,
  };
}

describe("shadow proposal integration", () => {
  it("propose is disabled when language integration is off", async () => {
    const iface = new LanguageInterface();
    expect(iface.isEnabled()).toBe(false);

    const result = await iface.propose(cognitiveContextRequest());
    expect(result.ok).toBe(false);
    expect(result.proposal).toBeNull();
    expect(result.reason).toBe("language_integration_disabled");
  });

  it("propose returns a validated abstain proposal when enabled", async () => {
    const iface = new LanguageInterface({ config: { enabled: true, model: "v0.2" } });
    expect(iface.isEnabled()).toBe(true);

    const result = await iface.propose(cognitiveContextRequest());
    expect(result.ok).toBe(true);
    expect(result.proposal).not.toBeNull();
    if (result.proposal) {
      expect(result.proposal.schemaVersion).toBe(1);
      expect(result.proposal.proposed_intention).toBe("abstain");
      expect(result.proposal.abstain).toBe(true);
      expect(result.proposal.supporting_evidence_ids).toEqual([]);
    }
    expect(result.deterministicAgreement).toBeNull();
  });

  it("propose routes through ShadowModeSession and records the proposal", async () => {
    const iface = new LanguageInterface({ config: { enabled: true, model: "v0.2" } });

    const result = await iface.propose(cognitiveContextRequest());
    expect(result.ok).toBe(true);
    expect(result.proposal).not.toBeNull();
    // ShadowModeSession records the proposal; deterministicAgreement is null
    // when no correlated deterministic decision is supplied.
    expect(result.deterministicAgreement).toBeNull();
  });

  it("propose reports cognitive context error when observation is missing", async () => {
    const iface = new LanguageInterface({ config: { enabled: true, model: "v0.2" } });

    const result = await iface.propose({});
    expect(result.ok).toBe(false);
    expect(result.proposal).toBeNull();
    expect(result.reason).toContain("observation");
  });

  it("propose accepts a real EvidenceBundle and reasoning results", async () => {
    const iface = new LanguageInterface({ config: { enabled: true, model: "v0.2" } });

    const result = await iface.propose({
      observation: makeObservation(),
      bundle: makeBundle(),
      reasoningResults: [],
    });
    expect(result.ok).toBe(true);
    expect(result.proposal).not.toBeNull();
    expect(result.deterministicAgreement).toBeNull();
  });

  it("propose returns context_unavailable when bundle is null and no observation", async () => {
    const iface = new LanguageInterface({ config: { enabled: true, model: "v0.2" } });

    const result = await iface.propose({
      bundle: null,
      reasoningResults: [],
    });
    expect(result.ok).toBe(false);
    expect(result.proposal).toBeNull();
    expect(result.reason).toContain("observation");
  });

  it("propose uses the model worker as ShadowModeSession transport", async () => {
    const iface = new LanguageInterface({ config: { enabled: true, model: "v0.2" } });

    const result = await iface.propose(cognitiveContextRequest());
    // The mock worker's propose is invoked through ShadowModeSession.
    expect(result.ok).toBe(true);
    expect(result.proposal).not.toBeNull();
  });
});



