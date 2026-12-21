import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { EvidenceRetriever } from "../../../src/cognition/reasoning/EvidenceRetriever.js";
import { EpisodicMemory, type Episode } from "../../../src/memory/EpisodicMemory.js";
import { SemanticMemory } from "../../../src/memory/SemanticMemory.js";
import { PatternStore } from "../../../src/memory/PatternStore.js";
import { ConceptFormation } from "../../../src/cognition/concept-formation/ConceptFormation.js";
import { MemoryConsolidation } from "../../../src/memory/MemoryConsolidation.js";
import { WorkingMemory } from "../../../src/memory/WorkingMemory.js";
import { GoalSystem } from "../../../src/cognition/goals/GoalSystem.js";

function removeWithRetry(directory: string): void {
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      rmSync(directory, { recursive: true, force: true });
      return;
    } catch {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  try {
    rmSync(directory, { recursive: true, force: true });
  } catch {}
}

interface World {
  dir: string;
  dbPath: string;
  episodic: EpisodicMemory;
  semantic: SemanticMemory;
  patterns: PatternStore;
  concepts: ConceptFormation;
  consolidated: MemoryConsolidation;
  workingMemory: WorkingMemory;
  goals: GoalSystem;
  retriever: EvidenceRetriever;
  episodeA: Episode;
  episodeB: Episode;
}

function recordEpisode(world: World, id: string, patternId: string, timestamp: number): Episode {
  return world.episodic.record({
    observation: { id: `obs-${id}`, modality: "vision", features: [0.1, 0.2], timestamp, source: "test" },
    patternId,
    attention: null,
    prediction: null,
    learning: null,
    source: "test",
    metadata: { episodeKey: id },
  });
}

function makeWorld(): World {
  const dir = mkdtempSync(join(tmpdir(), "arcon-m14a-retriever-"));
  const dbPath = join(dir, "test.db");
  const patterns = new PatternStore(dbPath);
  patterns.save({ id: "pA", modality: "vision", centroid: [0, 0, 0], encounters: 3, familiarity: 0.5, lastSeenAt: 100 });
  patterns.save({ id: "pB", modality: "vision", centroid: [0.05, 0.05, 0.05], encounters: 2, familiarity: 0.4, lastSeenAt: 200 });
  patterns.save({ id: "pC", modality: "vision", centroid: [2, 2, 2], encounters: 1, familiarity: 0.1, lastSeenAt: 300 });
  patterns.save({ id: "pAudio", modality: "audio", centroid: [0, 0, 0], encounters: 1, familiarity: 0.1, lastSeenAt: 400 });

  const concepts = new ConceptFormation({ similarityThreshold: 0.25 });
  concepts.process("pA", "vision", [0, 0, 0], 3);
  concepts.process("pB", "vision", [0.05, 0.05, 0.05], 2);
  concepts.process("pC", "vision", [2, 2, 2], 1);

  const episodic = new EpisodicMemory({ databasePath: dbPath });
  const semantic = new SemanticMemory({ databasePath: dbPath });
  const consolidated = new MemoryConsolidation({ databasePath: dbPath });
  const workingMemory = new WorkingMemory({ maxEntries: 100 });
  const goals = new GoalSystem({ databasePath: dbPath });

  const world = {
    dir, dbPath, episodic, semantic, patterns, concepts, consolidated, workingMemory, goals,
    retriever: null as unknown as EvidenceRetriever,
    episodeA: null as unknown as Episode,
    episodeB: null as unknown as Episode,
  } as World;

  world.episodeA = recordEpisode(world, "epA1", "pA", 1000);
  recordEpisode(world, "epA2", "pA", 2000);
  world.episodeB = recordEpisode(world, "epB1", "pB", 1500);

  semantic.addCandidateEvidence({ subject: "pA", predicate: "followed_by", object: "pB", source: "test", episodeId: world.episodeA.id, evidence: "supporting" });
  semantic.addCandidateEvidence({ subject: "pA", predicate: "followed_by", object: "pB", source: "test", episodeId: world.episodeB.id, evidence: "supporting" });
  semantic.addCandidateEvidence({ subject: "pB", predicate: "followed_by", object: "pC", source: "test", episodeId: world.episodeB.id, evidence: "supporting" });

  consolidated.upsert({
    type: "pattern_sequence",
    subjectPatternId: "pA",
    predicate: "followed_by",
    objectPatternId: "pB",
    episodeCount: 2,
    firstObservedAt: 1000,
    lastObservedAt: 1500,
    successorPatternId: "pB",
    successorCount: 2,
    sourceEpisodeIds: [world.episodeA.id, world.episodeB.id],
    timeRangeStart: 1000,
    timeRangeEnd: 1500,
    evidenceCount: 2,
  });

  workingMemory.add({ type: "observation", content: { v: 1 }, source: "test", sourceObservationId: "obs-epA1", patternIds: ["pA"] });
  workingMemory.add({ type: "observation", content: { v: 2 }, source: "test", sourceObservationId: "unrelated", patternIds: ["pZZZ"] });

  world.retriever = new EvidenceRetriever(
    {
      episodicMemory: episodic,
      semanticMemory: semantic,
      patternStore: patterns,
      conceptFormation: concepts,
      memoryConsolidation: consolidated,
      workingMemory,
      goalSystem: goals,
    },
    { now: () => 9999 },
  );
  return world;
}

describe("EvidenceRetriever", () => {
  let world: World;

  beforeEach(() => {
    world = makeWorld();
  });

  afterEach(() => {
    if (!world) return;
    try { world.goals.close(); } catch {}
    try { world.consolidated.close(); } catch {}
    try { world.semantic.close(); } catch {}
    try { world.episodic.close(); } catch {}
    try { world.patterns.close(); } catch {}
    removeWithRetry(world.dir);
  });

  it("retrieves relevant evidence from each available source for a goal", () => {
    const goal = world.goals.createUserGoal(
      "investigate pA",
      { kind: "pattern", id: "pA", relatedPatternIds: ["pA"], relatedConceptIds: [] },
      "investigate_pattern",
      0.9,
    );

    const bundle = world.retriever.retrieve({ goalId: goal.id, currentEpisode: world.episodeA });

    expect(bundle.goal?.id).toBe(goal.id);
    expect(bundle.currentEpisode?.id).toBe(world.episodeA.id);
    // Related episodes: other pA episodes plus concept-member pB episode.
    const episodeIds = bundle.episodes.map((e) => e.id);
    expect(episodeIds).toContain(world.episodeB.id);
    expect(episodeIds).not.toContain(world.episodeA.id);
    expect(bundle.semanticKnowledge.some((k) => k.subject === "pA" && k.object === "pB")).toBe(true);
    expect(bundle.patterns.map((p) => p.id)).toContain("pA");
    expect(bundle.patterns.map((p) => p.id)).toContain("pB");
    expect(bundle.concepts.length).toBeGreaterThan(0);
    expect(bundle.concepts[0]!.memberPatternIds).toContain("pA");
    expect(bundle.consolidatedMemories.some((m) => m.subjectPatternId === "pA")).toBe(true);
    expect(bundle.workingMemoryEntries.length).toBe(1);
    expect(bundle.retrievedAt).toBe(9999);
  });

  it("records provenance for every retrieved item", () => {
    const bundle = world.retriever.retrieve({ patternIds: ["pA"], currentEpisode: world.episodeA });

    const sources = new Set(bundle.references.map((r) => r.source));
    for (const source of ["episodic", "semantic", "pattern", "concept", "consolidated", "working_memory"] as const) {
      expect(sources.has(source)).toBe(true);
    }
    for (const ref of bundle.references) {
      expect(ref.retrievedAt).toBe(bundle.retrievedAt);
      expect(ref.sourceId.length).toBeGreaterThan(0);
    }
    const statusBySource = new Map(bundle.sourceStatus.map((s) => [s.source, s.status]));
    expect(statusBySource.get("episodic")).toBe("ok");
    expect(statusBySource.get("semantic")).toBe("ok");
    expect(statusBySource.get("pattern")).toBe("ok");
    expect(statusBySource.get("concept")).toBe("ok");
    expect(statusBySource.get("consolidated")).toBe("ok");
    expect(statusBySource.get("working_memory")).toBe("ok");
  });

  it("reports a missing goal without fabricating one", () => {
    const bundle = world.retriever.retrieve({ goalId: "goal-does-not-exist", patternIds: ["pA"] });
    expect(bundle.goal).toBeNull();
    expect(bundle.limitations.join(" ")).toContain("Goal not found");
    expect(bundle.sourceStatus.find((s) => s.source === "goal")?.status).toBe("not_found");
    expect(bundle.patterns.length).toBeGreaterThan(0);
  });

  it("reports a missing current episode", () => {
    const bundle = world.retriever.retrieve({ episodeId: "episode-does-not-exist", patternIds: ["pA"] });
    expect(bundle.currentEpisode).toBeNull();
    expect(bundle.limitations.join(" ")).toContain("Episode not found");
  });

  it("handles missing sources without crashing", () => {
    const bare = new EvidenceRetriever({}, { now: () => 1 });
    const bundle = bare.retrieve({ patternIds: ["pA"] });
    expect(bundle.episodes).toEqual([]);
    expect(bundle.semanticKnowledge).toEqual([]);
    expect(bundle.patterns).toEqual([]);
    const unavailable = bundle.sourceStatus.filter((s) => s.status === "unavailable");
    expect(unavailable.length).toBeGreaterThanOrEqual(5);
  });

  it("enforces configured maximum limits and rejects invalid limits", () => {
    for (let i = 0; i < 25; i++) {
      recordEpisode(world, `bulk${i}`, "pA", 3000 + i);
    }
    const limited = world.retriever.retrieve({ patternIds: ["pA"], limits: { maxEpisodes: 5 } });
    expect(limited.episodes.length).toBe(5);

    const zeroed = world.retriever.retrieve({ patternIds: ["pA"], limits: { maxEpisodes: 0, maxPatterns: 0 } });
    expect(zeroed.episodes).toEqual([]);
    expect(zeroed.patterns).toEqual([]);

    expect(() => world.retriever.retrieve({ patternIds: ["pA"], limits: { maxEpisodes: -1 } })).toThrow(/maxEpisodes/);
    expect(() => world.retriever.retrieve({ patternIds: ["pA"], limits: { maxEpisodes: 1.5 } })).toThrow(/maxEpisodes/);
    expect(() => world.retriever.retrieve({ patternIds: [""] })).toThrow(/patternIds/);
  });

  it("deduplicates repeated references", () => {
    const goal = world.goals.createUserGoal(
      "dup goal",
      { kind: "pattern", id: "pA", relatedPatternIds: ["pA"], relatedConceptIds: [] },
      "investigate_pattern",
      0.9,
    );
    const bundle = world.retriever.retrieve({
      goalId: goal.id,
      patternIds: ["pA", "pA"],
      currentEpisode: world.episodeA,
    });
    const keys = bundle.references.map((r) => `${r.source}:${r.sourceId}`);
    expect(new Set(keys).size).toBe(keys.length);
    const episodeIds = bundle.episodes.map((e) => e.id);
    expect(new Set(episodeIds).size).toBe(episodeIds.length);
  });

  it("is deterministic for the same request and state", () => {
    const first = world.retriever.retrieve({ patternIds: ["pA", "pB"] });
    const second = world.retriever.retrieve({ patternIds: ["pB", "pA"] });
    expect(second.episodes.map((e) => e.id)).toEqual(first.episodes.map((e) => e.id));
    expect(second.semanticKnowledge.map((k) => k.id)).toEqual(first.semanticKnowledge.map((k) => k.id));
    expect(second.patterns.map((p) => p.id)).toEqual(first.patterns.map((p) => p.id));
    expect(second.references).toEqual(first.references);
  });

  it("isolates a failing source and logs it with context", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const original = world.episodic.getByPatternId.bind(world.episodic);
    world.episodic.getByPatternId = (() => {
      throw new Error("episodic boom");
    }) as typeof world.episodic.getByPatternId;

    try {
      const bundle = world.retriever.retrieve({ patternIds: ["pA"] });
      expect(bundle.episodes).toEqual([]);
      expect(bundle.patterns.length).toBeGreaterThan(0);
      expect(bundle.sourceStatus.find((s) => s.source === "episodic")).toMatchObject({
        status: "error",
        message: "episodic boom",
      });
      expect(errorSpy.mock.calls.flat().join(" ")).toContain("episodic");
    } finally {
      world.episodic.getByPatternId = original;
      errorSpy.mockRestore();
    }
  });

  it("retrieves explicit working memory entries even when unrelated by pattern", () => {
    const unrelated = world.workingMemory.getAll().find((e) => e.sourceObservationId === "unrelated")!;
    const bundle = world.retriever.retrieve({ workingMemoryEntryIds: [unrelated.id] });
    expect(bundle.workingMemoryEntries.map((e) => e.id)).toContain(unrelated.id);
  });

  it("does not query pattern-scoped sources without seeds", () => {
    const bundle = world.retriever.retrieve({});
    expect(bundle.episodes).toEqual([]);
    expect(bundle.consolidatedMemories).toEqual([]);
    expect(bundle.limitations.join(" ")).toContain("No pattern seeds");
  });

  it("validates retrieveForGoal input", () => {
    expect(() => world.retriever.retrieveForGoal(null as unknown as never)).toThrow(/goal/);
  });

  // H1 regression: goalId-only mode must seed from the resolved goal target.
  it("Test A: retrieve by goalId only seeds from the resolved goal target", () => {
    const goal = world.goals.createUserGoal(
      "goal-id only goal",
      { kind: "pattern", id: "pA", relatedPatternIds: ["pA"], relatedConceptIds: [] },
      "investigate_pattern",
      0.9,
    );

    const bundle = world.retriever.retrieve({ goalId: goal.id });

    expect(bundle.goal?.id).toBe(goal.id);
    expect(bundle.currentEpisode).toBeNull();
    expect(bundle.patterns.map((p) => p.id)).toContain("pA");
    expect(bundle.patterns.map((p) => p.id)).toContain("pB");
    expect(bundle.episodes.map((e) => e.id)).toContain(world.episodeA.id);
    expect(bundle.episodes.map((e) => e.id)).toContain(world.episodeB.id);
    expect(bundle.semanticKnowledge.some((k) => k.subject === "pA")).toBe(true);
    expect(bundle.concepts.length).toBeGreaterThan(0);
    expect(bundle.consolidatedMemories.some((m) => m.subjectPatternId === "pA")).toBe(true);
    expect(bundle.limitations.join(" ")).not.toContain("No pattern seeds");
    // Provenance resolves: every pattern/episode/semantic item has a reference.
    const keys = new Set(bundle.references.map((r) => `${r.source}:${r.sourceId}`));
    for (const p of bundle.patterns) expect(keys.has(`pattern:${p.id}`)).toBe(true);
    for (const e of bundle.episodes) expect(keys.has(`episodic:${e.id}`)).toBe(true);
    for (const k of bundle.semanticKnowledge) expect(keys.has(`semantic:${k.id}`)).toBe(true);
    expect(keys.has(`goal:${goal.id}`)).toBe(true);
  });

  // H1 regression: episodeId-only mode must seed from the resolved episode.
  it("Test B: retrieve by episodeId only seeds from the resolved episode pattern", () => {
    const bundle = world.retriever.retrieve({ episodeId: world.episodeA.id });

    expect(bundle.currentEpisode?.id).toBe(world.episodeA.id);
    expect(bundle.patterns.map((p) => p.id)).toContain("pA");
    expect(bundle.episodes.map((e) => e.id)).not.toContain(world.episodeA.id);
    expect(bundle.episodes.length).toBeGreaterThan(0);
    expect(bundle.semanticKnowledge.some((k) => k.subject === "pA")).toBe(true);
    expect(bundle.limitations.join(" ")).not.toContain("No pattern seeds");
    const keys = new Set(bundle.references.map((r) => `${r.source}:${r.sourceId}`));
    expect(keys.has(`episodic:${world.episodeA.id}`)).toBe(true);
    expect(keys.has("pattern:pA")).toBe(true);
  });

  // H1 regression: missing IDs produce accurate statuses; healthy sources work.
  it("Test C: missing goal and episode IDs report accurate statuses and healthy sources still retrieve", () => {
    const bundle = world.retriever.retrieve({
      goalId: "goal-missing-test-c",
      episodeId: "episode-missing-test-c",
      patternIds: ["pA"],
    });

    expect(bundle.goal).toBeNull();
    expect(bundle.currentEpisode).toBeNull();
    expect(bundle.sourceStatus.find((s) => s.source === "goal")).toMatchObject({ status: "not_found" });
    expect(bundle.sourceStatus.find((s) => s.source === "episodic")).toMatchObject({ status: "not_found" });
    expect(bundle.limitations.join(" ")).toContain("Goal not found");
    expect(bundle.limitations.join(" ")).toContain("Episode not found");
    expect(bundle.patterns.map((p) => p.id)).toContain("pA");
    expect(bundle.episodes.length).toBeGreaterThan(0);
  });

  // L4 regression: goal evidence ids are fetched before subject queries.
  it("prioritizes explicit goal evidence knowledge over subject queries under the limit", () => {
    const goalEvidence = world.semantic.addCandidateEvidence({
      subject: "pZZZ",
      predicate: "followed_by",
      object: "pYYY",
      source: "test",
      episodeId: world.episodeA.id,
      evidence: "supporting",
    });
    const fakeGoal = {
      id: "goal-l4",
      target: { kind: "pattern", id: "pA", relatedPatternIds: ["pA"], relatedConceptIds: [] },
      evidenceKnowledgeIds: [goalEvidence.id],
    } as unknown as Parameters<EvidenceRetriever["retrieveForGoal"]>[0];

    const bundle = world.retriever.retrieve({ goal: fakeGoal, limits: { maxSemanticKnowledge: 1 } });

    expect(bundle.semanticKnowledge.length).toBe(1);
    expect(bundle.semanticKnowledge[0]!.id).toBe(goalEvidence.id);
    expect(bundle.limitations.join(" ")).toContain("truncated");
  });

  // L5 regression: episode lookup failure is an episodic error, not a silent ok.
  it("records episodic error status when the current-episode lookup throws", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const originalGet = world.episodic.get.bind(world.episodic);
    world.episodic.get = (() => {
      throw new Error("episode lookup boom");
    }) as typeof world.episodic.get;

    try {
      const bundle = world.retriever.retrieve({ episodeId: world.episodeA.id, patternIds: ["pA"] });
      expect(bundle.currentEpisode).toBeNull();
      const episodicStatus = bundle.sourceStatus.find((s) => s.source === "episodic");
      expect(episodicStatus?.status).toBe("error");
      expect(episodicStatus?.message).toContain("episode lookup boom");
      // Related-episode retrieval from healthy getByPatternId still works.
      expect(bundle.episodes.length).toBeGreaterThan(0);
    } finally {
      world.episodic.get = originalGet;
      errorSpy.mockRestore();
    }
  });

  // L5 regression: one pattern's expansion failure does not block other patterns.
  it("isolates concept expansion failures per pattern and records a limitation", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const originalForPattern = world.concepts.getConceptForPattern.bind(world.concepts);
    let thrown = false;
    world.concepts.getConceptForPattern = ((patternId: string) => {
      if (patternId === "pA" && !thrown) {
        thrown = true;
        throw new Error("expansion boom for pA");
      }
      return originalForPattern(patternId);
    }) as typeof world.concepts.getConceptForPattern;

    try {
      const bundle = world.retriever.retrieve({ patternIds: ["pA", "pC"] });
      expect(bundle.limitations.join(" ")).toContain("Concept expansion failed for pattern(s): pA");
      // pC expansion succeeded (its concept members were still considered)
      // and explicitly seeded patterns were retrieved regardless.
      expect(bundle.patterns.map((p) => p.id)).toContain("pC");
      expect(errorSpy.mock.calls.flat().join(" ")).toContain("concept expansion failed for pattern pA");
    } finally {
      world.concepts.getConceptForPattern = originalForPattern;
      errorSpy.mockRestore();
    }
  });

  // L6 regression: invalid ID lists are rejected as invalid input everywhere.
  it("rejects invalid IDs across all ID-list fields and scalar ID fields", () => {
    expect(() => world.retriever.retrieve({ patternIds: [""] })).toThrow(/patternIds/);
    expect(() => world.retriever.retrieve({ conceptIds: [""] })).toThrow(/conceptIds/);
    expect(() => world.retriever.retrieve({ workingMemoryEntryIds: [""] })).toThrow(/workingMemoryEntryIds/);
    expect(() => world.retriever.retrieve({ workingMemoryEntryIds: [42 as unknown as string] })).toThrow(/workingMemoryEntryIds/);
    expect(() => world.retriever.retrieve({ goalId: "" })).toThrow(/goalId/);
    expect(() => world.retriever.retrieve({ episodeId: 42 as unknown as string })).toThrow(/episodeId/);
  });
});


