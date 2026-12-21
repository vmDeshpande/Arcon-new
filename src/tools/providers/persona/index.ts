// Persona tool provider.
//
// Wires persona tool definitions and handlers into a ToolRegistry, along with
// the PersonaChangeService, PersonaRetrievalService, and PersonaRepository
// dependencies. The model cannot bypass this provider; all calls route through
// the ToolExecutor pipeline (policy + approval + audit).

import { ToolRegistry } from "../../registry.js";
import { PolicyEngine } from "../../policy.js";
import { ApprovalService } from "../../approval.js";
import { AuditLogger } from "../../audit.js";
import { ToolExecutor } from "../../executor.js";
import { PersonaRepository } from "../../../persona/repository.js";
import { PersonaRetrievalService } from "../../../persona/retrieval.js";
import { PersonaChangeService } from "../../../persona/proposals.js";
import type { ProposalStore } from "../../../persona/proposalStore.js";
import { PERSONA_TOOL_DEFINITIONS } from "./definitions.js";
import { createPersonaHandlers } from "./handlers.js";

export interface PersonaToolProviderOptions {
  registry: ToolRegistry;
  policy: PolicyEngine;
  approval: ApprovalService;
  audit: AuditLogger;
  repository: PersonaRepository;
  retrieval: PersonaRetrievalService;
  proposalStore?: ProposalStore | null;
  executorOptions?: ConstructorParameters<typeof ToolExecutor>[0];
}

export function createPersonaToolProvider(
  options: PersonaToolProviderOptions,
) {
  const {
    registry,
    policy,
    approval,
    audit,
    repository,
    retrieval,
    proposalStore,
    executorOptions,
  } = options;

  const changeServiceOptions: { now?: () => number; store?: ProposalStore | null } = {};
  if (proposalStore) {
    changeServiceOptions.store = proposalStore;
  }
  const changeService = new PersonaChangeService(repository, changeServiceOptions);

  const handlers = createPersonaHandlers({
    repository,
    retrieval,
    changeService,
  });

  // Register each tool definition with its handler.
  for (const definition of PERSONA_TOOL_DEFINITIONS) {
    const handlerMap = handlers as Record<string, (args: Record<string, unknown>, context: import("../../types.js").ToolExecutionContext) => Promise<unknown>>;
    const handler = handlerMap[definition.id];
    if (!handler) {
      throw new Error(`No handler registered for persona tool: ${definition.id}`);
    }
    registry.register(definition, {
      execute: handler,
    });
  }

  // Build a ToolExecutor bound to this provider's registry/policy/approval/audit.
  const executor = new ToolExecutor({
    registry,
    policy,
    approval,
    audit,
    ...executorOptions,
  });

  return {
    changeService,
    retrieval,
    repository,
    executor,
    registerHandlers: () => {
      // Handlers already registered at construction. Exposed for symmetry.
    },
    listDefinitions: () => PERSONA_TOOL_DEFINITIONS,
  };
}
