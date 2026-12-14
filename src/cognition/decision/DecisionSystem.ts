import type {
  EvidenceBundle,
  EvidenceReference,
  ReasoningConclusion,
  ReasoningResult,
} from "../reasoning/types.js";
import type { Goal } from "../goals/GoalSystem.js";
import {
  DEFAULT_DECISION_CONFIG,
  dedupeRefs,
  refKey,
  requireEvidenceBundle,
  sortedUniqueStrings,
  stableFingerprint,
  isNonEmptyString,
  type CandidateAction,
  type CandidateActionType,
  type DecisionConfig,
  type DecisionInput,
  type DecisionResult,
  type DeferredCandidate,
  type EvaluatedCandidate,
  type ScoringFactors,
} from "./types.js";

export interface DecisionSystemOptions {
  now?: () => number;
  maxDecisionHistory?: number;
  previousDecisionKeys?: string[];
}

const DEFAULT_MAX_HISTORY = 100;
const UNCERTAIN_SHARE_THRESHOLD = 0.6;
const NO_EVIDENCE_SCORE_CAP = 0.25;

// Relative cognitive-cost ordering (0 = cheapest). Ranking inputs only; they
// are estimates of internal processing effort, not measured runtimes.
const COGNITIVE_COST: Record<CandidateActionType, number> = {
  await_evidence: 0,
  focus_attention: 0.1,
  retrieve_memory: 0.3,
  propose_subgoal: 0.3,
  investigate_relationship: 0.4,
  gather_evidence: 0.5,
  investigate_uncertainty: 0.5,
};

// Exploration value of each action type when uncertainty is present. A
// candidate type that directly reduces uncertainty receives a higher value.
const UNCERTAINTY_VALUE_BY_TYPE: Record<CandidateActionType, number> = {
  investigate_uncertainty: 0.8,
  gather_evidence: 0.6,
  retrieve_memory: 0.4,
  investigate_relationship: 0.4,
  focus_attention: 0.3,
  propose_subgoal: 0.2,
  await_evidence: 0,
};

// Scoring formula (documented, deterministic, inspectable):
//
//   score = clamp(
//     0.35*goalRelevance + 0.30*evidenceSupport + 0.20*reasoningStrength
//     + 0.15*uncertaintyValue - 0.35*contradictionPenalty - 0.15*cognitiveCost,
//     0, 1)
//
// Weights sum to 1.0 for the positive terms and rank goal relevance first,
// then evidence support. The score is an internal ranking heuristic in
// [0,1]; it is NOT a probability of correctness and must not be read as one.
// Ordinal evidence strength is mapped to reasoningStrength for ranking only
// (insufficient 0, weak 0.33, moderate 0.66, strong 1.0) — see M14a: ordinal
// strength is not a calibrated probability.
//
// evidenceSupport saturates over *distinct* evidence refs (duplicates are
// removed first, so repeated processing of one item cannot inflate it):
// 0 refs -> 0, 1 -> 0.4, 2 -> 0.6, 3 -> 0.8, >=4 -> 1.0. The saturation
// encodes diminishing returns beyond a few distinct supporting items.
//
// contradictionPenalty = min(0.5, 0.25 * nContradictoryConclusions) applies
// to every candidate except investigate_uncertainty, whose purpose is to
// resolve the contradiction. In addition, propose_subgoal is hard-blocked
// while any contradiction/disputed conclusion is present, and focus_attention
// on a directly disputed/contradicted pattern is hard-blocked, so a high score
// can never override a critical contradiction automatically. Evidence-resolving
// actions (retrieve_memory, gather_evidence, investigate_relationship) remain
// eligible but penalized: retrieving/gathering can resolve uncertainty, whereas
// proposing a subgoal or focusing on a contested pattern as if established
// would advance a disputed conclusion.
//
// Safeguards: a candidate with zero evidence refs has its score capped at
// NO_EVIDENCE_SCORE_CAP (below the default selection threshold) and is never
// eligible for selection; only await_evidence may be selected without refs.
//
// Tie-breaking (deterministic): higher score, higher goalRelevance, higher
// evidenceSupport, lower cognitiveCost, then candidate type ascending, then
// target key ascending, then candidate id ascending.
export class DecisionSystem {
  private readonly now: () => number;
  private readonly maxDecisionHistory: number;
  private readonly seenDecisionKeys = new Map<string, string>();

  constructor(options: DecisionSystemOptions = {}) {
    if (!options || typeof options !== "object") {
      throw new Error("DecisionSystem options must be an object when supplied.");
    }
    this.now = options.now ?? Date.now;
    const maxHistory = options.maxDecisionHistory ?? DEFAULT_MAX_HISTORY;
    if (!Number.isInteger(maxHistory) || maxHistory < 0 || maxHistory > 10000) {
      throw new Error("maxDecisionHistory must be an integer between 0 and 10000.");
    }
    this.maxDecisionHistory = maxHistory;
    if (options.previousDecisionKeys !== undefined) {
      if (!Array.isArray(options.previousDecisionKeys) || options.previousDecisionKeys.some((k) => !isNonEmptyString(k))) {
        throw new Error("previousDecisionKeys must be an array of non-empty strings.");
      }
      for (const key of options.previousDecisionKeys) this.recordKey(key, "restored");
    }
  }

  decide(input: DecisionInput): DecisionResult {
    if (!input || typeof input !== "object") {
      throw new Error("DecisionSystem.decide requires a DecisionInput object with bundle and reasoningResults.");
    }
    requireEvidenceBundle(input.bundle, "DecisionSystem.decide");
    const bundle = input.bundle;
    if (!Array.isArray(input.reasoningResults)) {
      throw new Error("DecisionInput.reasoningResults must be an array (possibly empty).");
    }
    for (const result of input.reasoningResults) this.validateReasoningResult(result, bundle);
    const goal = this.resolveGoal(input, bundle);
    const config = this.resolveConfig(input.config);

    const drafts = this.generateCandidates(bundle, input.reasoningResults, goal);
    const contradictionCount = countContradictoryConclusions(input.reasoningResults);
    const contestedPatternIds = contestedPatterns(input.reasoningResults);

    const evaluated: EvaluatedCandidate[] = drafts.map((draft) => {
      const decisionKey = this.decisionKeyFor(draft.candidate);
      const factors = this.score(draft.candidate, draft.strength, goal, contradictionCount, config);
      const duplicateOf = this.seenDecisionKeys.get(decisionKey);
      const blockedPropose = draft.candidate.type === "propose_subgoal" && contradictionCount > 0;
      let eligible = true;
      let reason = "Eligible for selection.";
      if (draft.candidate.type === "await_evidence") {
        eligible = false;
        reason = "Fallback only; selected when no active candidate is eligible.";
      } else if (draft.candidate.evidenceRefs.length === 0) {
        eligible = false;
        reason = "No supporting evidence references; active candidates without evidence are never selected.";
      } else if (blockedPropose) {
        eligible = false;
        reason = "Blocked by unresolved contradiction/disputed evidence; investigate uncertainty first.";
      } else if (draft.candidate.type === "focus_attention" && contestedPatternIds.has(draft.candidate.targetPatternId)) {
        eligible = false;
        reason = "Target pattern is directly disputed/contradicted; investigate uncertainty before focusing attention on it as if established.";
      } else if (duplicateOf !== undefined) {
        eligible = false;
        reason = `Duplicate of previous decision ${duplicateOf} for the same goal, action, target and evidence set.`;
      } else if (factors.score < config.minSelectionUtility) {
        eligible = false;
        reason = `Score ${factors.score.toFixed(3)} is below the minimum selection utility ${config.minSelectionUtility}.`;
      }
      return {
        candidate: draft.candidate,
        decisionKey,
        factors,
        eligible,
        disposition: eligible ? "deferred" : "rejected",
        dispositionReason: reason,
      };
    });

    const active = evaluated.filter((e) => e.candidate.type !== "await_evidence");
    const eligible = active.filter((e) => e.eligible).sort(compareEvaluated);
    const awaitCandidate = evaluated.find((e) => e.candidate.type === "await_evidence")!;

    let selected: EvaluatedCandidate;
    let explanation: string;
    if (eligible.length > 0) {
      selected = eligible[0]!;
      selected.disposition = "selected";
      selected.dispositionReason = "Highest-ranked eligible candidate under the documented scoring formula and tie-breaking.";
      explanation =
        `Selected ${selected.candidate.type} (score ${selected.factors.score.toFixed(3)}) because it ranked first among ` +
        `${eligible.length} eligible candidate(s): goalRelevance=${selected.factors.goalRelevance}, ` +
        `evidenceSupport=${selected.factors.evidenceSupport}, reasoningStrength=${selected.factors.reasoningStrength}, ` +
        `uncertaintyValue=${selected.factors.uncertaintyValue}, contradictionPenalty=${selected.factors.contradictionPenalty}, ` +
        `cognitiveCost=${selected.factors.cognitiveCost}. Reason: ${selected.candidate.reason}`;
    } else {
      selected = awaitCandidate;
      selected.disposition = "selected";
      selected.dispositionReason = "No active candidate was eligible; await_evidence selected instead of forcing an unsupported action.";
      const activeReasons = active.map((e) => `${e.candidate.type}: ${e.dispositionReason}`).join("; ");
      explanation =
        "Selected await_evidence because no active candidate was sufficiently supported" +
        (activeReasons ? ` (${activeReasons})` : " (no reasoning conclusions were supplied)") +
        ". This is an explicit no-action result, not a claim that evidence was examined and found satisfactory.";
    }

    const sortedCandidates = [...evaluated].sort((a, b) => {
      if (a === selected) return -1;
      if (b === selected) return 1;
      return compareEvaluated(a, b);
    });
    const capped = capCandidates(sortedCandidates, selected, config.maxCandidates);
    const omittedCandidateCount = evaluated.length - capped.length;
    // deferredCandidates only ever references candidates actually returned in
    // candidates[]; candidates omitted by the maxCandidates cap are reported
    // via metadata/limitations, never as dangling deferred references.
    const deferredCandidates: DeferredCandidate[] = capped
      .filter((e) => e !== selected)
      .sort(compareEvaluated)
      .map((e) => ({
        candidateId: e.candidate.id,
        candidateType: e.candidate.type,
        decisionKey: e.decisionKey,
        score: e.factors.score,
        reason: e.dispositionReason,
      }));

    const createdAt = this.now();
    const limitations: string[] = [
      "DecisionSystem selects an internal cognitive intention only; it does not perform the selected action.",
      "Scores are internal ranking heuristics in [0,1], not calibrated probabilities of correctness.",
      ...bundle.limitations.map((l) => `Bundle limitation: ${l}`),
      ...input.reasoningResults.flatMap((r) => r.limitations.map((l) => `Reasoning limitation (${r.operation}): ${l}`)),
    ];
    if (input.reasoningResults.length === 0) {
      limitations.push("No ReasoningResults were supplied; only await_evidence could be selected.");
    }
    if (goal === null) {
      limitations.push("No goal was supplied or present in the bundle; goal relevance is 0 for all candidates.");
    }
    limitations.push(
      "Decision deduplication is in-memory and bounded for this DecisionSystem instance (no persistence in M14b); a new evidence set (new distinct evidence refs for the same goal/action/target) legitimately permits reconsideration.",
    );
    if (contradictionCount > 0) {
      limitations.push(
        "Contradiction safeguards: propose_subgoal is blocked and focus_attention on a directly disputed/contradicted pattern is blocked while contradictions are unresolved; retrieve_memory/gather_evidence/investigate_relationship remain eligible (penalized) because retrieving or gathering evidence can resolve uncertainty, and investigate_uncertainty is never penalized.",
      );
    }
    if (omittedCandidateCount > 0) {
      limitations.push(
        `${omittedCandidateCount} evaluated candidate(s) omitted from candidates[] by the maxCandidates cap (${config.maxCandidates}); lowest-ranked under the documented ordering. deferredCandidates references only returned candidates.`,
      );
    }

    const decisionId = this.decisionIdFor(selected, capped, goal?.id ?? null, bundle.retrievalId);
    const result: DecisionResult = {
      id: decisionId,
      createdAt,
      goalId: goal?.id ?? null,
      bundleRetrievalId: bundle.retrievalId,
      reasoningResultIds: input.reasoningResults.map((r) => r.id),
      candidates: capped,
      selectedCandidate: structuredClone(selected.candidate) as CandidateAction,
      selectedDecisionKey: selected.decisionKey,
      deferredCandidates,
      evidenceRefs: dedupeRefs(capped.flatMap((e) => e.candidate.evidenceRefs)),
      explanation,
      limitations,
      config: { ...config },
      metadata: { candidateCount: capped.length, omittedCandidateCount, contradictionConclusionCount: contradictionCount },
    };

    this.recordKey(selected.decisionKey, decisionId);
    return result;
  }

  hasDecided(decisionKey: string): boolean {
    return this.seenDecisionKeys.has(decisionKey);
  }

  clearDecisionHistory(): void {
    this.seenDecisionKeys.clear();
  }

  decisionKeyFor(candidate: CandidateAction): string {
    const target = targetKey(candidate);
    const evidence = sortedUniqueStrings(candidate.evidenceRefs.map(refKey));
    return stableFingerprint([candidate.goalId ?? "", candidate.type, target, ...evidence]);
  }

  // -- validation / resolution -------------------------------------------

  private validateReasoningResult(result: ReasoningResult, bundle: EvidenceBundle): void {
    if (!result || typeof result !== "object") {
      throw new Error("Each ReasoningResult must be an object.");
    }
    if (!isNonEmptyString(result.id)) {
      throw new Error("Each ReasoningResult must have a non-empty string id.");
    }
    if (typeof result.bundleRetrievalId !== "string" || result.bundleRetrievalId.length === 0) {
      throw new Error(`ReasoningResult ${result.id} must have a non-empty string bundleRetrievalId.`);
    }
    if (result.bundleRetrievalId !== bundle.retrievalId) {
      throw new Error(
        `ReasoningResult ${result.id} was produced from bundle ${result.bundleRetrievalId}, not decision bundle ${bundle.retrievalId}; provenance mismatch rejected.`,
      );
    }
    if (!Array.isArray(result.conclusions)) {
      throw new Error(`ReasoningResult ${result.id}.conclusions must be an array.`);
    }
    if (!Array.isArray(result.limitations)) {
      throw new Error(`ReasoningResult ${result.id}.limitations must be an array.`);
    }
    const knownKinds = new Set([
      "relationship", "comparison", "similar_pattern", "disputed_evidence",
      "contradiction", "evidence_strength", "prediction", "prediction_unavailable",
    ]);
    for (const conclusion of result.conclusions) {
      if (!conclusion || typeof conclusion !== "object" || !isNonEmptyString(conclusion.id) || !isNonEmptyString(conclusion.kind)) {
        throw new Error(`ReasoningResult ${result.id} contains a malformed conclusion (missing id/kind).`);
      }
      if (!knownKinds.has(conclusion.kind)) {
        throw new Error(`ReasoningResult ${result.id} contains unknown conclusion kind "${conclusion.kind}".`);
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

  private resolveGoal(input: DecisionInput, bundle: EvidenceBundle): Goal | null {
    const goal = input.goal !== undefined ? input.goal : bundle.goal;
    if (goal === null || goal === undefined) return null;
    if (typeof goal !== "object" || !isNonEmptyString((goal as Goal).id)) {
      throw new Error("Decision goal must be null or a Goal with a non-empty string id.");
    }
    if (typeof goal.progress !== "number" || !Number.isFinite(goal.progress)) {
      throw new Error("Decision goal must have a finite numeric progress.");
    }
    return goal;
  }

  private resolveConfig(config: Partial<DecisionConfig> | null | undefined): DecisionConfig {
    const merged: DecisionConfig = { ...DEFAULT_DECISION_CONFIG, ...(config ?? {}) };
    if (!Number.isFinite(merged.minSelectionUtility) || merged.minSelectionUtility < 0 || merged.minSelectionUtility > 1) {
      throw new Error("Decision config minSelectionUtility must be a finite number between 0 and 1.");
    }
    if (!Number.isInteger(merged.maxCandidates) || merged.maxCandidates < 1 || merged.maxCandidates > 200) {
      throw new Error("Decision config maxCandidates must be an integer between 1 and 200.");
    }
    return merged;
  }

  // -- candidate generation ------------------------------------------------

  private generateCandidates(bundle: EvidenceBundle, results: ReasoningResult[], goal: Goal | null): Draft[] {
    const drafts = new Map<string, Draft>();
    const goalId = goal?.id ?? null;
    const refFor = this.refLookup(bundle);
    const add = (candidate: CandidateAction, strength: number) => {
      const key = `${candidate.type}:${targetKey(candidate)}`;
      const existing = drafts.get(key);
      if (!existing) {
        drafts.set(key, { candidate, strength });
        return;
      }
      mergeDraft(existing, candidate, strength);
    };

    for (const result of results) {
      for (const conclusion of result.conclusions) {
        const refs = dedupeRefs(conclusion.evidenceRefs);
        const base = {
          id: "",
          goalId,
          evidenceRefs: refs,
          reasoningResultIds: [result.id],
          conclusionIds: [conclusion.id],
          limitations: [] as string[],
          metadata: {} as Record<string, unknown>,
        };
        switch (conclusion.kind) {
          case "relationship": {
            const d = conclusion.details;
            const knowledgeIds = refs.filter((r) => r.source === "semantic").map((r) => r.sourceId);
            add({
              ...base, type: "investigate_relationship", subject: d.from, predicate: d.predicate, object: d.to,
              knowledgeIds: sortedUniqueStrings(knowledgeIds),
              reason: `Relationship ${d.from} --${d.predicate}--> ${d.to} was concluded at depth ${d.depth}; investigate it further.`,
              limitations: [],
            }, depthStrength(d.depth));
            break;
          }
          case "comparison": {
            const d = conclusion.details;
            add({
              ...base, type: "retrieve_memory", targetPatternId: d.knowledgeA.subject,
              targetConceptId: this.conceptForPattern(bundle, d.knowledgeA.subject),
              knowledgeIds: sortedUniqueStrings([d.knowledgeA.id, d.knowledgeB.id]),
              reason: "Comparison of two knowledge records is available; retrieve both records to examine shared and differing evidence.",
              limitations: ["Recorded-field comparison does not assert semantic equivalence of the two records."],
            }, 0.5);
            break;
          }
          case "similar_pattern": {
            const d = conclusion.details;
            add({
              ...base, type: "focus_attention", targetPatternId: d.targetPatternId,
              targetConceptId: this.conceptForPattern(bundle, d.targetPatternId),
              reason: `Pattern ${d.patternId} is similar to ${d.targetPatternId} (RMS distance ${d.distance} <= threshold ${d.threshold}); focus attention on the target pattern for comparison.`,
              limitations: [],
              metadata: { similarPatternId: d.patternId, distance: d.distance, threshold: d.threshold },
            }, clamp01(1 - d.distance / d.threshold));
            break;
          }
          case "disputed_evidence": {
            const d = conclusion.details;
            add({
              ...base, type: "investigate_uncertainty", uncertaintyKind: "disputed_evidence",
              subject: d.subject, predicate: d.predicate,
              relatedPatternIds: sortedUniqueStrings([d.subject, d.object]),
              relatedKnowledgeIds: [d.knowledgeId],
              reason: `Disputed evidence for ${d.subject} --${d.predicate}--> ${d.object}: ${d.reasons.join("; ")}.`,
              limitations: [],
            }, 0.7);
            break;
          }
          case "contradiction": {
            const d = conclusion.details;
            add({
              ...base, type: "investigate_uncertainty", uncertaintyKind: "contradiction",
              subject: d.subject, predicate: d.predicate,
              relatedPatternIds: sortedUniqueStrings(d.objects),
              relatedKnowledgeIds: sortedUniqueStrings(d.knowledgeIds),
              reason: `Contradiction for functional predicate ${d.predicate} of ${d.subject}: multiple objects ${d.objects.join(", ")}.`,
              limitations: [],
            }, 0.7);
            break;
          }
          case "evidence_strength": {
            const d = conclusion.details;
            if (d.level === "insufficient" || d.level === "weak") {
              add({
                ...base, type: "gather_evidence", subject: d.claim.subject, predicate: d.claim.predicate, object: d.claim.object,
                relatedPatternIds: sortedUniqueStrings([d.claim.subject, d.claim.object]),
                relatedKnowledgeIds: sortedUniqueStrings(d.matchingKnowledgeIds),
                reason: `Evidence strength for ${d.claim.subject} --${d.claim.predicate}--> ${d.claim.object} is "${d.level}" (${d.supportingDistinctEpisodeCount} distinct supporting episode(s)); gather more evidence.`,
                limitations: d.level === "insufficient" && refs.length === 0 ? ["No matching knowledge in the bundle; this candidate carries no supporting evidence refs and cannot be selected."] : [],
              }, strengthOrdinal(d.level));
            } else if (d.level === "moderate") {
              if (d.contradictingDistinctEpisodeCount > 0) {
                add({
                  ...base, type: "investigate_uncertainty", uncertaintyKind: "evidence_strength",
                  subject: d.claim.subject, predicate: d.claim.predicate,
                  relatedPatternIds: sortedUniqueStrings([d.claim.subject, d.claim.object]),
                  relatedKnowledgeIds: sortedUniqueStrings(d.matchingKnowledgeIds),
                  reason: `Moderate evidence for ${d.claim.subject} --${d.claim.predicate}--> ${d.claim.object} coexists with ${d.contradictingDistinctEpisodeCount} distinct contradicting episode(s); investigate the uncertainty.`,
                  limitations: [],
                }, strengthOrdinal(d.level));
              }
              add({
                ...base, type: "retrieve_memory", targetPatternId: d.claim.subject,
                targetConceptId: this.conceptForPattern(bundle, d.claim.subject),
                knowledgeIds: sortedUniqueStrings(d.matchingKnowledgeIds),
                reason: `Moderate evidence exists for ${d.claim.subject} --${d.claim.predicate}--> ${d.claim.object}; retrieve the matching knowledge to inspect it.`,
                limitations: [],
              }, strengthOrdinal(d.level));
            } else {
              const goalRelated = goal !== null && goalMatchesClaim(goal, d.claim.subject, d.claim.object);
              if (goalRelated) {
                add({
                  ...base, type: "propose_subgoal", parentGoalId: goal!.id,
                  description: `Investigate ${d.claim.subject} --${d.claim.predicate}--> ${d.claim.object} in support of goal ${goal!.id}`,
                  targetPatternId: d.claim.subject,
                  targetConceptId: this.conceptForPattern(bundle, d.claim.subject),
                  reason: `Strong distinct-episode evidence supports ${d.claim.subject} --${d.claim.predicate}--> ${d.claim.object} and it is relevant to the active goal; propose a subgoal to build on it.`,
                  limitations: ["Proposing a subgoal is an internal intention; DecisionSystem does not create or execute any goal."],
                }, 1);
              } else {
                add({
                  ...base, type: "focus_attention", targetPatternId: d.claim.subject,
                  targetConceptId: this.conceptForPattern(bundle, d.claim.subject),
                  reason: `Strong distinct-episode evidence supports ${d.claim.subject} --${d.claim.predicate}--> ${d.claim.object}; focus attention on the subject pattern.`,
                  limitations: goal === null ? [] : ["Claim is not directly related to the active goal; goal relevance is 0."],
                }, 1);
              }
            }
            break;
          }
          case "prediction": {
            const d = conclusion.details;
            if (d.isObservedFact !== false) {
              throw new Error(`Prediction conclusion ${conclusion.id} must carry isObservedFact: false.`);
            }
            if (d.predictedProbability < UNCERTAIN_SHARE_THRESHOLD) {
              add({
                ...base, type: "investigate_uncertainty", uncertaintyKind: "prediction",
                subject: d.previousPatternId, predicate: "followed_by",
                relatedPatternIds: sortedUniqueStrings([d.previousPatternId, d.predictedPatternId]),
                relatedKnowledgeIds: [],
                reason: `Prediction that ${d.predictedPatternId} follows ${d.previousPatternId} has recorded successor share ${d.predictedProbability} (< ${UNCERTAIN_SHARE_THRESHOLD}) over ${d.totalOccurrences} recorded transition(s); the successor is uncertain.`,
                limitations: ["Prediction is not an observed fact (isObservedFact: false); recorded successor share is a transition frequency, not a calibrated probability of correctness."],
              }, clamp01(d.predictedProbability));
            } else {
              add({
                ...base, type: "focus_attention", targetPatternId: d.predictedPatternId,
                targetConceptId: this.conceptForPattern(bundle, d.predictedPatternId),
                reason: `Prediction suggests ${d.predictedPatternId} follows ${d.previousPatternId} with recorded successor share ${d.predictedProbability} over ${d.totalOccurrences} recorded transition(s); focus attention on the predicted pattern so a later observation can be compared.`,
                limitations: ["Prediction is not an observed fact (isObservedFact: false); recorded successor share is a transition frequency, not a calibrated probability of correctness."],
              }, clamp01(d.predictedProbability));
            }
            break;
          }
          case "prediction_unavailable": {
            const d = conclusion.details;
            add({
              ...base, type: "gather_evidence", subject: d.previousPatternId, predicate: "followed_by", object: null,
              relatedPatternIds: d.previousPatternId ? [d.previousPatternId] : [],
              relatedKnowledgeIds: [],
              reason: d.previousPatternId
                ? `No recorded transitions follow ${d.previousPatternId}; gather evidence for that context.`
                : "Sequence projection was unavailable because no source pattern context was supplied; gather evidence.",
              limitations: ["Prediction unavailable is absence of recorded transitions, not evidence that any successor is wrong."],
            }, 0.1);
            break;
          }
        }
      }
    }

    // Goal-driven retrieval: an unfinished goal with related bundle evidence
    // warrants retrieving that memory even when no single conclusion does.
    if (goal !== null && goal.progress < 1) {
      const goalRefs = this.goalRelatedRefs(bundle, goal, refFor);
      if (goalRefs.length > 0) {
        const targetPatternId = goal.target.kind === "pattern" ? goal.target.id : (goal.target.relatedPatternIds[0] ?? null);
        const targetConceptId = goal.target.kind === "concept" ? goal.target.id : (goal.target.relatedConceptIds[0] ?? null);
        add({
          id: "", goalId: goal.id, evidenceRefs: goalRefs, reasoningResultIds: [],
          conclusionIds: [], limitations: [], metadata: {},
          type: "retrieve_memory", targetPatternId, targetConceptId,
          knowledgeIds: sortedUniqueStrings(goalRefs.filter((r) => r.source === "semantic").map((r) => r.sourceId)),
          reason: `Goal ${goal.id} is unfinished (progress ${goal.progress}) and the bundle contains ${goalRefs.length} related evidence item(s); retrieve relevant memory.`,
        }, 0.5);
      }
    }

    for (const draft of drafts.values()) {
      draft.candidate.id = `candidate-${stableFingerprint([
        draft.candidate.goalId ?? "", draft.candidate.type, targetKey(draft.candidate),
        ...sortedUniqueStrings(draft.candidate.evidenceRefs.map(refKey)),
        ...sortedUniqueStrings(draft.candidate.conclusionIds),
      ]).slice(0, 32)}`;
      draft.candidate.evidenceRefs = dedupeRefs(draft.candidate.evidenceRefs);
      draft.candidate.reasoningResultIds = sortedUniqueStrings(draft.candidate.reasoningResultIds);
      draft.candidate.conclusionIds = sortedUniqueStrings(draft.candidate.conclusionIds);
      draft.candidate.limitations = sortedUniqueStrings(draft.candidate.limitations);
      draft.candidate.reason = sortedUniqueStrings(draft.candidate.reason.split("; ")).join("; ");
    }

    const awaitDraft: Draft = {
      candidate: {
        id: `candidate-${stableFingerprint([goalId ?? "", "await_evidence", "await"]).slice(0, 32)}`,
        type: "await_evidence", goalId, evidenceRefs: [], reasoningResultIds: sortedUniqueStrings(results.map((r) => r.id)),
        conclusionIds: [], reason: "No sufficiently supported active action; await further evidence.",
        limitations: ["Fallback no-action candidate; it is selected only when no active candidate is eligible."],
        metadata: {},
      },
      strength: 0,
    };
    return [...drafts.values(), awaitDraft];
  }

  private goalRelatedRefs(bundle: EvidenceBundle, goal: Goal, refFor: (source: EvidenceReference["source"], sourceId: string) => EvidenceReference): EvidenceReference[] {
    const patternIds = new Set<string>([
      ...(goal.target.kind === "pattern" ? [goal.target.id] : []),
      ...goal.target.relatedPatternIds,
    ]);
    const knowledgeIds = new Set<string>(goal.evidenceKnowledgeIds ?? []);
    const refs: EvidenceReference[] = [];
    for (const episode of bundle.episodes) {
      if (episode.patternId && patternIds.has(episode.patternId)) refs.push(refFor("episodic", episode.id));
    }
    for (const item of bundle.semanticKnowledge) {
      if (knowledgeIds.has(item.id) || patternIds.has(item.subject) || patternIds.has(item.object)) refs.push(refFor("semantic", item.id));
    }
    for (const pattern of bundle.patterns) {
      if (patternIds.has(pattern.id)) refs.push(refFor("pattern", pattern.id));
    }
    if ((goal.evidenceEpisodeIds ?? []).length > 0 || (goal.evidenceKnowledgeIds ?? []).length > 0) {
      refs.push(refFor("goal", goal.id));
    }
    return dedupeRefs(refs);
  }

  private refLookup(bundle: EvidenceBundle): (source: EvidenceReference["source"], sourceId: string) => EvidenceReference {
    return (source, sourceId) => {
      const found = bundle.references.find((r) => r.source === source && r.sourceId === sourceId);
      return found ? { ...found } : { source, sourceId, retrievedAt: bundle.retrievedAt };
    };
  }

  private conceptForPattern(bundle: EvidenceBundle, patternId: string): string | null {
    const concepts = bundle.concepts.filter((c) => c.memberPatternIds.includes(patternId)).sort((a, b) => a.id.localeCompare(b.id));
    return concepts[0]?.id ?? null;
  }

  // -- scoring ---------------------------------------------------------------

  private score(candidate: CandidateAction, strength: number, goal: Goal | null, contradictionCount: number, config: DecisionConfig): ScoringFactors {
    const notes: string[] = [];
    const goalRelevance = candidate.type === "await_evidence" ? 0 : computeGoalRelevance(candidate, goal, notes);
    const evidenceSupport = evidenceSaturation(candidate.evidenceRefs.length);
    const reasoningStrength = clamp01(strength);
    const uncertaintyValue = UNCERTAINTY_VALUE_BY_TYPE[candidate.type];
    const contradictionPenalty = candidate.type === "investigate_uncertainty" || candidate.type === "await_evidence"
      ? 0
      : Math.min(0.5, 0.25 * contradictionCount);
    if (contradictionPenalty > 0) notes.push(`Contradiction penalty ${contradictionPenalty} applied (${contradictionCount} contradictory conclusion(s) present).`);
    const cognitiveCost = COGNITIVE_COST[candidate.type];
    let score =
      0.35 * goalRelevance + 0.30 * evidenceSupport + 0.20 * reasoningStrength +
      0.15 * uncertaintyValue - 0.35 * contradictionPenalty - 0.15 * cognitiveCost;
    score = clamp01(score);
    if (candidate.type !== "await_evidence" && candidate.evidenceRefs.length === 0) {
      score = Math.min(score, NO_EVIDENCE_SCORE_CAP);
      notes.push(`Score capped at ${NO_EVIDENCE_SCORE_CAP} because the candidate has no supporting evidence references.`);
    }
    if (candidate.type === "await_evidence") {
      score = 0;
      notes.push("Fallback candidate; score 0 by definition, selected only when no active candidate is eligible.");
    }
    void config;
    return { goalRelevance, evidenceSupport, reasoningStrength, uncertaintyValue, contradictionPenalty, cognitiveCost, score, notes };
  }

  private decisionIdFor(selected: EvaluatedCandidate, candidates: EvaluatedCandidate[], goalId: string | null, bundleRetrievalId: string): string {
    const fp = stableFingerprint([
      goalId ?? "", bundleRetrievalId, selected.decisionKey,
      ...candidates.map((c) => c.decisionKey).sort(),
      ...candidates.flatMap((c) => c.candidate.evidenceRefs.map(refKey)).sort(),
    ]);
    return `decision-${fp.slice(0, 32)}`;
  }

  private recordKey(key: string, decisionId: string): void {
    if (this.maxDecisionHistory === 0) return;
    if (!this.seenDecisionKeys.has(key)) {
      while (this.seenDecisionKeys.size >= this.maxDecisionHistory) {
        const oldest = this.seenDecisionKeys.keys().next().value;
        if (oldest === undefined) break;
        this.seenDecisionKeys.delete(oldest);
      }
    }
    this.seenDecisionKeys.set(key, decisionId);
  }
}

interface Draft {
  candidate: CandidateAction;
  strength: number;
}

function mergeDraft(existing: Draft, incoming: CandidateAction, incomingStrength: number): void {
  const a = existing.candidate;
  a.evidenceRefs = dedupeRefs([...a.evidenceRefs, ...incoming.evidenceRefs]);
  a.reasoningResultIds = sortedUniqueStrings([...a.reasoningResultIds, ...incoming.reasoningResultIds]);
  a.conclusionIds = sortedUniqueStrings([...a.conclusionIds, ...incoming.conclusionIds]);
  a.limitations = sortedUniqueStrings([...a.limitations, ...incoming.limitations]);
  a.reason = `${a.reason}; ${incoming.reason}`;
  a.metadata = { ...a.metadata, ...incoming.metadata };
  existing.strength = Math.max(existing.strength, clamp01(incomingStrength));
  if (a.type === "retrieve_memory" && incoming.type === "retrieve_memory") {
    a.knowledgeIds = sortedUniqueStrings([...a.knowledgeIds, ...incoming.knowledgeIds]);
    a.targetPatternId = a.targetPatternId ?? incoming.targetPatternId;
    a.targetConceptId = a.targetConceptId ?? incoming.targetConceptId;
  }
  if (a.type === "investigate_relationship" && incoming.type === "investigate_relationship") {
    a.knowledgeIds = sortedUniqueStrings([...a.knowledgeIds, ...incoming.knowledgeIds]);
  }
  if (a.type === "investigate_uncertainty" && incoming.type === "investigate_uncertainty") {
    a.relatedPatternIds = sortedUniqueStrings([...a.relatedPatternIds, ...incoming.relatedPatternIds]);
    a.relatedKnowledgeIds = sortedUniqueStrings([...a.relatedKnowledgeIds, ...incoming.relatedKnowledgeIds]);
  }
  if (a.type === "gather_evidence" && incoming.type === "gather_evidence") {
    a.relatedPatternIds = sortedUniqueStrings([...a.relatedPatternIds, ...incoming.relatedPatternIds]);
    a.relatedKnowledgeIds = sortedUniqueStrings([...a.relatedKnowledgeIds, ...incoming.relatedKnowledgeIds]);
  }
}

export function targetKey(candidate: CandidateAction): string {
  // Identity includes every payload field that can change the meaning of the
  // proposed action; unordered ID lists are sorted/deduplicated first.
  // Metadata, reasons and timestamps are deliberately excluded. Knowledge IDs
  // are action parameters only for retrieve_memory (what to retrieve), so they
  // are part of its identity; for relationship/uncertainty/gather candidates
  // they are supporting provenance and merging unions them instead.
  switch (candidate.type) {
    case "focus_attention":
      return `${candidate.targetPatternId}::${candidate.targetConceptId ?? ""}`;
    case "retrieve_memory":
      return `${candidate.targetPatternId ?? ""}::${candidate.targetConceptId ?? ""}::${sortedUniqueStrings(candidate.knowledgeIds).join(",")}`;
    case "investigate_relationship":
      return `${candidate.subject}::${candidate.predicate}::${candidate.object}`;
    case "investigate_uncertainty":
      return `${candidate.uncertaintyKind}:${candidate.subject ?? ""}::${candidate.predicate ?? ""}::${sortedUniqueStrings(candidate.relatedPatternIds).join(",")}`;
    case "gather_evidence":
      return `${candidate.subject ?? ""}::${candidate.predicate ?? ""}::${candidate.object ?? ""}::${sortedUniqueStrings(candidate.relatedPatternIds).join(",")}`;
    case "propose_subgoal":
      return `${candidate.parentGoalId ?? ""}::${candidate.targetPatternId ?? ""}::${candidate.targetConceptId ?? ""}::${candidate.description}`;
    case "await_evidence":
      return "await";
  }
}

function compareEvaluated(a: EvaluatedCandidate, b: EvaluatedCandidate): number {
  if (b.factors.score !== a.factors.score) return b.factors.score - a.factors.score;
  if (b.factors.goalRelevance !== a.factors.goalRelevance) return b.factors.goalRelevance - a.factors.goalRelevance;
  if (b.factors.evidenceSupport !== a.factors.evidenceSupport) return b.factors.evidenceSupport - a.factors.evidenceSupport;
  if (a.factors.cognitiveCost !== b.factors.cognitiveCost) return a.factors.cognitiveCost - b.factors.cognitiveCost;
  const byType = a.candidate.type.localeCompare(b.candidate.type);
  if (byType !== 0) return byType;
  const byTarget = targetKey(a.candidate).localeCompare(targetKey(b.candidate));
  if (byTarget !== 0) return byTarget;
  return a.candidate.id.localeCompare(b.candidate.id);
}

function capCandidates(sorted: EvaluatedCandidate[], selected: EvaluatedCandidate, maxCandidates: number): EvaluatedCandidate[] {
  if (sorted.length <= maxCandidates) return sorted;
  const result = sorted.slice(0, maxCandidates);
  if (!result.includes(selected)) {
    result[result.length - 1] = selected;
  }
  return result;
}

function computeGoalRelevance(candidate: CandidateAction, goal: Goal | null, notes: string[]): number {
  if (goal === null) {
    notes.push("No active goal; goal relevance 0.");
    return 0;
  }
  if (goal.progress >= 1) {
    notes.push("Goal is complete (progress >= 1); goal relevance 0.");
    return 0;
  }
  const patternIds = new Set<string>([
    ...(goal.target.kind === "pattern" ? [goal.target.id] : []),
    ...goal.target.relatedPatternIds,
  ]);
  const conceptIds = new Set<string>([
    ...(goal.target.kind === "concept" ? [goal.target.id] : []),
    ...goal.target.relatedConceptIds,
  ]);
  const knowledgeIds = new Set<string>(goal.evidenceKnowledgeIds ?? []);
  const candPatterns = candidatePatternIds(candidate);
  const candConcepts = candidateConceptIds(candidate);
  const candKnowledge = candidateKnowledgeIds(candidate);
  if (candKnowledge.some((id) => knowledgeIds.has(id))) {
    notes.push("Candidate directly references knowledge recorded as goal evidence.");
    return 1;
  }
  const patternHit = candPatterns.some((id) => patternIds.has(id));
  const conceptHit = candConcepts.some((id) => conceptIds.has(id));
  if (patternHit && conceptHit) return 1;
  if (patternHit || conceptHit) {
    notes.push("Candidate partially overlaps the goal target (pattern or concept).");
    return patternHit && candidate.type === "investigate_relationship" ? 0.5 : 0.5;
  }
  notes.push("Candidate does not overlap the goal target or recorded goal evidence.");
  return 0;
}

function candidatePatternIds(candidate: CandidateAction): string[] {
  switch (candidate.type) {
    case "focus_attention": return [candidate.targetPatternId];
    case "retrieve_memory": return candidate.targetPatternId ? [candidate.targetPatternId] : [];
    case "investigate_relationship": return [candidate.subject, candidate.object];
    case "investigate_uncertainty": return [...candidate.relatedPatternIds, ...(candidate.subject ? [candidate.subject] : [])];
    case "gather_evidence": return [...candidate.relatedPatternIds, ...(candidate.subject ? [candidate.subject] : []), ...(candidate.object ? [candidate.object] : [])];
    case "propose_subgoal": return candidate.targetPatternId ? [candidate.targetPatternId] : [];
    case "await_evidence": return [];
  }
}

function candidateConceptIds(candidate: CandidateAction): string[] {
  switch (candidate.type) {
    case "focus_attention": return candidate.targetConceptId ? [candidate.targetConceptId] : [];
    case "retrieve_memory": return candidate.targetConceptId ? [candidate.targetConceptId] : [];
    case "propose_subgoal": return candidate.targetConceptId ? [candidate.targetConceptId] : [];
    default: return [];
  }
}

function candidateKnowledgeIds(candidate: CandidateAction): string[] {
  switch (candidate.type) {
    case "retrieve_memory": return candidate.knowledgeIds;
    case "investigate_relationship": return candidate.knowledgeIds;
    case "investigate_uncertainty": return candidate.relatedKnowledgeIds;
    case "gather_evidence": return candidate.relatedKnowledgeIds;
    default: return [];
  }
}

function goalMatchesClaim(goal: Goal, subject: string, object: string): boolean {
  const patternIds = new Set<string>([
    ...(goal.target.kind === "pattern" ? [goal.target.id] : []),
    ...goal.target.relatedPatternIds,
  ]);
  return patternIds.has(subject) || patternIds.has(object) || goal.target.id === subject || goal.target.id === object;
}

function countContradictoryConclusions(results: ReasoningResult[]): number {
  let count = 0;
  for (const result of results) {
    for (const conclusion of result.conclusions) {
      if (conclusion.kind === "contradiction" || conclusion.kind === "disputed_evidence") count++;
    }
  }
  return count;
}

function contestedPatterns(results: ReasoningResult[]): Set<string> {
  const contested = new Set<string>();
  for (const result of results) {
    for (const conclusion of result.conclusions) {
      if (conclusion.kind === "contradiction") {
        contested.add(conclusion.details.subject);
        for (const object of conclusion.details.objects) contested.add(object);
      } else if (conclusion.kind === "disputed_evidence") {
        contested.add(conclusion.details.subject);
        contested.add(conclusion.details.object);
      }
    }
  }
  return contested;
}

function depthStrength(depth: number): number {
  if (depth <= 1) return 0.8;
  if (depth === 2) return 0.6;
  return 0.4;
}

function strengthOrdinal(level: string): number {
  switch (level) {
    case "strong": return 1;
    case "moderate": return 0.66;
    case "weak": return 0.33;
    default: return 0;
  }
}

function evidenceSaturation(distinctRefs: number): number {
  if (distinctRefs <= 0) return 0;
  if (distinctRefs === 1) return 0.4;
  if (distinctRefs === 2) return 0.6;
  if (distinctRefs === 3) return 0.8;
  return 1;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}
