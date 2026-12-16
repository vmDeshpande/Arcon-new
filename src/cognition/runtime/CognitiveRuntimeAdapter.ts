import { randomUUID } from "node:crypto";

import { DecisionSystem } from "../decision/DecisionSystem.js";
import type { DecisionResult } from "../decision/types.js";
import type { EvidenceBundle, ReasoningResult } from "../reasoning/types.js";
import type {
  CognitiveRuntimeAdapterDeps,
  CognitiveRuntimeInput,
  CognitiveRuntimeResult,
} from "./types.js";

const MAX_PROCESSED_EPISODES = 1000;

// M14c-A: first runtime integration of M14a/M14b into Arcon.
//
// Runs after the existing observation pipeline (attention, concept
// formation, association, prediction, learning, episode persistence,
// semantic derivation, motivation/curiosity, goal lifecycle) has completed
// for the current observation. It reuses the already-persisted episode for
// bounded evidence retrieval, runs the ReasoningEngine operations the
// retrieved bundle supports, asks DecisionSystem to select an internal
// intention, records that intention as a WorkingMemory `cognitive_result`
// marker, and publishes DECISION_MADE.
//
// Marker-only: no intention is executed in this phase. No goal is created,
// no attention/workspace/goal state is mutated, no episode is recorded
// again, and PredictionSystem.observe() is never called here (the only
// prediction entry point used is the non-recording predictNext path inside
// ReasoningEngine.projectSequence).
//
// Failure isolation: onObservation never throws for substage failures.
// Each substage (retrieval, each reasoning operation, decision, marker,
// event publication) is isolated so Arcon.observe() always returns its
// normal workspace snapshot. Failures are reported in the returned result
// (status/stage/error/limitations) and logged via console.error following
// existing Arcon conventions.
export class CognitiveRuntimeAdapter {
  readonly decisionSystem: CognitiveRuntimeAdapterDeps["decisionSystem"];

  private readonly deps: CognitiveRuntimeAdapterDeps;
  private lastNow: number | null = null;
  private readonly processedEpisodeIds = new Set<string>();

  constructor(deps: CognitiveRuntimeAdapterDeps) {
    if (!deps || typeof deps !== "object") {
      throw new Error("CognitiveRuntimeAdapter requires a deps object.");
    }
    if (!deps.retriever || typeof deps.retriever.retrieve !== "function") {
      throw new Error("CognitiveRuntimeAdapter requires a retriever with retrieve().");
    }
    if (!deps.reasoningEngine) {
      throw new Error("CognitiveRuntimeAdapter requires a reasoningEngine.");
    }
    if (!deps.workingMemory || typeof deps.workingMemory.add !== "function") {
      throw new Error("CognitiveRuntimeAdapter requires a workingMemory with add().");
    }
    if (!deps.events || typeof deps.events.publish !== "function") {
      throw new Error("CognitiveRuntimeAdapter requires an events bus with publish().");
    }
    this.deps = deps;
    // The DecisionSystem clock is the adapter's monotonic observation-time
    // clock, so DecisionResult.createdAt is in the observation-timestamp
    // domain required by M14b's temporal cutoff rules. Date.now() is never
    // used to override observation time for decision creation.
    this.decisionSystem =
      deps.decisionSystem ?? new DecisionSystem({ now: () => this.lastNow ?? 0 });
  }

  // Current monotonic cognitive time: max finite observation timestamp seen
  // so far, or null before the first valid observation. Repeated timestamps
  // keep the same value; out-of-order (decreasing) timestamps never move it
  // backwards. No rejection policy is imposed on out-of-order input in
  // M14c-A; that remains a documented limitation for pending-decision work.
  now(): number | null {
    return this.lastNow;
  }

  onObservation(input: CognitiveRuntimeInput): CognitiveRuntimeResult {
    const base: CognitiveRuntimeResult = {
      status: "failed",
      observationId: null,
      episodeId: null,
      now: this.lastNow,
      bundleRetrievalId: null,
      reasoningResultIds: [],
      reasoningResults: [],
      decision: null,
      candidateType: null,
      candidateId: null,
      score: null,
      goalId: null,
      markerEntryId: null,
      eventPublished: false,
      evidenceRefs: [],
      pendingOutcomes: [],
      pendingRegistration: null,
      intentionOutcome: null,
      limitations: [],
    };

    try {
      const observation = input?.observation;
      const episode = input?.episode;
      if (!observation || typeof observation !== "object" || !episode || typeof episode !== "object") {
        return {
          ...base,
          stage: "validation",
          error: "CognitiveRuntimeAdapter.onObservation requires an observation and an already-persisted episode.",
          limitations: ["Invalid adapter input: missing observation or episode."],
        };
      }
      base.observationId = typeof observation.id === "string" ? observation.id : null;
      base.episodeId = typeof episode.id === "string" ? episode.id : null;

      if (typeof observation.timestamp !== "number" || !Number.isFinite(observation.timestamp)) {
        return {
          ...base,
          stage: "timestamp",
          error: `Observation timestamp must be a finite number; received ${String(observation.timestamp)}.`,
          limitations: ["Invalid observation timestamp; no retrieval, reasoning, or decision was attempted."],
        };
      }

      // At-most-once publication per persisted episode: a duplicate adapter
      // invocation for the same episode returns without re-retrieving,
      // re-deciding, re-marking, or re-publishing. The identity is consumed
      // at invocation start, so a failed first attempt is not silently
      // retried by a duplicate call (bounded memory: oldest ids evicted).
      if (base.episodeId) {
        if (this.processedEpisodeIds.has(base.episodeId)) {
          return {
            ...base,
            status: "duplicate",
            now: this.lastNow,
            limitations: [
              `Duplicate CognitiveRuntimeAdapter invocation for episode ${base.episodeId} ignored; no second marker or event was published.`,
            ],
          };
        }
        this.rememberEpisode(base.episodeId);
      }

      // Monotonic observation-time clock. The original observation timestamp
      // is never mutated, and its unit is preserved as-is.
      this.lastNow = this.lastNow === null ? observation.timestamp : Math.max(this.lastNow, observation.timestamp);
      base.now = this.lastNow;

      // 0. M14c-C pending-decision processing (isolated, additive). The
      // current episode is already persisted by the normal pipeline, so
      // pre-existing pending decisions are evaluated against genuinely
      // later evidence before this observation's own decision is generated
      // and registered. A failure here is reported in limitations and never
      // prevents retrieval/reasoning/decision for the current observation.
      const earlyLimitations: string[] = [];
      if (this.deps.pendingDecisionLifecycle) {
        try {
          base.pendingOutcomes = this.deps.pendingDecisionLifecycle.processPendingDecisions({
            now: this.lastNow,
          });
          for (const outcome of base.pendingOutcomes) {
            if (outcome.status === "failed") {
              earlyLimitations.push(
                `Pending decision ${outcome.decisionId} processing failed: ${outcome.error ?? "unknown error"}`,
              );
            }
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          console.error(
            `CognitiveRuntimeAdapter pending-decision processing failed for episode ${episode.id}:`,
            error,
          );
          earlyLimitations.push(`Pending decision processing failed: ${message}`);
        }
      }

      // 1. Bounded evidence retrieval seeded by the already-persisted
      // episode (no second episode is recorded here).
      let bundle: EvidenceBundle;
      try {
        bundle = this.deps.retriever.retrieve({
          currentEpisode: episode,
          episodeId: episode.id,
          patternIds: episode.patternId ? [episode.patternId] : [],
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(
          `CognitiveRuntimeAdapter evidence retrieval failed for episode ${episode.id}:`,
          error,
        );
        return {
          ...base,
          stage: "retrieval",
          error: message,
          limitations: [`Evidence retrieval failed: ${message}`],
        };
      }
      base.bundleRetrievalId = bundle.retrievalId;
      const limitations: string[] = [...bundle.limitations, ...earlyLimitations];

      // 2. Reasoning: run only operations the retrieved bundle supports.
      // Each operation is isolated; a failing operation is reported in
      // limitations and does not discard the remaining results.
      const reasoningResults = this.runReasoning(bundle, episode, input, limitations);
      base.reasoningResults = reasoningResults;
      base.reasoningResultIds = reasoningResults.map((r) => r.id);

      // 3. Decision generation over the retrieved bundle + reasoning.
      let decision: DecisionResult;
      try {
        decision = this.decisionSystem!.decide({ bundle, reasoningResults });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(
          `CognitiveRuntimeAdapter decision generation failed for episode ${episode.id}:`,
          error,
        );
        return {
          ...base,
          stage: "decision",
          error: message,
          limitations: [...limitations, `Decision generation failed: ${message}`],
        };
      }
      base.decision = decision;

      const selected = decision?.selectedCandidate;
      if (!selected || typeof selected.id !== "string" || typeof selected.type !== "string") {
        return {
          ...base,
          status: "no_decision",
          limitations: [
            ...limitations,
            "DecisionSystem returned no selected candidate; no marker or DECISION_MADE event was published.",
          ],
        };
      }
      base.candidateType = selected.type;
      base.candidateId = selected.id;
      base.goalId = decision.goalId ?? null;
      base.evidenceRefs = selected.evidenceRefs ?? [];
      const evaluated = decision.candidates?.find((e) => e?.candidate?.id === selected.id);
      base.score = evaluated?.factors?.score ?? null;

      // 4. Internal intention marker (marker-only for every candidate type,
      // including propose_subgoal and await_evidence). Recording a marker
      // does not claim the intended action was performed.
      let markerEntryId: string | null = null;
      try {
        const entry = this.deps.workingMemory.add({
          type: "cognitive_result",
          source: "CognitiveRuntimeAdapter",
          sourceObservationId: observation.id,
          patternIds: episode.patternId ? [episode.patternId] : [],
          content: {
            phase: "M14c-A",
            markerOnly: true,
            decisionId: decision.id,
            candidateId: selected.id,
            candidateType: selected.type,
            score: base.score,
            goalId: base.goalId,
            episodeId: episode.id,
            observationId: observation.id,
            bundleRetrievalId: bundle.retrievalId,
            reasoningResultIds: base.reasoningResultIds,
            evidenceRefs: base.evidenceRefs,
            limitations: [...(selected.limitations ?? []), ...(decision.limitations ?? [])],
          },
          metadata: {
            phase: "M14c-A",
            decisionId: decision.id,
            candidateType: selected.type,
          },
        });
        markerEntryId = entry.id;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(
          `CognitiveRuntimeAdapter marker creation failed for episode ${episode.id}:`,
          error,
        );
        return {
          ...base,
          stage: "marker",
          error: message,
          limitations: [...limitations, `WorkingMemory marker creation failed: ${message}`],
        };
      }
      base.markerEntryId = markerEntryId;

      // 5. Decision event. DECISION_MADE has no OBSERVATION_RECEIVED
      // handler, so publication cannot recurse into observation processing.
      // Publication failure is isolated: the marker stands, the result
      // reports eventPublished=false, and observe() is unaffected.
      try {
        this.deps.events.publish({
          id: randomUUID(),
          type: "DECISION_MADE",
          timestamp: this.lastNow,
          payload: {
            decisionId: decision.id,
            candidateId: selected.id,
            candidateType: selected.type,
            score: base.score,
            goalId: base.goalId,
            episodeId: episode.id,
            observationId: observation.id,
            bundleRetrievalId: bundle.retrievalId,
            markerEntryId,
          },
        });
        base.eventPublished = true;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(
          `CognitiveRuntimeAdapter DECISION_MADE publication failed for episode ${episode.id}:`,
          error,
        );
        limitations.push(`DECISION_MADE publication failed (marker ${markerEntryId} retained): ${message}`);
        base.eventPublished = false;
      }

      // 6. M14c-C pending registration (isolated, additive). Runs only after
      // the existing marker/event path above, so a decision selected from
      // the current observation is registered strictly after pre-existing
      // pending decisions were processed for this observation and can never
      // be evaluated against its own source episode. A rejection (for
      // example the await_evidence fallback or capacity limit) or an
      // unexpected failure is reported in limitations and never changes the
      // normal decision result.
      if (this.deps.pendingDecisionLifecycle) {
        try {
          base.pendingRegistration = this.deps.pendingDecisionLifecycle.registerDecision({
            decision,
            reasoningResults,
            originalBundle: bundle,
            registeredAt: this.lastNow,
          });
          if (base.pendingRegistration.status === "rejected") {
            limitations.push(
              `Pending decision registration rejected (${base.pendingRegistration.reason ?? "unknown"}): ${base.pendingRegistration.message}`,
            );
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          console.error(
            `CognitiveRuntimeAdapter pending decision registration failed for episode ${episode.id}:`,
            error,
          );
          limitations.push(`Pending decision registration failed: ${message}`);
        }
      }

      // 7. M14c-D internal intention handling (isolated, additive). Runs
      // exactly once for this observation, after the marker/event path and
      // pending registration, so handlers always operate on an eligible
      // selected decision whose pending state already exists. The
      // dispatcher enforces eligibility itself and never throws for handler
      // failures; this stage additionally isolates dispatcher defects. No
      // handler can re-enter observation processing: handlers only call
      // bounded internal APIs (WorkingMemory/EvidenceRetriever/ReasoningEngine).
      if (this.deps.intentionDispatcher) {
        try {
          const evaluated =
            decision.candidates.find((c) => c.candidate?.id === decision.selectedCandidate.id) ?? null;
          base.intentionOutcome = this.deps.intentionDispatcher.dispatch({
            decision,
            evaluated,
            bundle,
            reasoningResults,
            episode,
            now: this.lastNow,
            pendingRegistration: base.pendingRegistration,
          });
          if (base.intentionOutcome.status === "failed" || base.intentionOutcome.status === "invalid_input") {
            limitations.push(
              `Intention handler ${base.intentionOutcome.intention ?? "unknown"} ${base.intentionOutcome.status}: ${base.intentionOutcome.summary}`,
            );
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          console.error(
            `CognitiveRuntimeAdapter intention handling failed for episode ${episode.id}:`,
            error,
          );
          limitations.push(`Intention handling failed: ${message}`);
        }
      }

      return {
        ...base,
        status: "decision",
        limitations,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error("CognitiveRuntimeAdapter unexpected failure:", error);
      return {
        ...base,
        stage: "validation",
        error: message,
        limitations: [...base.limitations, `Unexpected cognitive runtime failure: ${message}`],
      };
    }
  }

  private rememberEpisode(episodeId: string): void {
    this.processedEpisodeIds.add(episodeId);
    while (this.processedEpisodeIds.size > MAX_PROCESSED_EPISODES) {
      const oldest = this.processedEpisodeIds.values().next().value;
      if (oldest === undefined) break;
      this.processedEpisodeIds.delete(oldest);
    }
  }

  private runReasoning(
    bundle: EvidenceBundle,
    episode: CognitiveRuntimeInput["episode"],
    input: CognitiveRuntimeInput,
    limitations: string[],
  ): ReasoningResult[] {
    const engine = this.deps.reasoningEngine;
    const results: ReasoningResult[] = [];
    const run = (label: string, fn: () => ReasoningResult): void => {
      try {
        results.push(fn());
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(
          `CognitiveRuntimeAdapter reasoning operation ${label} failed for episode ${episode.id}:`,
          error,
        );
        limitations.push(`Reasoning operation ${label} failed: ${message}`);
      }
    };

    const knowledge = bundle.semanticKnowledge ?? [];
    const subjects = [...new Set(knowledge.map((k) => k.subject))].sort();
    const traverseSubjects = subjects.length > 0 ? subjects : episode.patternId ? [episode.patternId] : [];
    for (const subjectId of traverseSubjects) {
      run("traverse_relationships", () => engine.traverseRelationships(bundle, { subjectId }));
    }

    run("identify_contradictions", () =>
      engine.identifyContradictions(bundle, episode.patternId ? { subjectId: episode.patternId } : {}),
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
      run("assess_evidence_strength", () => engine.assessEvidenceStrength(bundle, claim));
    }

    if (knowledge.length >= 2) {
      const byId = [...knowledge].sort((a, b) => a.id.localeCompare(b.id));
      run("compare_evidence", () =>
        engine.compareEvidence(bundle, { knowledgeIdA: byId[0]!.id, knowledgeIdB: byId[1]!.id }),
      );
    }

    if (episode.patternId && (bundle.patterns ?? []).some((p) => p.id === episode.patternId)) {
      run("find_similar_patterns", () =>
        engine.findSimilarPatterns(bundle, { patternId: episode.patternId! }),
      );
    }

    // Non-recording projection only: projectSequence uses predictNext and
    // never records a prediction observation. Skipped without source context
    // rather than manufacturing one.
    if (typeof input.previousPatternId === "string" && input.previousPatternId.length > 0) {
      run("project_sequence", () =>
        engine.projectSequence(bundle, {
          previousPatternId: input.previousPatternId!,
          previousPatternId2: input.previousPatternId2 ?? null,
        }),
      );
    }

    return results;
  }
}
