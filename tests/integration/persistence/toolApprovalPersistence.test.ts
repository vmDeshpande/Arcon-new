// Phase 3 — Durable ToolExecutor approval persistence, verified end-to-end
// through the production composition root (createToolRuntime) across restarts.
//
// The executor's durable approval path (approvalId) validates against the
// injected ApprovalService/FileApprovalStore and consumes the record, so a
// persisted approval authorizes exactly its bound operation+version and cannot
// be replayed or repurposed. The model principal cannot approve.

import { describe, expect, it, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createToolRuntime } from "../../../src/llm/toolRuntime.js";
import type { ToolDefinition, TrustedPrincipal } from "../../../src/tools/types.js";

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

function registerGateTool(rt: ReturnType<typeof createToolRuntime>, id: string): void {
  const definition: ToolDefinition = {
    id,
    name: id,
    description: `Synthetic approval-gated tool ${id} for Phase 3 testing.`,
    version: "1.0.0",
    category: "mutating",
    riskLevel: "high",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    outputSchema: { type: "object", properties: { result: { type: "string" } }, required: ["result"], additionalProperties: false },
    requiredPermissions: [],
    requiresApproval: true,
    readOnly: false,
    availableToModel: true,
    timeoutMs: 5_000,
  };
  rt.registry.register(definition, {
    execute: async () => ({ result: `executed:${id}` }),
  });
}

function humanPrincipal(id: string) {
  return { id, type: "human" as const, label: id };
}

function executorOptions(toolName: string, approvalId: string | undefined, principal: TrustedPrincipal, expectedVersion = 0) {
  return {
    request: {
      toolCallId: `call_${toolName}_${approvalId ?? "nocap"}`,
      providerRequestId: "",
      toolName,
      arguments: {},
      conversationId: "conv_q",
      turnId: "turn_q",
      timestamp: Date.now(),
      cognitiveContextRef: null,
      personaContextRef: null,
    },
    principal,
    permissions: [],
    approvedCapabilities: [] as string[],
    ...(approvalId !== undefined ? { approvalId, expectedVersion } : {}),
    sessionId: "sess_q",
    correlationId: "corr_q",
    auditMetadata: { recordedAt: Date.now(), recordedBy: principal.id, provenance: "phase3-test" },
  };
}

describe("Phase 3 — durable ToolExecutor approval persistence (production runtime)", () => {
  it("Test Q1: persisted approval survives restart, authorizes its bound operation, replay/different-operation rejected", async () => {
    const storageDir = makeTempDir("arcon-q1-storage-");
    const personaRoot = makeTempDir("arcon-q1-repo-");

    const rt1 = createToolRuntime({ storageDir, personaRoot });
    registerGateTool(rt1, "test.gate_action");
    registerGateTool(rt1, "test.other_tool");

    // Create a durable approval (persisted to FileApprovalStore under storageDir/approvals).
    const created = rt1.approval.createApproval({
      approvedBy: "human_1",
      operation: "test.gate_action",
      expectedVersion: 0,
      targetId: "test.gate_action",
    });
    expect(created.ok).toBe(true);
    const approvalId = created.approval!.approvalId;
    rt1.shutdown();

    // --- Restart: new runtime reconstructs the durable approval store ---
    const rt2 = createToolRuntime({ storageDir, personaRoot });
    registerGateTool(rt2, "test.gate_action");
    registerGateTool(rt2, "test.other_tool");

    // The approval record survived restart and is bound (operation+version).
    const check = rt2.approval.validateApproval(approvalId, "test.gate_action", 0);
    expect(check.ok).toBe(true);
    expect(check.approval).not.toBeNull();
    expect(check.approval!.operation).toBe("test.gate_action");
    expect(check.approval!.expectedVersion).toBe(0);

    // Binding: an approval for a DIFFERENT operation cannot authorize gate_action.
    const other = rt2.approval.createApproval({
      approvedBy: "human_1",
      operation: "test.other_tool",
      expectedVersion: 0,
      targetId: "test.other_tool",
    });
    expect(other.ok).toBe(true);
    const wrongOp = await rt2.executor.execute(
      executorOptions("test.gate_action", other.approval!.approvalId, humanPrincipal("human_1"), 0),
    );
    expect(wrongOp.status).not.toBe("success");
    expect(wrongOp.status).toBe("approval_rejected");

    // The correctly-bound durable approval authorizes execution after restart (and consumes it).
    const good = await rt2.executor.execute(
      executorOptions("test.gate_action", approvalId, humanPrincipal("human_1"), 0),
    );
    expect(good.status).toBe("success");
    expect(good.output).toEqual({ result: "executed:test.gate_action" });

    // Replay of the consumed approval cannot re-authorize.
    const replay = await rt2.executor.execute(
      executorOptions("test.gate_action", approvalId, humanPrincipal("human_1"), 0),
    );
    expect(replay.status).not.toBe("success");
    expect(replay.status).toBe("approval_rejected");

    rt2.shutdown();
  });

  it("Test Q2: model principal cannot use a durable approval to self-authorize", async () => {
    const storageDir = makeTempDir("arcon-q2-storage-");
    const personaRoot = makeTempDir("arcon-q2-repo-");
    const rt = createToolRuntime({ storageDir, personaRoot });
    registerGateTool(rt, "test.gate_action");

    const created = rt.approval.createApproval({
      approvedBy: "human_1",
      operation: "test.gate_action",
      expectedVersion: 0,
      targetId: "test.gate_action",
    });
    expect(created.ok).toBe(true);

    const modelPrincipal = { id: "model", type: "model" as const, label: "language model" };
    const result = await rt.executor.execute(
      executorOptions("test.gate_action", created.approval!.approvalId, modelPrincipal, 0),
    );
    expect(result.status).not.toBe("success");
    expect(result.status).toBe("approval_required");
    expect(result.error?.message).toMatch(/self-approve|cannot/i);

    rt.shutdown();
  });

  it("Test Q3: no model-visible persona tool requires tool-level approval (documented separately)", () => {
    const storageDir = makeTempDir("arcon-q3-storage-");
    const personaRoot = makeTempDir("arcon-q3-repo-");
    const rt = createToolRuntime({ storageDir, personaRoot });
    const modelTools = rt.listModelDefinitions();
    // Persona proposal tools are inert (requiresApproval false); read tools need none.
    for (const def of modelTools) {
      if (def.id.startsWith("persona.propose_")) {
        expect(def.requiresApproval).toBe(false);
      }
    }
    // No model-visible tool currently requires tool-level approval.
    const approvalGated = modelTools.filter((d) => d.requiresApproval);
    expect(approvalGated).toHaveLength(0);
    rt.shutdown();
  });
});


