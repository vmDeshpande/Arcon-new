// Tool Execution Engine errors.
//
// All errors are classified and never leak stack traces or internal
// filesystem paths to the language model.

import type { ToolError } from "./types.js";

export enum ToolErrorCode {
  UnknownTool = "unknown_tool",
  InvalidRequest = "invalid_request",
  InvalidArguments = "invalid_arguments",
  UnknownField = "unknown_field",
  SchemaValidationFailure = "schema_validation_failure",
  PermissionDenied = "permission_denied",
  MissingPermission = "missing_permission",
  InvalidPrincipal = "invalid_principal",
  ApprovalRequired = "approval_required",
  ApprovalRejected = "approval_rejected",
  ApprovalExpired = "approval_expired",
  ApprovalNotFound = "approval_not_found",
  Timeout = "timeout",
  ExecutionFailure = "execution_failure",
  OutputValidationFailure = "output_validation_failure",
  Cancelled = "cancelled",
  Conflict = "conflict",
  StaleContext = "stale_context",
  DuplicateCall = "duplicate_call",
  ProviderNotSupported = "provider_not_supported",
  ToolUnavailable = "tool_unavailable",
}

export function toolError(
  code: ToolErrorCode,
  message: string,
  opts?: { retryable?: boolean; details?: Record<string, unknown> },
): ToolError {
  return {
    code,
    message,
    retryable: opts?.retryable ?? false,
    details: opts?.details ?? null,
  };
}

export function unknownTool(toolName: string): ToolError {
  return toolError(ToolErrorCode.UnknownTool, `Unknown tool: ${toolName}.`);
}

export function invalidArguments(message: string): ToolError {
  return toolError(ToolErrorCode.InvalidArguments, message);
}

export function unknownField(field: string): ToolError {
  return toolError(ToolErrorCode.UnknownField, `Unexpected field: ${field}.`);
}

export function permissionDenied(permission: string, principalId: string): ToolError {
  return toolError(ToolErrorCode.PermissionDenied, `Principal "${principalId}" lacks permission "${permission}".`);
}

export function missingPermission(permission: string): ToolError {
  return toolError(ToolErrorCode.MissingPermission, `Required permission "${permission}" is not granted.`);
}

export function invalidPrincipal(principalId: string): ToolError {
  return toolError(ToolErrorCode.InvalidPrincipal, `Invalid or untrusted principal: ${principalId}.`);
}

export function approvalRequired(toolId: string): ToolError {
  return toolError(ToolErrorCode.ApprovalRequired, `Tool "${toolId}" requires trusted human approval before execution.`);
}

export function approvalRejected(reference: string): ToolError {
  return toolError(ToolErrorCode.ApprovalRejected, `Approval ${reference} was rejected or is not valid for this operation.`);
}

export function approvalExpired(reference: string): ToolError {
  return toolError(ToolErrorCode.ApprovalExpired, `Approval ${reference} has expired.`);
}

export function executionTimeout(toolId: string, timeoutMs: number): ToolError {
  return toolError(ToolErrorCode.Timeout, `Execution of tool "${toolId}" timed out after ${timeoutMs}ms.`, {
    retryable: true,
  });
}

export function executionFailure(toolId: string, cause: string): ToolError {
  return toolError(ToolErrorCode.ExecutionFailure, `Execution of tool "${toolId}" failed: ${cause}.`);
}

export function outputValidationFailure(toolId: string, reason: string): ToolError {
  return toolError(ToolErrorCode.OutputValidationFailure, `Output validation failed for tool "${toolId}": ${reason}.`);
}

export function duplicateCall(toolCallId: string): ToolError {
  return toolError(ToolErrorCode.DuplicateCall, `Duplicate tool call ID: ${toolCallId}.`);
}

export function staleContext(correlationId: string): ToolError {
  return toolError(ToolErrorCode.StaleContext, `Stale or expired context: ${correlationId}.`);
}

export function toolUnavailable(toolId: string, reason: string): ToolError {
  return toolError(ToolErrorCode.ToolUnavailable, `Tool "${toolId}" is unavailable: ${reason}.`);
}
