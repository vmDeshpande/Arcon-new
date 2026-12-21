// Persona proposal lifecycle and restart-recovery tests against the production
// composition root (createToolRuntime). These drive the trusted-boundary
// operations (PersonaChangeService.createProposal/approveProposal/applyProposal)
// directly — the model cannot reach these because no approve/apply tool exists
// and the executor rejects model self-approval.
//
// Every test uses isolated temporary directories and never touches production
// persona data.

import { describe, expect, it, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createToolRuntime } from "../../../src/llm/toolRuntime.js";
import { PersonaRepository } from "../../../src/persona/repository.js";
import type { CreateProposalInput } from "../../../src/persona/proposals.js";

const dirsToClean: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  dirsToClean.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirsToClean.splice(0)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

interface PersonaSnapshot {
  tonePrevious: unknown;
  version: number;
}

/** Read the current arcon personality tone (TraitValue) and character version
 * from the persona root so proposals carry accurate previousValue/version. */
function readPersonaSnapshot(personaRoot: string): PersonaSnapshot {
  const repo = new PersonaRepository({ root: personaRoot });
  repo.initialize();
  const loaded = repo.loadArconPersonality();
  if (!loaded.ok || !loaded.value) {
    throw new Error("Could not load arcon personality for test setup.");
  }
  const character = repo.loadCharacter("arcon");
  if (!character.ok || !character.value) {
    throw new Error("Could not load arcon character for test setup.");
  }
  return {
    tonePrevious: loaded.value.expressionProfile.tone,
    version: (character.value as { version: number }).version,
  };
}

/** Build a valid personality-change proposal input (inert, pending approval). */
function buildPersonalityProposal(
  snapshot: PersonaSnapshot,
  overrides: Partial<CreateProposalInput> = {},
): CreateProposalInput {
  const neutralTrait = {
    kind: "enum",
    value: "neutral",
    allowedValues: [
      "direct_and_warm",
      "direct",
      "warm",
      "playful",
      "neutral",
      "unknown",
    ],
  };
  return {
    targetRecordId: "arcon",
    targetType: "character",
    operation: "update_character_field",
    targetField: "personality.expressionProfile.tone",
    previousValue: snapshot.tonePrevious,
    proposedValue: neutralTrait,
    reason: "Closure audit: soften communication tone.",
    supportingEvidenceRefs: [
      { source: "character", sourceId: "arcon", retrievedAt: Date.now() },
    ],
    relatedEventIds: [],
    confidence: 0.8,
    supportStatus: "speculative",
    expectedVersion: snapshot.version,
    modelGenerated: true,
    ...overrides,
  };
}

function modelPrincipal() {
  return { id: "model", type: "model" as const, label: "language model" };
}

function executorOptions(toolName: string, extra: Record<string, unknown> = {}) {
  return {
    request: {
      toolCallId: `call_${toolName}`,
      providerRequestId: "",
      toolName,
      arguments: {},
      conversationId: "conv_auth",
      turnId: "turn_auth",
      timestamp: Date.now(),
      cognitiveContextRef: null,
      personaContextRef: null,
      ...extra,
    },
    principal: modelPrincipal(),
    permissions: ["persona:propose"],
    approvedCapabilities: [],
    sessionId: "sess_auth",
    correlationId: "corr_auth",
    auditMetadata: { recordedAt: Date.now(), recordedBy: "model", provenance: "test" },
  };
}

describe("Persona proposal lifecycle and restart recovery (production root)", () => {
  it("Test K: full lifecycle across restart — create, recover, approve, apply, reject duplicate/stale", () => {
    const storageDir = makeTempDir("arcon-rt-storage-");
    const personaRoot = makeTempDir("arcon-rt-persona-");

    // --- Runtime 1: create proposal (trusted boundary) ---
    const rt1 = createToolRuntime({ storageDir, personaRoot });
    const snapshot1 = readPersonaSnapshot(personaRoot);
    const created = rt1.changeService.createProposal(
      buildPersonalityProposal(snapshot1),
    );
    expect(created.ok).toBe(true);
    expect(created.proposal).not.toBeNull();
    const proposalId = created.proposal!.proposalId;

    // Proposal is inert: pending, model-generated, evidence/version preserved.
    expect(created.proposal!.status).toBe("pending_human_approval");
    expect(created.proposal!.modelGenerated).toBe(true);
    expect(created.proposal!.expectedVersion).toBe(snapshot1.version);
    expect(created.proposal!.supportingEvidenceRefs).toHaveLength(1);

    // FileProposalStore is production-wired: proposals JSONL exists on disk.
    const proposalsFile = path.join(personaRoot, "proposals", "persona_proposals.jsonl");
    expect(fs.existsSync(proposalsFile)).toBe(true);

    rt1.shutdown();

    // --- Runtime 2: reconstruct from the same storage location (real restart) ---
    const rt2 = createToolRuntime({ storageDir, personaRoot });
    const recovered = rt2.changeService.listProposals();
    expect(recovered).toHaveLength(1);
    const recoveredProposal = recovered[0]!;
    expect(recoveredProposal.proposalId).toBe(proposalId);
    expect(recoveredProposal.status).toBe("pending_human_approval");
    expect(recoveredProposal.modelGenerated).toBe(true);
    expect(recoveredProposal.expectedVersion).toBe(snapshot1.version);
    expect(recoveredProposal.supportingEvidenceRefs).toEqual(
      created.proposal!.supportingEvidenceRefs,
    );
    expect(recoveredProposal.reason).toBe(created.proposal!.reason);

    // --- Approve through the trusted boundary, then apply ---
    const approved = rt2.changeService.approveProposal(proposalId, {
      approver: "human_reviewer",
    });
    expect(approved.ok).toBe(true);
    expect(approved.approval!.approvalKind).toBe("human");

    const applied = rt2.changeService.applyProposal(proposalId);
    expect(applied.ok).toBe(true);
    expect(applied.change).not.toBeNull();
    expect(applied.record).not.toBeNull();

    // Change history shows the apply with approver.
    const repoReader = new PersonaRepository({ root: personaRoot });
    const changeHistory = repoReader.getChangeHistory();
    const applyEntries = changeHistory.entries.filter(
      (e) => e.proposalId === proposalId && e.changeType === "apply",
    );
    expect(applyEntries).toHaveLength(1);
    expect(applyEntries[0]!.approver).toBe("human_reviewer");

    // The persona record now reflects the proposed tone.
    const afterRepo = new PersonaRepository({ root: personaRoot });
    afterRepo.initialize();
    const after = afterRepo.loadArconPersonality();
    if (!after.ok || !after.value) throw new Error("persona not valid after apply");
    const tone = after.value.expressionProfile.tone;
    expect(tone.kind).toBe("enum");
    expect((tone as { value: string }).value).toBe("neutral");

    // --- Duplicate application rejected (status guard and/or history guard) ---
    const dupApply = rt2.changeService.applyProposal(proposalId);
    expect(dupApply.ok).toBe(false);
    expect(
      dupApply.error ?? "",
    ).toMatch(/already been applied|not pending approval/i);

    // --- Stale proposal rejected (expectedVersion no longer matches) ---
    const stale = rt2.changeService.createProposal(
      buildPersonalityProposal(snapshot1, {
        reason: "Closure audit: stale attempt.",
        expectedVersion: snapshot1.version - 1,
      }),
    );
    expect(stale.ok).toBe(false);
    expect(stale.errors.join(" ")).toMatch(/stale|version/i);

    rt2.shutdown();
  });

  it("Test L: model cannot approve/apply — no tool exists, forbidden IDs denied, model self-approval blocked", async () => {
    const storageDir = makeTempDir("arcon-rt-auth-");
    const personaRoot = makeTempDir("arcon-rt-auth-repo-");
    const rt = createToolRuntime({ storageDir, personaRoot });

    // 1. No model-visible approve/apply tool.
    const modelIds = rt.listModelDefinitions().map((d) => d.id);
    expect(modelIds).not.toContain("persona.approve_proposal");
    expect(modelIds).not.toContain("persona.approve_rollback");
    expect(
      modelIds.some((id) => id.includes("approve") || id.includes("apply")),
    ).toBe(false);

    // 2. Forbidden tool ID is denied by the policy/executor for a model principal.
    const forbidden = await rt.executor.execute(
      executorOptions("persona.approve_proposal"),
    );
    expect(forbidden.status).not.toBe("success");
    expect(forbidden.provenance.policyDecision).toBe("deny");

    // 3. Model principal cannot self-approve an approval-requiring tool.
    // Register a synthetic approval-requiring tool on the runtime registry so
    // rt.executor resolves it, then attempt execution with model principal.
    rt.registry.register(
      {
        id: "test.approval_gate",
        name: "Test Approval Gate",
        description: "Synthetic approval-requiring tool for authorization testing.",
        version: "1.0.0",
        category: "mutating",
        riskLevel: "high",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        outputSchema: { type: "object", properties: {}, additionalProperties: false },
        requiredPermissions: [],
        requiresApproval: true,
        readOnly: false,
        availableToModel: true,
        timeoutMs: 5_000,
      },
      {
        execute: async () => ({ ok: true }),
      },
    );
    const selfApprove = await rt.executor.execute(
      executorOptions("test.approval_gate", {
        approvedCapabilities: ["test.approval_gate"],
      }),
    );
    // The executor overrides approvedCapabilities for model principals: model
    // cannot self-approve, so this must not succeed.
    expect(selfApprove.status).not.toBe("success");
    expect(selfApprove.error?.message).toMatch(/self-approve|approval/i);

    rt.shutdown();
  });

  it("Test M: duplicate approval is immutable — idempotent same-principal, conflicting approver rejected", () => {
    const storageDir = makeTempDir("arcon-rt-dup-");
    const personaRoot = makeTempDir("arcon-rt-dup-repo-");
    const rt = createToolRuntime({ storageDir, personaRoot });
    const snapshot = readPersonaSnapshot(personaRoot);
    const created = rt.changeService.createProposal(
      buildPersonalityProposal(snapshot, { reason: "Closure audit: immutable approval." }),
    );
    expect(created.ok).toBe(true);
    const proposalId = created.proposal!.proposalId;

    const first = rt.changeService.approveProposal(proposalId, { approver: "human_a" });
    expect(first.ok).toBe(true);
    // Same principal + identical decision is idempotent (returns existing, no overwrite).
    const idem = rt.changeService.approveProposal(proposalId, { approver: "human_a" });
    expect(idem.ok).toBe(true);
    expect(idem.approval!.approvalId).toBe(first.approval!.approvalId);
    // A different principal cannot replace the existing approval (deterministic conflict).
    const conflict = rt.changeService.approveProposal(proposalId, { approver: "human_b" });
    expect(conflict.ok).toBe(false);
    expect(conflict.error).toMatch(/conflicting approval/i);
    // Original approver/timestamp retained (no silent overwrite).
    expect(first.approval!.approvedBy).toBe("human_a");
    // Apply still succeeds with the original (unchanged) human approval.
    const applied = rt.changeService.applyProposal(proposalId);
    expect(applied.ok).toBe(true);
    rt.shutdown();
  });

  it("Test N: conflicting approver on a fresh proposal is rejected and survives restart immutably", () => {
    const storageDir = makeTempDir("arcon-rt-conflict-");
    const personaRoot = makeTempDir("arcon-rt-conflict-repo-");
    const rt = createToolRuntime({ storageDir, personaRoot });
    const snapshot = readPersonaSnapshot(personaRoot);
    const created = rt.changeService.createProposal(
      buildPersonalityProposal(snapshot, { reason: "Closure audit: immutable approval." }),
    );
    expect(created.ok).toBe(true);
    const proposalId = created.proposal!.proposalId;

    expect(rt.changeService.approveProposal(proposalId, { approver: "human_x" }).ok).toBe(true);
    const conflict = rt.changeService.approveProposal(proposalId, { approver: "human_y" });
    expect(conflict.ok).toBe(false);
    expect(conflict.error).toMatch(/conflicting approval/i);

    rt.shutdown();
    // Restart: the immutable approval (human_x) is recovered; conflict still rejected.
    const rt2 = createToolRuntime({ storageDir, personaRoot });
    const idem = rt2.changeService.approveProposal(proposalId, { approver: "human_x" });
    expect(idem.ok).toBe(true);
    expect(idem.approval!.approvedBy).toBe("human_x");
    const stillConflict = rt2.changeService.approveProposal(proposalId, { approver: "human_y" });
    expect(stillConflict.ok).toBe(false);
    rt2.shutdown();
  });
});


