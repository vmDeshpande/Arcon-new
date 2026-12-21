// Unified retrieval orchestration over existing cognitive memory and persona
// sources. It never mutates memory and never replaces the source systems.

import { randomUUID } from "node:crypto";

import type { EvidenceBundle, EvidenceRetrievalLimits, EvidenceRetrievalRequest } from "../cognition/reasoning/types.js";
import type { Episode } from "../memory/EpisodicMemory.js";
import type { PersonaSearchItem } from "./retrieval.js";
import { PersonaRetrievalService } from "./retrieval.js";

export interface UnifiedRetrievalRequest {
  query: string;
  patternIds?: readonly string[];
  conceptIds?: readonly string[];
  workingMemoryEntryIds?: readonly string[];
  episodeId?: string;
  currentEpisode?: Episode | null;
  limits?: {
    maxEpisodes?: number;
    maxSemanticKnowledge?: number;
    maxPatterns?: number;
    maxConcepts?: number;
    maxConsolidatedMemories?: number;
    maxWorkingMemoryEntries?: number;
  };
  personaLimit?: number;
  includePersona?: boolean;
}

export interface UnifiedSourceStatus {
  source: string;
  status: "ok" | "unavailable" | "error";
  retrievedCount: number;
  message?: string;
}

export interface UnifiedRetrievalResult {
  retrievalId: string;
  retrievedAt: number;
  query: string;
  nativeEvidence: EvidenceBundle | null;
  personaItems: PersonaSearchItem[];
  sourceStatus: UnifiedSourceStatus[];
  limitations: string[];
}

export class UnifiedRetrievalService {
  private readonly evidenceRetriever: { retrieve(request: EvidenceRetrievalRequest): EvidenceBundle } | null;
  private readonly personaRetrieval: PersonaRetrievalService;

  constructor(options: {
    evidenceRetriever?: { retrieve(request: EvidenceRetrievalRequest): EvidenceBundle } | null;
    personaRetrieval?: PersonaRetrievalService | null;
  }) {
    this.evidenceRetriever = options.evidenceRetriever ?? null;
    this.personaRetrieval = options.personaRetrieval ?? new PersonaRetrievalService();
  }

  retrieve(request: UnifiedRetrievalRequest): UnifiedRetrievalResult {
    const retrievedAt = Date.now();
    const limitations: string[] = [];
    const sourceStatus: UnifiedSourceStatus[] = [];

    const nativeRequest = {
      patternIds: request.patternIds as string[] | undefined,
      conceptIds: request.conceptIds as string[] | undefined,
      workingMemoryEntryIds: request.workingMemoryEntryIds as string[] | undefined,
      episodeId: request.episodeId,
      currentEpisode: request.currentEpisode ?? undefined,
      limits: request.limits as Partial<EvidenceRetrievalLimits> | undefined,
    } as EvidenceRetrievalRequest;

    let nativeEvidence: EvidenceBundle | null = null;
    if (this.evidenceRetriever) {
      try {
        nativeEvidence = this.evidenceRetriever.retrieve(nativeRequest);
        for (const status of nativeEvidence.sourceStatus) {
          sourceStatus.push({
            source: status.source,
            status: status.status === "ok" ? "ok" : status.status === "error" ? "error" : "unavailable",
            retrievedCount: status.retrievedCount,
            ...(status.message !== undefined ? { message: status.message } : {}),
          });
        }
        limitations.push(...nativeEvidence.limitations);
      } catch (error) {
        sourceStatus.push({
          source: "cognitive_memory",
          status: "error",
          retrievedCount: 0,
          message: error instanceof Error ? error.message : String(error),
        });
        limitations.push("Cognitive memory retrieval failed; persona-only results are still available.");
      }
    } else {
      sourceStatus.push({
        source: "cognitive_memory",
        status: "unavailable",
        retrievedCount: 0,
        message: "EvidenceRetriever is not configured.",
      });
      limitations.push("Cognitive memory retriever is not configured.");
    }

    const personaItems: PersonaSearchItem[] = [];
    if (request.includePersona !== false && this.personaRetrieval.isAvailable()) {
      const personaResult = this.personaRetrieval.search(request.query, {
        limit: request.personaLimit ?? null,
      });
      personaItems.push(...personaResult.items);
      limitations.push(...personaResult.limitations);
      sourceStatus.push({
        source: "persona",
        status: "ok",
        retrievedCount: personaItems.length,
      });
    } else {
      sourceStatus.push({
        source: "persona",
        status: "unavailable",
        retrievedCount: 0,
        message: "Persona retrieval is disabled or unavailable.",
      });
    }

    return {
      retrievalId: randomUUID(),
      retrievedAt,
      query: request.query,
      nativeEvidence,
      personaItems,
      sourceStatus,
      limitations,
    };
  }
}