// Tool Execution Engine tests.
//
// Covers registry, policy, approval, audit, executor pipeline, and the
// persona tool provider integration.

import { describe, expect, it, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  ToolRegistry,
} from "../../../src/tools/registry.js";
import {
  PolicyEngine,
} from "../../../src/tools/policy.js";
import {
  ApprovalService,
  MemoryApprovalStore,
} from "../../../src/tools/approval.js";
import {
  AuditLogger,
} from "../../../src/tools/audit.js";
import {
  ToolExecutor,
  type ExecuteOptions,
} from "../../../src/tools/executor.js";
import {
  createPersonaToolProvider,
} from "../../../src/tools/providers/persona/index.js";
import { PersonaRepository } from "../../../src/persona/repository.js";
import { PersonaRetrievalService } from "../../../src/persona/retrieval.js";
import { FileProposalStore } from "../../../src/persona/proposalStore.js";

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "arcon-tools-test-"));
}

function removeDir(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore
  }
}

function baseRequest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    toolCallId: "call_1",
    toolName: "test.tool",
    arguments: {},
    conversationId: "conv_1",
    turnId: "turn_1",
    timestamp: Date.now(),
    ...overrides,
  };
}

function basePrincipal(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: "user_1", type: "human" as const, ...overrides };
}

function baseExecuteOptions(overrides: Record<string, unknown> = {}): ExecuteOptions {
  return {
    request: baseRequest() as any,
    principal: basePrincipal() as any,
    permissions: [],
    approvedCapabilities: [],
    sessionId: "sess_1",
    correlationId: "corr_1",
    ...overrides,
  } as ExecuteOptions;
}

describe("ToolRegistry", () => {
  it("registers, retrieves, and lists tool definitions", () => {
    const registry = new ToolRegistry();
    const definition = {
      id: "test.echo",
      name: "Echo",
      description: "Echoes input.",
      version: "1.0.0",
      category: "read" as const,
      riskLevel: "low" as const,
      inputSchema: { type: "object", additionalProperties: false },
      outputSchema: { type: "object", additionalProperties: false },
      requiredPermissions: [],
      requiresApproval: false,
      readOnly: true,
      availableToModel: true,
      timeoutMs: 1000,
    };
    registry.register(definition, {
      execute: async (args) => ({ echo: args }),
    });
    expect(registry.has("test.echo")).toBe(true);
    const tool = registry.get("test.echo");
    expect(tool?.definition.id).toBe("test.echo");
    const defs = registry.listDefinitions();
    expect(defs.length).toBe(1);
    expect(defs[0].id).toBe("test.echo");
  });

  it("unregisters a tool", () => {
    const registry = new ToolRegistry();
    registry.register({
      id: "test.temp",
      name: "Temp",
      description: "x",
      version: "1.0.0",
      category: "read",
      riskLevel: "low",
      inputSchema: { type: "object", additionalProperties: false },
      outputSchema: { type: "object", additionalProperties: false },
      requiredPermissions: [],
      requiresApproval: false,
      readOnly: true,
      availableToModel: true,
      timeoutMs: 1000,
    }, { execute: async () => null });
    expect(registry.unregister("test.temp")).toBe(true);
    expect(registry.has("test.temp")).toBe(false);
    expect(registry.size()).toBe(0);
  });
});

describe("PolicyEngine", () => {
  it("allows read tools without permissions", () => {
    const policy = new PolicyEngine();
    const def = {
      id: "test.read",
      name: "Read",
      description: "x",
      version: "1.0.0",
      category: "read" as const,
      riskLevel: "low" as const,
      inputSchema: { type: "object", additionalProperties: false },
      outputSchema: { type: "object", additionalProperties: false },
      requiredPermissions: [],
      requiresApproval: false,
      readOnly: true,
      availableToModel: true,
      timeoutMs: 1000,
    };
    const ctx = {
      request: baseRequest() as any,
      principal: { id: "user_1", type: "human" as const },
      permissions: [],
      approvedCapabilities: [],
      sessionId: "sess_1",
      correlationId: "corr_1",
      cancellationSignal: new AbortController().signal,
      deadline: null,
      auditMetadata: { recordedAt: 0, recordedBy: "test", provenance: "test" },
    } as any;
    const result = policy.evaluate(baseRequest() as any, ctx, def);
    expect(result.decision).toBe("allow");
  });

  it("denies forbidden model-callable tools", () => {
    const policy = new PolicyEngine();
    const def = {
      id: "persona.approve_proposal",
      name: "Approve Proposal",
      description: "x",
      version: "1.0.0",
      category: "privileged" as const,
      riskLevel: "critical" as const,
      inputSchema: { type: "object", additionalProperties: false },
      outputSchema: { type: "object", additionalProperties: false },
      requiredPermissions: [],
      requiresApproval: false,
      readOnly: false,
      availableToModel: false,
      timeoutMs: 1000,
    };
    const ctx = {
      request: baseRequest({ toolName: "persona.approve_proposal" }) as any,
      principal: { id: "user_1", type: "human" as const },
      permissions: [],
      approvedCapabilities: [],
      sessionId: "sess_1",
      correlationId: "corr_1",
      cancellationSignal: new AbortController().signal,
      deadline: null,
      auditMetadata: { recordedAt: 0, recordedBy: "test", provenance: "test" },
    } as any;
    const result = policy.evaluate(baseRequest({ toolName: "persona.approve_proposal" }) as any, ctx, def);
    expect(result.decision).toBe("deny");
  });

  it("requires approval for proposal tools", () => {
    const policy = new PolicyEngine();
    const def = {
      id: "persona.propose_personality_change",
      name: "Propose",
      description: "x",
      version: "1.0.0",
      category: "proposal" as const,
      riskLevel: "medium" as const,
      inputSchema: { type: "object", additionalProperties: false },
      outputSchema: { type: "object", additionalProperties: false },
      requiredPermissions: [],
      requiresApproval: true,
      readOnly: false,
      availableToModel: true,
      timeoutMs: 1000,
    };
    const ctx = {
      request: baseRequest() as any,
      principal: { id: "user_1", type: "human" as const },
      permissions: [],
      approvedCapabilities: [],
      sessionId: "sess_1",
      correlationId: "corr_1",
      cancellationSignal: new AbortController().signal,
      deadline: null,
      auditMetadata: { recordedAt: 0, recordedBy: "test", provenance: "test" },
    } as any;
    const result = policy.evaluate(baseRequest() as any, ctx, def);
    expect(result.decision).toBe("require_approval");
  });
});

describe("ApprovalService", () => {
  it("creates and validates an approval", () => {
    const store = new MemoryApprovalStore();
    const service = new ApprovalService(store);
    const now = Date.now();
    const result = service.createApproval({
      targetId: "prop_1",
      operation: "persona.apply_change",
      expectedVersion: 0,
      approvedBy: "user_1",
      expiresAt: now + 10000,
    });
    expect(result.ok).toBe(true);
    expect(result.approval).toBeDefined();
    const validation = service.validateApproval(result.approval!.approvalId, "persona.apply_change", 0);
    expect(validation.ok).toBe(true);
  });

  it("rejects expired approval", () => {
    const store = new MemoryApprovalStore();
    const service = new ApprovalService(store);
    // createApproval rejects expiresAt in the past relative to grantedAt
    const result = service.createApproval({
      targetId: "prop_1",
      operation: "persona.apply_change",
      expectedVersion: 0,
      approvedBy: "user_1",
      expiresAt: Date.now() - 10000,
    });
    expect(result.ok).toBe(false);
    expect(result.error).toContain("expiresAt");
  });
});

describe("AuditLogger", () => {
  let dir: string;
  afterEach(() => {
    if (dir) removeDir(dir);
  });

  it("appends and reads audit entries", () => {
    dir = makeTempDir();
    const logger = new AuditLogger({ logDir: dir });
    logger.log(
      {
        toolCallId: "call_1",
        executionId: "exec_1",
        toolId: "test.echo",
        toolName: "Echo",
        status: "success",
        startTime: 1000,
        endTime: 1100,
        durationMs: 100,
        output: { ok: true },
        error: null,
        provenance: {
          toolId: "test.echo",
          toolVersion: "1.0.0",
          category: "read",
          riskLevel: "low",
          validationOutcome: "passed",
          policyDecision: "allow",
          approvalReference: null,
        },
        approvalReference: null,
      },
      {
        request: baseRequest() as any,
        principal: basePrincipal() as any,
        permissions: [],
        approvedCapabilities: [],
        sessionId: "sess_1",
        correlationId: "corr_1",
        cancellationSignal: new AbortController().signal,
        deadline: null,
        auditMetadata: { recordedAt: 1000, recordedBy: "user_1", provenance: "test" },
      } as any,
      baseRequest() as any,
    );
    const entries = logger.readEntries();
    expect(entries.length).toBe(1);
    expect(entries[0]!.toolCallId).toBe("call_1");
  });
});

describe("ToolExecutor", () => {
  let dir: string;
  afterEach(() => {
    if (dir) removeDir(dir);
  });

  function makeExecutor(overrides: Record<string, unknown> = {}): {
    registry: ToolRegistry;
    policy: PolicyEngine;
    approval: ApprovalService;
    audit: AuditLogger;
    executor: ToolExecutor;
  } {
    const registry = new ToolRegistry();
    const policy = new PolicyEngine();
    const store = new MemoryApprovalStore();
    const approval = new ApprovalService(store);
    const auditLogDir = (overrides.auditLogDir as string) ?? makeTempDir();
    dir = auditLogDir;
    const audit = new AuditLogger({ logDir: auditLogDir });
    const executor = new ToolExecutor({
      registry,
      policy,
      approval,
      audit,
      ...overrides,
    } as any);
    return { registry, policy, approval, audit, executor };
  }

  it("executes a simple tool successfully", async () => {
    const { registry, executor } = makeExecutor();
    registry.register({
      id: "test.echo",
      name: "Echo",
      description: "x",
      version: "1.0.0",
      category: "read",
      riskLevel: "low",
      inputSchema: { type: "object", properties: { text: { type: "string" } }, additionalProperties: false },
      outputSchema: { type: "object", additionalProperties: false },
      requiredPermissions: [],
      requiresApproval: false,
      readOnly: true,
      availableToModel: true,
      timeoutMs: 1000,
    }, {
      execute: async (args) => ({ echo: args.text }),
    });

    const result = await executor.execute({
      request: baseRequest({ toolName: "test.echo", arguments: { text: "hi" } }) as any,
      principal: basePrincipal() as any,
      permissions: [],
      approvedCapabilities: [],
      sessionId: "sess_1",
      correlationId: "corr_1",
    } as ExecuteOptions);
    expect(result.status).toBe("success");
    expect(result.output).toEqual({ echo: "hi" });
  });

  it("rejects unknown tools", async () => {
    const { registry, executor } = makeExecutor();
    const result = await executor.execute({
      request: baseRequest({ toolName: "test.unknown" }) as any,
      principal: basePrincipal() as any,
      permissions: [],
      approvedCapabilities: [],
      sessionId: "sess_1",
      correlationId: "corr_1",
    } as ExecuteOptions);
    expect(result.status).toBe("unknown_tool");
    expect(result.error?.code).toBe("unknown_tool");
  });

  it("rejects missing required permissions", async () => {
    const { registry, executor } = makeExecutor();
    registry.register({
      id: "test.priv",
      name: "Priv",
      description: "x",
      version: "1.0.0",
      category: "mutating",
      riskLevel: "high",
      inputSchema: { type: "object", additionalProperties: false },
      outputSchema: { type: "object", additionalProperties: false },
      requiredPermissions: ["test:write"],
      requiresApproval: false,
      readOnly: false,
      availableToModel: true,
      timeoutMs: 1000,
    }, { execute: async () => null });
    const result = await executor.execute({
      request: baseRequest({ toolName: "test.priv" }) as any,
      principal: basePrincipal() as any,
      permissions: [],
      approvedCapabilities: [],
      sessionId: "sess_1",
      correlationId: "corr_1",
    } as ExecuteOptions);
    expect(result.status).toBe("permission_denied");
  });

  it("requires approval for tools that need it", async () => {
    const { registry, executor } = makeExecutor();
    registry.register({
      id: "test.proposal",
      name: "Proposal",
      description: "x",
      version: "1.0.0",
      category: "proposal",
      riskLevel: "medium",
      inputSchema: { type: "object", additionalProperties: false },
      outputSchema: { type: "object", additionalProperties: false },
      requiredPermissions: [],
      requiresApproval: true,
      readOnly: false,
      availableToModel: true,
      timeoutMs: 1000,
    }, { execute: async () => null });
    const result = await executor.execute({
      request: baseRequest({ toolName: "test.proposal" }) as any,
      principal: basePrincipal({ type: "human" as const }) as any,
      permissions: ["persona:propose"],
      approvedCapabilities: [],
      sessionId: "sess_1",
      correlationId: "corr_1",
    } as ExecuteOptions);
    expect(result.status).toBe("approval_required");
  });

  it("executes when approval capability is granted", async () => {
    const { registry, executor } = makeExecutor();
    registry.register({
      id: "test.approved",
      name: "Approved",
      description: "x",
      version: "1.0.0",
      category: "proposal",
      riskLevel: "medium",
      inputSchema: { type: "object", additionalProperties: false },
      outputSchema: { type: "object", additionalProperties: false },
      requiredPermissions: [],
      requiresApproval: true,
      readOnly: false,
      availableToModel: true,
      timeoutMs: 1000,
    }, { execute: async () => ({ ok: true }) });
    const result = await executor.execute({
      request: baseRequest({ toolName: "test.approved" }) as any,
      principal: basePrincipal({ type: "human" as const }) as any,
      permissions: ["persona:propose"],
      approvedCapabilities: ["test.approved"],
      sessionId: "sess_1",
      correlationId: "corr_1",
    } as ExecuteOptions);
    expect(result.status).toBe("success");
    expect(result.output).toEqual({ ok: true });
  });

  it("detects duplicate calls", async () => {
    const { registry, executor } = makeExecutor();
    let resolved = false;
    registry.register({
      id: "test.slow",
      name: "Slow",
      description: "x",
      version: "1.0.0",
      category: "read",
      riskLevel: "low",
      inputSchema: { type: "object", additionalProperties: false },
      outputSchema: { type: "object", additionalProperties: false },
      requiredPermissions: [],
      requiresApproval: false,
      readOnly: true,
      availableToModel: true,
      timeoutMs: 5000,
    }, {
      execute: async () => {
        await new Promise((r) => setTimeout(r, 100));
        resolved = true;
        return { ok: true };
      },
    });
    const opts = {
      request: baseRequest({ toolName: "test.slow", toolCallId: "call_dup" }) as any,
      principal: basePrincipal() as any,
      permissions: [],
      approvedCapabilities: [],
      sessionId: "sess_1",
      correlationId: "corr_1",
    } as ExecuteOptions;
    const p1 = executor.execute(opts);
    const p2 = executor.execute(opts);
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.status).toBe("success");
    expect(r2.status).toBe("conflict");
  });
});

describe("ToolExecutor failure paths", () => {
  let dir: string;
  afterEach(() => {
    if (dir) removeDir(dir);
  });

  function makeFailureExecutor(overrides: Record<string, unknown> = {}): {
    registry: ToolRegistry;
    executor: ToolExecutor;
    audit: AuditLogger;
  } {
    const registry = new ToolRegistry();
    const policy = new PolicyEngine();
    const store = new MemoryApprovalStore();
    const approval = new ApprovalService(store);
    dir = (overrides.auditLogDir as string) ?? makeTempDir();
    const audit = new AuditLogger({ logDir: dir });
    const executor = new ToolExecutor({
      registry,
      policy,
      approval,
      audit,
      ...overrides,
    } as any);
    return { registry, executor, audit };
  }

  it("times out without false success (handler hangs past timeout)", async () => {
    const { registry, executor, audit } = makeFailureExecutor({ defaultTimeoutMs: 50 });
    registry.register({
      id: "test.hangs",
      name: "Hangs",
      description: "x",
      version: "1.0.0",
      category: "read",
      riskLevel: "low",
      inputSchema: { type: "object", additionalProperties: false },
      outputSchema: { type: "object", additionalProperties: false },
      requiredPermissions: [],
      requiresApproval: false,
      readOnly: true,
      availableToModel: true,
      timeoutMs: 50,
    }, {
      execute: async () => new Promise(() => { /* never resolves */ }),
    });

    const result = await executor.execute({
      request: baseRequest({ toolName: "test.hangs", toolCallId: "call_hangs" }) as any,
      principal: basePrincipal() as any,
      permissions: [],
      approvedCapabilities: [],
      sessionId: "sess_1",
      correlationId: "corr_1",
    } as ExecuteOptions);

    expect(result.status).toBe("timeout");
    expect(result.output).toBeNull();
    expect(result.error?.code).toBe("timeout");
    expect(result.error?.retryable).toBe(true);

    const entries = audit.readEntries();
    expect(entries.length).toBe(1);
    expect(entries[0]!.status).toBe("timeout");
    expect(entries[0]!.toolCallId).toBe("call_hangs");
  });

  it("rejects output that does not match the output schema", async () => {
    const { registry, executor } = makeFailureExecutor();
    registry.register({
      id: "test.badoutput",
      name: "BadOutput",
      description: "x",
      version: "1.0.0",
      category: "read",
      riskLevel: "low",
      inputSchema: { type: "object", additionalProperties: false },
      outputSchema: {
        type: "object",
        properties: { count: { type: "number" } },
        required: ["count"],
        additionalProperties: false,
      },
      requiredPermissions: [],
      requiresApproval: false,
      readOnly: true,
      availableToModel: true,
      timeoutMs: 1000,
    }, {
      execute: async () => ({ label: "no count here" }),
    });

    const result = await executor.execute({
      request: baseRequest({ toolName: "test.badoutput" }) as any,
      principal: basePrincipal() as any,
      permissions: [],
      approvedCapabilities: [],
      sessionId: "sess_1",
      correlationId: "corr_1",
    } as ExecuteOptions);

    expect(result.status).toBe("output_validation_failure");
    expect(result.output).toBeNull();
    expect(result.error?.code).toBe("output_validation_failure");
  });

  it("maps handler exceptions to execution_failure with no false success", async () => {
    const { registry, executor, audit } = makeFailureExecutor();
    registry.register({
      id: "test.throws",
      name: "Throws",
      description: "x",
      version: "1.0.0",
      category: "read",
      riskLevel: "low",
      inputSchema: { type: "object", additionalProperties: false },
      outputSchema: { type: "object", additionalProperties: false },
      requiredPermissions: [],
      requiresApproval: false,
      readOnly: true,
      availableToModel: true,
      timeoutMs: 1000,
    }, {
      execute: async () => { throw new Error("boom"); },
    });

    const result = await executor.execute({
      request: baseRequest({ toolName: "test.throws" }) as any,
      principal: basePrincipal() as any,
      permissions: [],
      approvedCapabilities: [],
      sessionId: "sess_1",
      correlationId: "corr_1",
    } as ExecuteOptions);

    expect(result.status).toBe("execution_failure");
    expect(result.output).toBeNull();
    expect(result.error?.code).toBe("execution_failure");
    expect(result.error?.message).toContain("boom");

    const entries = audit.readEntries();
    expect(entries.length).toBe(1);
    expect(entries[0]!.status).toBe("execution_failure");
    expect(entries[0]!.errorCode).toBe("execution_failure");
  });

  it("appends audit entries and keeps prior entries unchanged", async () => {
    const { registry, executor, audit } = makeFailureExecutor();
    registry.register({
      id: "test.echo",
      name: "Echo",
      description: "x",
      version: "1.0.0",
      category: "read",
      riskLevel: "low",
      inputSchema: { type: "object", properties: { text: { type: "string" } }, additionalProperties: false },
      outputSchema: { type: "object", additionalProperties: false },
      requiredPermissions: [],
      requiresApproval: false,
      readOnly: true,
      availableToModel: true,
      timeoutMs: 1000,
    }, {
      execute: async (args) => ({ echo: args.text }),
    });

    const opts = (toolCallId: string, text: string) => ({
      request: baseRequest({ toolName: "test.echo", toolCallId, arguments: { text } }) as any,
      principal: basePrincipal() as any,
      permissions: [],
      approvedCapabilities: [],
      sessionId: "sess_1",
      correlationId: "corr_1",
    } as ExecuteOptions);

    const r1 = await executor.execute(opts("call_a", "one"));
    const snapshot = audit.readEntries();
    expect(snapshot.length).toBe(1);
    expect(snapshot[0]!.toolCallId).toBe("call_a");

    const r2 = await executor.execute(opts("call_b", "two"));
    const r3 = await executor.execute(opts("call_c", "three"));
    const all = audit.readEntries();
    expect(all.length).toBe(3);
    expect(all[0]).toEqual(snapshot[0]); // prior entry unchanged
    expect(all.map((e) => e.toolCallId)).toEqual(["call_a", "call_b", "call_c"]);
    expect(r1.output).toEqual({ echo: "one" });
    expect(r2.output).toEqual({ echo: "two" });
    expect(r3.output).toEqual({ echo: "three" });
  });

  it("enforces maxCallsPerTurn without executing beyond the budget", async () => {
    const { registry, executor } = makeFailureExecutor({ maxCallsPerTurn: 2 });
    registry.register({
      id: "test.budget",
      name: "Budget",
      description: "x",
      version: "1.0.0",
      category: "read",
      riskLevel: "low",
      inputSchema: { type: "object", additionalProperties: false },
      outputSchema: { type: "object", additionalProperties: false },
      requiredPermissions: [],
      requiresApproval: false,
      readOnly: true,
      availableToModel: true,
      timeoutMs: 1000,
    }, {
      execute: async () => ({ ok: true }),
    });

    const opts = (toolCallId: string) => ({
      request: baseRequest({ toolName: "test.budget", toolCallId }) as any,
      principal: basePrincipal() as any,
      permissions: [],
      approvedCapabilities: [],
      sessionId: "sess_1",
      correlationId: "corr_1",
    } as ExecuteOptions);

    const r1 = await executor.execute(opts("call_b1"));
    const r2 = await executor.execute(opts("call_b2"));
    const r3 = await executor.execute(opts("call_b3"));

    expect(r1.status).toBe("success");
    expect(r2.status).toBe("success");
    expect(r3.status).toBe("conflict");
    expect(r3.error?.code).toBe("conflict");
    expect(r3.output).toBeNull();
  });
});

describe("PersonaToolProvider integration", () => {
  let dir: string;
  afterEach(() => {
    if (dir) removeDir(dir);
  });

  it("registers persona tools and executes read-only calls", async () => {
    dir = makeTempDir();
    const repo = new PersonaRepository({ root: dir });
    repo.initialize();
    const retrieval = new PersonaRetrievalService({ repository: repo });
    const proposalStore = new FileProposalStore(dir);
    const registry = new ToolRegistry();
    const policy = new PolicyEngine();
    const store = new MemoryApprovalStore();
    const approval = new ApprovalService(store);
    const audit = new AuditLogger({ logDir: dir });

    const provider = createPersonaToolProvider({
      registry,
      policy,
      approval,
      audit,
      repository: repo,
      retrieval,
      proposalStore,
    });

    const defs = provider.listDefinitions();
    expect(defs.length).toBeGreaterThan(0);
    expect(defs.some((d) => d.id === "persona.get_identity")).toBe(true);
    expect(defs.some((d) => d.id === "persona.get_character")).toBe(true);
    expect(defs.some((d) => d.id === "persona.search_characters")).toBe(true);

    const executor = new ToolExecutor({ registry, policy, approval, audit });

    const result = await executor.execute({
      request: baseRequest({ toolName: "persona.get_identity" }) as any,
      principal: basePrincipal() as any,
      permissions: [],
      approvedCapabilities: [],
      sessionId: "sess_1",
      correlationId: "corr_1",
    } as ExecuteOptions);
    expect(result.status).toBe("success");
    expect(result.output).toBeDefined();
    expect((result.output as any).found).toBe(true);
  });
});


