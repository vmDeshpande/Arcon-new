// Governed persona change proposals, deterministic validation, explicit human
// approval, application, and rollback.
//
// A proposal is data, not an authorization. The language model may help
// formulate one, but applying it requires a separate human approval record and
// a re-validated expected record version.

import { randomUUID } from "node:crypto";

import {
  getByPathValue,
  hasPathValue,
  isProtectedCharacterPathValue,
  isProtectedRelationshipPathValue,
  setPathValue,
  valuesEqualValues,
  type ApplyRecordChangeInput,
  type PersonaRepository,
} from "./repository.js";
import {
  validateArconCharacter,
  validateCharacter,
  validateLoreDocument,
  validatePersonaChangeProposal,
  validateRelationship,
} from "./validation.js";
import type { ProposalStore } from "./proposalStore.js";
import type {
  CharacterRelationship,
  LoreDocument,
  PersonaApproval,
  PersonaChangeProposal,
  PersonaChangeRecord,
  PersonaChangeStatus,
  PersonaChangeTargetType,
} from "./types.js";

export interface CreateProposalInput {
  proposalId?: string;
  targetRecordId: string;
  targetType: PersonaChangeTargetType;
  operation: PersonaChangeProposal["operation"];
  targetField: string | null;
  previousValue: unknown;
  proposedValue: unknown;
  reason: string;
  supportingEvidenceRefs: PersonaChangeProposal["supportingEvidenceRefs"];
  relatedEventIds: readonly string[];
  confidence: number;
  supportStatus: PersonaChangeProposal["supportStatus"];
  expectedVersion: number;
  modelGenerated?: boolean;
  proposedAt?: number;
}

export interface ProposalValidationResult {
  ok: boolean;
  proposal: PersonaChangeProposal | null;
  errors: string[];
}

export interface ApprovalInput {
  approver: string;
  approvedAt?: number;
  expiresAt?: number | null;
  approvalId?: string;
  note?: string | null;
}

export interface ApprovalResult {
  ok: boolean;
  approval: PersonaApproval | null;
  error: string | null;
}

export interface ApplyResult {
  ok: boolean;
  proposal: PersonaChangeProposal | null;
  change: PersonaChangeRecord | null;
  record: unknown | null;
  error: string | null;
}

export interface RollbackResult {
  ok: boolean;
  change: PersonaChangeRecord | null;
  record: unknown | null;
  error: string | null;
}

const SENSITIVE_ATTRIBUTE_KEYS = new Set([
  "address",
  "phone",
  "email",
  "financial",
  "health",
  "medical",
  "governmentId",
  "socialSecurity",
  "homeLocation",
]);

const SUPPORTED_STATUSES = new Set([
  "supported",
  "speculative",
  "contested",
]);

export class PersonaChangeService {
  private readonly repository: PersonaRepository;
  private readonly now: () => number;
  private readonly store: ProposalStore | null;
  private readonly proposals = new Map<string, PersonaChangeProposal>();
  private readonly approvals = new Map<string, PersonaApproval>();

  constructor(
    repository: PersonaRepository,
    options: { now?: () => number; store?: ProposalStore | null } = {},
  ) {
    this.repository = repository;
    this.now = options.now ?? Date.now;
    this.store = options.store ?? null;
    if (this.store) {
      for (const proposal of this.store.listProposals()) {
        this.proposals.set(proposal.proposalId, proposal);
      }
      for (const approval of this.store.listApprovals()) {
        this.approvals.set(approval.approvalId, approval);
      }
      // Reconcile persisted state against change-history evidence: a proposal
      // whose Persona mutation and apply history were committed but whose
      // `applied` status was not persisted (crash window) must be recovered as
      // applied, not silently reconstructed as pending.
      this.reconcilePersistedProposals();
    }
  }

  /** Write a proposal snapshot back to the store, preserving ID and provenance. */
  private persistProposal(proposal: PersonaChangeProposal): void {
    this.store?.saveProposal(proposal);
  }

  /**
   * Recover proposals whose status lags the change history. Only moves a
   * pending proposal forward to `applied` when the repository already records
   * an apply for it; never downgrades a terminal state and never mutates the
   * Persona store. Idempotent.
   */
  private reconcilePersistedProposals(): void {
    const history = this.repository.getChangeHistory();
    for (const proposal of this.proposals.values()) {
      if (proposal.status !== "pending_human_approval") continue;
      const applied = history.entries.some(
        (entry) => entry.proposalId === proposal.proposalId && entry.changeType === "apply",
      );
      if (applied) {
        proposal.status = "applied";
        this.persistProposal(proposal);
      }
    }
  }

  createProposal(input: CreateProposalInput): ProposalValidationResult {
    const proposal: PersonaChangeProposal = {
      proposalId: input.proposalId ?? `prop_${randomUUID()}`,
      schemaVersion: 1,
      targetRecordId: input.targetRecordId,
      targetType: input.targetType,
      operation: input.operation,
      targetField: input.targetField,
      previousValue: input.previousValue,
      proposedValue: input.proposedValue,
      reason: input.reason,
      supportingEvidenceRefs: [...input.supportingEvidenceRefs],
      relatedEventIds: [...input.relatedEventIds],
      proposedAt: input.proposedAt ?? this.now(),
      confidence: input.confidence,
      supportStatus: input.supportStatus,
      requestedAuthorizationLevel: "human_approval",
      expectedVersion: input.expectedVersion,
      status: "pending_human_approval",
      modelGenerated: input.modelGenerated ?? true,
    };

    const validation = this.validateProposal(proposal);
    if (!validation.ok) return { ok: false, proposal: null, errors: validation.errors };
    this.proposals.set(proposal.proposalId, proposal);
    this.store?.saveProposal(proposal);
    return { ok: true, proposal, errors: [] };
  }

  validateProposal(proposal: PersonaChangeProposal): ProposalValidationResult {
    const structural = validatePersonaChangeProposal(proposal);
    if (!structural.ok) return { ok: false, proposal: null, errors: structural.errors };

    const candidate = structural.value;
    const errors: string[] = [];

    if (candidate.supportStatus === "insufficient") {
      errors.push("Proposal support status must not be 'insufficient'.");
    }
    if (candidate.supportingEvidenceRefs.length === 0 && candidate.relatedEventIds.length === 0) {
      errors.push("Proposal must include at least one supporting evidence reference or related event ID.");
    }
    if (!SUPPORTED_STATUSES.has(candidate.supportStatus)) {
      errors.push("Proposal supportStatus is invalid.");
    }

    if (candidate.operation === "update_character_field") {
      if (candidate.targetType !== "character") {
        errors.push("update_character_field requires targetType 'character'.");
        return { ok: false, proposal: null, errors };
      }
      if (!candidate.targetField) {
        errors.push("update_character_field requires targetField.");
        return { ok: false, proposal: null, errors };
      }
      if (isProtectedCharacterPathValue(candidate.targetField)) {
        errors.push(`Protected character field: ${candidate.targetField}.`);
        return { ok: false, proposal: null, errors };
      }
      const target = this.loadTarget(candidate.targetType, candidate.targetRecordId);
      if (!target.ok) {
        errors.push(`Target record not found or invalid: ${candidate.targetRecordId}.`);
        return { ok: false, proposal: null, errors };
      }
      const currentVersionHolder = target.value as { version: number };
      if (!hasPathValue(currentVersionHolder, candidate.targetField)) {
        errors.push(`Target field not found: ${candidate.targetField}.`);
        return { ok: false, proposal: null, errors };
      }
      if (!valuesEqualValues(candidate.previousValue, getByPathValue(currentVersionHolder, candidate.targetField))) {
        errors.push("Stale proposal: previous value does not match the current record.");
        return { ok: false, proposal: null, errors };
      }
      if (candidate.expectedVersion !== currentVersionHolder.version) {
        errors.push("Stale proposal: expected version does not match the current record version.");
        return { ok: false, proposal: null, errors };
      }
      const next = structuredClone(currentVersionHolder) as Record<string, unknown>;
      setPathValue(next, candidate.targetField, candidate.proposedValue);
      const validated = (next as { isArcon?: boolean }).isArcon === true
        ? validateArconCharacter(next)
        : validateCharacter(next);
      if (!validated.ok) {
        errors.push(`Proposed value failed character validation: ${validated.errors.join(" ")}`);
        return { ok: false, proposal: null, errors };
      }
    } else if (candidate.operation === "update_relationship_attributes") {
      if (candidate.targetType !== "relationship") {
        errors.push("update_relationship_attributes requires targetType 'relationship'.");
        return { ok: false, proposal: null, errors };
      }
      if (!candidate.targetField || !candidate.targetField.startsWith("attributes.")) {
        errors.push("update_relationship_attributes requires an 'attributes.<key>' target field.");
        return { ok: false, proposal: null, errors };
      }
      const attributeKey = candidate.targetField.slice("attributes.".length);
      if (SENSITIVE_ATTRIBUTE_KEYS.has(attributeKey)) {
        errors.push(`Sensitive relationship attribute is not permitted: ${attributeKey}.`);
        return { ok: false, proposal: null, errors };
      }
      if (isProtectedRelationshipPathValue(candidate.targetField)) {
        errors.push(`Protected relationship field: ${candidate.targetField}.`);
        return { ok: false, proposal: null, errors };
      }
      const target = this.loadTarget(candidate.targetType, candidate.targetRecordId);
      if (!target.ok) {
        errors.push(`Target record not found or invalid: ${candidate.targetRecordId}.`);
        return { ok: false, proposal: null, errors };
      }
      const currentVersionHolder = target.value as { version: number };
      if (!valuesEqualValues(candidate.previousValue, getByPathValue(currentVersionHolder, candidate.targetField))) {
        errors.push("Stale proposal: previous value does not match the current relationship.");
        return { ok: false, proposal: null, errors };
      }
      if (candidate.expectedVersion !== currentVersionHolder.version) {
        errors.push("Stale proposal: expected version does not match the current relationship version.");
        return { ok: false, proposal: null, errors };
      }
      const next = structuredClone(currentVersionHolder) as Record<string, unknown>;
      setPathValue(next, candidate.targetField, candidate.proposedValue);
      const validated = validateRelationship(next);
      if (!validated.ok) {
        errors.push(`Proposed value failed relationship validation: ${validated.errors.join(" ")}`);
        return { ok: false, proposal: null, errors };
      }
    } else if (candidate.operation === "create_relationship") {
      if (candidate.targetType !== "relationship") {
        errors.push("create_relationship requires targetType 'relationship'.");
        return { ok: false, proposal: null, errors };
      }
      if (candidate.targetField !== null) {
        errors.push("create_relationship requires targetField null.");
        return { ok: false, proposal: null, errors };
      }
      if (candidate.expectedVersion !== 0 || candidate.previousValue !== null) {
        errors.push("create_relationship requires expectedVersion 0 and null previousValue.");
        return { ok: false, proposal: null, errors };
      }
      const proposed = candidate.proposedValue as CharacterRelationship;
      if (!proposed || typeof proposed !== "object") {
        errors.push("create_relationship requires a relationship object as proposedValue.");
        return { ok: false, proposal: null, errors };
      }
      if (proposed.id !== candidate.targetRecordId) {
        errors.push("Relationship proposedValue.id must match targetRecordId.");
        return { ok: false, proposal: null, errors };
      }
      if (proposed.version !== 1) {
        errors.push("New relationships must have version 1.");
        return { ok: false, proposal: null, errors };
      }
      const source = this.repository.loadCharacter(proposed.sourceCharacterId);
      const target = this.repository.loadCharacter(proposed.targetCharacterId);
      if (!source.ok) errors.push(`Source character not found: ${proposed.sourceCharacterId}.`);
      if (!target.ok) errors.push(`Target character not found: ${proposed.targetCharacterId}.`);
      const validated = validateRelationship(proposed);
      if (!validated.ok) errors.push(`Proposed relationship failed validation: ${validated.errors.join(" ")}`);
      if (errors.length > 0) return { ok: false, proposal: null, errors };
    } else if (candidate.operation === "append_lore") {
      if (candidate.targetType !== "lore") {
        errors.push("append_lore requires targetType 'lore'.");
        return { ok: false, proposal: null, errors };
      }
      if (candidate.targetField !== null) {
        errors.push("append_lore requires targetField null.");
        return { ok: false, proposal: null, errors };
      }
      if (candidate.expectedVersion !== 0 || candidate.previousValue !== null) {
        errors.push("append_lore requires expectedVersion 0 and null previousValue.");
        return { ok: false, proposal: null, errors };
      }
      const proposed = candidate.proposedValue as LoreDocument;
      if (!proposed || typeof proposed !== "object") {
        errors.push("append_lore requires a lore document as proposedValue.");
        return { ok: false, proposal: null, errors };
      }
      if (proposed.id !== candidate.targetRecordId) {
        errors.push("Lore proposedValue.id must match targetRecordId.");
        return { ok: false, proposal: null, errors };
      }
      if (proposed.version !== 1) {
        errors.push("New lore must have version 1.");
        return { ok: false, proposal: null, errors };
      }
      const validated = validateLoreDocument(proposed);
      if (!validated.ok) errors.push(`Proposed lore failed validation: ${validated.errors.join(" ")}`);
      if (errors.length > 0) return { ok: false, proposal: null, errors };
    } else {
      errors.push(`Unsupported operation: ${candidate.operation}.`);
      return { ok: false, proposal: null, errors };
    }

    const evidenceErrors = this.validateEvidence(candidate.supportingEvidenceRefs, candidate.relatedEventIds);
    errors.push(...evidenceErrors);

    if (errors.length > 0) return { ok: false, proposal: null, errors };
    return { ok: true, proposal: candidate, errors: [] };
  }

  approveProposal(proposalId: string, input: ApprovalInput): ApprovalResult {
    const proposal = this.proposals.get(proposalId);
    if (!proposal) return { ok: false, approval: null, error: `Proposal not found: ${proposalId}.` };
    if (proposal.status !== "pending_human_approval") {
      return { ok: false, approval: null, error: `Proposal is not pending approval: ${proposal.status}.` };
    }
    if (!input || typeof input.approver !== "string" || input.approver.trim().length === 0) {
      return { ok: false, approval: null, error: "An approver identity is required." };
    }
    const approvedAt = input.approvedAt ?? this.now();
    if (!Number.isFinite(approvedAt) || approvedAt < 0) {
      return { ok: false, approval: null, error: "approvedAt must be a finite non-negative timestamp." };
    }
    const expiresAt = input.expiresAt ?? null;
    if (expiresAt !== null && (!Number.isFinite(expiresAt) || expiresAt < approvedAt)) {
      return { ok: false, approval: null, error: "expiresAt must be null or a finite timestamp after approvedAt." };
    }

    // Immutable approvals: an existing decision cannot be silently replaced.
    const existing = this.approvals.get(proposalId);
    if (existing) {
      const sameDecision =
        existing.approvedBy === input.approver.trim() &&
        existing.approvalKind === "human" &&
        existing.scope === "persona_change" &&
        (existing.expiresAt ?? null) === (expiresAt ?? null);
      if (sameDecision) {
        // Idempotent duplicate from the same principal with the same decision.
        return { ok: true, approval: existing, error: null };
      }
      return {
        ok: false,
        approval: null,
        error: `Conflicting approval: proposal ${proposalId} already has a decision from "${existing.approvedBy}" at ${existing.approvedAt}; a different or changed decision cannot replace it.`,
      };
    }

    // New approval: reject if the proposal is no longer valid/stale.
    const revalidation = this.validateProposal(proposal);
    if (!revalidation.ok) {
      return {
        ok: false,
        approval: null,
        error: `Proposal is stale or invalid and cannot be newly approved: ${revalidation.errors.join(" ")}`,
      };
    }

    const approval: PersonaApproval = {
      approvalId: input.approvalId ?? `appr_${randomUUID()}`,
      proposalId,
      approvalKind: "human",
      approvedBy: input.approver.trim(),
      approvedAt,
      expiresAt,
      scope: "persona_change",
      ...(input.note !== undefined ? { note: input.note } : {}),
    };
    this.approvals.set(proposalId, approval);
    this.store?.saveApproval(approval);
    return { ok: true, approval, error: null };
  }

  applyProposal(proposalId: string, approvalId?: string): ApplyResult {
    const proposal = this.proposals.get(proposalId);
    if (!proposal) return { ok: false, proposal: null, change: null, record: null, error: `Proposal not found: ${proposalId}.` };
    if (proposal.status !== "pending_human_approval") {
      return { ok: false, proposal, change: null, record: null, error: `Proposal is not pending approval: ${proposal.status}.` };
    }

    const approval = this.approvals.get(proposalId);
    if (!approval) {
      return { ok: false, proposal, change: null, record: null, error: "Missing explicit human approval." };
    }
    if (approvalId !== undefined && approval.approvalId !== approvalId) {
      return { ok: false, proposal, change: null, record: null, error: "Approval does not match this proposal." };
    }
    if (approval.approvalKind !== "human") {
      return { ok: false, proposal, change: null, record: null, error: "Only human approvals are accepted." };
    }
    if (approval.expiresAt !== null && approval.expiresAt !== undefined && approval.expiresAt < this.now()) {
      return { ok: false, proposal, change: null, record: null, error: "Approval has expired." };
    }

    const revalidation = this.validateProposal(proposal);
    if (!revalidation.ok) {
      proposal.status = "rejected_stale";
      this.persistProposal(proposal);
      return { ok: false, proposal, change: null, record: null, error: `Stale or invalid proposal: ${revalidation.errors.join(" ")}` };
    }

    const existing = this.repository.getChangeHistory().entries.find(
      (entry) => entry.proposalId === proposalId && entry.changeType === "apply",
    );
    if (existing) {
      proposal.status = "applied";
      this.persistProposal(proposal);
      return { ok: false, proposal, change: existing, record: null, error: "Proposal has already been applied." };
    }

    const changeId = `chg_${proposalId}`;
    const input: ApplyRecordChangeInput = {
      changeId,
      proposalId,
      recordType: proposal.targetType,
      recordId: proposal.targetRecordId,
      operation: proposal.operation,
      field: proposal.targetField,
      expectedVersion: proposal.expectedVersion,
      previousValue: proposal.previousValue,
      proposedValue: proposal.proposedValue,
      reason: proposal.reason,
      supportingEvidenceRefs: proposal.supportingEvidenceRefs,
      relatedEventIds: proposal.relatedEventIds,
      approver: approval.approvedBy,
      approvalId: approval.approvalId,
      changedAt: this.now(),
      rollbackOfChangeId: null,
    };

    let result;
    switch (proposal.operation) {
      case "update_character_field":
        result = this.repository.updateCharacterField(input);
        break;
      case "update_relationship_attributes":
        result = this.repository.updateRelationshipAttributes(input);
        break;
      case "create_relationship":
        result = this.repository.createRelationship(input);
        break;
      case "append_lore":
        result = this.repository.appendLore(input);
        break;
    }
    if (!result.ok) {
      proposal.status = "rejected_stale";
      this.persistProposal(proposal);
      return { ok: false, proposal, change: null, record: null, error: result.error ?? "Apply failed." };
    }

    proposal.status = "applied";
    this.persistProposal(proposal);
    return {
      ok: true,
      proposal,
      change: result.change,
      record: result.record,
      error: null,
    };
  }

  approveRollback(changeId: string, input: ApprovalInput): ApprovalResult {
    const history = this.repository.getChangeHistory();
    const original = history.entries.find((entry) => entry.changeId === changeId);
    if (!original) return { ok: false, approval: null, error: `Change not found: ${changeId}.` };
    if (original.changeType !== "apply") {
      return { ok: false, approval: null, error: "Only applied changes can be rolled back." };
    }
    const alreadyRolledBack = history.entries.some(
      (entry) => entry.rollbackOfChangeId === changeId && entry.changeType === "rollback",
    );
    if (alreadyRolledBack) return { ok: false, approval: null, error: "Change has already been rolled back." };

    if (!input || typeof input.approver !== "string" || input.approver.trim().length === 0) {
      return { ok: false, approval: null, error: "An approver identity is required." };
    }
    const approvedAt = input.approvedAt ?? this.now();
    if (!Number.isFinite(approvedAt) || approvedAt < 0) {
      return { ok: false, approval: null, error: "approvedAt must be a finite non-negative timestamp." };
    }
    const expiresAt = input.expiresAt ?? null;
    if (expiresAt !== null && (!Number.isFinite(expiresAt) || expiresAt < approvedAt)) {
      return { ok: false, approval: null, error: "expiresAt must be null or a finite timestamp after approvedAt." };
    }
    const approval: PersonaApproval = {
      approvalId: input.approvalId ?? `appr_${randomUUID()}`,
      proposalId: changeId,
      approvalKind: "human",
      approvedBy: input.approver.trim(),
      approvedAt,
      expiresAt,
      scope: "persona_change",
      ...(input.note !== undefined ? { note: input.note } : {}),
    };
    this.approvals.set(changeId, approval);
    this.store?.saveApproval(approval);
    return { ok: true, approval, error: null };
  }

  rollbackChange(changeId: string, approvalId?: string): RollbackResult {
    const approval = this.approvals.get(changeId);
    if (!approval) return { ok: false, change: null, record: null, error: "Missing explicit human approval for rollback." };
    if (approvalId !== undefined && approval.approvalId !== approvalId) {
      return { ok: false, change: null, record: null, error: "Approval does not match this rollback." };
    }
    if (approval.approvalKind !== "human") {
      return { ok: false, change: null, record: null, error: "Only human approvals are accepted." };
    }
    if (approval.expiresAt !== null && approval.expiresAt !== undefined && approval.expiresAt < this.now()) {
      return { ok: false, change: null, record: null, error: "Approval has expired." };
    }

    const history = this.repository.getChangeHistory();
    const original = history.entries.find((entry) => entry.changeId === changeId);
    if (!original) return { ok: false, change: null, record: null, error: `Change not found: ${changeId}.` };
    if (original.changeType !== "apply") {
      return { ok: false, change: null, record: null, error: "Only applied changes can be rolled back." };
    }
    const current = this.repository.getCurrentVersion(original.recordType, original.recordId);
    if (!current.ok || current.version === null) {
      return { ok: false, change: null, record: null, error: current.error ?? "Current record not found." };
    }

    const rollbackId = `rlb_${changeId}`;
    const existingRollback = history.entries.some(
      (entry) => entry.rollbackOfChangeId === changeId && entry.changeType === "rollback",
    );
    if (existingRollback) return { ok: false, change: null, record: null, error: "Change has already been rolled back." };

    const result = this.repository.rollbackChange({
      changeId: rollbackId,
      recordType: original.recordType,
      recordId: original.recordId,
      approver: approval.approvedBy,
      approvalId: approval.approvalId,
      changedAt: this.now(),
      expectedVersion: current.version,
      rollbackOfChangeId: changeId,
    });
    if (!result.ok) return { ok: false, change: null, record: null, error: result.error ?? "Rollback failed." };
    return { ok: true, change: result.change, record: result.record, error: null };
  }

  getProposal(proposalId: string): PersonaChangeProposal | null {
    return this.proposals.get(proposalId) ?? null;
  }

  listProposals(): PersonaChangeProposal[] {
    return [...this.proposals.values()].sort((a, b) => a.proposedAt - b.proposedAt);
  }

  private loadTarget(
    targetType: PersonaChangeTargetType,
    recordId: string,
  ): { ok: boolean; valid: number; rejected: never[]; errors: string[]; value: unknown | null } {
    if (targetType === "character") {
      const loaded = this.repository.loadCharacter(recordId);
      if (!loaded.ok || !loaded.value) {
        return { ok: false, valid: 0, rejected: [], errors: [`Character not found: ${recordId}.`], value: null };
      }
      return { ok: true, valid: 1, rejected: [], errors: [], value: loaded.value };
    }
    if (targetType === "lore") {
      const loaded = this.repository.loadLore(recordId);
      if (!loaded.ok || !loaded.value) {
        return { ok: false, valid: 0, rejected: [], errors: [`Lore not found: ${recordId}.`], value: null };
      }
      return { ok: true, valid: 1, rejected: [], errors: [], value: loaded.value };
    }
    const loaded = this.repository.loadRelationships();
    if (!loaded.ok || !loaded.value) {
      return { ok: false, valid: 0, rejected: [], errors: [loaded.error ?? "Relationships unavailable."], value: null };
    }
    const found = loaded.value.relationships.find((candidate) => candidate.id === recordId);
    if (!found) {
      return { ok: false, valid: 0, rejected: [], errors: [`Relationship not found: ${recordId}.`], value: null };
    }
    return { ok: true, valid: 1, rejected: [], errors: [], value: found };
  }

  private validateEvidence(
    refs: PersonaChangeProposal["supportingEvidenceRefs"],
    relatedEventIds: readonly string[],
  ): string[] {
    const errors: string[] = [];
    for (const [index, ref] of refs.entries()) {
      if (ref.source === "event") {
        const loaded = this.repository.loadEvent(ref.sourceId);
        if (!loaded.ok) errors.push(`Supporting evidence event not found: ${ref.sourceId}.`);
      } else if (ref.source === "lore") {
        const loaded = this.repository.loadLore(ref.sourceId);
        if (!loaded.ok) errors.push(`Supporting evidence lore not found: ${ref.sourceId}.`);
      } else if (ref.source === "character") {
        const loaded = this.repository.loadCharacter(ref.sourceId);
        if (!loaded.ok) errors.push(`Supporting evidence character not found: ${ref.sourceId}.`);
      }
    }
    for (const eventId of relatedEventIds) {
      const loaded = this.repository.loadEvent(eventId);
      if (!loaded.ok) errors.push(`Related event not found: ${eventId}.`);
    }
    return errors;
  }
}

export type { PersonaChangeStatus };
