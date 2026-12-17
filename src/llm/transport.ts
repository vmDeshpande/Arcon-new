// Persistent NDJSON subprocess transport to the local Python model worker.
//
// Same envelope/patterns as src/infrastructure/PythonWorker.ts (protocol
// v1, requestId correlation, one JSON object per line), but isolated: this
// process only does model inference, never perception. Protocol traffic
// uses stdin/stdout only; Python diagnostics go to stderr and are forwarded
// to the optional logger callback. Requests are serialized (the model
// generates one proposal at a time).

import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";

import type { CognitiveContext, ProposalTransport } from "./adapter.js";
import { serializeContext } from "./adapter.js";

interface WorkerRequest {
  protocolVersion: 1;
  requestId: string;
  type: string;
  timestamp: number;
  payload: unknown;
}

interface WorkerResponse {
  protocolVersion: number;
  requestId: string;
  type: string;
  timestamp: number;
  success: boolean;
  payload?: {
    text?: string;
    latencyMs?: number;
    status?: string;
    finishReason?: string;
    promptTokens?: number;
    outputTokens?: number;
  } | null;
  error?: string | null;
}

export interface NdjsonModelTransportOptions {
  pythonPath: string;
  scriptPath: string;
  adapterPath?: string | null;
  timeoutMs?: number;
  maxRequestBytes?: number;
  maxResponseBytes?: number;
  maxNewTokens?: number;
  env?: Record<string, string>;
  logger?: (message: string) => void;
}

export class NdjsonModelTransport implements ProposalTransport {
  private process: ChildProcess | null = null;
  private buffer = "";
  private pending: {
    resolve: (r: WorkerResponse) => void;
    reject: (e: Error) => void;
    timer: NodeJS.Timeout;
  } | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly timeoutMs: number;
  private readonly maxRequestBytes: number;
  private readonly maxResponseBytes: number;
  private readonly maxNewTokens: number;

  constructor(private readonly opts: NdjsonModelTransportOptions) {
    this.timeoutMs = opts.timeoutMs ?? 180_000;
    this.maxRequestBytes = opts.maxRequestBytes ?? 65_536;
    this.maxResponseBytes = opts.maxResponseBytes ?? 65_536;
    this.maxNewTokens = Math.min(opts.maxNewTokens ?? 256, 512);
  }

  isRunning(): boolean {
    return this.process !== null && !this.process.killed;
  }

  start(): void {
    if (this.process) return;
    const env: Record<string, string> = { ...(process.env as Record<string, string>), ...(this.opts.env ?? {}) };
    if (this.opts.adapterPath) env.ARCON_ADAPTER_PATH = this.opts.adapterPath;
    this.process = spawn(this.opts.pythonPath, [this.opts.scriptPath], {
      stdio: ["pipe", "pipe", "pipe"],
      env,
    });
    this.process.stdout?.on("data", (data: Buffer) => this.onStdout(data));
    this.process.stderr?.on("data", (data: Buffer) => {
      this.opts.logger?.(`[model-worker] ${data.toString().trimEnd()}`);
    });
    this.process.on("error", (err) => {
      this.opts.logger?.(`[model-worker] spawn error: ${err.message}`);
      this.failPending(new Error(`model worker spawn failed: ${err.message}`));
      this.process = null;
    });
    this.process.on("exit", (code, signal) => {
      this.failPending(new Error(`model worker exited (code=${code} signal=${signal})`));
      this.process = null;
    });
  }

  /** Load the model (and optional adapter) in the subprocess. Throws on failure. */
  async initialize(): Promise<void> {
    const resp = await this.serialized(() => this.request("initialize", { adapterPath: this.opts.adapterPath ?? null }));
    if (!resp.success) throw new Error(`model worker initialize failed: ${resp.error ?? "unknown error"}`);
  }

  async healthCheck(): Promise<boolean> {
    if (!this.isRunning()) return false;
    try {
      const resp = await this.serialized(() => this.request("health_check", {}));
      return resp.success && resp.payload?.status === "ok";
    } catch {
      return false;
    }
  }

  async propose(ctx: CognitiveContext): Promise<{ text: string; latencyMs?: number }> {
    return this.serialized(async () => {
      const serialized = serializeContext(ctx);
      if (Buffer.byteLength(serialized, "utf8") > this.maxRequestBytes) {
        throw new Error(`context exceeds max request size (${this.maxRequestBytes} bytes)`);
      }
      const started = Date.now();
      const resp = await this.request("propose", { context: ctx, maxNewTokens: this.maxNewTokens });
      if (!resp.success) throw new Error(`model worker propose failed: ${resp.error ?? "unknown error"}`);
      const text = resp.payload?.text;
      if (typeof text !== "string") throw new Error("model worker response missing payload.text");
      return { text, latencyMs: resp.payload?.latencyMs ?? Date.now() - started };
    });
  }

  /** Propose with an arbitrary (e.g. compact-ref) context object payload. */
  async proposeRaw(ctx: unknown, maxNewTokens?: number): Promise<{ text: string; latencyMs?: number }> {
    return this.serialized(async () => {
      const started = Date.now();
      const resp = await this.request("propose", { context: ctx, maxNewTokens: maxNewTokens ?? this.maxNewTokens });
      if (!resp.success) throw new Error(`model worker propose failed: ${resp.error ?? "unknown error"}`);
      const text = resp.payload?.text;
      if (typeof text !== "string") throw new Error("model worker response missing payload.text");
      return { text, latencyMs: resp.payload?.latencyMs ?? Date.now() - started };
    });
  }

  /** Send a plain-text conversational prompt to the worker's `chat` handler. */
  async chat(prompt: string, maxNewTokens?: number): Promise<{ text: string; latencyMs?: number; finishReason?: string; promptTokens?: number; outputTokens?: number }> {
    return this.serialized(async () => {
      if (typeof prompt !== "string" || prompt.length === 0) {
        throw new Error("chat prompt must be a non-empty string");
      }
      const byteLen = Buffer.byteLength(prompt, "utf8");
      if (byteLen > this.maxRequestBytes) {
        throw new Error(`chat prompt exceeds max request size (${this.maxRequestBytes} bytes)`);
      }
      const started = Date.now();
      const resp = await this.request("chat", { prompt, maxNewTokens: maxNewTokens ?? this.maxNewTokens });
      if (!resp.success) throw new Error(`model worker chat failed: ${resp.error ?? "unknown error"}`);
      const text = resp.payload?.text;
      if (typeof text !== "string") throw new Error("model worker response missing payload.text");
      return {
        text,
        latencyMs: resp.payload?.latencyMs ?? Date.now() - started,
        finishReason: resp.payload?.finishReason ?? undefined,
        promptTokens: resp.payload?.promptTokens ?? undefined,
        outputTokens: resp.payload?.outputTokens ?? undefined,
      };
    });
  }

  async shutdown(): Promise<void> {
    if (!this.process) return;
    const proc = this.process;
    try {
      await this.request("shutdown", {}, 3_000);
    } catch {
      /* worker may already be gone; kill below */
    }
    try {
      proc.stdin?.end();
    } catch {
      /* ignore */
    }
    proc.kill();
    if (this.process === proc) this.process = null;
  }

  private serialized<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.catch(() => undefined).then(fn);
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private request(type: string, payload: unknown, timeoutMs = this.timeoutMs): Promise<WorkerResponse> {
    if (!this.process) return Promise.reject(new Error("model worker not started"));
    if (this.pending) return Promise.reject(new Error("model worker busy (concurrent request)"));
    const requestId = randomUUID();
    const req: WorkerRequest = { protocolVersion: 1, requestId, type, timestamp: Date.now(), payload };
    const line = JSON.stringify(req) + "\n";
    if (Buffer.byteLength(line, "utf8") > this.maxRequestBytes) {
      return Promise.reject(new Error("request exceeds max size"));
    }
    return new Promise<WorkerResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending) this.pending = null;
        reject(new Error(`model worker request timeout after ${timeoutMs}ms (type=${type})`));
      }, timeoutMs);
      this.pending = { resolve, reject, timer };
      this.process!.stdin?.write(line, (err) => {
        if (err && this.pending) {
          clearTimeout(timer);
          this.pending = null;
          reject(new Error(`model worker stdin write failed: ${err.message}`));
        }
      });
    });
  }

  private onStdout(data: Buffer): void {
    this.buffer += data.toString();
    if (Buffer.byteLength(this.buffer, "utf8") > this.maxResponseBytes && !this.buffer.includes("\n")) {
      this.failPending(new Error("model worker response exceeds max size"));
      this.process?.kill();
      this.buffer = "";
      return;
    }
    let idx: number;
    while ((idx = this.buffer.indexOf("\n")) >= 0) {
      const line = this.buffer.slice(0, idx).trim();
      this.buffer = this.buffer.slice(idx + 1);
      if (!line) continue;
      let resp: WorkerResponse;
      try {
        resp = JSON.parse(line) as WorkerResponse;
      } catch {
        this.opts.logger?.(`[model-worker] malformed stdout line ignored`);
        continue;
      }
      if (this.pending) {
        const p = this.pending;
        this.pending = null;
        clearTimeout(p.timer);
        p.resolve(resp);
      }
    }
  }

  private failPending(err: Error): void {
    if (!this.pending) return;
    const p = this.pending;
    this.pending = null;
    clearTimeout(p.timer);
    p.reject(err);
  }
}
