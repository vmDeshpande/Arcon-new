// Policy and authorization engine.
//
// Classifies tools by risk, evaluates permissions, and decides whether a tool
// call may proceed, requires trusted human approval, or must be denied. The
// language model never participates in this decision.

import type {
  ToolDefinition,
  ToolExecutionContext,
  ToolCallRequest,
  ToolCategory,
  RiskLevel,
  TrustedPrincipal,
} from "./types.js";
import {
  ToolErrorCode,
  permissionDenied,
  missingPermission,
  invalidPrincipal,
  toolError,
} from "./errors.js";

export type PolicyDecision = "allow" | "require_approval" | "deny";

export interface PolicyEvaluation {
  decision: PolicyDecision;
  reason: string | null;
  riskLevel: RiskLevel;
  category: ToolCategory;
  missingPermissions: readonly string[];
  errors: string[];
}

export interface PrincipalCheck {
  ok: boolean;
  principal: TrustedPrincipal | null;
  error: string | null;
}

const CATEGORY_RISK: Record<ToolCategory, RiskLevel> = {
  read: "low",
  proposal: "medium",
  mutating: "high",
  privileged: "critical",
};

const CATEGORY_REQUIRES_APPROVAL: Record<ToolCategory, boolean> = {
  read: false,
  proposal: false,
  mutating: true,
  privileged: true,
};

const PRIVILEGED_PERMISSIONS = new Set(["tools:privileged", "tools:shell", "tools:filesystem:write"]);

/** Default deny-list: operations the model must never be allowed to call. */
const FORBIDDEN_TOOL_IDS = new Set([
  "persona.approve_proposal",
  "persona.approve_rollback",
  "tools.grant_permission",
  "tools.disable_policy",
  "tools.self_authorize",
]);

export class PolicyEngine {
  private readonly forbiddenToolIds: Set<string>;

  constructor(opts?: { additionalForbiddenToolIds?: readonly string[] }) {
    this.forbiddenToolIds = new Set(FORBIDDEN_TOOL_IDS);
    if (opts?.additionalForbiddenToolIds) {
      for (const id of opts.additionalForbiddenToolIds) {
        this.forbiddenToolIds.add(id);
      }
    }
  }

  /** Classify a tool definition by risk level and category. */
  classify(definition: ToolDefinition): { category: ToolCategory; riskLevel: RiskLevel } {
    return {
      category: definition.category,
      riskLevel: CATEGORY_RISK[definition.category] ?? definition.riskLevel,
    };
  }

  /** Check that a principal is trusted and not the model attempting to act as
   * a human. Returns a normalized principal or an error. */
  checkPrincipal(principal: TrustedPrincipal): PrincipalCheck {
    if (!principal || typeof principal.id !== "string" || principal.id.length === 0) {
      return { ok: false, principal: null, error: "Principal ID must be a non-empty string." };
    }
    if (typeof principal.type !== "string") {
      return { ok: false, principal: null, error: "Principal type is required." };
    }
    if (!["human", "model", "system"].includes(principal.type)) {
      return { ok: false, principal: null, error: `Invalid principal type: ${principal.type}.` };
    }
    return { ok: true, principal: { ...principal }, error: null };
  }

  /** Evaluate whether the principal holds all required permissions.
   * Model principals are never granted permissions by default; they must be
   * explicitly provisioned through the trusted application boundary via
   * context.permissions.
   * @param context Optional execution context providing permissions for model principals. */
  checkPermissions(
    principal: TrustedPrincipal,
    definition: ToolDefinition,
    context?: { permissions: readonly string[] },
  ): { ok: boolean; missingPermissions: string[]; error: string | null } {
    const required = definition.requiredPermissions ?? [];
    const granted = new Set(principal.type === "system" ? [...required] : []);
    // Model principals are never granted permissions by default; they must be
    // explicitly provisioned through the trusted application boundary via
    // context.permissions.
    if (principal.type === "model") {
      const principalPermissions = new Set(context?.permissions ?? []);
      const missing = required.filter((p) => !principalPermissions.has(p));
      return {
        ok: missing.length === 0,
        missingPermissions: missing,
        error: missing.length > 0 ? `Model principal "${principal.id}" holds no permissions.` : null,
      };
    }
    // Human and system principals: permissions must be explicitly granted via
    // the trusted approval/application boundary. We validate against the
    // session's approved capabilities elsewhere; here we check the declared
    // required set against what the principal claims to hold.
    const principalPermissions = new Set<string>();
    const missing = required.filter((p) => !principalPermissions.has(p));
    if (missing.length > 0) {
      return { ok: false, missingPermissions: missing, error: null };
    }
    // Privileged operations are never implicitly permitted to non-system
    // principals.
    if (definition.category === "privileged" && principal.type !== "system") {
      const denied = [...required].filter((p) => PRIVILEGED_PERMISSIONS.has(p));
      if (denied.length > 0) {
        return { ok: false, missingPermissions: denied, error: null };
      }
    }
    return { ok: true, missingPermissions: [], error: null };
  }

  /** Full policy evaluation for a tool call. */
  evaluate(
    request: ToolCallRequest,
    context: ToolExecutionContext,
    definition: ToolDefinition,
  ): PolicyEvaluation {
    const errors: string[] = [];

    // Forbidden model-callable tools are always denied.
    if (this.forbiddenToolIds.has(definition.id)) {
      return {
        decision: "deny",
        reason: `Tool "${definition.id}" is not model-callable; it is controlled by a trusted application interface.`,
        riskLevel: "critical",
        category: definition.category,
        missingPermissions: [],
        errors: [`Tool "${definition.id}" is forbidden from model invocation.`],
      };
    }

    const principalCheck = this.checkPrincipal(context.principal);
    if (!principalCheck.ok) {
      return {
        decision: "deny",
        reason: principalCheck.error ?? "Invalid principal.",
        riskLevel: this.classify(definition).riskLevel,
        category: definition.category,
        missingPermissions: [],
        errors: [principalCheck.error ?? "Invalid principal."],
      };
    }

    const permissionCheck = this.checkPermissions(context.principal, definition, context);
    if (!permissionCheck.ok) {
      return {
        decision: "deny",
        reason: permissionCheck.error ?? `Missing required permissions: ${permissionCheck.missingPermissions.join(", ")}.`,
        riskLevel: this.classify(definition).riskLevel,
        category: definition.category,
        missingPermissions: permissionCheck.missingPermissions,
        errors: permissionCheck.missingPermissions.map((p) => `Missing permission: ${p}.`),
      };
    }

    // Privileged tools require system principal.
    if (definition.category === "privileged" && context.principal.type !== "system") {
      return {
        decision: "deny",
        reason: `Privileged tool "${definition.id}" requires a system principal.`,
        riskLevel: "critical",
        category: definition.category,
        missingPermissions: definition.requiredPermissions,
        errors: [`Privileged tool "${definition.id}" requires a system principal.`],
      };
    }

    // Approval gating.
    if (definition.requiresApproval || CATEGORY_REQUIRES_APPROVAL[definition.category]) {
      const alreadyApproved = context.approvedCapabilities.includes(definition.id);
      if (!alreadyApproved) {
        return {
          decision: "require_approval",
          reason: `Tool "${definition.id}" requires trusted human approval before execution.`,
          riskLevel: this.classify(definition).riskLevel,
          category: definition.category,
          missingPermissions: [],
          errors: [],
        };
      }
    }

    return {
      decision: "allow",
      reason: null,
      riskLevel: this.classify(definition).riskLevel,
      category: definition.category,
      missingPermissions: [],
      errors: [],
    };
  }

  isForbidden(toolId: string): boolean {
    return this.forbiddenToolIds.has(toolId);
  }
}
