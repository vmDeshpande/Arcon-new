// Persona tool handlers.
//
// Each handler executes a single persona tool call with validated arguments
// and a trusted execution context. Handlers are read-only or proposal-forming;
// none apply changes directly (application requires a separate human approval
// through PersonaChangeService.applyProposal).

import type {
  ToolExecutionContext,
} from "../../types.js";
import type { EvidenceReference, PersonaChangeProposal } from "../../../persona/types.js";
import { PersonaRepository } from "../../../persona/repository.js";
import { PersonaRetrievalService } from "../../../persona/retrieval.js";
import { PersonaChangeService } from "../../../persona/proposals.js";

export interface PersonaToolDependencies {
  repository: PersonaRepository;
  retrieval: PersonaRetrievalService;
  changeService: PersonaChangeService;
}

function requirePermission(
  context: ToolExecutionContext,
  permission: string,
): { ok: boolean; error: string | null } {
  if (!context.permissions.includes(permission)) {
    return {
      ok: false,
      error: `Principal "${context.principal.id}" lacks permission "${permission}".`,
    };
  }
  return { ok: true, error: null };
}

export function createPersonaHandlers(
  deps: PersonaToolDependencies,
) {
  const { repository, retrieval, changeService } = deps;

  return {
    async "persona.get_identity"(
      args: Record<string, unknown>,
      _context: ToolExecutionContext,
    ): Promise<unknown> {
      const includeMetadata = args.includeMetadata === true;
      const loaded = repository.loadCharacter("arcon");
      if (!loaded.ok || !loaded.value) {
        return { record: null, found: false, error: "Identity record not found." };
      }
      const result: Record<string, unknown> = { record: loaded.value, found: true };
      if (includeMetadata) {
        result.provenance = {
          sourceId: "arcon",
          sourceType: "character",
          recordedBy: "persona.get_identity",
        };
      }
      return result;
    },

    async "persona.get_character"(
      args: Record<string, unknown>,
      _context: ToolExecutionContext,
    ): Promise<unknown> {
      const characterId = typeof args.characterId === "string" ? args.characterId : "";
      if (!characterId) {
        return { record: null, found: false, error: "characterId is required." };
      }
      const loaded = repository.loadCharacter(characterId);
      if (!loaded.ok || !loaded.value) {
        return { record: null, found: false, error: `Character not found: ${characterId}.` };
      }
      return { record: loaded.value, found: true };
    },

    async "persona.search_characters"(
      args: Record<string, unknown>,
      _context: ToolExecutionContext,
    ): Promise<unknown> {
      const query = typeof args.query === "string" ? args.query : "";
      const limit = typeof args.limit === "number" ? args.limit : 20;
      const result = retrieval.search(query, { sourceTypes: ["character"], limit });
      return {
        items: result.items.map((i) => i.record),
        total: result.total,
        query: result.query,
        limitations: result.limitations,
      };
    },

    async "persona.search_lore"(
      args: Record<string, unknown>,
      _context: ToolExecutionContext,
    ): Promise<unknown> {
      const query = typeof args.query === "string" ? args.query : "";
      const limit = typeof args.limit === "number" ? args.limit : 20;
      const result = retrieval.search(query, { sourceTypes: ["lore"], limit });
      return {
        items: result.items.map((i) => i.record),
        total: result.total,
        query: result.query,
        limitations: result.limitations,
      };
    },

    async "persona.search_events"(
      args: Record<string, unknown>,
      _context: ToolExecutionContext,
    ): Promise<unknown> {
      const query = typeof args.query === "string" ? args.query : "";
      const limit = typeof args.limit === "number" ? args.limit : 20;
      const result = retrieval.search(query, { sourceTypes: ["event"], limit });
      return {
        items: result.items.map((i) => i.record),
        total: result.total,
        query: result.query,
        limitations: result.limitations,
      };
    },

    async "persona.search_relationships"(
      args: Record<string, unknown>,
      _context: ToolExecutionContext,
    ): Promise<unknown> {
      const query = typeof args.query === "string" ? args.query : "";
      const limit = typeof args.limit === "number" ? args.limit : 20;
      const result = retrieval.search(query, { sourceTypes: ["relationship"], limit });
      return {
        items: result.items.map((i) => i.record),
        total: result.total,
        query: result.query,
        limitations: result.limitations,
      };
    },

    async "persona.get_change_history"(
      args: Record<string, unknown>,
      _context: ToolExecutionContext,
    ): Promise<unknown> {
      const limit = typeof args.limit === "number" ? args.limit : 100;
      const offset = typeof args.offset === "number" ? args.offset : 0;
      const history = repository.getChangeHistory();
      const entries = history.entries.slice(offset, offset + limit);
      return { entries, total: history.entries.length };
    },

    async "persona.propose_personality_change"(
      args: Record<string, unknown>,
      context: ToolExecutionContext,
    ): Promise<unknown> {
      const perm = requirePermission(context, "persona:propose");
      if (!perm.ok) return { proposalId: "", status: "permission_denied", errors: [perm.error] };

      const supportingEvidenceRefs = (Array.isArray(args.supportingEvidenceRefs) ? args.supportingEvidenceRefs : []) as readonly EvidenceReference[];
      const relatedEventIds = (Array.isArray(args.relatedEventIds) ? args.relatedEventIds : []) as readonly string[];

      const input = {
        targetRecordId: typeof args.targetRecordId === "string" ? args.targetRecordId : "",
        targetType: "character" as const,
        operation: "update_character_field" as const,
        targetField: typeof args.targetField === "string" ? args.targetField : null,
        previousValue: args.previousValue,
        proposedValue: args.proposedValue,
        reason: typeof args.reason === "string" ? args.reason : "",
        supportingEvidenceRefs,
        relatedEventIds,
        confidence: typeof args.confidence === "number" ? args.confidence : 0,
        supportStatus: (typeof args.supportStatus === "string" ? args.supportStatus : "speculative") as PersonaChangeProposal["supportStatus"],
        expectedVersion: typeof args.expectedVersion === "number" ? args.expectedVersion : 0,
        modelGenerated: context.principal.type === "model",
      };

      const result = changeService.createProposal(input);
      return {
        proposalId: result.proposal?.proposalId ?? "",
        status: result.ok ? "pending_human_approval" : "rejected",
        errors: result.errors,
      };
    },

    async "persona.propose_lore_update"(
      args: Record<string, unknown>,
      context: ToolExecutionContext,
    ): Promise<unknown> {
      const perm = requirePermission(context, "persona:propose");
      if (!perm.ok) return { proposalId: "", status: "permission_denied", errors: [perm.error] };

      const supportingEvidenceRefs = (Array.isArray(args.supportingEvidenceRefs) ? args.supportingEvidenceRefs : []) as readonly EvidenceReference[];
      const relatedEventIds = (Array.isArray(args.relatedEventIds) ? args.relatedEventIds : []) as readonly string[];

      const input = {
        targetRecordId: typeof args.targetRecordId === "string" ? args.targetRecordId : "",
        targetType: "lore" as const,
        operation: "append_lore" as const,
        targetField: null,
        previousValue: null,
        proposedValue: args.proposedValue,
        reason: typeof args.reason === "string" ? args.reason : "",
        supportingEvidenceRefs,
        relatedEventIds,
        confidence: typeof args.confidence === "number" ? args.confidence : 0,
        supportStatus: (typeof args.supportStatus === "string" ? args.supportStatus : "speculative") as PersonaChangeProposal["supportStatus"],
        expectedVersion: 0,
        modelGenerated: context.principal.type === "model",
      };

      const result = changeService.createProposal(input);
      return {
        proposalId: result.proposal?.proposalId ?? "",
        status: result.ok ? "pending_human_approval" : "rejected",
        errors: result.errors,
      };
    },

    async "persona.propose_relationship_update"(
      args: Record<string, unknown>,
      context: ToolExecutionContext,
    ): Promise<unknown> {
      const perm = requirePermission(context, "persona:propose");
      if (!perm.ok) return { proposalId: "", status: "permission_denied", errors: [perm.error] };

      const supportingEvidenceRefs = (Array.isArray(args.supportingEvidenceRefs) ? args.supportingEvidenceRefs : []) as readonly EvidenceReference[];
      const relatedEventIds = (Array.isArray(args.relatedEventIds) ? args.relatedEventIds : []) as readonly string[];

      const input = {
        targetRecordId: typeof args.targetRecordId === "string" ? args.targetRecordId : "",
        targetType: "relationship" as const,
        operation: (typeof args.operation === "string" ? args.operation : "update_relationship_attributes") as
          | "update_relationship_attributes"
          | "create_relationship",
        targetField: typeof args.targetField === "string" ? args.targetField : null,
        previousValue: args.previousValue,
        proposedValue: args.proposedValue,
        reason: typeof args.reason === "string" ? args.reason : "",
        supportingEvidenceRefs,
        relatedEventIds,
        confidence: typeof args.confidence === "number" ? args.confidence : 0,
        supportStatus: (typeof args.supportStatus === "string" ? args.supportStatus : "speculative") as PersonaChangeProposal["supportStatus"],
        expectedVersion: typeof args.expectedVersion === "number" ? args.expectedVersion : 0,
        modelGenerated: context.principal.type === "model",
      };

      const result = changeService.createProposal(input);
      return {
        proposalId: result.proposal?.proposalId ?? "",
        status: result.ok ? "pending_human_approval" : "rejected",
        errors: result.errors,
      };
    },
  };
}
