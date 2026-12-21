import { describe, it, expect } from "vitest";
import { AudioCapture, SyntheticAudioBackend } from "../../../src/perception/audio/AudioCapture.js";
import { extractPcmFeatures } from "../../../src/perception/audio/PcmFeatures.js";
import { AudioPipeline } from "../../../src/perception/audio/AudioPipeline.js";
import { Arcon } from "../../../src/core/Arcon.js";

describe("Audio pipeline", () => {
  it("extracts features from silence", () => {
    const buf = Buffer.alloc(2048);
    const f = extractPcmFeatures(buf);
    expect(f[0]).toBe(0);
  });

  it("extracts features from sine", () => {
    const samples = 1024;
    const buf = Buffer.alloc(samples * 2);
    for (let i = 0; i < samples; i++) {
      const v = Math.round(Math.sin(2 * Math.PI * 440 * i / 16000) * 10000);
      buf.writeInt16LE(v, i * 2);
    }
    const f = extractPcmFeatures(buf);
    expect(f[0]).toBeGreaterThan(0);
  });

  it("throws on invalid buffer", () => {
    expect(() => extractPcmFeatures(Buffer.alloc(3))).toThrow();
  });

  it("capture lifecycle", () => {
    const backend = new SyntheticAudioBackend(() => Buffer.alloc(64), 10);
    const cap = new AudioCapture(backend);
    expect(cap.isRunning()).toBe(false);
    cap.start(() => {});
    expect(cap.isRunning()).toBe(true);
    cap.stop();
    expect(cap.isRunning()).toBe(false);
    cap.release();
  });

  it("pipeline integration with Arcon", () => {
    const arcon = new Arcon();
    arcon.start();
    const backend = new SyntheticAudioBackend(() => {
      const b = Buffer.alloc(64);
      return b;
    }, 10);
    const capture = new AudioCapture(backend);
    const pipeline = new AudioPipeline({ capture, arcon, source: "synthetic" });
    pipeline.start();
    // let one chunk
    // synchronous enough? stop
    pipeline.stop();
    pipeline.release();
    arcon.stop();
  });

  it("no automatic activation", () => {
    const backend = new SyntheticAudioBackend(() => Buffer.alloc(64), 10);
    const cap = new AudioCapture(backend);
    expect(cap.isRunning()).toBe(false);
  });
});

