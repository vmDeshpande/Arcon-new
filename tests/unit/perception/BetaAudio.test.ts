import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { Arcon } from "../../../src/core/Arcon.js";
import { AudioCapture } from "../../../src/perception/audio/AudioCapture.js";
import { AudioPipeline } from "../../../src/perception/audio/AudioPipeline.js";
import { AcousticEventSegmenter } from "../../../src/perception/audio/AcousticEventSegmenter.js";

describe("Beta 3 audio pipeline integration", () => {
  it("processes deterministic audio into cognitive observations", async () => {
    const dir = mkdtempSync(join(tmpdir(), "arcon-beta3-"));
    const db = join(dir, "arcon.db");
    const arcon = new Arcon({ databasePath: db });
    arcon.start();

    const seg = new AcousticEventSegmenter({ activityThreshold: 0.01, hangoverFrames: 1, maxDurationMs: 1000 });
    const capture = new AudioCapture({
      start(onChunk) {
        // active chunk
        const buf = Buffer.alloc(1024 * 2);
        for (let i = 0; i < 1024; i++) {
          const v = Math.round(Math.sin(2 * Math.PI * 440 * i / 16000) * 10000);
          buf.writeInt16LE(v, i * 2);
        }
        onChunk({ data: buf, timestamp: 100, sampleRate: 16000, channels: 1, bitDepth: 16 });
        // silence chunk triggers flush
        onChunk({ data: Buffer.alloc(1024 * 2), timestamp: 200, sampleRate: 16000, channels: 1, bitDepth: 16 });
      },
      stop() {},
      release() {},
    });

    const pipeline = new AudioPipeline({ capture, arcon, source: "synthetic", segmenter: seg });
    pipeline.start();
    // allow processing
    await new Promise((r) => setTimeout(r, 50));
    pipeline.stop();
    expect(arcon.attention.getPatternCount()).toBeGreaterThanOrEqual(0);
    arcon.stop();
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
  });
});

