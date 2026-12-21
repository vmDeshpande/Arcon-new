// File-backed persona repository with safe paths, validation, atomic writes,
// versioned snapshots, audit history, and rollback.
//
// The repository never trusts filenames as identities: records are matched by
// their stable IDs inside the file content. All writes are confined to the
// configured root and use temporary-file-plus-rename where supported.

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";

import {
  DEFAULT_PERSONA_ROOT,
  isSafeRecordId,
  resolvePersonaPath,
} from "./paths.js";
import {
  createMinimalArconCharacter,
  createMinimalLoreDocument,
} from "./templates.js";
import {
  validateArconCharacter,
  validateCharacter,
  validateLoreDocument,
  validatePersonalityProfile,
  validateRelationship,
  validateRelationshipCollection,
  validatePersonaEvent,
  type ValidationResult,
} from "./validation.js";
 import type {
   ArconCharacter,
   CharacterRecord,
   CharacterRelationship,
   LoreDocument,
   PersonaChangeOperation,
   PersonaChangeProposal,
   PersonaChangeRecord,
   PersonaChangeTargetType,
   PersonaListingResult,
   PersonaLoadResult,
   PersonaSchemaVersion,
   PersonaValidateResult,
   PersonaEvent,
   Provenance,
   TraitValue,
 } from "./types.js";
 import { PERSONA_SCHEMA_VERSION } from "./types.js";

export interface PersonaManifest {
  schemaVersion: PersonaSchemaVersion;
  rootName: string;
  createdAt: number;
  directories: readonly string[];
  recordCounts: {
    characters: number;
    lore: number;
    events: number;
    relationships: number;
  };
  indexMode: "deterministic_files_no_vector_index";
}

export function getByPathValue(root: unknown, path: string): unknown {
  return navigate(root, path);
}

export function hasPathValue(root: unknown, path: string): boolean {
  return hasPath(root, path);
}

export function setPathValue(target: Record<string, unknown>, path: string, value: unknown): void {
  setByPath(target, path, value);
}

export function valuesEqualValues(a: unknown, b: unknown): boolean {
  return valuesEqual(a, b);
}

export function isProtectedCharacterPathValue(path: string): boolean {
  return isProtectedCharacterPath(path);
}

export function isProtectedRelationshipPathValue(path: string): boolean {
  return isProtectedRelationshipPath(path);
}

export interface ApplyRecordChangeInput {
  changeId: string;
  proposalId: string | null;
  recordType: PersonaChangeTargetType;
  recordId: string;
  operation: PersonaChangeOperation;
  field: string | null;
  expectedVersion: number;
  previousValue: unknown;
  proposedValue: unknown;
  reason: string;
  supportingEvidenceRefs: readonly import("./types.js").EvidenceReference[];
  relatedEventIds: readonly string[];
  approver: string;
  approvalId: string;
  changedAt: number;
  rollbackOfChangeId?: string | null;
}

export interface RollbackChangeInput {
  changeId: string;
  recordType: PersonaChangeTargetType;
  recordId: string;
  approver: string;
  approvalId: string;
  changedAt: number;
  expectedVersion: number;
  rollbackOfChangeId: string;
}

export interface ApplyChangeResult {
  ok: boolean;
  record: unknown | null;
  change: PersonaChangeRecord | null;
  error: string | null;
}

export interface RollbackChangeResult {
  ok: boolean;
  record: unknown | null;
  change: PersonaChangeRecord | null;
  error: string | null;
}

export interface PersonaHistoryResult {
  ok: boolean;
  entries: PersonaChangeRecord[];
  errors: string[];
}

export interface PersonaChangeHistoryEntry extends PersonaChangeRecord {
  beforeSnapshot: unknown;
  afterSnapshot: unknown;
}

const CHARACTER_DIR = "characters";
const LORE_DIR = "lore";
const EVENT_DIR = "events";
const RELATIONSHIP_DIR = "relationships";
const HISTORY_DIR = "history";
const CHANGE_RECORD_DIR = join(HISTORY_DIR, "change_records");
const MANIFEST_DIR = "manifests";
const INDEX_DIR = "indexes";
const RELATIONSHIPS_FILE = join(RELATIONSHIP_DIR, "character_relationships.json");
const CHANGES_FILE = join(HISTORY_DIR, "persona_changes.jsonl");
const MANIFEST_FILE = join(MANIFEST_DIR, "persona_manifest.json");

const PROTECTED_CHARACTER_ROOT_FIELDS = new Set([
  "schemaVersion",
  "id",
  "createdAt",
  "modifiedAt",
  "version",
  "provenance",
  "evidenceRefs",
  "knowledgeAuthority",
  "isArcon",
  "characterType",
]);

const PROTECTED_RELATIONSHIP_ROOT_FIELDS = new Set([
  "schemaVersion",
  "id",
  "sourceCharacterId",
  "targetCharacterId",
  "relationshipType",
  "createdAt",
  "updatedAt",
  "version",
  "provenance",
  "evidenceRefs",
  "historicalChanges",
]);

export class PersonaRepository {
  readonly root: string;
  private readonly now: () => number;
  private readonly locks = new Map<string, Promise<void>>();

  constructor(options: { root?: string; now?: () => number } = {}) {
    this.root = resolve(options.root ?? DEFAULT_PERSONA_ROOT);
    this.now = options.now ?? Date.now;
  }

  isInitialized(): boolean {
    return existsSync(join(this.root, MANIFEST_FILE));
  }

  initialize(): PersonaManifest {
    mkdirSync(join(this.root, CHARACTER_DIR), { recursive: true });
    mkdirSync(join(this.root, LORE_DIR), { recursive: true });
    mkdirSync(join(this.root, EVENT_DIR), { recursive: true });
    mkdirSync(join(this.root, RELATIONSHIP_DIR), { recursive: true });
    mkdirSync(join(this.root, HISTORY_DIR), { recursive: true });
    mkdirSync(join(this.root, CHANGE_RECORD_DIR), { recursive: true });
    mkdirSync(join(this.root, MANIFEST_DIR), { recursive: true });
    mkdirSync(join(this.root, INDEX_DIR), { recursive: true });

    const arconPath = join(this.root, CHARACTER_DIR, "arcon.json");
    if (!existsSync(arconPath)) {
      writeJsonAtomic(arconPath, createMinimalArconCharacter(this.now()));
    }

    const backstoryPath = join(this.root, LORE_DIR, "backstory.md");
    if (!existsSync(backstoryPath)) {
      writeLoreAtomic(
        backstoryPath,
        createMinimalLoreDocument(
          "lore-backstory",
          "backstory",
          "Backstory",
          "No backstory entries have been recorded yet.",
          this.now(),
        ),
      );
    }
    const additionalPath = join(this.root, LORE_DIR, "additional_lore.md");
    if (!existsSync(additionalPath)) {
      writeLoreAtomic(
        additionalPath,
        createMinimalLoreDocument(
          "lore-additional",
          "other",
          "Additional lore",
          "No additional lore entries have been recorded yet.",
          this.now(),
        ),
      );
    }

    const relationshipsPath = join(this.root, RELATIONSHIPS_FILE);
    if (!existsSync(relationshipsPath)) {
      writeJsonAtomic(relationshipsPath, {
        schemaVersion: PERSONA_SCHEMA_VERSION,
        relationships: [],
      });
    }

    const changesPath = join(this.root, CHANGES_FILE);
    if (!existsSync(changesPath)) {
      writeFileSync(changesPath, "", "utf8");
    }

    const relationshipsCount = this.readRelationshipsCollection();
    const manifest: PersonaManifest = {
      schemaVersion: PERSONA_SCHEMA_VERSION,
      rootName: this.root,
      createdAt: this.now(),
      directories: [
        CHARACTER_DIR,
        LORE_DIR,
        EVENT_DIR,
        RELATIONSHIP_DIR,
        HISTORY_DIR,
        CHANGE_RECORD_DIR,
        MANIFEST_DIR,
        INDEX_DIR,
      ],
      recordCounts: {
        characters: this.countJsonFiles(CHARACTER_DIR),
        lore: this.countMarkdownFiles(LORE_DIR),
        events: this.countMarkdownFiles(EVENT_DIR),
        relationships: relationshipsCount.ok && relationshipsCount.value
          ? relationshipsCount.value.relationships.length
          : 0,
      },
      indexMode: "deterministic_files_no_vector_index",
    };
    writeJsonAtomic(join(this.root, MANIFEST_FILE), manifest);
    return manifest;
  }

  private countJsonFiles(relativeDir: string): number {
    const dir = join(this.root, relativeDir);
    if (!existsSync(dir)) return 0;
    return readdirSync(dir).filter((entry) => entry.endsWith(".json")).length;
  }

  private countMarkdownFiles(relativeDir: string): number {
    const dir = join(this.root, relativeDir);
    if (!existsSync(dir)) return 0;
    return readdirSync(dir).filter((entry) => entry.endsWith(".md")).length;
  }

  private readRelationshipsCollection():
    ValidationResult<import("./types.js").RelationshipCollection> {
    const path = join(this.root, RELATIONSHIPS_FILE);
    if (!existsSync(path)) {
      return { ok: false, errors: ["relationships collection is missing."] };
    }
    try {
      return validateRelationshipCollection(JSON.parse(readFileSync(path, "utf8")));
    } catch (error) {
      return {
        ok: false,
        errors: [`relationships collection is not valid JSON: ${message(error)}`],
      };
    }
  }

  loadCharacter(recordId: string): PersonaLoadResult<CharacterRecord> {
    const validated = this.loadCharacterRecord(recordId);
    if (!validated.ok) {
      return { ok: false, value: null, error: validated.errors.join(" "), errors: validated.errors };
    }
    return { ok: true, value: validated.value, error: null, errors: [] };
  }

  private loadCharacterRecord(recordId: string): ValidationResult<CharacterRecord> {
    if (!isSafeRecordId(recordId)) {
      return { ok: false, errors: ["Invalid character ID."] };
    }
    const dir = join(this.root, CHARACTER_DIR);
    if (!existsSync(dir)) return { ok: false, errors: ["Persona data is not initialized."] };
    const files = this.listJsonFiles(dir);
    const matches: CharacterRecord[] = [];
    const errors: string[] = [];
    for (const file of files) {
      try {
        const parsed = JSON.parse(readFileSync(join(dir, file), "utf8"));
        const result = validateCharacter(parsed);
        if (result.ok) {
          if (result.value.id === recordId) matches.push(result.value);
        } else {
          errors.push(`${file}: ${result.errors.join(" ")}`);
        }
      } catch (error) {
        errors.push(`${file}: ${message(error)}`);
      }
    }
    if (matches.length > 1) {
      return { ok: false, errors: [`Duplicate character ID ${recordId}.`] };
    }
    if (matches.length === 0) {
      return {
        ok: false,
        errors: [`Character not found: ${recordId}.`],
      };
    }
    return { ok: true, value: matches[0]! };
  }

  loadArconPersonality(): ValidationResult<import("./types.js").PersonalityProfile> {
    const character = this.loadCharacterRecord("arcon");
    if (!character.ok) return character;
    const withPersonality = character.value as Partial<ArconCharacter>;
    if (!withPersonality.personality) {
      return { ok: false, errors: ["Arcon character has no personality profile."] };
    }
    return validatePersonalityProfile(withPersonality.personality);
  }

  loadLore(recordId: string): PersonaLoadResult<LoreDocument> {
    const validated = this.loadLoreDocument(recordId);
    if (!validated.ok) return { ok: false, value: null, error: validated.errors.join(" "), errors: validated.errors };
    return { ok: true, value: validated.value, error: null, errors: [] };
  }

  private loadLoreDocument(recordId: string): ValidationResult<LoreDocument> {
    if (!isSafeRecordId(recordId)) return { ok: false, errors: ["Invalid lore ID."] };
    const dir = join(this.root, LORE_DIR);
    if (!existsSync(dir)) return { ok: false, errors: ["Persona data is not initialized."] };
    const matches: LoreDocument[] = [];
    const errors: string[] = [];
    for (const file of this.listMarkdownFiles(dir)) {
      try {
        const parsed = parseLoreFile(readFileSync(join(dir, file), "utf8"));
        const result = validateLoreDocument(parsed);
        if (result.ok) {
          if (result.value.id === recordId) matches.push(result.value);
        } else {
          errors.push(`${file}: ${result.errors.join(" ")}`);
        }
      } catch (error) {
        errors.push(`${file}: ${message(error)}`);
      }
    }
    if (matches.length > 1) return { ok: false, errors: [`Duplicate lore ID ${recordId}.`] };
    if (matches.length === 0) return { ok: false, errors: [`Lore not found: ${recordId}.`] };
    return { ok: true, value: matches[0]! };
  }

  loadEvent(recordId: string): PersonaLoadResult<import("./types.js").PersonaEvent> {
    if (!isSafeRecordId(recordId)) {
      return { ok: false, value: null, error: "Invalid event ID.", errors: ["Invalid event ID."] };
    }
    const dir = join(this.root, EVENT_DIR);
    if (!existsSync(dir)) {
      return { ok: false, value: null, error: "Persona data is not initialized.", errors: ["Persona data is not initialized."] };
    }
    const matches: import("./types.js").PersonaEvent[] = [];
    const errors: string[] = [];
    for (const file of this.listMarkdownFiles(dir)) {
      try {
        const parsed = parseLoreFile(readFileSync(join(dir, file), "utf8"));
        // Event files use the same JSON-frontmatter envelope as lore; the
        // discriminant is the presence of event fields in the metadata.
        const candidate = parsed as import("./types.js").PersonaEvent;
        if (candidate.schemaVersion === 1 && candidate.id === recordId && candidate.eventType) {
          const validated = validatePersonaEvent(candidate);
          if (validated.ok) matches.push(validated.value);
          else errors.push(`${file}: ${validated.errors.join(" ")}`);
        }
      } catch (error) {
        errors.push(`${file}: ${message(error)}`);
      }
    }
    if (matches.length > 1) return { ok: false, value: null, error: `Duplicate event ID ${recordId}.`, errors: [`Duplicate event ID ${recordId}.`] };
    if (matches.length === 0) {
      return { ok: false, value: null, error: `Event not found: ${recordId}.`, errors: [`Event not found: ${recordId}.`] };
    }
    return { ok: true, value: matches[0]!, error: null, errors: [] };
  }

  listLore(): PersonaListingResult<LoreDocument> {
    return this.listLoreDocuments();
  }

  listCharacters(): PersonaListingResult<CharacterRecord> {
    const dir = join(this.root, CHARACTER_DIR);
    if (!existsSync(dir)) {
      return { ok: false, items: [], rejected: [], limitations: ["Persona data is not initialized."] };
    }
    const items: CharacterRecord[] = [];
    const rejected: Array<{ file: string; error: string }> = [];
    for (const file of this.listJsonFiles(dir)) {
      try {
        const result = validateCharacter(JSON.parse(readFileSync(join(dir, file), "utf8")));
        if (result.ok) items.push(result.value);
        else rejected.push({ file, error: result.errors.join(" ") });
      } catch (error) {
        rejected.push({ file, error: message(error) });
      }
    }
    items.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    return { ok: true, items, rejected, limitations: [] };
  }

  private listLoreDocuments(): PersonaListingResult<LoreDocument> {
    const dir = join(this.root, LORE_DIR);
    if (!existsSync(dir)) {
      return { ok: false, items: [], rejected: [], limitations: ["Persona data is not initialized."] };
    }
    const items: LoreDocument[] = [];
    const rejected: Array<{ file: string; error: string }> = [];
    for (const file of this.listMarkdownFiles(dir)) {
      try {
        const result = validateLoreDocument(parseLoreFile(readFileSync(join(dir, file), "utf8")));
        if (result.ok) items.push(result.value);
        else rejected.push({ file, error: result.errors.join(" ") });
      } catch (error) {
        rejected.push({ file, error: message(error) });
      }
    }
    items.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    return { ok: true, items, rejected, limitations: [] };
  }

  listEvents(): PersonaListingResult<import("./types.js").PersonaEvent> {
    const dir = join(this.root, EVENT_DIR);
    if (!existsSync(dir)) {
      return { ok: false, items: [], rejected: [], limitations: ["Persona data is not initialized."] };
    }
    const items: import("./types.js").PersonaEvent[] = [];
    const rejected: Array<{ file: string; error: string }> = [];
    for (const file of this.listMarkdownFiles(dir)) {
      try {
        const parsed = parseLoreFile(readFileSync(join(dir, file), "utf8")) as import("./types.js").PersonaEvent;
        if (!parsed.eventType) continue;
        const result = validatePersonaEvent(parsed);
        if (result.ok) items.push(result.value);
        else rejected.push({ file, error: result.errors.join(" ") });
      } catch (error) {
        rejected.push({ file, error: message(error) });
      }
    }
    items.sort((a, b) => a.timestamp - b.timestamp || a.id.localeCompare(b.id));
    return { ok: true, items, rejected, limitations: [] };
  }

  loadRelationships(): PersonaLoadResult<import("./types.js").RelationshipCollection> {
    const result = this.readRelationshipsCollection();
    if (!result.ok) return { ok: false, value: null, error: result.errors.join(" "), errors: result.errors };
    return { ok: true, value: result.value, error: null, errors: [] };
  }

  listRelationships(): PersonaListingResult<CharacterRelationship> {
    const result = this.readRelationshipsCollection();
    if (!result.ok) {
      return { ok: false, items: [], rejected: [{ file: RELATIONSHIPS_FILE, error: result.errors.join(" ") }], limitations: [] };
    }
    return { ok: true, items: [...result.value.relationships], rejected: [], limitations: [] };
  }

  validatePersonaData(): PersonaValidateResult {
    const errors: string[] = [];
    const rejected: Array<{ file: string; error: string }> = [];
    let valid = 0;

    const charactersDir = join(this.root, CHARACTER_DIR);
    if (existsSync(charactersDir)) {
      for (const file of this.listJsonFiles(charactersDir)) {
        try {
          const result = validateCharacter(JSON.parse(readFileSync(join(charactersDir, file), "utf8")));
          if (result.ok) valid += 1;
          else rejected.push({ file, error: result.errors.join(" ") });
        } catch (error) {
          rejected.push({ file, error: message(error) });
        }
      }
    } else {
      errors.push("characters directory is missing.");
    }

    const loreDir = join(this.root, LORE_DIR);
    if (existsSync(loreDir)) {
      for (const file of this.listMarkdownFiles(loreDir)) {
        try {
          const result = validateLoreDocument(parseLoreFile(readFileSync(join(loreDir, file), "utf8")));
          if (result.ok) valid += 1;
          else rejected.push({ file, error: result.errors.join(" ") });
        } catch (error) {
          rejected.push({ file, error: message(error) });
        }
      }
    } else {
      errors.push("lore directory is missing.");
    }

    const eventsDir = join(this.root, EVENT_DIR);
    if (existsSync(eventsDir)) {
      for (const file of this.listMarkdownFiles(eventsDir)) {
        try {
          const parsed = parseLoreFile(readFileSync(join(eventsDir, file), "utf8")) as import("./types.js").PersonaEvent;
          if (!parsed.eventType) continue;
          const result = validatePersonaEvent(parsed);
          if (result.ok) valid += 1;
          else rejected.push({ file, error: result.errors.join(" ") });
        } catch (error) {
          rejected.push({ file, error: message(error) });
        }
      }
    } else {
      errors.push("events directory is missing.");
    }

    const relationshipsResult = this.readRelationshipsCollection();
    if (relationshipsResult.ok) valid += 1;
    else rejected.push({ file: RELATIONSHIPS_FILE, error: relationshipsResult.errors.join(" ") });

    return { ok: rejected.length === 0 && errors.length === 0, valid, rejected, errors };
  }

  getRecord(
    recordType: PersonaChangeTargetType,
    recordId: string,
  ): PersonaLoadResult<CharacterRecord | CharacterRelationship | LoreDocument> {
    return this.loadCurrentRecord(recordType, recordId);
  }

  getCurrentVersion(
    recordType: PersonaChangeTargetType,
    recordId: string,
  ): { ok: boolean; version: number | null; error: string | null } {
    const record = this.loadCurrentRecord(recordType, recordId);
    if (!record.ok || !record.value) {
      return { ok: false, version: null, error: record.error ?? "Record not found." };
    }
    const value = record.value as { version: number };
    return { ok: true, version: value.version, error: null };
  }

  getChangeHistory(): PersonaHistoryResult {
    const path = join(this.root, CHANGES_FILE);
    if (!existsSync(path)) return { ok: false, entries: [], errors: ["Change history is missing."] };
    const entries: PersonaChangeRecord[] = [];
    const errors: string[] = [];
    const lines = readFileSync(path, "utf8").split(/\r?\n/);
    lines.forEach((line, index) => {
      if (line.trim().length === 0) return;
      try {
        const parsed = JSON.parse(line) as PersonaChangeRecord;
        if (parsed.schemaVersion !== 1 || typeof parsed.changeId !== "string") {
          throw new Error("invalid change record");
        }
        entries.push(parsed);
      } catch (error) {
        errors.push(`line ${index + 1}: ${message(error)}`);
      }
    });
    entries.sort((a, b) => a.changedAt - b.changedAt || a.changeId.localeCompare(b.changeId));
    return { ok: errors.length === 0, entries, errors };
  }

  getChangeRecord(changeId: string): PersonaChangeHistoryEntry | null {
    const history = this.getChangeHistory();
    const entry = history.entries.find((candidate) => candidate.changeId === changeId);
    if (!entry) return null;
    const before = this.readSnapshot(entry.beforeSnapshotPath);
    const after = this.readSnapshot(entry.afterSnapshotPath);
    return { ...entry, beforeSnapshot: before, afterSnapshot: after };
  }

  private readSnapshot(relativePath: string): unknown {
    if (!relativePath) return null;
    const path = resolve(this.root, relativePath);
    if (!existsSync(path)) return null;
    try {
      return JSON.parse(readFileSync(path, "utf8"));
    } catch {
      return null;
    }
  }

  rollbackChange(input: RollbackChangeInput): RollbackChangeResult {
    return this.withLock(input.recordId, () => {
      const history = this.getChangeHistory();
      const original = history.entries.find((entry) => entry.changeId === input.rollbackOfChangeId);
      if (!original) return { ok: false, record: null, change: null, error: `Original change not found: ${input.rollbackOfChangeId}.` };
      if (original.recordId !== input.recordId) {
        return { ok: false, record: null, change: null, error: "Rollback target does not match the original change record." };
      }
      const before = this.readSnapshot(original.beforeSnapshotPath);
      if (!before) return { ok: false, record: null, change: null, error: "Original before-snapshot is missing." };

      const current = this.loadCurrentRecord(input.recordType, input.recordId);
      if (!current.ok || current.value === null) {
        return { ok: false, record: null, change: null, error: current.error ?? "Current record not found." };
      }
      if (current.value.version !== input.expectedVersion) {
        return { ok: false, record: null, change: null, error: "Stale rollback: current record version does not match the expected version." };
      }

      const rollbackId = randomUUID();
      const next = structuredClone(before as never);
      const nextRecord = next as Record<string, unknown>;
      nextRecord.version = current.value.version + 1;
      nextRecord.modifiedAt = input.changedAt;
      if (input.recordType === "character") {
        const validated = (current.value as ArconCharacter).isArcon
          ? validateArconCharacter(nextRecord)
          : validateCharacter(nextRecord);
        if (!validated.ok) return { ok: false, record: null, change: null, error: `Rollback failed validation: ${validated.errors.join(" ")}` };
        this.writeCharacter(nextRecord as unknown as CharacterRecord);
      } else if (input.recordType === "relationship") {
        const relationship = next as CharacterRelationship;
        relationship.historicalChanges = [
          ...((current.value as CharacterRelationship).historicalChanges ?? []),
          {
            changeId: rollbackId,
            changedAt: input.changedAt,
            field: "__rollback__",
            previousValue: structuredClone(current.value),
            newValue: structuredClone(relationship),
            reason: "Rollback of a prior persona change.",
            approvalId: input.approvalId,
          },
        ];
        const validated = validateRelationship(relationship);
        if (!validated.ok) return { ok: false, record: null, change: null, error: `Rollback failed validation: ${validated.errors.join(" ")}` };
        this.updateRelationshipsCollection((collection) => ({
          ...collection,
          relationships: collection.relationships.map((candidate) =>
            candidate.id === relationship.id ? (validated.value as CharacterRelationship) : candidate,
          ),
        }));
      } else {
        const lore = next as LoreDocument;
        const validated = validateLoreDocument(lore);
        if (!validated.ok) return { ok: false, record: null, change: null, error: `Rollback failed validation: ${validated.errors.join(" ")}` };
        writeLoreAtomic(join(this.root, LORE_DIR, `${lore.id}.md`), validated.value);
      }

      const change: PersonaChangeRecord = {
        changeId: rollbackId,
        schemaVersion: 1,
        changeType: "rollback",
        proposalId: null,
        recordId: input.recordId,
        recordType: input.recordType,
        operation: "update_character_field",
        field: "__rollback__",
        previousVersion: current.value.version,
        newVersion: current.value.version + 1,
        previousValue: structuredClone(current.value),
        proposedValue: structuredClone(before),
        reason: "Rollback of a prior persona change.",
        supportingEvidenceRefs: [],
        relatedEventIds: [],
        approver: input.approver,
        approvalId: input.approvalId,
        changedAt: input.changedAt,
        beforeSnapshotPath: join(CHANGE_RECORD_DIR, `${rollbackId}.before.json`),
        afterSnapshotPath: join(CHANGE_RECORD_DIR, `${rollbackId}.after.json`),
        status: "rolled_back",
        rollbackOfChangeId: input.rollbackOfChangeId,
      };
      this.writeSnapshot(change.beforeSnapshotPath, change.previousValue);
      this.writeSnapshot(change.afterSnapshotPath, change.proposedValue);
      this.appendChange(change);
      return { ok: true, record: next, change, error: null };
    });
  }

  private loadCurrentRecord(
    recordType: PersonaChangeTargetType,
    recordId: string,
  ): PersonaLoadResult<CharacterRecord | CharacterRelationship | LoreDocument> {
    if (recordType === "character") return this.loadCharacter(recordId) as PersonaLoadResult<CharacterRecord>;
    if (recordType === "lore") return this.loadLore(recordId) as PersonaLoadResult<LoreDocument>;
    const relationships = this.loadRelationships();
    if (!relationships.ok || relationships.value === null) {
      return { ok: false, value: null, error: relationships.error, errors: relationships.errors };
    }
    const found = relationships.value.relationships.find((candidate) => candidate.id === recordId);
    if (!found) return { ok: false, value: null, error: `Relationship not found: ${recordId}.`, errors: [] };
    return { ok: true, value: found, error: null, errors: [] };
  }

  private writeCharacter(record: CharacterRecord): void {
    writeJsonAtomic(join(this.root, CHARACTER_DIR, `${record.id}.json`), record);
  }

  private updateRelationshipsCollection(
    mutate: (collection: import("./types.js").RelationshipCollection) => import("./types.js").RelationshipCollection,
  ): void {
    const current = this.readRelationshipsCollection();
    if (!current.ok) throw new Error(current.errors.join(" "));
    const next = mutate(current.value);
    const validated = validateRelationshipCollection(next);
    if (!validated.ok) throw new Error(validated.errors.join(" "));
    writeJsonAtomic(join(this.root, RELATIONSHIPS_FILE), validated.value);
  }

  updateCharacterField(input: ApplyRecordChangeInput): ApplyChangeResult {
    return this.withLock(input.recordId, () => {
      const current = this.loadCharacterRecord(input.recordId);
      if (!current.ok) return { ok: false, record: null, change: null, error: current.errors.join(" ") };
      if (current.value.version !== input.expectedVersion) {
        return { ok: false, record: null, change: null, error: "Stale change: character version does not match the expected version." };
      }
      if (input.field === null) return { ok: false, record: null, change: null, error: "A target field is required." };
      if (isProtectedCharacterPath(input.field)) {
        return { ok: false, record: null, change: null, error: `Protected character field: ${input.field}.` };
      }
      const currentValue = getByPath(current.value, input.field);
      if (currentValue === undefined && !hasPath(current.value, input.field)) {
        return { ok: false, record: null, change: null, error: `Target field not found: ${input.field}.` };
      }
      if (!valuesEqual(input.previousValue, currentValue)) {
        return { ok: false, record: null, change: null, error: "Stale change: previous value does not match the current record." };
      }

      const next = structuredClone(current.value) as unknown as Record<string, unknown>;
      Object.assign(next, {
        version: current.value.version + 1,
        modifiedAt: input.changedAt,
      });
      setPathValue(next, input.field, input.proposedValue);
      const validated =
        (next as Partial<ArconCharacter>).isArcon === true
          ? validateArconCharacter(next)
          : validateCharacter(next);
      if (!validated.ok) return { ok: false, record: null, change: null, error: `Change failed validation: ${validated.errors.join(" ")}` };

      const changeId = input.changeId;
      const beforePath = join(CHANGE_RECORD_DIR, `${changeId}.before.json`);
      const afterPath = join(CHANGE_RECORD_DIR, `${changeId}.after.json`);
      this.writeSnapshot(beforePath, current.value);
      this.writeCharacter(validated.value);
      this.writeSnapshot(afterPath, validated.value);

      const change: PersonaChangeRecord = {
        changeId,
        schemaVersion: 1,
        changeType: "apply",
        proposalId: input.proposalId,
        recordId: input.recordId,
        recordType: "character",
        operation: input.operation,
        field: input.field,
        previousVersion: current.value.version,
        newVersion: validated.value.version,
        previousValue: structuredClone(current.value),
        proposedValue: structuredClone(validated.value),
        reason: input.reason,
        supportingEvidenceRefs: input.supportingEvidenceRefs,
        relatedEventIds: input.relatedEventIds,
        approver: input.approver,
        approvalId: input.approvalId,
        changedAt: input.changedAt,
        beforeSnapshotPath: beforePath,
        afterSnapshotPath: afterPath,
        status: "applied",
        rollbackOfChangeId: input.rollbackOfChangeId ?? null,
      };
      this.appendChange(change);
      return { ok: true, record: validated.value, change, error: null };
    });
  }

  updateRelationshipAttributes(input: ApplyRecordChangeInput): ApplyChangeResult {
    return this.withLock(input.recordId, () => {
      const currentResult = this.loadRelationships();
      if (!currentResult.ok || currentResult.value === null) {
        return { ok: false, record: null, change: null, error: currentResult.error ?? "Relationships unavailable." };
      }
      const current = currentResult.value.relationships.find((candidate) => candidate.id === input.recordId);
      if (!current) return { ok: false, record: null, change: null, error: `Relationship not found: ${input.recordId}.` };
      if (current.version !== input.expectedVersion) {
        return { ok: false, record: null, change: null, error: "Stale change: relationship version does not match the expected version." };
      }
      if (input.field === null) return { ok: false, record: null, change: null, error: "A target field is required." };
      if (isProtectedRelationshipPath(input.field)) {
        return { ok: false, record: null, change: null, error: `Protected relationship field: ${input.field}.` };
      }
      const currentValue = getByPath(current, input.field);
      if (!valuesEqual(input.previousValue, currentValue)) {
        return { ok: false, record: null, change: null, error: "Stale change: previous value does not match the current record." };
      }

      const nextRelationship = structuredClone(current) as unknown as Record<string, unknown>;
      Object.assign(nextRelationship, {
        version: current.version + 1,
        updatedAt: input.changedAt,
      });
      setPathValue(nextRelationship, input.field, input.proposedValue);
      nextRelationship.historicalChanges = [
        ...current.historicalChanges,
        {
          changeId: input.changeId,
          changedAt: input.changedAt,
          field: input.field,
          previousValue: structuredClone(currentValue),
          newValue: structuredClone(input.proposedValue),
          reason: input.reason,
          approvalId: input.approvalId,
        },
      ];
      const validatedRelationship = validateRelationship(nextRelationship);
      if (!validatedRelationship.ok) {
        return { ok: false, record: null, change: null, error: `Change failed validation: ${validatedRelationship.errors.join(" ")}` };
      }

      const changeId = input.changeId;
      const beforePath = join(CHANGE_RECORD_DIR, `${changeId}.before.json`);
      const afterPath = join(CHANGE_RECORD_DIR, `${changeId}.after.json`);
      this.writeSnapshot(beforePath, current);
      this.updateRelationshipsCollection((collection) => ({
        ...collection,
        relationships: collection.relationships.map((candidate) =>
          candidate.id === validatedRelationship.value.id
            ? (validatedRelationship.value as CharacterRelationship)
            : candidate,
        ),
      }));
      this.writeSnapshot(afterPath, validatedRelationship.value);

      const change: PersonaChangeRecord = {
        changeId,
        schemaVersion: 1,
        changeType: "apply",
        proposalId: input.proposalId,
        recordId: input.recordId,
        recordType: "relationship",
        operation: input.operation,
        field: input.field,
        previousVersion: current.version,
        newVersion: validatedRelationship.value.version,
        previousValue: structuredClone(current),
        proposedValue: structuredClone(validatedRelationship.value),
        reason: input.reason,
        supportingEvidenceRefs: input.supportingEvidenceRefs,
        relatedEventIds: input.relatedEventIds,
        approver: input.approver,
        approvalId: input.approvalId,
        changedAt: input.changedAt,
        beforeSnapshotPath: beforePath,
        afterSnapshotPath: afterPath,
        status: "applied",
        rollbackOfChangeId: input.rollbackOfChangeId ?? null,
      };
      this.appendChange(change);
      return { ok: true, record: validatedRelationship.value, change, error: null };
    });
  }

  createRelationship(input: ApplyRecordChangeInput): ApplyChangeResult {
    return this.withLock(input.recordId, () => {
      if (input.expectedVersion !== 0 || input.previousValue !== null) {
        return { ok: false, record: null, change: null, error: "New relationships require expectedVersion 0 and null previousValue." };
      }
      const existing = this.loadRelationships();
      if (!existing.ok || existing.value === null) {
        return { ok: false, record: null, change: null, error: existing.error ?? "Relationships unavailable." };
      }
      if (existing.value.relationships.some((candidate) => candidate.id === input.recordId)) {
        return { ok: false, record: null, change: null, error: `Relationship already exists: ${input.recordId}.` };
      }
      const candidate = input.proposedValue as CharacterRelationship;
      if (!candidate || typeof candidate !== "object") {
        return { ok: false, record: null, change: null, error: "proposedValue must be a relationship object." };
      }
      if (candidate.id !== input.recordId) {
        return { ok: false, record: null, change: null, error: "Relationship ID must match targetRecordId." };
      }
      if (candidate.version !== 1) {
        return { ok: false, record: null, change: null, error: "New relationships must have version 1." };
      }
      candidate.historicalChanges = [];
      const validated = validateRelationship(candidate);
      if (!validated.ok) return { ok: false, record: null, change: null, error: `Change failed validation: ${validated.errors.join(" ")}` };

      const changeId = input.changeId;
      const beforePath = join(CHANGE_RECORD_DIR, `${changeId}.before.json`);
      const afterPath = join(CHANGE_RECORD_DIR, `${changeId}.after.json`);
      this.writeSnapshot(beforePath, null);
      this.updateRelationshipsCollection((collection) => ({
        ...collection,
        relationships: [...collection.relationships, validated.value],
      }));
      this.writeSnapshot(afterPath, validated.value);

      const change: PersonaChangeRecord = {
        changeId,
        schemaVersion: 1,
        changeType: "apply",
        proposalId: input.proposalId,
        recordId: input.recordId,
        recordType: "relationship",
        operation: input.operation,
        field: null,
        previousVersion: 0,
        newVersion: 1,
        previousValue: null,
        proposedValue: structuredClone(validated.value),
        reason: input.reason,
        supportingEvidenceRefs: input.supportingEvidenceRefs,
        relatedEventIds: input.relatedEventIds,
        approver: input.approver,
        approvalId: input.approvalId,
        changedAt: input.changedAt,
        beforeSnapshotPath: beforePath,
        afterSnapshotPath: afterPath,
        status: "applied",
        rollbackOfChangeId: input.rollbackOfChangeId ?? null,
      };
      this.appendChange(change);
      return { ok: true, record: validated.value, change, error: null };
    });
  }

  appendLore(input: ApplyRecordChangeInput): ApplyChangeResult {
    return this.withLock(input.recordId, () => {
      if (input.expectedVersion !== 0 || input.previousValue !== null) {
        return { ok: false, record: null, change: null, error: "New lore requires expectedVersion 0 and null previousValue." };
      }
      const existing = this.loadLore(input.recordId);
      if (existing.ok) return { ok: false, record: null, change: null, error: `Lore already exists: ${input.recordId}.` };
      const candidate = input.proposedValue as LoreDocument;
      if (!candidate || typeof candidate !== "object") {
        return { ok: false, record: null, change: null, error: "proposedValue must be a lore document." };
      }
      if (candidate.id !== input.recordId) {
        return { ok: false, record: null, change: null, error: "Lore ID must match targetRecordId." };
      }
      if (candidate.version !== 1) {
        return { ok: false, record: null, change: null, error: "New lore must have version 1." };
      }
      const validated = validateLoreDocument(candidate);
      if (!validated.ok) return { ok: false, record: null, change: null, error: `Change failed validation: ${validated.errors.join(" ")}` };

      const changeId = input.changeId;
      const beforePath = join(CHANGE_RECORD_DIR, `${changeId}.before.json`);
      const afterPath = join(CHANGE_RECORD_DIR, `${changeId}.after.json`);
      this.writeSnapshot(beforePath, null);
      writeLoreAtomic(join(this.root, LORE_DIR, `${validated.value.id}.md`), validated.value);
      this.writeSnapshot(afterPath, validated.value);

      const change: PersonaChangeRecord = {
        changeId,
        schemaVersion: 1,
        changeType: "apply",
        proposalId: input.proposalId,
        recordId: input.recordId,
        recordType: "lore",
        operation: input.operation,
        field: null,
        previousVersion: 0,
        newVersion: 1,
        previousValue: null,
        proposedValue: structuredClone(validated.value),
        reason: input.reason,
        supportingEvidenceRefs: input.supportingEvidenceRefs,
        relatedEventIds: input.relatedEventIds,
        approver: input.approver,
        approvalId: input.approvalId,
        changedAt: input.changedAt,
        beforeSnapshotPath: beforePath,
        afterSnapshotPath: afterPath,
        status: "applied",
        rollbackOfChangeId: input.rollbackOfChangeId ?? null,
      };
      this.appendChange(change);
      return { ok: true, record: validated.value, change, error: null };
    });
  }

  private appendChange(change: PersonaChangeRecord): void {
    appendFileSync(join(this.root, CHANGES_FILE), `${JSON.stringify(change)}\n`, "utf8");
  }

  private writeSnapshot(relativePath: string, value: unknown): void {
    const path = resolve(this.root, relativePath);
    writeJsonAtomic(path, value);
  }

  private withLock<T>(_key: string, operation: () => T): T {
    // Repository operations are synchronous and the event loop is
    // single-threaded, so a caller cannot interleave between read-check-write
    // steps. Expected-version checks provide the stale-write guard; callers
    // must not await between loading and applying.
    return operation();
  }

  private listJsonFiles(dir: string): string[] {
    return readdirSync(dir).filter((entry) => entry.endsWith(".json")).sort();
  }

  private listMarkdownFiles(dir: string): string[] {
    return readdirSync(dir).filter((entry) => entry.endsWith(".md")).sort();
  }
}

function isProtectedCharacterPath(path: string): boolean {
  const segments = path.split(".");
  if (segments[0] === "personality" && segments[1] === "foundationalIdentity") return true;
  if (segments[0] !== undefined && PROTECTED_CHARACTER_ROOT_FIELDS.has(segments[0])) return true;
  return false;
}

function isProtectedRelationshipPath(path: string): boolean {
  const segments = path.split(".");
  if (segments[0] !== undefined && PROTECTED_RELATIONSHIP_ROOT_FIELDS.has(segments[0])) return true;
  return false;
}

function getByPath(root: unknown, path: string): unknown {
  return navigate(root, path);
}

function hasPath(root: unknown, path: string): boolean {
  let current: unknown = root;
  for (const segment of path.split(".")) {
    if (typeof current !== "object" || current === null || !(segment in Object(current))) return false;
    current = (current as Record<string, unknown>)[segment];
  }
  return true;
}

function navigate(root: unknown, path: string): unknown {
  let current: unknown = root;
  for (const segment of path.split(".")) {
    if (typeof current !== "object" || current === null) return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

function setByPath(target: Record<string, unknown>, path: string, value: unknown): void {
  const segments = path.split(".");
  let current: Record<string, unknown> = target;
  for (let index = 0; index < segments.length - 1; index += 1) {
    const segment = segments[index]!;
    const existing = current[segment];
    if (typeof existing !== "object" || existing === null || Array.isArray(existing)) {
      current[segment] = {};
    }
    current = current[segment] as Record<string, unknown>;
  }
  current[segments[segments.length - 1]!] = value;
}

function valuesEqual(a: unknown, b: unknown): boolean {
  return stableStringify(a) === stableStringify(b);
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([key, child]) => `${JSON.stringify(key)}:${stableStringify(child)}`).join(",")}}`;
}

function writeJsonAtomic(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = join(dirname(path), `.${randomUUID()}.tmp`);
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  renameSync(temporary, path);
}

function writeLoreAtomic(path: string, value: LoreDocument): void {
  const metadata = {
    schemaVersion: value.schemaVersion,
    id: value.id,
    type: value.type,
    title: value.title,
    characterIds: value.characterIds,
    eventIds: value.eventIds,
    createdAt: value.createdAt,
    provenance: value.provenance,
    status: value.status,
    verificationStatus: value.verificationStatus,
    sourceReferences: value.sourceReferences,
    tags: value.tags,
    modifiedAt: value.modifiedAt,
    version: value.version,
  };
  const content = `---\n${JSON.stringify(metadata, null, 2)}\n---\n\n${value.content}\n`;
  mkdirSync(dirname(path), { recursive: true });
  const temporary = join(dirname(path), `.${randomUUID()}.tmp`);
  writeFileSync(temporary, content, "utf8");
  renameSync(temporary, path);
}

function parseLoreFile(raw: string): unknown {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  if (!match) throw new Error("Missing JSON frontmatter delimiters.");
  const metadata = JSON.parse(match[1]!) as unknown;
  const content = (match[2] ?? "").trim();
  if (typeof metadata !== "object" || metadata === null || Array.isArray(metadata)) {
    throw new Error("Frontmatter must be a JSON object.");
  }
  return { ...(metadata as Record<string, unknown>), content };
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export type { PersonaChangeProposal };