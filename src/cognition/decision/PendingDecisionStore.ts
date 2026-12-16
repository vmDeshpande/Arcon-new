import type { EvidenceBundle, ReasoningResult } from "../reasoning/types.js";
import type { Goal } from "../goals/GoalSystem.js";
import {
  requireEvidenceBundle,
  stableFingerprint,
  type CandidateAction,
  type DecisionResult,
  type OutcomeCategory,
  type SequenceContinuity,
} from "./types.js";

// M14c-C PendingDecisionStore: bounded, in-memory retention of eligible
// selected decisions until genuinely later evidence can be evaluated by
// OutcomeEvaluator through the M14c-B TemporalEvidenceAdapter.
//
// Lifetime: process-local only. Nothing here writes to SQLite, JSON files or
// any other persistence mechanism; pending entries and terminal tombstones
// are lost on process restart, and exactly-once guarantees apply only
// within the current process. No intention is executed, no goal is created
// or mutated, and no learning state is updated by this store.
//
// Eligibility (from the actual DecisionSystem contract): a decision may be
// registered only when its selected candidate has a corresponding
// EvaluatedCandidate with disposition "selected" AND eligible === true.
// DecisionSystem marks the await_evidence fallback as disposition
// "selected" but eligible === false, so await_evidence is not registered —
// driven by the eligibility flag, never by the candidate type name.
//
// Capacity: when the store is full, new registrations are rejected with a
// structured capacity_limit reason. Existing entries are never silently
// evicted or replaced.
//
// Duplicates: re-registering the same decision id with identical content is
// an idempotent no-op (wait/progress state is preserved); the same id with
// materially different content is an identity_conflict — the original record
// is preserved and the conflict is reported. Terminal decisions leave a
// bounded tombstone (FIFO eviction beyond terminalRecordLimit, the single
// documented exception to "never re-register within the process").
//
// All inputs are deep-copied on registration and all reads return deep
// copies, so later mutation of caller-owned decision/bundle/goal objects or
// of returned snapshots cannot rewrite stored history.

export interface PendingDecisionConfig {
  maxPendingDecisions: number;
  maxWaitObservations: number;
  evidenceWindow: number;
  terminalRecordLimit: number;
}

export const DEFAULT_PENDING_DECISION_CONFIG: PendingDecisionConfig = {
  maxPendingDecisions: 20,
  maxWaitObservations: 50,
  evidenceWindow: 100,
  terminalRecordLimit: 1000,
};

const CONFIG_LIMITS: Record<keyof PendingDecisionConfig, { min: number; max: number }> = {
  maxPendingDecisions: { min: 1, max: 1000 },
  maxWaitObservations: { min: 1, max: 1000 },
  evidenceWindow: { min: 1, max: 1000 },
  terminalRecordLimit: { min: 1, max: 10000 },
};

export type PendingRegistrationRejectionReason =
  | "invalid_decision"
  | "not_eligible"
  | "identity_conflict"
  | "capacity_limit"
  | "already_terminal"
  | "missing_context";

export type PendingInconclusiveReason =
  | "awaiting_evidence"
  | "insufficient_evidence"
  | "filtered_history"
  | "unknown_continuity"
  | "malformed_evidence"
  | "no_new_later_evidence"
  | "observation_limit_reached";

export interface PendingDecisionRegistration {
  decision: DecisionResult;
  reasoningResults?: ReasoningResult[];
  originalBundle: EvidenceBundle;
  registeredAt: number;
}

export type PendingDecisionRegistrationStatus = "registered" | "duplicate" | "rejected";

export interface PendingDecisionRegistrationResult {
  status: PendingDecisionRegistrationStatus;
  reason: PendingRegistrationRejectionReason | null;
  message: string;
  decisionId: string | null;
  record: PendingDecisionRecord | null;
}

export interface PendingDecisionRecord {
  decisionId: string;
  decision: DecisionResult;
  selectedCandidate: CandidateAction;
  reasoningResults: ReasoningResult[];
  originalBundle: EvidenceBundle;
  goalId: string | null;
  goalSnapshot: Goal | null;
  cutoff: number;
  registeredAt: number;
  status: "pending";
  waitCount: number;
  processedEpisodeIds: string[];
  lastContinuity: SequenceContinuity | null;
  lastOutcomeCategory: OutcomeCategory | null;
  lastReason: PendingInconclusiveReason | null;
  lastEvaluatedAt: number | null;
  lastLimitations: string[];
}

interface InternalRecord {
  record: Omit<PendingDecisionRecord, "processedEpisodeIds">;
  processedEpisodeIds: Set<string>;
  fingerprint: string;
}

const MAX_STORED_LIMITATIONS = 20;

export class PendingDecisionStore {
  private readonly config: PendingDecisionConfig;
  private readonly pending = new Map<string, InternalRecord>();
  private readonly terminalIds = new Map<string, true>();

  constructor(config: Partial<PendingDecisionConfig> = {}) {
    if (!config || typeof config !== "object") {
      throw new Error("PendingDecisionStore requires a config object when supplied.");
    }
    const merged: PendingDecisionConfig = { ...DEFAULT_PENDING_DECISION_CONFIG, ...config };
    for (const key of Object.keys(CONFIG_LIMITS) as (keyof PendingDecisionConfig)[]) {
      const value = merged[key];
      const { min, max } = CONFIG_LIMITS[key];
      if (!Number.isInteger(value) || value < min || value > max) {
        throw new Error(
          `PendingDecisionStore config ${key} must be an integer between ${min} and ${max}; received ${String(value)}. Boundedness cannot be disabled.`,
        );
      }
    }
    if (merged.evidenceWindow < merged.maxWaitObservations) {
      throw new Error(
        "PendingDecisionStore config evidenceWindow must be at least maxWaitObservations so every waited observation remains inside the chronological evidence window.",
      );
    }
    this.config = merged;
  }

  getConfig(): PendingDecisionConfig {
    return { ...this.config };
  }

  get size(): number {
    return this.pending.size;
  }

  has(decisionId: string): boolean {
    return this.pending.has(decisionId);
  }

  isTerminal(decisionId: string): boolean {
    return this.terminalIds.has(decisionId);
  }

  get(decisionId: string): PendingDecisionRecord | null {
    const internal = this.pending.get(decisionId);
    return internal ? this.snapshot(internal) : null;
  }

  list(): PendingDecisionRecord[] {
    return [...this.pending.values()].map((internal) => this.snapshot(internal));
  }

  register(input: PendingDecisionRegistration): PendingDecisionRegistrationResult {
    const reject = (
      reason: PendingRegistrationRejectionReason,
      message: string,
      decisionId: string | null = null,
      record: PendingDecisionRecord | null = null,
    ): PendingDecisionRegistrationResult => ({ status: "rejected", reason, message, decisionId, record });

    if (!input || typeof input !== "object") {
      return reject("invalid_decision", "Pending decision registration requires an input object.");
    }
    const { decision, originalBundle, registeredAt } = input;
    const reasoningResults = input.reasoningResults ?? [];

    if (!decision || typeof decision !== "object") {
      return reject("invalid_decision", "Pending decision registration requires a DecisionResult.");
    }
    if (typeof decision.id !== "string" || decision.id.length === 0) {
      return reject("invalid_decision", "DecisionResult.id must be a non-empty string stable identifier.");
    }
    const decisionId = decision.id;
    if (typeof decision.createdAt !== "number" || !Number.isFinite(decision.createdAt)) {
      return reject(
        "invalid_decision",
        "DecisionResult.createdAt must be a finite number in the observation-timestamp domain; it is preserved unchanged as the pending cutoff.",
        decisionId,
      );
    }
    if (typeof registeredAt !== "number" || !Number.isFinite(registeredAt)) {
      return reject("invalid_decision", "Registration requires a finite registeredAt timestamp.", decisionId);
    }
    const selected = decision.selectedCandidate as CandidateAction | undefined;
    if (
      !selected ||
      typeof selected !== "object" ||
      typeof selected.id !== "string" ||
      selected.id.length === 0 ||
      typeof selected.type !== "string" ||
      selected.type.length === 0
    ) {
      return reject(
        "invalid_decision",
        "DecisionResult has no selected candidate; a no-decision result is never registered as pending.",
        decisionId,
      );
    }
    if (!Array.isArray(decision.candidates)) {
      return reject("invalid_decision", "DecisionResult.candidates must be an array.", decisionId);
    }
    const evaluated = decision.candidates.find((c) => c?.candidate?.id === selected.id);
    if (!evaluated || evaluated.candidate?.type !== selected.type || evaluated.disposition !== "selected") {
      return reject(
        "invalid_decision",
        "Selected candidate has no matching EvaluatedCandidate with disposition \"selected\"; rejected alternatives are not registered.",
        decisionId,
      );
    }
    if (evaluated.eligible !== true) {
      return reject(
        "not_eligible",
        `Selected candidate ${selected.id} (${selected.type}) is not eligible for pending outcome evaluation (${evaluated.dispositionReason}).`,
        decisionId,
      );
    }

    let bundle: EvidenceBundle;
    try {
      requireEvidenceBundle(originalBundle, "PendingDecisionStore.register(originalBundle)");
      bundle = originalBundle;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return reject("missing_context", `Original evidence bundle is invalid: ${message}`, decisionId);
    }
    if (bundle.retrievalId !== decision.bundleRetrievalId) {
      return reject(
        "missing_context",
        `Original bundle retrievalId "${bundle.retrievalId}" does not match decision bundleRetrievalId "${String(decision.bundleRetrievalId)}".`,
        decisionId,
      );
    }
    if (!Array.isArray(reasoningResults)) {
      return reject("missing_context", "reasoningResults must be an array when supplied.", decisionId);
    }
    for (const result of reasoningResults) {
      if (
        !result ||
        typeof result !== "object" ||
        typeof result.id !== "string" ||
        result.id.length === 0 ||
        result.bundleRetrievalId !== bundle.retrievalId
      ) {
        return reject(
          "missing_context",
          "Every stored reasoning result must have a stable id and belong to the original evidence bundle.",
          decisionId,
        );
      }
    }

    let clonedDecision: DecisionResult;
    let clonedBundle: EvidenceBundle;
    let clonedReasoning: ReasoningResult[];
    let clonedGoal: Goal | null;
    try {
      clonedDecision = structuredClone(decision);
      clonedBundle = structuredClone(bundle);
      clonedReasoning = structuredClone(reasoningResults);
      clonedGoal = bundle.goal ? structuredClone(bundle.goal) : null;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return reject("missing_context", `Decision context could not be snapshotted safely: ${message}`, decisionId);
    }
    const fingerprint = stableFingerprint([
      JSON.stringify(clonedDecision),
      JSON.stringify(clonedReasoning.map((r) => r.id)),
      clonedBundle.retrievalId,
    ]);

    const existing = this.pending.get(decisionId);
    if (existing) {
      if (existing.fingerprint === fingerprint) {
        return {
          status: "duplicate",
          reason: null,
          message: `Decision ${decisionId} is already pending; duplicate registration ignored without resetting wait state.`,
          decisionId,
          record: this.snapshot(existing),
        };
      }
      return reject(
        "identity_conflict",
        `Decision id ${decisionId} is already pending with different content; the original record is preserved and the conflicting registration was rejected.`,
        decisionId,
        this.snapshot(existing),
      );
    }
    if (this.terminalIds.has(decisionId)) {
      return reject(
        "already_terminal",
        `Decision ${decisionId} already reached a terminal outcome in this process; it cannot be re-registered.`,
        decisionId,
      );
    }
    if (this.pending.size >= this.config.maxPendingDecisions) {
      return reject(
        "capacity_limit",
        `Pending decision capacity (${this.config.maxPendingDecisions}) reached; registration rejected without evicting any existing pending decision.`,
        decisionId,
      );
    }

    const internal: InternalRecord = {
      record: {
        decisionId,
        decision: clonedDecision,
        selectedCandidate: clonedDecision.selectedCandidate,
        reasoningResults: clonedReasoning,
        originalBundle: clonedBundle,
        goalId: clonedDecision.goalId ?? (clonedGoal ? clonedGoal.id : null),
        goalSnapshot: clonedGoal,
        cutoff: clonedDecision.createdAt,
        registeredAt,
        status: "pending",
        waitCount: 0,
        lastContinuity: null,
        lastOutcomeCategory: null,
        lastReason: null,
        lastEvaluatedAt: null,
        lastLimitations: [],
      },
      processedEpisodeIds: new Set<string>(),
      fingerprint,
    };
    this.pending.set(decisionId, internal);
    return {
      status: "registered",
      reason: null,
      message: `Decision ${decisionId} registered as pending.`,
      decisionId,
      record: this.snapshot(internal),
    };
  }

  // Adds newly processed distinct episode ids and returns the updated wait
  // count (null when the decision is not pending). All ids are validated
  // before any mutation so a bad batch cannot partially mark evidence.
  recordProcessedEpisodes(decisionId: string, episodeIds: string[]): number | null {
    const internal = this.pending.get(decisionId);
    if (!internal) return null;
    if (!Array.isArray(episodeIds) || episodeIds.length > this.config.evidenceWindow) {
      throw new Error(
        `Processed episode batch for ${decisionId} must be an array of at most evidenceWindow (${this.config.evidenceWindow}) ids.`,
      );
    }
    for (const episodeId of episodeIds) {
      if (typeof episodeId !== "string" || episodeId.length === 0) {
        throw new Error(`Processed episode ids for ${decisionId} must be non-empty strings.`);
      }
    }
    for (const episodeId of episodeIds) {
      internal.processedEpisodeIds.add(episodeId);
    }
    internal.record.waitCount = internal.processedEpisodeIds.size;
    return internal.record.waitCount;
  }

  updateAfterEvaluation(
    decisionId: string,
    update: {
      continuity: SequenceContinuity;
      category: OutcomeCategory;
      reason: PendingInconclusiveReason;
      at: number;
      limitations?: string[];
    },
  ): boolean {
    const internal = this.pending.get(decisionId);
    if (!internal) return false;
    internal.record.lastContinuity = update.continuity;
    internal.record.lastOutcomeCategory = update.category;
    internal.record.lastReason = update.reason;
    internal.record.lastEvaluatedAt = update.at;
    internal.record.lastLimitations = (update.limitations ?? []).slice(0, MAX_STORED_LIMITATIONS);
    return true;
  }

  // Removes a pending decision after its terminal/expired outcome has been
  // captured by the caller, recording a bounded tombstone against duplicate
  // delivery. Returns false when the decision was not pending.
  markTerminal(decisionId: string): boolean {
    if (!this.pending.delete(decisionId)) return false;
    this.terminalIds.set(decisionId, true);
    while (this.terminalIds.size > this.config.terminalRecordLimit) {
      const oldest = this.terminalIds.keys().next().value;
      if (oldest === undefined) break;
      this.terminalIds.delete(oldest);
    }
    return true;
  }

  private snapshot(internal: InternalRecord): PendingDecisionRecord {
    return structuredClone({
      ...internal.record,
      processedEpisodeIds: [...internal.processedEpisodeIds].sort(),
    });
  }
}
