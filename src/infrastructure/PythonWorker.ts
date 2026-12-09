import { spawn, ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { WorkerRequest, WorkerResponse } from "./WorkerProtocol.js";

export class PythonWorker {
  private process: ChildProcess | null = null;
  private pending = new Map<string, { resolve: (r: WorkerResponse) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private buffer = "";

  constructor(private readonly pythonPath: string, private readonly scriptPath: string) {}

  start(): void {
    if (this.process) return;
    this.process = spawn(this.pythonPath, [this.scriptPath], { stdio: ["pipe", "pipe", "pipe"] });
    this.process.stdout?.on("data", (data: Buffer) => {
      this.buffer += data.toString();
      let idx: number;
      while ((idx = this.buffer.indexOf("\n")) >= 0) {
        const line = this.buffer.slice(0, idx).trim();
        this.buffer = this.buffer.slice(idx + 1);
        if (!line) continue;
        try {
          const resp = JSON.parse(line) as WorkerResponse;
          const p = this.pending.get(resp.requestId);
          if (p) {
            clearTimeout(p.timer);
            this.pending.delete(resp.requestId);
            p.resolve(resp);
          }
        } catch {
          // ignore malformed
        }
      }
    });
    this.process.on("exit", () => {
      for (const p of this.pending.values()) {
        clearTimeout(p.timer);
        p.reject(new Error("Python worker exited"));
      }
      this.pending.clear();
      this.process = null;
    });
  }

  async request(type: string, payload: unknown = {}, timeoutMs = 5000): Promise<WorkerResponse> {
    if (!this.process) throw new Error("Worker not started");
    const requestId = randomUUID();
    const req: WorkerRequest = {
      protocolVersion: 1,
      requestId,
      type,
      timestamp: Date.now(),
      payload,
    };
    return new Promise<WorkerResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error("Request timeout"));
      }, timeoutMs);
      this.pending.set(requestId, { resolve, reject, timer });
      this.process!.stdin?.write(JSON.stringify(req) + "\n");
    });
  }

  async shutdown(): Promise<void> {
    if (!this.process) return;
    try {
      await this.request("shutdown", {}, 2000);
    } catch {
      // ignore
    }
    this.process.kill();
    this.process = null;
  }

  isRunning(): boolean {
    return this.process !== null;
  }
}

export function resolvePythonPath(repoRoot: string): string {
  const win = process.platform === "win32";
  return win
    ? join(repoRoot, "python", ".venv", "Scripts", "python.exe")
    : join(repoRoot, "python", ".venv", "bin", "python");
}