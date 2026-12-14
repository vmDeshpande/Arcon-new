import { randomUUID } from "node:crypto";

import type { MotivationSignals, MotivationSnapshot } from "./MotivationSystem.js";
import type { Episode } from "../../memory/EpisodicMemory.js";
import type { StoredPattern } from "../../memory/PatternStore.js";
import type { Concept } from "../concept-formation/ConceptFormation.js";
import type { SemanticKnowledge } from "../../memory/SemanticMemory.js";
import type { GoalSystem } from "../goals/GoalSystem.js";

export type CuriosityGoalType =
  | "investigate_pattern"
  | "explore_concept"
  | "resolve_uncertainty"
  | "gather_evidence"
  | "investigate_prediction_failure";

export type GoalStatus = "proposed" | "active" | "paused" | "completed" | "abandoned";

export interface CuriosityProposal {
  id: string;
  type: CuriosityGoalType;
  description: string;
  target: CuriosityTarget;
  evidence: CuriosityEvidence;
  motivationSnapshot: MotivationSnapshot;
  priority: number;
  proposedAt: number;
  status: GoalStatus;
}

export interface CuriosityTarget {
  kind: "pattern" | "concept" | "relationship" | "prediction_context";
  id: string;
  relatedPatternIds: string[];
  relatedConceptIds: string[];
}

export interface CuriosityEvidence {
  episodeIds: string[];
  signalValues: MotivationSignals;
  rationale: string;
}

export interface CuriositySystemOptions {
  minPriorityThreshold?: number;
  maxActiveGoals?: number;
  duplicateWindowMs?: number;
  now?: () => number;
  goalSystem?: GoalSystem;
}

const DEFAULT_MIN_PRIORITY = 0.3;
const DEFAULT_MAX_ACTIVE = 10;
const DEFAULT_DUPLICATE_WINDOW = 60 * 60 * 1000;

export class CuriositySystem {
  private readonly minPriorityThreshold: number;
  private readonly maxActiveGoals: number;
  private readonly duplicateWindowMs: number;
  private readonly now: () => number;
  private readonly goalSystem?: GoalSystem;
  private proposals: CuriosityProposal[] = [];

  constructor(options: CuriositySystemOptions = {}) {
    this.minPriorityThreshold = options.minPriorityThreshold ?? DEFAULT_MIN_PRIORITY;
    this.maxActiveGoals = options.maxActiveGoals ?? DEFAULT_MAX_ACTIVE;
    this.duplicateWindowMs = options.duplicateWindowMs ?? DEFAULT_DUPLICATE_WINDOW;
    this.now = options.now ?? Date.now;
    this.goalSystem = options.goalSystem;
  }

  evaluateAndPropose(
    episode: Episode,
    pattern: StoredPattern | null,
    concept: Concept | null,
    semanticKnowledge: SemanticKnowledge[],
    motivationSignals: MotivationSignals,
    motivationSnapshot: MotivationSnapshot,
  ): CuriosityProposal[] {
    const newProposals: CuriosityProposal[] = [];
    const priority = this.computePriority(motivationSignals);

    if (priority < this.minPriorityThreshold) {
      return newProposals;
    }

    const activeCount = this.getActiveGoals().length;
    if (activeCount >= this.maxActiveGoals) {
      return newProposals;
    }

    if (this.hasRecentSimilarProposal(pattern, concept, motivationSnapshot)) {
      return newProposals;
    }

    // D1/D2: persistent deduplication against GoalSystem history. A proposal
    // must not be recreated merely because Arcon restarted, and completed or
    // abandoned goals must not be endlessly recreated from the same evidence.
    // Evidence identity is the episode that produced the proposal
    // (Goal.evidenceEpisodeIds / Goal.createdFromEpisodeId); a higher
    // computed priority alone is not new evidence.
    if (this.isGoalAlreadyPursued(pattern, concept, episode)) {
      return newProposals;
    }

    if (motivationSignals.novelty > 0.7 && pattern && pattern.encounters <= 2) {
      newProposals.push(this.createInvestigatePatternProposal(
        episode, pattern, concept, motivationSignals, motivationSnapshot, priority
      ));
    }

    if (motivationSignals.knowledgeGap > 0.5 && concept) {
      newProposals.push(this.createExploreConceptProposal(
        episode, pattern, concept, semanticKnowledge, motivationSignals, motivationSnapshot, priority
      ));
    }

    if (motivationSignals.predictionUncertainty > 0.6 && pattern) {
      newProposals.push(this.createResolveUncertaintyProposal(
        episode, pattern, concept, motivationSignals, motivationSnapshot, priority
      ));
    }

    if (motivationSignals.predictionError > 0.5 && pattern) {
      newProposals.push(this.createInvestigatePredictionFailureProposal(
        episode, pattern, concept, motivationSignals, motivationSnapshot, priority
      ));
    }

    if (motivationSignals.explorationOpportunity > 0.5 && pattern) {
      newProposals.push(this.createGatherEvidenceProposal(
        episode, pattern, concept, semanticKnowledge, motivationSignals, motivationSnapshot, priority
      ));
    }

    for (const proposal of newProposals) {
      this.proposals.push(proposal);
    }

    return newProposals;
  }

  private computePriority(signals: MotivationSignals): number {
    return (
      signals.novelty * 0.3 +
      signals.predictionUncertainty * 0.25 +
      signals.predictionError * 0.2 +
      signals.knowledgeGap * 0.15 +
      signals.explorationOpportunity * 0.1
    );
  }

  private hasRecentSimilarProposal(
    pattern: StoredPattern | null,
    concept: Concept | null,
    snapshot: MotivationSnapshot,
  ): boolean {
    const cutoff = this.now() - this.duplicateWindowMs;

    for (const proposal of this.proposals) {
      if (proposal.proposedAt < cutoff) continue;

      const targetMatch =
        (pattern && proposal.target.relatedPatternIds.includes(pattern.id)) ||
        (concept && proposal.target.relatedConceptIds.includes(concept.id));

      if (targetMatch && (proposal.status === "proposed" || proposal.status === "active")) {
        // If the corresponding GoalSystem goal is terminal, allow reconsideration
        if (this.goalSystem) {
          const terminal = this.goalSystem.getGoalsByTarget(proposal.target.id).filter(
            (g) => g.status === "completed" || g.status === "abandoned",
          );
          if (terminal.length > 0) continue;
        }
        return true;
      }
    }

    return false;
  }

  // D1/D2: consults persistent GoalSystem history as the source of truth.
  // Returns true when a proposal for the given target should be suppressed.
  //
  // Target identity matches on pattern id, concept id, target id, and the
  // goal's related pattern/concept ids, so a goal created for a concept
  // still dedups a later proposal that arrives with its member pattern
  // (and vice versa).
  //
  // Evidence identity is episode-based: a terminal (completed/abandoned)
  // goal suppresses re-proposal only when the current episode is already
  // recorded evidence for that goal (its creating episode or any episode
  // later recorded as progress evidence). A genuinely new episode is new
  // evidence and allows reconsideration; whether a proposal is actually
  // created is then decided by the normal signal thresholds above.
  // Priority is deliberately not used as evidence novelty.
  private isGoalAlreadyPursued(
    pattern: StoredPattern | null,
    concept: Concept | null,
    episode: Episode,
  ): boolean {
    if (!this.goalSystem) return false;
    if (!pattern && !concept) return false;

    const existing = this.goalSystem.getAll().filter((goal) => this.goalMatchesTarget(goal, pattern, concept));
    if (existing.length === 0) return false;

    // Any non-terminal goal for this target means an investigation is already
    // proposed, active, or paused. Block across goal types for the same target.
    if (existing.some((goal) => goal.status !== "completed" && goal.status !== "abandoned")) {
      return true;
    }

    const terminal = existing.filter(
      (goal) => goal.status === "completed" || goal.status === "abandoned",
    );
    if (terminal.length === 0) return false;

    const episodeId = episode.id;
    const sameEvidence = terminal.some(
      (goal) =>
        goal.createdFromEpisodeId === episodeId ||
        goal.evidenceEpisodeIds.includes(episodeId),
    );
    return sameEvidence;
  }

  private goalMatchesTarget(
    goal: { target: CuriosityTarget },
    pattern: StoredPattern | null,
    concept: Concept | null,
  ): boolean {
    if (pattern) {
      if (goal.target.id === pattern.id) return true;
      if (goal.target.relatedPatternIds.includes(pattern.id)) return true;
    }
    if (concept) {
      if (goal.target.id === concept.id) return true;
      if (goal.target.relatedConceptIds.includes(concept.id)) return true;
    }
    return false;
  }

  private createInvestigatePatternProposal(
    episode: Episode,
    pattern: StoredPattern,
    concept: Concept | null,
    signals: MotivationSignals,
    snapshot: MotivationSnapshot,
    priority: number,
  ): CuriosityProposal {
    return {
      id: randomUUID(),
      type: "investigate_pattern",
      description: `Investigate newly discovered pattern ${pattern.id.slice(0, 8)} with high novelty`,
      target: {
        kind: "pattern",
        id: pattern.id,
        relatedPatternIds: [pattern.id],
        relatedConceptIds: concept ? [concept.id] : [],
      },
      evidence: {
        episodeIds: [episode.id],
        signalValues: signals,
        rationale: `Pattern encountered ${pattern.encounters} time(s), novelty=${signals.novelty.toFixed(2)}, familiarity=${(1 - signals.novelty).toFixed(2)}`,
      },
      motivationSnapshot: snapshot,
      priority,
      proposedAt: this.now(),
      status: "proposed",
    };
  }

  private createExploreConceptProposal(
    episode: Episode,
    pattern: StoredPattern | null,
    concept: Concept,
    semanticKnowledge: SemanticKnowledge[],
    signals: MotivationSignals,
    snapshot: MotivationSnapshot,
    priority: number,
  ): CuriosityProposal {
    const relatedKnowledge = semanticKnowledge.filter(
      (k) => concept.memberPatternIds.includes(k.subject) || concept.memberPatternIds.includes(k.object),
    );

    const candidateCount = relatedKnowledge.filter((k) => k.status === "candidate").length;
    const disputedCount = relatedKnowledge.filter((k) => k.status === "disputed").length;

    return {
      id: randomUUID(),
      type: "explore_concept",
      description: `Explore concept ${concept.id.slice(0, 8)} with ${concept.memberPatternIds.length} member pattern(s)`,
      target: {
        kind: "concept",
        id: concept.id,
        relatedPatternIds: pattern ? [pattern.id] : [],
        relatedConceptIds: [concept.id],
      },
      evidence: {
        episodeIds: [episode.id],
        signalValues: signals,
        rationale: `Concept has ${candidateCount} candidate and ${disputedCount} disputed relationships; knowledge gap=${signals.knowledgeGap.toFixed(2)}`,
      },
      motivationSnapshot: snapshot,
      priority,
      proposedAt: this.now(),
      status: "proposed",
    };
  }

  private createResolveUncertaintyProposal(
    episode: Episode,
    pattern: StoredPattern,
    concept: Concept | null,
    signals: MotivationSignals,
    snapshot: MotivationSnapshot,
    priority: number,
  ): CuriosityProposal {
    return {
      id: randomUUID(),
      type: "resolve_uncertainty",
      description: `Resolve prediction uncertainty for pattern ${pattern.id.slice(0, 8)}`,
      target: {
        kind: "prediction_context",
        id: pattern.id,
        relatedPatternIds: [pattern.id],
        relatedConceptIds: concept ? [concept.id] : [],
      },
      evidence: {
        episodeIds: [episode.id],
        signalValues: signals,
        rationale: `Prediction unavailable or low confidence; uncertainty=${signals.predictionUncertainty.toFixed(2)}, encounters=${pattern.encounters}`,
      },
      motivationSnapshot: snapshot,
      priority,
      proposedAt: this.now(),
      status: "proposed",
    };
  }

  private createInvestigatePredictionFailureProposal(
    episode: Episode,
    pattern: StoredPattern,
    concept: Concept | null,
    signals: MotivationSignals,
    snapshot: MotivationSnapshot,
    priority: number,
  ): CuriosityProposal {
    return {
      id: randomUUID(),
      type: "investigate_prediction_failure",
      description: `Investigate repeated prediction failure for pattern ${pattern.id.slice(0, 8)}`,
      target: {
        kind: "pattern",
        id: pattern.id,
        relatedPatternIds: [pattern.id],
        relatedConceptIds: concept ? [concept.id] : [],
      },
      evidence: {
        episodeIds: [episode.id],
        signalValues: signals,
        rationale: `High prediction error=${signals.predictionError.toFixed(2)}; pattern may need more observations`,
      },
      motivationSnapshot: snapshot,
      priority,
      proposedAt: this.now(),
      status: "proposed",
    };
  }

  private createGatherEvidenceProposal(
    episode: Episode,
    pattern: StoredPattern,
    concept: Concept | null,
    semanticKnowledge: SemanticKnowledge[],
    signals: MotivationSignals,
    snapshot: MotivationSnapshot,
    priority: number,
  ): CuriosityProposal {
    const relatedKnowledge = semanticKnowledge.filter(
      (k) => k.subject === pattern.id || k.object === pattern.id,
    );

    const unsupportedCount = relatedKnowledge.filter(
      (k) => k.status === "candidate" || k.status === "disputed",
    ).length;

    return {
      id: randomUUID(),
      type: "gather_evidence",
      description: `Gather evidence for pattern ${pattern.id.slice(0, 8)} with ${unsupportedCount} unsupported relationships`,
      target: {
        kind: "relationship",
        id: pattern.id,
        relatedPatternIds: [pattern.id],
        relatedConceptIds: concept ? [concept.id] : [],
      },
      evidence: {
        episodeIds: [episode.id],
        signalValues: signals,
        rationale: `${unsupportedCount} relationship(s) need supporting evidence; exploration opportunity=${signals.explorationOpportunity.toFixed(2)}`,
      },
      motivationSnapshot: snapshot,
      priority,
      proposedAt: this.now(),
      status: "proposed",
    };
  }

  getProposals(status?: GoalStatus): CuriosityProposal[] {
    if (status) {
      return this.proposals.filter((p) => p.status === status);
    }
    return [...this.proposals];
  }

  getActiveGoals(): CuriosityProposal[] {
    return this.proposals.filter((p) => p.status === "active");
  }

  getProposal(id: string): CuriosityProposal | null {
    return this.proposals.find((p) => p.id === id) ?? null;
  }

  updateProposalStatus(id: string, status: GoalStatus): boolean {
    const proposal = this.proposals.find((p) => p.id === id);
    if (!proposal) return false;

    if (!this.isValidTransition(proposal.status, status)) {
      return false;
    }

    proposal.status = status;
    return true;
  }

  private isValidTransition(from: GoalStatus, to: GoalStatus): boolean {
    const validTransitions: Record<GoalStatus, GoalStatus[]> = {
      proposed: ["active", "abandoned"],
      active: ["paused", "completed", "abandoned"],
      paused: ["active", "abandoned"],
      completed: [],
      abandoned: [],
    };
    return validTransitions[from]?.includes(to) ?? false;
  }

  clearOldProposals(maxAgeMs = 7 * 24 * 60 * 60 * 1000): number {
    const cutoff = this.now() - maxAgeMs;
    const initialLength = this.proposals.length;
    this.proposals = this.proposals.filter(
      (p) => p.proposedAt > cutoff || p.status === "active" || p.status === "paused",
    );
    return initialLength - this.proposals.length;
  }
}