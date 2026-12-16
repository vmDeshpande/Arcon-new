import type { Episode } from "../../memory/EpisodicMemory.js";
import type { WorkingMemory } from "../../memory/WorkingMemory.js";
import type { EvidenceRetriever } from "../reasoning/EvidenceRetriever.js";
import type { ReasoningEngine } from "../reasoning/ReasoningEngine.js";
import type {
  DecisionResult,
  EvaluatedCandidate,
  FocusAttentionCandidate,
  GatherEvidenceCandidate,
  InvestigateRelationshipCandidate,
  InvestigateUncertaintyCandidate,
  RetrieveMemoryCandidate,
} from "../decision/types.js";
import type {
  EvidenceBundle,
  EvidenceReference,
  EvidenceRetrievalRequest,
  ReasoningResult,
} from "../reasoning/types.js";
import type { PendingDecisionRegistrationOutcome } from "./PendingDecisionLifecycle.js";

// M14c-D internal intention handlers: the smallest controlled execution
// layer over selected decisions. Handlers run only through this dispatcher,
// only for candidates DecisionSystem marked eligible-and-selected, and only
// through verified existing Arcon APIs:
//
// - focus_attention: one bounded WorkingMemory "task_state" focus marker
//   (workspace store, capacity-bounded by WorkingMemory itself). The
//   AttentionSystem is deliberately NOT driven here: its only mutator,
//   process(observation), is observation-bound (it would create/advance
//   patterns and move centroids), so replaying it from a handler would
//   fabricate or double-count encounters. No pattern state is mutated.
// - retrieve_memory: one bounded EvidenceRetriever.retrieve() call seeded
//   by the decision's own targets. Read-only; results are reported in the
//   outcome with original provenance and are never written into memory or
//   presented as new observations.
// - investigate_relationship: ReasoningEngine.traverseRelationships over
//   the decision bundle (pure, depth-bounded). A stored relation is
//   reported only when an engine edge actually matches the candidate's
//   subject/predicate/object; anything else is insufficient_evidence.
// - investigate_uncertainty: ReasoningEngine.identifyContradictions plus,
//   when a unique claim resolvable from scoped bundle knowledge exists,
//   assessEvidenceStrength. Supporting and contradicting evidence stay
//   distinguishable; no conclusion is upgraded beyond the engine's ordinal
//   strength summary.
// - gather_evidence: prepares (but does not execute) a bounded
//   EvidenceRetriever request grounded in the decision context.
//   request_prepared is never reported as gathered evidence.
// - await_evidence: reachable only when DecisionSystem marks the candidate
//   eligible (the current fallback is eligible=false and is stopped at the
//   dispatcher gate). Performs no state change of its own: pending
//   maintenance remains solely the M14c-C registration path, whose outcome
//   is reported back through the dispatch context.
// - propose_subgoal: marker-only (M14c-E evaluated guarded creation and
//   reported BLOCKED: GoalSystem/CuriositySystem expose no subordinate
//   creation contract, so the existing M14c-A cognitive_result marker is
//   the only artifact; see docs/experiments/
//   M14C_E_GUARDED_SUBGOAL_CREATION_REPORT.md).
//
// Bounds: every operation is a single API call with config-validated limits
// (retrieval sizes, traversal depth, refs carried in the outcome), at most
// one handler execution per dispatch, and a bounded handled-decision
// dedupe set (FIFO) so the same decision cannot execute twice. Handlers
// never call Arcon.observe(), record episodes/predictions, recurse into
// dispatch, or touch filesystem/network/shell/tools. Missing capabilities
// yield an explicit "unsupported" outcome rather than a fabricated success.
// Any handler throw is caught by the dispatcher and returned as "failed";
// the dispatcher itself never throws for handler/input problems.

export interface InternalIntentionConfig {
  maxRetrievalEpisodes: number;
  maxRetrievalKnowledge: number;
  maxRelationshipDepth: number;
  maxPreparedPatternIds: number;
  maxEvidenceRefs: number;
  handledDecisionLimit: number;
}

export const DEFAULT_INTERNAL_INTENTION_CONFIG: InternalIntentionConfig = {
  maxRetrievalEpisodes: 10,
  maxRetrievalKnowledge: 10,
  maxRelationshipDepth: 2,
  maxPreparedPatternIds: 20,
  maxEvidenceRefs: 50,
  handledDecisionLimit: 1000,
};

const CONFIG_LIMITS: Record<keyof InternalIntentionConfig, { min: number; max: number }> = {
  maxRetrievalEpisodes: { min: 1, max: 1000 },
  maxRetrievalKnowledge: { min: 1, max: 1000 },
  maxRelationshipDepth: { min: 0, max: 10 },
  maxPreparedPatternIds: { min: 1, max: 1000 },
  maxEvidenceRefs: { min: 1, max: 1000 },
  handledDecisionLimit: { min: 1, max: 10000 },
};

export type InternalIntentionStatus =
  | "handled"
  | "request_prepared"
  | "unsupported"
  | "invalid_input"
  | "ineligible"
  | "insufficient_evidence"
  | "failed"
  | "marker_only"
  | "duplicate";

export interface InternalIntentionOutcome {
  decisionId: string | null;
  candidateId: string | null;
  intention: string | null;
  status: InternalIntentionStatus;
  summary: string;
  mutatedState: boolean;
  evidenceRefs: EvidenceReference[];
  limitations: string[];
  details: Record<string, unknown> | null;
}

export interface InternalIntentionInput {
  decision: DecisionResult;
  evaluated: EvaluatedCandidate | null;
  bundle: EvidenceBundle;
  reasoningResults: ReasoningResult[];
  episode: Episode;
  now: number;
  pendingRegistration?: PendingDecisionRegistrationOutcome | null;
}

export interface InternalIntentionDeps {
  workingMemory?: Pick<WorkingMemory, "add">;
  retriever?: Pick<EvidenceRetriever, "retrieve">;
  reasoningEngine?: Pick<
    ReasoningEngine,
    "traverseRelationships" | "identifyContradictions" | "assessEvidenceStrength"
  >;
}

const MAX_LIMITATIONS = 20;

export class InternalIntentionDispatcher {
  private readonly deps: InternalIntentionDeps;
  private readonly config: InternalIntentionConfig;
  private readonly handledDecisionIds = new Map<string, true>();

  constructor(deps: InternalIntentionDeps = {}, config: Partial<InternalIntentionConfig> = {}) {
    if (!deps || typeof deps !== "object" || !config || typeof config !== "object") {
      throw new Error("InternalIntentionDispatcher requires deps and config objects when supplied.");
    }
    const merged: InternalIntentionConfig = { ...DEFAULT_INTERNAL_INTENTION_CONFIG, ...config };
    for (const key of Object.keys(CONFIG_LIMITS) as (keyof InternalIntentionConfig)[]) {
      const value = merged[key];
      const { min, max } = CONFIG_LIMITS[key];
      if (!Number.isInteger(value) || value < min || value > max) {
        throw new Error(
          `InternalIntentionDispatcher config ${key} must be an integer between ${min} and ${max}; received ${String(value)}.`,
        );
      }
    }
    this.deps = deps;
    this.config = merged;
  }

  getConfig(): InternalIntentionConfig {
    return { ...this.config };
  }

  dispatch(input: InternalIntentionInput): InternalIntentionOutcome {
    const decisionId =
      input && typeof input === "object" && typeof input.decision?.id === "string" && input.decision.id.length > 0
        ? input.decision.id
        : null;
    const candidateId =
      input && typeof input === "object" && typeof input.decision?.selectedCandidate?.id === "string"
        ? input.decision.selectedCandidate.id
        : null;
    const intention =
      input && typeof input === "object" && typeof input.decision?.selectedCandidate?.type === "string"
        ? input.decision.selectedCandidate.type
        : null;

    try {
      const validation = this.validateInput(input);
      if (validation) {
        return this.outcome(input, "invalid_input", validation, false, [], null);
      }
      const { decision, evaluated } = input;
      if (
        !evaluated ||
        evaluated.candidate?.id !== decision.selectedCandidate.id ||
        evaluated.candidate?.type !== decision.selectedCandidate.type ||
        evaluated.disposition !== "selected" ||
        evaluated.eligible !== true
      ) {
        return this.outcome(
          input,
          "ineligible",
          `Selected candidate ${decision.selectedCandidate.id} (${decision.selectedCandidate.type}) is not eligible-and-selected under the DecisionSystem contract; no handler was executed.`,
          false,
          [],
          null,
        );
      }
      if (this.handledDecisionIds.has(decision.id)) {
        return this.outcome(
          input,
          "duplicate",
          `Decision ${decision.id} was already handled by this dispatcher in this process; it was not executed again.`,
          false,
          [],
          null,
        );
      }
      this.rememberHandled(decision.id);

      const intentionType: string = decision.selectedCandidate.type;
      switch (intentionType) {
        case "focus_attention":
          return this.handleFocus(input, decision.selectedCandidate as FocusAttentionCandidate);
        case "retrieve_memory":
          return this.handleRetrieveMemory(input, decision.selectedCandidate as RetrieveMemoryCandidate);
        case "investigate_relationship":
          return this.handleRelationship(input, decision.selectedCandidate as InvestigateRelationshipCandidate);
        case "investigate_uncertainty":
          return this.handleUncertainty(input, decision.selectedCandidate as InvestigateUncertaintyCandidate);
        case "gather_evidence":
          return this.handleGather(input, decision.selectedCandidate as GatherEvidenceCandidate);
        case "await_evidence":
          return this.handleAwait(input);
        case "propose_subgoal":
          return this.outcome(
            input,
            "marker_only",
            "propose_subgoal remains marker-only (M14c-E verdict: blocked — no subordinate creation contract in GoalSystem/CuriositySystem); no goal or subgoal was created.",
            false,
            decision.selectedCandidate.evidenceRefs ?? [],
            { marker: "cognitive_result (existing M14c-A marker)" },
          );
        default:
          return this.outcome(
            input,
            "unsupported",
            `Unknown intention "${intentionType}" has no registered handler; nothing was executed.`,
            false,
            [],
            null,
          );
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`Internal intention handler failed for decision ${decisionId ?? "unknown"}:`, error);
      return {
        decisionId,
        candidateId,
        intention,
        status: "failed",
        summary: `Intention handler failed: ${message}`,
        mutatedState: false,
        evidenceRefs: [],
        limitations: [`Handler failure isolated by InternalIntentionDispatcher: ${message}`],
        details: null,
      };
    }
  }

  private handleFocus(input: InternalIntentionInput, candidate: FocusAttentionCandidate): InternalIntentionOutcome {
    if (!this.deps.workingMemory) {
      return this.outcome(input, "unsupported", "focus_attention requires a WorkingMemory workspace API, which was not supplied; no focus marker was applied.", false, [], null);
    }
    const targetPatternId = candidate.targetPatternId;
    const targetConceptId = candidate.targetConceptId ?? null;
    if (typeof targetPatternId !== "string" || targetPatternId.length === 0) {
      return this.outcome(input, "invalid_input", "focus_attention requires a non-empty targetPatternId.", false, [], { targetPatternId: targetPatternId ?? null });
    }
    const patternKnown =
      input.bundle.patterns.some((p) => p.id === targetPatternId) ||
      input.bundle.episodes.some((e) => e.patternId === targetPatternId);
    const conceptKnown =
      targetConceptId === null || input.bundle.concepts.some((c) => c.id === targetConceptId);
    if (!patternKnown || !conceptKnown) {
      return this.outcome(
        input,
        "invalid_input",
        `Focus target ${targetPatternId}${targetConceptId ? ` / concept ${targetConceptId}` : ""} is not present in the decision evidence bundle; refusing to invent an attention target.`,
        false,
        [],
        { targetPatternId, targetConceptId, patternKnown, conceptKnown },
      );
    }
    const entry = this.deps.workingMemory.add({
      type: "task_state",
      content: {
        phase: "M14c-D focus marker (not an observation)",
        intention: "focus_attention",
        decisionId: input.decision.id,
        candidateId: candidate.id,
        targetPatternId,
        targetConceptId,
        evidenceRefs: candidate.evidenceRefs ?? [],
      },
      source: "cognitive-runtime-intention",
      sourceObservationId: input.episode.observation?.id ?? input.episode.id,
      patternIds: [targetPatternId],
      metadata: { decisionId: input.decision.id, candidateId: candidate.id, intention: "focus_attention" },
    });
    return this.outcome(
      input,
      "handled",
      `Focus marker applied in WorkingMemory for pattern ${targetPatternId}. This records internal focus only; no broader cognitive task is claimed and pattern/attention learning state was not modified.`,
      true,
      candidate.evidenceRefs ?? [],
      { workingMemoryEntryId: entry.id, targetPatternId, targetConceptId },
    );
  }

  private handleRetrieveMemory(input: InternalIntentionInput, candidate: RetrieveMemoryCandidate): InternalIntentionOutcome {
    if (!this.deps.retriever) {
      return this.outcome(input, "unsupported", "retrieve_memory requires the EvidenceRetriever API, which was not supplied; nothing was retrieved.", false, [], null);
    }
    const hasTarget =
      (typeof candidate.targetPatternId === "string" && candidate.targetPatternId.length > 0) ||
      (typeof candidate.targetConceptId === "string" && candidate.targetConceptId.length > 0) ||
      (Array.isArray(candidate.knowledgeIds) && candidate.knowledgeIds.length > 0);
    if (!hasTarget) {
      return this.outcome(input, "invalid_input", "retrieve_memory requires a target pattern, target concept, or knowledge ids.", false, [], null);
    }
    const request: EvidenceRetrievalRequest = {
      currentEpisode: input.episode,
      episodeId: input.episode.id,
      limits: {
        maxEpisodes: this.config.maxRetrievalEpisodes,
        maxSemanticKnowledge: this.config.maxRetrievalKnowledge,
      },
    };
    if (candidate.targetPatternId) request.patternIds = [candidate.targetPatternId];
    if (candidate.targetConceptId) request.conceptIds = [candidate.targetConceptId];
    const bundle = this.deps.retriever.retrieve(request);
    const refs = bundle.references ?? [];
    const hasBeyondSource =
      bundle.episodes.some((e) => e.id !== input.episode.id) ||
      bundle.semanticKnowledge.length > 0 ||
      bundle.concepts.length > 0 ||
      bundle.consolidatedMemories.length > 0 ||
      bundle.patterns.length > 0 ||
      bundle.workingMemoryEntries.length > 0;
    const details = {
      retrievalId: bundle.retrievalId,
      counts: {
        episodes: bundle.episodes.length,
        semanticKnowledge: bundle.semanticKnowledge.length,
        patterns: bundle.patterns.length,
        concepts: bundle.concepts.length,
        consolidatedMemories: bundle.consolidatedMemories.length,
        workingMemoryEntries: bundle.workingMemoryEntries.length,
      },
      sourceStatus: bundle.sourceStatus ?? [],
      limits: {
        maxEpisodes: this.config.maxRetrievalEpisodes,
        maxSemanticKnowledge: this.config.maxRetrievalKnowledge,
      },
    };
    if (!hasBeyondSource) {
      return this.outcome(input, "insufficient_evidence", "Targeted retrieval executed but returned no evidence beyond the source episode; source statuses are preserved in details.", false, refs, details);
    }
    return this.outcome(input, "handled", `Targeted retrieval returned bounded evidence (retrieval ${bundle.retrievalId}) with original provenance preserved; nothing was written to memory.`, false, refs, details);
  }

  private handleRelationship(input: InternalIntentionInput, candidate: InvestigateRelationshipCandidate): InternalIntentionOutcome {
    if (!this.deps.reasoningEngine) {
      return this.outcome(input, "unsupported", "investigate_relationship requires the ReasoningEngine traversal API, which was not supplied.", false, [], null);
    }
    const { subject, predicate, object } = candidate;
    if (
      typeof subject !== "string" || subject.length === 0 ||
      typeof predicate !== "string" || predicate.length === 0 ||
      typeof object !== "string" || object.length === 0
    ) {
      return this.outcome(input, "invalid_input", "investigate_relationship requires non-empty subject, predicate and object.", false, [], null);
    }
    const subjectKnown =
      input.bundle.semanticKnowledge.some((k) => k.subject === subject || k.object === subject) ||
      input.bundle.patterns.some((p) => p.id === subject) ||
      input.bundle.concepts.some((c) => c.id === subject);
    if (!subjectKnown) {
      return this.outcome(input, "insufficient_evidence", `Subject ${subject} is not present in the decision evidence bundle; no relationships were invented.`, false, [], { subject, predicate, object, subjectKnown: false });
    }
    const result = this.deps.reasoningEngine.traverseRelationships(input.bundle, {
      subjectId: subject,
      predicate,
      maxDepth: this.config.maxRelationshipDepth,
    });
    const edges = result.conclusions
      .filter((c) => c.kind === "relationship")
      .map((c) => {
        const d = c.details as { from: string; predicate: string; to: string; depth: number };
        return { from: d.from, predicate: d.predicate, to: d.to, depth: d.depth, conclusionId: c.id };
      });
    const matching = edges.filter((e) => e.from === subject && e.predicate === predicate && e.to === object);
    const refs = result.conclusions.flatMap((c) => c.evidenceRefs);
    const details = {
      subject, predicate, object,
      matchingEdgeCount: matching.length,
      edges: edges.slice(0, this.config.maxEvidenceRefs),
      reasoningResultId: result.id,
    };
    if (matching.length === 0) {
      return this.outcome(input, "insufficient_evidence", `Traversal found no stored ${subject} --${predicate}--> ${object} relationship in the decision bundle; found edges (if any) are listed without claiming the candidate relationship.`, false, refs, details);
    }
    return this.outcome(input, "handled", `Stored relationship ${subject} --${predicate}--> ${object} confirmed by ${matching.length} engine edge(s) over bundle evidence.`, false, refs, details);
  }

  private handleUncertainty(input: InternalIntentionInput, candidate: InvestigateUncertaintyCandidate): InternalIntentionOutcome {
    if (!this.deps.reasoningEngine) {
      return this.outcome(input, "unsupported", "investigate_uncertainty requires the ReasoningEngine contradiction/strength APIs, which were not supplied.", false, [], null);
    }
    const subject = candidate.subject ?? null;
    const predicate = candidate.predicate ?? null;
    const relatedKnowledgeIds = Array.isArray(candidate.relatedKnowledgeIds) ? candidate.relatedKnowledgeIds : [];
    const scoped = input.bundle.semanticKnowledge.filter(
      (k) =>
        (subject === null || k.subject === subject) &&
        (predicate === null || k.predicate === predicate) &&
        (relatedKnowledgeIds.length === 0 || relatedKnowledgeIds.includes(k.id)),
    );
    if (scoped.length === 0) {
      return this.outcome(input, "insufficient_evidence", "No bundle knowledge is scoped to the recorded uncertainty; uncertainty remains unresolved and no conclusion was drawn.", false, [], {
        uncertaintyKind: candidate.uncertaintyKind, subject, predicate, scopedKnowledgeIds: [],
      });
    }

    const contradictions = this.deps.reasoningEngine.identifyContradictions(input.bundle, {
      ...(subject !== null ? { subjectId: subject } : {}),
      ...(predicate !== null ? { predicate } : {}),
    });
    const refs: EvidenceReference[] = [...contradictions.conclusions.flatMap((c) => c.evidenceRefs)];

    let strength: Record<string, unknown> | null = null;
    const claimKeys = new Map<string, { subject: string; predicate: string; object: string }>();
    for (const k of scoped) {
      claimKeys.set(JSON.stringify([k.subject, k.predicate, k.object]), {
        subject: k.subject, predicate: k.predicate, object: k.object,
      });
    }
    if (claimKeys.size === 1) {
      const claim = [...claimKeys.values()][0]!;
      const assessed = this.deps.reasoningEngine.assessEvidenceStrength(input.bundle, claim);
      refs.push(...assessed.conclusions.flatMap((c) => c.evidenceRefs));
      const conclusion = assessed.conclusions.find((c) => c.kind === "evidence_strength");
      if (conclusion) {
        const d = conclusion.details as unknown as {
          level: string; supportingDistinctEpisodeCount: number; contradictingDistinctEpisodeCount: number;
          supportingEpisodeIds: string[]; contradictingEpisodeIds: string[]; matchingKnowledgeIds: string[];
        };
        strength = {
          claim, level: d.level,
          supportingDistinctEpisodeCount: d.supportingDistinctEpisodeCount,
          contradictingDistinctEpisodeCount: d.contradictingDistinctEpisodeCount,
          supportingEpisodeIds: d.supportingEpisodeIds.slice(0, this.config.maxEvidenceRefs),
          contradictingEpisodeIds: d.contradictingEpisodeIds.slice(0, this.config.maxEvidenceRefs),
          matchingKnowledgeIds: d.matchingKnowledgeIds,
        };
      }
    }

    const details = {
      uncertaintyKind: candidate.uncertaintyKind,
      subject, predicate,
      scopedKnowledgeIds: scoped.map((k) => k.id),
      contradictionConclusionIds: contradictions.conclusions.map((c) => c.id),
      strength,
    };
    const summary = contradictions.conclusions.length > 0
      ? `Uncertainty scoped to ${scoped.length} knowledge entr${scoped.length === 1 ? "y" : "ies"}: ${contradictions.conclusions.length} disputed/contradictory conclusion(s) preserved verbatim from the engine${strength ? `; ordinal strength is "${String(strength.level)}" (not a calibrated probability)` : ""}.`
      : `Uncertainty scoped to ${scoped.length} knowledge entr${scoped.length === 1 ? "y" : "ies"} with no disputed/contradictory conclusions found${strength ? `; ordinal strength is "${String(strength.level)}"` : " (multiple objects scoped; strength not assessed)"}. Uncertainty is reported, not resolved.`;
    return this.outcome(input, "handled", summary, false, refs, details);
  }

  private handleGather(input: InternalIntentionInput, candidate: GatherEvidenceCandidate): InternalIntentionOutcome {
    const relatedPatternIds = Array.isArray(candidate.relatedPatternIds) ? candidate.relatedPatternIds : [];
    const relatedKnowledgeIds = Array.isArray(candidate.relatedKnowledgeIds) ? candidate.relatedKnowledgeIds : [];
    if (relatedPatternIds.some((p) => typeof p !== "string" || p.length === 0) ||
        relatedKnowledgeIds.some((k) => typeof k !== "string" || k.length === 0)) {
      return this.outcome(input, "invalid_input", "gather_evidence related pattern/knowledge ids must be non-empty strings.", false, [], null);
    }
    if (relatedPatternIds.length > this.config.maxPreparedPatternIds) {
      return this.outcome(input, "invalid_input", `Prepared request exceeds the maximum of ${this.config.maxPreparedPatternIds} pattern ids; refusing to truncate silently.`, false, [], { requestedPatternIds: relatedPatternIds.length });
    }
    const knownPatterns = new Set<string>([
      ...input.bundle.patterns.map((p) => p.id),
      ...input.bundle.episodes.flatMap((e) => (e.patternId ? [e.patternId] : [])),
    ]);
    const knownKnowledge = new Set<string>(input.bundle.semanticKnowledge.map((k) => k.id));
    const resolvedPatternIds = relatedPatternIds.filter((p) => knownPatterns.has(p));
    const unresolvedPatternIds = relatedPatternIds.filter((p) => !knownPatterns.has(p));
    const resolvedKnowledgeIds = relatedKnowledgeIds.filter((k) => knownKnowledge.has(k));
    const unresolvedKnowledgeIds = relatedKnowledgeIds.filter((k) => !knownKnowledge.has(k));
    if (resolvedPatternIds.length === 0 && resolvedKnowledgeIds.length === 0 && !candidate.subject && !candidate.predicate && !candidate.object) {
      return this.outcome(input, "insufficient_evidence", "No resolvable pattern/knowledge target or subject/predicate/object was supplied; no evidence request could be grounded in the decision context.", false, candidate.evidenceRefs ?? [], {
        unresolvedPatternIds, unresolvedKnowledgeIds,
      });
    }
    const request = {
      decisionId: input.decision.id,
      candidateId: candidate.id,
      retrievalOperation: "EvidenceRetriever.retrieve (prepared, not executed)",
      episodeId: input.episode.id,
      patternIds: resolvedPatternIds,
      knowledgeIds: resolvedKnowledgeIds,
      subject: candidate.subject ?? null,
      predicate: candidate.predicate ?? null,
      object: candidate.object ?? null,
      limits: {
        maxEpisodes: this.config.maxRetrievalEpisodes,
        maxSemanticKnowledge: this.config.maxRetrievalKnowledge,
      },
    };
    return this.outcome(input, "request_prepared", "Bounded evidence request prepared from the decision context. Preparation is not proof that evidence was gathered; no retrieval was executed by this handler.", false, candidate.evidenceRefs ?? [], {
      request, unresolvedPatternIds, unresolvedKnowledgeIds,
    });
  }

  private handleAwait(input: InternalIntentionInput): InternalIntentionOutcome {
    const registration = input.pendingRegistration ?? null;
    if (registration && registration.status === "rejected") {
      return this.outcome(input, "failed", `await_evidence pending maintenance was rejected by the M14c-C lifecycle (${registration.reason ?? "unknown"}); the decision is not pending.`, false, [], {
        pendingRegistration: { status: registration.status, reason: registration.reason },
      });
    }
    return this.outcome(
      input,
      "handled",
      registration
        ? `await_evidence is maintained solely by the M14c-C PendingDecisionLifecycle (registration: ${registration.status}); this handler performed no additional state change and absence of evidence is not treated as failure.`
        : "await_evidence delegates pending maintenance solely to the M14c-C registration path (none supplied in this dispatch context); this handler performed no state change.",
      false,
      input.decision.selectedCandidate.evidenceRefs ?? [],
      { pendingRegistration: registration ? { status: registration.status, reason: registration.reason } : null },
    );
  }

  private validateInput(input: InternalIntentionInput): string | null {
    if (!input || typeof input !== "object") return "Internal intention dispatch requires an input object.";
    if (!input.decision || typeof input.decision !== "object" ||
        typeof input.decision.id !== "string" || input.decision.id.length === 0 ||
        !input.decision.selectedCandidate || typeof input.decision.selectedCandidate !== "object" ||
        typeof input.decision.selectedCandidate.id !== "string" || input.decision.selectedCandidate.id.length === 0 ||
        typeof input.decision.selectedCandidate.type !== "string" || input.decision.selectedCandidate.type.length === 0) {
      return "Dispatch requires a decision with a stable id and a selected candidate.";
    }
    if (!input.bundle || typeof input.bundle !== "object" || !Array.isArray(input.bundle.episodes) ||
        !Array.isArray(input.bundle.semanticKnowledge) || !Array.isArray(input.bundle.patterns)) {
      return "Dispatch requires an original evidence bundle.";
    }
    if (!input.episode || typeof input.episode !== "object" || typeof input.episode.id !== "string") {
      return "Dispatch requires the source episode.";
    }
    if (typeof input.now !== "number" || !Number.isFinite(input.now)) {
      return "Dispatch requires a finite now timestamp.";
    }
    return null;
  }

  private rememberHandled(decisionId: string): void {
    this.handledDecisionIds.set(decisionId, true);
    while (this.handledDecisionIds.size > this.config.handledDecisionLimit) {
      const oldest = this.handledDecisionIds.keys().next().value;
      if (oldest === undefined) break;
      this.handledDecisionIds.delete(oldest);
    }
  }

  private outcome(
    input: InternalIntentionInput,
    status: InternalIntentionStatus,
    summary: string,
    mutatedState: boolean,
    evidenceRefs: EvidenceReference[],
    details: Record<string, unknown> | null,
  ): InternalIntentionOutcome {
    const seen = new Set<string>();
    const refs: EvidenceReference[] = [];
    for (const r of evidenceRefs) {
      const key = `${r.source}:${r.sourceId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      refs.push(r);
      if (refs.length >= this.config.maxEvidenceRefs) break;
    }
    return {
      decisionId: input?.decision?.id ?? null,
      candidateId: input?.decision?.selectedCandidate?.id ?? null,
      intention: input?.decision?.selectedCandidate?.type ?? null,
      status,
      summary,
      mutatedState,
      evidenceRefs: refs,
      limitations: [summary].slice(0, MAX_LIMITATIONS),
      details,
    };
  }
}
