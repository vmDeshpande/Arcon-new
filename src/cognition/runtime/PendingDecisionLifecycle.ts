import { randomUUID } from "node:crypto";

import type { EventBus } from "../../core/EventBus.js";
import { OutcomeEvaluator } from "../decision/OutcomeEvaluator.js";
import {
  PendingDecisionStore,
  type PendingDecisionRegistration,
  type PendingDecisionRegistrationResult,
  type PendingDecisionRecord,
  type PendingInconclusiveReason,
} from "../decision/PendingDecisionStore.js";
import type { TemporalEvidenceAdapter } from "../decision/TemporalEvidenceAdapter.js";
import type {
  OutcomeCategory,
  OutcomeEvaluationInput,
  SequenceContinuity,
} from "../decision/types.js";
import {
  DEFAULT_EVIDENCE_LIMITS,
  type EvidenceBundle,
  type ReasoningResult,
} from "../reasoning/types.js";

// M14c-C pending-decision lifecycle processor: for each already-pending
// decision, retrieve genuinely later evidence exclusively through the
// M14c-B TemporalEvidenceAdapter (strict timestamp > decision.createdAt,
// bounded window, honest continuity), then apply the existing
// OutcomeEvaluator with the decision-bound original context. This module
// adds no temporal rule of its own and reimplements no evaluator logic.
//
// Per-invocation algorithm (called once per newly persisted observation,
// before the current observation's own decision is registered):
// 1. Snapshot the pending list (registration order).
// 2. Per decision: retrieve temporal evidence with the store's
//    evidenceWindow limit. Episodes already processed for this decision are
//    the only ones skipped; if there are no new episodes, nothing is
//    evaluated and the wait count does not move (duplicate delivery and
//    unchanged storage are therefore no-ops).
// 3. With new episodes: evaluate once via OutcomeEvaluator, passing the
//    decision-bound original bundle/reasoning snapshot and the temporal
//    continuity verbatim. Only after the evaluator returns successfully are
//    the new episodes marked processed and the record updated.
// 4. Terminal categories (success, partial_success, failure,
//    not_applicable) remove the record exactly once after the feedback is
//    captured and a single DECISION_EVALUATED event publication is
//    attempted through the injected EventBus. Publication failure is
//    isolated (mirroring DECISION_MADE handling): the captured feedback in
//    the returned outcome stands and the record is tombstoned.
// 5. Non-terminal categories (inconclusive, awaiting_evidence) retain the
//    record — unless this evaluation reached the configured wait limit, in
//    which case the decision expires as inconclusive with reason
//    observation_limit_reached. The final allowed observation always gets
//    its evaluation first.
//
// Any per-decision failure (adapter, evaluator, bundle assembly, store
// update) is isolated to that decision: its record and processed-evidence
// state are left untouched and other pending decisions still process. No
// outcome is synthesized from missing evidence: absent/filtered/unknown
// temporal evidence can only retain or expire a decision as inconclusive.

export type PendingProcessingStatus = "terminal" | "expired" | "retained" | "failed";

export interface PendingDecisionProcessingOutcome {
  decisionId: string;
  status: PendingProcessingStatus;
  category: OutcomeCategory | null;
  continuity: SequenceContinuity | null;
  reason: PendingInconclusiveReason | "terminal_evaluation" | "evaluation_failed" | null;
  feedbackId: string | null;
  newEpisodeCount: number;
  waitCount: number;
  eventPublished: boolean;
  error: string | null;
}

export interface PendingDecisionRegistrationOutcome {
  status: PendingDecisionRegistrationResult["status"];
  reason: string | null;
  message: string;
  decisionId: string | null;
}

export interface PendingDecisionLifecycleLike {
  processPendingDecisions(args: { now: number }): PendingDecisionProcessingOutcome[];
  registerDecision(args: PendingDecisionRegistration): PendingDecisionRegistrationOutcome;
}

export interface PendingDecisionLifecycleDeps {
  store: PendingDecisionStore;
  temporalAdapter: Pick<TemporalEvidenceAdapter, "retrieveAfterDecision">;
  outcomeEvaluator: Pick<OutcomeEvaluator, "evaluate">;
  events?: Pick<EventBus, "publish">;
}

const TERMINAL_CATEGORIES = new Set<OutcomeCategory>([
  "success",
  "partial_success",
  "failure",
  "not_applicable",
]);

export class PendingDecisionLifecycle implements PendingDecisionLifecycleLike {
  private readonly store: PendingDecisionStore;
  private readonly temporalAdapter: PendingDecisionLifecycleDeps["temporalAdapter"];
  private readonly outcomeEvaluator: PendingDecisionLifecycleDeps["outcomeEvaluator"];
  private readonly events: PendingDecisionLifecycleDeps["events"];

  constructor(deps: PendingDecisionLifecycleDeps) {
    if (!deps || typeof deps !== "object") {
      throw new Error("PendingDecisionLifecycle requires a deps object.");
    }
    if (!deps.store || typeof deps.store.list !== "function" || typeof deps.store.register !== "function") {
      throw new Error("PendingDecisionLifecycle requires a PendingDecisionStore.");
    }
    if (!deps.temporalAdapter || typeof deps.temporalAdapter.retrieveAfterDecision !== "function") {
      throw new Error("PendingDecisionLifecycle requires a TemporalEvidenceAdapter-compatible source.");
    }
    if (!deps.outcomeEvaluator || typeof deps.outcomeEvaluator.evaluate !== "function") {
      throw new Error("PendingDecisionLifecycle requires an OutcomeEvaluator-compatible evaluator.");
    }
    this.store = deps.store;
    this.temporalAdapter = deps.temporalAdapter;
    this.outcomeEvaluator = deps.outcomeEvaluator;
    this.events = deps.events;
  }

  registerDecision(args: PendingDecisionRegistration): PendingDecisionRegistrationOutcome {
    try {
      const result = this.store.register(args);
      return {
        status: result.status,
        reason: result.reason,
        message: result.message,
        decisionId: result.decisionId,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        status: "rejected",
        reason: "lifecycle_failure",
        message: `Pending decision registration failed unexpectedly: ${message}`,
        decisionId: null,
      };
    }
  }

  processPendingDecisions(args: { now: number }): PendingDecisionProcessingOutcome[] {
    if (!args || typeof args.now !== "number" || !Number.isFinite(args.now)) {
      throw new Error("PendingDecisionLifecycle.processPendingDecisions requires a finite now timestamp.");
    }
    const outcomes: PendingDecisionProcessingOutcome[] = [];
    for (const record of this.store.list()) {
      outcomes.push(this.processOne(record, args.now));
    }
    return outcomes;
  }

  private processOne(record: PendingDecisionRecord, now: number): PendingDecisionProcessingOutcome {
    const base: PendingDecisionProcessingOutcome = {
      decisionId: record.decisionId,
      status: "failed",
      category: null,
      continuity: null,
      reason: null,
      feedbackId: null,
      newEpisodeCount: 0,
      waitCount: record.waitCount,
      eventPublished: false,
      error: null,
    };
    try {
      const temporal = this.temporalAdapter.retrieveAfterDecision(record.decision, {
        limit: this.store.getConfig().evidenceWindow,
      });
      base.continuity = temporal.continuity;
      const processed = new Set(record.processedEpisodeIds);
      const newEpisodes = temporal.episodes.filter((e) => !processed.has(e.id));
      base.newEpisodeCount = newEpisodes.length;
      if (newEpisodes.length === 0) {
        return { ...base, status: "retained", reason: "no_new_later_evidence" };
      }

      const subsequentBundle = this.buildSubsequentBundle(temporal.episodes, temporal.continuity, temporal.limitReached, now);
      const reasoningResult = this.pickBoundReasoningResult(record);
      const evaluationInput: OutcomeEvaluationInput = {
        decision: structuredClone(record.decision),
        originalBundle: structuredClone(record.originalBundle),
        subsequentBundle,
        continuity: temporal.continuity,
      };
      if (reasoningResult) evaluationInput.reasoningResult = reasoningResult;
      const feedback = this.outcomeEvaluator.evaluate(evaluationInput);

      const waitCount = this.store.recordProcessedEpisodes(
        record.decisionId,
        newEpisodes.map((e) => e.id),
      );
      if (waitCount === null) {
        throw new Error(`Pending decision ${record.decisionId} disappeared during processing.`);
      }
      base.waitCount = waitCount;
      base.category = feedback.category;
      base.feedbackId = feedback.id;

      const isTerminal = TERMINAL_CATEGORIES.has(feedback.category);
      const expired =
        !isTerminal && waitCount >= this.store.getConfig().maxWaitObservations;
      const reason: PendingDecisionProcessingOutcome["reason"] = isTerminal
        ? "terminal_evaluation"
        : expired
          ? "observation_limit_reached"
          : this.retainedReason(feedback.category, temporal.continuity, temporal.diagnostics.malformedDroppedCount);

      if (!isTerminal) {
        this.store.updateAfterEvaluation(record.decisionId, {
          continuity: temporal.continuity,
          category: feedback.category,
          reason: reason as PendingInconclusiveReason,
          at: now,
          limitations: feedback.limitations,
        });
      }

      if (isTerminal || expired) {
        const eventPublished = this.publishOutcome(
          record,
          isTerminal ? "terminal" : "expired",
          feedback,
          temporal.continuity,
          reason === "observation_limit_reached" ? reason : null,
          waitCount,
          now,
        );
        this.store.markTerminal(record.decisionId);
        return {
          ...base,
          status: isTerminal ? "terminal" : "expired",
          reason,
          eventPublished,
        };
      }

      return { ...base, status: "retained", reason };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`Pending decision processing failed for decision ${record.decisionId}:`, error);
      return { ...base, status: "failed", reason: "evaluation_failed", error: message };
    }
  }

  private retainedReason(
    category: OutcomeCategory,
    continuity: SequenceContinuity,
    malformedDroppedCount: number,
  ): PendingInconclusiveReason {
    if (category === "awaiting_evidence") return "awaiting_evidence";
    if (malformedDroppedCount > 0) return "malformed_evidence";
    if (continuity === "filtered") return "filtered_history";
    if (continuity === "unknown") return "unknown_continuity";
    return "insufficient_evidence";
  }

  private pickBoundReasoningResult(record: PendingDecisionRecord): ReasoningResult | undefined {
    const boundIds = new Set(record.decision.reasoningResultIds ?? []);
    const bound = record.reasoningResults.filter((r) => boundIds.has(r.id));
    if (bound.length === 0) return undefined;
    const conclusionIds = record.selectedCandidate.conclusionIds ?? [];
    let pool = bound;
    if (conclusionIds.length > 0) {
      const withConclusions = bound.filter((r) =>
        conclusionIds.every((id) => (r.conclusions ?? []).some((c) => c.id === id)),
      );
      if (withConclusions.length > 0) pool = withConclusions;
    }
    pool = [...pool].sort((a, b) => a.id.localeCompare(b.id));
    return structuredClone(pool[0]);
  }

  private buildSubsequentBundle(
    episodes: PendingDecisionRecord["originalBundle"]["episodes"],
    continuity: SequenceContinuity,
    limitReached: boolean,
    now: number,
  ): EvidenceBundle {
    return {
      retrievalId: randomUUID(),
      retrievedAt: now,
      goal: null,
      currentEpisode: null,
      episodes: structuredClone(episodes),
      semanticKnowledge: [],
      patterns: [],
      concepts: [],
      consolidatedMemories: [],
      workingMemoryEntries: [],
      references: episodes.map((e) => ({
        source: "episodic" as const,
        sourceId: e.id,
        retrievedAt: now,
      })),
      sourceStatus: [],
      limitations: [
        `Subsequent bundle assembled by PendingDecisionLifecycle from the TemporalEvidenceAdapter result (continuity=${continuity}, truncated=${limitReached}); no relevance filtering was applied by the lifecycle.`,
      ],
      limits: { ...DEFAULT_EVIDENCE_LIMITS },
    };
  }

  private publishOutcome(
    record: PendingDecisionRecord,
    status: "terminal" | "expired",
    feedback: { id: string; category: OutcomeCategory; laterEpisodeIds: string[]; limitations: string[] },
    continuity: SequenceContinuity,
    expiryReason: string | null,
    waitCount: number,
    now: number,
  ): boolean {
    if (!this.events) return false;
    try {
      this.events.publish({
        id: randomUUID(),
        type: "DECISION_EVALUATED",
        timestamp: now,
        payload: {
          decisionId: record.decisionId,
          candidateId: record.selectedCandidate.id,
          candidateType: record.selectedCandidate.type,
          feedbackId: feedback.id,
          category: feedback.category,
          status,
          reason: expiryReason,
          continuity,
          waitCount,
          laterEpisodeIds: [...feedback.laterEpisodeIds],
          limitations: feedback.limitations.slice(0, 20),
        },
      });
      return true;
    } catch (error) {
      console.error(
        `Pending decision DECISION_EVALUATED publication failed for decision ${record.decisionId}:`,
        error,
      );
      return false;
    }
  }
}
