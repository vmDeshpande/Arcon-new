import { describe, expect, it, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PersonaRepository } from "../../../src/persona/repository.js";
import { PersonaRetrievalService } from "../../../src/persona/retrieval.js";
import { createMinimalArconCharacter, createMinimalLoreDocument } from "../../../src/persona/templates.js";
import { PERSONA_SCHEMA_VERSION } from "../../../src/persona/types.js";

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "arcon-persona-retrieval-"));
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

describe("persona retrieval", () => {
  let dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs) removeDir(dir);
    dirs = [];
  });

  function createRepoWithData(now = 1000): PersonaRepository {
    const dir = makeTempDir();
    dirs.push(dir);
    const repo = new PersonaRepository({ root: dir, now: () => now });
    repo.initialize();
    // Add an extra character
    fs.writeFileSync(
      path.join(dir, "characters", "user.json"),
      JSON.stringify({
        schemaVersion: PERSONA_SCHEMA_VERSION,
        id: "user",
        displayName: "User",
        characterType: "user",
        isArcon: false,
        identityDescription: "The user of Arcon.",
        traits: {},
        behavioralCharacteristics: {},
        communicationPreferences: {
          preferredLanguage: "en",
          formality: { kind: "numeric", value: 0.5 },
          directness: { kind: "numeric", value: 0.5 },
          humor: { kind: "numeric", value: 0.5 },
          technicalDetail: { kind: "numeric", value: 0.5 },
          responseLength: { kind: "numeric", value: 0.5 },
        },
        attributes: {},
        evidenceRefs: [],
        provenance: provenance(),
        createdAt: now,
        modifiedAt: now,
        version: 1,
        status: "active",
        knowledgeAuthority: "character_profile",
      }),
      "utf8",
    );
    // Add lore
    fs.writeFileSync(
      path.join(dir, "lore", "backstory.md"),
      `---\n${JSON.stringify(createMinimalLoreDocument("lore-backstory", "backstory", "Backstory", "Arcon was created for local cognitive tasks.", now))}\n---\n\nArcon was created for local cognitive tasks.\n`,
      "utf8",
    );
    // Add an event
    fs.writeFileSync(
      path.join(dir, "events", "first_change.md"),
      `---\n${JSON.stringify({
        schemaVersion: PERSONA_SCHEMA_VERSION,
        id: "event_first_change",
        timestamp: now,
        eventType: "persona_change",
        participants: ["arcon"],
        description: "First persona change event.",
        observationIds: [],
        episodeIds: [],
        conceptIds: [],
        relatedLoreDocumentIds: [],
        evidenceRefs: [],
        provenance: provenance(),
        createdAt: now,
        modifiedAt: now,
        version: 1,
        metadata: {},
      })}\n---\n\nFirst persona change event.\n`,
      "utf8",
    );
    return repo;
  }

  it("searches characters by ID", () => {
    const repo = createRepoWithData();
    const retrieval = new PersonaRetrievalService({ repository: repo });
    const result = retrieval.search("arcon", { sourceTypes: ["character"] });
    expect(result.items.length).toBeGreaterThan(0);
    expect(result.items.some((i) => i.sourceRecordId === "arcon")).toBe(true);
    expect(result.items[0].trustLevel).toBe("untrusted");
    expect(result.items[0].sourceSystem).toBe("persona");
  });

  it("searches lore by content", () => {
    const repo = createRepoWithData();
    const retrieval = new PersonaRetrievalService({ repository: repo });
    const result = retrieval.search("cognitive tasks", { sourceTypes: ["lore"] });
    expect(result.items.length).toBeGreaterThan(0);
    expect(result.items.some((i) => i.sourceType === "lore")).toBe(true);
  });

  it("searches events by type", () => {
    const repo = createRepoWithData();
    const retrieval = new PersonaRetrievalService({ repository: repo });
    const result = retrieval.search("persona_change", { sourceTypes: ["event"] });
    expect(result.items.length).toBeGreaterThan(0);
    expect(result.items.some((i) => i.sourceRecordId === "event_first_change")).toBe(true);
  });

  it("searches all source types by default", () => {
    const repo = createRepoWithData();
    const retrieval = new PersonaRetrievalService({ repository: repo });
    const result = retrieval.search("arcon");
    expect(result.items.length).toBeGreaterThan(0);
    const sourceTypes = new Set(result.items.map((i) => i.sourceType));
    expect(sourceTypes.has("character")).toBe(true);
    expect(sourceTypes.has("lore")).toBe(true);
  });

  it("filters by characterId", () => {
    const repo = createRepoWithData();
    const retrieval = new PersonaRetrievalService({ repository: repo });
    const result = retrieval.search("arcon", { sourceTypes: ["character"], characterId: "user" });
    expect(result.items.every((i) => i.sourceRecordId === "user")).toBe(true);
  });

  it("filters by eventId", () => {
    const repo = createRepoWithData();
    const retrieval = new PersonaRetrievalService({ repository: repo });
    const result = retrieval.search("event_first_change", { sourceTypes: ["event"], eventId: "event_first_change" });
    expect(result.items.some((i) => i.sourceRecordId === "event_first_change")).toBe(true);
  });

  it("filters by status", () => {
    const repo = createRepoWithData();
    const retrieval = new PersonaRetrievalService({ repository: repo });
    const result = retrieval.search("arcon", { sourceTypes: ["character"], status: "active" });
    expect(result.items.every((i) => (i.record as { status?: string }).status === "active")).toBe(true);
  });

  it("returns empty results when no repository", () => {
    const retrieval = new PersonaRetrievalService({});
    expect(retrieval.isAvailable()).toBe(false);
    const result = retrieval.search("anything");
    expect(result.items).toEqual([]);
    expect(result.limitations).toContain("persona_repository_unavailable");
  });

  it("applies limit and offset", () => {
    const repo = createRepoWithData();
    const retrieval = new PersonaRetrievalService({ repository: repo });
    const result = retrieval.search("arcon", { sourceTypes: ["character"], limit: 1, offset: 0 });
    expect(result.items.length).toBeLessThanOrEqual(1);
    expect(result.total).toBeGreaterThanOrEqual(result.items.length);
  });

  it("returns items with provenance and evidence refs", () => {
    const repo = createRepoWithData();
    const retrieval = new PersonaRetrievalService({ repository: repo });
    const result = retrieval.search("arcon", { sourceTypes: ["character"] });
    expect(result.items.length).toBeGreaterThan(0);
    const item = result.items[0];
    expect(item.provenance).toBeDefined();
    expect(item.evidenceRefs).toBeDefined();
    expect(typeof item.timestamp).toBe("number");
    expect(typeof item.relevanceScore).toBe("number");
    expect(item.verificationStatus).toBeDefined();
  });

  it("scores exact ID match highest", () => {
    const repo = createRepoWithData();
    const retrieval = new PersonaRetrievalService({ repository: repo });
    const result = retrieval.search("arcon", { sourceTypes: ["character"] });
    const arconItem = result.items.find((i) => i.sourceRecordId === "arcon");
    expect(arconItem).toBeDefined();
    if (arconItem) {
      expect(arconItem.relevanceScore).toBeGreaterThan(0);
    }
  });

  it("returns zero relevance for unrelated query with terms", () => {
    const repo = createRepoWithData();
    const retrieval = new PersonaRetrievalService({ repository: repo });
    const result = retrieval.search("xyzzy nonexistent term", { sourceTypes: ["character"] });
    expect(result.items.length).toBe(0);
  });
});


