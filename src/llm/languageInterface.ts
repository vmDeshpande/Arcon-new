// Typed conversational interface for Arcon.
//
// M17 Phase 1: the smallest conversational interface compatible with the
// existing architecture. It accepts human conversation input, maintains a
// bounded conversation history, exposes the language-integration feature
// flag, and defines the boundary through which a later phase can request
// bounded cognitive context.
//
// Guarantees (authority boundary, docs/ARCON_CORE_PRINCIPLE_v2.md):
// - Never calls Arcon.observe(): conversational input and cognitive
//   observation remain distinct operations.
// - Never calls the Python model worker or NdjsonModelTransport: no model
//   execution in this phase.
// - Never mutates WorkingMemory, EpisodicMemory, SemanticMemory, goals, or
//   any Arcon store. Conversation history is application state only.
// - Never creates goals or subgoals; propose_subgoal remains marker-only
//   (M14c-E BLOCKED).
// - Never overrides DecisionSystem. The model is not connected in this phase.
//
// The feature flag defaults OFF. When OFF, Arcon's deterministic cognitive
// runtime operates exactly as before. Invalid configuration degrades safely
// to disabled instead of breaking Arcon.

import { randomUUID } from "node:crypto";

import {
  buildCognitiveContext,
  serializeContext,
  type CognitiveContext,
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

export interface ConversationRequest {
  conversationId: string;
  message: string;
}

export interface ConversationResponse {
  conversationId: string;
  messageId: string;
  role: "assistant";
  content: string;
  status: "ok" | "incomplete" | "error" | "disabled";
  languageIntegrationEnabled: boolean;
  model: LanguageModelCandidate;
  limitations: string[];
  error?: string;
}

export interface CognitiveContextRequest {
  observation: {
    id: string;
    modality: string;
    timestamp: number;
    features: number[];
    source: string;
  };
  bundle?: unknown;
  reasoningResults?: readonly unknown[];
  goals?: readonly unknown[];
  evaluatedCandidates?: readonly unknown[];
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
  return `Language integration is enabled for model '${model}' but response generation is not yet implemented in Phase 1. Your message was recorded in conversation history; no model was consulted and no cognitive state was modified.`;
}

export class LanguageInterface {
  private readonly config: LanguageIntegrationConfig;
  private readonly history: ConversationHistory;
  private readonly configError: string | null;

  constructor(opts?: { config?: Partial<LanguageIntegrationConfig> | null; history?: ConversationHistory | null }) {
    this.history = opts?.history ?? new ConversationHistory();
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

  /** Process a human conversation request. Never mutates cognitive state. */
  converse(request: ConversationRequest): ConversationResponse {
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
    // cognitive context is assembled. Deterministic Arcon is unaffected.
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

    // Phase 1: language integration is enabled but response generation and
    // model execution are intentionally not connected. No model worker or
    // transport is invoked; no cognitive proposal is generated.
    addLimitation(limitations, "response_generation_not_implemented_phase_1");
    return {
      conversationId: request.conversationId,
      messageId: userMessageId,
      role: "assistant",
      content: conversationAcknowledgment(true, this.config.model),
      status: "incomplete",
      languageIntegrationEnabled: true,
      model: this.config.model,
      limitations,
    };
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
      const context = buildCognitiveContext({
        observation: {
          id: input.observation.id,
          modality: input.observation.modality,
          timestamp: input.observation.timestamp,
          features: input.observation.features,
          source: input.observation.source,
        },
        bundle: input.bundle as never,
        reasoningResults: input.reasoningResults as never,
        goals: input.goals as never,
        evaluatedCandidates: input.evaluatedCandidates as never,
      });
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
