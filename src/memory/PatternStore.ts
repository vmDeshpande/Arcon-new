import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export interface StoredPattern {
  id: string;
  modality: "audio" | "vision" | "other";
  centroid: number[];
  encounters: number;
  familiarity: number;
  lastSeenAt: number;
}

export interface StoredAssociation {
  patternA: string;
  patternB: string;
  count: number;
  lastAssociatedAt: number;
}

export interface StoredTransition {
  fromPatternId: string;
  toPatternId: string;
  occurrences: number;
}

export interface StoredTransition2 {
  fromPatternId1: string;
  fromPatternId2: string;
  toPatternId: string;
  occurrences: number;
}

export interface StoredPredictionError {
  id: string;
  timestamp: number;
  actualPatternId: string;
  previousPatternId: string | null;
  previousPatternId2: string | null;
  predictionError: number;
  classification: "novel" | "predictable" | "sequence_error" | "unpredicted";
}

export class PatternStore {
  private db: Database.Database;

  constructor(databasePath = "data/arcon.db") {
    mkdirSync(dirname(databasePath), { recursive: true });

    this.db = new Database(databasePath);

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS patterns (
        id TEXT PRIMARY KEY,
        modality TEXT NOT NULL,
        centroid TEXT NOT NULL,
        encounters INTEGER NOT NULL,
        familiarity REAL NOT NULL,
        last_seen_at INTEGER NOT NULL
      );
    `);

    this.db.exec(`
   CREATE TABLE IF NOT EXISTS pattern_transitions2 (
    from_pattern1_id TEXT NOT NULL,
    from_pattern2_id TEXT NOT NULL,
    to_pattern_id TEXT NOT NULL,
    occurrences INTEGER NOT NULL,
    PRIMARY KEY (
      from_pattern1_id,
      from_pattern2_id,
      to_pattern_id
    )
  );
`);

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS pattern_transitions (
        from_pattern_id TEXT NOT NULL,
        to_pattern_id TEXT NOT NULL,
        occurrences INTEGER NOT NULL,
        PRIMARY KEY (from_pattern_id, to_pattern_id)
      );
    `);

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS prediction_errors (
        id TEXT PRIMARY KEY,
        timestamp INTEGER NOT NULL,
        actual_pattern_id TEXT NOT NULL,
        previous_pattern_id TEXT,
        previous_pattern_id2 TEXT,
        prediction_error REAL NOT NULL,
        classification TEXT NOT NULL
      );
    `);

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS pattern_associations (
        pattern_a TEXT NOT NULL,
        pattern_b TEXT NOT NULL,
        count INTEGER NOT NULL,
        last_associated_at INTEGER NOT NULL,
        PRIMARY KEY (pattern_a, pattern_b)
      );
    `);
  }

  getPattern(id: string): StoredPattern | null {
    if (!id || typeof id !== "string") {
      throw new Error("Pattern id must be a non-empty string.");
    }

    const row = this.db
      .prepare(
        `
      SELECT id, modality, centroid, encounters, familiarity, last_seen_at
      FROM patterns WHERE id = ?
    `,
      )
      .get(id) as
        | {
            id: string;
            modality: StoredPattern["modality"];
            centroid: string;
            encounters: number;
            familiarity: number;
            last_seen_at: number;
          }
        | undefined;

    if (!row) return null;

    return {
      id: row.id,
      modality: row.modality,
      centroid: JSON.parse(row.centroid) as number[],
      encounters: row.encounters,
      familiarity: row.familiarity,
      lastSeenAt: row.last_seen_at,
    };
  }

  loadAll(): StoredPattern[] {
    const rows = this.db.prepare("SELECT * FROM patterns").all() as {
      id: string;
      modality: StoredPattern["modality"];
      centroid: string;
      encounters: number;
      familiarity: number;
      last_seen_at: number;
    }[];

    return rows.map((row) => ({
      id: row.id,
      modality: row.modality,
      centroid: JSON.parse(row.centroid) as number[],
      encounters: row.encounters,
      familiarity: row.familiarity,
      lastSeenAt: row.last_seen_at,
    }));
  }

  save(pattern: StoredPattern): void {
    this.db
      .prepare(
        `
      INSERT INTO patterns (
        id, modality, centroid, encounters, familiarity, last_seen_at
      )
      VALUES (
        @id, @modality, @centroid, @encounters, @familiarity, @lastSeenAt
      )
      ON CONFLICT(id) DO UPDATE SET
        modality = excluded.modality,
        centroid = excluded.centroid,
        encounters = excluded.encounters,
        familiarity = excluded.familiarity,
        last_seen_at = excluded.last_seen_at
    `,
      )
      .run({
        ...pattern,
        centroid: JSON.stringify(pattern.centroid),
      });
  }

  loadTransitions(): StoredTransition[] {
    return this.db
      .prepare(
        `
    SELECT
      from_pattern_id AS fromPatternId,
      to_pattern_id AS toPatternId,
      occurrences
    FROM pattern_transitions
  `,
      )
      .all() as StoredTransition[];
  }

  recordTransition(fromPatternId: string, toPatternId: string): void {
    this.db
      .prepare(
        `
    INSERT INTO pattern_transitions (
      from_pattern_id,
      to_pattern_id,
      occurrences
    )
    VALUES (?, ?, 1)
    ON CONFLICT(from_pattern_id, to_pattern_id)
    DO UPDATE SET occurrences = occurrences + 1
  `,
      )
      .run(fromPatternId, toPatternId);
  }

  loadTransitions2(): StoredTransition2[] {
    return this.db
      .prepare(
        `
    SELECT
      from_pattern1_id AS fromPatternId1,
      from_pattern2_id AS fromPatternId2,
      to_pattern_id AS toPatternId,
      occurrences
    FROM pattern_transitions2
  `,
      )
      .all() as StoredTransition2[];
  }

  recordTransition2(
    fromPatternId1: string,
    fromPatternId2: string,
    toPatternId: string,
  ): void {
    this.db
      .prepare(
        `
    INSERT INTO pattern_transitions2 (
      from_pattern1_id,
      from_pattern2_id,
      to_pattern_id,
      occurrences
    )
    VALUES (?, ?, ?, 1)
    ON CONFLICT (
      from_pattern1_id,
      from_pattern2_id,
      to_pattern_id
    )
    DO UPDATE SET occurrences = occurrences + 1
  `,
      )
      .run(fromPatternId1, fromPatternId2, toPatternId);
  }

  trimPredictionErrors(limit: number): void {
    if (limit <= 0) return;
    this.db
      .prepare(
        `
      DELETE FROM prediction_errors
      WHERE id NOT IN (
        SELECT id FROM prediction_errors ORDER BY timestamp DESC, id DESC LIMIT ?
      )
    `,
      )
      .run(limit);
  }

  recordAssociation(patternA: string, patternB: string, timestamp: number): void {
    const [a, b] = [patternA, patternB].sort();
    this.db
      .prepare(
        `
      INSERT INTO pattern_associations (pattern_a, pattern_b, count, last_associated_at)
      VALUES (?, ?, 1, ?)
      ON CONFLICT(pattern_a, pattern_b)
      DO UPDATE SET count = count + 1, last_associated_at = excluded.last_associated_at
    `,
      )
      .run(a, b, timestamp);
  }

  loadAssociations(): StoredAssociation[] {
    return this.db
      .prepare(
        `
      SELECT pattern_a AS patternA, pattern_b AS patternB, count, last_associated_at AS lastAssociatedAt
      FROM pattern_associations
      ORDER BY pattern_a ASC, pattern_b ASC
    `,
      )
      .all() as StoredAssociation[];
  }

  close(): void {
    this.db.close();
  }

  recordPredictionError(record: StoredPredictionError): void {
    this.db
      .prepare(
        `
      INSERT INTO prediction_errors (
        id, timestamp, actual_pattern_id, previous_pattern_id,
        previous_pattern_id2, prediction_error, classification
      )
      VALUES (
        @id, @timestamp, @actualPatternId, @previousPatternId,
        @previousPatternId2, @predictionError, @classification
      )
    `,
      )
      .run(record);
  }

  loadPredictionErrors(limit?: number): StoredPredictionError[] {
    const sql =
      limit && limit > 0
        ? `SELECT id, timestamp, actual_pattern_id AS actualPatternId,
            previous_pattern_id AS previousPatternId,
            previous_pattern_id2 AS previousPatternId2,
            prediction_error AS predictionError,
            classification
           FROM prediction_errors ORDER BY timestamp DESC, id DESC LIMIT ?`
        : `SELECT id, timestamp, actual_pattern_id AS actualPatternId,
            previous_pattern_id AS previousPatternId,
            previous_pattern_id2 AS previousPatternId2,
            prediction_error AS predictionError,
            classification
           FROM prediction_errors ORDER BY timestamp ASC, id ASC`;
    const rows = (limit && limit > 0
      ? this.db.prepare(sql).all(limit)
      : this.db.prepare(sql).all()) as StoredPredictionError[];
    // normalize order to ascending by timestamp
    return rows.slice().sort((a, b) => a.timestamp - b.timestamp);
  }
}
