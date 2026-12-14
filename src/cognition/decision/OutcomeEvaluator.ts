import type {
  EvidenceBundle,
  EvidenceReference,
  PredictionConclusion,
  ReasoningResult,
} from "../reasoning/types.js";
import type { Episode } from "../../memory/EpisodicMemory.js";
import type { Goal } from "../goals/GoalSystem.js";
import {
  dedupeRefs,
  isNonEmptyString,
  refKey,
  requireEvidenceBundle,
  stableFingerprint,
  type CandidateAction,
  type GoalProgressDelta,
  type SequenceContinuity,
  type OutcomeCategory,
  type OutcomeEvaluationInput,
  type OutcomeEvaluationOptions,
  type OutcomeFeedback,
  type PredictionComparison,
} from "./types.js";

export interface OutcomeEvaluatorOptions {
  now?: () => number;
}

const KNOWN_CANDIDATE_TYPES = new Set([
  "focus_attention", "retrieve_memory", "investigate_relationship",
  "investigate_uncertainty", "gather_evidence", "propose_subgoal", "await_evidence",
]);

// Outcome evaluation rules (documented, deterministic):
//
// Temporal eligibility: an episode is subsequent evidence only when it is
// not an original episode AND its observation timestamp (Episode.timestamp,
// i.e. the original observation time) is strictly greater than the explicit
// evaluation cutoff. The default cutoff is decision.createdAt (selection
// time): retrieval and reasoning happen before selection, so an observation
// after retrieval but before the decision is not subsequent evidence. An
// explicit evaluationCutoff may move the boundary later than the decision
// time but is rejected when earlier than it, so overrides can never admit
// pre-decision observations. An episode exactly at the cutoff is not
// eligible. Bundle retrievedAt and decision createdAt are wall-clock
// retrieval/selection times, while episode timestamps are observation times —
// callers whose observation clock differs must pass evaluationCutoff
// explicitly (at or after decision time semantics) and must never substitute
// the evaluation wall-clock time. Episodes at/before the cutoff can never
// contribute to success or failure; a missing/non-finite episode timestamp
// is malformed input, never silently zero.
//
// Continuity: adjacency in the supplied episode list proves observation
// adjacency only when the caller declares continuity "contiguous". For
// "filtered"/"unknown" (the default), bundle adjacency may skip unretrieved
// intervening observations (actual A -> X -> B retrieved as A -> B), so
// prediction context matching is downgraded to insufficient_context /
// inconclusive rather than claiming a match or contradiction.
//
// Cross-binding: the decision, supplied reasoning result, original bundle
// and prediction must demonstrably belong together (retrieval ids, result
// ids, candidate conclusion ids, and original-bundle reference resolution
// are all checked). Identity mismatches are validation errors, never
// downgraded to inconclusive outcomes.
//
// A prediction (M14a prediction conclusion, isObservedFact: false) is only
// evaluated against *later observed episodes* from the subsequent bundle,
// after removing every episode that already belonged to the original
// evidence (ids from the original bundle, the decision's evidence refs, the
// reasoning result and the prediction conclusion), and de-duplicating by id.
// A prediction is never compared against itself or against the original
// episode, and a pattern record in the bundle is never treated as an
// observation of the predicted event.
//
// Later episodes are ordered by (timestamp asc, id asc). For a prediction
// P2,P1 -> X (context length 2) or P1 -> X (context length 1), an episode
// counts as a *context follower* only when its immediately preceding later
// episode(s) match the predicted context exactly:
//   - context follower with patternId X        -> matched episode
//   - context follower with any other pattern  -> contradicting episode
//   - predicted pattern with insufficient preceding later episodes
//                                              -> insufficient context
//   - predicted pattern after a different context is unrelated branching
//     evidence and counts for neither side.
// Absence of the predicted pattern, without a context follower, is never a
// failure: with no later episodes the result is no_observation /
// awaiting_evidence; with later episodes but no verifiable context follower
// it is insufficient_context / inconclusive.
//
// Prediction comparison -> outcome category (when a prediction is present
// and the selected candidate is not await_evidence):
//   matched            -> success
//   partially_matched  -> partial_success (some context followers matched,
//                         others followed a different recorded successor)
//   contradicted       -> failure (context followers exist, none matched)
//   no_observation     -> awaiting_evidence
//   insufficient_context -> inconclusive
//
// Without a prediction, observable completion criteria exist in M14b only
// for investigate_relationship (the same subject/predicate/object re-observed
// in later semantic knowledge with later-episode support -> success). Every
// other internal intention (focus, retrieve, gather, investigate uncertainty,
// propose subgoal) has no bundle-observable completion event in M14b, so it
// is inconclusive when later episodes exist and awaiting_evidence when none
// do. await_evidence selections are not_applicable: nothing was selected to
// evaluate (a prediction comparison, if supplied, is still reported).
//
// Goal progress is a separate dimension: the delta between two supplied
// GoalSystem-recorded progress snapshots is reported verbatim and never
// changes the category and never implies the decision caused the progress.
// GoalEvaluator is not re-run here because its inputs (per-episode
// PredictionResult / LearningObservation) are not part of an EvidenceBundle;
// fabricating them would break provenance. Progress values consumed here are
// the ones GoalSystem/GoalEvaluator already recorded upstream.
//
// Repeated evaluation is deterministic: outcome id and evaluation key are
// fingerprints of (decision id, candidate id, sorted later episode ids,
// sorted subsequent evidence refs, prediction conclusion id). The same
// decision evaluated against the same later evidence yields the identical
// outcome id; genuinely new later episodes produce a new evaluation. No
// cognitive store is consulted or modified, and nothing is persisted.
export class OutcomeEvaluator {
  private readonly now: () => number;

  constructor(options: OutcomeEvaluatorOptions = {}) {
    if (!options || typeof options !== "object") {
      throw new Error("OutcomeEvaluator options must be an object when supplied.");
    }
    this.now = options.now ?? Date.now;
  }

  evaluate(input: OutcomeEvaluationInput, options: OutcomeEvaluationOptions = {}): OutcomeFeedback {
    if (!input || typeof input !== "object") {
      throw new Error("OutcomeEvaluator.evaluate requires an OutcomeEvaluationInput object with decision and subsequentBundle.");
    }
    const candidate = this.validateDecision(input);
    requireEvidenceBundle(input.subsequentBundle, "OutcomeEvaluator.evaluate");
    const subsequent = input.subsequentBundle;
    if (input.originalBundle !== null && input.originalBundle !== undefined) {
      requireEvidenceBundle(input.originalBundle, "OutcomeEvaluator.evaluate(originalBundle)");
    }
    const evaluatedAt = options?.evaluatedAt ?? this.now();
    if (!Number.isFinite(evaluatedAt)) {
      throw new Error("evaluatedAt must be a finite number when supplied.");
    }

    const temporalCutoff = this.resolveCutoff(input);
    const continuity = this.resolveContinuity(input);
    const prediction = this.resolvePrediction(input, candidate);
    this.crossBind(input, candidate, prediction);
    const originalEpisodeIds = this.originalEpisodeIds(input, prediction);
    const { episodes: laterEpisodes, preCutoffEpisodeIds } = this.laterEpisodes(subsequent, new Set(originalEpisodeIds), temporalCutoff);
    const excludedPresent = originalEpisodeIds.filter((id) => laterEpisodesExcluded(subsequent, id));

    const refFor = this.refLookup(subsequent);
    const laterRefs = dedupeRefs(laterEpisodes.map((e) => refFor("episodic", e.id)));

    const limitations: string[] = [
      "OutcomeEvaluator produces feedback only; it modifies no cognitive store, memory, goal, pattern or model state.",
      "Temporal ordering alone does not establish that the decision caused any later observation or goal progress.",
      `Temporal eligibility cutoff is ${temporalCutoff}: only episodes with observation timestamps strictly greater than the cutoff count as subsequent evidence; episodes at or before it never contribute to success or failure.`,
    ];
    if (preCutoffEpisodeIds.length > 0) {
      limitations.push(`${preCutoffEpisodeIds.length} episode(s) in the subsequent bundle were excluded as at/before the temporal cutoff: ${preCutoffEpisodeIds.join(", ")}.`);
    }
    if (continuity !== "contiguous") {
      limitations.push(`Episode continuity is "${continuity}": adjacency in the supplied episode list does not prove observation adjacency, so prediction context matching cannot be conclusive.`);
    }

    let comparison: PredictionComparison | null = null;
    if (prediction !== null) {
      comparison = this.comparePrediction(prediction, laterEpisodes, continuity, preCutoffEpisodeIds.length);
      limitations.push("Prediction conclusions carry isObservedFact: false; only later observed episodes were compared, never the prediction itself or an original episode.");
    }

    let category: OutcomeCategory;
    let explanation: string;
    const supportingRefs: EvidenceReference[] = [];
    const contradictingRefs: EvidenceReference[] = [];

    if (comparison !== null) {
      for (const id of comparison.matchedEpisodeIds) supportingRefs.push(refFor("episodic", id));
      for (const id of comparison.contradictingEpisodeIds) contradictingRefs.push(refFor("episodic", id));
    }

    if (candidate.type === "await_evidence") {
      category = "not_applicable";
      explanation = "The selected candidate was await_evidence, so there is no selected action whose outcome can be evaluated" +
        (comparison !== null ? "; the associated prediction comparison is reported separately." : ".");
    } else if (comparison !== null) {
      switch (comparison.kind) {
        case "matched":
          category = "success";
          explanation = comparison.explanation;
          break;
        case "partially_matched":
          category = "partial_success";
          explanation = comparison.explanation + " Partial success reflects branching recorded successors, not a calibrated accuracy score.";
          break;
        case "contradicted":
          category = "failure";
          explanation = comparison.explanation;
          break;
        case "no_observation":
          category = "awaiting_evidence";
          explanation = comparison.explanation + " An unobserved prediction is awaiting evidence, not a failed prediction.";
          break;
        default:
          category = "inconclusive";
          explanation = comparison.explanation + " Later evidence exists but provides no valid observation context for this prediction, so no success or failure is claimed.";
          break;
      }
    } else if (laterEpisodes.length === 0) {
      category = "awaiting_evidence";
      explanation = "No eligible later episodes were supplied after excluding original episodes" +
        (preCutoffEpisodeIds.length > 0 ? ` and ${preCutoffEpisodeIds.length} pre-cutoff episode(s)` : "") +
        ", so the outcome cannot yet be evaluated; this is not a failure.";
    } else if (candidate.type === "investigate_relationship") {
      const match = subsequent.semanticKnowledge.find(
        (k) => k.subject === candidate.subject && k.predicate === candidate.predicate && k.object === candidate.object,
      );
      if (match !== undefined) {
        const laterSupport = match.supportingEpisodeIds.filter((id) => laterEpisodes.some((e) => e.id === id));
        if (laterSupport.length > 0) {
          category = "success";
          supportingRefs.push(refFor("semantic", match.id));
          for (const id of laterSupport) supportingRefs.push(refFor("episodic", id));
          explanation = `Later semantic knowledge ${match.id} re-observes ${candidate.subject} --${candidate.predicate}--> ${candidate.object} with support from later episode(s) ${laterSupport.join(", ")}.`;
        } else {
          category = "inconclusive";
          explanation = `Later semantic knowledge ${match.id} matches the investigated relationship but none of its supporting episodes are later episodes; the relationship outcome is inconclusive rather than successful.`;
          limitations.push("A matching semantic record without later-episode support may predate the decision and is not counted as a later outcome.");
        }
      } else {
        category = "inconclusive";
        explanation = "Later episodes exist but the investigated relationship was not re-observed in later semantic knowledge; absence of a knowledge record is not treated as failure of the investigation.";
      }
    } else {
      category = "inconclusive";
      explanation = `Later episodes exist, but M14b defines no bundle-observable completion criteria for ${candidate.type}; its outcome is inconclusive. This does not claim the internal intention was or was not carried out.`;
    }

    const goalProgress = this.goalProgress(input, limitations);
    if (goalProgress !== null && input.decision.goalId !== null && goalProgress.goalId !== input.decision.goalId) {
      throw new Error(
        `Goal progress delta is for goal ${goalProgress.goalId} but the decision belongs to goal ${input.decision.goalId}; refusing to report mismatched goal feedback.`,
      );
    }
    const goalId = input.decision.goalId ?? input.currentGoal?.id ?? input.originalGoal?.id ?? null;

    const subsequentRefs = dedupeRefs([
      ...laterRefs,
      ...supportingRefs,
      ...contradictingRefs,
    ]);

    const laterEpisodeIds = laterEpisodes.map((e) => e.id);
    const evaluationKey = stableFingerprint([
      input.decision.id,
      candidate.id,
      candidate.type,
      prediction?.id ?? "",
      comparison?.kind ?? "none",
      `cutoff:${temporalCutoff}`,
      `continuity:${continuity}`,
      goalProgress !== null ? `goal:${goalProgress.goalId}:${goalProgress.previousProgress}:${goalProgress.currentProgress}` : "goal:none",
      ...[...laterEpisodeIds].sort(),
      ...subsequentRefs.map(refKey).sort(),
    ]);

    return {
      id: `outcome-${evaluationKey.slice(0, 32)}`,
      evaluationKey,
      evaluatedAt,
      decisionId: input.decision.id,
      candidateId: candidate.id,
      candidateType: candidate.type,
      goalId,
      category,
      predictionComparison: comparison,
      previousEvidenceRefs: dedupeRefs(input.decision.evidenceRefs),
      subsequentEvidenceRefs: subsequentRefs,
      supportingRefs: dedupeRefs(supportingRefs),
      contradictingRefs: dedupeRefs(contradictingRefs),
      laterEpisodeIds,
      excludedOriginalEpisodeIds: excludedPresent,
      excludedPreCutoffEpisodeIds: preCutoffEpisodeIds,
      temporalCutoff,
      continuity,
      goalProgress,
      explanation,
      limitations,
      metadata: {
        laterEpisodeCount: laterEpisodes.length,
        excludedOriginalEpisodeCount: excludedPresent.length,
        predictionPresent: prediction !== null,
        candidateType: candidate.type,
      },
    };
  }

  private validateDecision(input: OutcomeEvaluationInput): CandidateAction {
    const decision = input.decision;
    if (!decision || typeof decision !== "object") {
      throw new Error("Outcome evaluation requires a DecisionResult decision.");
    }
    if (!isNonEmptyString(decision.id)) {
      throw new Error("DecisionResult must have a non-empty string id.");
    }
    if (!isNonEmptyString(decision.bundleRetrievalId)) {
      throw new Error("DecisionResult must have a non-empty string bundleRetrievalId for cross-binding to its evidence bundle.");
    }
    if (!Number.isFinite(decision.createdAt)) {
      throw new Error("DecisionResult must have a finite numeric createdAt for temporal eligibility.");
    }
    if (!Array.isArray(decision.reasoningResultIds) || decision.reasoningResultIds.some((id) => !isNonEmptyString(id))) {
      throw new Error("DecisionResult.reasoningResultIds must be an array of non-empty strings.");
    }
    if (!Array.isArray(decision.candidates)) {
      throw new Error("DecisionResult.candidates must be an array of evaluated candidates.");
    }
    if (!Array.isArray(decision.evidenceRefs)) {
      throw new Error("DecisionResult.evidenceRefs must be an array.");
    }
    const selected = decision.selectedCandidate;
    if (!selected || typeof selected !== "object" || !isNonEmptyString(selected.id) || !isNonEmptyString(selected.type)) {
      throw new Error("DecisionResult.selectedCandidate must be a candidate with a non-empty string id and type.");
    }
    if (!KNOWN_CANDIDATE_TYPES.has(selected.type)) {
      throw new Error(`DecisionResult.selectedCandidate has unknown candidate type "${selected.type}".`);
    }
    const evaluated = decision.candidates.find((c) => c && typeof c === "object" && c.candidate && c.candidate.id === selected.id);
    if (evaluated === undefined) {
      throw new Error(`DecisionResult.selectedCandidate ${selected.id} is not present among DecisionResult.candidates; provenance mismatch rejected.`);
    }
    if (evaluated.candidate.type !== selected.type) {
      throw new Error(`DecisionResult.selectedCandidate type "${selected.type}" does not match evaluated candidate ${selected.id} type "${evaluated.candidate.type}".`);
    }
    if (evaluated.disposition !== "selected") {
      throw new Error(`Evaluated candidate ${selected.id} is not marked "selected" in DecisionResult.candidates; provenance mismatch rejected.`);
    }
    if (!Array.isArray(evaluated.candidate.conclusionIds) || !Array.isArray(evaluated.candidate.reasoningResultIds) || !Array.isArray(evaluated.candidate.evidenceRefs)) {
      throw new Error(`Evaluated candidate ${selected.id} must carry conclusionIds, reasoningResultIds and evidenceRefs arrays.`);
    }
    for (const cid of [...evaluated.candidate.conclusionIds, ...evaluated.candidate.reasoningResultIds]) {
      if (!isNonEmptyString(cid)) {
        throw new Error(`Evaluated candidate ${selected.id} carries a malformed conclusion/reasoning id.`);
      }
    }
    const listedResultIds = new Set(decision.reasoningResultIds);
    for (const rid of evaluated.candidate.reasoningResultIds) {
      if (!listedResultIds.has(rid)) {
        throw new Error(`Candidate ${selected.id} references reasoning result ${rid} which is not listed in DecisionResult.reasoningResultIds.`);
      }
    }
    return evaluated.candidate as CandidateAction;
  }

  private resolvePrediction(input: OutcomeEvaluationInput, candidate: CandidateAction): PredictionConclusion | null {
    const result: ReasoningResult | null = input.reasoningResult ?? null;
    if (result !== null) {
      this.validateBoundReasoningResult(input, result);
    }
    let prediction: PredictionConclusion | null = null;
    if (input.predictionConclusionId !== null && input.predictionConclusionId !== undefined) {
      if (!isNonEmptyString(input.predictionConclusionId)) {
        throw new Error("predictionConclusionId must be a non-empty string when supplied.");
      }
      if (result === null) {
        throw new Error("predictionConclusionId was supplied but no reasoningResult was provided to resolve it.");
      }
      const found = result.conclusions.find((c) => c.id === input.predictionConclusionId);
      if (found === undefined) {
        throw new Error(`Prediction conclusion ${input.predictionConclusionId} is not present in the supplied ReasoningResult.`);
      }
      if (found.kind !== "prediction") {
        throw new Error(`Conclusion ${input.predictionConclusionId} is kind "${found.kind}", not a prediction; it cannot be evaluated as one.`);
      }
      if (candidate.type !== "await_evidence" && !candidate.conclusionIds.includes(found.id)) {
        throw new Error(
          `Prediction conclusion ${found.id} is not listed in selected candidate ${candidate.id}.conclusionIds; refusing to evaluate a prediction from a different decision.`,
        );
      }
      prediction = found;
    } else if (result !== null) {
      const bound = result.conclusions.find(
        (c) => c.kind === "prediction" && (candidate.type === "await_evidence" || candidate.conclusionIds.includes(c.id)),
      ) as PredictionConclusion | undefined;
      prediction = bound ?? null;
    }
    if (prediction !== null) {
      if (!prediction.details || typeof prediction.details !== "object") {
        throw new Error(`Prediction conclusion ${prediction.id} must carry typed prediction details.`);
      }
      if (prediction.details.isObservedFact !== false) {
        throw new Error(`Prediction conclusion ${prediction.id} must carry isObservedFact: false; refusing to treat it as an observed fact.`);
      }
      if (!isNonEmptyString(prediction.details.predictedPatternId) || !isNonEmptyString(prediction.details.previousPatternId)) {
        throw new Error(`Prediction conclusion ${prediction.id} must carry non-empty predictedPatternId and previousPatternId.`);
      }
    }
    return prediction;
  }

  private validateBoundReasoningResult(input: OutcomeEvaluationInput, result: ReasoningResult): void {
    if (typeof result !== "object" || !isNonEmptyString(result.id) || !Array.isArray(result.conclusions)) {
      throw new Error("Outcome reasoningResult must be null or a ReasoningResult with id and conclusions array.");
    }
    if (!input.decision.reasoningResultIds.includes(result.id)) {
      throw new Error(
        `ReasoningResult ${result.id} is not listed in DecisionResult.reasoningResultIds (${input.decision.reasoningResultIds.join(", ") || "none"}); refusing to evaluate an unrelated reasoning result.`,
      );
    }
    if (result.bundleRetrievalId !== input.decision.bundleRetrievalId) {
      throw new Error(
        `ReasoningResult ${result.id} belongs to bundle ${String(result.bundleRetrievalId)}, not decision bundle ${input.decision.bundleRetrievalId}; provenance mismatch rejected.`,
      );
    }
    for (const conclusion of result.conclusions) {
      if (!conclusion || typeof conclusion !== "object" || !isNonEmptyString(conclusion.id) || !isNonEmptyString(conclusion.kind)) {
        throw new Error(`ReasoningResult ${result.id} contains a malformed conclusion (missing id/kind).`);
      }
      if (!Array.isArray(conclusion.evidenceRefs)) {
        throw new Error(`Conclusion ${conclusion.id} evidenceRefs must be an array.`);
      }
      for (const ref of conclusion.evidenceRefs) {
        if (!ref || typeof ref !== "object" || !isNonEmptyString(ref.source) || !isNonEmptyString(ref.sourceId)) {
          throw new Error(`Conclusion ${conclusion.id} contains a malformed evidence reference.`);
        }
      }
      if (conclusion.details === null || typeof conclusion.details !== "object") {
        throw new Error(`Conclusion ${conclusion.id} must carry typed details for its kind.`);
      }
    }
  }

  private crossBind(
    input: OutcomeEvaluationInput,
    candidate: CandidateAction,
    prediction: PredictionConclusion | null,
  ): void {
    const decision = input.decision;
    const original = input.originalBundle ?? null;
    if (original !== null && original.retrievalId !== decision.bundleRetrievalId) {
      throw new Error(
        `Original bundle retrievalId ${original.retrievalId} does not match decision bundleRetrievalId ${decision.bundleRetrievalId}; provenance mismatch rejected.`,
      );
    }
    const result = input.reasoningResult ?? null;
    if (result !== null && candidate.conclusionIds.length > 0) {
      const available = new Set(result.conclusions.map((c) => c.id));
      for (const cid of candidate.conclusionIds) {
        if (!available.has(cid)) {
          throw new Error(
            `Candidate ${candidate.id} conclusion ${cid} does not resolve in supplied ReasoningResult ${result.id}; candidate and reasoning result do not belong together.`,
          );
        }
      }
    }
    if (original !== null) {
      const known = new Set(original.references.map((r) => `${r.source}:${r.sourceId}`));
      const requireKnown = (refs: EvidenceReference[], owner: string) => {
        for (const ref of refs) {
          if (!known.has(`${ref.source}:${ref.sourceId}`)) {
            throw new Error(
              `${owner} references ${ref.source}:${ref.sourceId} which is absent from original bundle ${original.retrievalId}.references; refusing fabricated provenance.`,
            );
          }
        }
      };
      requireKnown(candidate.evidenceRefs, `Selected candidate ${candidate.id}`);
      if (prediction !== null) requireKnown(prediction.evidenceRefs, `Prediction conclusion ${prediction.id}`);
      if (result !== null) {
        for (const conclusion of result.conclusions) requireKnown(conclusion.evidenceRefs, `Conclusion ${conclusion.id}`);
      }
    }
  }

  private resolveCutoff(input: OutcomeEvaluationInput): number {
    const decisionTime = input.decision.createdAt;
    const explicit = input.evaluationCutoff;
    if (explicit !== null && explicit !== undefined) {
      if (typeof explicit !== "number" || !Number.isFinite(explicit)) {
        throw new Error("evaluationCutoff must be a finite number (observation-timestamp domain) when supplied.");
      }
      if (explicit < decisionTime) {
        throw new Error(
          `evaluationCutoff ${explicit} is earlier than decision.createdAt ${decisionTime}; an explicit cutoff may move the boundary later but must never allow observations from before the decision to count as subsequent evidence.`,
        );
      }
      return explicit;
    }
    // Default boundary is the decision time itself: evidence retrieval and
    // reasoning precede selection, so an observation after retrieval but
    // before the decision was not a consequence the decision could be
    // evaluated against and must never count as subsequent evidence.
    return decisionTime;
  }

  private resolveContinuity(input: OutcomeEvaluationInput): SequenceContinuity {
    const continuity = input.continuity ?? "unknown";
    if (continuity !== "contiguous" && continuity !== "filtered" && continuity !== "unknown") {
      throw new Error(`continuity must be "contiguous", "filtered" or "unknown" when supplied; got "${String(continuity)}".`);
    }
    return continuity;
  }

  private originalEpisodeIds(input: OutcomeEvaluationInput, prediction: PredictionConclusion | null): string[] {
    const ids = new Set<string>();
    const collect = (bundle: EvidenceBundle | null | undefined) => {
      if (!bundle) return;
      if (bundle.currentEpisode?.id) ids.add(bundle.currentEpisode.id);
      for (const episode of bundle.episodes) if (episode?.id) ids.add(episode.id);
    };
    collect(input.originalBundle);
    for (const ref of input.decision.evidenceRefs) {
      if (ref.source === "episodic") ids.add(ref.sourceId);
    }
    for (const ref of input.decision.selectedCandidate.evidenceRefs ?? []) {
      if (ref.source === "episodic") ids.add(ref.sourceId);
    }
    const result = input.reasoningResult ?? null;
    if (result !== null) {
      for (const ref of result.inputReferences ?? []) {
        if (ref.source === "episodic") ids.add(ref.sourceId);
      }
    }
    if (prediction !== null) {
      for (const ref of prediction.evidenceRefs) {
        if (ref.source === "episodic") ids.add(ref.sourceId);
      }
    }
    return [...ids].sort();
  }

  private laterEpisodes(
    subsequent: EvidenceBundle,
    originalIds: Set<string>,
    temporalCutoff: number,
  ): { episodes: Episode[]; preCutoffEpisodeIds: string[] } {
    const byId = new Map<string, Episode>();
    const preCutoff = new Set<string>();
    const add = (episode: Episode) => {
      if (!episode || typeof episode !== "object" || !isNonEmptyString(episode.id)) {
        throw new Error("Subsequent bundle contains a malformed episode (missing non-empty string id).");
      }
      if (episode.patternId !== null && episode.patternId !== undefined && !isNonEmptyString(episode.patternId)) {
        throw new Error(`Subsequent episode ${episode.id} has a malformed patternId.`);
      }
      if (typeof episode.timestamp !== "number" || !Number.isFinite(episode.timestamp)) {
        throw new Error(
          `Subsequent episode ${episode.id} must carry a finite numeric observation timestamp; refusing to treat missing/invalid timestamps as zero.`,
        );
      }
      if (originalIds.has(episode.id)) return;
      if (episode.timestamp <= temporalCutoff) {
        preCutoff.add(episode.id);
        return;
      }
      if (!byId.has(episode.id)) byId.set(episode.id, episode);
    };
    for (const episode of subsequent.episodes) add(episode);
    if (subsequent.currentEpisode) add(subsequent.currentEpisode);
    const episodes = [...byId.values()];
    episodes.sort((a, b) => (a.timestamp - b.timestamp) || a.id.localeCompare(b.id));
    return { episodes, preCutoffEpisodeIds: [...preCutoff].sort() };
  }

  private comparePrediction(
    prediction: PredictionConclusion,
    later: Episode[],
    continuity: SequenceContinuity,
    preCutoffCount: number,
  ): PredictionComparison {
    const d = prediction.details;
    const ctxLen = d.contextLength === 2 && d.previousPatternId2 ? 2 : 1;
    const matched: string[] = [];
    const contradicting: string[] = [];
    const contextIds = new Set<string>();
    let insufficientContextPredicted = 0;

    for (let i = 0; i < later.length; i++) {
      const episode = later[i]!;
      if (ctxLen === 1) {
        if (i === 0) {
          if (episode.patternId === d.predictedPatternId) insufficientContextPredicted++;
          continue;
        }
        const prev = later[i - 1]!;
        if (prev.patternId !== d.previousPatternId) continue;
        contextIds.add(prev.id);
        if (episode.patternId === d.predictedPatternId) matched.push(episode.id);
        else contradicting.push(episode.id);
      } else {
        if (i < 2) {
          if (episode.patternId === d.predictedPatternId) insufficientContextPredicted++;
          continue;
        }
        const prev2 = later[i - 2]!;
        const prev = later[i - 1]!;
        if (prev.patternId !== d.previousPatternId || prev2.patternId !== d.previousPatternId2) continue;
        contextIds.add(prev2.id);
        contextIds.add(prev.id);
        if (episode.patternId === d.predictedPatternId) matched.push(episode.id);
        else contradicting.push(episode.id);
      }
    }

    let kind: PredictionComparison["kind"];
    let explanation: string;
    if (later.length === 0) {
      kind = "no_observation";
      explanation = `No later episodes follow the original evidence, so prediction ${d.predictedPatternId} after ${d.previousPatternId} has not been observed yet` +
        (preCutoffCount > 0 ? ` (${preCutoffCount} episode(s) in the subsequent bundle were at/before the temporal cutoff and cannot count as subsequent evidence)` : "") + ".";
    } else if (continuity !== "contiguous") {
      kind = "insufficient_context";
      explanation =
        `Later episodes exist, including pattern(s) that follow the predicted context in the supplied list, but episode continuity is "${continuity}": ` +
        "adjacency in a relevance-filtered/undeclared episode list does not prove the episodes were immediate observation neighbours " +
        `(actual A -> X -> B can be retrieved as A -> B), so the prediction context (${d.previousPatternId2 ? `${d.previousPatternId2}, ` : ""}${d.previousPatternId} -> ${d.predictedPatternId}) is not conclusively established.`;
    } else if (matched.length > 0 && contradicting.length === 0) {
      kind = "matched";
      explanation = `Later episode(s) ${matched.join(", ")} follow the predicted context and match predicted pattern ${d.predictedPatternId}.`;
    } else if (matched.length > 0) {
      kind = "partially_matched";
      explanation = `Later episode(s) ${matched.join(", ")} match predicted pattern ${d.predictedPatternId} after the predicted context, while episode(s) ${contradicting.join(", ")} follow the same context with a different successor (branching).`;
    } else if (contradicting.length > 0) {
      kind = "contradicted";
      explanation = `Later episode(s) ${contradicting.join(", ")} follow the predicted context (${d.previousPatternId2 ? `${d.previousPatternId2}, ` : ""}${d.previousPatternId}) with a pattern other than predicted ${d.predictedPatternId}; no context follower matched the prediction.`;
    } else {
      kind = "insufficient_context";
      explanation =
        `Later episodes exist but none verifiably follows the predicted context (${d.previousPatternId2 ? `${d.previousPatternId2}, ` : ""}${d.previousPatternId} -> ${d.predictedPatternId})` +
        (insufficientContextPredicted > 0 ? `; predicted pattern occurred ${insufficientContextPredicted} time(s) without enough preceding later episodes to verify context` : "") +
        ", so the prediction is neither confirmed nor contradicted.";
    }

    const conclusive = continuity === "contiguous";
    return {
      kind,
      predictionConclusionId: prediction.id,
      previousPatternId: d.previousPatternId,
      previousPatternId2: d.previousPatternId2,
      predictedPatternId: d.predictedPatternId,
      matchedEpisodeIds: conclusive ? [...matched].sort() : [],
      contradictingEpisodeIds: conclusive ? [...contradicting].sort() : [],
      contextEpisodeIds: conclusive ? [...contextIds].sort() : [],
      explanation,
    };
  }

  private goalProgress(input: OutcomeEvaluationInput, limitations: string[]): GoalProgressDelta | null {
    const original = input.originalGoal ?? null;
    const current = input.currentGoal ?? null;
    if (original === null && current === null) return null;
    if (original === null || current === null) {
      limitations.push("Only one goal snapshot was supplied; goal progress delta is unavailable and was not invented.");
      return null;
    }
    if (!isNonEmptyString(original.id) || !isNonEmptyString(current.id)) {
      throw new Error("Supplied goal snapshots must have non-empty string ids.");
    }
    if (original.id !== current.id) {
      limitations.push(`Goal snapshots differ (${original.id} vs ${current.id}); no progress delta is reported across different goals.`);
      return null;
    }
    if (!Number.isFinite(original.progress) || !Number.isFinite(current.progress)) {
      throw new Error("Supplied goal snapshots must have finite numeric progress values.");
    }
    if (original.progress < 0 || original.progress > 1 || current.progress < 0 || current.progress > 1) {
      throw new Error("Supplied goal snapshots must have progress values within [0, 1].");
    }
    limitations.push("Goal progress delta reports GoalSystem-recorded progress only; it does not show that the evaluated decision caused the progress.");
    return {
      goalId: original.id,
      previousProgress: original.progress,
      currentProgress: current.progress,
      delta: current.progress - original.progress,
      previousStatus: String(original.status),
      currentStatus: String(current.status),
    };
  }

  private refLookup(bundle: EvidenceBundle): (source: EvidenceReference["source"], sourceId: string) => EvidenceReference {
    return (source, sourceId) => {
      const found = bundle.references.find((r) => r.source === source && r.sourceId === sourceId);
      return found ? { ...found } : { source, sourceId, retrievedAt: bundle.retrievedAt };
    };
  }
}

function laterEpisodesExcluded(subsequent: EvidenceBundle, id: string): boolean {
  if (subsequent.currentEpisode?.id === id) return true;
  return subsequent.episodes.some((e) => e.id === id);
}
