export interface PcmFeatureOptions {
  sampleRate?: number;
}

const BANDS = 4;

function hannWindow(n: number, N: number): number {
  return 0.5 * (1 - Math.cos((2 * Math.PI * n) / (N - 1)));
}

export function computeSpectrum(buffer: Buffer, sampleRate: number): { magnitudes: number[]; N: number } {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0 || buffer.length % 2 !== 0) {
    throw new Error("PCM buffer must be a non-empty even-length Buffer.");
  }
  const samples = new Int16Array(buffer.buffer, buffer.byteOffset, buffer.length / 2);
  for (let i = 0; i < samples.length; i++) {
    if (!Number.isFinite(samples[i])) throw new Error("Invalid PCM sample.");
  }
  const N = Math.min(samples.length, 512);
  const windowed = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    windowed[i] = (samples[i] / 32768) * hannWindow(i, N);
  }

  const magnitudes = new Array<number>(N / 2).fill(0);
  for (let k = 0; k < N / 2; k++) {
    let re = 0;
    let im = 0;
    for (let n = 0; n < N; n++) {
      const angle = (2 * Math.PI * k * n) / N;
      re += windowed[n] * Math.cos(angle);
      im -= windowed[n] * Math.sin(angle);
    }
    magnitudes[k] = Math.hypot(re, im);
  }
  return { magnitudes, N };
}

export function extractPcmFeatures(buffer: Buffer, options: PcmFeatureOptions = {}): number[] {
  const sampleRate = options.sampleRate ?? 16000;
  const { magnitudes, N } = computeSpectrum(buffer, sampleRate);

  const samples = new Int16Array(buffer.buffer, buffer.byteOffset, buffer.length / 2);
  let sumSquares = 0;
  let zeroCrossings = 0;
  let prev = 0;
  const nSamples = Math.min(samples.length, N);
  for (let i = 0; i < nSamples; i++) {
    const v = samples[i];
    sumSquares += (v / 32768) * (v / 32768);
    if (i > 0 && ((prev >= 0 && v < 0) || (prev < 0 && v >= 0))) zeroCrossings++;
    prev = v;
  }
  const rms = Math.sqrt(sumSquares / nSamples);
  const zcr = nSamples > 1 ? zeroCrossings / (nSamples - 1) : 0;

  const nyquist = sampleRate / 2;
  const binFreq = sampleRate / N;

  let weightedSum = 0;
  let magnitudeSum = 0;
  for (let k = 0; k < magnitudes.length; k++) {
    weightedSum += k * binFreq * magnitudes[k];
    magnitudeSum += magnitudes[k];
  }
  const centroidHz = magnitudeSum > 0 ? weightedSum / magnitudeSum : 0;
  const centroidNorm = centroidHz / nyquist;

  let bwSum = 0;
  for (let k = 0; k < magnitudes.length; k++) {
    const f = k * binFreq;
    bwSum += (f - centroidHz) ** 2 * magnitudes[k];
  }
  const bandwidthHz = magnitudeSum > 0 ? Math.sqrt(bwSum / magnitudeSum) : 0;
  const bandwidthNorm = bandwidthHz / nyquist;

  // band energies
  const bandSize = Math.floor(magnitudes.length / BANDS);
  const bandEnergies = new Array<number>(BANDS).fill(0);
  for (let b = 0; b < BANDS; b++) {
    const start = b * bandSize;
    const end = b === BANDS - 1 ? magnitudes.length : start + bandSize;
    for (let k = start; k < end; k++) {
      bandEnergies[b] += magnitudes[k] * magnitudes[k];
    }
  }
  const totalBand = bandEnergies.reduce((s, v) => s + v, 0);
  const relBands = totalBand > 0 ? bandEnergies.map((v) => v / totalBand) : bandEnergies.map(() => 0);

  const totalEnergy = magnitudes.reduce((s, m) => s + m * m, 0);

  const base = [
    rms,
    zcr,
    centroidNorm,
    bandwidthNorm,
    ...relBands,
    totalEnergy,
  ];

  // deltas zero for stateless
  const deltas = new Array<number>(base.length).fill(0);
  return [...base, ...deltas];
}

export class AcousticFeatureExtractor {
  private previous: number[] | null = null;

  extract(buffer: Buffer, options: PcmFeatureOptions = {}): number[] {
    const current = extractPcmFeatures(buffer, options);
    const baseLen = 10;
    const base = current.slice(0, baseLen);
    let deltas: number[];
    if (this.previous === null) {
      deltas = new Array<number>(baseLen).fill(0);
    } else {
      deltas = base.map((v, i) => v - this.previous![i]);
    }
    this.previous = base;
    return [...base, ...deltas];
  }

  reset(): void {
    this.previous = null;
  }
}