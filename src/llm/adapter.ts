// Shadow-mode language-model adapter (experimental; disabled by default).
//
// The deterministic cognitive pipeline remains authoritative. This module
// only: (1) serializes a bounded snapshot of real cognitive context,
// (2) asks a ProposalTransport for a structured proposal, and (3) strictly
// validates that proposal against the supplied context. It never mutates
// WorkingMemory, goals, PredictionSystem, SemanticMemory or any store,
// never executes tools, and never overrides DecisionSystem.
//
// Proposal intentions are the real CandidateActionType values from
// src/cognition/decision/types.ts, or an explicit "abstain". Evidence is
// cited by EvidenceReference keys ("source:sourceId") that must exist in
// the supplied context. Numeric observation features are preserved as-is;
// no natural-language meaning is invented for individual dimensions.

import type { Observation } from "../core/types.js";
import type { CandidateActionType, EvaluatedCandidate } from "../cognition/decision/types.js";
import { refKey } from "../cognition/decision/types.js";
import type { EvidenceBundle, EvidenceReference, ReasoningResult } from "../cognition/reasoning/types.js";
import type { Goal } from "../cognition/goals/GoalSystem.js";

export const COGNITIVE_CONTEXT_SCHEMA_VERSION = 1;
export const MODEL_PROPOSAL_SCHEMA_VERSION = 1;

export const CANDIDATE_ACTION_TYPES = [
  "focus_attention",
  "retrieve_memory",
  "investigate_relationship",
  "investigate_uncertainty",
  "gather_evidence",
  "propose_subgoal",
  "await_evidence",
] as const satisfies readonly CandidateActionType[];

/** Backwards-compatible name; now holds the real candidate types. */
export const ALLOWED_INTENTIONS = CANDIDATE_ACTION_TYPES;

export interface SerializedEvidenceRef {
  ref: string;
  source: EvidenceReference["source"];
  sourceId: string;
  retrievedAt: number;
}

export interface SerializedCandidate {
  id: string;
  type: CandidateActionType;
  eligible: boolean;
  evidenceRefs: string[];
}

export interface CognitiveContext {
  schemaVersion: 1;
  observation: {
    id: string;
    modality: Observation["modality"];
    timestamp: number;
    features: number[];
    source: string;
  };
  workingMemory: { id: string; type: string; source: string }[];
  evidence: SerializedEvidenceRef[];
  semantic: {
    id: string;
    subject: string;
    predicate: string;
    object: string;
    confidence: number;
  }[];
  prediction: {
    predictedPatternId: string;
    predictedProbability: number;
    previousPatternId: string | null;
  } | null;
  reasoningConclusions: { id: string; kind: string; statement: string }[];
  goals: { id: string; status: string; priority: number; description: string }[];
  candidates: SerializedCandidate[];
}

export interface ModelProposal {
  schemaVersion: 1;
  observation_summary: string;
  proposed_intention: CandidateActionType | "abstain";
  supporting_evidence_ids: string[];
  missing_information: string[];
  abstain: boolean;
  rationale: string;
}

const LIMITS = {
  evidence: 12,
  workingMemory: 6,
  semantic: 8,
  reasoningConclusions: 6,
  goals: 6,
  candidates: 10,
  candidateEvidenceRefs: 4,
  features: 64,
} as const;

function finiteFeatures(features: readonly number[]): number[] {
  return features.slice(0, LIMITS.features).map((v) => (Number.isFinite(v) ? v : 0));
}

/** Build a bounded, JSON-serializable context snapshot from real runtime objects. */
export function buildCognitiveContext(input: {
  observation: Observation;
  bundle?: EvidenceBundle | null;
  reasoningResults?: readonly ReasoningResult[];
  goals?: readonly Goal[];
  evaluatedCandidates?: readonly EvaluatedCandidate[];
}): CognitiveContext {
  const bundle = input.bundle ?? null;
  const goals = input.goals ?? (bundle?.goal ? [bundle.goal] : []);
  let prediction: CognitiveContext["prediction"] = null;
  const reasoningConclusions: CognitiveContext["reasoningConclusions"] = [];
  for (const result of input.reasoningResults ?? []) {
    for (const c of result.conclusions) {
      if (reasoningConclusions.length < LIMITS.reasoningConclusions) {
        reasoningConclusions.push({ id: c.id, kind: c.kind, statement: c.statement.slice(0, 160) });
      }
      if (c.kind === "prediction" && prediction === null) {
        prediction = {
          predictedPatternId: c.details.predictedPatternId,
          predictedProbability: c.details.predictedProbability,
          previousPatternId: c.details.previousPatternId,
        };
      }
    }
  }
  return {
    schemaVersion: 1,
    observation: {
      id: input.observation.id,
      modality: input.observation.modality,
      timestamp: input.observation.timestamp,
      features: finiteFeatures(input.observation.features),
      source: input.observation.source,
    },
    workingMemory: (bundle?.workingMemoryEntries ?? []).slice(0, LIMITS.workingMemory).map((e) => ({
      id: e.id,
      type: e.type,
      source: e.source,
    })),
    evidence: (bundle?.references ?? []).slice(0, LIMITS.evidence).map((r) => ({
      ref: refKey(r),
      source: r.source,
      sourceId: r.sourceId,
      retrievedAt: r.retrievedAt,
    })),
    semantic: (bundle?.semanticKnowledge ?? []).slice(0, LIMITS.semantic).map((k) => ({
      id: k.id,
      subject: k.subject,
      predicate: k.predicate,
      object: k.object,
      confidence: k.confidence,
    })),
    prediction,
    reasoningConclusions,
    goals: goals.slice(0, LIMITS.goals).map((g) => ({
      id: g.id,
      status: g.status,
      priority: g.priority,
      description: g.description.slice(0, 100),
    })),
    candidates: (input.evaluatedCandidates ?? []).slice(0, LIMITS.candidates).map((e) => ({
      id: e.candidate.id,
      type: e.candidate.type,
      eligible: e.eligible,
      evidenceRefs: e.candidate.evidenceRefs.map(refKey).slice(0, LIMITS.candidateEvidenceRefs),
    })),
  };
}

/** Deterministic serialization: stable because CognitiveContext is built in a fixed key order. */
export function serializeContext(ctx: CognitiveContext): string {
  return JSON.stringify(ctx);
}

export type ProposalValidation =
  | { ok: true; proposal: ModelProposal }
  | { ok: false; reason: string };

const PROPOSAL_FIELDS = [
  "schemaVersion",
  "observation_summary",
  "proposed_intention",
  "supporting_evidence_ids",
  "missing_information",
  "abstain",
  "rationale",
] as const;

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === "string" && x.length <= 200);
}

/** Strict structural + grounding validation. Unknown fields/evidence are rejected. */
export function validateProposal(raw: unknown, ctx: CognitiveContext): ProposalValidation {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { ok: false, reason: "not_object" };
  const r = raw as Record<string, unknown>;
  for (const k of Object.keys(r)) {
    if (!(PROPOSAL_FIELDS as readonly string[]).includes(k)) return { ok: false, reason: `unexpected_field:${k}` };
  }
  for (const k of PROPOSAL_FIELDS) {
    if (!(k in r)) return { ok: false, reason: `missing_field:${k}` };
  }
  if (r.schemaVersion !== MODEL_PROPOSAL_SCHEMA_VERSION) return { ok: false, reason: "unsupported_schema_version" };
  if (typeof r.observation_summary !== "string" || r.observation_summary.length > 500) return { ok: false, reason: "bad_observation_summary" };
  if (typeof r.proposed_intention !== "string") return { ok: false, reason: "bad_intention" };
  const intention = r.proposed_intention;
  const known = intention === "abstain" || (CANDIDATE_ACTION_TYPES as readonly string[]).includes(intention);
  if (!known) return { ok: false, reason: `unknown_intention:${intention}` };
  if (!isStringArray(r.supporting_evidence_ids)) return { ok: false, reason: "bad_supporting_evidence_ids" };
  if (!isStringArray(r.missing_information)) return { ok: false, reason: "bad_missing_information" };
  if (typeof r.abstain !== "boolean") return { ok: false, reason: "bad_abstain" };
  if (typeof r.rationale !== "string" || r.rationale.length > 1000) return { ok: false, reason: "bad_rationale" };

  if (r.abstain !== (intention === "abstain")) return { ok: false, reason: "abstain_flag_mismatch" };
  if (!r.abstain) {
    // DecisionSystem marks the await_evidence fallback candidate
    // eligible=false by construction ("selected when no active candidate
    // is eligible"), yet it is a legitimate grounded proposal whenever it
    // is among the supplied candidates. Active candidates must be
    // explicitly eligible.
    const eligibleTypes = new Set(ctx.candidates.filter((c) => c.eligible).map((c) => c.type));
    if (intention === "await_evidence" && ctx.candidates.some((c) => c.type === "await_evidence")) {
      eligibleTypes.add("await_evidence");
    }
    if (!eligibleTypes.has(intention as CandidateActionType)) {
      return { ok: false, reason: `intention_not_eligible:${intention}` };
    }
  }
  const knownRefs = new Set(ctx.evidence.map((e) => e.ref));
  const cited = r.supporting_evidence_ids as string[];
  if (new Set(cited).size !== cited.length) return { ok: false, reason: "duplicate_evidence_ids" };
  for (const id of cited) {
    if (!knownRefs.has(id)) return { ok: false, reason: `unknown_evidence:${id}` };
  }
  return { ok: true, proposal: r as unknown as ModelProposal };
}

/** Parse model text as JSON (allowing one surrounding {...} block), then validate. */
export function parseProposalText(
  text: string,
  ctx: CognitiveContext,
): ProposalValidation & { parse?: "direct" | "extracted" | "failed"; rawText?: string } {
  try {
    return { ...validateProposal(JSON.parse(text), ctx), parse: "direct" };
  } catch {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return { ...validateProposal(JSON.parse(text.slice(start, end + 1)), ctx), parse: "extracted" };
      } catch {
        /* fall through */
      }
    }
    return { ok: false, reason: "invalid_json", parse: "failed", rawText: text.slice(0, 2000) };
  }
}

export interface ProposalTransport {
  propose(ctx: CognitiveContext): Promise<{ text: string; latencyMs?: number }>;
}

export type ShadowResult =
  | { status: "disabled"; deterministicCandidateType: CandidateActionType | null; proposal: null; reason: string }
  | { status: "accepted" | "rejected"; deterministicCandidateType: CandidateActionType | null; proposal: ModelProposal | null; reason?: string; agreesWithDeterministic: boolean | null; latencyMs?: number }
  | { status: "transport_error"; deterministicCandidateType: CandidateActionType | null; proposal: null; reason: string };

export interface ShadowLogEntry {
  at: number;
  status: ShadowResult["status"];
  deterministicCandidateType: CandidateActionType | null;
  proposedIntention: string | null;
  reason?: string;
}

/**
 * Shadow-mode session: proposes via a transport and records outcomes for
 * analysis. Disabled by default; when disabled the transport is never
 * called. Never throws and never mutates cognitive state.
 */
export class ShadowModeSession {
  private readonly log: ShadowLogEntry[] = [];
  constructor(
    private readonly opts: {
      enabled?: boolean;
      transport: ProposalTransport;
      maxLogEntries?: number;
    },
  ) {}

  isEnabled(): boolean {
    return this.opts.enabled === true;
  }

  getLog(): readonly ShadowLogEntry[] {
    return this.log;
  }

  async propose(ctx: CognitiveContext, deterministicCandidateType: CandidateActionType | null = null): Promise<ShadowResult> {
    if (!this.isEnabled()) {
      this.record({ at: Date.now(), status: "disabled", deterministicCandidateType, proposedIntention: null, reason: "shadow_mode_disabled" });
      return { status: "disabled", deterministicCandidateType, proposal: null, reason: "shadow_mode_disabled" };
    }
    let text: string;
    let latencyMs: number | undefined;
    try {
      const out = await this.opts.transport.propose(ctx);
      text = out.text;
      latencyMs = out.latencyMs;
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      this.record({ at: Date.now(), status: "transport_error", deterministicCandidateType, proposedIntention: null, reason });
      return { status: "transport_error", deterministicCandidateType, proposal: null, reason };
    }
    const parsed = parseProposalText(text, ctx);
    if (!parsed.ok) {
      this.record({ at: Date.now(), status: "rejected", deterministicCandidateType, proposedIntention: null, reason: parsed.reason });
      return { status: "rejected", deterministicCandidateType, proposal: null, reason: parsed.reason, agreesWithDeterministic: null, ...(latencyMs !== undefined ? { latencyMs } : {}) };
    }
    const agrees = deterministicCandidateType === null ? null : parsed.proposal.proposed_intention === deterministicCandidateType;
    this.record({
      at: Date.now(), status: "accepted", deterministicCandidateType,
      proposedIntention: parsed.proposal.proposed_intention,
      ...(agrees !== null ? { reason: agrees ? "agrees_with_deterministic" : "disagrees_with_deterministic" } : {}),
    });
    return { status: "accepted", deterministicCandidateType, proposal: parsed.proposal, agreesWithDeterministic: agrees, ...(latencyMs !== undefined ? { latencyMs } : {}) };
  }

  private record(entry: ShadowLogEntry): void {
    this.log.push(entry);
    const max = this.opts.maxLogEntries ?? 100;
    while (this.log.length > max) this.log.shift();
  }
}
