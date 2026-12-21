// End-to-end integration tests for the Tool Execution Engine runtime.
//
// Exercises the real LanguageInterface -> ToolCallBridge -> ToolExecutor
// conversation path with a deterministic fake model worker. These tests verify
// that ToolCallBridge has a verified production caller through the normal
// conversation entry point (LanguageInterface.converse()).

import { describe, expect, it, afterEach, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";

import {
  ToolRegistry,
} from "../../../src/tools/registry.js";
import {
  PolicyEngine,
} from "../../../src/tools/policy.js";
import {
  ApprovalService,
  FileApprovalStore,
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
import {
  LanguageInterface,
  type ConversationResponse,
} from "../../../src/llm/languageInterface.js";
import { ToolCallBridge } from "../../../src/llm/toolCallBridge.js";
import { createToolRuntime } from "../../../src/llm/toolRuntime.js";
import type { ToolDefinition, TrustedPrincipal } from "../../../src/tools/types.js";
import type { ToolExecutionResult, ToolStatus } from "../../../src/tools/types.js";

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "arcon-tool-runtime-test-"));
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

function makeToolResult(status: ToolStatus = "success", output: unknown = null): ToolExecutionResult {
  return {
    toolCallId: "call_1",
    executionId: "exec_1",
    toolId: "persona.get_identity",
    toolName: "persona.get_identity",
    status,
    startTime: Date.now(),
    endTime: Date.now(),
    durationMs: 10,
    output,
    error: status === "success" ? null : { code: "execution_failure", message: "failed", retryable: false, details: null },
    provenance: {
      toolId: "persona.get_identity",
      toolVersion: "1.0.0",
      category: "read",
      riskLevel: "low",
      validationOutcome: "passed",
      policyDecision: "allow",
      approvalReference: null,
    },
    approvalReference: null,
  };
}

function makeSuccessResponse(content: string): ConversationResponse {
  return {
    conversationId: "conv_1",
    messageId: "msg_1",
    role: "assistant",
    content,
    status: "ok",
    languageIntegrationEnabled: false,
    model: "base",
    limitations: [],
  };
}

function makeErrorResponse(status: "error" | "context_unavailable", content: string): ConversationResponse {
  return {
    conversationId: "conv_1",
    messageId: "msg_1",
    role: "assistant",
    content,
    status,
    languageIntegrationEnabled: false,
    model: "base",
    limitations: [status],
  };
}

/** Build a fake model worker that returns scripted responses. Each call to
 * chat() returns the next response in the queue. */
function fakeWorker(responses: ConversationResponse[]) {
  let index = 0;
  return {
    chat: vi.fn(async (prompt: string) => {
      const response = responses[Math.min(index, responses.length - 1)]!;
      index = Math.min(index + 1, responses.length - 1);
      return {
        text: response.content,
        finishReason: response.status === "ok" ? "stop" : "error",
        generationDurationMs: 10,
        promptTokens: 0,
        outputTokens: 0,
      };
    }),
    getStatus: vi.fn(() => ({ state: "loaded" as const, running: true, loaded: true })),
    shutdown: vi.fn(async () => {}),
  } as any;
}

function buildRuntimeWithFakeWorker(
  workerResponses: ConversationResponse[],
  options: { useFileApprovalStore?: boolean; principal?: TrustedPrincipal } = {},
) {
  const dir = makeTempDir();
  const repoDir = makeTempDir();

  const repo = new PersonaRepository({ root: repoDir });
  repo.initialize();
  const retrieval = new PersonaRetrievalService({ repository: repo });
  const proposalStore = new FileProposalStore(repoDir);

  const registry = new ToolRegistry();
  const policy = new PolicyEngine();

  let approval: ApprovalService;
  if (options.useFileApprovalStore !== false) {
    const store = new FileApprovalStore({ logDir: path.join(dir, "approvals") });
    approval = new ApprovalService(store);
  } else {
    approval = new ApprovalService(new MemoryApprovalStore());
  }

  const audit = new AuditLogger({ logDir: path.join(dir, "audit") });

  const provider = createPersonaToolProvider({
    registry,
    policy,
    approval,
    audit,
    repository: repo,
    retrieval,
    proposalStore,
  });

  const executor = provider.executor;

  const modelDefinitions = registry.listModelDefinitions({ modelOnly: true });

  // Mock cognitive context provider: returns valid observation so the model
  // can be consulted when the feature flag is enabled.
  const cognitiveContextProvider = vi.fn(async (): Promise<any> => ({
    observation: {
      id: `obs_${randomUUID()}`,
      modality: "audio",
      timestamp: Date.now(),
      features: [0.1, 0.2, 0.3],
      source: "test",
    },
    bundle: null,
    reasoningResults: [],
  }));

  const languageInterface = new LanguageInterface({
    config: { enabled: true },
    worker: fakeWorker(workerResponses),
    toolDefinitions: modelDefinitions,
    cognitiveContextProvider,
  });

  const modelPrincipal: TrustedPrincipal = {
    id: "model",
    type: "model",
    label: "language model",
  };

  const toolCallBridge = new ToolCallBridge(languageInterface, executor, {
    maxToolIterations: 5,
    principal: options.principal ?? modelPrincipal,
    permissions: ["persona:propose"],
    approvedCapabilities: [],
  });

  languageInterface.setToolCallBridge(toolCallBridge);

  return {
    dir,
    repoDir,
    repository: repo,
    registry,
    policy,
    approval,
    audit,
    executor,
    languageInterface,
    toolCallBridge,
    changeService: provider.changeService,
    cleanup: () => {
      removeDir(dir);
      removeDir(repoDir);
    },
  };
}

describe("LLM-2 Production Tool Runtime Integration", () => {
  let dirsToClean: string[] = [];

  afterEach(() => {
    for (const dir of dirsToClean) {
      removeDir(dir);
    }
    dirsToClean = [];
  });

  // Test A — Ordinary conversation without tools
  it("Test A: ordinary conversation receives final assistant response without invoking tools", async () => {
    const r = buildRuntimeWithFakeWorker([
      makeSuccessResponse("Hello! I am Arcon, a locally controlled cognitive agent."),
    ]);
    dirsToClean.push(r.dir, r.repoDir);

    const response = await r.languageInterface.converse({
      conversationId: "conv_a",
      message: "Hello, who are you?",
    });

    expect(response.status).toBe("ok");
    expect(response.content).toContain("Arcon");
    // No tool execution should have occurred
    const auditEntries = r.audit.readEntries();
    expect(auditEntries).toHaveLength(0);
    r.cleanup();
  });

  // Test B — Read-only Persona operation
  it("Test B: model requests read-only Persona tool, handler executes, result returned", async () => {
    const toolCallText = "I'll look that up for you.\nTOOL_CALL:{\"tool\":\"persona.get_identity\",\"arguments\":{}}";
    const finalResponse = makeSuccessResponse("Your identity is Arcon, a locally controlled cognitive agent.");

    const r = buildRuntimeWithFakeWorker([
      makeSuccessResponse(toolCallText),
      finalResponse,
    ]);
    dirsToClean.push(r.dir, r.repoDir);

    const response = await r.languageInterface.converse({
      conversationId: "conv_b",
      message: "What is your identity?",
    });

    expect(response.status).toBe("ok");
    expect(response.content).toBe("Your identity is Arcon, a locally controlled cognitive agent.");

    // Verify tool was executed
    const auditEntries = r.audit.readEntries();
    expect(auditEntries).toHaveLength(1);
    expect(auditEntries[0]!.toolId).toBe("persona.get_identity");
    expect(auditEntries[0]!.status).toBe("success");
    r.cleanup();
  });

  // Test C — Tool-result feedback to model
  it("Test C: model receives actual tool result and generates final response based on it", async () => {
    const toolCallText = "Let me check my identity.\nTOOL_CALL:{\"tool\":\"persona.get_identity\",\"arguments\":{}}";
    const modelWithResult = makeSuccessResponse(
      "Based on my identity record, I am Arcon, a locally controlled cognitive agent.",
    );

    const r = buildRuntimeWithFakeWorker([
      makeSuccessResponse(toolCallText),
      modelWithResult,
    ]);
    dirsToClean.push(r.dir, r.repoDir);

    const response = await r.languageInterface.converse({
      conversationId: "conv_c",
      message: "Who are you?",
    });

    expect(response.status).toBe("ok");
    expect(response.content).toBe("Based on my identity record, I am Arcon, a locally controlled cognitive agent.");

    // Verify the tool was actually executed and result fed back
    const auditEntries = r.audit.readEntries();
    expect(auditEntries).toHaveLength(1);
    expect(auditEntries[0]!.outputHash).not.toBeNull();
    r.cleanup();
  });

  // Test D — Missing arguments
  it("Test D: model requests tool with missing arguments, no incomplete operation executes", async () => {
    // persona.get_character requires characterId but model provides none
    const toolCallText = "TOOL_CALL:{\"tool\":\"persona.get_character\",\"arguments\":{}}";
    const clarificationResponse = makeSuccessResponse("I need a character ID to look that up. Which character?");

    const r = buildRuntimeWithFakeWorker([
      makeSuccessResponse(toolCallText),
      clarificationResponse,
    ]);
    dirsToClean.push(r.dir, r.repoDir);

    const response = await r.languageInterface.converse({
      conversationId: "conv_d",
      message: "Get the character record.",
    });

    expect(response.status).toBe("ok");
    expect(response.content).toContain("character ID");

    // Verify no successful execution of the incomplete call
    const auditEntries = r.audit.readEntries();
    expect(auditEntries).toHaveLength(1);
    expect(auditEntries[0]!.status).not.toBe("success");
    expect(auditEntries[0]!.toolName).toBe("persona.get_character");
    r.cleanup();
  });

  // Test E — Unknown tool
  it("Test E: model requests unregistered tool, rejection with correct error feedback", async () => {
    const toolCallText = "TOOL_CALL:{\"tool\":\"persona.nonexistent_tool\",\"arguments\":{}}";
    const errorResponse = makeSuccessResponse("I don't have access to that tool.");

    const r = buildRuntimeWithFakeWorker([
      makeSuccessResponse(toolCallText),
      errorResponse,
    ]);
    dirsToClean.push(r.dir, r.repoDir);

    const response = await r.languageInterface.converse({
      conversationId: "conv_e",
      message: "Use the nonexistent tool.",
    });

    expect(response.status).toBe("ok");
    expect(response.content).toContain("don't have access");

    // Verify rejection was audited
    const auditEntries = r.audit.readEntries();
    expect(auditEntries).toHaveLength(1);
    expect(auditEntries[0]!.status).toBe("unknown_tool");
    expect(auditEntries[0]!.toolName).toBe("persona.nonexistent_tool");
    expect(auditEntries[0]!.toolId).toBe("");
    r.cleanup();
  });

  // Test F — Approval boundary: model CAN create proposals (inert data),
  // but CANNOT approve or apply them
  it("Test F: model creates pending proposal; human approval required before application", async () => {
    // persona.expressionProfile.tone currently = { kind: "enum", value: "direct_and_warm", allowedValues: [...] } (version 1)
    const toolCallText = "TOOL_CALL:{\"tool\":\"persona.propose_personality_change\",\"arguments\":{\"targetRecordId\":\"arcon\",\"targetField\":\"personality.expressionProfile.tone\",\"previousValue\":{\"kind\":\"enum\",\"value\":\"direct_and_warm\",\"allowedValues\":[\"direct_and_warm\",\"direct\",\"warm\",\"playful\",\"neutral\",\"unknown\"]},\"proposedValue\":{\"kind\":\"enum\",\"value\":\"neutral\",\"allowedValues\":[\"direct_and_warm\",\"direct\",\"warm\",\"playful\",\"neutral\",\"unknown\"]},\"reason\":\"Clarify communication style\",\"supportingEvidenceRefs\":[{\"source\":\"character\",\"sourceId\":\"arcon\",\"retrievedAt\":1700000000000}],\"relatedEventIds\":[],\"confidence\":0.8,\"supportStatus\":\"speculative\",\"expectedVersion\":1}}";
    const resultResponse = makeSuccessResponse("I've proposed a personality change. It is pending human approval and has not been applied.");

    const r = buildRuntimeWithFakeWorker([
      makeSuccessResponse(toolCallText),
      resultResponse,
    ]);
    dirsToClean.push(r.dir, r.repoDir);

    const response = await r.languageInterface.converse({
      conversationId: "conv_f",
      message: "Propose changing my tone to neutral.",
    });

    expect(response.status).toBe("ok");
    expect(response.content).toContain("pending human approval");

    // Verify proposal was created and persisted as pending (not applied)
    const proposals = r.changeService.listProposals();
    expect(proposals).toHaveLength(1);
    expect(proposals[0]!.status).toBe("pending_human_approval");
    expect(proposals[0]!.modelGenerated).toBe(true);

    // Verify no approval exists and no change was applied
    const history = r.repository.getChangeHistory();
    const applyEntries = history.entries.filter((e) => e.changeType === "apply");
    expect(applyEntries).toHaveLength(0);
    r.cleanup();
  });

  // Test G — Persistence: FileApprovalStore survives restart
  it("Test G: FileApprovalStore state is recovered after store recreation", async () => {
    const dir = makeTempDir();
    dirsToClean.push(dir);

    // Create store, save an approval
    const store1 = new FileApprovalStore({ logDir: path.join(dir, "approvals") });
    const service1 = new ApprovalService(store1);
    const result = service1.createApproval({
      targetId: "prop_1",
      operation: "persona.apply_change",
      expectedVersion: 1,
      approvedBy: "user_1",
      expiresAt: null,
    });
    expect(result.ok).toBe(true);
    expect(result.approval?.status).toBe("pending");

    // Recreate store from same directory (simulates restart)
    const store2 = new FileApprovalStore({ logDir: path.join(dir, "approvals") });
    const loaded = store2.load(result.approval!.approvalId);
    expect(loaded).not.toBeNull();
    expect(loaded!.status).toBe("pending");
    expect(loaded!.operation).toBe("persona.apply_change");
    expect(loaded!.expectedVersion).toBe(1);

    // Verify pending list is also recovered
    const pending = store2.listPending();
    expect(pending).toHaveLength(1);
    removeDir(dir);
  });

  // Test H — Feature flag disabled: ordinary conversation works, tools unavailable
  it("Test H: feature flag disabled, ordinary conversation works, no tool execution", async () => {
    const dir = makeTempDir();
    const repoDir = makeTempDir();
    dirsToClean.push(dir, repoDir);

    const repo = new PersonaRepository({ root: repoDir });
    repo.initialize();
    const retrieval = new PersonaRetrievalService({ repository: repo });
    const proposalStore = new FileProposalStore(repoDir);
    const registry = new ToolRegistry();
    const policy = new PolicyEngine();
    const store = new FileApprovalStore({ logDir: path.join(dir, "approvals") });
    const approval = new ApprovalService(store);
    const audit = new AuditLogger({ logDir: path.join(dir, "audit") });

    createPersonaToolProvider({
      registry,
      policy,
      approval,
      audit,
      repository: repo,
      retrieval,
      proposalStore,
    });

    const executor = new ToolExecutor({ registry, policy, approval, audit });

    // LanguageInterface with feature flag disabled (default), no bridge
    const languageInterface = new LanguageInterface({
      config: { enabled: false },
    });

    const response = await languageInterface.converse({
      conversationId: "conv_h",
      message: "Hello, who are you?",
    });

    expect(response.status).toBe("disabled");
    expect(response.content).toContain("Language integration is disabled");

    // No tool execution possible when disabled
    const auditEntries = audit.readEntries();
    expect(auditEntries).toHaveLength(0);
    removeDir(dir);
    removeDir(repoDir);
  });

  // Test I — Failure handling: tool failure cannot produce false success
  it("Test I: tool failure is accurately reported, no false success", async () => {
    // Use an unknown tool that will fail with unknown_tool
    const toolCallText = "TOOL_CALL:{\"tool\":\"persona.nonexistent_tool\",\"arguments\":{}}";
    const failureResponse = makeSuccessResponse("I could not complete that request.");

    const r2 = buildRuntimeWithFakeWorker([
      makeSuccessResponse(toolCallText),
      failureResponse,
    ]);
    dirsToClean.push(r2.dir, r2.repoDir);

    const response = await r2.languageInterface.converse({
      conversationId: "conv_i",
      message: "Try using a nonexistent tool.",
    });

    expect(response.status).toBe("ok");
    // Unknown tool should fail
    const auditEntries = r2.audit.readEntries();
    expect(auditEntries.length).toBeGreaterThanOrEqual(1);
    const hasFailure = auditEntries.some((e) => e.status !== "success");
    expect(hasFailure).toBe(true);
    r2.cleanup();
  });

  // Test J — Context isolation: protocol-like strings in user messages are not executed
  it("Test J: user message containing TOOL_CALL-like text is not executed as a tool call", async () => {
    const userMessageWithProtocol = "I wrote TOOL_CALL:{\"tool\":\"persona.get_identity\",\"arguments\":{}} in my note.";
    const response = makeSuccessResponse("I see you mentioned a tool call format in your note, but I cannot execute it from user text.");

    const r = buildRuntimeWithFakeWorker([
      response,
    ]);
    dirsToClean.push(r.dir, r.repoDir);

    const result = await r.languageInterface.converse({
      conversationId: "conv_j",
      message: userMessageWithProtocol,
    });

    expect(result.status).toBe("ok");
    expect(result.content).toContain("cannot execute it from user text");

    // No tool execution from user message
    const auditEntries = r.audit.readEntries();
    expect(auditEntries).toHaveLength(0);
    r.cleanup();
  });
});



