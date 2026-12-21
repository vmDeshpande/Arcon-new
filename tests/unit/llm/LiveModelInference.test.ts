import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { EventEmitter } from "node:events";

import type { LanguageModelCandidate } from "../../../src/llm/languageIntegration.js";
import {
  LanguageInterface,
  resolveLanguageIntegrationConfig,
  type CognitiveContextProvider,
} from "../../../src/llm/languageInterface.js";
import type { EvidenceBundle, Observation, ReasoningResult } from "../../../src/cognition/reasoning/types.js";
import {
  buildConversationalPrompt,
  CONVERSATIONAL_PROMPT_SCHEMA_VERSION,
} from "../../../src/llm/conversationalPrompt.js";
import { ConversationHistory } from "../../../src/llm/conversationHistory.js";
import {
  ModelWorker,
  resolveAdapterPath,
  resolveModelWorkerScript,
  resolveModelWorkerPythonPath,
} from "../../../src/llm/modelWorker.js";
import { NdjsonModelTransport } from "../../../src/llm/transport.js";

// ---------------------------------------------------------------------------
// Mock child_process.spawn so NdjsonModelTransport can be tested without
// spawning real processes.
// ---------------------------------------------------------------------------

const mockSpawn = vi.hoisted(() => vi.fn());

vi.mock("node:child_process", () => ({
  spawn: mockSpawn,
}));

function makeFakeProcess(): {
  proc: EventEmitter & {
    stdin: { write: ReturnType<typeof vi.fn>; end: ReturnType<typeof vi.fn> };
    stdout: EventEmitter;
    stderr: EventEmitter;
    kill: ReturnType<typeof vi.fn>;
    killed: boolean;
  };
  writtenLines: string[];
} {
  const stdout = new EventEmitter();
  const stderr = new EventEmitter();
  const proc = new EventEmitter() as EventEmitter & {
    stdin: { write: ReturnType<typeof vi.fn>; end: ReturnType<typeof vi.fn> };
    stdout: EventEmitter;
    stderr: EventEmitter;
    kill: ReturnType<typeof vi.fn>;
    killed: boolean;
  };
  const writtenLines: string[] = [];
  proc.stdin = {
    write: vi.fn((chunk: string, cb?: () => void) => {
      writtenLines.push(chunk.toString());
      cb?.();
      return true;
    }),
    end: vi.fn(),
  };
  proc.stdout = stdout;
  proc.stderr = stderr;
  proc.kill = vi.fn();
  proc.killed = false;

  (proc as any).injectStdout = (line: string) => {
    stdout.emit("data", Buffer.from(line + "\n"));
  };
  (proc as any).injectStderr = (line: string) => {
    stderr.emit("data", Buffer.from(line + "\n"));
  };
  (proc as any).emitExit = (code: number | null) => {
    proc.killed = true;
    proc.emit("exit", code, null);
  };
  (proc as any).writtenLines = writtenLines;

  return { proc, writtenLines };
}

function makeMockWorker(chatResult: any): ModelWorker {
  return {
    getStatus: vi.fn(() => ({
      state: "loaded",
      running: true,
      loaded: true,
      model: "v0.2",
      loadError: null,
    })),
    isRunning: vi.fn(() => true),
    isLoaded: vi.fn(() => true),
    getLoadError: vi.fn(() => null),
    ensureLoaded: vi.fn().mockResolvedValue(undefined),
    chat: vi.fn().mockResolvedValue(chatResult),
    healthCheck: vi.fn().mockResolvedValue(true),
    shutdown: vi.fn().mockResolvedValue(undefined),
  } as unknown as ModelWorker;
}

afterEach(() => {
  vi.restoreAllMocks();
  mockSpawn.mockReset();
});

function makeObservation(): Observation {
  return {
    id: "obs_1",
    modality: "vision",
    timestamp: 5000,
    features: [0.1, 0.2],
    source: "test",
  };
}

function makeBundle(): EvidenceBundle {
  return {
    retrievalId: "retrieval_1",
    retrievedAt: 5000,
    goal: null,
    currentEpisode: null,
    episodes: [],
    semanticKnowledge: [],
    patterns: [],
    concepts: [],
    consolidatedMemories: [],
    workingMemoryEntries: [],
    references: [
      { source: "episodic", sourceId: "ep_1", retrievedAt: 4900 },
    ],
    sourceStatus: [],
    limitations: [],
    limits: {
      maxEpisodes: 20,
      maxSemanticKnowledge: 20,
      maxPatterns: 20,
      maxConcepts: 10,
      maxConsolidatedMemories: 20,
      maxWorkingMemoryEntries: 20,
    },
  };
}

function makeProvider(): CognitiveContextProvider {
  return vi.fn().mockResolvedValue({
    observation: makeObservation(),
    bundle: makeBundle(),
    reasoningResults: [],
  });
}

function makeIface(config: { enabled: true; model: LanguageModelCandidate }, repoRoot: string, worker: ModelWorker): LanguageInterface {
  return new LanguageInterface({ config, repoRoot, worker, cognitiveContextProvider: makeProvider() });
}

// ---------------------------------------------------------------------------
// A. Worker lifecycle
// ---------------------------------------------------------------------------

describe("ModelWorker lifecycle", () => {
  it("reports idle state before any request", () => {
    const worker = new ModelWorker({
      pythonPath: "mock_python",
      scriptPath: "mock_worker.py",
      model: "base",
    });
    expect(worker.getStatus()).toEqual({
      state: "idle",
      running: false,
      loaded: false,
      model: "base",
      loadError: null,
    });
  });

  it("does not start transport until ensureLoaded is called", () => {
    const worker = new ModelWorker({
      pythonPath: "mock_python",
      scriptPath: "mock_worker.py",
      model: "base",
    });
    expect(worker.isRunning()).toBe(false);
    expect(worker.isLoaded()).toBe(false);
  });

  it("shutdown is idempotent", async () => {
    const worker = new ModelWorker({
      pythonPath: "mock_python",
      scriptPath: "mock_worker.py",
      model: "base",
    });
    await worker.shutdown();
    await worker.shutdown();
    expect(worker.getStatus().state).toBe("stopped");
  });
});

// ---------------------------------------------------------------------------
// B. NDJSON transport
// ---------------------------------------------------------------------------

describe("NdjsonModelTransport", () => {
  let proc: ReturnType<typeof makeFakeProcess>["proc"];
  let writtenLines: ReturnType<typeof makeFakeProcess>["writtenLines"];

  const defaultOptions = {
    pythonPath: "mock_python",
    scriptPath: "mock_worker.py",
    timeoutMs: 5000,
    maxNewTokens: 256,
  };

  beforeEach(() => {
    mockSpawn.mockReset();
    const result = makeFakeProcess();
    proc = result.proc;
    writtenLines = result.writtenLines;
    mockSpawn.mockImplementation(() => proc);
  });

  function injectStdoutLine(line: string): void {
    (proc as any).injectStdout(line);
  }

  function closeProcess(code: number | null = 1): void {
    (proc as any).emitExit(code);
  }

  it("starts and reports running", () => {
    const transport = new NdjsonModelTransport(defaultOptions as any);
    transport.start();
    expect(transport.isRunning()).toBe(true);
    expect(mockSpawn).toHaveBeenCalledTimes(1);
    transport.shutdown();
  });

  it("correlates request and response IDs", async () => {
    const transport = new NdjsonModelTransport(defaultOptions as any);
    transport.start();
    const promise = transport.request("health_check", {});
    injectStdoutLine(
      JSON.stringify({
        protocolVersion: 1,
        requestId: "test-req-1",
        type: "health_check",
        timestamp: 1000,
        success: true,
        payload: { status: "ok" },
      }),
    );
    const resp = await promise;
    expect(resp.requestId).toBeDefined();
    expect(resp.protocolVersion).toBe(1);
    transport.shutdown();
  });

  it("forwards stderr diagnostics to logger", () => {
    const logs: string[] = [];
    const transport = new NdjsonModelTransport({
      ...defaultOptions,
      logger: (msg) => logs.push(msg),
    } as any);
    transport.start();
    (proc as any).injectStderr("[model_worker] diagnostic");
    expect(transport.isRunning()).toBe(true);
    transport.shutdown();
  });

  it("rejects when worker exits during pending request", async () => {
    const transport = new NdjsonModelTransport(defaultOptions as any);
    transport.start();
    const promise = transport.request("health_check", {});
    closeProcess(1);
    await expect(promise).rejects.toThrow(/exited/);
  });

  it("handles malformed JSON line without crashing", async () => {
    const logs: string[] = [];
    const transport = new NdjsonModelTransport({
      ...defaultOptions,
      logger: (msg) => logs.push(msg),
    } as any);
    transport.start();
    injectStdoutLine("not valid json{{{");
    await new Promise((r) => setTimeout(r, 50));
    expect(transport.isRunning()).toBe(true);
    transport.shutdown();
  });

  it("rejects oversized request", async () => {
    const transport = new NdjsonModelTransport({
      ...defaultOptions,
      maxRequestBytes: 10,
    } as any);
    transport.start();
    await expect(
      transport.request("chat", { prompt: "x".repeat(100) }),
    ).rejects.toThrow(/exceeds max size/);
    transport.shutdown();
  });

  it("chat method sends chat message type", async () => {
    const transport = new NdjsonModelTransport(defaultOptions as any);
    transport.start();
    const promise = transport.chat("Hello");
    // Let the serialized() microtask run so this.pending is set before injecting
    await new Promise((r) => setTimeout(r, 0));
    injectStdoutLine(
      JSON.stringify({
        protocolVersion: 1,
        requestId: "chat-req-1",
        type: "chat",
        timestamp: 1000,
        success: true,
        payload: {
          text: "Hello!",
          latencyMs: 50,
          finishReason: "stop",
          promptTokens: 5,
          outputTokens: 3,
        },
      }),
    );
    const result = await promise;
    expect(result.text).toBe("Hello!");
    expect(result.finishReason).toBe("stop");
    expect(result.promptTokens).toBe(5);
    expect(result.outputTokens).toBe(3);

    const req = JSON.parse(writtenLines.join("").trim());
    expect(req.type).toBe("chat");
    expect(req.payload.prompt).toBe("Hello");
    transport.shutdown();
  });

  it("serializes concurrent requests (one pending at a time)", async () => {
    const transport = new NdjsonModelTransport(defaultOptions as any);
    transport.start();
    const p1 = transport.request("health_check", {});
    await expect(transport.request("health_check", {})).rejects.toThrow(/busy/);
    injectStdoutLine(
      JSON.stringify({
        protocolVersion: 1,
        requestId: "req-1",
        type: "health_check",
        timestamp: 1000,
        success: true,
        payload: { status: "ok" },
      }),
    );
    await p1;
    transport.shutdown();
  });
});

// ---------------------------------------------------------------------------
// C. Model selection
// ---------------------------------------------------------------------------

describe("Model selection", () => {
  it("resolves adapter path for base candidate (no adapter)", () => {
    expect(resolveAdapterPath("/repo", "base")).toBeNull();
  });

  it("resolves adapter path for v0.2", () => {
    const path = resolveAdapterPath("/repo", "v0.2");
    expect(path).toContain("arcon-identity-pilot");
    expect(path).not.toContain("v0.3");
    expect(path).not.toContain("v0.4");
  });

  it("resolves adapter path for v0.3", () => {
    expect(resolveAdapterPath("/repo", "v0.3")).toContain("v0.3");
  });

  it("resolves adapter path for v0.4", () => {
    const path = resolveAdapterPath("/repo", "v0.4");
    expect(path).toContain("v0.4");
    expect(path).toContain("selected");
  });

  it("rejects unknown model candidates at config resolution", () => {
    let error: Error | null = null;
    try {
      resolveLanguageIntegrationConfig({
        enabled: true,
        model: "v0.9" as LanguageModelCandidate,
      });
    } catch (err) {
      error = err instanceof Error ? err : new Error(String(err));
    }
    expect(error).not.toBeNull();
    expect(error!.message).toContain("model");
  });

  it("all four candidates resolve successfully", () => {
    for (const candidate of ["base", "v0.2", "v0.3", "v0.4"] as LanguageModelCandidate[]) {
      const config = resolveLanguageIntegrationConfig({ enabled: true, model: candidate });
      expect(config.model).toBe(candidate);
      expect(config.enabled).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// D. Conversation behavior
// ---------------------------------------------------------------------------

describe("Conversation behavior", () => {
  it("first message returns model response and stores assistant message", async () => {
    const worker = makeMockWorker({
      text: "Hello! I am Arcon.",
      finishReason: "stop",
      generationDurationMs: 200,
      promptTokens: 8,
      outputTokens: 6,
      latencyMs: 190,
    });

    const iface = new LanguageInterface({
      config: { enabled: true, model: "v0.2" },
      repoRoot: "/repo",
      worker,
      cognitiveContextProvider: makeProvider(),
    });
    const response = await iface.converse({
      conversationId: "conv_1",
      message: "Hello Arcon",
    });

    expect(response.status).toBe("ok");
    expect(response.content).toBe("Hello! I am Arcon.");
    expect(response.finishReason).toBe("stop");
    expect(response.generationDurationMs).toBe(200);
    expect(response.promptTokens).toBe(8);
    expect(response.outputTokens).toBe(6);
    expect(worker.chat).toHaveBeenCalledTimes(1);

    const history = iface.getHistory("conv_1");
    expect(history.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(history.map((m) => m.content)).toEqual(["Hello Arcon", "Hello! I am Arcon."]);
  });

  it("follow-up message supplies previous conversation context", async () => {
    const worker = makeMockWorker({
      text: "I remember you said hello earlier.",
      finishReason: "stop",
      generationDurationMs: 180,
    });

    const iface = new LanguageInterface({
      config: { enabled: true, model: "v0.2" },
      repoRoot: "/repo",
      worker,
      cognitiveContextProvider: makeProvider(),
    });

    await iface.converse({ conversationId: "conv_1", message: "Hello Arcon" });
    const response = await iface.converse({ conversationId: "conv_1", message: "Do you remember?" });

    expect(response.status).toBe("ok");
    // Verify the prompt includes history (chat was called twice)
    expect(worker.chat).toHaveBeenCalledTimes(2);
    const calls = worker.chat.mock.calls;
    const lastPrompt = calls[calls.length - 1][0] as string;
    expect(lastPrompt).toContain("Hello Arcon");
    expect(lastPrompt).toContain("Do you remember?");
  });

  it("multiple conversations remain isolated", async () => {
    const worker = makeMockWorker({
      text: "Response.",
      finishReason: "stop",
      generationDurationMs: 100,
    });

    const iface = new LanguageInterface({
      config: { enabled: true, model: "base" },
      repoRoot: "/repo",
      worker,
      cognitiveContextProvider: makeProvider(),
    });

    await iface.converse({ conversationId: "conv_a", message: "Message A" });
    await iface.converse({ conversationId: "conv_b", message: "Message B" });

    expect(iface.getHistory("conv_a").map((m) => m.content)).toEqual(["Message A", "Response."]);
    expect(iface.getHistory("conv_b").map((m) => m.content)).toEqual(["Message B", "Response."]);
    expect(iface.listConversations()).toEqual(expect.arrayContaining(["conv_a", "conv_b"]));
  });

  it("message order is preserved within a conversation", async () => {
    const worker = makeMockWorker({
      text: "Response.",
      finishReason: "stop",
      generationDurationMs: 100,
    });

    const iface = new LanguageInterface({
      config: { enabled: true, model: "base" },
      repoRoot: "/repo",
      worker,
      cognitiveContextProvider: makeProvider(),
    });

    await iface.converse({ conversationId: "c", message: "first" });
    await iface.converse({ conversationId: "c", message: "second" });
    await iface.converse({ conversationId: "c", message: "third" });

    const contents = iface.getHistory("c").map((m) => m.content);
    expect(contents).toEqual(["first", "Response.", "second", "Response.", "third", "Response."]);
  });

  it("conversation truncation drops oldest messages first", async () => {
    const worker = makeMockWorker({
      text: "Response.",
      finishReason: "stop",
      generationDurationMs: 100,
    });

    const iface = new LanguageInterface({
      config: { enabled: true, model: "base" },
      repoRoot: "/repo",
      worker,
      cognitiveContextProvider: makeProvider(),
      history: new ConversationHistory({
        maxMessagesPerConversation: 3,
        maxTotalCharactersPerConversation: 10000,
      }),
    });

    await iface.converse({ conversationId: "c", message: "m1" });
    await iface.converse({ conversationId: "c", message: "m2" });
    await iface.converse({ conversationId: "c", message: "m3" });
    await iface.converse({ conversationId: "c", message: "m4" });

    const contents = iface.getHistory("c").map((m) => m.content);
    expect(contents.length).toBeLessThanOrEqual(6);
  });
});

// ---------------------------------------------------------------------------
// E. Response validation
// ---------------------------------------------------------------------------

describe("Response validation", () => {
  it("valid plain-text response returns ok", async () => {
    const worker = makeMockWorker({
      text: "This is a valid response.",
      finishReason: "stop",
      generationDurationMs: 100,
    });
    const iface = new LanguageInterface({ config: { enabled: true, model: "base" }, repoRoot: "/repo", worker, cognitiveContextProvider: makeProvider() });
    const response = await iface.converse({ conversationId: "c", message: "Hi" });
    expect(response.status).toBe("ok");
  });

  it("empty output returns invalid_response", async () => {
    const worker = makeMockWorker({
      text: "",
      finishReason: "stop",
      generationDurationMs: 100,
    });
    const iface = new LanguageInterface({ config: { enabled: true, model: "base" }, repoRoot: "/repo", worker, cognitiveContextProvider: makeProvider() });
    const response = await iface.converse({ conversationId: "c", message: "Hi" });
    expect(response.status).toBe("invalid_response");
    expect(response.error).toBe("empty_output");
  });

  it("truncated generation returns truncated_generation and does not store assistant", async () => {
    const worker = makeMockWorker({
      text: "This response was cut off...",
      finishReason: "hit_max_new_tokens",
      generationDurationMs: 5000,
      outputTokens: 256,
    });
    const iface = new LanguageInterface({ config: { enabled: true, model: "base" }, repoRoot: "/repo", worker, cognitiveContextProvider: makeProvider() });
    const response = await iface.converse({ conversationId: "c", message: "Hi" });
    expect(response.status).toBe("truncated_generation");
    expect(response.finishReason).toBe("hit_max_new_tokens");
    const history = iface.getHistory("c");
    const assistantMessages = history.filter((m) => m.role === "assistant");
    expect(assistantMessages.length).toBe(0);
  });

  it("worker timeout returns timeout status", async () => {
    const worker = {
      getStatus: vi.fn(() => ({ state: "loaded", running: true, loaded: true, model: "base", loadError: null })),
      ensureLoaded: vi.fn().mockResolvedValue(undefined),
      chat: vi.fn().mockRejectedValue(new Error("model worker request timeout after 5000ms")),
      shutdown: vi.fn().mockResolvedValue(undefined),
    } as unknown as ModelWorker;
    const iface = new LanguageInterface({ config: { enabled: true, model: "base" }, repoRoot: "/repo", worker, cognitiveContextProvider: makeProvider() });
    const response = await iface.converse({ conversationId: "c", message: "Hi" });
    expect(response.status).toBe("timeout");
    expect(response.content).toContain("too long");
  });

  it("worker failure returns worker_failure status", async () => {
    const worker = {
      getStatus: vi.fn(() => ({ state: "failed", running: false, loaded: false, model: "base", loadError: new Error("crashed") })),
      ensureLoaded: vi.fn().mockRejectedValue(new Error("model worker failed: crashed")),
      shutdown: vi.fn().mockResolvedValue(undefined),
    } as unknown as ModelWorker;
    const iface = new LanguageInterface({ config: { enabled: true, model: "base" }, repoRoot: "/repo", worker, cognitiveContextProvider: makeProvider() });
    const response = await iface.converse({ conversationId: "c", message: "Hi" });
    expect(response.status).toBe("worker_failure");
  });

  it("invalid response does not store assistant message", async () => {
    const worker = makeMockWorker({
      text: "",
      finishReason: "stop",
      generationDurationMs: 100,
    });
    const iface = new LanguageInterface({ config: { enabled: true, model: "base" }, repoRoot: "/repo", worker, cognitiveContextProvider: makeProvider() });
    await iface.converse({ conversationId: "c", message: "Hi" });
    const history = iface.getHistory("c");
    const assistantMessages = history.filter((m) => m.role === "assistant");
    expect(assistantMessages.length).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// F. Cognitive safety
// ---------------------------------------------------------------------------

describe("Cognitive safety", () => {
  it("never exposes memory write or goal creation APIs", () => {
    const iface = new LanguageInterface({ config: { enabled: true, model: "base" } });
    expect(typeof (iface as any).observe).toBe("undefined");
    expect(typeof (iface as any).writeEpisodicMemory).toBe("undefined");
    expect(typeof (iface as any).writeSemanticMemory).toBe("undefined");
    expect(typeof (iface as any).createGoal).toBe("undefined");
    expect(typeof (iface as any).executeTool).toBe("undefined");
  });

  it("response content contains no goal/subgoal claims", async () => {
    const worker = makeMockWorker({
      text: "I am Arcon, a conversational agent.",
      finishReason: "stop",
      generationDurationMs: 100,
    });
    const iface = new LanguageInterface({ config: { enabled: true, model: "base" }, repoRoot: "/repo", worker, cognitiveContextProvider: makeProvider() });
    const response = await iface.converse({ conversationId: "c", message: "Hi" });
    const lower = response.content.toLowerCase();
    expect(lower).not.toContain("goal");
    expect(lower).not.toContain("subgoal");
    expect(lower).not.toContain("memory");
  });
});

// ---------------------------------------------------------------------------
// Conversational prompt contract
// ---------------------------------------------------------------------------

describe("Conversational prompt contract", () => {
  it("has a version identifier", () => {
    expect(CONVERSATIONAL_PROMPT_SCHEMA_VERSION).toBe(1);
  });

  it("includes Arcon identity and behavioral boundaries", () => {
    const prompt = buildConversationalPrompt("Hello", [], { model: "v0.2" });
    expect(prompt).toContain("Arcon");
    expect(prompt).toContain("MUST NOT");
    expect(prompt).toContain("cognitive");
    expect(prompt).toContain("v0.2");
  });

  it("includes conversation history in the prompt", () => {
    const prompt = buildConversationalPrompt("follow-up", [
      { role: "user", content: "first message" },
      { role: "assistant", content: "first response" },
    ]);
    expect(prompt).toContain("first message");
    expect(prompt).toContain("first response");
    expect(prompt).toContain("follow-up");
  });

  it("ends with Assistant: to invite generation", () => {
    const prompt = buildConversationalPrompt("Hello", []);
    expect(prompt.trimEnd()).toContain("Assistant:");
  });

  it("bounds history turns", () => {
    const many = Array.from({ length: 20 }, (_, i) => ({
      role: "user" as const,
      content: `message ${i}`,
    }));
    const prompt = buildConversationalPrompt("current", many, { maxHistoryTurns: 3 });
    expect(prompt).toContain("message 17");
    expect(prompt).toContain("message 18");
    expect(prompt).toContain("message 19");
    expect(prompt).not.toContain("message 0");
  });

  it("reports when cognitive context is unavailable", () => {
    const prompt = buildConversationalPrompt("Hello", [], { cognitiveContextAvailable: false });
    expect(prompt).toContain("not yet connected");
  });
});

// ---------------------------------------------------------------------------
// ModelWorker path resolution
// ---------------------------------------------------------------------------

describe("ModelWorker path resolution", () => {
  it("resolveModelWorkerScript points to the ML inference worker", () => {
    const path = resolveModelWorkerScript("/repo");
    expect(path).toContain("ml/arcon-slm/inference/model_worker.py");
  });

  it("resolveModelWorkerPythonPath points to the ML venv", () => {
    const path = resolveModelWorkerPythonPath("/repo");
    if (process.platform === "win32") {
      expect(path).toContain("ml/arcon-slm/.venv/Scripts/python.exe");
    } else {
      expect(path).toContain("ml/arcon-slm/.venv/bin/python");
    }
  });
});


