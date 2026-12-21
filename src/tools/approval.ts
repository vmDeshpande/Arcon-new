// Human approval abstraction.
//
// Manages trusted approvals for tool operations that require them. The
// language model cannot create, approve, or consume approvals. Approvals are
// created and resolved through a trusted application boundary (CLI/UI).

import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type ApprovalStatus = "pending" | "granted" | "rejected" | "expired" | "revoked";

export interface ApprovalRecord {
  /** Stable approval reference. */
  approvalId: string;
  /** The pending proposal or operation this approval covers. */
  targetId: string;
  /** The exact operation kind (e.g. "persona.apply_change"). */
  operation: string;
  /** The expected target record version at approval time. */
  expectedVersion: number;
  /** Trusted approving principal. */
  approvedBy: string;
  /** Approval type: always "human" for this milestone. */
  approvalKind: "human";
  /** Grant timestamp (epoch ms). */
  grantedAt: number;
  /** Optional expiry (epoch ms). Null means no expiry. */
  expiresAt: number | null;
  status: ApprovalStatus;
  note: string | null;
}

export interface CreateApprovalInput {
  targetId: string;
  operation: string;
  expectedVersion: number;
  approvedBy: string;
  approvalId?: string;
  expiresAt?: number | null;
  note?: string | null;
}

export interface ValidateApprovalResult {
  ok: boolean;
  approval: ApprovalRecord | null;
  status: ApprovalStatus;
  error: string | null;
}

export interface ApprovalStore {
  /** Persist a new approval record. */
  save(approval: ApprovalRecord): void;
  /** Load an approval by ID. */
  load(approvalId: string): ApprovalRecord | null;
  /** Load all pending approvals. */
  listPending(): ApprovalRecord[];
  /** Remove/revoke an approval. */
  revoke(approvalId: string): boolean;
}

/** In-memory approval store (default). A persistent store wraps this for
 * restart survival. */
export class MemoryApprovalStore implements ApprovalStore {
  private readonly approvals = new Map<string, ApprovalRecord>();

  save(approval: ApprovalRecord): void {
    this.approvals.set(approval.approvalId, approval);
  }

  load(approvalId: string): ApprovalRecord | null {
    return this.approvals.get(approvalId) ?? null;
  }

  listPending(): ApprovalRecord[] {
    return [...this.approvals.values()].filter((a) => a.status === "pending");
  }

  revoke(approvalId: string): boolean {
    const existing = this.approvals.get(approvalId);
    if (!existing) return false;
    existing.status = "revoked";
    this.approvals.set(approvalId, existing);
    return true;
  }
}

/** Application-facing approval service. Not model-callable. */
export class ApprovalService {
  private readonly store: ApprovalStore;
  private readonly now: () => number;

  constructor(store: ApprovalStore, options: { now?: () => number } = {}) {
    this.store = store;
    this.now = options.now ?? Date.now;
  }

  /** Create a trusted human approval for a specific operation. */
  createApproval(input: CreateApprovalInput): { ok: boolean; approval: ApprovalRecord | null; error: string | null } {
    if (!input.approvedBy || typeof input.approvedBy !== "string" || input.approvedBy.trim().length === 0) {
      return { ok: false, approval: null, error: "A trusted approving principal is required." };
    }
    if (!input.operation || typeof input.operation !== "string") {
      return { ok: false, approval: null, error: "An operation is required." };
    }
    if (typeof input.expectedVersion !== "number" || !Number.isInteger(input.expectedVersion) || input.expectedVersion < 0) {
      return { ok: false, approval: null, error: "expectedVersion must be a non-negative integer." };
    }
    const grantedAt = this.now();
    const expiresAt = input.expiresAt !== undefined && input.expiresAt !== null ? input.expiresAt : null;
    if (expiresAt !== null && (!Number.isFinite(expiresAt) || expiresAt < grantedAt)) {
      return { ok: false, approval: null, error: "expiresAt must be null or a finite timestamp after grantedAt." };
    }
    const approval: ApprovalRecord = {
      approvalId: input.approvalId ?? `appr_${crypto.randomUUID()}`,
      targetId: input.targetId,
      operation: input.operation,
      expectedVersion: input.expectedVersion,
      approvedBy: input.approvedBy.trim(),
      approvalKind: "human",
      grantedAt,
      expiresAt,
      status: "pending",
      note: input.note ?? null,
    };
    this.store.save(approval);
    return { ok: true, approval, error: null };
  }

  /** Validate an approval against the exact operation and expected version.
   * Revalidates immediately before execution. */
  validateApproval(
    approvalId: string,
    operation: string,
    expectedVersion: number,
  ): ValidateApprovalResult {
    const approval = this.store.load(approvalId);
    if (!approval) {
      return { ok: false, approval: null, status: "expired", error: `Approval not found: ${approvalId}.` };
    }
    if (approval.status !== "pending") {
      return { ok: false, approval, status: approval.status, error: `Approval ${approvalId} is ${approval.status}.` };
    }
    if (approval.operation !== operation) {
      return {
        ok: false,
        approval,
        status: "rejected",
        error: `Approval ${approvalId} is for operation "${approval.operation}", not "${operation}".`,
      };
    }
    if (approval.expectedVersion !== expectedVersion) {
      return {
        ok: false,
        approval,
        status: "rejected",
        error: `Approval ${approvalId} expects version ${approval.expectedVersion}, got ${expectedVersion}.`,
      };
    }
    const now = this.now();
    if (approval.expiresAt !== null && approval.expiresAt < now) {
      approval.status = "expired";
      this.store.save(approval);
      return { ok: false, approval, status: "expired", error: `Approval ${approvalId} has expired.` };
    }
    return { ok: true, approval, status: "pending", error: null };
  }

  /** Mark an approval as granted (consumed by a successful execution). */
  grant(approvalId: string): { ok: boolean; error: string | null } {
    const approval = this.store.load(approvalId);
    if (!approval) return { ok: false, error: `Approval not found: ${approvalId}.` };
    if (approval.status !== "pending") {
      return { ok: false, error: `Approval ${approvalId} is ${approval.status}.` };
    }
    approval.status = "granted";
    this.store.save(approval);
    return { ok: true, error: null };
  }

  /** Reject an approval. */
  reject(approvalId: string, reason: string): { ok: boolean; error: string | null } {
    const approval = this.store.load(approvalId);
    if (!approval) return { ok: false, error: `Approval not found: ${approvalId}.` };
    if (approval.status !== "pending") {
      return { ok: false, error: `Approval ${approvalId} is ${approval.status}.` };
    }
    approval.status = "rejected";
    this.store.save(approval);
    void reason; // recorded in audit by caller
    return { ok: true, error: null };
  }

  /** Revoke a pending approval. */
  revoke(approvalId: string): boolean {
    return this.store.revoke(approvalId);
  }

  /** List pending approvals. */
  listPending(): ApprovalRecord[] {
    return this.store.listPending();
  }

  /** The model cannot approve anything. Explicitly throws if called with a
   * model principal. */
  assertNotModel(principal: { type: string }): void {
    if (principal.type === "model") {
      throw new Error("The language model cannot create or validate approvals.");
    }
  }
}

/** Durable append-only approval store backed by a JSONL file. Survives
 * restarts. Not writable by the language model. */
export class FileApprovalStore implements ApprovalStore {
  private readonly logPath: string;

  constructor(options: { logDir: string; fileName?: string }) {
    mkdirSync(options.logDir, { recursive: true });
    this.logPath = join(options.logDir, options.fileName ?? "approvals.jsonl");
  }

  save(approval: ApprovalRecord): void {
    const line = JSON.stringify(approval) + "\n";
    appendFileSync(this.logPath, line, "utf8");
  }

  load(approvalId: string): ApprovalRecord | null {
    if (!existsSync(this.logPath)) return null;
    const content = readFileSync(this.logPath, "utf8");
    let latest: ApprovalRecord | null = null;
    for (const line of content.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const record = JSON.parse(line) as ApprovalRecord;
        if (record.approvalId === approvalId) latest = record;
      } catch {
        // Skip torn/corrupt lines.
      }
    }
    return latest;
  }

  listPending(): ApprovalRecord[] {
    const result: ApprovalRecord[] = [];
    if (!existsSync(this.logPath)) return result;
    const content = readFileSync(this.logPath, "utf8");
    for (const line of content.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const record = JSON.parse(line) as ApprovalRecord;
        if (record.status === "pending") result.push(record);
      } catch {
        // Skip torn/corrupt lines.
      }
    }
    return result;
  }

  revoke(approvalId: string): boolean {
    const existing = this.load(approvalId);
    if (!existing) return false;
    existing.status = "revoked";
    this.save(existing);
    return true;
  }
}

