// Typed conversational interface for Arcon.
//
// M17 Phase 1: the conversational interface boundary, feature flag default
// OFF, bounded conversation history, and cognitive-context boundary.
// M17 Phase 2: when explicitly enabled, `converse` connects through the
// existing NdjsonModelTransport to the persistent Python model worker for
// real local conversational inference.
//
// Guarantees (authority boundary, docs/ARCON_CORE_PRINCIPLE_v2.md):
// - Never calls Arcon.observe(): conversational input and cognitive
//   observation remain distinct operations.
// - Never mutates WorkingMemory, EpisodicMemory, SemanticMemory, goals, or
//   any Arcon store. Conversation history is application state only.
// - Never creates goals or subgoals; propose_subgoal remains marker-only
//   (M14c-E BLOCKED).
// - Never overrides DecisionSystem. The model is a conversational component
//   only; it does not authorize cognitive actions.
// - Never submits model outputs as cognitive decisions.
//
// The feature flag defaults OFF. When OFF, no Python worker starts, no GPU
// model loads, and no inference request runs. Invalid configuration degrades
// safely to disabled instead of breaking Arcon.

import { randomUUID } from "node:crypto";

import type { Observation } from "../core/types.js";
import type { EvidenceBundle, ReasoningResult } from "../cognition/reasoning/types.js";
import type { Goal } from "../cognition/goals/GoalSystem.js";
import type { CandidateActionType, EvaluatedCandidate } from "../cognition/decision/types.js";
import type { PersonaContext } from "../persona/contextCompiler.js";
import type { ToolCallBridge } from "./toolCallBridge.js";
import type { ToolDefinition } from "../tools/types.js";

import {
  buildCognitiveContext,
  serializeContext,
  parseProposalText,
  validateProposal,
  ShadowModeSession,
  type CognitiveContext,
  type ModelProposal,
  type ShadowResult,
} from "./adapter.js";
import type { LanguageModelCandidate } from "./languageIntegration.js";
import {
  DEFAULT_LANGUAGE_INTEGRATION_CONFIG,
  resolveLanguageIntegrationConfig,
  type LanguageIntegrationConfig,
} from "./languageIntegration.js";
import {
  ConversationHistory,
  type AddMessageResult,
  type ConversationMessage,
  type ConversationRole,
  type ConversationSnapshot,
} from "./conversationHistory.js";
import {
  createConversationalPrompt,
  serializePersonaContext,
  type ConversationalPromptOptions,
} from "./conversationalPrompt.js";
import {
  ModelWorker,
  resolveModelWorkerScript,
  resolveModelWorkerPythonPath,
  resolveAdapterPath,
} from "./modelWorker.js";

export interface ConversationRequest {
  conversationId: string;
  message: string;
}

export type ConversationStatus =
  | "ok"
  | "incomplete"
  | "error"
  | "disabled"
  | "context_unavailable"
  | "model_unavailable"
  | "model_loading"
  | "timeout"
  | "worker_failure"
  | "invalid_response"
  | "truncated_generation"
  | "invalid_configuration";

export interface ConversationResponse {
  conversationId: string;
  messageId: string;
  role: "assistant";
  content: string;
  status: ConversationStatus;
  languageIntegrationEnabled: boolean;
  model: LanguageModelCandidate;
  limitations: string[];
  error?: string;
  finishReason?: string;
  generationDurationMs?: number;
  promptTokens?: number;
  outputTokens?: number;
}

export interface CognitiveContextRequest {
  observation?: Observation;
  bundle?: EvidenceBundle | null;
  reasoningResults?: readonly ReasoningResult[];
  goals?: readonly Goal[];
  evaluatedCandidates?: readonly EvaluatedCandidate[];
}

export interface CognitiveContextResponseOk {
  ok: true;
  context: CognitiveContext;
  serialized: string;
}

export interface CognitiveContextResponseError {
  ok: false;
  reason: string;
}

export type CognitiveContextResponse = CognitiveContextResponseOk | CognitiveContextResponseError;

/** Read-only cognitive context provider: supplies genuine cognitive evidence
 * and reasoning results without triggering Arcon.observe() or mutating state. */
export type CognitiveContextProvider = (input?: {
  message: string;
  conversationId: string;
}) => Promise<{
  observation: Observation;
  bundle: EvidenceBundle | null;
  reasoningResults: readonly ReasoningResult[];
  personaContext?: PersonaContext | null;
} | null>;

const MAX_LIMITATIONS = 20;

function addLimitation(limitations: string[], message: string): void {
  if (limitations.length < MAX_LIMITATIONS) {
    limitations.push(message);
  }
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isSensoryModality(value: unknown): value is "audio" | "vision" | "other" {
  return value === "audio" || value === "vision" || value === "other";
}

function conversationAcknowledgment(enabled: boolean, model: LanguageModelCandidate): string {
  if (!enabled) {
    return "Language integration is disabled. Your message was recorded in conversation history. No model was consulted and no cognitive state was modified.";
  }
  return `Language integration is enabled for model '${model}'. Your message was recorded in conversation history; no cognitive state was modified.`;
}

export class LanguageInterface {
  private readonly config: LanguageIntegrationConfig;
  private readonly history: ConversationHistory;
  private readonly configError: string | null;
  private readonly cognitiveContextProvider: CognitiveContextProvider | null;
  private toolCallBridge: ToolCallBridge | null;
  private modelWorker: ModelWorker | null = null;
  private shadowSession: ShadowModeSession | null = null;
  private repoRoot: string;
  private toolDefinitions: ToolDefinition[] = [];

  constructor(opts?: {
    config?: Partial<LanguageIntegrationConfig> | null;
    history?: ConversationHistory | null;
    repoRoot?: string;
    /** Injected worker for testing; when omitted the worker is created lazily. */
    worker?: ModelWorker | null;
    /** Optional read-only cognitive context provider. Supplies genuine
     * EvidenceBundle + ReasoningResult without calling Arcon.observe(). */
    cognitiveContextProvider?: CognitiveContextProvider | null;
    /** Optional tool-calling bridge for production tool execution. When set,
     * converse() delegates to the bridge for the full tool-calling loop. */
    toolCallBridge?: ToolCallBridge | null;
    /** Tool definitions made available to the model in the conversational prompt. */
    toolDefinitions?: readonly ToolDefinition[] | null;
  }) {
    this.history = opts?.history ?? new ConversationHistory();
    this.repoRoot = opts?.repoRoot ?? process.cwd();
    this.modelWorker = opts?.worker ?? null;
    this.cognitiveContextProvider = opts?.cognitiveContextProvider ?? null;
    this.toolCallBridge = opts?.toolCallBridge ?? null;
    this.toolDefinitions = [...(opts?.toolDefinitions ?? [])];
    let resolved: LanguageIntegrationConfig;
    let error: string | null = null;
    try {
      resolved = resolveLanguageIntegrationConfig(opts?.config ?? null);
    } catch (err) {
      resolved = { ...DEFAULT_LANGUAGE_INTEGRATION_CONFIG, enabled: false };
      error = err instanceof Error ? err.message : String(err);
    }
    this.config = resolved;
    this.configError = error;
  }

  isEnabled(): boolean {
    return this.config.enabled === true;
  }

  getConfig(): LanguageIntegrationConfig {
    return { ...this.config };
  }

  getConfigError(): string | null {
    return this.configError;
  }

  getHistory(conversationId: string, limit?: number): readonly ConversationMessage[] {
    return this.history.getHistory(conversationId, limit);
  }

  getConversation(conversationId: string): ConversationSnapshot | undefined {
    return this.history.getConversation(conversationId);
  }

  listConversations(): readonly string[] {
    return this.history.listConversations();
  }

  /** Worker status diagnostics (read-only; no side effects). */
  getWorkerStatus() {
    if (!this.modelWorker) {
      return { state: "idle" as const, running: false, loaded: false, model: this.config.model, loadError: null };
    }
    return this.modelWorker.getStatus();
  }

  /** Configure the model-visible tool definitions. These are passed to the
   * conversational prompt builder so the model can see available tools.
   * Callable only through the trusted application boundary. */
  setToolDefinitions(definitions: readonly ToolDefinition[]): void {
    this.toolDefinitions = [...definitions];
  }

  /** Inject the tool-calling bridge into this LanguageInterface. Enables
   * the full tool-calling loop in converse(). Callable only through the
   * trusted application boundary. */
  setToolCallBridge(bridge: ToolCallBridge): void {
    this.toolCallBridge = bridge;
  }

  /** Get the currently configured tool definitions (read-only copy). */
  getToolDefinitions(): readonly ToolDefinition[] {
    return [...this.toolDefinitions];
  }

  /**
   * Process a human conversation request. Never mutates cognitive state.
   *
   * Transaction policy:
   * 1. The user message is recorded in bounded conversation history first.
   * 2. When the feature flag is enabled, a conversational prompt is assembled
   *    from the identity contract + history + current message and sent to the
   *    persistent Python model worker through NdjsonModelTransport.
   * 3. The assistant message is appended only after successful response
   *    validation. Failed or incomplete generations are not stored as
   *    successful assistant messages.
   * 4. Never calls Arcon.observe(); never writes to any Arcon store.
   */
  async converse(request: ConversationRequest): Promise<ConversationResponse> {
    const limitations: string[] = [];

    if (
      !request ||
      typeof request !== "object" ||
      !isNonEmptyString(request.conversationId)
    ) {
      addLimitation(
        limitations,
        "Invalid conversation request: conversationId must be a non-empty string.",
      );
      return {
        conversationId: typeof request?.conversationId === "string" ? request.conversationId : "",
        messageId: randomUUID(),
        role: "assistant",
        content: "I could not process that message. Please provide a valid conversation and message.",
        status: "error",
        languageIntegrationEnabled: this.config.enabled,
        model: this.config.model,
        limitations,
        error: "invalid_request",
      };
    }

    // Record the user message in bounded conversation history only. This is
    // application state, not an Arcon observation, and never calls Arcon.observe().
    const added = this.history.addMessage(request.conversationId, "user", request.message);
    if (added.reason === "invalid_message") {
      addLimitation(limitations, "User message was not recorded: invalid message.");
      return {
        conversationId: request.conversationId,
        messageId: randomUUID(),
        role: "assistant",
        content: "I could not record that message. Please provide a non-empty message.",
        status: "error",
        languageIntegrationEnabled: this.config.enabled,
        model: this.config.model,
        limitations,
        error: "invalid_message",
      };
    }
    const userMessageId = added.message?.id ?? randomUUID();

    // Feature flag default OFF: when disabled, no model is consulted and no
    // inference runs. Deterministic Arcon is unaffected.
    if (!this.isEnabled()) {
      if (this.configError !== null) {
        addLimitation(limitations, `Language integration disabled due to configuration error: ${this.configError}`);
      }
      addLimitation(limitations, "language_integration_disabled");
      return {
        conversationId: request.conversationId,
        messageId: userMessageId,
        role: "assistant",
        content: conversationAcknowledgment(false, this.config.model),
        status: "disabled",
        languageIntegrationEnabled: false,
        model: this.config.model,
        limitations,
      };
    }

    // Invalid configuration (caught at construction) degrades safely.
    if (this.configError !== null) {
      addLimitation(limitations, `Language integration disabled due to configuration error: ${this.configError}`);
      return {
        conversationId: request.conversationId,
        messageId: userMessageId,
        role: "assistant",
        content: "Language integration is enabled but the configuration is invalid. No model was consulted.",
        status: "invalid_configuration",
        languageIntegrationEnabled: this.config.enabled,
        model: this.config.model,
        limitations,
        error: this.configError,
      };
    }

    // When a ToolCallBridge is configured, delegate to it for the full
    // tool-calling loop. The bridge calls converseDirect() internally to
    // avoid recursion. Store the final assistant response after the bridge
    // returns so intermediate tool-call responses are not persisted.
    if (this.toolCallBridge) {
      const response = await this.toolCallBridge.converse(request);
      const assistantAdded = this.history.addMessage(
        request.conversationId,
        "assistant",
        response.content,
      );
      if (assistantAdded.reason === "invalid_message") {
        addLimitation(limitations, "Assistant response was not recorded: invalid message.");
      }
      return response;
    }

    return this.converseDirect(request, userMessageId, limitations);
  }

  /**
   * Direct conversational model call without tool-calling delegation.
   * Used by ToolCallBridge for initial and follow-up turns to avoid
   * infinite recursion through converse().
   * Public for ToolCallBridge internal use; application code should call
   * converse() instead.
   *
   * @param storeInHistory - When false, the assistant response is not
   *   appended to conversation history. Used by ToolCallBridge for
   *   intermediate turns so only the final response is stored.
   */
  async converseDirect(
    request: ConversationRequest,
    userMessageId: string,
    limitations: string[],
    storeInHistory = true,
  ): Promise<ConversationResponse> {
    // Lazily create and start the worker on first inference request.
    try {
      const worker = await this.ensureModelWorker();

      // Assemble the conversational prompt from the identity contract,
      // bounded conversation history, and the current user message. When
      // enabled, fetch live cognitive context first so the model response is
      // grounded in real cognitive state rather than invention.
      const history = this.history.getHistory(request.conversationId);
      let cognitiveContextAvailable = false;
      let cognitiveContextSerialized: string | null = null;
      let personaContextAvailable = false;
      let personaContextSerialized: string | null = null;
      if (this.isEnabled()) {
        if (!this.cognitiveContextProvider) {
          return {
            conversationId: request.conversationId,
            messageId: userMessageId,
            role: "assistant",
            content: "Language integration is enabled but no cognitive context provider is configured. Real cognitive evidence is required before the model can be consulted.",
            status: "context_unavailable",
            languageIntegrationEnabled: this.config.enabled,
            model: this.config.model,
            limitations: ["cognitive_context_unavailable: no provider configured"],
          };
        }
        let cognitive: {
          observation: Observation;
          bundle: EvidenceBundle | null;
          reasoningResults: readonly ReasoningResult[];
          personaContext?: PersonaContext | null;
        } | null = null;
        try {
          cognitive = await this.cognitiveContextProvider({
            message: request.message,
            conversationId: request.conversationId,
          });
        } catch {
          // Provider failure: context is unavailable, do not fabricate.
        }
        if (cognitive) {
          const ctx = this.requestCognitiveContext({
            observation: cognitive.observation,
            bundle: cognitive.bundle,
            reasoningResults: cognitive.reasoningResults,
          });
          if (ctx.ok) {
            cognitiveContextAvailable = true;
            cognitiveContextSerialized = ctx.serialized;
          }
          if (cognitive.personaContext) {
            personaContextAvailable = true;
            personaContextSerialized = serializePersonaContext(cognitive.personaContext);
          }
        }
        if (!cognitiveContextAvailable) {
          return {
            conversationId: request.conversationId,
            messageId: userMessageId,
            role: "assistant",
            content: "Cognitive context is unavailable. Real cognitive evidence is required before the model can be consulted.",
            status: "context_unavailable",
            languageIntegrationEnabled: this.config.enabled,
            model: this.config.model,
            limitations: ["cognitive_context_unavailable: provider returned no context"],
          };
        }
      }
      const prompt = createConversationalPrompt(request.message, history as unknown as readonly { role: "user" | "assistant"; content: string }[], {
        model: this.config.model,
        cognitiveContextAvailable,
        personaContextAvailable,
        maxHistoryTurns: 10,
        ...(cognitiveContextSerialized !== null ? { cognitiveContext: cognitiveContextSerialized } : {}),
        ...(personaContextSerialized !== null ? { personaContext: personaContextSerialized } : {}),
        ...(this.toolDefinitions.length > 0 ? { tools: this.toolDefinitions } : {}),
      });

      // Run inference through the transport. The worker serializes requests,
      // so concurrent calls are safely queued.
      const result = await worker.chat(prompt.prompt);

      // Response validation: empty output is invalid.
      if (result.text.length === 0) {
        addLimitation(limitations, "Model returned an empty response.");
        return {
          conversationId: request.conversationId,
          messageId: userMessageId,
          role: "assistant",
          content: "I received an empty response from the model. Please try again.",
          status: "invalid_response",
          languageIntegrationEnabled: this.config.enabled,
          model: this.config.model,
          limitations,
          error: "empty_output",
          finishReason: result.finishReason,
          generationDurationMs: result.generationDurationMs,
          ...(result.promptTokens !== undefined ? { promptTokens: result.promptTokens } : {}),
          ...(result.outputTokens !== undefined ? { outputTokens: result.outputTokens } : {}),
        };
      }

      // Truncated generation (hit the token cap) is not clean termination.
      if (result.finishReason === "hit_max_new_tokens") {
        addLimitation(limitations, "Generation reached the token limit; output is incomplete.");
        return {
          conversationId: request.conversationId,
          messageId: userMessageId,
          role: "assistant",
          content: result.text,
          status: "truncated_generation",
          languageIntegrationEnabled: this.config.enabled,
          model: this.config.model,
          limitations,
          finishReason: result.finishReason,
          generationDurationMs: result.generationDurationMs,
          ...(result.promptTokens !== undefined ? { promptTokens: result.promptTokens } : {}),
          ...(result.outputTokens !== undefined ? { outputTokens: result.outputTokens } : {}),
        };
      }

      // Successful generation: append the assistant message to history only
      // after validation passes. When storeInHistory is false (bridge
      // intermediate turns), skip storage so only the final response is kept.
      if (storeInHistory) {
        const assistantAdded = this.history.addMessage(
          request.conversationId,
          "assistant",
          result.text,
        );
        if (assistantAdded.reason === "invalid_message") {
          addLimitation(limitations, "Assistant response was not recorded: invalid message.");
        }
      }

      return {
        conversationId: request.conversationId,
        messageId: userMessageId,
        role: "assistant",
        content: result.text,
        status: "ok",
        languageIntegrationEnabled: this.config.enabled,
        model: this.config.model,
        limitations,
        finishReason: result.finishReason,
        generationDurationMs: result.generationDurationMs,
        ...(result.promptTokens !== undefined ? { promptTokens: result.promptTokens } : {}),
        ...(result.outputTokens !== undefined ? { outputTokens: result.outputTokens } : {}),
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const lower = message.toLowerCase();

      let status: ConversationStatus = "worker_failure";
      let content: string;
      if (lower.includes("timeout")) {
        status = "timeout";
        content = "The model took too long to respond. Please try again.";
      } else if (lower.includes("not loaded") || lower.includes("not started") || lower.includes("model not available")) {
        status = "model_unavailable";
        content = "The model is not available. Please try again later.";
      } else if (lower.includes("spawn failed") || lower.includes("exited") || lower.includes("worker")) {
        status = "worker_failure";
        content = "The model worker failed. Please try again later.";
      } else if (lower.includes("initialize failed") || lower.includes("load")) {
        status = "model_unavailable";
        content = "The model could not be loaded. Please try again later.";
      } else {
        content = "I could not generate a response at this time. Please try again.";
      }

      addLimitation(limitations, `inference_error: ${message}`);
      return {
        conversationId: request.conversationId,
        messageId: userMessageId,
        role: "assistant",
        content,
        status,
        languageIntegrationEnabled: this.config.enabled,
        model: this.config.model,
        limitations,
        error: status,
      };
    }
  }

  /** Lazily create, start, and load the model worker. One worker per instance. */
  private async ensureModelWorker(): Promise<ModelWorker> {
    // Allow injection (e.g. for testing) without spawning a real worker.
    if (this.modelWorker) {
      return this.modelWorker;
    }

    const adapterPath = resolveAdapterPath(this.repoRoot, this.config.model);
    const scriptPath = resolveModelWorkerScript(this.repoRoot);
    const pythonPath = resolveModelWorkerPythonPath(this.repoRoot);

    this.modelWorker = new ModelWorker({
      pythonPath: process.env.ARCON_PYTHON_PATH ?? pythonPath,
      scriptPath,
      adapterPath,
      model: this.config.model,
      timeoutMs: 120_000,
      maxNewTokens: 256,
      logger: (msg) => console.error(msg),
    });

    return this.modelWorker;
  }

  /**
   * Gracefully shut down the model worker. Idempotent. Called by the
   * application on shutdown to avoid orphaned Python processes.
   */
  async shutdown(): Promise<void> {
    if (this.modelWorker) {
      await this.modelWorker.shutdown();
      this.modelWorker = null;
    }
  }

  /**
   * Request a structured cognitive proposal from the model worker (shadow mode).
   * Builds a bounded cognitive context from the supplied request, sends a
   * `propose` message to the worker, and strictly validates the returned
   * proposal against the context. Proposals are never executed by
   * DecisionSystem — this is a read-only shadow path for analysis.
   * Returns an error (never a fabricated proposal) when validation fails.
   */
  async propose(
    request: CognitiveContextRequest,
    /** Optional correlated deterministic candidate type. When supplied,
     * passed to ShadowModeSession.propose() so deterministicAgreement can be
     * non-null. Defaults to null (no correlated decision). */
    deterministicCandidateType?: CandidateActionType | null,
  ): Promise<{
    ok: boolean;
    proposal: ModelProposal | null;
    reason?: string;
    parsed?: "direct" | "extracted" | "failed";
    rawText?: string;
    latencyMs?: number;
    deterministicAgreement?: boolean | null;
  }> {
    if (!this.isEnabled()) {
      return { ok: false, proposal: null, reason: "language_integration_disabled" };
    }

    const ctx = this.requestCognitiveContext(request);
    if (!ctx.ok) {
      return { ok: false, proposal: null, reason: ctx.reason };
    }

    try {
      const worker = await this.ensureModelWorker();
      if (!this.shadowSession) {
        this.shadowSession = new ShadowModeSession({ enabled: true, transport: worker });
      }
      const result = await this.shadowSession.propose(ctx.context, deterministicCandidateType ?? null);
      switch (result.status) {
        case "disabled":
          return { ok: false, proposal: null, reason: "shadow_mode_disabled" };
        case "transport_error":
          return {
            ok: false,
            proposal: null,
            reason: result.reason ?? "transport_error",
          };
        case "rejected":
          return {
            ok: false,
            proposal: null,
            reason: result.reason ?? "proposal_rejected",
            ...(result.latencyMs !== undefined ? { latencyMs: result.latencyMs } : {}),
          };
        case "accepted":
          return {
            ok: true,
            proposal: result.proposal,
            ...(result.latencyMs !== undefined ? { latencyMs: result.latencyMs } : {}),
            deterministicAgreement: result.agreesWithDeterministic,
          };
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return { ok: false, proposal: null, reason: message };
    }
  }

  /**
   * Boundary for a later phase: assemble a bounded cognitive context snapshot
   * by reusing the existing buildCognitiveContext / serializeContext
   * contracts. Nothing here duplicates the serializer; it is a thin typed
   * wrapper. Returns an error (never invented content) when the required
   * observation is unavailable.
   */
  requestCognitiveContext(input: CognitiveContextRequest): CognitiveContextResponse {
    if (
      !input ||
      typeof input !== "object" ||
      !input.observation ||
      typeof input.observation !== "object" ||
      !isNonEmptyString(input.observation.id) ||
      !isSensoryModality(input.observation.modality) ||
      typeof input.observation.timestamp !== "number" ||
      !Number.isFinite(input.observation.timestamp) ||
      !Array.isArray(input.observation.features)
    ) {
      return {
        ok: false,
        reason: "cognitive_context requires a valid observation (id, finite timestamp, features array)",
      };
    }

    try {
      const buildInput: {
        observation: Observation;
        bundle?: EvidenceBundle | null;
        reasoningResults?: readonly ReasoningResult[];
        goals?: readonly Goal[];
        evaluatedCandidates?: readonly EvaluatedCandidate[];
      } = { observation: input.observation };
      if (input.bundle !== undefined) buildInput.bundle = input.bundle;
      if (input.reasoningResults !== undefined) buildInput.reasoningResults = input.reasoningResults;
      if (input.goals !== undefined) buildInput.goals = input.goals;
      if (input.evaluatedCandidates !== undefined) buildInput.evaluatedCandidates = input.evaluatedCandidates;
      const context = buildCognitiveContext(buildInput);
      return {
        ok: true,
        context,
        serialized: serializeContext(context),
      };
    } catch (err) {
      return {
        ok: false,
        reason: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
export { ConversationHistory };

export type { ConversationRole, ConversationMessage, ConversationSnapshot, AddMessageResult };

export type { LanguageModelCandidate } from "./languageIntegration.js";
export { resolveLanguageIntegrationConfig } from "./languageIntegration.js";
export type { ModelProposal };
