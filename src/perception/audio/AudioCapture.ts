export interface AudioChunk {
  data: Buffer;
  timestamp: number;
  sampleRate: number;
  channels: number;
  bitDepth: number;
}

export interface AudioBackend {
  start(onChunk: (chunk: AudioChunk) => void): void;
  stop(): void;
  release(): void;
}

export class SyntheticAudioBackend implements AudioBackend {
  private running = false;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly chunkFactory: () => Buffer,
    private readonly intervalMs: number = 40,
    private readonly sampleRate: number = 16000,
  ) {}

  start(onChunk: (chunk: AudioChunk) => void): void {
    if (this.running) return;
    this.running = true;
    this.timer = setInterval(() => {
      onChunk({
        data: this.chunkFactory(),
        timestamp: Date.now(),
        sampleRate: this.sampleRate,
        channels: 1,
        bitDepth: 16,
      });
    }, this.intervalMs);
  }

  stop(): void {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  release(): void {
    this.stop();
  }
}

export class AudioCapture {
  private backend: AudioBackend;
  private onChunkCallback: ((chunk: AudioChunk) => void) | null = null;
  private running = false;

  constructor(backend: AudioBackend) {
    this.backend = backend;
  }

  start(onChunk: (chunk: AudioChunk) => void): void {
    if (this.running) return;
    this.onChunkCallback = onChunk;
    this.backend.start((chunk) => {
      if (this.onChunkCallback) this.onChunkCallback(chunk);
    });
    this.running = true;
  }

  stop(): void {
    if (!this.running) return;
    this.backend.stop();
    this.running = false;
  }

  release(): void {
    this.stop();
    this.backend.release();
    this.onChunkCallback = null;
  }

  isRunning(): boolean {
    return this.running;
  }
}