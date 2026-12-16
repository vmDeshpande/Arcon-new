import type { Observation } from "../../core/types.js";
import type { Episode } from "../../memory/EpisodicMemory.js";
import type { EventBus } from "../../core/EventBus.js";
import type { WorkingMemory } from "../../memory/WorkingMemory.js";
import type { DecisionSystem } from "../decision/DecisionSystem.js";
import type { CandidateActionType, DecisionResult } from "../decision/types.js";
import type { EvidenceRetriever } from "../reasoning/EvidenceRetriever.js";
import type { ReasoningEngine } from "../reasoning/ReasoningEngine.js";
import type { EvidenceReference, ReasoningResult } from "../reasoning/types.js";
import type {
  PendingDecisionLifecycleLike,
  PendingDecisionProcessingOutcome,
  PendingDecisionRegistrationOutcome,
} from "./PendingDecisionLifecycle.js";
import type {
  InternalIntentionDispatcher,
  InternalIntentionOutcome,
} from "./InternalIntentionHandlers.js";

// M14c-A runtime adapter types. The adapter connects the existing Arcon
// observation lifecycle to M14a (EvidenceRetriever/ReasoningEngine) and
// M14b (DecisionSystem). It records internal intention markers and publishes
// DECISION_MADE; it never executes an intention. M14c-C optionally adds
// pending-decision processing/registration around decision generation;
// intention execution remains a later phase (M14c-D).

export interface CognitiveRuntimeAdapterDeps {
  retriever: Pick<EvidenceRetriever, "retrieve">;
  reasoningEngine: Pick<
    ReasoningEngine,
    | "traverseRelationships"
    | "compareEvidence"
    | "findSimilarPatterns"
    | "identifyContradictions"
    | "assessEvidenceStrength"
    | "projectSequence"
  >;
  // Optional: when omitted the adapter constructs a DecisionSystem whose
  // clock is the adapter's monotonic observation-time clock. Tests may
  // inject a double instead.
  decisionSystem?: Pick<DecisionSystem, "decide">;
  // Optional M14c-C pending-decision lifecycle. When supplied, pre-existing
  // pending decisions are processed against the newly persisted episode
  // before this observation's own decision is generated, and an eligible
  // selected decision is registered only after the existing marker/event
  // path completes. When omitted, M14c-A behaviour is unchanged.
  pendingDecisionLifecycle?: PendingDecisionLifecycleLike;
  // Optional M14c-D internal intention dispatcher. When supplied, the
  // eligible selected intention is dispatched exactly once after the
  // existing marker/event path and pending registration. When omitted, no
  // intention is executed beyond the M14c-A marker.
  intentionDispatcher?: Pick<InternalIntentionDispatcher, "dispatch">;
  workingMemory: Pick<WorkingMemory, "add">;
  events: Pick<EventBus, "publish">;
}

export interface CognitiveRuntimeInput {
  observation: Observation;
  // The episode already persisted by the existing pipeline for this
  // observation. The adapter reuses its identity for retrieval and never
  // records a second episode.
  episode: Episode;
  previousPatternId?: string | null;
  previousPatternId2?: string | null;
}

export type CognitiveRuntimeStatus = "decision" | "no_decision" | "duplicate" | "failed";

export type CognitiveRuntimeStage =
  | "validation"
  | "timestamp"
  | "retrieval"
  | "decision"
  | "marker";

export interface CognitiveRuntimeResult {
  status: CognitiveRuntimeStatus;
  stage?: CognitiveRuntimeStage;
  error?: string;
  observationId: string | null;
  episodeId: string | null;
  // Monotonic cognitive clock value (max observation timestamp seen so far),
  // or null before any valid observation timestamp was processed.
  now: number | null;
  bundleRetrievalId: string | null;
  reasoningResultIds: string[];
  reasoningResults: ReasoningResult[];
  decision: DecisionResult | null;
  candidateType: CandidateActionType | null;
  candidateId: string | null;
  score: number | null;
  goalId: string | null;
  markerEntryId: string | null;
  eventPublished: boolean;
  evidenceRefs: EvidenceReference[];
  pendingOutcomes: PendingDecisionProcessingOutcome[];
  pendingRegistration: PendingDecisionRegistrationOutcome | null;
  intentionOutcome: InternalIntentionOutcome | null;
  limitations: string[];
}
