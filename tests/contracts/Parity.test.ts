import { describe, it, expect } from "vitest";
import { spawn } from "node:child_process";
import { extractPcmFeatures } from "../../src/perception/audio/PcmFeatures.js";
import { AcousticEventSegmenter } from "../../src/perception/audio/AcousticEventSegmenter.js";

function pyWorker() {
  return spawn(".\\python\\.venv\\Scripts\\python.exe", [".\\python\\arcon_engine\\runtime\\worker.py"], { stdio: ["pipe", "pipe", "pipe"] });
}

function runPy(type: string, payload: any): Promise<any> {
  return new Promise((resolve) => {
    const p = pyWorker();
    let out = "";
    p.stdout.on("data", (d) => (out += d.toString()));
    p.stdin.write(JSON.stringify({ protocolVersion: 1, requestId: "1", type, timestamp: 1, payload }) + "\n");
    p.stdin.write(JSON.stringify({ protocolVersion: 1, requestId: "2", type: "shutdown", timestamp: 2, payload: {} }) + "\n");
    p.stdin.end();
    p.on("close", () => resolve(JSON.parse(out.split("\n")[0])));
  });
}

describe("TS-Python parity", () => {
  // Each test spawns the Python worker process; under full-suite parallel
  // load process startup alone can exceed the 5s default timeout. The
  // timeout is raised for these spawn-bound tests only (not globally).
  it("frame features 440Hz", async () => {
    const n = 1024;
    const b = Buffer.alloc(n * 2);
    for (let i = 0; i < n; i++) {
      const v = Math.round(Math.sin(2 * Math.PI * 440 * i / 16000) * 10000);
      b.writeInt16LE(v, i * 2);
    }
    const ts = extractPcmFeatures(b);
    const pcm = Array.from(b);
    const res = await runPy("extract_features", { pcm, sampleRate: 16000 });
    const py = res.payload.features;
    expect(py.length).toBe(ts.length);
    for (let i = 0; i < ts.length; i++) {
      expect(Math.abs(ts[i] - py[i])).toBeLessThan(1e-9);
    }
  }, 30_000);

  it("segmentation parity", async () => {
    const frames = Array.from({ length: 5 }, (_, i) => ({ features: new Array(18).fill(0.1), timestamp: i * 40, energy: 0.5 }));
    const seg = new AcousticEventSegmenter({ hangoverFrames: 1 });
    const tsEvents: any[] = [];
    for (const f of frames) {
      const e = seg.process(f);
      if (e) tsEvents.push(e);
    }
    const flushed = seg.flush();
    if (flushed) tsEvents.push(flushed);

    const res = await runPy("segment_events", { frames, hangoverFrames: 1 });
    const pyEvents = res.payload.events;
    expect(pyEvents.length).toBe(tsEvents.length);
    if (tsEvents.length > 0) {
      expect(pyEvents[0].frameCount).toBe(tsEvents[0].frameCount);
    }
  }, 30_000);
});

