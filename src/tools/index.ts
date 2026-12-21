// Tool Execution Engine barrel export.
//
// Model-independent tool execution pipeline: registry, policy, approval,
// audit, executor, and persona provider.

// Value exports (runtime)
export {
  ToolErrorCode,
  unknownTool,
  invalidArguments,
  unknownField,
  permissionDenied,
  missingPermission,
  invalidPrincipal,
  approvalRequired,
  approvalRejected,
  approvalExpired,
  executionTimeout,
  executionFailure,
  outputValidationFailure,
  duplicateCall,
  staleContext,
  toolUnavailable,
  toolError,
} from "./errors.js";
export { validateAgainstSchema } from "./validation.js";
export { ToolRegistry } from "./registry.js";
export { PolicyEngine } from "./policy.js";
export {
  ApprovalService,
  MemoryApprovalStore,
  FileApprovalStore,
} from "./approval.js";
export { AuditLogger } from "./audit.js";
export { ToolExecutor } from "./executor.js";
export { ToolCallParser } from "./protocol.js";
export {
  createPersonaToolProvider,
} from "./providers/persona/index.js";

// Type exports — from types.ts
export type {
  ToolCategory,
  RiskLevel,
  ToolStatus,
  PrincipalType,
  TrustedPrincipal,
  JsonSchema,
  ToolDefinition,
  ToolCallRequest,
  ToolExecutionContext,
  AuditMetadata,
  ToolProvenance,
  ToolError,
  ToolExecutionResult,
  ToolRegistryOptions,
} from "./types.js";
// Type exports — from validation.ts
export type { SchemaValidationResult } from "./validation.js";
// Type exports — from registry.ts
export type {
  RegisteredTool,
  ToolHandler,
  ToolRegistryOptionsResolved,
} from "./registry.js";
// Type exports — from policy.ts
export type {
  PolicyDecision,
  PolicyEvaluation,
  PrincipalCheck,
} from "./policy.js";
// Type exports — from approval.ts
export type {
  ApprovalStatus,
  ApprovalRecord,
  ApprovalStore,
  CreateApprovalInput as ApprovalRequest,
} from "./approval.js";
// Type exports — from protocol.ts
export type { ToolCall, ToolCallResult } from "./protocol.js";
// Type exports — from audit.ts
export type { AuditEntry } from "./audit.js";
// Type exports — from executor.ts
export type {
  ExecuteOptions as ToolExecutorExecuteOptions,
  ExecutorOptions,
} from "./executor.js";
// Type exports — from persona provider
export type { PersonaToolProviderOptions } from "./providers/persona/index.js";
