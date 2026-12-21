import { describe, expect, it, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PersonaRepository } from "../../../src/persona/repository.js";
import { PersonaRetrievalService } from "../../../src/persona/retrieval.js";
import { PersonaContextCompiler } from "../../../src/persona/contextCompiler.js";
import { createMinimalArconCharacter } from "../../../src/persona/templates.js";
import type { EvidenceBundle, Episode } from "../../../src/cognition/reasoning/types.js";
import type { WorkspaceEntry } from "../../../src/memory/WorkingMemory.js";

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "arcon-persona-compiler-"));
}

function removeDir(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore
  }
}

function provenance(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    sourceId: "test-source",
    sourceType: "system",
    recordedAt: 1000,
    recordedBy: "test",
    verified: false,
    contentHash: null,
    sourcePath: null,
    ...overrides,
  };
}

function makeBundle(overrides: Record<string, unknown> = {}): EvidenceBundle {
  return {
    retrievalId: "retrieval_1",
    retrievedAt: 1000,
    goal: null,
    currentEpisode: null,
    episodes: [],
    semanticKnowledge: [],
    patterns: [],
    concepts: [],
    consolidatedMemories: [],
    workingMemoryEntries: [],
    references: [],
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
    ...overrides,
  };
}

describe("persona context compiler", () => {
  let dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs) removeDir(dir);
    dirs = [];
  });

  function createCompiler(now = 1000): PersonaContextCompiler {
    const dir = makeTempDir();
    dirs.push(dir);
    const repo = new PersonaRepository({ root: dir, now: () => now });
    repo.initialize();
    const retrieval = new PersonaRetrievalService({ repository: repo });
    return new PersonaContextCompiler({ retrieval, repository: repo, now: () => now });
  }

  it("loads stable identity from Arcon character", () => {
    const compiler = createCompiler();
    const context = compiler.compile({
      query: "who are you",
      includePersona: true,
      maxTokens: 1200,
    });
    expect(context.identity).not.toBeNull();
    if (context.identity) {
      expect(context.identity.identity).toBe("Arcon");
      expect(context.identity.purpose).toContain("Assist");
      expect(Array.isArray(context.identity.fundamentalPrinciples)).toBe(true);
      expect(Array.isArray(context.identity.nonNegotiableBoundaries)).toBe(true);
    }
  });

  it("loads current personality", () => {
    const compiler = createCompiler();
    const context = compiler.compile({
      query: "who are you",
      includePersona: true,
      maxTokens: 1200,
    });
    expect(context.personality).not.toBeNull();
    if (context.personality) {
      expect(context.personality.traits).toBeDefined();
      expect(context.personality.behavioralTendencies).toBeDefined();
      expect(context.personality.expressionProfile).toBeDefined();
      expect(context.personality.adaptive).not.toBeNull();
      if (context.personality.adaptive) {
        expect(typeof context.personality.adaptive.confidence).toBe("number");
        expect(typeof context.personality.adaptive.supportStatus).toBe("string");
      }
    }
  });

  it("retrieves relevant characters, lore, events, relationships", () => {
    const compiler = createCompiler();
    const context = compiler.compile({
      query: "arcon backstory",
      includePersona: true,
      maxTokens: 1200,
      personaLimit: 20,
    });
    expect(Array.isArray(context.characters)).toBe(true);
    expect(Array.isArray(context.lore)).toBe(true);
    expect(Array.isArray(context.events)).toBe(true);
    expect(Array.isArray(context.relationships)).toBe(true);
    expect(context.characters.length).toBeGreaterThanOrEqual(1);
    expect(context.characters.some((c) => c.id === "arcon")).toBe(true);
  });

  it("receives cognitive memory context", () => {
    const compiler = createCompiler();
    const context = compiler.compile({
      query: "test",
      includePersona: true,
      maxTokens: 1200,
      currentEpisode: {
        id: "ep_1",
        timestamp: 1000,
        source: "test",
        observationId: "obs_1",
        patternId: null,
      } as unknown as Episode,
      nativeEvidence: makeBundle({
        episodes: [{ id: "ep_1", timestamp: 1000, source: "test", patternId: null }],
        semanticKnowledge: [
          { id: "sk_1", subject: "test", predicate: "is", object: "example", status: "supported", confidence: 0.9, evidenceCount: 1 },
        ],
        workingMemoryEntries: [
          { id: "wm_1", type: "observation", source: "test", createdAt: 1000 },
        ],
        references: [{ source: "episodic", sourceId: "ep_1", retrievedAt: 1000 }],
      }),
      workingMemoryEntries: [{ id: "wm_1", type: "observation", source: "test", createdAt: 1000 }] as unknown as WorkspaceEntry[],
    });
    expect(context.nativeMemory).not.toBeNull();
    if (context.nativeMemory) {
      expect(context.nativeMemory.episodes.length).toBeGreaterThan(0);
      expect(context.nativeMemory.semanticKnowledge.length).toBeGreaterThan(0);
      expect(context.nativeMemory.workingMemoryEntries.length).toBeGreaterThan(0);
    }
  });

  it("preserves provenance for retrieved items", () => {
    const compiler = createCompiler();
    const context = compiler.compile({
      query: "arcon",
      includePersona: true,
      maxTokens: 1200,
    });
    expect(Array.isArray(context.provenance)).toBe(true);
    if (context.provenance.length > 0) {
      const entry = context.provenance[0];
      expect(entry.recordId).toBeDefined();
      expect(entry.sourceType).toBeDefined();
      expect(entry.sourceSystem).toBeDefined();
      expect(entry.trustLevel).toBe("untrusted");
      expect(Array.isArray(entry.evidenceRefs)).toBe(true);
    }
  });

  it("enforces context budget", () => {
    const compiler = createCompiler();
    const context = compiler.compile({
      query: "arcon",
      includePersona: true,
      maxTokens: 256, // very small budget
    });
    expect(context.truncation.budget).toBe(256);
    expect(typeof context.truncation.usedApproxTokens).toBe("number");
    expect(typeof context.truncation.omittedCount).toBe("number");
    expect(Array.isArray(context.truncation.omittedItems)).toBe(true);
  });

  it("marks truncation as explicit when items are omitted", () => {
    const compiler = createCompiler();
    const context = compiler.compile({
      query: "arcon",
      includePersona: true,
      maxTokens: 256,
    });
    if (context.truncation.omittedCount > 0) {
      expect(context.truncation.explicit).toBe(true);
    }
  });

  it("distinguishes stable identity trust level from retrieved data trust level", () => {
    const compiler = createCompiler();
    const context = compiler.compile({
      query: "arcon",
      includePersona: true,
      maxTokens: 1200,
    });
    expect(context.trust.stableIdentityTrustLevel).toBe("structured_persona_file");
    expect(context.trust.retrievedDataTrustLevel).toBe("untrusted");
    expect(typeof context.trust.promptInjectionWarning).toBe("string");
    expect(context.trust.promptInjectionWarning.length).toBeGreaterThan(0);
  });

  it("produces a usable context with all required fields", () => {
    const compiler = createCompiler();
    const context = compiler.compile({
      query: "who are you",
      task: "converse",
      includePersona: true,
      maxTokens: 1200,
    });
    expect(context.schemaVersion).toBe(1);
    expect(typeof context.compiledAt).toBe("number");
    expect(typeof context.query).toBe("string");
    expect(context.task).toBe("converse");
    expect(context.turnObservationId).toBeNull();
    expect(Array.isArray(context.limitations)).toBe(true);
  });

  it("degrades gracefully when repository is unavailable", () => {
    const retrieval = new PersonaRetrievalService({ repository: null });
    const compiler = new PersonaContextCompiler({ retrieval, repository: null });
    const context = compiler.compile({
      query: "test",
      includePersona: true,
      maxTokens: 1200,
    });
    expect(context.identity).toBeNull();
    expect(context.personality).toBeNull();
    expect(context.characters).toEqual([]);
    expect(context.limitations.some((l) => l.includes("persona_repository_unavailable"))).toBe(true);
  });
});


