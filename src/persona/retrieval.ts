// Deterministic persona retrieval over persona files.
//
// All results are read-only and retain provenance. Contradictory or competing
// records are returned as separate items; nothing is collapsed into an
// invented fact. No embeddings, vector database, or external service is used.

import {
  type CharacterRecord,
  type EvidenceReference,
  type LoreDocument,
  type PersonaEvent,
  type Provenance,
  type VerificationStatus,
} from "./types.js";
import type { PersonaRepository } from "./repository.js";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const MIN_TERM_LENGTH = 2;

const SEARCHABLE_SOURCE_TYPES: readonly ("character" | "lore" | "event" | "relationship")[] = [
  "character",
  "lore",
  "event",
  "relationship",
];

export interface PersonaSearchOptions {
  sourceTypes?: readonly ("character" | "lore" | "event" | "relationship")[];
  characterId?: string | null;
  eventId?: string | null;
  status?: string | null;
  verificationStatus?: VerificationStatus | null;
  limit?: number | null;
  offset?: number | null;
}

export interface PersonaSearchItem {
  sourceType: "character" | "lore" | "event" | "relationship";
  sourceRecordId: string;
  sourceSystem: "persona";
  record: unknown;
  provenance: Provenance;
  evidenceRefs: readonly EvidenceReference[];
  timestamp: number;
  relevanceScore: number;
  verificationStatus: VerificationStatus;
  trustLevel: "untrusted";
  sourcePath: string | null;
}

export interface PersonaSearchResult {
  query: string;
  items: PersonaSearchItem[];
  total: number;
  limitations: string[];
}

export function normalizeLimit(limit?: number | null): number {
  if (limit === undefined || limit === null) return DEFAULT_LIMIT;
  if (!Number.isInteger(limit) || limit < 1) return DEFAULT_LIMIT;
  return Math.min(limit, MAX_LIMIT);
}

export function normalizeOffset(offset?: number | null): number {
  return offset !== undefined && offset !== null && Number.isInteger(offset) && offset >= 0
    ? offset
    : 0;
}

export class PersonaRetrievalService {
  private readonly repository: PersonaRepository | null;

  constructor(options: { repository?: PersonaRepository | null } = {}) {
    this.repository = options.repository ?? null;
  }

  isAvailable(): boolean {
    return this.repository !== null;
  }

  search(query: string, options: PersonaSearchOptions = {}): PersonaSearchResult {
    const limitations: string[] = [];
    const repository = this.repository;
    if (!repository) {
      limitations.push("persona_repository_unavailable");
      return { query: query ?? "", items: [], total: 0, limitations };
    }

    const normalizedQuery = (query ?? "").trim();
    const sourceTypes = options.sourceTypes ?? SEARCHABLE_SOURCE_TYPES;
    const limit = normalizeLimit(options.limit);
    const offset = normalizeOffset(options.offset);
    const terms = tokenize(normalizedQuery);
    let total = 0;

    const rawItems: Array<{ item: PersonaSearchItem; score: number }> = [];
    const seen = new Set<string>();

    for (const sourceType of sourceTypes) {
      let sourceItems: unknown[];
      if (sourceType === "character") {
        const listing = repository.listCharacters();
        if (!listing.ok) continue;
        sourceItems = listing.items;
      } else if (sourceType === "lore") {
        const listing = repository.listLore();
        if (!listing.ok) continue;
        sourceItems = listing.items;
      } else if (sourceType === "event") {
        const listing = repository.listEvents();
        if (!listing.ok) continue;
        sourceItems = listing.items;
      } else {
        const listing = repository.listRelationships();
        if (!listing.ok) continue;
        sourceItems = listing.items;
      }

      for (const record of sourceItems) {
        const recordId = recordIdOf(record);
        const key = `${sourceType}:${recordId}`;
        if (seen.has(key)) continue;
        seen.add(key);

      const score = scoreRecord(record, sourceType, terms, normalizedQuery);
      if (score <= 0 && terms.length > 0) continue;

      const item = buildItem(record, sourceType);
      if (!item) continue;
      item.relevanceScore = score;

      const filters = applyFilters(item, sourceType, options);
        if (!filters.ok) continue;
        rawItems.push({ item, score });
      }
    }

    total = rawItems.length;
    rawItems.sort((a, b) => b.score - a.score || a.item.timestamp - b.item.timestamp || a.item.sourceRecordId.localeCompare(b.item.sourceRecordId));
    const page = rawItems.slice(offset, offset + limit).map(({ item }) => item);

    return { query: normalizedQuery, items: page, total, limitations };
  }

  searchById(recordId: string, options: PersonaSearchOptions = {}): PersonaSearchResult {
    return this.search(recordId, { sourceTypes: SEARCHABLE_SOURCE_TYPES, ...options });
  }
}

function recordIdOf(record: unknown): string {
  const typed = record as { id?: string };
  return typeof typed.id === "string" ? typed.id : "";
}

function buildItem(record: unknown, sourceType: "character" | "lore" | "event" | "relationship"): PersonaSearchItem | null {
  const recordId = recordIdOf(record);
  if (!recordId) return null;
  const provenance = recordProvenance(record);
  const timestamp = recordTimestamp(record);
  const verificationStatus = recordVerificationStatus(record);
  return {
    sourceType,
    sourceRecordId: recordId,
    sourceSystem: "persona",
    record,
    provenance,
    evidenceRefs: recordEvidenceRefs(record),
    timestamp,
    relevanceScore: 0,
    verificationStatus,
    trustLevel: "untrusted",
    sourcePath: provenance.sourcePath,
  };
}

function recordProvenance(record: unknown): Provenance {
  const typed = record as { provenance?: Provenance };
  return typed.provenance ?? {
    sourceId: recordIdOf(record),
    sourceType: "system",
    recordedAt: 0,
    recordedBy: "persona_retrieval",
    verified: false,
    contentHash: null,
    sourcePath: null,
  };
}

function recordTimestamp(record: unknown): number {
  const typed = record as { createdAt?: number; timestamp?: number };
  return typeof typed.createdAt === "number" ? typed.createdAt : typeof typed.timestamp === "number" ? typed.timestamp : 0;
}

function recordVerificationStatus(record: unknown): VerificationStatus {
  const typed = record as { verificationStatus?: string };
  return ["verified", "unverified", "disputed", "proposed"].includes(typed.verificationStatus ?? "")
    ? (typed.verificationStatus as VerificationStatus)
    : "unverified";
}

function recordEvidenceRefs(record: unknown): EvidenceReference[] {
  const typed = record as { evidenceRefs?: unknown };
  return Array.isArray(typed.evidenceRefs) ? [...typed.evidenceRefs] : [];
}

function applyFilters(
  item: PersonaSearchItem,
  sourceType: "character" | "lore" | "event" | "relationship",
  options: PersonaSearchOptions,
): { ok: boolean } {
  if (options.characterId !== undefined && options.characterId !== null) {
    const record = item.record as { characterId?: string; id?: string; sourceCharacterId?: string; targetCharacterId?: string };
    const isCharacter = record.id === options.characterId || record.characterId === options.characterId;
    const related =
      sourceType === "relationship"
        ? (record.sourceCharacterId === options.characterId || record.targetCharacterId === options.characterId)
        : false;
    if (!isCharacter && !related) return { ok: false };
  }
  if (options.eventId !== undefined && options.eventId !== null) {
    const record = item.record as { eventIds?: readonly string[]; id?: string };
    if (
      record.id !== options.eventId &&
      !(Array.isArray(record.eventIds) && record.eventIds.includes(options.eventId as string))
    ) {
      return { ok: false };
    }
  }
  if (options.status !== undefined && options.status !== null) {
    const record = item.record as { status?: string };
    if (record.status !== options.status) return { ok: false };
  }
  if (
    options.verificationStatus !== undefined &&
    options.verificationStatus !== null
  ) {
    const record = item.record as { verificationStatus?: string };
    if (record.verificationStatus !== options.verificationStatus) return { ok: false };
  }
  return { ok: true };
}

function tokenize(query: string): string[] {
  return query
    .toLowerCase()
    .split(/[^A-Za-z0-9]+/)
    .filter((token) => token.length >= MIN_TERM_LENGTH);
}

function scoreRecord(
  record: unknown,
  sourceType: "character" | "lore" | "event" | "relationship",
  terms: string[],
  normalizedQuery: string,
): number {
  const haystack = searchableText(record, sourceType).toLowerCase();
  if (!haystack) return 0;

  if (normalizedQuery.length > 0) {
    const id = recordIdOf(record).toLowerCase();
    if (id === normalizedQuery || id.startsWith(normalizedQuery)) return 1.0;
    if (haystack.includes(normalizedQuery)) return 0.9;
  }

  if (terms.length === 0) return 0;
  let matched = 0;
  for (const term of terms) {
    if (haystack.includes(term)) matched += 1;
  }
  return matched / terms.length;
}

function searchableText(record: unknown, sourceType: string): string {
  const parts: string[] = [];
  const add = (value: unknown) => {
    if (value === null || value === undefined) return;
    if (typeof value === "string") parts.push(value);
    else if (typeof value === "number" || typeof value === "boolean") parts.push(String(value));
    else if (Array.isArray(value)) value.forEach(add);
    else if (typeof value === "object") Object.values(value).forEach(add);
  };

  if (sourceType === "character") {
    const typed = record as CharacterRecord;
    add(typed.id);
    add(typed.displayName);
    add(typed.identityDescription);
    add(typed.characterType);
    Object.values(typed.traits).forEach(add);
    Object.values(typed.behavioralCharacteristics).forEach(add);
    add(typed.communicationPreferences.preferredLanguage);
    Object.values(typed.attributes).forEach(add);
  } else if (sourceType === "lore") {
    const typed = record as LoreDocument;
    add(typed.id);
    add(typed.type);
    add(typed.title);
    add(typed.content);
    add(typed.tags);
  } else if (sourceType === "event") {
    const typed = record as PersonaEvent;
    add(typed.id);
    add(typed.eventType);
    add(typed.description);
    add(typed.participants);
    add(typed.eventType);
  } else if (sourceType === "relationship") {
    const typed = record as Record<string, unknown>;
    add(typed.id);
    add(typed.relationshipType);
    add(typed.sourceCharacterId);
    add(typed.targetCharacterId);
    Object.values(typed.attributes ?? {}).forEach(add);
  }
  return parts.join(" ");
}
