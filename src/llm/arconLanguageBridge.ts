// Bridge module connecting Arcon's production cognitive runtime to the
// LanguageInterface via CognitiveContextProvider.
//
// The bridge owns the observation call: it subscribes to Arcon's
// OBSERVATION_RECEIVED event to track the current observation, then provides
// a CognitiveContextProvider that reads genuine cognitive evidence
// (evidence bundle, reasoning results, deterministic decision) from Arcon
// state without calling Arcon.observe() and without mutating any cognitive
// store.
//
// Turn lifecycle: observe() -> converse() -> turn complete.
// After converse() completes, the turn is marked complete so a subsequent
// converse() without a new observe() returns context_unavailable (stale
// context prevention).
//
// Authoritative boundary: the bridge never mutates WorkingMemory,
// EpisodicMemory, SemanticMemory, goals, or any Arcon store. It never calls
// Arcon.observe(). It never creates goals or subgoals. It never overrides
// DecisionSystem — it only reads the deterministic candidate type for
// correlation with shadow proposals.

import { Arcon } from "../core/Arcon.js";
import type { Observation } from "../core/types.js";
import type { EvidenceBundle, EvidenceRetrievalRequest, ReasoningResult } from "../cognition/reasoning/types.js";
import type { Goal } from "../cognition/goals/GoalSystem.js";
import type { CandidateActionType } from "../cognition/decision/types.js";
import type { Episode } from "../memory/EpisodicMemory.js";
import type { PersonaContext } from "../persona/contextCompiler.js";
import { PersonaContextCompiler } from "../persona/contextCompiler.js";
import { PersonaRepository } from "../persona/repository.js";
import { PersonaRetrievalService } from "../persona/retrieval.js";
import { DEFAULT_PERSONA_ROOT } from "../persona/paths.js";

import {
  LanguageInterface,
  type CognitiveContextProvider,
  type ConversationRequest,
  type ConversationResponse,
  type CognitiveContextRequest,
  type ModelProposal,
} from "./languageInterface.js";

export interface PersonaIntegrationConfig {
  enabled: boolean;
  root?: string;
  maxTokens?: number;
  personaLimit?: number;
  repository?: PersonaRepository;
  retrieval?: PersonaRetrievalService;
  compiler?: PersonaContextCompiler;
}

export interface ArconLanguageBridgeOptions {
  arcon: Arcon;
  languageInterface?: LanguageInterface;
  repoRoot?: string;
  persona?: PersonaIntegrationConfig;
}

export interface BridgeProposeResult {
  ok: boolean;
  proposal: ModelProposal | null;
  reason?: string;
  parsed?: "direct" | "extracted" | "failed";
  rawText?: string;
  latencyMs?: number;
  deterministicAgreement?: boolean | null;
}

export class ArconLanguageBridge {
  private readonly arcon: Arcon;
  private readonly languageInterface: LanguageInterface;
  private readonly repoRoot: string;
  private readonly personaEnabled: boolean;
  private readonly personaRepository: PersonaRepository | null;
  private readonly personaRetrieval: PersonaRetrievalService | null;
  private readonly personaCompiler: PersonaContextCompiler | null;
  private readonly personaMaxTokens: number;
  private readonly personaLimit: number;

  private currentObservation: Observation | null = null;
  private turnComplete = false;
  private currentDeterministicCandidateType: CandidateActionType | null = null;

  constructor(opts: ArconLanguageBridgeOptions) {
    this.arcon = opts.arcon;
    this.languageInterface =
      opts.languageInterface ??
      new LanguageInterface({
        repoRoot: opts.repoRoot ?? process.cwd(),
        cognitiveContextProvider: this.cognitiveContextProvider,
      });
    this.repoRoot = opts.repoRoot ?? process.cwd();

    const personaConfig = opts.persona ?? { enabled: false };
    this.personaEnabled = personaConfig.enabled === true;
    this.personaMaxTokens = personaConfig.maxTokens ?? 1200;
    this.personaLimit = personaConfig.personaLimit ?? 20;

    if (this.personaEnabled) {
      let repository = personaConfig.repository ?? null;
      let retrieval = personaConfig.retrieval ?? null;
      let compiler = personaConfig.compiler ?? null;
      if (!repository) {
        try {
          const created = new PersonaRepository({ root: personaConfig.root ?? DEFAULT_PERSONA_ROOT });
          if (!created.isInitialized()) {
            created.initialize();
          }
          repository = created;
        } catch (error) {
          console.error(
            "Persona integration is enabled but the persona repository could not be opened; persona context will be unavailable.",
            error instanceof Error ? error.message : String(error),
          );
          this.personaEnabled = false;
        }
      }
      if (this.personaEnabled && !retrieval && repository) {
        retrieval = new PersonaRetrievalService({ repository });
      }
      if (this.personaEnabled && !compiler && retrieval && repository) {
        compiler = new PersonaContextCompiler({
          retrieval,
          repository,
        });
      }
      this.personaRepository = repository;
      this.personaRetrieval = retrieval;
      this.personaCompiler = compiler;
    } else {
      this.personaRepository = null;
      this.personaRetrieval = null;
      this.personaCompiler = null;
    }

    // Arcon's own OBSERVATION_RECEIVED handler is subscribed in the
    // constructor and runs first, persisting the episode before this
    // subscriber fires. The episode is available in episodic memory by the
    // time this handler runs.
    this.arcon.events.subscribe<Observation>("OBSERVATION_RECEIVED", (event) => {
      this.currentObservation = event.payload;
      this.turnComplete = false;
    });
  }

  /** Read-only cognitive context provider for LanguageInterface. */
  get cognitiveContextProvider(): CognitiveContextProvider {
    return async (input) => {
      if (this.turnComplete || !this.currentObservation) {
        return null;
      }

      const observation = this.currentObservation;

      // Look up the most recent episode(s) persisted by Arcon's observe
      // pipeline. The most recent is the current episode; the second most
      // recent supplies previous-pattern context for sequence projection.
      const episodes = this.arcon.episodicMemory.getByTimestampRange(0, Date.now(), {
        limit: 2,
      });
      const episode = episodes[0] ?? undefined;
      const previousEpisode = episodes.length > 1 ? episodes[1] : undefined;

      let bundle: EvidenceBundle | null = null;
      try {
        const retrieveRequest: EvidenceRetrievalRequest = {
          patternIds: episode?.patternId ? [episode.patternId] : [],
        };
        if (episode) {
          retrieveRequest.currentEpisode = episode;
          retrieveRequest.episodeId = episode.id;
        }
        bundle = this.arcon.evidenceRetriever.retrieve(retrieveRequest);
      } catch {
        bundle = null;
      }

      const reasoningResults: ReasoningResult[] = this.runReasoning(bundle, episode, previousEpisode);

      // Read active goals (read-only access to Arcon state; not included in
      // the provider return because CognitiveContextProvider does not carry
      // goals — they are supplied via CognitiveContextRequest in propose()).
      const activeGoals: readonly Goal[] = this.arcon.goals.getActiveGoals();
      void activeGoals;

      let deterministicCandidateType: CandidateActionType | null = null;
      try {
        const decisionSystem = this.arcon.cognitiveRuntime.decisionSystem;
        if (decisionSystem && bundle) {
          const decision = decisionSystem.decide({ bundle, reasoningResults });
          deterministicCandidateType = decision.selectedCandidate.type;
        }
      } catch {
        deterministicCandidateType = null;
      }
      this.currentDeterministicCandidateType = deterministicCandidateType;

      // Persona context is read-only and compiled per turn. Missing or invalid
      // persona data degrades safely: cognitive context is still returned.
      let personaContext: PersonaContext | null = null;
      if (this.personaEnabled && this.personaCompiler && bundle) {
        try {
          personaContext = this.personaCompiler.compile({
            query: input?.message ?? observation.source ?? observation.id,
            currentEpisode: bundle.currentEpisode ?? null,
            nativeEvidence: bundle,
            workingMemoryEntries: bundle.workingMemoryEntries,
            maxTokens: this.personaMaxTokens,
            personaLimit: this.personaLimit,
            includePersona: true,
          });
        } catch {
          personaContext = null;
        }
      }

      return {
        observation,
        bundle,
        reasoningResults,
        personaContext,
      };
    };
  }

  /** Get the deterministic candidate type for the current turn (null if none). */
  getDeterministicCandidateType(): CandidateActionType | null {
    return this.currentDeterministicCandidateType;
  }

  private runReasoning(bundle: EvidenceBundle | null, episode: Episode | undefined, previousEpisode: Episode | undefined): ReasoningResult[] {
    if (!bundle) {
      return [];
    }

    const engine = this.arcon.reasoningEngine;
    const results: ReasoningResult[] = [];
    const run = (fn: () => ReasoningResult): void => {
      try {
        results.push(fn());
      } catch {
        // Isolate reasoning failures; one failed operation does not discard others.
      }
    };

    const knowledge = bundle.semanticKnowledge ?? [];
    const subjects = [...new Set(knowledge.map((k) => k.subject))].sort();
    const traverseSubjects = subjects.length > 0 ? subjects : episode?.patternId ? [episode.patternId] : [];
    for (const subjectId of traverseSubjects) {
      run(() => engine.traverseRelationships(bundle, { subjectId }));
    }

    run(() =>
      engine.identifyContradictions(bundle, episode?.patternId ? { subjectId: episode.patternId } : {}),
    );

    const claims = new Map<string, { subject: string; predicate: string; object: string }>();
    for (const item of knowledge) {
      claims.set(JSON.stringify([item.subject, item.predicate, item.object]), {
        subject: item.subject,
        predicate: item.predicate,
        object: item.object,
      });
    }
    for (const claim of [...claims.values()].sort((a, b) =>
      a.subject === b.subject
        ? a.predicate === b.predicate
          ? a.object.localeCompare(b.object)
          : a.predicate.localeCompare(b.predicate)
        : a.subject.localeCompare(b.subject),
    )) {
      run(() => engine.assessEvidenceStrength(bundle, claim));
    }

    if (knowledge.length >= 2) {
      const byId = [...knowledge].sort((a, b) => a.id.localeCompare(b.id));
      run(() =>
        engine.compareEvidence(bundle, { knowledgeIdA: byId[0]!.id, knowledgeIdB: byId[1]!.id }),
      );
    }

    if (episode?.patternId && bundle.patterns.some((p) => p.id === episode.patternId)) {
      run(() => engine.findSimilarPatterns(bundle, { patternId: episode.patternId! }));
    }

    if (previousEpisode?.patternId) {
      run(() =>
        engine.projectSequence(bundle, {
          previousPatternId: previousEpisode.patternId,
          previousPatternId2: null,
        }),
      );
    }

    return results;
  }

  /** Process a conversation turn. Delegates to LanguageInterface.converse(),
   * which internally invokes the cognitive context provider. Marks the turn
   * complete afterward to prevent stale context reuse.
   */
  async converse(request: ConversationRequest): Promise<ConversationResponse> {
    try {
      return await this.languageInterface.converse(request);
    } finally {
      this.turnComplete = true;
      this.currentDeterministicCandidateType = null;
    }
  }

  /** Request a shadow proposal with deterministic agreement. Computes the
   * deterministic candidate type via DecisionSystem over the supplied bundle
   * and reasoning results, then passes it to LanguageInterface.propose() for
   * correlation with the shadow model output.
   */
  async propose(request: CognitiveContextRequest): Promise<BridgeProposeResult> {
    let deterministicCandidateType: CandidateActionType | null = null;
    if (request.bundle) {
      try {
        const decisionSystem = this.arcon.cognitiveRuntime.decisionSystem;
        if (decisionSystem) {
          const decision = decisionSystem.decide({
            bundle: request.bundle,
            reasoningResults: [...(request.reasoningResults ?? [])],
          });
          deterministicCandidateType = decision.selectedCandidate.type;
        }
      } catch {
        deterministicCandidateType = null;
      }
    }

    return this.languageInterface.propose(request, deterministicCandidateType);
  }

  /** Gracefully shut down the model worker. Idempotent. */
  async shutdown(): Promise<void> {
    await this.languageInterface.shutdown();
  }
}
