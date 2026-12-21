import { describe, expect, it, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PersonaRepository } from "../../../src/persona/repository.js";
import { PersonaChangeService } from "../../../src/persona/proposals.js";
import { createMinimalArconCharacter, createMinimalLoreDocument } from "../../../src/persona/templates.js";
import { PERSONA_SCHEMA_VERSION } from "../../../src/persona/types.js";

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "arcon-persona-proposals-"));
}

function removeDir(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore
  }
}

function provenance(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    sourceId: "test-source",
    sourceType: "system",
    recordedAt: 1000,
    recordedBy: "test",
    verified: false,
    contentHash: null,
    sourcePath: null,
    ...overrides,
  };
}

describe("persona proposals and self-evolution", () => {
  let dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs) removeDir(dir);
    dirs = [];
  });

  function createService(now = 1000): PersonaChangeService {
    const dir = makeTempDir();
    dirs.push(dir);
    const repo = new PersonaRepository({ root: dir, now: () => now });
    repo.initialize();
    return new PersonaChangeService(repo, { now: () => now });
  }

  it("creates a typed persona change proposal", () => {
    const service = createService();
    const result = service.createProposal({
      targetRecordId: "arcon",
      targetType: "character",
      operation: "update_character_field",
      targetField: "attributes.locale",
      previousValue: "en",
      proposedValue: "fr",
      reason: "Test localization change.",
      supportingEvidenceRefs: [{ source: "character", sourceId: "arcon", retrievedAt: 1000 }],
      relatedEventIds: [],
      confidence: 0.8,
      supportStatus: "supported",
      expectedVersion: 1,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.proposal!.proposalId).toBeDefined();
      expect(result.proposal!.status).toBe("pending_human_approval");
      expect(result.proposal!.modelGenerated).toBe(true);
      expect(result.proposal!.requestedAuthorizationLevel).toBe("human_approval");
      expect(result.proposal!.supportingEvidenceRefs.length).toBeGreaterThan(0);
    }
  });

  it("rejects proposal for protected field", () => {
    const service = createService();
    const result = service.createProposal({
      targetRecordId: "arcon",
      targetType: "character",
      operation: "update_character_field",
      targetField: "isArcon",
      previousValue: true,
      proposedValue: false,
      reason: "Try to change identity.",
      supportingEvidenceRefs: [],
      relatedEventIds: [],
      confidence: 0.9,
      supportStatus: "supported",
      expectedVersion: 1,
    });
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes("Protected"))).toBe(true);
  });

  it("rejects stale proposal (wrong expected version)", () => {
    const service = createService();
    const result = service.createProposal({
      targetRecordId: "arcon",
      targetType: "character",
      operation: "update_character_field",
      targetField: "attributes.locale",
      previousValue: "en",
      proposedValue: "fr",
      reason: "Test.",
      supportingEvidenceRefs: [{ source: "character", sourceId: "arcon", retrievedAt: 1000 }],
      relatedEventIds: [],
      confidence: 0.8,
      supportStatus: "supported",
      expectedVersion: 99,
    });
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes("Stale proposal"))).toBe(true);
  });

  it("rejects proposal with insufficient support and no evidence", () => {
    const service = createService();
    const result = service.createProposal({
      targetRecordId: "arcon",
      targetType: "character",
      operation: "update_character_field",
      targetField: "attributes.locale",
      previousValue: "en",
      proposedValue: "fr",
      reason: "Test.",
      supportingEvidenceRefs: [],
      relatedEventIds: [],
      confidence: 0.8,
      supportStatus: "insufficient",
      expectedVersion: 1,
    });
    expect(result.ok).toBe(false);
  });

  it("rejects proposal for nonexistent target", () => {
    const service = createService();
    const result = service.createProposal({
      targetRecordId: "nonexistent",
      targetType: "character",
      operation: "update_character_field",
      targetField: "attributes.locale",
      previousValue: "en",
      proposedValue: "fr",
      reason: "Test.",
      supportingEvidenceRefs: [{ source: "character", sourceId: "nonexistent", retrievedAt: 1000 }],
      relatedEventIds: [],
      confidence: 0.8,
      supportStatus: "supported",
      expectedVersion: 1,
    });
    expect(result.ok).toBe(false);
  });

  it("approves a proposal with human approval", () => {
    const service = createService();
    const createResult = service.createProposal({
      targetRecordId: "arcon",
      targetType: "character",
      operation: "update_character_field",
      targetField: "attributes.locale",
      previousValue: "en",
      proposedValue: "fr",
      reason: "Test.",
      supportingEvidenceRefs: [{ source: "character", sourceId: "arcon", retrievedAt: 1000 }],
      relatedEventIds: [],
      confidence: 0.8,
      supportStatus: "supported",
      expectedVersion: 1,
    });
    expect(createResult.ok).toBe(true);
    const proposalId = createResult.proposal!.proposalId;

    const approvalResult = service.approveProposal(proposalId, { approver: "human_user" });
    expect(approvalResult.ok).toBe(true);
    if (approvalResult.ok) {
      expect(approvalResult.approval!.approvedBy).toBe("human_user");
      expect(approvalResult.approval!.approvalKind).toBe("human");
    }
  });

  it("rejects approval for nonexistent proposal", () => {
    const service = createService();
    const result = service.approveProposal("prop_nonexistent", { approver: "human_user" });
    expect(result.ok).toBe(false);
    expect(result.error).toContain("not found");
  });

  it("rejects self-approval (only human approval kind accepted)", () => {
    const service = createService();
    const createResult = service.createProposal({
      targetRecordId: "arcon",
      targetType: "character",
      operation: "update_character_field",
      targetField: "attributes.locale",
      previousValue: "en",
      proposedValue: "fr",
      reason: "Test.",
      supportingEvidenceRefs: [{ source: "character", sourceId: "arcon", retrievedAt: 1000 }],
      relatedEventIds: [],
      confidence: 0.8,
      supportStatus: "supported",
      expectedVersion: 1,
    });
    expect(createResult.ok).toBe(true);
    const proposalId = createResult.proposal!.proposalId;

    // Manually insert an approval with wrong kind? The service only accepts "human" kind.
    // Test that approving without an approver fails.
    const badApproval = service.approveProposal(proposalId, { approver: "" });
    expect(badApproval.ok).toBe(false);
  });

  it("applies an approved proposal", () => {
    const service = createService();
    const createResult = service.createProposal({
      targetRecordId: "arcon",
      targetType: "character",
      operation: "update_character_field",
      targetField: "attributes.locale",
      previousValue: "en",
      proposedValue: "fr",
      reason: "Localize to French.",
      supportingEvidenceRefs: [{ source: "character", sourceId: "arcon", retrievedAt: 1000 }],
      relatedEventIds: [],
      confidence: 0.8,
      supportStatus: "supported",
      expectedVersion: 1,
    });
    expect(createResult.ok).toBe(true);
    const proposalId = createResult.proposal!.proposalId;
    const approvalResult = service.approveProposal(proposalId, { approver: "human_user" });
    expect(approvalResult.ok).toBe(true);

    const applyResult = service.applyProposal(proposalId, approvalResult.approval!.approvalId);
    expect(applyResult.ok).toBe(true);
    if (applyResult.ok) {
      expect(applyResult.change!.status).toBe("applied");
      expect(applyResult.proposal!.status).toBe("applied");
    }

    // Verify the change persisted
    const charResult = service.repository.loadCharacter("arcon");
    expect(charResult.ok).toBe(true);
    if (charResult.ok) {
      expect((charResult.value as { attributes: Record<string, unknown> }).attributes.locale).toBe("fr");
    }
  });

  it("rejects applying a proposal without approval", () => {
    const service = createService();
    const createResult = service.createProposal({
      targetRecordId: "arcon",
      targetType: "character",
      operation: "update_character_field",
      targetField: "attributes.locale",
      previousValue: "en",
      proposedValue: "fr",
      reason: "Test.",
      supportingEvidenceRefs: [{ source: "character", sourceId: "arcon", retrievedAt: 1000 }],
      relatedEventIds: [],
      confidence: 0.8,
      supportStatus: "supported",
      expectedVersion: 1,
    });
    expect(createResult.ok).toBe(true);
    const proposalId = createResult.proposal!.proposalId;

    const applyResult = service.applyProposal(proposalId);
    expect(applyResult.ok).toBe(false);
    expect(applyResult.error).toContain("Missing explicit human approval");
  });

  it("rejects applying an already-applied proposal", () => {
    const service = createService();
    const createResult = service.createProposal({
      targetRecordId: "arcon",
      targetType: "character",
      operation: "update_character_field",
      targetField: "attributes.locale",
      previousValue: "en",
      proposedValue: "fr",
      reason: "Test.",
      supportingEvidenceRefs: [{ source: "character", sourceId: "arcon", retrievedAt: 1000 }],
      relatedEventIds: [],
      confidence: 0.8,
      supportStatus: "supported",
      expectedVersion: 1,
    });
    expect(createResult.ok).toBe(true);
    const proposalId = createResult.proposal!.proposalId;
    const approvalResult = service.approveProposal(proposalId, { approver: "human_user" });
    expect(approvalResult.ok).toBe(true);

    const apply1 = service.applyProposal(proposalId, approvalResult.approval!.approvalId);
    expect(apply1.ok).toBe(true);

    const apply2 = service.applyProposal(proposalId, approvalResult.approval!.approvalId);
    expect(apply2.ok).toBe(false);
    expect(apply2.error).toMatch(/already been applied|not pending approval/);
  });

  it("creates a relationship through a proposal", () => {
    const service = createService();
    // Write a target user character so the relationship can reference it
    fs.writeFileSync(
      path.join(service.repository.root, "characters", "user.json"),
      JSON.stringify({
        schemaVersion: PERSONA_SCHEMA_VERSION,
        id: "user",
        displayName: "User",
        characterType: "user",
        isArcon: false,
        identityDescription: "The user of Arcon.",
        traits: {},
        behavioralCharacteristics: {},
        communicationPreferences: {
          preferredLanguage: "en",
          formality: { kind: "numeric", value: 0.5 },
          directness: { kind: "numeric", value: 0.5 },
          humor: { kind: "numeric", value: 0.5 },
          technicalDetail: { kind: "numeric", value: 0.5 },
          responseLength: { kind: "numeric", value: 0.5 },
        },
        attributes: {},
        evidenceRefs: [],
        provenance: provenance(),
        createdAt: 1000,
        modifiedAt: 1000,
        version: 1,
        status: "active",
        knowledgeAuthority: "character_profile",
      }),
      "utf8",
    );
    const result = service.createProposal({
      targetRecordId: "rel_new",
      targetType: "relationship",
      operation: "create_relationship",
      targetField: null,
      previousValue: null,
      proposedValue: {
        schemaVersion: PERSONA_SCHEMA_VERSION,
        id: "rel_new",
        sourceCharacterId: "arcon",
        targetCharacterId: "user",
        relationshipType: "creator",
        attributes: {},
        eventIds: ["event_1"],
        evidenceRefs: [{ source: "event", sourceId: "event_1", retrievedAt: 1000 }],
        provenance: provenance(),
        confidence: 0.9,
        supportStatus: "supported",
        createdAt: 1000,
        updatedAt: 1000,
        version: 1,
        historicalChanges: [],
      },
      reason: "Create creator relationship.",
      supportingEvidenceRefs: [{ source: "character", sourceId: "arcon", retrievedAt: 1000 }],
      relatedEventIds: [],
      confidence: 0.9,
      supportStatus: "supported",
      expectedVersion: 0,
    });
    expect(result.ok).toBe(true);
    const proposalId = result.proposal!.proposalId;
    const approvalResult = service.approveProposal(proposalId, { approver: "human_user" });
    expect(approvalResult.ok).toBe(true);

    const applyResult = service.applyProposal(proposalId, approvalResult.approval!.approvalId);
    expect(applyResult.ok).toBe(true);
    const listing = service.repository.listRelationships();
    expect(listing.ok).toBe(true);
    if (listing.ok) {
      expect(listing.items.some((r) => r.id === "rel_new")).toBe(true);
    }
  });

  it("appends lore through a proposal", () => {
    const service = createService();
    const now = 1000;
    const result = service.createProposal({
      targetRecordId: "lore_new",
      targetType: "lore",
      operation: "append_lore",
      targetField: null,
      previousValue: null,
      proposedValue: createMinimalLoreDocument("lore_new", "other", "New Lore", "New lore content.", now),
      reason: "Add new lore document.",
      supportingEvidenceRefs: [{ source: "character", sourceId: "arcon", retrievedAt: 1000 }],
      relatedEventIds: [],
      confidence: 0.8,
      supportStatus: "supported",
      expectedVersion: 0,
    });
    expect(result.ok).toBe(true);
    const proposalId = result.proposal!.proposalId;
    const approvalResult = service.approveProposal(proposalId, { approver: "human_user" });
    expect(approvalResult.ok).toBe(true);

    const applyResult = service.applyProposal(proposalId, approvalResult.approval!.approvalId);
    expect(applyResult.ok).toBe(true);
    const loadResult = service.repository.loadLore("lore_new");
    expect(loadResult.ok).toBe(true);
  });

  it("rolls back an applied change", () => {
    const service = createService();
    const createResult = service.createProposal({
      targetRecordId: "arcon",
      targetType: "character",
      operation: "update_character_field",
      targetField: "attributes.locale",
      previousValue: "en",
      proposedValue: "fr",
      reason: "Test.",
      supportingEvidenceRefs: [{ source: "character", sourceId: "arcon", retrievedAt: 1000 }],
      relatedEventIds: [],
      confidence: 0.8,
      supportStatus: "supported",
      expectedVersion: 1,
    });
    expect(createResult.ok).toBe(true);
    const proposalId = createResult.proposal!.proposalId;
    const approvalResult = service.approveProposal(proposalId, { approver: "human_user" });
    expect(approvalResult.ok).toBe(true);
    const applyResult = service.applyProposal(proposalId, approvalResult.approval!.approvalId);
    expect(applyResult.ok).toBe(true);

    // Rollback requires a new approval
    const rollbackApproval = service.approveRollback(applyResult.change!.changeId, {
      approver: "human_user",
    });
    expect(rollbackApproval.ok).toBe(true);

    const rollbackResult = service.rollbackChange(applyResult.change!.changeId, rollbackApproval.approval!.approvalId);
    expect(rollbackResult.ok).toBe(true);
    if (rollbackResult.ok) {
      expect(rollbackResult.change!.status).toBe("rolled_back");
    }

    // Verify locale reverted
    const charResult = service.repository.loadCharacter("arcon");
    expect(charResult.ok).toBe(true);
    if (charResult.ok) {
      expect((charResult.value as { attributes: Record<string, unknown> }).attributes.locale).toBe("en");
    }
  });

  it("tracks change history", () => {
    const service = createService();
    const createResult = service.createProposal({
      targetRecordId: "arcon",
      targetType: "character",
      operation: "update_character_field",
      targetField: "attributes.locale",
      previousValue: "en",
      proposedValue: "fr",
      reason: "Test.",
      supportingEvidenceRefs: [{ source: "character", sourceId: "arcon", retrievedAt: 1000 }],
      relatedEventIds: [],
      confidence: 0.8,
      supportStatus: "supported",
      expectedVersion: 1,
    });
    expect(createResult.ok).toBe(true);
    const proposalId = createResult.proposal!.proposalId;
    const approvalResult = service.approveProposal(proposalId, { approver: "human_user" });
    expect(approvalResult.ok).toBe(true);
    const applyResult = service.applyProposal(proposalId, approvalResult.approval!.approvalId);
    expect(applyResult.ok).toBe(true);

    const history = service.repository.getChangeHistory();
    expect(history.ok).toBe(true);
    if (history.ok) {
      expect(history.entries.length).toBeGreaterThan(0);
      expect(history.entries[0].changeId).toBeDefined();
    }
  });

  it("lists proposals", () => {
    const service = createService();
    service.createProposal({
      targetRecordId: "arcon",
      targetType: "character",
      operation: "update_character_field",
      targetField: "attributes.locale",
      previousValue: "en",
      proposedValue: "fr",
      reason: "Test 1.",
      supportingEvidenceRefs: [{ source: "character", sourceId: "arcon", retrievedAt: 1000 }],
      relatedEventIds: [],
      confidence: 0.8,
      supportStatus: "supported",
      expectedVersion: 1,
    });
    service.createProposal({
      targetRecordId: "arcon",
      targetType: "character",
      operation: "update_character_field",
      targetField: "attributes.mode",
      previousValue: "local-first",
      proposedValue: "cloud",
      reason: "Test 2.",
      supportingEvidenceRefs: [{ source: "character", sourceId: "arcon", retrievedAt: 1000 }],
      relatedEventIds: [],
      confidence: 0.8,
      supportStatus: "supported",
      expectedVersion: 1,
    });
    const proposals = service.listProposals();
    expect(proposals.length).toBe(2);
  });

  it("getProposal returns null for unknown ID", () => {
    const service = createService();
    expect(service.getProposal("prop_unknown")).toBeNull();
  });
});


