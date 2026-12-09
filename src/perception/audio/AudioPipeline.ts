import { randomUUID } from "node:crypto";
import type { Observation } from "../../core/types.js";
import { AudioCapture, type AudioChunk } from "./AudioCapture.js";
import { extractPcmFeatures } from "./PcmFeatures.js";
import { AcousticEventSegmenter } from "./AcousticEventSegmenter.js";

export interface AudioPipelineOptions {
  capture: AudioCapture;
  arcon: { observe: (o: Observation) => void };
  source?: "microphone" | "synthetic";
  maxQueue?: number;
  segmenter?: AcousticEventSegmenter;
}

export class AudioPipeline {
  private readonly capture: AudioCapture;
  private readonly arcon: { observe: (o: Observation) => void };
  private readonly source: "microphone" | "synthetic";
  private readonly maxQueue: number;
  private readonly segmenter?: AcousticEventSegmenter;
  private running = false;
  private processing = false;
  private dropped = 0;

  constructor(options: AudioPipelineOptions) {
    this.capture = options.capture;
    this.arcon = options.arcon;
    this.source = options.source ?? "microphone";
    this.maxQueue = options.maxQueue ?? 8;
    this.segmenter = options.segmenter;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.capture.start((chunk: AudioChunk) => this.handleChunk(chunk));
  }

  stop(): void {
    if (!this.running) return;
    this.capture.stop();
    this.running = false;
    if (this.segmenter) {
      const ev = this.segmenter.flush();
      if (ev) {
        const obs: Observation = {
          id: randomUUID(),
          modality: "audio",
          timestamp: ev.startTimestamp,
          features: this.segmenter.toFeatureVector(ev),
          source: this.source,
        };
        this.arcon.observe(obs);
      }
    }
  }

  release(): void {
    this.stop();
    this.capture.release();
  }

  getDroppedCount(): number {
    return this.dropped;
  }

  private handleChunk(chunk: AudioChunk): void {
    if (this.processing) {
      // overload policy: drop chunk
      this.dropped++;
      return;
    }
    this.processing = true;
    try {
      const features = extractPcmFeatures(chunk.data, { sampleRate: chunk.sampleRate });
      if (this.segmenter) {
        const event = this.segmenter.process({
          features,
          timestamp: chunk.timestamp,
          energy: features[0],
        });
        if (event) {
          const obs: Observation = {
            id: randomUUID(),
            modality: "audio",
            timestamp: event.startTimestamp,
            features: this.segmenter.toFeatureVector(event),
            source: this.source,
          };
          this.arcon.observe(obs);
        }
      } else {
        const observation: Observation = {
          id: randomUUID(),
          modality: "audio",
          timestamp: chunk.timestamp,
          features,
          source: this.source,
        };
        this.arcon.observe(observation);
      }
    } finally {
      this.processing = false;
    }
  }
}