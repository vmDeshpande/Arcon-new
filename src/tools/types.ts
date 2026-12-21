// Tool Execution Engine core contracts.
//
// Model-independent. Every field originating from a language model is treated
// as untrusted input until validated by the engine. This file intentionally
// has no filesystem, model, or persona dependencies.

export type ToolCategory = "read" | "proposal" | "mutating" | "privileged";

export type RiskLevel = "low" | "medium" | "high" | "critical";

export type ToolStatus =
  | "success"
  | "validation_failure"
  | "unknown_tool"
  | "permission_denied"
  | "approval_required"
  | "approval_rejected"
  | "approval_expired"
  | "timeout"
  | "execution_failure"
  | "output_validation_failure"
  | "cancelled"
  | "conflict";

export type PrincipalType = "human" | "model" | "system";

export interface TrustedPrincipal {
  id: string;
  type: PrincipalType;
  label?: string | null;
}

export interface JsonSchema {
  [key: string]: unknown;
}

export interface ToolDefinition {
  /** Stable, allowlisted tool ID (e.g. "persona.get_identity"). */
  id: string;
  /** Human-readable tool name. */
  name: string;
  /** Description shown to model providers for tool selection. */
  description: string;
  /** Tool contract version. */
  version: string;
  /** Risk category. */
  category: ToolCategory;
  /** Risk level. */
  riskLevel: RiskLevel;
  /** JSON Schema describing accepted arguments. */
  inputSchema: JsonSchema;
  /** JSON Schema describing the successful output shape. */
  outputSchema: JsonSchema;
  /** Permissions required to execute this tool. */
  requiredPermissions: readonly string[];
  /** Whether trusted human approval is required before execution. */
  requiresApproval: boolean;
  /** Whether the operation only reads data. */
  readOnly: boolean;
  /** Whether this tool may be offered to the selected model/provider. */
  availableToModel: boolean;
  /** Per-call execution timeout in milliseconds. */
  timeoutMs: number;
  /** Maximum calls of this tool per turn (optional). */
  maxCallsPerTurn?: number;
  /** Maximum total execution duration in milliseconds (optional override). */
  maxExecutionMs?: number;
  /** Maximum request payload size in bytes (optional override). */
  maxRequestBytes?: number;
  /** Maximum response payload size in bytes (optional override). */
  maxResponseBytes?: number;
}

export interface ToolCallRequest {
  /** Unique ID for this tool call, assigned by the engine/caller. */
  toolCallId: string;
  /** Provider/model request ID (untrusted, for correlation only). */
  providerRequestId: string;
  /** Tool name being requested. */
  toolName: string;
  /** Structured arguments supplied by the model (untrusted). */
  arguments: Record<string, unknown>;
  /** Conversation ID this call belongs to. */
  conversationId: string;
  /** Turn ID within the conversation. */
  turnId: string;
  /** Request timestamp (epoch ms). */
  timestamp: number;
  /** Optional reference to cognitive context used. */
  cognitiveContextRef: string | null;
  /** Optional reference to persona context used. */
  personaContextRef: string | null;
}

export interface AuditMetadata {
  recordedAt: number;
  recordedBy: string;
  provenance: string | null;
}

export interface ToolExecutionContext {
  request: ToolCallRequest;
  /** Trusted principal initiating the call (never the model alone). */
  principal: TrustedPrincipal;
  /** Permissions granted to this principal. */
  permissions: readonly string[];
  /** Capabilities explicitly approved for this session. */
  approvedCapabilities: readonly string[];
  sessionId: string;
  correlationId: string;
  cancellationSignal: AbortSignal;
  deadline: number | null;
  auditMetadata: AuditMetadata;
}

export interface ToolProvenance {
  toolId: string;
  toolVersion: string;
  category: ToolCategory;
  riskLevel: RiskLevel;
  validationOutcome: string;
  policyDecision: string;
  approvalReference: string | null;
}

export interface ToolError {
  code: string;
  message: string;
  retryable: boolean;
  details: Record<string, unknown> | null;
}

export interface ToolExecutionResult {
  toolCallId: string;
  executionId: string;
  toolId: string;
  toolName: string;
  status: ToolStatus;
  startTime: number;
  endTime: number;
  durationMs: number;
  output: unknown | null;
  error: ToolError | null;
  provenance: ToolProvenance;
  approvalReference: string | null;
}

export interface ToolRegistryOptions {
  /** Default per-tool timeout in milliseconds. */
  defaultTimeoutMs?: number;
  /** Maximum calls per turn across all tools. */
  maxCallsPerTurn?: number;
  /** Maximum total execution duration per turn in milliseconds. */
  maxExecutionMs?: number;
  /** Maximum request payload size in bytes. */
  maxRequestBytes?: number;
  /** Maximum response payload size in bytes. */
  maxResponseBytes?: number;
}
