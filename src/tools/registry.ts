// Tool registry: explicit, allowlisted tool registration and lookup.
//
// The registry does not execute operations. Handlers are registered separately
// and invoked by the ToolExecutor after policy and approval checks.

import type {
  ToolDefinition,
  ToolCategory,
  RiskLevel,
  ToolExecutionContext,
  ToolRegistryOptions,
} from "./types.js";
import { ToolErrorCode, toolError, unknownTool, toolUnavailable } from "./errors.js";

export interface RegisteredTool {
  definition: ToolDefinition;
  handler: ToolHandler;
  registeredAt: number;
}

export interface ToolHandler {
  /** Execute the tool with validated arguments and context. Returns raw output. */
  execute(
    args: Record<string, unknown>,
    context: ToolExecutionContext,
  ): Promise<unknown>;
}

export interface ToolRegistryOptionsResolved {
  defaultTimeoutMs: number;
  maxCallsPerTurn: number | null;
  maxExecutionMs: number | null;
  maxRequestBytes: number | null;
  maxResponseBytes: number | null;
}

export class ToolRegistry {
  private readonly tools = new Map<string, RegisteredTool>();
  private readonly options: ToolRegistryOptionsResolved;

  constructor(options: ToolRegistryOptions = {}) {
    this.options = {
      defaultTimeoutMs: options.defaultTimeoutMs ?? 30_000,
      maxCallsPerTurn: options.maxCallsPerTurn ?? null,
      maxExecutionMs: options.maxExecutionMs ?? null,
      maxRequestBytes: options.maxRequestBytes ?? null,
      maxResponseBytes: options.maxResponseBytes ?? null,
    };
  }

  /** Register a tool. Throws on duplicate name or ID. */
  register(definition: ToolDefinition, handler: ToolHandler): void {
    if (!definition.id || typeof definition.id !== "string") {
      throw new Error("Tool definition must have a non-empty string id.");
    }
    if (!definition.name || typeof definition.name !== "string") {
      throw new Error("Tool definition must have a non-empty string name.");
    }
    if (this.tools.has(definition.id)) {
      throw new Error(`Duplicate tool ID: ${definition.id}.`);
    }
    if (!handler || typeof handler.execute !== "function") {
      throw new Error(`Tool ${definition.id} must have a valid handler.`);
    }
    this.tools.set(definition.id, {
      definition,
      handler,
      registeredAt: Date.now(),
    });
  }

  /** Unregister a tool by ID. Returns true if removed. */
  unregister(toolId: string): boolean {
    return this.tools.delete(toolId);
  }

  /** Retrieve a registered tool by ID. */
  get(toolId: string): RegisteredTool | undefined {
    return this.tools.get(toolId);
  }

  /** Check whether a tool is registered. */
  has(toolId: string): boolean {
    return this.tools.has(toolId);
  }

  /** List all registered tool definitions. */
  listDefinitions(): ToolDefinition[] {
    return [...this.tools.values()].map((entry) => entry.definition);
  }

  /** List tool definitions permitted for a model/provider. */
  listModelDefinitions(opts?: {
    /** Only include tools explicitly available to the model. */
    modelOnly?: boolean;
    /** Only include a given category. */
    category?: ToolCategory;
  }): ToolDefinition[] {
    let result = [...this.tools.values()].map((entry) => entry.definition);
    if (opts?.modelOnly === true) {
      result = result.filter((def) => def.availableToModel === true);
    }
    if (opts?.category) {
      result = result.filter((def) => def.category === opts.category);
    }
    return result;
  }

  /** Validate tool availability for a given name. */
  validateAvailability(toolName: string): { ok: true; tool: RegisteredTool } | { ok: false; error: string } {
    const tool = this.tools.get(toolName);
    if (!tool) {
      return { ok: false, error: `Unknown tool: ${toolName}.` };
    }
    if (!tool.definition.availableToModel) {
      return {
        ok: false,
        error: `Tool "${toolName}" is not available to the calling model/provider.`,
      };
    }
    return { ok: true, tool };
  }

  /** Resolve effective options (merged with per-tool overrides where present). */
  getOptions(): ToolRegistryOptionsResolved {
    return { ...this.options };
  }

  size(): number {
    return this.tools.size;
  }
}
