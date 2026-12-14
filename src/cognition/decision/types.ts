import { createHash } from "node:crypto";

import type { EvidenceBundle, EvidenceReference, ReasoningResult } from "../reasoning/types.js";
import type { Goal } from "../goals/GoalSystem.js";

// Shared types for M14b (DecisionSystem + OutcomeEvaluator).
//
// Both modules consume M14a results (EvidenceBundle / ReasoningResult) and
// never own or mutate episodic, semantic, pattern, concept, consolidated,
// working-memory or goal state. DecisionSystem only *selects* an internal
// cognitive intention; it never performs it. OutcomeEvaluator only produces
// structured feedback; later runtime integration (M14c) decides how feedback
// is consumed. No external action, network, shell or filesystem capability
// exists in these types.

// ---------------------------------------------------------------------------
// Candidate actions (discriminated union on `type`)
// ---------------------------------------------------------------------------

export type CandidateActionType =
  | "focus_attention"
  | "retrieve_memory"
  | "investigate_relationship"
  | "investigate_uncertainty"
  | "gather_evidence"
  | "propose_subgoal"
  | "await_evidence";

export interface CandidateBase {
  id: string;
  goalId: string | null;
  evidenceRefs: EvidenceReference[];
  reasoningResultIds: string[];
  conclusionIds: string[];
  reason: string;
  limitations: string[];
  metadata: Record<string, unknown>;
}

export interface FocusAttentionCandidate extends CandidateBase {
  type: "focus_attention";
  targetPatternId: string;
  targetConceptId: string | null;
}

export interface RetrieveMemoryCandidate extends CandidateBase {
  type: "retrieve_memory";
  targetPatternId: string | null;
  targetConceptId: string | null;
  knowledgeIds: string[];
}

export interface InvestigateRelationshipCandidate extends CandidateBase {
  type: "investigate_relationship";
  subject: string;
  predicate: string;
  object: string;
  knowledgeIds: string[];
}

export type UncertaintyKind = "contradiction" | "disputed_evidence" | "prediction" | "evidence_strength";

export interface InvestigateUncertaintyCandidate extends CandidateBase {
  type: "investigate_uncertainty";
  uncertaintyKind: UncertaintyKind;
  subject: string | null;
  predicate: string | null;
  relatedPatternIds: string[];
  relatedKnowledgeIds: string[];
}

export interface GatherEvidenceCandidate extends CandidateBase {
  type: "gather_evidence";
  subject: string | null;
  predicate: string | null;
  object: string | null;
  relatedPatternIds: string[];
  relatedKnowledgeIds: string[];
}

export interface ProposeSubgoalCandidate extends CandidateBase {
  type: "propose_subgoal";
  parentGoalId: string | null;
  description: string;
  targetPatternId: string | null;
  targetConceptId: string | null;
}

export interface AwaitEvidenceCandidate extends CandidateBase {
  type: "await_evidence";
}

export type CandidateAction =
  | FocusAttentionCandidate
  | RetrieveMemoryCandidate
  | InvestigateRelationshipCandidate
  | InvestigateUncertaintyCandidate
  | GatherEvidenceCandidate
  | ProposeSubgoalCandidate
  | AwaitEvidenceCandidate;

// ---------------------------------------------------------------------------
// DecisionSystem types
// ---------------------------------------------------------------------------

export interface ScoringFactors {
  goalRelevance: number;
  evidenceSupport: number;
  reasoningStrength: number;
  uncertaintyValue: number;
  contradictionPenalty: number;
  cognitiveCost: number;
  score: number;
  notes: string[];
}

export type CandidateDisposition = "selected" | "deferred" | "rejected";

export interface EvaluatedCandidate {
  candidate: CandidateAction;
  decisionKey: string;
  factors: ScoringFactors;
  eligible: boolean;
  disposition: CandidateDisposition;
  dispositionReason: string;
}

export interface DeferredCandidate {
  candidateId: string;
  candidateType: CandidateActionType;
  decisionKey: string;
  score: number;
  reason: string;
}

export interface DecisionConfig {
  minSelectionUtility: number;
  maxCandidates: number;
}

export const DEFAULT_DECISION_CONFIG: DecisionConfig = {
  // Below this ranking score no active candidate is selected. The score is an
  // internal ranking heuristic in [0,1], not a probability of correctness.
  minSelectionUtility: 0.35,
  maxCandidates: 20,
};

export interface DecisionInput {
  bundle: EvidenceBundle;
  reasoningResults: ReasoningResult[];
  goal?: Goal | null;
  config?: Partial<DecisionConfig> | null;
}

export interface OutcomeEvaluationOptions {
  evaluatedAt?: number;
}

export interface DecisionResult {
  id: string;
  createdAt: number;
  goalId: string | null;
  bundleRetrievalId: string;
  reasoningResultIds: string[];
  candidates: EvaluatedCandidate[];
  selectedCandidate: CandidateAction;
  selectedDecisionKey: string;
  deferredCandidates: DeferredCandidate[];
  evidenceRefs: EvidenceReference[];
  explanation: string;
  limitations: string[];
  config: DecisionConfig;
  metadata: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// OutcomeEvaluator types
// ---------------------------------------------------------------------------

export type OutcomeCategory =
  | "success"
  | "partial_success"
  | "failure"
  | "inconclusive"
  | "awaiting_evidence"
  | "not_applicable";

export type PredictionComparisonKind =
  | "matched"
  | "contradicted"
  | "partially_matched"
  | "no_observation"
  | "insufficient_context"
  | "not_applicable";

export interface PredictionComparison {
  kind: PredictionComparisonKind;
  predictionConclusionId: string | null;
  previousPatternId: string | null;
  previousPatternId2: string | null;
  predictedPatternId: string | null;
  matchedEpisodeIds: string[];
  contradictingEpisodeIds: string[];
  contextEpisodeIds: string[];
  explanation: string;
}

export interface GoalProgressDelta {
  goalId: string;
  previousProgress: number;
  currentProgress: number;
  delta: number;
  previousStatus: string;
  currentStatus: string;
}

export type SequenceContinuity = "contiguous" | "filtered" | "unknown";

export interface OutcomeEvaluationInput {
  decision: DecisionResult;
  reasoningResult?: ReasoningResult | null;
  predictionConclusionId?: string | null;
  originalBundle?: EvidenceBundle | null;
  subsequentBundle: EvidenceBundle;
  originalGoal?: Goal | null;
  currentGoal?: Goal | null;
  // Explicit temporal eligibility boundary (observation-timestamp domain).
  // Only episodes with timestamp strictly greater than the cutoff are
  // eligible as subsequent outcome evidence; an episode exactly at the
  // cutoff is NOT eligible. The default cutoff is decision.createdAt
  // (selection time — retrieval precedes selection, so post-retrieval but
  // pre-decision observations are never subsequent evidence). An explicit
  // cutoff earlier than decision.createdAt is rejected; a later cutoff is
  // respected.
  evaluationCutoff?: number | null;
  // Whether the subsequent episodes are known to form a contiguous
  // observation sequence ("contiguous"), a relevance-filtered subset
  // ("filtered"), or continuity is not established ("unknown", default).
  // Prediction context matching is conclusive only for "contiguous".
  continuity?: SequenceContinuity | null;
}

export interface OutcomeFeedback {
  id: string;
  evaluationKey: string;
  evaluatedAt: number;
  decisionId: string;
  candidateId: string;
  candidateType: CandidateActionType;
  goalId: string | null;
  category: OutcomeCategory;
  predictionComparison: PredictionComparison | null;
  previousEvidenceRefs: EvidenceReference[];
  subsequentEvidenceRefs: EvidenceReference[];
  supportingRefs: EvidenceReference[];
  contradictingRefs: EvidenceReference[];
  laterEpisodeIds: string[];
  excludedOriginalEpisodeIds: string[];
  excludedPreCutoffEpisodeIds: string[];
  temporalCutoff: number;
  continuity: SequenceContinuity;
  goalProgress: GoalProgressDelta | null;
  explanation: string;
  limitations: string[];
  metadata: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Shared deterministic helpers (used by both modules; no store access)
// ---------------------------------------------------------------------------

export function refKey(ref: EvidenceReference): string {
  return `${ref.source}:${ref.sourceId}`;
}

export function dedupeRefs(refs: EvidenceReference[]): EvidenceReference[] {
  const seen = new Set<string>();
  const result: EvidenceReference[] = [];
  for (const ref of refs) {
    const key = refKey(ref);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ ...ref });
  }
  result.sort((a, b) => (a.source === b.source ? a.sourceId.localeCompare(b.sourceId) : a.source.localeCompare(b.source)));
  return result;
}

export function cloneRefs(refs: EvidenceReference[]): EvidenceReference[] {
  return refs.map((r) => ({ ...r }));
}

export function stableFingerprint(parts: readonly string[]): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

export function requireEvidenceBundle(bundle: EvidenceBundle, caller: string): void {
  if (!bundle || typeof bundle !== "object") {
    throw new Error(`${caller} requires a valid EvidenceBundle.`);
  }
  if (typeof bundle.retrievalId !== "string" || bundle.retrievalId.length === 0) {
    throw new Error("EvidenceBundle must have a non-empty string retrievalId.");
  }
  if (typeof bundle.retrievedAt !== "number" || !Number.isFinite(bundle.retrievedAt)) {
    throw new Error("EvidenceBundle must have a finite numeric retrievedAt.");
  }
  const arrayFields = [
    "episodes",
    "semanticKnowledge",
    "patterns",
    "concepts",
    "consolidatedMemories",
    "workingMemoryEntries",
    "references",
    "sourceStatus",
    "limitations",
  ] as const;
  for (const field of arrayFields) {
    if (!Array.isArray(bundle[field])) {
      throw new Error(`EvidenceBundle.${field} must be an array.`);
    }
  }
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

export function sortedUniqueStrings(values: string[]): string[] {
  return [...new Set(values)].sort();
}
