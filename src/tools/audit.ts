// Append-only execution audit log.
//
// Records every tool execution with provenance. Not writable or editable by
// the language model. Argument representations are redacted/hashed to avoid
// logging private persona content.

import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";

import type { ToolExecutionResult, ToolExecutionContext, ToolCallRequest } from "./types.js";

export interface AuditEntry {
  executionId: string;
  toolCallId: string;
  toolId: string;
  toolName: string;
  toolVersion: string;
  category: string;
  riskLevel: string;
  requestTimestamp: number;
  startTime: number;
  endTime: number;
  durationMs: number;
  status: string;
  principalId: string;
  principalType: string;
  sessionId: string;
  correlationId: string;
  validationOutcome: string;
  policyDecision: string;
  approvalReference: string | null;
  errorCode: string | null;
  outputHash: string | null;
  redactedArgs: Record<string, unknown> | null;
  provenanceReferences: readonly string[];
}

export interface AuditOptions {
  /** Directory for the append-only audit JSONL file. */
  logDir: string;
  /** File name (default "tool_execution_audit.jsonl"). */
  fileName?: string;
  /** Whether to hash argument values instead of recording them raw. */
  redactArgs?: boolean;
}

function stableHash(value: unknown): string {
  let str: string;
  try {
    str = JSON.stringify(value);
  } catch {
    str = String(value);
  }
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash |= 0;
  }
  return `h_${Math.abs(hash).toString(16)}`;
}

export class AuditLogger {
  private readonly logPath: string;
  private readonly redactArgs: boolean;

  constructor(options: AuditOptions) {
    mkdirSync(options.logDir, { recursive: true });
    this.logPath = join(options.logDir, options.fileName ?? "tool_execution_audit.jsonl");
    this.redactArgs = options.redactArgs ?? true;
  }

  /** Append an audit record for a completed execution. Throws if the record
   * cannot be persisted (callers must treat audit failure as fatal). */
  log(result: ToolExecutionResult, context: ToolExecutionContext, request: ToolCallRequest): void {
    const entry: AuditEntry = {
      executionId: result.executionId,
      toolCallId: result.toolCallId,
      toolId: result.toolId,
      toolName: result.toolName,
      toolVersion: result.provenance.toolVersion,
      category: result.provenance.category,
      riskLevel: result.provenance.riskLevel,
      requestTimestamp: result.startTime - (result.durationMs ?? 0),
      startTime: result.startTime,
      endTime: result.endTime,
      durationMs: result.durationMs,
      status: result.status,
      principalId: context.principal.id,
      principalType: context.principal.type,
      sessionId: context.sessionId,
      correlationId: context.correlationId,
      validationOutcome: result.provenance.validationOutcome,
      policyDecision: result.provenance.policyDecision,
      approvalReference: result.approvalReference,
      errorCode: result.error?.code ?? null,
      outputHash: result.output !== null ? stableHash(result.output) : null,
      redactedArgs: this.redactArgs ? this.redactArguments(request.arguments) : null,
      provenanceReferences: [],
    };
    const line = JSON.stringify(entry) + "\n";
    appendFileSync(this.logPath, line, "utf8");
  }

  private redactArguments(args: Record<string, unknown>): Record<string, unknown> | null {
    if (!args || Object.keys(args).length === 0) return null;
    const redacted: Record<string, unknown> = {};
    const sensitiveKeys = new Set([
      "password", "secret", "token", "key", "credential", "path", "filePath",
      "address", "phone", "email", "financial", "health", "medical",
      "governmentId", "socialSecurity", "homeLocation",
    ]);
    for (const [key, value] of Object.entries(args)) {
      if (sensitiveKeys.has(key.toLowerCase())) {
        redacted[key] = "<redacted>";
      } else if (typeof value === "string") {
        redacted[key] = value.length > 64 ? `${value.slice(0, 64)}…[truncated]` : value;
      } else {
        redacted[key] = stableHash(value);
      }
    }
    return redacted;
  }

  /** Read all audit entries (read-only diagnostic). */
  readEntries(): AuditEntry[] {
    if (!existsSync(this.logPath)) return [];
    const content = readFileSync(this.logPath, "utf8");
    const entries: AuditEntry[] = [];
    for (const line of content.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        entries.push(JSON.parse(line) as AuditEntry);
      } catch {
        // Skip torn/corrupt lines rather than failing the whole log.
      }
    }
    return entries;
  }
}
