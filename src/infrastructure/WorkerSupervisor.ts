import { PythonWorker, resolvePythonPath } from "./PythonWorker.js";

export class WorkerSupervisor {
  private worker: PythonWorker | null = null;
  private repoRoot: string;

  constructor(repoRoot: string) {
    this.repoRoot = repoRoot;
  }

  start(): PythonWorker {
    if (this.worker && this.worker.isRunning()) return this.worker;
    const pythonPath = resolvePythonPath(this.repoRoot);
    const scriptPath = this.repoRoot + "/python/arcon_engine/runtime/worker.py";
    // normalize slashes for windows
    const script = scriptPath.replace(/\\/g, "/");
    this.worker = new PythonWorker(pythonPath, script);
    this.worker.start();
    return this.worker;
  }

  getWorker(): PythonWorker | null {
    return this.worker;
  }

  async stop(): Promise<void> {
    if (this.worker) {
      await this.worker.shutdown();
      this.worker = null;
    }
  }
}