import type { Episode } from "../../memory/EpisodicMemory.js";
import type { SemanticKnowledge, SemanticStatus } from "../../memory/SemanticMemory.js";
import type { StoredPattern } from "../../memory/PatternStore.js";
import type { Concept } from "../concept-formation/ConceptFormation.js";
import type { ConsolidatedMemory } from "../../memory/MemoryConsolidation.js";
import type { WorkspaceEntry } from "../../memory/WorkingMemory.js";
import type { Goal } from "../goals/GoalSystem.js";

export type EvidenceSourceKind =
  | "episodic"
  | "semantic"
  | "pattern"
  | "concept"
  | "consolidated"
  | "working_memory"
  | "goal";

export interface EvidenceReference {
  source: EvidenceSourceKind;
  sourceId: string;
  retrievedAt: number;
}

export interface EvidenceRetrievalLimits {
  maxEpisodes: number;
  maxSemanticKnowledge: number;
  maxPatterns: number;
  maxConcepts: number;
  maxConsolidatedMemories: number;
  maxWorkingMemoryEntries: number;
}

export const DEFAULT_EVIDENCE_LIMITS: EvidenceRetrievalLimits = {
  maxEpisodes: 20,
  maxSemanticKnowledge: 20,
  maxPatterns: 20,
  maxConcepts: 10,
  maxConsolidatedMemories: 20,
  maxWorkingMemoryEntries: 20,
};

export interface EvidenceRetrievalRequest {
  goalId?: string;
  goal?: Goal;
  currentEpisode?: Episode;
  episodeId?: string;
  patternIds?: string[];
  conceptIds?: string[];
  workingMemoryEntryIds?: string[];
  limits?: Partial<EvidenceRetrievalLimits>;
}

export type EvidenceSourceStatusValue = "ok" | "unavailable" | "error" | "not_found";

export interface EvidenceSourceStatus {
  source: EvidenceSourceKind;
  status: EvidenceSourceStatusValue;
  retrievedCount: number;
  message?: string;
}

export interface EvidenceBundle {
  retrievalId: string;
  retrievedAt: number;
  goal: Goal | null;
  currentEpisode: Episode | null;
  episodes: Episode[];
  semanticKnowledge: SemanticKnowledge[];
  patterns: StoredPattern[];
  concepts: Concept[];
  consolidatedMemories: ConsolidatedMemory[];
  workingMemoryEntries: WorkspaceEntry[];
  references: EvidenceReference[];
  sourceStatus: EvidenceSourceStatus[];
  limitations: string[];
  limits: EvidenceRetrievalLimits;
}

export type ReasoningOperation =
  | "traverse_relationships"
  | "compare_evidence"
  | "find_similar_patterns"
  | "identify_contradictions"
  | "assess_evidence_strength"
  | "project_sequence";

export type ReasoningConclusionKind =
  | "relationship"
  | "comparison"
  | "similar_pattern"
  | "contradiction"
  | "disputed_evidence"
  | "evidence_strength"
  | "prediction"
  | "prediction_unavailable";

export interface ReasoningConclusionBase<K extends ReasoningConclusionKind, D> {
  id: string;
  kind: K;
  statement: string;
  evidenceRefs: EvidenceReference[];
  details: D;
}

export interface KnowledgeSummary {
  id: string;
  subject: string;
  predicate: string;
  object: string;
  status: SemanticStatus;
  confidence: number;
  evidenceCount: number;
  supportingEpisodeCount: number;
  contradictingEpisodeCount: number;
}

export interface StrengthClaim {
  subject: string;
  predicate: string;
  object: string;
}

export interface RelationshipConclusionDetails {
  from: string;
  predicate: string;
  to: string;
  depth: number;
}

export interface ComparisonConclusionDetails {
  knowledgeA: KnowledgeSummary;
  knowledgeB: KnowledgeSummary;
  sameSubject: boolean;
  samePredicate: boolean;
  sameObject: boolean;
  sharedSupportingEpisodeIds: string[];
  sharedContradictingEpisodeIds: string[];
  supportingOnlyInA: string[];
  supportingOnlyInB: string[];
  identicalRecordedFields: boolean;
}

export interface SimilarPatternConclusionDetails {
  patternId: string;
  targetPatternId: string;
  distance: number;
  threshold: number;
  modality: StoredPattern["modality"];
}

export interface DisputedEvidenceConclusionDetails {
  knowledgeId: string;
  subject: string;
  predicate: string;
  object: string;
  reasons: string[];
  supportingEpisodeIds: string[];
  contradictingEpisodeIds: string[];
  status: SemanticStatus;
}

export interface ContradictionConclusionDetails {
  subject: string;
  predicate: string;
  objects: string[];
  knowledgeIds: string[];
}

export interface EvidenceStrengthConclusionDetails {
  claim: StrengthClaim;
  level: EvidenceStrengthLevel;
  supportingDistinctEpisodeCount: number;
  contradictingDistinctEpisodeCount: number;
  supportingEpisodeIds: string[];
  contradictingEpisodeIds: string[];
  matchingKnowledgeIds: string[];
}

export interface PredictionConclusionDetails {
  previousPatternId: string;
  previousPatternId2: string | null;
  predictedPatternId: string;
  predictedProbability: number;
  totalOccurrences: number;
  candidates: { patternId: string; occurrences: number }[];
  contextLength: 1 | 2;
  isObservedFact: false;
}

export interface PredictionUnavailableConclusionDetails {
  previousPatternId: string | null;
  previousPatternId2: string | null;
}

export type RelationshipConclusion = ReasoningConclusionBase<"relationship", RelationshipConclusionDetails>;
export type ComparisonConclusion = ReasoningConclusionBase<"comparison", ComparisonConclusionDetails>;
export type SimilarPatternConclusion = ReasoningConclusionBase<"similar_pattern", SimilarPatternConclusionDetails>;
export type DisputedEvidenceConclusion = ReasoningConclusionBase<"disputed_evidence", DisputedEvidenceConclusionDetails>;
export type ContradictionConclusion = ReasoningConclusionBase<"contradiction", ContradictionConclusionDetails>;
export type EvidenceStrengthConclusion = ReasoningConclusionBase<"evidence_strength", EvidenceStrengthConclusionDetails>;
export type PredictionConclusion = ReasoningConclusionBase<"prediction", PredictionConclusionDetails>;
export type PredictionUnavailableConclusion = ReasoningConclusionBase<"prediction_unavailable", PredictionUnavailableConclusionDetails>;

// Discriminated by `kind`: narrowing on conclusion.kind also narrows
// conclusion.details to the operation-specific shape. Consumers (M14b)
// must narrow on kind before reading details fields.
export type ReasoningConclusion =
  | RelationshipConclusion
  | ComparisonConclusion
  | SimilarPatternConclusion
  | DisputedEvidenceConclusion
  | ContradictionConclusion
  | EvidenceStrengthConclusion
  | PredictionConclusion
  | PredictionUnavailableConclusion;

export type ReasoningConclusionDetails =
  | RelationshipConclusionDetails
  | ComparisonConclusionDetails
  | SimilarPatternConclusionDetails
  | DisputedEvidenceConclusionDetails
  | ContradictionConclusionDetails
  | EvidenceStrengthConclusionDetails
  | PredictionConclusionDetails
  | PredictionUnavailableConclusionDetails;

export interface ReasoningResult {
  id: string;
  operation: ReasoningOperation;
  timestamp: number;
  bundleRetrievalId: string;
  inputReferences: EvidenceReference[];
  conclusions: ReasoningConclusion[];
  limitations: string[];
  metadata: Record<string, unknown>;
}

export type EvidenceStrengthLevel =
  | "insufficient"
  | "weak"
  | "moderate"
  | "strong";
