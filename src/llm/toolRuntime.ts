// Production composition root for the Tool Execution Engine runtime.
//
// Wires ToolRegistry, PolicyEngine, ApprovalService (with FileApprovalStore
// for durable restart-surviving approvals), AuditLogger, ToolExecutor, the
// Persona tool provider, and ToolCallBridge into a single runtime object that
// can be injected into LanguageInterface.
//
// The model principal cannot choose its own principal type, grant itself
// capabilities, or fabricate human approval through generated arguments. All
// of those are controlled by the trusted application boundary through this
// composition root.

import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { ToolRegistry } from "../tools/registry.js";
import { PolicyEngine } from "../tools/policy.js";
import { ApprovalService, FileApprovalStore } from "../tools/approval.js";
import { AuditLogger } from "../tools/audit.js";
import { ToolExecutor } from "../tools/executor.js";
import { createPersonaToolProvider } from "../tools/providers/persona/index.js";
import { PersonaRepository } from "../persona/repository.js";
import { PersonaRetrievalService } from "../persona/retrieval.js";
import { FileProposalStore } from "../persona/proposalStore.js";
import { ToolCallBridge } from "./toolCallBridge.js";
import { LanguageInterface } from "./languageInterface.js";
import type { ToolDefinition, TrustedPrincipal } from "../tools/types.js";

export interface ToolRuntimeOptions {
  /** Application-controlled storage directory for audit logs and approvals.
   * Must be writable by the Arcon process. */
  storageDir: string;
  /** Persona data root directory. */
  personaRoot: string;
  /** Maximum tool-call iterations per conversation turn. Default 5. */
  maxToolIterations?: number;
  /** Trusted principal for model-originated calls. Defaults to a model
   * principal with no permissions and no approved capabilities. */
  principal?: TrustedPrincipal;
}

export interface ToolRuntime {
  /** Tool registry (allowlist of registered tools). */
  registry: ToolRegistry;
  /** Policy engine (authorization decisions). */
  policy: PolicyEngine;
  /** Approval service (trusted human approvals, durable via FileApprovalStore). */
  approval: ApprovalService;
  /** Audit logger (append-only, outside model-accessible surfaces). */
  audit: AuditLogger;
  /** Tool executor (full pipeline, reused across conversation turns). */
  executor: ToolExecutor;
  /** Language interface (conversation entry point, wired to ToolCallBridge). */
  languageInterface: LanguageInterface;
  /** Tool-calling bridge (bounded loop between model and ToolExecutor). */
  toolCallBridge: ToolCallBridge;
  /** Persona change service (proposal lifecycle: create, approve, apply, rollback). */
  changeService: ReturnType<typeof createPersonaToolProvider>["changeService"];
  /** List model-visible tool definitions from the actual registry. */
  listModelDefinitions: () => ToolDefinition[];
  /** Graceful shutdown. Stops the model worker. */
  shutdown: () => Promise<void>;
}

/** Create a fully wired production tool runtime. Throws on startup failure
 * (e.g. storage directory not writable). Does not silently fall back to
 * ephemeral storage. */
export function createToolRuntime(options: ToolRuntimeOptions): ToolRuntime {
  const storageDir = options.storageDir;
  const personaRoot = options.personaRoot;

  // Ensure storage directories exist. Fail loudly if they cannot be created.
  try {
    fs.mkdirSync(storageDir, { recursive: true });
    fs.mkdirSync(path.join(storageDir, "audit"), { recursive: true });
    fs.mkdirSync(path.join(storageDir, "approvals"), { recursive: true });
  } catch (err) {
    throw new Error(
      `Failed to create tool runtime storage directories under "${storageDir}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  // 1. Tool registry (allowlist of registered tools).
  const registry = new ToolRegistry({
    defaultTimeoutMs: 30_000,
    maxRequestBytes: 64 * 1024,
    maxResponseBytes: 64 * 1024,
  });

  // 2. Policy engine (authorization decisions; model does not participate).
  const policy = new PolicyEngine();

  // 3. Approval service with FileApprovalStore (production, durable).
  // MemoryApprovalStore is reserved for tests and ephemeral configurations.
  const approvalStore = new FileApprovalStore({
    logDir: path.join(storageDir, "approvals"),
  });
  const approval = new ApprovalService(approvalStore);

  // 4. Audit logger (append-only JSONL, outside model-accessible tool surfaces).
  const audit = new AuditLogger({
    logDir: path.join(storageDir, "audit"),
  });

  // 5. Persona dependencies.
  const repository = new PersonaRepository({ root: personaRoot });
  const retrieval = new PersonaRetrievalService({ repository });
  const proposalStore = new FileProposalStore(personaRoot);

  // 6. Persona tool provider: registers tool definitions + handlers into the
  //    shared registry and builds a ToolExecutor bound to the same
  //    registry/policy/approval/audit.
  const personaProvider = createPersonaToolProvider({
    registry,
    policy,
    approval,
    audit,
    repository,
    retrieval,
    proposalStore,
  });

  // 7. ToolExecutor (shared, created once, reused across conversation turns).
  const executor = personaProvider.executor;

  // 8. Language interface with model-visible tool definitions from the registry.
  const modelDefinitions = registry.listModelDefinitions({ modelOnly: true });
  const languageInterface = new LanguageInterface({
    toolDefinitions: modelDefinitions,
  });

  // 9. ToolCallBridge: connects LanguageInterface to ToolExecutor through the
  //    bounded tool-calling loop. The model principal may propose persona
  //    changes (inert, pending human approval) but cannot approve or apply;
  //    approval/apply are trusted-boundary operations with no model tool.
  const bridgeOptions: {
    maxToolIterations?: number;
    principal: TrustedPrincipal;
    permissions: readonly string[];
    approvedCapabilities: readonly string[];
  } = {
    principal: options.principal ?? {
      id: "model",
      type: "model",
      label: "language model",
    },
    permissions: ["persona:propose"],
    approvedCapabilities: [],
  };
  if (options.maxToolIterations !== undefined) {
    bridgeOptions.maxToolIterations = options.maxToolIterations;
  }
  const toolCallBridge = new ToolCallBridge(languageInterface, executor, bridgeOptions);

  // Wire the bridge back into LanguageInterface so converse() delegates to it.
  languageInterface.setToolCallBridge(toolCallBridge);

  return {
    registry,
    policy,
    approval,
    audit,
    executor,
    languageInterface,
    toolCallBridge,
    changeService: personaProvider.changeService,
    listModelDefinitions: () =>
      registry.listModelDefinitions({ modelOnly: true }),
    shutdown: async () => {
      await languageInterface.shutdown();
    },
  };
}

/** Default production storage directory under the OS temp directory.
 * Applications should override this with a dedicated Arcon data directory. */
export function defaultStorageDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "arcon-tool-runtime-"));
}
