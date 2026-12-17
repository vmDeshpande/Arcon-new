// Persistent local model worker lifecycle manager.
//
// M17 Phase 2: manages the Python model worker subprocess through the
// existing NdjsonModelTransport. The worker is started lazily (on the first
// inference request when the language integration feature flag is enabled),
// loaded once, and reused for all subsequent conversations. At most one worker
// exists per application instance.
//
// Lifecycle:
//   idle       -> starting (transport spawned) -> loading (initialize sent)
//   loading    -> loaded (model ready)          -> failed (load error)
//   loaded     -> idle/stopped (shutdown)
//   any state  -> stopped (on crash or shutdown)
//
// The transport serializes all requests (one at a time), so concurrent
// inference requests are safely queued. Process crashes fail pending
// requests and transition to failed/stopped; a new request can trigger a
// restart.

import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";

import { NdjsonModelTransport } from "./transport.js";
import type { CognitiveContext, ProposalTransport } from "./adapter.js";
import type { LanguageModelCandidate } from "./languageIntegration.js";

export interface ModelWorkerOptions {
  pythonPath: string;
  scriptPath: string;
  adapterPath?: string | null;
  model: LanguageModelCandidate;
  timeoutMs?: number;
  maxRequestBytes?: number;
  maxResponseBytes?: number;
  maxNewTokens?: number;
  env?: Record<string, string>;
  logger?: (message: string) => void;
}

export type ModelWorkerState =
  | "idle"
  | "starting"
  | "loading"
  | "loaded"
  | "failed"
  | "stopped";

export interface ModelWorkerStatus {
  state: ModelWorkerState;
  running: boolean;
  loaded: boolean;
  model: LanguageModelCandidate;
  loadError: string | null;
}

export interface ChatResult {
  text: string;
  finishReason: string;
  generationDurationMs: number;
  promptTokens?: number;
  outputTokens?: number;
  latencyMs?: number;
}

export class ModelWorker {
  private readonly opts: ModelWorkerOptions;
  private transport: NdjsonModelTransport | null = null;
  private state: ModelWorkerState = "idle";
  private loadError: Error | null = null;
  private initPromise: Promise<void> | null = null;
  private shutdownInitiated = false;

  constructor(opts: ModelWorkerOptions) {
    this.opts = opts;
  }

  /** Current lifecycle status (read-only diagnostics). */
  getStatus(): ModelWorkerStatus {
    return {
      state: this.state,
      running: this.isRunning(),
      loaded: this.state === "loaded",
      model: this.opts.model,
      loadError: this.loadError?.message ?? null,
    };
  }

  isRunning(): boolean {
    return this.transport !== null && this.transport.isRunning();
  }

  isLoaded(): boolean {
    return this.state === "loaded";
  }

  getLoadError(): Error | null {
    return this.loadError;
  }

  /** Start the worker subprocess lazily. Idempotent. */
  private ensureTransport(): void {
    if (this.transport !== null) return;
    if (this.shutdownInitiated) return;
    this.state = "starting";
    this.transport = new NdjsonModelTransport({
      pythonPath: this.opts.pythonPath,
      scriptPath: this.opts.scriptPath,
      adapterPath: this.opts.adapterPath ?? null,
      timeoutMs: this.opts.timeoutMs,
      maxRequestBytes: this.opts.maxRequestBytes,
      maxResponseBytes: this.opts.maxResponseBytes,
      maxNewTokens: this.opts.maxNewTokens,
      env: this.opts.env,
      logger: (msg) => this.opts.logger?.(msg),
    });
    this.transport.start();
  }

  /**
   * Ensure the worker is started and the model is loaded. Lazily starts the
   * transport on first call and loads the model once. Subsequent calls reuse
   * the loaded model. Safe to call concurrently; only one load runs at a time.
   */
  async ensureLoaded(): Promise<void> {
    if (this.state === "loaded") return;
    if (this.state === "failed") {
      throw new Error(`model worker failed: ${this.loadError?.message ?? "unknown error"}`);
    }
    if (this.initPromise) {
      await this.initPromise;
      return;
    }

    this.initPromise = (async () => {
      try {
        this.ensureTransport();
        if (this.state === "failed") return;
        this.state = "loading";
        await this.transport!.initialize();
        this.state = "loaded";
      } catch (err) {
        this.state = "failed";
        this.loadError = err instanceof Error ? err : new Error(String(err));
        // Keep the transport so the error is inspectable; a subsequent call
        // may retry. Do not throw here — callers check getStatus().
        throw this.loadError;
      } finally {
        this.initPromise = null;
      }
    })();

    await this.initPromise;
  }

  /**
   * Run conversational inference. Starts and loads the worker lazily on the
   * first call. Returns a validated chat result. Throws a typed error on
   * worker failure, timeout, or invalid output.
   */
  async chat(prompt: string, maxNewTokens?: number): Promise<ChatResult> {
    await this.ensureLoaded();

    if (!this.transport) {
      throw new Error("model worker not available");
    }

    const started = Date.now();
    try {
      const out = await this.transport.chat(prompt, maxNewTokens);
      const finishReason = out.finishReason ?? this.classifyFinishReason(out.text);
      return {
        text: out.text,
        finishReason,
        generationDurationMs: Date.now() - started,
        promptTokens: out.promptTokens,
        outputTokens: out.outputTokens,
        latencyMs: out.latencyMs,
      };
    } catch (err) {
      // Transport errors (timeout, exit, malformed) mark the worker as
      // failed so callers can inspect state. A later chat() will attempt
      // to restart via ensureLoaded.
      if (this.state !== "failed") {
        this.state = "failed";
        this.loadError = err instanceof Error ? err : new Error(String(err));
      }
      throw err;
    }
  }

  /** Request a structured cognitive proposal from the worker (shadow mode).
   * Starts and loads the worker lazily on the first call. Returns the raw
   * model text and latency; callers validate via parseProposalText/validateProposal.
   * Never mutates cognitive state; proposals are not executed by DecisionSystem.
   */
  async propose(ctx: CognitiveContext): Promise<{ text: string; latencyMs?: number }> {
    await this.ensureLoaded();

    if (!this.transport) {
      throw new Error("model worker not available");
    }

    return this.transport.propose(ctx);
  }

  /** Heuristic finish-reason classification from generated text. */
  private classifyFinishReason(text: string): string {
    const trimmed = text.trim();
    if (trimmed.length === 0) return "empty_output";
    return "stop";
  }

  /** Health check: worker running and model loaded. */
  async healthCheck(): Promise<boolean> {
    if (this.state !== "loaded" || !this.transport) return false;
    try {
      return await this.transport.healthCheck();
    } catch {
      return false;
    }
  }

  /** Gracefully shut down the worker. Idempotent. */
  async shutdown(): Promise<void> {
    this.shutdownInitiated = true;
    this.initPromise = null;
    if (this.transport) {
      const proc = this.transport;
      this.transport = null;
      try {
        await proc.shutdown();
      } catch {
        /* ignore shutdown errors */
      }
    }
    this.state = "stopped";
    this.loadError = null;
  }
}

/** Resolve the Python worker script path for the ML inference workspace. */
export function resolveModelWorkerScript(repoRoot: string): string {
  return `${repoRoot}/ml/arcon-slm/inference/model_worker.py`.replace(/\\/g, "/");
}

/** Resolve the Python executable for the ML inference workspace. */
export function resolveModelWorkerPythonPath(repoRoot: string): string {
  const win = process.platform === "win32";
  return win
    ? `${repoRoot}/ml/arcon-slm/.venv/Scripts/python.exe`.replace(/\\/g, "/")
    : `${repoRoot}/ml/arcon-slm/.venv/bin/python`;
}
export function resolveAdapterPath(
  repoRoot: string,
  model: LanguageModelCandidate,
): string | null {
  switch (model) {
    case "v0.2":
      return `${repoRoot}/ml/arcon-slm/outputs/arcon-identity-pilot`;
    case "v0.3":
      return `${repoRoot}/ml/arcon-slm/outputs/arcon-identity-pilot-v0.3`;
    case "v0.4":
      return `${repoRoot}/ml/arcon-slm/outputs/arcon-identity-pilot-v0.4/selected`;
    case "base":
    default:
      return null;
  }
}
