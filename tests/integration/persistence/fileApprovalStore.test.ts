// Tests for FileApprovalStore - durable append-only approval store.

import { describe, expect, it, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { FileApprovalStore } from "../../../src/tools/approval.js";
import type { ApprovalRecord, CreateApprovalInput, ApprovalStatus } from "../../../src/tools/approval.js";

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "arcon-approval-test-"));
}

function removeDir(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore
  }
}

function makeApproval(overrides: Partial<ApprovalRecord> = {}): ApprovalRecord {
  return {
    approvalId: "appr_1",
    targetId: "target_1",
    operation: "persona.apply_change",
    expectedVersion: 1,
    approvedBy: "user_1",
    approvalKind: "human",
    grantedAt: Date.now(),
    expiresAt: null,
    status: "pending",
    note: null,
    ...overrides,
  } as ApprovalRecord;
}

describe("FileApprovalStore", () => {
  let dir: string;

  afterEach(() => {
    if (dir) removeDir(dir);
  });

  it("saves and loads an approval record", () => {
    dir = makeTempDir();
    const store = new FileApprovalStore({ logDir: dir });
    const approval = makeApproval();

    store.save(approval);
    const loaded = store.load(approval.approvalId);

    expect(loaded).not.toBeNull();
    expect(loaded?.approvalId).toBe(approval.approvalId);
    expect(loaded?.operation).toBe(approval.operation);
  });

  it("returns null for unknown approval ID", () => {
    dir = makeTempDir();
    const store = new FileApprovalStore({ logDir: dir });

    expect(store.load("nonexistent")).toBeNull();
  });

  it("lists pending approvals", () => {
    dir = makeTempDir();
    const store = new FileApprovalStore({ logDir: dir });

    store.save(makeApproval({ approvalId: "appr_1", status: "pending" }));
    store.save(makeApproval({ approvalId: "appr_2", status: "granted" }));
    store.save(makeApproval({ approvalId: "appr_3", status: "pending" }));

    const pending = store.listPending();
    expect(pending).toHaveLength(2);
    expect(pending.map((a) => a.approvalId).sort()).toEqual(["appr_1", "appr_3"]);
  });

  it("revokes a pending approval", () => {
    dir = makeTempDir();
    const store = new FileApprovalStore({ logDir: dir });

    const approval = makeApproval({ approvalId: "appr_1", status: "pending" });
    store.save(approval);

    const revoked = store.revoke("appr_1");
    expect(revoked).toBe(true);

    const loaded = store.load("appr_1");
    expect(loaded?.status).toBe("revoked");
  });

  it("returns false when revoking unknown approval", () => {
    dir = makeTempDir();
    const store = new FileApprovalStore({ logDir: dir });

    expect(store.revoke("nonexistent")).toBe(false);
  });

  it("survives store recreation (file-based persistence)", () => {
    dir = makeTempDir();
    const approval = makeApproval({ approvalId: "appr_1" });

    {
      const store = new FileApprovalStore({ logDir: dir });
      store.save(approval);
    }

    {
      const store = new FileApprovalStore({ logDir: dir });
      const loaded = store.load("appr_1");
      expect(loaded).not.toBeNull();
      expect(loaded?.approvalId).toBe("appr_1");
    }
  });

  it("handles empty directory gracefully", () => {
    dir = makeTempDir();
    const store = new FileApprovalStore({ logDir: dir });

    expect(store.load("anything")).toBeNull();
    expect(store.listPending()).toEqual([]);
    expect(store.revoke("anything")).toBe(false);
  });

  it("uses custom file name", () => {
    dir = makeTempDir();
    const store = new FileApprovalStore({ logDir: dir, fileName: "custom_approvals.jsonl" });
    const approval = makeApproval({ approvalId: "appr_1" });

    store.save(approval);
    expect(store.load("appr_1")).not.toBeNull();

    // Verify the custom file exists
    expect(fs.existsSync(path.join(dir, "custom_approvals.jsonl"))).toBe(true);
  });
});


