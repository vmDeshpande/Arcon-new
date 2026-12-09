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

  async extractFeatures(pcm: number[], sampleRate = 16000): Promise<number[]> {
    const r = await this.worker.request("extract_features", { pcm, sampleRate });
    if (!r.success) throw new Error(r.error ?? "extract failed");
    return (r.payload as any).features;
  }

  async segmentEvents(frames: any[], options?: any): Promise<any[]> {
    const r = await this.worker.request("segment_events", { frames, ...options });
    if (!r.success) throw new Error(r.error ?? "segment failed");
    return (r.payload as any).events;
  }
}