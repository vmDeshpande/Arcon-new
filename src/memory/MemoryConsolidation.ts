import { randomUUID } from "node:crypto";
import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

import type { Episode } from "./EpisodicMemory.js";
import type { StoredPattern } from "./PatternStore.js";

export type ConsolidationType =
  | "pattern_statistics"
  | "pattern_sequence"
  | "pattern_association"
  | "prediction_outcome";

export interface ConsolidatedMemory {
  id: string;
  type: ConsolidationType;
  patternId: string | null;
  subjectPatternId: string | null;
  predicate: string | null;
  objectPatternId: string | null;
  episodeCount: number;
  firstObservedAt: number;
  lastObservedAt: number;
  avgFamiliarity: number | null;
  avgAttention: number | null;
  avgPredictionError: number | null;
  successorPatternId: string | null;
  successorCount: number;
  sourceEpisodeIds: string[];
  timeRangeStart: number;
  timeRangeEnd: number;
  consolidatedAt: number;
  evidenceCount: number;
}

export interface ConsolidatedMemoryInput {
  type: ConsolidationType;
  patternId?: string | null;
  subjectPatternId?: string | null;
  predicate?: string | null;
  objectPatternId?: string | null;
  episodeCount: number;
  firstObservedAt: number;
  lastObservedAt: number;
  avgFamiliarity?: number | null;
  avgAttention?: number | null;
  avgPredictionError?: number | null;
  successorPatternId?: string | null;
  successorCount?: number;
  sourceEpisodeIds: string[];
  timeRangeStart: number;
  timeRangeEnd: number;
  evidenceCount: number;
}

export interface MemoryConsolidationOptions {
  databasePath?: string;
  now?: () => number;
  batchSize?: number;
}

export interface ConsolidationResult {
  processedEpisodes: number;
  createdRecords: number;
  updatedRecords: number;
  skippedRecords: number;
  errors: string[];
}

const DEFAULT_BATCH_SIZE = 100;
const CONSOLIDATION_TABLE = "consolidated_memories";
export class MemoryConsolidation {
  private db: Database.Database;
  private readonly now: () => number;
  private readonly batchSize: number;

  constructor(options: MemoryConsolidationOptions = {}) {
    const databasePath = options.databasePath ?? "data/arcon.db";

    mkdirSync(dirname(databasePath), { recursive: true });

    this.db = new Database(databasePath);
    this.now = options.now ?? Date.now;
    this.batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;

    this.initializeSchema();
  }

  getBatchSize(): number {
    return this.batchSize;
  }

  private initializeSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS ${CONSOLIDATION_TABLE} (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        pattern_id TEXT,
        subject_pattern_id TEXT,
        predicate TEXT,
        object_pattern_id TEXT,
        episode_count INTEGER NOT NULL,
        first_observed_at INTEGER NOT NULL,
        last_observed_at INTEGER NOT NULL,
        avg_familiarity REAL,
        avg_attention REAL,
        avg_prediction_error REAL,
        successor_pattern_id TEXT,
        successor_count INTEGER NOT NULL DEFAULT 0,
        source_episode_ids TEXT NOT NULL,
        time_range_start INTEGER NOT NULL,
        time_range_end INTEGER NOT NULL,
        consolidated_at INTEGER NOT NULL,
        evidence_count INTEGER NOT NULL
      );
    `);

    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_consolidated_type ON ${CONSOLIDATION_TABLE}(type);
    `);
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_consolidated_pattern ON ${CONSOLIDATION_TABLE}(pattern_id);
    `);
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_consolidated_subject ON ${CONSOLIDATION_TABLE}(subject_pattern_id);
    `);
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_consolidated_object ON ${CONSOLIDATION_TABLE}(object_pattern_id);
    `);
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_consolidated_time ON ${CONSOLIDATION_TABLE}(consolidated_at);
    `);
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_consolidated_range ON ${CONSOLIDATION_TABLE}(time_range_start, time_range_end);
    `);

    this.db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_consolidated_unique_pattern_stats
      ON ${CONSOLIDATION_TABLE}(type, pattern_id)
      WHERE type = 'pattern_statistics';
    `);
    this.db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_consolidated_unique_sequence
      ON ${CONSOLIDATION_TABLE}(type, subject_pattern_id, predicate, object_pattern_id)
      WHERE type = 'pattern_sequence';
    `);
    this.db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_consolidated_unique_association
      ON ${CONSOLIDATION_TABLE}(type, pattern_id, subject_pattern_id)
      WHERE type = 'pattern_association';
    `);
    this.db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_consolidated_unique_prediction
      ON ${CONSOLIDATION_TABLE}(type, pattern_id)
      WHERE type = 'prediction_outcome';
    `);
  }

  private validateInput(input: ConsolidatedMemoryInput): void {
    if (!input.type || typeof input.type !== "string") {
      throw new Error("Consolidation type is required.");
    }
    if (input.episodeCount < 0) {
      throw new Error("Episode count must be non-negative.");
    }
    if (!Number.isFinite(input.firstObservedAt) || input.firstObservedAt < 0) {
      throw new Error("firstObservedAt must be a finite non-negative number.");
    }
    if (!Number.isFinite(input.lastObservedAt) || input.lastObservedAt < 0) {
      throw new Error("lastObservedAt must be a finite non-negative number.");
    }
    if (input.firstObservedAt > input.lastObservedAt) {
      throw new Error("firstObservedAt must not be after lastObservedAt.");
    }
    if (!Array.isArray(input.sourceEpisodeIds)) {
      throw new Error("sourceEpisodeIds must be an array.");
    }
    if (!Number.isFinite(input.timeRangeStart) || input.timeRangeStart < 0) {
      throw new Error("timeRangeStart must be a finite non-negative number.");
    }
    if (!Number.isFinite(input.timeRangeEnd) || input.timeRangeEnd < 0) {
      throw new Error("timeRangeEnd must be a finite non-negative number.");
    }
    if (input.timeRangeStart > input.timeRangeEnd) {
      throw new Error("timeRangeStart must not be after timeRangeEnd.");
    }
    if (input.evidenceCount < 0) {
      throw new Error("evidenceCount must be non-negative.");
    }
  }

  private snapshotMemory(memory: ConsolidatedMemory): ConsolidatedMemory {
    return structuredClone(memory);
  }

  private deserializeMemory(row: StoredConsolidatedRow): ConsolidatedMemory {
    let sourceEpisodeIds: string[];
    try {
      sourceEpisodeIds = JSON.parse(row.source_episode_ids);
      if (!Array.isArray(sourceEpisodeIds)) {
        throw new Error("source_episode_ids is not an array");
      }
    } catch {
      throw new Error(
        `Corrupt consolidated memory ${row.id}: source_episode_ids is not valid JSON.`,
      );
    }

    return {
      id: row.id,
      type: row.type,
      patternId: row.pattern_id,
      subjectPatternId: row.subject_pattern_id,
      predicate: row.predicate,
      objectPatternId: row.object_pattern_id,
      episodeCount: row.episode_count,
      firstObservedAt: row.first_observed_at,
      lastObservedAt: row.last_observed_at,
      avgFamiliarity: row.avg_familiarity ?? null,
      avgAttention: row.avg_attention ?? null,
      avgPredictionError: row.avg_prediction_error ?? null,
      successorPatternId: row.successor_pattern_id,
      successorCount: row.successor_count ?? 0,
      sourceEpisodeIds,
      timeRangeStart: row.time_range_start,
      timeRangeEnd: row.time_range_end,
      consolidatedAt: row.consolidated_at,
      evidenceCount: row.evidence_count,
    };
  }

  private deserializeMemorySafe(row: StoredConsolidatedRow): ConsolidatedMemory | null {
    try {
      return this.deserializeMemory(row);
    } catch {
      return null;
    }
  }

  upsert(input: ConsolidatedMemoryInput): ConsolidatedMemory {
    this.validateInput(input);

    const now = this.now();

    const existing = this.findExisting(input);

    let memory: ConsolidatedMemory;

    if (existing) {
      memory = this.deserializeMemory(existing);

      const existingEpisodeIds = new Set(memory.sourceEpisodeIds);
      let newEpisodesAdded = 0;
      for (const epId of input.sourceEpisodeIds) {
        if (!existingEpisodeIds.has(epId)) {
          existingEpisodeIds.add(epId);
          newEpisodesAdded++;
        }
      }

      if (newEpisodesAdded === 0) {
        return this.snapshotMemory(memory);
      }

      memory.sourceEpisodeIds = Array.from(existingEpisodeIds);
      memory.episodeCount = input.episodeCount;
      memory.evidenceCount = input.evidenceCount;
      memory.lastObservedAt = input.lastObservedAt;
      memory.timeRangeEnd = input.timeRangeEnd;

      if (input.avgFamiliarity !== null && input.avgFamiliarity !== undefined) {
        memory.avgFamiliarity = input.avgFamiliarity;
      }
      if (input.avgAttention !== null && input.avgAttention !== undefined) {
        memory.avgAttention = input.avgAttention;
      }
      if (input.avgPredictionError !== null && input.avgPredictionError !== undefined) {
        memory.avgPredictionError = input.avgPredictionError;
      }
      if (input.successorPatternId !== null && input.successorPatternId !== undefined) {
        memory.successorPatternId = input.successorPatternId;
      }
      if (input.successorCount !== null && input.successorCount !== undefined) {
        memory.successorCount = input.successorCount;
      }

      memory.consolidatedAt = now;
    } else {
      memory = {
        id: randomUUID(),
        type: input.type,
        patternId: input.patternId ?? null,
        subjectPatternId: input.subjectPatternId ?? null,
        predicate: input.predicate ?? null,
        objectPatternId: input.objectPatternId ?? null,
        episodeCount: input.episodeCount,
        firstObservedAt: input.firstObservedAt,
        lastObservedAt: input.lastObservedAt,
        avgFamiliarity: input.avgFamiliarity ?? null,
        avgAttention: input.avgAttention ?? null,
        avgPredictionError: input.avgPredictionError ?? null,
        successorPatternId: input.successorPatternId ?? null,
        successorCount: input.successorCount ?? 0,
        sourceEpisodeIds: [...input.sourceEpisodeIds],
        timeRangeStart: input.timeRangeStart,
        timeRangeEnd: input.timeRangeEnd,
        consolidatedAt: now,
        evidenceCount: input.evidenceCount,
      };
    }

    this.db
      .prepare(
        `
      INSERT INTO ${CONSOLIDATION_TABLE} (
        id, type, pattern_id, subject_pattern_id, predicate, object_pattern_id,
        episode_count, first_observed_at, last_observed_at,
        avg_familiarity, avg_attention, avg_prediction_error,
        successor_pattern_id, successor_count,
        source_episode_ids, time_range_start, time_range_end,
        consolidated_at, evidence_count
      )
      VALUES (
        @id, @type, @patternId, @subjectPatternId, @predicate, @objectPatternId,
        @episodeCount, @firstObservedAt, @lastObservedAt,
        @avgFamiliarity, @avgAttention, @avgPredictionError,
        @successorPatternId, @successorCount,
        @sourceEpisodeIds, @timeRangeStart, @timeRangeEnd,
        @consolidatedAt, @evidenceCount
      )
      ON CONFLICT(id) DO UPDATE SET
        type = excluded.type,
        pattern_id = excluded.pattern_id,
        subject_pattern_id = excluded.subject_pattern_id,
        predicate = excluded.predicate,
        object_pattern_id = excluded.object_pattern_id,
        episode_count = excluded.episode_count,
        first_observed_at = excluded.first_observed_at,
        last_observed_at = excluded.last_observed_at,
        avg_familiarity = excluded.avg_familiarity,
        avg_attention = excluded.avg_attention,
        avg_prediction_error = excluded.avg_prediction_error,
        successor_pattern_id = excluded.successor_pattern_id,
        successor_count = excluded.successor_count,
        source_episode_ids = excluded.source_episode_ids,
        time_range_start = excluded.time_range_start,
        time_range_end = excluded.time_range_end,
        consolidated_at = excluded.consolidated_at,
        evidence_count = excluded.evidence_count
    `,
      )
      .run({
        id: memory.id,
        type: memory.type,
        patternId: memory.patternId,
        subjectPatternId: memory.subjectPatternId,
        predicate: memory.predicate,
        objectPatternId: memory.objectPatternId,
        episodeCount: memory.episodeCount,
        firstObservedAt: memory.firstObservedAt,
        lastObservedAt: memory.lastObservedAt,
        avgFamiliarity: memory.avgFamiliarity,
        avgAttention: memory.avgAttention,
        avgPredictionError: memory.avgPredictionError,
        successorPatternId: memory.successorPatternId,
        successorCount: memory.successorCount,
        sourceEpisodeIds: JSON.stringify(memory.sourceEpisodeIds),
        timeRangeStart: memory.timeRangeStart,
        timeRangeEnd: memory.timeRangeEnd,
        consolidatedAt: memory.consolidatedAt,
        evidenceCount: memory.evidenceCount,
      });

    return this.snapshotMemory(memory);
  }

  private findExisting(input: ConsolidatedMemoryInput): StoredConsolidatedRow | undefined {
    let sql: string;
    let params: (string | null)[];

    switch (input.type) {
      case "pattern_statistics":
        sql = `SELECT * FROM ${CONSOLIDATION_TABLE} WHERE type = ? AND pattern_id = ?`;
        params = [input.type, input.patternId];
        break;
      case "pattern_sequence":
        sql = `SELECT * FROM ${CONSOLIDATION_TABLE} WHERE type = ? AND subject_pattern_id = ? AND predicate = ? AND object_pattern_id = ?`;
        params = [input.type, input.subjectPatternId, input.predicate, input.objectPatternId];
        break;
      case "pattern_association":
        sql = `SELECT * FROM ${CONSOLIDATION_TABLE} WHERE type = ? AND pattern_id = ? AND subject_pattern_id = ?`;
        params = [input.type, input.patternId, input.subjectPatternId];
        break;
      case "prediction_outcome":
        sql = `SELECT * FROM ${CONSOLIDATION_TABLE} WHERE type = ? AND pattern_id = ?`;
        params = [input.type, input.patternId];
        break;
      default:
        return undefined;
    }

    return this.db.prepare(sql).get(...params) as StoredConsolidatedRow | undefined;
  }

  get(id: string): ConsolidatedMemory | null {
    if (!id || typeof id !== "string") {
      throw new Error("Consolidated memory id must be a non-empty string.");
    }

    const row = this.db
      .prepare(`SELECT * FROM ${CONSOLIDATION_TABLE} WHERE id = ?`)
      .get(id) as StoredConsolidatedRow | undefined;

    if (!row) return null;

    return this.snapshotMemory(this.deserializeMemory(row));
  }

  getByType(type: ConsolidationType, limit = 100): ConsolidatedMemory[] {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new Error("Limit must be a positive integer.");
    }

    const rows = this.db
      .prepare(`SELECT * FROM ${CONSOLIDATION_TABLE} WHERE type = ? ORDER BY consolidated_at DESC LIMIT ?`)
      .all(type, limit) as StoredConsolidatedRow[];

    const memories: ConsolidatedMemory[] = [];
    for (const row of rows) {
      const memory = this.deserializeMemorySafe(row);
      if (memory) memories.push(memory);
    }
    return memories;
  }

  getByPatternId(patternId: string, limit = 100): ConsolidatedMemory[] {
    if (!patternId || typeof patternId !== "string") {
      throw new Error("Pattern id must be a non-empty string.");
    }
    if (!Number.isInteger(limit) || limit < 1) {
      throw new Error("Limit must be a positive integer.");
    }

    const rows = this.db
      .prepare(
        `SELECT * FROM ${CONSOLIDATION_TABLE} WHERE pattern_id = ? OR subject_pattern_id = ? OR object_pattern_id = ? ORDER BY consolidated_at DESC LIMIT ?`,
      )
      .all(patternId, patternId, patternId, limit) as StoredConsolidatedRow[];

    const memories: ConsolidatedMemory[] = [];
    for (const row of rows) {
      const memory = this.deserializeMemorySafe(row);
      if (memory) memories.push(memory);
    }
    return memories;
  }

  getAll(limit = 100): ConsolidatedMemory[] {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new Error("Limit must be a positive integer.");
    }

    const rows = this.db
      .prepare(`SELECT * FROM ${CONSOLIDATION_TABLE} ORDER BY consolidated_at DESC LIMIT ?`)
      .all(limit) as StoredConsolidatedRow[];

    const memories: ConsolidatedMemory[] = [];
    for (const row of rows) {
      const memory = this.deserializeMemorySafe(row);
      if (memory) memories.push(memory);
    }
    return memories;
  }

  getEntryCount(): number {
    const row = this.db
      .prepare(`SELECT COUNT(*) AS count FROM ${CONSOLIDATION_TABLE}`)
      .get() as { count: number };
    return row.count;
  }

  close(): void {
    this.db.close();
  }
}

interface StoredConsolidatedRow {
  id: string;
  type: ConsolidationType;
  pattern_id: string | null;
  subject_pattern_id: string | null;
  predicate: string | null;
  object_pattern_id: string | null;
  episode_count: number;
  first_observed_at: number;
  last_observed_at: number;
  avg_familiarity: number | null;
  avg_attention: number | null;
  avg_prediction_error: number | null;
  successor_pattern_id: string | null;
  successor_count: number;
  source_episode_ids: string;
  time_range_start: number;
  time_range_end: number;
  consolidated_at: number;
  evidence_count: number;
}

export interface ConsolidationEngine {
  consolidate(episodes: Episode[], patterns: Map<string, StoredPattern>): ConsolidationResult;
}

export function createConsolidationEngine(
  memory: MemoryConsolidation,
): ConsolidationEngine {
  return {
    consolidate(episodes: Episode[], patterns: Map<string, StoredPattern>): ConsolidationResult {
      const result: ConsolidationResult = {
        processedEpisodes: 0,
        createdRecords: 0,
        updatedRecords: 0,
        skippedRecords: 0,
        errors: [],
      };

      if (episodes.length === 0) {
        return result;
      }

      const episodesByPattern = new Map<string, Episode[]>();
      const episodesWithPattern: Episode[] = [];

      for (const episode of episodes) {
        result.processedEpisodes++;
        if (episode.patternId) {
          episodesWithPattern.push(episode);
          const existing = episodesByPattern.get(episode.patternId) ?? [];
          existing.push(episode);
          episodesByPattern.set(episode.patternId, existing);
        }
      }

      for (const [patternId, patternEpisodes] of episodesByPattern) {
        try {
          const pattern = patterns.get(patternId);
          if (!pattern) {
            result.skippedRecords++;
            continue;
          }

          const existingStats = memory.getByPatternId(patternId).find(
            (m) => m.type === "pattern_statistics" && m.patternId === patternId,
          );

          let combinedEpisodeCount: number;
          let combinedFirstObservedAt: number;
          let combinedLastObservedAt: number;
          let combinedAvgFamiliarity: number | null;
          let combinedAvgAttention: number | null;
          let combinedAvgPredictionError: number | null;
          let combinedSourceIds: string[];

          if (existingStats) {
            const existingIds = new Set(existingStats.sourceEpisodeIds);
            const newEpisodes = patternEpisodes.filter((e) => !existingIds.has(e.id));
            const newSourceIds = newEpisodes.map((e) => e.id);

            if (newEpisodes.length === 0) {
              result.skippedRecords++;
              continue;
            }

            combinedEpisodeCount = existingStats.episodeCount + newEpisodes.length;
            combinedFirstObservedAt = Math.min(existingStats.firstObservedAt, ...newEpisodes.map((e) => e.timestamp));
            combinedLastObservedAt = Math.max(existingStats.lastObservedAt, ...newEpisodes.map((e) => e.timestamp));

            const familiarityValues = newEpisodes
              .map((e) => e.attention?.familiarity)
              .filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v));
            const newAvgFamiliarity =
              familiarityValues.length > 0
                ? familiarityValues.reduce((a, b) => a + b, 0) / familiarityValues.length
                : null;

            const attentionValues = newEpisodes
              .map((e) => e.attention?.attention)
              .filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v));
            const newAvgAttention =
              attentionValues.length > 0
                ? attentionValues.reduce((a, b) => a + b, 0) / attentionValues.length
                : null;

            const predictionErrors = newEpisodes
              .map((e) => e.prediction?.predictionError)
              .filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v));
            const newAvgPredictionError =
              predictionErrors.length > 0
                ? predictionErrors.reduce((a, b) => a + b, 0) / predictionErrors.length
                : null;

            combinedAvgFamiliarity = weightedAverage(
              existingStats.avgFamiliarity,
              existingStats.episodeCount,
              newAvgFamiliarity,
              newEpisodes.length,
            );
            combinedAvgAttention = weightedAverage(
              existingStats.avgAttention,
              existingStats.episodeCount,
              newAvgAttention,
              newEpisodes.length,
            );
            combinedAvgPredictionError = weightedAverage(
              existingStats.avgPredictionError,
              existingStats.episodeCount,
              newAvgPredictionError,
              newEpisodes.length,
            );

            combinedSourceIds = [...existingStats.sourceEpisodeIds, ...newSourceIds];
          } else {
            combinedEpisodeCount = patternEpisodes.length;
            const timestamps = patternEpisodes.map((e) => e.timestamp).sort((a, b) => a - b);
            combinedFirstObservedAt = timestamps[0];
            combinedLastObservedAt = timestamps[timestamps.length - 1];

            const familiarityValues = patternEpisodes
              .map((e) => e.attention?.familiarity)
              .filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v));
            combinedAvgFamiliarity =
              familiarityValues.length > 0
                ? familiarityValues.reduce((a, b) => a + b, 0) / familiarityValues.length
                : null;

            const attentionValues = patternEpisodes
              .map((e) => e.attention?.attention)
              .filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v));
            combinedAvgAttention =
              attentionValues.length > 0
                ? attentionValues.reduce((a, b) => a + b, 0) / attentionValues.length
                : null;

            const predictionErrors = patternEpisodes
              .map((e) => e.prediction?.predictionError)
              .filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v));
            combinedAvgPredictionError =
              predictionErrors.length > 0
                ? predictionErrors.reduce((a, b) => a + b, 0) / predictionErrors.length
                : null;

            combinedSourceIds = patternEpisodes.map((e) => e.id);
          }

          const input: ConsolidatedMemoryInput = {
            type: "pattern_statistics",
            patternId,
            episodeCount: combinedEpisodeCount,
            firstObservedAt: combinedFirstObservedAt,
            lastObservedAt: combinedLastObservedAt,
            avgFamiliarity: combinedAvgFamiliarity,
            avgAttention: combinedAvgAttention,
            avgPredictionError: combinedAvgPredictionError,
            sourceEpisodeIds: combinedSourceIds,
            timeRangeStart: combinedFirstObservedAt,
            timeRangeEnd: combinedLastObservedAt,
            evidenceCount: combinedEpisodeCount,
          };

          const beforeCount = memory.getEntryCount();
          memory.upsert(input);
          const afterCount = memory.getEntryCount();

          if (afterCount > beforeCount) {
            result.createdRecords++;
          } else if (existingStats) {
            result.updatedRecords++;
          } else {
            result.skippedRecords++;
          }
        } catch (error) {
          result.errors.push(
            `Failed to consolidate pattern ${patternId}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }

      const sequencesByKey = new Map<string, { subject: string; predicate: string; object: string; episodes: Episode[] }>();

      for (const episode of episodesWithPattern) {
        if (!episode.patternId || !episode.prediction?.predictedPatternId) continue;

        const successorPatternId = episode.prediction.predictedPatternId;
        if (successorPatternId === episode.patternId) continue;

        const key = `${episode.patternId}|followed_by|${successorPatternId}`;
        const existing = sequencesByKey.get(key);
        if (existing) {
          existing.episodes.push(episode);
        } else {
          sequencesByKey.set(key, {
            subject: episode.patternId,
            predicate: "followed_by",
            object: successorPatternId,
            episodes: [episode],
          });
        }
      }

      for (const [, seqData] of sequencesByKey) {
        try {
          const subjectPattern = patterns.get(seqData.subject);
          if (!subjectPattern) {
            result.skippedRecords++;
            continue;
          }

          const existingSeq = memory.getByPatternId(seqData.subject).find(
            (m) =>
              m.type === "pattern_sequence" &&
              m.subjectPatternId === seqData.subject &&
              m.predicate === seqData.predicate &&
              m.objectPatternId === seqData.object,
          );

          let combinedEpisodeCount: number;
          let combinedFirstObservedAt: number;
          let combinedLastObservedAt: number;
          let combinedSourceIds: string[];

          if (existingSeq) {
            const existingIds = new Set(existingSeq.sourceEpisodeIds);
            const newEpisodes = seqData.episodes.filter((e) => !existingIds.has(e.id));
            const newSourceIds = newEpisodes.map((e) => e.id);

            if (newEpisodes.length === 0) {
              result.skippedRecords++;
              continue;
            }

            combinedEpisodeCount = existingSeq.episodeCount + newEpisodes.length;
            combinedFirstObservedAt = Math.min(existingSeq.firstObservedAt, ...newEpisodes.map((e) => e.timestamp));
            combinedLastObservedAt = Math.max(existingSeq.lastObservedAt, ...newEpisodes.map((e) => e.timestamp));
            combinedSourceIds = [...existingSeq.sourceEpisodeIds, ...newSourceIds];
          } else {
            combinedEpisodeCount = seqData.episodes.length;
            const timestamps = seqData.episodes.map((e) => e.timestamp).sort((a, b) => a - b);
            combinedFirstObservedAt = timestamps[0];
            combinedLastObservedAt = timestamps[timestamps.length - 1];
            combinedSourceIds = seqData.episodes.map((e) => e.id);
          }

          const input: ConsolidatedMemoryInput = {
            type: "pattern_sequence",
            subjectPatternId: seqData.subject,
            predicate: seqData.predicate,
            objectPatternId: seqData.object,
            episodeCount: combinedEpisodeCount,
            firstObservedAt: combinedFirstObservedAt,
            lastObservedAt: combinedLastObservedAt,
            successorPatternId: seqData.object,
            successorCount: combinedEpisodeCount,
            sourceEpisodeIds: combinedSourceIds,
            timeRangeStart: combinedFirstObservedAt,
            timeRangeEnd: combinedLastObservedAt,
            evidenceCount: combinedEpisodeCount,
          };

          const beforeCount = memory.getEntryCount();
          memory.upsert(input);
          const afterCount = memory.getEntryCount();

          if (afterCount > beforeCount) {
            result.createdRecords++;
          } else if (existingSeq) {
            result.updatedRecords++;
          } else {
            result.skippedRecords++;
          }
        } catch (error) {
          result.errors.push(
            `Failed to consolidate sequence ${seqData.subject} -> ${seqData.object}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }

      return result;
    },
  };
}

function weightedAverage(
  existingAvg: number | null,
  existingCount: number,
  newAvg: number | null,
  newCount: number,
): number | null {
  if (existingAvg === null && newAvg === null) return null;
  if (existingAvg === null) return newAvg;
  if (newAvg === null) return existingAvg;
  if (existingCount === 0) return newAvg;
  if (newCount === 0) return existingAvg;
  return (existingAvg * existingCount + newAvg * newCount) / (existingCount + newCount);
}