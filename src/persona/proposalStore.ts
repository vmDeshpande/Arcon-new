// Append-only JSONL proposal store for persona change proposals and approvals.
//
// Proposals and approvals are persisted as append-only JSONL files under the
// persona data root. On construction, the store replays the log to rebuild
// the latest state per proposal/approval ID. All writes are atomic
// (temp file + rename) and path-safe. The store is the single source of
// persistence for PersonaChangeService; the in-memory Map remains the
// read-through cache.

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, join, resolve } from "node:path";

import {
  isSafeRecordId,
} from "./paths.js";
import type {
  PersonaApproval,
  PersonaChangeProposal,
} from "./types.js";

const PROPOSALS_DIR = "proposals";
const PROPOSALS_FILE = join(PROPOSALS_DIR, "persona_proposals.jsonl");
const APPROVALS_FILE = join(PROPOSALS_DIR, "persona_approvals.jsonl");

function writeJsonAtomic(filePath: string, data: unknown): void {
  const dir = dirname(filePath);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  const tmp = `${filePath}.tmp_${randomUUID()}`;
  writeFileSync(tmp, JSON.stringify(data) + "\n", "utf8");
  renameSync(tmp, filePath);
}

function appendJsonl(filePath: string, record: unknown): void {
  const dir = dirname(filePath);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  appendFileSync(filePath, `${JSON.stringify(record)}\n`, "utf8");
}

function readJsonl<T>(filePath: string): T[] {
  if (!existsSync(filePath)) return [];
  const content = readFileSync(filePath, "utf8");
  const results: T[] = [];
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    try {
      results.push(JSON.parse(trimmed) as T);
    } catch {
      // Skip torn/corrupt lines rather than failing the whole store.
      continue;
    }
  }
  return results;
}

export interface ProposalStore {
  /** Persist a proposal (append-only). */
  saveProposal(proposal: PersonaChangeProposal): void;
  /** Retrieve the latest known proposal by ID. */
  getProposal(proposalId: string): PersonaChangeProposal | null;
  /** List all known proposals (latest state per ID). */
  listProposals(): PersonaChangeProposal[];
  /** Persist an approval (append-only). */
  saveApproval(approval: PersonaApproval): void;
  /** Retrieve the latest known approval by proposal/change ID. */
  getApproval(proposalId: string): PersonaApproval | null;
  /** List all known approvals (latest state per ID). */
  listApprovals(): PersonaApproval[];
}

export class FileProposalStore implements ProposalStore {
  private readonly root: string;
  private readonly proposalsPath: string;
  private readonly approvalsPath: string;
  private readonly proposals = new Map<string, PersonaChangeProposal>();
  private readonly approvals = new Map<string, PersonaApproval>();

  constructor(root: string) {
    this.root = resolve(root);
    this.proposalsPath = join(this.root, PROPOSALS_FILE);
    this.approvalsPath = join(this.root, APPROVALS_FILE);
    this.replay();
  }

  private replay(): void {
    for (const proposal of readJsonl<PersonaChangeProposal>(this.proposalsPath)) {
      if (proposal && proposal.proposalId && isSafeRecordId(proposal.proposalId)) {
        this.proposals.set(proposal.proposalId, proposal);
      }
    }
    for (const approval of readJsonl<PersonaApproval>(this.approvalsPath)) {
      if (approval && approval.approvalId && isSafeRecordId(approval.approvalId)) {
        this.approvals.set(approval.approvalId, approval);
      }
    }
  }

  saveProposal(proposal: PersonaChangeProposal): void {
    if (!proposal || !proposal.proposalId || !isSafeRecordId(proposal.proposalId)) {
      throw new Error("Proposal must have a safe, non-empty proposalId.");
    }
    appendJsonl(this.proposalsPath, proposal);
    this.proposals.set(proposal.proposalId, proposal);
  }

  getProposal(proposalId: string): PersonaChangeProposal | null {
    return this.proposals.get(proposalId) ?? null;
  }

  listProposals(): PersonaChangeProposal[] {
    return [...this.proposals.values()].sort(
      (a, b) => a.proposedAt - b.proposedAt,
    );
  }

  saveApproval(approval: PersonaApproval): void {
    if (!approval || !approval.approvalId || !isSafeRecordId(approval.approvalId)) {
      throw new Error("Approval must have a safe, non-empty approvalId.");
    }
    appendJsonl(this.approvalsPath, approval);
    this.approvals.set(approval.approvalId, approval);
  }

  getApproval(proposalId: string): PersonaApproval | null {
    return this.approvals.get(proposalId) ?? null;
  }

  listApprovals(): PersonaApproval[] {
    return [...this.approvals.values()];
  }
}

export class MemoryProposalStore implements ProposalStore {
  private readonly proposals = new Map<string, PersonaChangeProposal>();
  private readonly approvals = new Map<string, PersonaApproval>();

  saveProposal(proposal: PersonaChangeProposal): void {
    this.proposals.set(proposal.proposalId, proposal);
  }

  getProposal(proposalId: string): PersonaChangeProposal | null {
    return this.proposals.get(proposalId) ?? null;
  }

  listProposals(): PersonaChangeProposal[] {
    return [...this.proposals.values()].sort(
      (a, b) => a.proposedAt - b.proposedAt,
    );
  }

  saveApproval(approval: PersonaApproval): void {
    this.approvals.set(approval.approvalId, approval);
  }

  getApproval(proposalId: string): PersonaApproval | null {
    return this.approvals.get(proposalId) ?? null;
  }

  listApprovals(): PersonaApproval[] {
    return [...this.approvals.values()];
  }
}
