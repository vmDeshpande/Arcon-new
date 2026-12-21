// Tool Execution Engine executor.
//
// Implements the deterministic execution pipeline:
//   normalized call -> request validation -> registry lookup -> argument
//   validation -> context correlation -> policy evaluation -> permission
//   evaluation -> human approval (when required) -> execution handler ->
//   output validation -> result provenance -> append-only audit -> result.
//
// Every step returns an explicit result. Exceptions never bypass audit or
// approval checks. The language model cannot bypass this pipeline.

import type {
  ToolDefinition,
  ToolExecutionContext,
  ToolCallRequest,
  ToolExecutionResult,
  ToolStatus,
  AuditMetadata,
  TrustedPrincipal,
} from "./types.js";
import { ToolRegistry } from "./registry.js";
import { PolicyEngine } from "./policy.js";
import type { PolicyDecision } from "./policy.js";
import { ApprovalService } from "./approval.js";
import { AuditLogger } from "./audit.js";
import {
  validateAgainstSchema,
  type SchemaValidationResult,
} from "./validation.js";
import {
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
  toolError,
  ToolErrorCode,
} from "./errors.js";

export interface ExecuteOptions {
  request: ToolCallRequest;
  principal: TrustedPrincipal;
  permissions: readonly string[];
  approvedCapabilities: readonly string[];
  sessionId: string;
  correlationId: string;
  /** Durable approval record ID (validated + consumed via ApprovalService).
   * When present, authorizes a tool requiring approval through the persisted
   * store instead of the in-memory capability-token path. */
  approvalId?: string;
  /** Expected target version bound to a durable approval (default 0). */
  expectedVersion?: number;
  cancellationSignal?: AbortSignal;
  deadline?: number;
  auditMetadata?: AuditMetadata;
}

export interface ExecutorOptions {
  registry: ToolRegistry;
  policy: PolicyEngine;
  approval: ApprovalService;
  audit: AuditLogger;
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

const DEFAULT_MAX_REQUEST_BYTES = 64 * 1024;
const DEFAULT_MAX_RESPONSE_BYTES = 64 * 1024;

export class ToolExecutor {
  private readonly registry: ToolRegistry;
  private readonly policy: PolicyEngine;
  private readonly approval: ApprovalService;
  private readonly audit: AuditLogger;
  private readonly options: Required<{
    defaultTimeoutMs: number;
    maxCallsPerTurn: number | null;
    maxExecutionMs: number | null;
    maxRequestBytes: number | null;
    maxResponseBytes: number | null;
  }>;

  private readonly inFlight = new Map<string, Promise<{ ok: true; output: unknown } | { ok: false; status: ToolStatus; error: { code: string; message: string; retryable: boolean; details: Record<string, unknown> | null } }>>();
  private callCount = 0;
  private turnStartTime = Date.now();

  constructor(options: ExecutorOptions) {
    this.registry = options.registry;
    this.policy = options.policy;
    this.approval = options.approval;
    this.audit = options.audit;
    this.options = {
      defaultTimeoutMs: options.defaultTimeoutMs ?? 30_000,
      maxCallsPerTurn: options.maxCallsPerTurn ?? null,
      maxExecutionMs: options.maxExecutionMs ?? null,
      maxRequestBytes: options.maxRequestBytes ?? DEFAULT_MAX_REQUEST_BYTES,
      maxResponseBytes: options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES,
    };
  }

  /** Execute a single tool call through the full pipeline. */
  async execute(options: ExecuteOptions): Promise<ToolExecutionResult> {
    const { request } = options;
    const startTime = Date.now();

    // Duplicate call detection within this turn/session.
    if (this.inFlight.has(request.toolCallId)) {
      return this.failureResult(
        request,
        options,
        startTime,
        "conflict",
        duplicateCall(request.toolCallId),
        "duplicate_call_detected",
      );
    }

    // Turn-level call budget.
    if (this.options.maxCallsPerTurn !== null && this.callCount >= this.options.maxCallsPerTurn) {
      return this.failureResult(
        request,
        options,
        startTime,
        "conflict",
        toolError(ToolErrorCode.Conflict, `Maximum calls per turn (${this.options.maxCallsPerTurn}) reached.`),
        "call_budget_exceeded",
      );
    }

    this.callCount += 1;

    // Turn-level execution duration budget.
    if (this.options.maxExecutionMs !== null) {
      const elapsed = startTime - this.turnStartTime;
      if (elapsed > this.options.maxExecutionMs) {
        return this.failureResult(
          request,
          options,
          startTime,
          "timeout",
          executionTimeout("turn", this.options.maxExecutionMs),
          "turn_duration_exceeded",
        );
      }
    }

    // Request size bound.
    const requestBytes = Buffer.byteLength(JSON.stringify(request.arguments), "utf8");
    if (this.options.maxRequestBytes !== null && requestBytes > this.options.maxRequestBytes) {
      return this.failureResult(
        request,
        options,
        startTime,
        "validation_failure",
        invalidArguments(`Request payload exceeds ${this.options.maxRequestBytes} bytes.`),
        "request_too_large",
      );
    }

    // 1. Request envelope validation.
    const envelopeError = this.validateEnvelope(request);
    if (envelopeError) {
      return this.failureResult(request, options, startTime, "validation_failure", envelopeError, "invalid_envelope");
    }

    // 2. Tool registry lookup.
    const availability = this.registry.validateAvailability(request.toolName);
    if (!availability.ok) {
      return this.failureResult(
        request,
        options,
        startTime,
        "unknown_tool",
        unknownTool(request.toolName),
        "tool_not_found",
      );
    }
    const tool = availability.tool;
    const definition = tool.definition;

    // 3. Argument schema validation (strict: reject unexpected fields).
    const argValidation = validateAgainstSchema(request.arguments, definition.inputSchema as any, "arguments");
    if (!argValidation.ok) {
      return this.failureResult(
        request,
        options,
        startTime,
        "validation_failure",
        toolError(ToolErrorCode.InvalidArguments, argValidation.errors.map((e) => e.message).join(" "), {
          details: { validationErrors: argValidation.errors },
        }),
        "argument_validation_failure",
      );
    }

    // 4. Context correlation.
    const correlationError = this.validateContext(request, options);
    if (correlationError) {
      return this.failureResult(request, options, startTime, "validation_failure", correlationError, "invalid_context");
    }

    // 5. Policy evaluation.
    const context = this.buildContext(options);
    const policyEval = this.policy.evaluate(request, context, definition);
    if (policyEval.decision === "deny") {
      return this.failureResult(
        request,
        options,
        startTime,
        "permission_denied",
        toolError(ToolErrorCode.PermissionDenied, policyEval.reason ?? "Permission denied.", {
          details: { missingPermissions: policyEval.missingPermissions },
        }),
        "policy_denied",
      );
    }

    // 6. Human approval (when required).
    let approvalReference: string | null = null;
    if (policyEval.decision === "require_approval") {
      if (options.approvalId !== undefined) {
        // Durable persisted-approval path: validate against the exact operation
        // and expected version via the injected ApprovalService (FileApprovalStore
        // in production), then consume so replay cannot re-authorize. The model
        // principal cannot approve or self-authorize.
        if (context.principal.type === "model") {
          return this.failureResult(
            request, options, startTime, "approval_required",
            toolError(ToolErrorCode.ApprovalRequired, "Model principal cannot self-approve tool execution.", { details: { approvalRequired: true } }),
            "approval_required",
          );
        }
        const validation = this.approval.validateApproval(options.approvalId, definition.id, options.expectedVersion ?? 0);
        if (!validation.ok) {
          const status = validation.status === "expired"
            ? "approval_expired"
            : validation.status === "rejected" || validation.status === "granted" || validation.status === "revoked"
              ? "approval_rejected"
              : "approval_required";
          const code = validation.status === "expired" ? ToolErrorCode.ApprovalExpired : validation.status === "rejected" ? ToolErrorCode.ApprovalRejected : ToolErrorCode.ApprovalRequired;
          return this.failureResult(
            request, options, startTime, status,
            toolError(code, validation.error ?? `Approval ${options.approvalId} is not valid for this operation.`, { details: { approvalRequired: true, approvalId: options.approvalId } }),
            "approval_required",
          );
        }
        const granted = this.approval.grant(options.approvalId);
        if (!granted.ok) {
          return this.failureResult(
            request, options, startTime, "approval_required",
            toolError(ToolErrorCode.ApprovalRequired, granted.error ?? "Could not consume approval.", { details: { approvalRequired: true } }),
            "approval_required",
          );
        }
        approvalReference = options.approvalId;
      } else {
        const approvalResult = this.requireApproval(request, definition, context);
        if (!approvalResult.ok) {
          const status = approvalResult.error?.includes("expired") ? "approval_expired" : "approval_required";
          return this.failureResult(
            request, options, startTime,
            status === "approval_expired" ? "approval_expired" : "approval_required",
            toolError(
              ToolErrorCode.ApprovalRequired,
              approvalResult.error ?? `Approval required for tool "${definition.id}".`,
              { details: { approvalRequired: true } },
            ),
            "approval_required",
          );
        }
        approvalReference = approvalResult.reference;
      }
    }

    // 7. Execution handler (with timeout + cancellation).
    const toolTimeoutMs = definition.timeoutMs ?? this.options.defaultTimeoutMs;
    let output: unknown = null;
    let status: ToolStatus = "success";
    let error: { code: string; message: string; retryable: boolean; details: Record<string, unknown> | null } | null = null;

    const executionPromise = this.runHandler(tool, request.toolCallId, request.arguments, context, toolTimeoutMs);
    const executionResult = await this.withTimeoutAndCancellation(executionPromise, toolTimeoutMs, options.cancellationSignal);

    if (executionResult.ok === false) {
      status = executionResult.status ?? "execution_failure";
      error = executionResult.error;
    } else {
      output = executionResult.output;
    }

    // 8. Output schema validation.
    if (status === "success" && output !== null && output !== undefined) {
      const outValidation = validateAgainstSchema(output, definition.outputSchema as any, "output");
      if (!outValidation.ok) {
        status = "output_validation_failure";
        error = toolError(ToolErrorCode.OutputValidationFailure, outValidation.errors.map((e) => e.message).join(" "), {
          details: { validationErrors: outValidation.errors },
        });
        output = null;
      }
    }

    // 9. Response size bound.
    const responseBytes = Buffer.byteLength(JSON.stringify(output), "utf8");
    if (this.options.maxResponseBytes !== null && status === "success" && responseBytes > this.options.maxResponseBytes) {
      status = "output_validation_failure";
      error = toolError(ToolErrorCode.InvalidArguments, `Response payload exceeds ${this.options.maxResponseBytes} bytes.`, {
        details: { responseBytes },
      });
      output = null;
    }

    const endTime = Date.now();

    // 10. Result provenance + 11. append-only audit.
    const provenance = {
      toolId: definition.id,
      toolVersion: definition.version,
      category: definition.category,
      riskLevel: policyEval.riskLevel,
      validationOutcome: argValidation.ok ? "passed" : "failed",
      policyDecision: policyEval.decision,
      approvalReference,
    };

    const result: ToolExecutionResult = {
      toolCallId: request.toolCallId,
      executionId: `exec_${crypto.randomUUID()}`,
      toolId: definition.id,
      toolName: definition.name,
      status,
      startTime,
      endTime,
      durationMs: endTime - startTime,
      output,
      error,
      provenance,
      approvalReference: approvalReference ?? null,
    };

    // Audit must not be bypassed by exceptions.
    try {
      this.audit.log(result, context, request);
    } catch (auditErr) {
      // Record audit failure in the result error but do not throw; the
      // execution itself completed. The audit failure is surfaced for the
      // trusted operator.
      if (!error) {
        error = toolError(ToolErrorCode.ExecutionFailure, `Audit record failed: ${auditErr instanceof Error ? auditErr.message : String(auditErr)}`, {
          details: { auditFailure: true },
        });
        result.status = "execution_failure";
        result.error = error;
      }
    }

    // Clear in-flight tracking.
    this.inFlight.delete(request.toolCallId);

    return result;
  }

  /** Begin a new turn: resets call budget and duration tracking. */
  beginTurn(): void {
    this.callCount = 0;
    this.turnStartTime = Date.now();
    this.inFlight.clear();
  }

  /** Cancel all in-flight executions. */
  cancelAll(): void {
    // In-flight promises are driven by their own AbortSignals; callers should
    // abort the signals they passed. This marks the turn for cancellation.
    this.inFlight.clear();
  }

  private buildContext(options: ExecuteOptions): ToolExecutionContext {
    const controller = options.cancellationSignal
      ? null
      : new AbortController();
    return {
      request: options.request,
      principal: options.principal,
      permissions: [...options.permissions],
      approvedCapabilities: [...options.approvedCapabilities],
      sessionId: options.sessionId,
      correlationId: options.correlationId,
      cancellationSignal: options.cancellationSignal ?? controller!.signal,
      deadline: options.deadline ?? null,
      auditMetadata: options.auditMetadata ?? {
        recordedAt: Date.now(),
        recordedBy: options.principal.id,
        provenance: "tool_execution_engine",
      },
    };
  }

  private validateEnvelope(request: ToolCallRequest): { code: string; message: string; retryable: boolean; details: Record<string, unknown> | null } | null {
    if (!request || typeof request !== "object") {
      return invalidArguments("Tool call request must be an object.");
    }
    if (typeof request.toolCallId !== "string" || request.toolCallId.length === 0) {
      return invalidArguments("toolCallId must be a non-empty string.");
    }
    if (typeof request.toolName !== "string" || request.toolName.length === 0) {
      return invalidArguments("toolName must be a non-empty string.");
    }
    if (!request.arguments || typeof request.arguments !== "object" || Array.isArray(request.arguments)) {
      return invalidArguments("arguments must be an object.");
    }
    if (typeof request.conversationId !== "string" || request.conversationId.length === 0) {
      return invalidArguments("conversationId must be a non-empty string.");
    }
    if (typeof request.turnId !== "string" || request.turnId.length === 0) {
      return invalidArguments("turnId must be a non-empty string.");
    }
    if (typeof request.timestamp !== "number" || !Number.isFinite(request.timestamp)) {
      return invalidArguments("timestamp must be a finite number.");
    }
    return null;
  }

  private validateContext(
    request: ToolCallRequest,
    options: ExecuteOptions,
  ): { code: string; message: string; retryable: boolean; details: Record<string, unknown> | null } | null {
    if (!options.principal || typeof options.principal.id !== "string") {
      return invalidPrincipal("unknown");
    }
    if (options.principal.type === "model") {
      // Model-generated "approval" claims are never trusted.
      if (options.approvedCapabilities.includes(request.toolName)) {
        return invalidArguments("Model-provided approval claims are not trusted.");
      }
    }
    // Never derive human approval from a model-generated field.
    if (request.providerRequestId && typeof request.providerRequestId !== "string") {
      return invalidArguments("providerRequestId must be a string.");
    }
    return null;
  }

  private requireApproval(
    request: ToolCallRequest,
    definition: ToolDefinition,
    context: ToolExecutionContext,
  ): { ok: boolean; reference: string | null; error: string | null } {
    // The model cannot self-approve. Approval must come from the trusted
    // application boundary via approvedCapabilities.
    if (context.principal.type === "model") {
      return { ok: false, reference: null, error: "Model principal cannot self-approve tool execution." };
    }
    if (!context.approvedCapabilities.includes(definition.id)) {
      return { ok: false, reference: null, error: `No trusted approval for tool "${definition.id}".` };
    }
    // Approval reference is the capability token itself in this design; the
    // trusted application has already validated it via ApprovalService.
    return { ok: true, reference: definition.id, error: null };
  }

  private runHandler(
    tool: { definition: ToolDefinition; handler: { execute(args: Record<string, unknown>, context: ToolExecutionContext): Promise<unknown> } },
    toolCallId: string,
    args: Record<string, unknown>,
    context: ToolExecutionContext,
    timeoutMs: number,
  ): Promise<{ ok: true; output: unknown } | { ok: false; status: ToolStatus; error: { code: string; message: string; retryable: boolean; details: Record<string, unknown> | null } }> {
    const inFlightPromise: Promise<{ ok: true; output: unknown } | { ok: false; status: ToolStatus; error: { code: string; message: string; retryable: boolean; details: Record<string, unknown> | null } }> = (async () => {
      try {
        const output = await tool.handler.execute(args, context);
        return { ok: true, output };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          ok: false,
          status: "execution_failure",
          error: executionFailure(tool.definition.id, message),
        };
      }
    })();

    this.inFlight.set(toolCallId, inFlightPromise);
    return inFlightPromise;
  }

  private async withTimeoutAndCancellation(
    promise: Promise<unknown>,
    timeoutMs: number,
    signal: AbortSignal | undefined,
  ): Promise<{ ok: true; output: unknown } | { ok: false; status: ToolStatus; error: { code: string; message: string; retryable: boolean; details: Record<string, unknown> | null } }> {
    let timeoutTimer: NodeJS.Timeout | null = null;
    const timeoutPromise = new Promise<{ ok: false; status: "timeout"; error: { code: string; message: string; retryable: boolean; details: Record<string, unknown> | null } }>((resolve) => {
      const settle = () => {
        if (timeoutTimer) clearTimeout(timeoutTimer);
        resolve({
          ok: false,
          status: "timeout",
          error: executionTimeout("tool", timeoutMs),
        });
      };
      if (signal) {
        if (signal.aborted) {
          settle();
          return;
        }
        const onAbort = () => {
          signal.removeEventListener("abort", onAbort);
          settle();
        };
        signal.addEventListener("abort", onAbort, { once: true });
      }
      timeoutTimer = setTimeout(settle, timeoutMs);
    });

    try {
      const result = await Promise.race([promise, timeoutPromise]);
      return result as any;
    } finally {
      if (timeoutTimer) clearTimeout(timeoutTimer);
    }
  }

  private failureResult(
    request: ToolCallRequest,
    options: ExecuteOptions,
    startTime: number,
    status: ToolStatus,
    error: { code: string; message: string; retryable: boolean; details: Record<string, unknown> | null },
    provenanceNote: string,
  ): ToolExecutionResult {
    const endTime = Date.now();
    const result: ToolExecutionResult = {
      toolCallId: request.toolCallId,
      executionId: `exec_${crypto.randomUUID()}`,
      toolId: "",
      toolName: request.toolName,
      status,
      startTime,
      endTime,
      durationMs: endTime - startTime,
      output: null,
      error,
      provenance: {
        toolId: "",
        toolVersion: "",
        category: "read",
        riskLevel: "low",
        validationOutcome: provenanceNote,
        policyDecision: "deny",
        approvalReference: null,
      },
      approvalReference: null,
    };
    try {
      this.audit.log(result, this.buildContext(options), request);
    } catch {
      // Audit failure must not mask the original failure.
    }
    return result;
  }
}
