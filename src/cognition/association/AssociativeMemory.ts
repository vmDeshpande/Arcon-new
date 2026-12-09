import { StoredAssociation } from "../../memory/PatternStore.js";

export interface Association {
  patternId: string;
  count: number;
  strength: number;
  lastAssociatedAt: number;
}

export interface AssociativeMemoryOptions {
  store?: any;
  maxGapMs?: number;
  maxObservations?: number;
  normalizationConstant?: number;
  decayFactor?: number;
  now?: () => number;
}

export class AssociativeMemory {
  private readonly store?: any;
  private readonly maxGapMs?: number;
  private readonly maxObservations?: number;
  private readonly normalizationConstant: number;
  private readonly decayFactor: number;
  private readonly now: () => number;

  private recent: { patternId: string; timestamp: number }[] = [];
  private associations = new Map<string, { count: number; lastAssociatedAt: number }>();

  constructor(options: AssociativeMemoryOptions = {}) {
    this.store = options.store;
    this.maxGapMs = options.maxGapMs;
    this.maxObservations = options.maxObservations;
    this.normalizationConstant = options.normalizationConstant ?? 1;
    this.decayFactor = options.decayFactor ?? 0.001;
    this.now = options.now ?? Date.now;

    if (this.maxGapMs !== undefined && (this.maxGapMs <= 0 || !Number.isFinite(this.maxGapMs))) {
      throw new Error("maxGapMs must be a positive finite number.");
    }
    if (this.maxObservations !== undefined && (!Number.isInteger(this.maxObservations) || this.maxObservations <= 0)) {
      throw new Error("maxObservations must be a positive integer.");
    }
    if (!Number.isFinite(this.normalizationConstant) || this.normalizationConstant <= 0) {
      throw new Error("normalizationConstant must be positive finite.");
    }
    if (!Number.isFinite(this.decayFactor) || this.decayFactor < 0) {
      throw new Error("decayFactor must be non-negative finite.");
    }

    const saved = this.store?.loadAssociations?.() ?? [];
    for (const s of saved) {
      const key = [s.patternA, s.patternB].sort().join("\u0000");
      this.associations.set(key, { count: s.count, lastAssociatedAt: s.lastAssociatedAt });
    }
  }

  observe(patternId: string, timestamp?: number): void {
    const ts = timestamp ?? this.now();
    if (!Number.isFinite(ts)) {
      throw new Error("timestamp must be finite.");
    }

    // enforce maxGapMs: drop recent older than gap
    if (this.maxGapMs !== undefined) {
      this.recent = this.recent.filter((r) => ts - r.timestamp <= this.maxGapMs!);
    }

    // out-of-order: if ts < last, sort recent by timestamp
    // We'll just append and sort recent by timestamp ascending for determinism.
    this.recent.push({ patternId, timestamp: ts });
    this.recent.sort((a, b) => a.timestamp - b.timestamp);

    // enforce maxObservations
    if (this.maxObservations !== undefined && this.recent.length > this.maxObservations) {
      this.recent = this.recent.slice(this.recent.length - this.maxObservations);
    }

    // create associations with all other recent patterns within window
    for (const other of this.recent) {
      if (other === this.recent[this.recent.length - 1]) continue;
      if (other.patternId === patternId) continue; // exclude self
      // maxGapMs check between pair
      if (this.maxGapMs !== undefined && Math.abs(ts - other.timestamp) > this.maxGapMs) continue;

      const [a, b] = [patternId, other.patternId].sort();
      const key = a + "\u0000" + b;
      const existing = this.associations.get(key);
      const newCount = (existing?.count ?? 0) + 1;
      this.associations.set(key, { count: newCount, lastAssociatedAt: ts });
      this.store?.recordAssociation?.(a, b, ts);
    }
  }

  getAssociations(patternId: string, now?: number): Association[] {
    const currentTime = now ?? this.now();
    const result: Association[] = [];
    for (const [key, val] of this.associations) {
      const [a, b] = key.split("\u0000");
      if (a !== patternId && b !== patternId) continue;
      const other = a === patternId ? b : a;
      const elapsed = Math.max(0, currentTime - val.lastAssociatedAt);
      const strength =
        (val.count / (val.count + this.normalizationConstant)) *
        (1 / (1 + this.decayFactor * elapsed));
      result.push({
        patternId: other,
        count: val.count,
        strength: Math.min(1, Math.max(0, strength)),
        lastAssociatedAt: val.lastAssociatedAt,
      });
    }
    result.sort((x, y) => {
      if (y.count !== x.count) return y.count - x.count;
      return x.patternId < y.patternId ? -1 : 1;
    });
    return result;
  }
}