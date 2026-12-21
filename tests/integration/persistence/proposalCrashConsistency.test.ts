// Phase 1 — Persona proposal state-transition persistence and crash consistency.
//
// Verifies that every status transition (applied / rejected_stale) is persisted
// to FileProposalStore, that a proposal is never reconstructed as pending when
// the change history already records an apply, and that recovery after
// simulated failures does not duplicate Persona mutation.
//
// All tests use isolated temporary directories; production persona data is never
// touched.

import { describe, expect, it, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createToolRuntime } from "../../../src/llm/toolRuntime.js";
import { PersonaRepository } from "../../../src/persona/repository.js";
import { PersonaChangeService } from "../../../src/persona/proposals.js";
import { FileProposalStore } from "../../../src/persona/proposalStore.js";
import type { ProposalStore } from "../../../src/persona/proposalStore.js";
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

interface Snapshot {
  tonePrevious: unknown;
  version: number;
}

function readSnapshot(personaRoot: string): Snapshot {
  const repo = new PersonaRepository({ root: personaRoot });
  repo.initialize();
  const loaded = repo.loadArconPersonality();
  if (!loaded.ok || !loaded.value) throw new Error("could not load arcon personality");
  const character = repo.loadCharacter("arcon");
  if (!character.ok || !character.value) throw new Error("could not load arcon character");
  return {
    tonePrevious: loaded.value.expressionProfile.tone,
    version: (character.value as { version: number }).version,
  };
}

function buildProposal(snapshot: Snapshot, overrides: Partial<CreateProposalInput> = {}): CreateProposalInput {
  const neutralTrait = {
    kind: "enum",
    value: "neutral",
    allowedValues: ["direct_and_warm", "direct", "warm", "playful", "neutral", "unknown"],
  };
  return {
    targetRecordId: "arcon",
    targetType: "character",
    operation: "update_character_field",
    targetField: "personality.expressionProfile.tone",
    previousValue: snapshot.tonePrevious,
    proposedValue: neutralTrait,
    reason: "LLM-2.2 crash consistency test.",
    supportingEvidenceRefs: [{ source: "character", sourceId: "arcon", retrievedAt: Date.now() }],
    relatedEventIds: [],
    confidence: 0.8,
    supportStatus: "speculative",
    expectedVersion: snapshot.version,
    modelGenerated: true,
    ...overrides,
  };
}

/** Wraps a FileProposalStore and can simulate a failure while persisting the
 * `applied` status, to exercise the crash window between Persona mutation and
 * proposal-status persistence. */
class FailingProposalStore implements ProposalStore {
  readonly inner: FileProposalStore;
  failAppliedSave: boolean;
  constructor(inner: FileProposalStore, failAppliedSave = false) {
    this.inner = inner;
    this.failAppliedSave = failAppliedSave;
  }
  saveProposal(proposal: Parameters<ProposalStore["saveProposal"]>[0]): void {
    if (this.failAppliedSave && proposal.status === "applied") {
      throw new Error("simulated persistence failure while writing applied status");
    }
    this.inner.saveProposal(proposal);
  }
  getProposal(id: string) {
    return this.inner.getProposal(id);
  }
  listProposals() {
    return this.inner.listProposals();
  }
  saveApproval(approval: Parameters<ProposalStore["saveApproval"]>[0]): void {
    this.inner.saveApproval(approval);
  }
  getApproval(id: string) {
    return this.inner.getApproval(id);
  }
  listApprovals() {
    return this.inner.listApprovals();
  }
}

function countApplies(personaRoot: string, proposalId: string): number {
  const repo = new PersonaRepository({ root: personaRoot });
  return repo
    .getChangeHistory()
    .entries.filter((e) => e.proposalId === proposalId && e.changeType === "apply").length;
}

describe("Phase 1 — proposal transition persistence and crash consistency", () => {
  it("Test P1: applied status transition is persisted across restart", () => {
    const storageDir = makeTempDir("arcon-p1-storage-");
    const personaRoot = makeTempDir("arcon-p1-repo-");

    const rt1 = createToolRuntime({ storageDir, personaRoot });
    const snap = readSnapshot(personaRoot);
    const created = rt1.changeService.createProposal(buildProposal(snap));
    expect(created.ok).toBe(true);
    const id = created.proposal!.proposalId;
    rt1.changeService.approveProposal(id, { approver: "human_a" });
    expect(rt1.changeService.applyProposal(id).ok).toBe(true);
    rt1.shutdown();

    const rt2 = createToolRuntime({ storageDir, personaRoot });
    const recovered = rt2.changeService.listProposals();
    expect(recovered).toHaveLength(1);
    expect(recovered[0]!.status).toBe("applied");
    expect(countApplies(personaRoot, id)).toBe(1);
    rt2.shutdown();
  });

  it("Test P2: recovery after failure persisting applied status — no duplicate mutation", () => {
    const storageDir = makeTempDir("arcon-p2-storage-");
    const personaRoot = makeTempDir("arcon-p2-repo-");

    const repo = new PersonaRepository({ root: personaRoot });
    repo.initialize();
    const store = new FailingProposalStore(
      new FileProposalStore(personaRoot),
      true, // fail on applied-status save
    );
    const service = new PersonaChangeService(repo, { store });

    const snap = readSnapshot(personaRoot);
    const created = service.createProposal(buildProposal(snap));
    expect(created.ok).toBe(true);
    const id = created.proposal!.proposalId;
    service.approveProposal(id, { approver: "human_crash" });

    // Apply mutates Persona + writes change history, then fails to persist status.
    expect(() => service.applyProposal(id)).toThrow(/persistence failure/);

    // Recover with a fresh service/repository (simulating restart): the
    // constructor reconciles pending -> applied via change-history evidence.
    const repo2 = new PersonaRepository({ root: personaRoot });
    repo2.initialize();
    const service2 = new PersonaChangeService(repo2, { store: new FileProposalStore(personaRoot) });
    const recovered = service2.listProposals();
    expect(recovered).toHaveLength(1);
    expect(recovered[0]!.status).toBe("applied");
    // No duplicate mutation: exactly one apply for this proposal.
    expect(countApplies(personaRoot, id)).toBe(1);
    // The change is actually present in the record.
    const afterRepo = new PersonaRepository({ root: personaRoot });
    afterRepo.initialize();
    const after = afterRepo.loadArconPersonality();
    if (!after.ok || !after.value) throw new Error("could not load after apply");
    expect(after.value.expressionProfile.tone.kind).toBe("enum");
    expect((after.value.expressionProfile.tone as { value: string }).value).toBe("neutral");

    // Duplicate apply is rejected (history guard), not re-executed.
    const dup = service2.applyProposal(id);
    expect(dup.ok).toBe(false);
    expect(countApplies(personaRoot, id)).toBe(1);
  });

  it("Test P3: crash after mutation but before status persist recovers to applied via reconciliation, not pending", () => {
    const storageDir = makeTempDir("arcon-p3-storage-");
    const personaRoot = makeTempDir("arcon-p3-repo-");

    const rt1 = createToolRuntime({ storageDir, personaRoot });
    const snap = readSnapshot(personaRoot);
    const created = rt1.changeService.createProposal(buildProposal(snap));
    expect(created.ok).toBe(true);
    const id = created.proposal!.proposalId;
    rt1.changeService.approveProposal(id, { approver: "human_b" });
    expect(rt1.changeService.applyProposal(id).ok).toBe(true);
    rt1.shutdown();

    // Simulate the crash window: revert the persisted proposal status to
    // pending while the change history still holds the apply.
    const store = new FileProposalStore(personaRoot);
    const pendingSnapshot = { ...store.getProposal(id)!, status: "pending_human_approval" as const };
    store.saveProposal(pendingSnapshot);

    // Restart: constructor reconciliation must not leave it pending.
    const rt2 = createToolRuntime({ storageDir, personaRoot });
    const recovered = rt2.changeService.listProposals();
    expect(recovered[0]!.status).toBe("applied");
    expect(countApplies(personaRoot, id)).toBe(1);
    rt2.shutdown();
  });

  it("Test P4: rejected_stale transition persists and is not reverted on restart", () => {
    const storageDir = makeTempDir("arcon-p4-storage-");
    const personaRoot = makeTempDir("arcon-p4-repo-");

    const rt = createToolRuntime({ storageDir, personaRoot });
    const snap = readSnapshot(personaRoot);
    const created = rt.changeService.createProposal(buildProposal(snap, { reason: "stale persistence" }));
    expect(created.ok).toBe(true);
    const id = created.proposal!.proposalId;
    rt.changeService.approveProposal(id, { approver: "human_c" });

    // Advance the underlying record so the proposal is stale at apply time.
    const repo = new PersonaRepository({ root: personaRoot });
    repo.initialize();
    const current = repo.loadCharacter("arcon");
    if (!current.ok || !current.value) throw new Error("could not load character");
    // Apply an unrelated change that bumps the version and changes the tone,
    // invalidating this proposal's previousValue/version.
    const bump = repo.updateCharacterField({
      changeId: `chg_unrelated_${Date.now()}`,
      proposalId: "unrelated",
      recordType: "character",
      recordId: "arcon",
      operation: "update_character_field",
      field: "personality.expressionProfile.tone",
      expectedVersion: snap.version,
      previousValue: snap.tonePrevious,
      proposedValue: {
        kind: "enum",
        value: "playful",
        allowedValues: ["direct_and_warm", "direct", "warm", "playful", "neutral", "unknown"],
      },
      reason: "unrelated bump to invalidate stale proposal",
      supportingEvidenceRefs: [],
      relatedEventIds: [],
      approver: "system_test",
      approvalId: "appr_unrelated",
      changedAt: Date.now(),
      rollbackOfChangeId: null,
    });
    expect(bump.ok).toBe(true);

    const result = rt.changeService.applyProposal(id);
    expect(result.ok).toBe(false);
    expect(result.proposal?.status).toBe("rejected_stale");
    rt.shutdown();

    // Restart: rejected_stale persists (terminal, not reverted to pending).
    const rt2 = createToolRuntime({ storageDir, personaRoot });
    const recovered = rt2.changeService.listProposals().find((p) => p.proposalId === id);
    expect(recovered?.status).toBe("rejected_stale");
    // Still exactly one apply (the unrelated one), none for this proposal.
    expect(countApplies(personaRoot, id)).toBe(0);
    rt2.shutdown();
  });
});


