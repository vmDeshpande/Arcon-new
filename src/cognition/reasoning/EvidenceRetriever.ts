import { randomUUID } from "node:crypto";

import type { EpisodicMemory, Episode } from "../../memory/EpisodicMemory.js";
import type { SemanticMemory, SemanticKnowledge } from "../../memory/SemanticMemory.js";
import type { PatternStore, StoredPattern } from "../../memory/PatternStore.js";
import type { ConceptFormation, Concept } from "../concept-formation/ConceptFormation.js";
import type { MemoryConsolidation, ConsolidatedMemory } from "../../memory/MemoryConsolidation.js";
import type { WorkingMemory, WorkspaceEntry } from "../../memory/WorkingMemory.js";
import type { GoalSystem } from "../goals/GoalSystem.js";
import type { Goal } from "../goals/GoalSystem.js";
import {
  DEFAULT_EVIDENCE_LIMITS,
  type EvidenceBundle,
  type EvidenceReference,
  type EvidenceRetrievalLimits,
  type EvidenceRetrievalRequest,
  type EvidenceSourceKind,
  type EvidenceSourceStatus,
} from "./types.js";

export interface EvidenceRetrieverSources {
  episodicMemory?: EpisodicMemory;
  semanticMemory?: SemanticMemory;
  patternStore?: PatternStore;
  conceptFormation?: ConceptFormation;
  memoryConsolidation?: MemoryConsolidation;
  workingMemory?: WorkingMemory;
  goalSystem?: GoalSystem;
}

export interface EvidenceRetrieverOptions {
  limits?: Partial<EvidenceRetrievalLimits>;
  now?: () => number;
}

// Read-only, bounded evidence collection over Arcon's existing memory
// systems. Every source is queried independently: a failure or absence in
// one source is recorded in the bundle (sourceStatus/limitations) and
// logged, never converted into fabricated empty knowledge, and does not
// prevent retrieval from the remaining sources.
//
// Retrieval is relevance-seeded only (goal target, current episode,
// explicit ids). Sources without a targeted query API are not full-scanned:
// PatternStore.loadAll() and SemanticMemory.getAll() are deliberately not
// used, and SemanticMemory has no getByObject query, so semantic relevance
// is by subject id and by a goal's recorded evidence knowledge ids.
export class EvidenceRetriever {
  private readonly sources: EvidenceRetrieverSources;
  private readonly defaultLimits: EvidenceRetrievalLimits;
  private readonly now: () => number;

  constructor(sources: EvidenceRetrieverSources = {}, options: EvidenceRetrieverOptions = {}) {
    this.sources = sources;
    this.defaultLimits = this.validateLimits({ ...DEFAULT_EVIDENCE_LIMITS, ...options.limits });
    this.now = options.now ?? Date.now;
  }

  retrieve(request: EvidenceRetrievalRequest = {}): EvidenceBundle {
    const limits = this.validateLimits({ ...this.defaultLimits, ...request.limits });
    this.validateRequestIds(request);
    const retrievedAt = this.now();
    const limitations: string[] = [];
    const sourceStatus: EvidenceSourceStatus[] = [];

    // Resolve goal/current episode first so ID-based requests seed from the
    // resolved objects' targets/patterns, not only from request.goal /
    // request.currentEpisode.
    const goal = this.resolveGoal(request, retrievedAt, limitations, sourceStatus);
    const { episode: currentEpisode, lookupStatus: episodeLookupStatus } = this.resolveCurrentEpisode(
      request,
      limitations,
    );

    const patternIdSeeds = this.collectPatternSeeds(request, goal, currentEpisode, limitations);
    const conceptIdSeeds = this.collectConceptSeeds(request, goal);

    // One bounded expansion: concepts containing a seeded pattern contribute
    // their member patterns as additional pattern seeds.
    const memberPatternIds = this.expandPatternSeedsViaConcepts(patternIdSeeds, limitations);
    for (const id of memberPatternIds) {
      if (!patternIdSeeds.includes(id)) patternIdSeeds.push(id);
    }

    const episodes = this.retrieveEpisodes(
      patternIdSeeds,
      currentEpisode,
      limits,
      limitations,
      sourceStatus,
      episodeLookupStatus,
    );
    const semanticKnowledge = this.retrieveSemanticKnowledge(
      patternIdSeeds,
      conceptIdSeeds,
      goal,
      limits,
      limitations,
      sourceStatus,
    );
    const patterns = this.retrievePatterns(patternIdSeeds, limits, sourceStatus);
    const concepts = this.retrieveConcepts(conceptIdSeeds, patternIdSeeds, limits, sourceStatus);
    const consolidatedMemories = this.retrieveConsolidated(patternIdSeeds, limits, sourceStatus);
    const workingMemoryEntries = this.retrieveWorkingMemory(
      this.validateIdList(request.workingMemoryEntryIds, "workingMemoryEntryIds"),
      patternIdSeeds,
      goal,
      currentEpisode,
      limits,
      sourceStatus,
    );

    const references: EvidenceReference[] = [
      ...episodes.map((e) => this.ref("episodic", e.id, retrievedAt)),
      ...semanticKnowledge.map((k) => this.ref("semantic", k.id, retrievedAt)),
      ...patterns.map((p) => this.ref("pattern", p.id, retrievedAt)),
      ...concepts.map((c) => this.ref("concept", c.id, retrievedAt)),
      ...consolidatedMemories.map((m) => this.ref("consolidated", m.id, retrievedAt)),
      ...workingMemoryEntries.map((w) => this.ref("working_memory", w.id, retrievedAt)),
      ...(goal ? [this.ref("goal", goal.id, retrievedAt)] : []),
      ...(currentEpisode ? [this.ref("episodic", currentEpisode.id, retrievedAt)] : []),
    ];
    const dedupedReferences = this.dedupeReferences(references);

    return {
      retrievalId: randomUUID(),
      retrievedAt,
      goal,
      currentEpisode,
      episodes,
      semanticKnowledge,
      patterns,
      concepts,
      consolidatedMemories,
      workingMemoryEntries,
      references: dedupedReferences,
      sourceStatus,
      limitations,
      limits,
    };
  }

  retrieveForGoal(goal: Goal, currentEpisode?: Episode, limits?: Partial<EvidenceRetrievalLimits>): EvidenceBundle {
    if (!goal || typeof goal !== "object" || typeof goal.id !== "string") {
      throw new Error("retrieveForGoal requires a goal with a string id.");
    }
    const request: EvidenceRetrievalRequest = { goal };
    if (currentEpisode) request.currentEpisode = currentEpisode;
    if (limits) request.limits = limits;
    return this.retrieve(request);
  }

  private ref(source: EvidenceSourceKind, sourceId: string, retrievedAt: number): EvidenceReference {
    return { source, sourceId, retrievedAt };
  }

  private dedupeReferences(references: EvidenceReference[]): EvidenceReference[] {
    const seen = new Set<string>();
    const result: EvidenceReference[] = [];
    for (const reference of references) {
      const key = `${reference.source}:${reference.sourceId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(reference);
    }
    result.sort((a, b) =>
      a.source === b.source ? a.sourceId.localeCompare(b.sourceId) : a.source.localeCompare(b.source),
    );
    return result;
  }

  private validateLimits(limits: EvidenceRetrievalLimits): EvidenceRetrievalLimits {
    const keys: (keyof EvidenceRetrievalLimits)[] = [
      "maxEpisodes",
      "maxSemanticKnowledge",
      "maxPatterns",
      "maxConcepts",
      "maxConsolidatedMemories",
      "maxWorkingMemoryEntries",
    ];
    for (const key of keys) {
      const value = limits[key];
      if (!Number.isInteger(value) || value < 0 || value > 1000) {
        throw new Error(`Evidence limit ${key} must be an integer between 0 and 1000.`);
      }
    }
    return { ...limits };
  }

  private validateIdList(ids: string[] | undefined, field: string): string[] {
    if (ids === undefined) return [];
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string" || id.length === 0)) {
      throw new Error(`${field} must be an array of non-empty strings.`);
    }
    return [...new Set(ids)].sort();
  }

  private validateRequestIds(request: EvidenceRetrievalRequest): void {
    if (request.goalId !== undefined && (typeof request.goalId !== "string" || request.goalId.length === 0)) {
      throw new Error("goalId must be a non-empty string when supplied.");
    }
    if (request.episodeId !== undefined && (typeof request.episodeId !== "string" || request.episodeId.length === 0)) {
      throw new Error("episodeId must be a non-empty string when supplied.");
    }
    // Validate all ID lists up front so malformed requests are rejected as
    // invalid input, not misreported as per-source failures.
    this.validateIdList(request.patternIds, "patternIds");
    this.validateIdList(request.conceptIds, "conceptIds");
    this.validateIdList(request.workingMemoryEntryIds, "workingMemoryEntryIds");
  }

  private collectPatternSeeds(
    request: EvidenceRetrievalRequest,
    goal: Goal | null,
    currentEpisode: Episode | null,
    limitations: string[],
  ): string[] {
    const seeds = new Set<string>(this.validateIdList(request.patternIds, "patternIds"));
    if (goal) {
      if (goal.target.kind === "pattern") seeds.add(goal.target.id);
      for (const id of goal.target.relatedPatternIds) seeds.add(id);
    }
    if (currentEpisode?.patternId) seeds.add(currentEpisode.patternId);
    if (seeds.size === 0) {
      limitations.push(
        "No pattern seeds were supplied or derivable from goal/current episode; pattern-scoped sources were not queried.",
      );
    }
    return [...seeds].sort();
  }

  private collectConceptSeeds(request: EvidenceRetrievalRequest, goal: Goal | null): string[] {
    const seeds = new Set<string>(this.validateIdList(request.conceptIds, "conceptIds"));
    if (goal) {
      if (goal.target.kind === "concept") seeds.add(goal.target.id);
      for (const id of goal.target.relatedConceptIds) seeds.add(id);
    }
    return [...seeds].sort();
  }

  private runSource<T>(
    source: EvidenceSourceKind,
    available: boolean,
    sourceStatus: EvidenceSourceStatus[],
    fn: () => T,
    emptyValue: T,
  ): T {
    if (!available) {
      sourceStatus.push({ source, status: "unavailable", retrievedCount: 0, message: `${source} source not configured` });
      return emptyValue;
    }
    try {
      const value = fn();
      const count = Array.isArray(value) ? value.length : value ? 1 : 0;
      sourceStatus.push({ source, status: "ok", retrievedCount: count });
      return value;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`EvidenceRetriever: ${source} retrieval failed: ${message}`);
      sourceStatus.push({ source, status: "error", retrievedCount: 0, message });
      return emptyValue;
    }
  }

  private resolveGoal(
    request: EvidenceRetrievalRequest,
    _retrievedAt: number,
    limitations: string[],
    sourceStatus: EvidenceSourceStatus[],
  ): Goal | null {
    if (request.goal) {
      sourceStatus.push({ source: "goal", status: "ok", retrievedCount: 1 });
      return structuredClone(request.goal);
    }
    if (!request.goalId) {
      sourceStatus.push({ source: "goal", status: "ok", retrievedCount: 0 });
      return null;
    }
    if (!this.sources.goalSystem) {
      sourceStatus.push({ source: "goal", status: "unavailable", retrievedCount: 0, message: "goalSystem not configured" });
      limitations.push(`Goal ${request.goalId} could not be loaded: goalSystem source unavailable.`);
      return null;
    }
    try {
      const goal = this.sources.goalSystem.get(request.goalId);
      if (!goal) {
        sourceStatus.push({ source: "goal", status: "not_found", retrievedCount: 0, message: `goal not found: ${request.goalId}` });
        limitations.push(`Goal not found: ${request.goalId}.`);
        return null;
      }
      sourceStatus.push({ source: "goal", status: "ok", retrievedCount: 1 });
      return structuredClone(goal);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`EvidenceRetriever: goal retrieval failed: ${message}`);
      sourceStatus.push({ source: "goal", status: "error", retrievedCount: 0, message });
      limitations.push(`Goal ${request.goalId} could not be loaded due to a retrieval error.`);
      return null;
    }
  }

  private resolveCurrentEpisode(
    request: EvidenceRetrievalRequest,
    limitations: string[],
  ): { episode: Episode | null; lookupStatus: EvidenceSourceStatus | null } {
    if (request.currentEpisode) {
      return { episode: structuredClone(request.currentEpisode), lookupStatus: null };
    }
    if (!request.episodeId) return { episode: null, lookupStatus: null };
    if (!this.sources.episodicMemory) {
      limitations.push(`Episode ${request.episodeId} could not be loaded: episodic source unavailable.`);
      return {
        episode: null,
        lookupStatus: { source: "episodic", status: "unavailable", retrievedCount: 0, message: "episodic source not configured" },
      };
    }
    try {
      const episode = this.sources.episodicMemory.get(request.episodeId);
      if (!episode) {
        limitations.push(`Episode not found: ${request.episodeId}.`);
        return {
          episode: null,
          lookupStatus: { source: "episodic", status: "not_found", retrievedCount: 0, message: `episode not found: ${request.episodeId}` },
        };
      }
      return { episode, lookupStatus: null };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`EvidenceRetriever: episodic episode lookup failed: ${message}`);
      limitations.push(`Episode ${request.episodeId} could not be loaded due to a retrieval error.`);
      return {
        episode: null,
        lookupStatus: { source: "episodic", status: "error", retrievedCount: 0, message },
      };
    }
  }

  private expandPatternSeedsViaConcepts(
    patternSeeds: string[],
    limitations: string[],
  ): string[] {
    const formation = this.sources.conceptFormation;
    if (!formation || patternSeeds.length === 0) return [];
    const members = new Set<string>();
    const failed: string[] = [];
    for (const patternId of patternSeeds) {
      try {
        const concept = formation.getConceptForPattern(patternId);
        if (concept) {
          for (const memberId of concept.memberPatternIds) members.add(memberId);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`EvidenceRetriever: concept expansion failed for pattern ${patternId}: ${message}`);
        failed.push(patternId);
      }
    }
    if (failed.length > 0) {
      limitations.push(`Concept expansion failed for pattern(s): ${failed.join(", ")}.`);
    }
    return [...members].sort();
  }

  private retrieveEpisodes(
    patternSeeds: string[],
    currentEpisode: Episode | null,
    limits: EvidenceRetrievalLimits,
    limitations: string[],
    sourceStatus: EvidenceSourceStatus[],
    lookupStatus: EvidenceSourceStatus | null,
  ): Episode[] {
    const memory = this.sources.episodicMemory;
    if (!memory) {
      sourceStatus.push({
        source: "episodic",
        status: "unavailable",
        retrievedCount: 0,
        message: lookupStatus?.message ?? "episodic source not configured",
      });
      return [];
    }
    try {
      const episodes = this.collectEpisodes(memory, patternSeeds, currentEpisode, limits);
      if (lookupStatus) {
        // Single episodic status entry merging the current-episode lookup
        // outcome with related-episode retrieval.
        sourceStatus.push({ ...lookupStatus, retrievedCount: episodes.length });
      } else {
        sourceStatus.push({ source: "episodic", status: "ok", retrievedCount: episodes.length });
      }
      return episodes;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`EvidenceRetriever: episodic retrieval failed: ${message}`);
      sourceStatus.push({
        source: "episodic",
        status: "error",
        retrievedCount: 0,
        message: lookupStatus ? `${lookupStatus.message}; related retrieval also failed: ${message}` : message,
      });
      return [];
    }
  }

  private collectEpisodes(
    memory: EpisodicMemory,
    patternSeeds: string[],
    currentEpisode: Episode | null,
    limits: EvidenceRetrievalLimits,
  ): Episode[] {
    if (limits.maxEpisodes === 0 || patternSeeds.length === 0) return [];
    const byId = new Map<string, Episode>();
    for (const patternId of patternSeeds) {
      const remaining = limits.maxEpisodes - byId.size;
      if (remaining <= 0) break;
      for (const episode of memory.getByPatternId(patternId, { limit: remaining })) {
        if (currentEpisode && episode.id === currentEpisode.id) continue;
        if (!byId.has(episode.id)) byId.set(episode.id, episode);
      }
    }
    return [...byId.values()]
      .sort((a, b) => (b.timestamp - a.timestamp) || b.id.localeCompare(a.id))
      .slice(0, limits.maxEpisodes);
  }

  private retrieveSemanticKnowledge(
    patternSeeds: string[],
    conceptSeeds: string[],
    goal: Goal | null,
    limits: EvidenceRetrievalLimits,
    limitations: string[],
    sourceStatus: EvidenceSourceStatus[],
  ): SemanticKnowledge[] {
    const memory = this.sources.semanticMemory;
    return this.runSource("semantic", Boolean(memory), sourceStatus, () => {
      if (limits.maxSemanticKnowledge === 0) return [];
      const byId = new Map<string, SemanticKnowledge>();
      let truncated = false;

      // Explicit goal evidence ids take priority over subject-based queries
      // so the goal's own recorded evidence is not starved by the limit.
      if (goal) {
        for (const knowledgeId of goal.evidenceKnowledgeIds) {
          if (byId.size >= limits.maxSemanticKnowledge) {
            truncated = true;
            break;
          }
          const item = memory!.get(knowledgeId);
          if (item && !byId.has(item.id)) byId.set(item.id, item);
        }
      }

      const subjects = [...new Set([...patternSeeds, ...conceptSeeds])].sort();
      for (let i = 0; i < subjects.length; i++) {
        if (byId.size >= limits.maxSemanticKnowledge) {
          truncated = true;
          break;
        }
        const remaining = limits.maxSemanticKnowledge - byId.size;
        for (const item of memory!.getBySubject(subjects[i]!, { limit: remaining })) {
          if (!byId.has(item.id)) byId.set(item.id, item);
        }
      }

      if (truncated) {
        limitations.push(
          `Semantic knowledge retrieval was truncated by the maxSemanticKnowledge limit (${limits.maxSemanticKnowledge}); not all relevant knowledge is included.`,
        );
      }
      return [...byId.values()]
        .sort((a, b) => (b.updatedAt - a.updatedAt) || b.id.localeCompare(a.id))
        .slice(0, limits.maxSemanticKnowledge);
    }, []);
  }

  private retrievePatterns(
    patternSeeds: string[],
    limits: EvidenceRetrievalLimits,
    sourceStatus: EvidenceSourceStatus[],
  ): StoredPattern[] {
    const store = this.sources.patternStore;
    return this.runSource("pattern", Boolean(store), sourceStatus, () => {
      if (limits.maxPatterns === 0) return [];
      const patterns: StoredPattern[] = [];
      for (const patternId of [...patternSeeds].sort()) {
        if (patterns.length >= limits.maxPatterns) break;
        const pattern = store!.getPattern(patternId);
        if (pattern) patterns.push(pattern);
      }
      return patterns;
    }, []);
  }

  private retrieveConcepts(
    conceptSeeds: string[],
    patternSeeds: string[],
    limits: EvidenceRetrievalLimits,
    sourceStatus: EvidenceSourceStatus[],
  ): Concept[] {
    const formation = this.sources.conceptFormation;
    return this.runSource("concept", Boolean(formation), sourceStatus, () => {
      if (limits.maxConcepts === 0) return [];
      const byId = new Map<string, Concept>();
      for (const conceptId of [...conceptSeeds].sort()) {
        if (byId.size >= limits.maxConcepts) break;
        const concept = formation!.getConcept(conceptId);
        if (concept) byId.set(concept.id, concept);
      }
      for (const patternId of patternSeeds) {
        if (byId.size >= limits.maxConcepts) break;
        const concept = formation!.getConceptForPattern(patternId);
        if (concept && !byId.has(concept.id)) byId.set(concept.id, concept);
      }
      return [...byId.values()].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    }, []);
  }

  private retrieveConsolidated(
    patternSeeds: string[],
    limits: EvidenceRetrievalLimits,
    sourceStatus: EvidenceSourceStatus[],
  ): ConsolidatedMemory[] {
    const memory = this.sources.memoryConsolidation;
    return this.runSource("consolidated", Boolean(memory), sourceStatus, () => {
      if (limits.maxConsolidatedMemories === 0 || patternSeeds.length === 0) return [];
      const byId = new Map<string, ConsolidatedMemory>();
      for (const patternId of patternSeeds) {
        const remaining = limits.maxConsolidatedMemories - byId.size;
        if (remaining <= 0) break;
        for (const item of memory!.getByPatternId(patternId, remaining)) {
          if (!byId.has(item.id)) byId.set(item.id, item);
        }
      }
      return [...byId.values()]
        .sort((a, b) => (b.consolidatedAt - a.consolidatedAt) || b.id.localeCompare(a.id))
        .slice(0, limits.maxConsolidatedMemories);
    }, []);
  }

  private retrieveWorkingMemory(
    explicitIds: string[],
    patternSeeds: string[],
    goal: Goal | null,
    currentEpisode: Episode | null,
    limits: EvidenceRetrievalLimits,
    sourceStatus: EvidenceSourceStatus[],
  ): WorkspaceEntry[] {
    const memory = this.sources.workingMemory;
    return this.runSource("working_memory", Boolean(memory), sourceStatus, () => {
      if (limits.maxWorkingMemoryEntries === 0) return [];
      const byId = new Map<string, WorkspaceEntry>();
      for (const id of explicitIds) {
        if (byId.size >= limits.maxWorkingMemoryEntries) break;
        const entry = memory!.get(id);
        if (entry) byId.set(entry.id, structuredClone(entry));
      }
      if (byId.size < limits.maxWorkingMemoryEntries) {
        const seedSet = new Set(patternSeeds);
        const observationId = currentEpisode?.observation.id;
        for (const entry of memory!.getAll()) {
          if (byId.size >= limits.maxWorkingMemoryEntries) break;
          if (byId.has(entry.id)) continue;
          const contentGoalId =
            entry.content !== null && typeof entry.content === "object" && "goalId" in entry.content
              ? String((entry.content as Record<string, unknown>).goalId)
              : null;
          const relevant =
            entry.patternIds.some((id) => seedSet.has(id)) ||
            (observationId !== undefined && entry.sourceObservationId === observationId) ||
            (goal !== null && contentGoalId === goal.id);
          if (relevant) byId.set(entry.id, structuredClone(entry));
        }
      }
      return [...byId.values()]
        .sort((a, b) => (b.createdAt - a.createdAt) || b.id.localeCompare(a.id))
        .slice(0, limits.maxWorkingMemoryEntries);
    }, []);
  }
}
