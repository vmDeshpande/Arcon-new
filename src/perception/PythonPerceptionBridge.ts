import { PythonWorker } from "../infrastructure/PythonWorker.js";

export class PythonPerceptionBridge {
  constructor(private readonly worker: PythonWorker) {}

  async initialize(): Promise<boolean> {
    const r = await this.worker.request("initialize");
    return r.success;
  }

  async healthCheck(): Promise<boolean> {
    const r = await this.worker.request("health_check");
    return r.success;
  }

  async getMetrics(): Promise<unknown> {
    const r = await this.worker.request("get_metrics");
    return r.payload;
  }
}