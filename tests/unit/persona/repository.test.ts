import { describe, expect, it, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PersonaRepository } from "../../../src/persona/repository.js";
import { createMinimalArconCharacter, createMinimalLoreDocument } from "../../../src/persona/templates.js";
import { PERSONA_SCHEMA_VERSION } from "../../../src/persona/types.js";
import { validateArconCharacter } from "../../../src/persona/validation.js";

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "arcon-persona-test-"));
}

function removeDir(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore
  }
}

describe("persona repository", () => {
  let dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs) removeDir(dir);
    dirs = [];
  });

  function createRepo(now = 1000): PersonaRepository {
    const dir = makeTempDir();
    dirs.push(dir);
    return new PersonaRepository({ root: dir, now: () => now });
  }

  it("initializes a persona data root with directories and seed files", () => {
    const repo = createRepo();
    expect(repo.isInitialized()).toBe(false);
    const manifest = repo.initialize();
    expect(repo.isInitialized()).toBe(true);
    expect(manifest.recordCounts.characters).toBe(1);
    expect(manifest.recordCounts.lore).toBe(2);
    expect(fs.existsSync(path.join(repo.root, "characters", "arcon.json"))).toBe(true);
  });

  it("loads the Arcon character after initialization", () => {
    const repo = createRepo();
    repo.initialize();
    const result = repo.loadCharacter("arcon");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.id).toBe("arcon");
      expect(result.value.isArcon).toBe(true);
      expect(result.value.characterType).toBe("arcon");
    }
  });

  it("loads Arcon personality", () => {
    const repo = createRepo();
    repo.initialize();
    const result = repo.loadArconPersonality();
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.schemaVersion).toBe(PERSONA_SCHEMA_VERSION);
      expect(result.value.foundationalIdentity.identity).toBe("Arcon");
    }
  });

  it("lists characters", () => {
    const repo = createRepo();
    repo.initialize();
    const listing = repo.listCharacters();
    expect(listing.ok).toBe(true);
    if (listing.ok) {
      expect(listing.items.length).toBeGreaterThanOrEqual(1);
      expect(listing.items.some((c) => c.id === "arcon")).toBe(true);
    }
  });

  it("validates all persona data", () => {
    const repo = createRepo();
    repo.initialize();
    const result = repo.validatePersonaData();
    expect(result.ok).toBe(true);
    expect(result.valid).toBeGreaterThan(0);
  });

  it("loads lore documents", () => {
    const repo = createRepo();
    repo.initialize();
    const listing = repo.listLore();
    expect(listing.ok).toBe(true);
    if (listing.ok) {
      expect(listing.items.length).toBeGreaterThanOrEqual(2);
    }
  });

  it("loads events", () => {
    const repo = createRepo();
    repo.initialize();
    const listing = repo.listEvents();
    expect(listing.ok).toBe(true);
    expect(listing.items.length).toBe(0);
  });

  it("loads relationships", () => {
    const repo = createRepo();
    repo.initialize();
    const result = repo.loadRelationships();
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.relationships).toEqual([]);
    }
  });

  it("loads a character by ID", () => {
    const repo = createRepo();
    repo.initialize();
    const result = repo.getRecord("character", "arcon");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect((result.value as { id: string }).id).toBe("arcon");
    }
  });

  it("returns error for missing character", () => {
    const repo = createRepo();
    repo.initialize();
    const result = repo.loadCharacter("nonexistent");
    expect(result.ok).toBe(false);
    expect(result.value).toBeNull();
  });

  it("gets current version of a record", () => {
    const repo = createRepo();
    repo.initialize();
    const version = repo.getCurrentVersion("character", "arcon");
    expect(version.ok).toBe(true);
    if (version.ok) {
      expect(version.version).toBe(1);
    }
  });

  it("gets change history (empty initially)", () => {
    const repo = createRepo();
    repo.initialize();
    const history = repo.getChangeHistory();
    expect(history.ok).toBe(true);
    expect(history.entries).toEqual([]);
  });

  it("rejects malformed JSON character files gracefully", () => {
    const repo = createRepo();
    repo.initialize();
    const charDir = path.join(repo.root, "characters");
    fs.writeFileSync(path.join(charDir, "bad.json"), "{ not valid json", "utf8");
    const result = repo.loadCharacter("arcon");
    expect(result.ok).toBe(true);
    const listing = repo.listCharacters();
    expect(listing.rejected.length).toBeGreaterThan(0);
  });

  it("rejects malformed JSON files in validation", () => {
    const repo = createRepo();
    repo.initialize();
    const charDir = path.join(repo.root, "characters");
    fs.writeFileSync(path.join(charDir, "bad.json"), "{ not valid json", "utf8");
    const result = repo.validatePersonaData();
    expect(result.ok).toBe(false);
    expect(result.rejected.length).toBeGreaterThan(0);
  });

  it("apply change updates character field with version bump", () => {
    const repo = createRepo();
    repo.initialize();
    const before = repo.loadCharacter("arcon");
    expect(before.ok).toBe(true);

    const result = repo.updateCharacterField({
      changeId: "chg_1",
      proposalId: "prop_1",
      recordType: "character",
      recordId: "arcon",
      operation: "update_character_field",
      field: "attributes.locale",
      expectedVersion: 1,
      previousValue: "en",
      proposedValue: "fr",
      reason: "Test change.",
      supportingEvidenceRefs: [],
      relatedEventIds: [],
      approver: "human",
      approvalId: "appr_1",
      changedAt: 2000,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.record!.version).toBe(2);
      const after = repo.loadCharacter("arcon");
      expect(after.ok).toBe(true);
      if (after.ok) {
        expect((after.value as { attributes: Record<string, unknown> }).attributes.locale).toBe("fr");
      }
    }
  });

  it("rejects stale version change", () => {
    const repo = createRepo();
    repo.initialize();
    const result = repo.updateCharacterField({
      changeId: "chg_2",
      proposalId: "prop_2",
      recordType: "character",
      recordId: "arcon",
      operation: "update_character_field",
      field: "attributes.locale",
      expectedVersion: 99,
      previousValue: "en",
      proposedValue: "fr",
      reason: "Test change.",
      supportingEvidenceRefs: [],
      relatedEventIds: [],
      approver: "human",
      approvalId: "appr_2",
      changedAt: 2000,
    });
    expect(result.ok).toBe(false);
    expect(result.error).toContain("Stale change");
  });

  it("rejects protected character field", () => {
    const repo = createRepo();
    repo.initialize();
    const result = repo.updateCharacterField({
      changeId: "chg_3",
      proposalId: "prop_3",
      recordType: "character",
      recordId: "arcon",
      operation: "update_character_field",
      field: "isArcon",
      expectedVersion: 1,
      previousValue: true,
      proposedValue: false,
      reason: "Test change.",
      supportingEvidenceRefs: [],
      relatedEventIds: [],
      approver: "human",
      approvalId: "appr_3",
      changedAt: 2000,
    });
    expect(result.ok).toBe(false);
    expect(result.error).toContain("Protected");
  });

  it("rejects mismatched previous value", () => {
    const repo = createRepo();
    repo.initialize();
    const result = repo.updateCharacterField({
      changeId: "chg_4",
      proposalId: "prop_4",
      recordType: "character",
      recordId: "arcon",
      operation: "update_character_field",
      field: "attributes.locale",
      expectedVersion: 1,
      previousValue: "de",
      proposedValue: "fr",
      reason: "Test change.",
      supportingEvidenceRefs: [],
      relatedEventIds: [],
      approver: "human",
      approvalId: "appr_4",
      changedAt: 2000,
    });
    expect(result.ok).toBe(false);
    expect(result.error).toContain("previous value");
  });

  it("rolls back a change", () => {
    const repo = createRepo();
    repo.initialize();
    const applyResult = repo.updateCharacterField({
      changeId: "chg_5",
      proposalId: "prop_5",
      recordType: "character",
      recordId: "arcon",
      operation: "update_character_field",
      field: "attributes.locale",
      expectedVersion: 1,
      previousValue: "en",
      proposedValue: "fr",
      reason: "Test change.",
      supportingEvidenceRefs: [],
      relatedEventIds: [],
      approver: "human",
      approvalId: "appr_5",
      changedAt: 2000,
    });
    expect(applyResult.ok).toBe(true);

    const rollbackResult = repo.rollbackChange({
      changeId: "rlb_1",
      recordType: "character",
      recordId: "arcon",
      approver: "human",
      approvalId: "appr_5",
      changedAt: 3000,
      expectedVersion: 2,
      rollbackOfChangeId: "chg_5",
    });
    expect(rollbackResult.ok).toBe(true);
    if (rollbackResult.ok) {
      expect(rollbackResult.change!.status).toBe("rolled_back");
    }
    const after = repo.loadCharacter("arcon");
    expect(after.ok).toBe(true);
    if (after.ok) {
      expect((after.value as { attributes: Record<string, unknown> }).attributes.locale).toBe("en");
    }
  });

  it("gets change record with snapshots", () => {
    const repo = createRepo();
    repo.initialize();
    repo.updateCharacterField({
      changeId: "chg_6",
      proposalId: "prop_6",
      recordType: "character",
      recordId: "arcon",
      operation: "update_character_field",
      field: "attributes.locale",
      expectedVersion: 1,
      previousValue: "en",
      proposedValue: "fr",
      reason: "Test change.",
      supportingEvidenceRefs: [],
      relatedEventIds: [],
      approver: "human",
      approvalId: "appr_6",
      changedAt: 2000,
    });
    const entry = repo.getChangeRecord("chg_6");
    expect(entry).not.toBeNull();
    if (entry) {
      expect(entry.changeId).toBe("chg_6");
      expect(entry.status).toBe("applied");
      expect(entry.beforeSnapshotPath).toBeTruthy();
      expect(entry.afterSnapshotPath).toBeTruthy();
    }
  });

  it("creates a relationship", () => {
    const repo = createRepo();
    repo.initialize();
    const result = repo.createRelationship({
      changeId: "chg_7",
      proposalId: "prop_7",
      recordType: "relationship",
      recordId: "rel_1",
      operation: "create_relationship",
      field: null,
      expectedVersion: 0,
      previousValue: null,
      proposedValue: {
        schemaVersion: PERSONA_SCHEMA_VERSION,
        id: "rel_1",
        sourceCharacterId: "arcon",
        targetCharacterId: "user",
        relationshipType: "creator",
        attributes: {},
        eventIds: ["event_1"],
        evidenceRefs: [{ source: "event", sourceId: "event_1", retrievedAt: 1000 }],
        provenance: {
          sourceId: "rel_1",
          sourceType: "system",
          recordedAt: 1000,
          recordedBy: "test",
          verified: false,
          contentHash: null,
          sourcePath: null,
        },
        confidence: 0.9,
        supportStatus: "supported",
        createdAt: 1000,
        updatedAt: 1000,
        version: 1,
        historicalChanges: [],
      },
      reason: "Create relationship.",
      supportingEvidenceRefs: [],
      relatedEventIds: [],
      approver: "human",
      approvalId: "appr_7",
      changedAt: 2000,
    });
    expect(result.ok).toBe(true);
    const listing = repo.listRelationships();
    expect(listing.ok).toBe(true);
    if (listing.ok) {
      expect(listing.items.some((r) => r.id === "rel_1")).toBe(true);
    }
  });

  it("appends lore", () => {
    const repo = createRepo();
    repo.initialize();
    const now = 1000;
    const result = repo.appendLore({
      changeId: "chg_8",
      proposalId: "prop_8",
      recordType: "lore",
      recordId: "lore_new",
      operation: "append_lore",
      field: null,
      expectedVersion: 0,
      previousValue: null,
      proposedValue: createMinimalLoreDocument("lore_new", "other", "New Lore", "New lore content.", now),
      reason: "Add lore.",
      supportingEvidenceRefs: [],
      relatedEventIds: [],
      approver: "human",
      approvalId: "appr_8",
      changedAt: 2000,
    });
    expect(result.ok).toBe(true);
    const loadResult = repo.loadLore("lore_new");
    expect(loadResult.ok).toBe(true);
  });

  it("createMinimalArconCharacter passes validation", () => {
    const character = createMinimalArconCharacter(1000);
    const result = validateArconCharacter(character);
    expect(result.ok).toBe(true);
  });
});


