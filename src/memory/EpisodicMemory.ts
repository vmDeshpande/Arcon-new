import { randomUUID } from "node:crypto";
import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

import type { Observation, SensoryModality } from "../core/types.js";
import type { ExperienceClassification } from "../cognition/learning/LearningEngine.js";

export interface EpisodeAttention {
  patternId: string;
  matchStatus: "new" | "matched";
  isNewPattern: boolean;
  novelty: number;
  familiarity: number;
  attention: number;
}

export interface EpisodePrediction {
  predictedPatternId: string | null;
  probabilityOfActual: number | null;
  predictionError: number | null;
  predictionAvailable: boolean;
}

export interface EpisodeLearning {
  classification: ExperienceClassification;
  learningRate: number;
}

export interface Episode {
  id: string;
  timestamp: number;
  modality: SensoryModality;
  observation: Observation;
  patternId: string | null;
  attention: EpisodeAttention | null;
  prediction: EpisodePrediction | null;
  learning: EpisodeLearning | null;
  source: string;
  metadata: Record<string, unknown>;
}

export interface EpisodeInput {
  observation: Observation;
  patternId: string | null;
  attention: EpisodeAttention | null;
  prediction: EpisodePrediction | null;
  learning: EpisodeLearning | null;
  source: string;
  metadata?: Record<string, unknown>;
}

export interface EpisodicMemoryOptions {
  databasePath?: string;
  now?: () => number;
}

export interface EpisodeQueryOptions {
  limit?: number;
}

export interface EpisodesAfterTimestampResult {
  episodes: Episode[];
  scannedRowCount: number;
  malformedDroppedCount: number;
  hasMore: boolean;
}

const DEFAULT_LIMIT = 100;

export class EpisodicMemory {
  private db: Database.Database;
  private readonly now: () => number;

  constructor(options: EpisodicMemoryOptions = {}) {
    const databasePath = options.databasePath ?? "data/arcon.db";
    mkdirSync(dirname(databasePath), { recursive: true });

    this.db = new Database(databasePath);
    this.now = options.now ?? Date.now;

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS episodes (
        id TEXT PRIMARY KEY,
        timestamp INTEGER NOT NULL,
        modality TEXT NOT NULL,
        observation TEXT NOT NULL,
        pattern_id TEXT,
        attention TEXT,
        prediction TEXT,
        learning TEXT,
        source TEXT NOT NULL,
        metadata TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
    `);

    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_episodes_timestamp ON episodes(timestamp);
    `);

    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_episodes_pattern_id ON episodes(pattern_id);
    `);
  }

  private validateInput(input: EpisodeInput): void {
    if (!input.observation) {
      throw new Error("Observation is required.");
    }
    if (!Number.isFinite(input.observation.timestamp)) {
      throw new Error("Observation timestamp must be a finite number.");
    }
    if (!input.source || typeof input.source !== "string") {
      throw new Error("Episode source must be a non-empty string.");
    }
  }

  private snapshotEpisode(episode: Episode): Episode {
    return structuredClone(episode);
  }

  record(input: EpisodeInput): Episode {
    this.validateInput(input);

    const now = this.now();
    const observation = structuredClone(input.observation);

    const episode: Episode = {
      id: randomUUID(),
      timestamp: observation.timestamp,
      modality: observation.modality,
      observation,
      patternId: input.patternId ?? null,
      attention: input.attention ? structuredClone(input.attention) : null,
      prediction: input.prediction ? structuredClone(input.prediction) : null,
      learning: input.learning ? structuredClone(input.learning) : null,
      source: input.source,
      metadata: structuredClone(input.metadata ?? {}),
    };

    this.db
      .prepare(
        `
      INSERT INTO episodes (
        id, timestamp, modality, observation, pattern_id,
        attention, prediction, learning, source, metadata, created_at
      )
      VALUES (
        @id, @timestamp, @modality, @observation, @patternId,
        @attention, @prediction, @learning, @source, @metadata, @createdAt
      )
    `,
      )
      .run({
        id: episode.id,
        timestamp: episode.timestamp,
        modality: episode.modality,
        observation: JSON.stringify(episode.observation),
        patternId: episode.patternId,
        attention: episode.attention ? JSON.stringify(episode.attention) : null,
        prediction: episode.prediction ? JSON.stringify(episode.prediction) : null,
        learning: episode.learning ? JSON.stringify(episode.learning) : null,
        source: episode.source,
        metadata: JSON.stringify(episode.metadata),
        createdAt: now,
      });

    return this.snapshotEpisode(episode);
  }

  get(id: string): Episode | null {
    if (!id || typeof id !== "string") {
      throw new Error("Episode id must be a non-empty string.");
    }

    const row = this.db
      .prepare(
        `
      SELECT id, timestamp, modality, observation, pattern_id,
             attention, prediction, learning, source, metadata, created_at
      FROM episodes WHERE id = ?
    `,
      )
      .get(id) as StoredEpisodeRow | undefined;

    if (!row) return null;

    return this.snapshotEpisode(this.deserializeEpisode(row));
  }

  getRecent(options: EpisodeQueryOptions = {}): Episode[] {
    const limit = this.normalizeLimit(options.limit);
    const rows = this.db
      .prepare(
        `
      SELECT id, timestamp, modality, observation, pattern_id,
             attention, prediction, learning, source, metadata, created_at
      FROM episodes
      ORDER BY timestamp DESC, id DESC
      LIMIT ?
    `,
      )
      .all(limit) as StoredEpisodeRow[];

    const episodes: Episode[] = [];
    for (const row of rows) {
      const episode = this.deserializeEpisodeSafe(row);
      if (episode) episodes.push(episode);
    }
    return episodes;
  }

  getByPatternId(
    patternId: string,
    options: EpisodeQueryOptions = {},
  ): Episode[] {
    if (!patternId || typeof patternId !== "string") {
      throw new Error("Pattern id must be a non-empty string.");
    }

    const limit = this.normalizeLimit(options.limit);
    const rows = this.db
      .prepare(
        `
      SELECT id, timestamp, modality, observation, pattern_id,
             attention, prediction, learning, source, metadata, created_at
      FROM episodes
      WHERE pattern_id = ?
      ORDER BY timestamp DESC, id DESC
      LIMIT ?
    `,
      )
      .all(patternId, limit) as StoredEpisodeRow[];

    const episodes: Episode[] = [];
    for (const row of rows) {
      const episode = this.deserializeEpisodeSafe(row);
      if (episode) episodes.push(episode);
    }
    return episodes;
  }

  getByTimestampRange(
    start: number,
    end: number,
    options: EpisodeQueryOptions = {},
  ): Episode[] {
    if (!Number.isFinite(start) || !Number.isFinite(end)) {
      throw new Error("Start and end timestamps must be finite numbers.");
    }
    if (start > end) {
      throw new Error("Start timestamp must not be after end timestamp.");
    }

    const limit = this.normalizeLimit(options.limit);
    const rows = this.db
      .prepare(
        `
      SELECT id, timestamp, modality, observation, pattern_id,
             attention, prediction, learning, source, metadata, created_at
      FROM episodes
      WHERE timestamp >= ? AND timestamp <= ?
      ORDER BY timestamp ASC, id ASC
      LIMIT ?
    `,
      )
      .all(start, end, limit) as StoredEpisodeRow[];

    const episodes: Episode[] = [];
    for (const row of rows) {
      const episode = this.deserializeEpisodeSafe(row);
      if (episode) episodes.push(episode);
    }
    return episodes;
  }

  // Bounded strict-after range scan for temporal consumers (M14c-B).
  //
  // Only rows with timestamp strictly greater than `cutoff` match, ordered by
  // (timestamp ASC, id ASC) — the same deterministic secondary key as
  // getByTimestampRange. The scan fetches at most `limit + 1` raw rows at the
  // storage layer so callers can distinguish an exact fit from truncation:
  // `hasMore` is true when the probe row exists, meaning eligible stored rows
  // beyond `limit` may have been omitted from `episodes`. `episodes` holds at
  // most `limit` valid episodes. Unlike the older query methods, malformed
  // rows in the scanned window are counted in `malformedDroppedCount` instead
  // of being silently omitted: a row counts as malformed when its stored
  // JSON cannot be deserialized or its timestamp column is not a finite
  // number. Callers must still treat any positive malformed count as
  // incomplete history — the dropped rows cannot be reconstructed here.
  getEpisodesAfterTimestamp(
    cutoff: number,
    options: EpisodeQueryOptions = {},
  ): EpisodesAfterTimestampResult {
    if (typeof cutoff !== "number" || !Number.isFinite(cutoff)) {
      throw new Error("Cutoff timestamp must be a finite number.");
    }

    const limit = this.normalizeLimit(options.limit);
    const rows = this.db
      .prepare(
        `
      SELECT id, timestamp, modality, observation, pattern_id,
             attention, prediction, learning, source, metadata, created_at
      FROM episodes
      WHERE timestamp > ?
      ORDER BY timestamp ASC, id ASC
      LIMIT ?
    `,
      )
      .all(cutoff, limit + 1) as StoredEpisodeRow[];

    const episodes: Episode[] = [];
    let malformedDroppedCount = 0;
    for (const row of rows) {
      const episode = this.deserializeEpisodeSafe(row);
      if (
        episode === null ||
        typeof episode.timestamp !== "number" ||
        !Number.isFinite(episode.timestamp)
      ) {
        malformedDroppedCount += 1;
        continue;
      }
      if (episodes.length < limit) {
        episodes.push(episode);
      }
    }

    return {
      episodes,
      scannedRowCount: rows.length,
      malformedDroppedCount,
      hasMore: rows.length > limit,
    };
  }

  private deserializeEpisodeSafe(row: StoredEpisodeRow): Episode | null {
    try {
      return this.deserializeEpisode(row);
    } catch {
      return null;
    }
  }

  private normalizeLimit(limit?: number): number {
    if (limit === undefined || limit === null) return DEFAULT_LIMIT;
    if (!Number.isInteger(limit) || limit < 1) {
      throw new Error("Limit must be a positive integer.");
    }
    return limit;
  }

  private deserializeEpisode(row: StoredEpisodeRow): Episode {
    let observation: Observation;
    try {
      observation = JSON.parse(row.observation) as Observation;
    } catch {
      throw new Error(`Corrupt episode ${row.id}: observation is not valid JSON.`);
    }

    let attention: EpisodeAttention | null = null;
    if (row.attention !== null) {
      try {
        attention = JSON.parse(row.attention) as EpisodeAttention;
      } catch {
        throw new Error(`Corrupt episode ${row.id}: attention is not valid JSON.`);
      }
    }

    let prediction: EpisodePrediction | null = null;
    if (row.prediction !== null) {
      try {
        prediction = JSON.parse(row.prediction) as EpisodePrediction;
      } catch {
        throw new Error(`Corrupt episode ${row.id}: prediction is not valid JSON.`);
      }
    }

    let learning: EpisodeLearning | null = null;
    if (row.learning !== null) {
      try {
        learning = JSON.parse(row.learning) as EpisodeLearning;
      } catch {
        throw new Error(`Corrupt episode ${row.id}: learning is not valid JSON.`);
      }
    }

    let metadata: Record<string, unknown> = {};
    try {
      metadata = JSON.parse(row.metadata) as Record<string, unknown>;
    } catch {
      throw new Error(`Corrupt episode ${row.id}: metadata is not valid JSON.`);
    }

    return {
      id: row.id,
      timestamp: row.timestamp,
      modality: row.modality,
      observation,
      patternId: row.pattern_id,
      attention,
      prediction,
      learning,
      source: row.source,
      metadata,
    };
  }

  getEntryCount(): number {
    const row = this.db
      .prepare("SELECT COUNT(*) AS count FROM episodes")
      .get() as { count: number };
    return row.count;
  }

  close(): void {
    this.db.close();
  }
}

interface StoredEpisodeRow {
  id: string;
  timestamp: number;
  modality: SensoryModality;
  observation: string;
  pattern_id: string | null;
  attention: string | null;
  prediction: string | null;
  learning: string | null;
  source: string;
  metadata: string;
  created_at: number;
}
