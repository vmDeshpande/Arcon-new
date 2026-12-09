export interface AudioFrame {
  features: number[];
  timestamp: number;
  energy: number;
}

export interface AcousticEvent {
  startTimestamp: number;
  endTimestamp: number;
  durationMs: number;
  frameCount: number;
  meanFeatures: number[];
  stdFeatures: number[];
  peakEnergy: number;
}

export interface SegmenterOptions {
  activityThreshold?: number;
  hangoverFrames?: number;
  minDurationMs?: number;
  maxDurationMs?: number;
}

export class AcousticEventSegmenter {
  private readonly activityThreshold: number;
  private readonly hangoverFrames: number;
  private readonly minDurationMs: number;
  private readonly maxDurationMs: number;

  private buffer: AudioFrame[] = [];
  private hangover = 0;
  private inEvent = false;
  private totalEvents = 0;

  constructor(options: SegmenterOptions = {}) {
    this.activityThreshold = options.activityThreshold ?? 0.01;
    this.hangoverFrames = options.hangoverFrames ?? 3;
    this.minDurationMs = options.minDurationMs ?? 0;
    this.maxDurationMs = options.maxDurationMs ?? 5000;
  }

  process(frame: AudioFrame): AcousticEvent | null {
    const active = frame.energy >= this.activityThreshold;

    if (active) {
      this.buffer.push(frame);
      this.hangover = this.hangoverFrames;
      this.inEvent = true;
    } else if (this.inEvent) {
      if (this.hangover > 0) {
        this.buffer.push(frame);
        this.hangover--;
      }
      if (this.hangover <= 0) {
        return this.finalize();
      }
    }

    if (this.inEvent && this.buffer.length > 0) {
      const duration = this.buffer[this.buffer.length - 1].timestamp - this.buffer[0].timestamp;
      if (duration >= this.maxDurationMs) {
        return this.finalize();
      }
    }

    return null;
  }

  flush(): AcousticEvent | null {
    if (this.buffer.length === 0) return null;
    return this.finalize();
  }

  getTotalEvents(): number {
    return this.totalEvents;
  }

  private finalize(): AcousticEvent | null {
    if (this.buffer.length === 0) {
      this.reset();
      return null;
    }
    const start = this.buffer[0].timestamp;
    const end = this.buffer[this.buffer.length - 1].timestamp;
    const durationMs = Math.max(0, end - start);
    if (durationMs < this.minDurationMs && this.buffer.length < 2) {
      this.reset();
      return null;
    }

    const dim = this.buffer[0].features.length;
    const mean = new Array<number>(dim).fill(0);
    const sq = new Array<number>(dim).fill(0);
    let peak = 0;
    for (const f of this.buffer) {
      for (let i = 0; i < dim; i++) {
        mean[i] += f.features[i];
        sq[i] += f.features[i] * f.features[i];
      }
      if (f.energy > peak) peak = f.energy;
    }
    for (let i = 0; i < dim; i++) {
      mean[i] /= this.buffer.length;
      const variance = sq[i] / this.buffer.length - mean[i] * mean[i];
      sq[i] = Math.sqrt(Math.max(0, variance));
    }

    const event: AcousticEvent = {
      startTimestamp: start,
      endTimestamp: end,
      durationMs,
      frameCount: this.buffer.length,
      meanFeatures: mean,
      stdFeatures: sq,
      peakEnergy: peak,
    };

    this.totalEvents++;
    this.reset();
    return event;
  }

  private reset(): void {
    this.buffer = [];
    this.hangover = 0;
    this.inEvent = false;
  }

  toFeatureVector(event: AcousticEvent): number[] {
    return [
      ...event.meanFeatures,
      ...event.stdFeatures,
      event.durationMs / 1000,
      event.frameCount / 100,
      event.peakEnergy,
    ];
  }
}