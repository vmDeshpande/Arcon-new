import { randomUUID } from "node:crypto";
import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export type SemanticStatus = "candidate" | "supported" | "disputed";
export type EvidenceType = "supporting" | "contradicting";

export interface SemanticKnowledge {
  id: string;
  subject: string;
  predicate: string;
  object: string;
  createdAt: number;
  updatedAt: number;
  supportingEpisodeIds: string[];
  contradictingEpisodeIds: string[];
  evidenceCount: number;
  confidence: number;
  source: string;
  status: SemanticStatus;
}

export interface SemanticCandidateInput {
  subject: string;
  predicate: string;
  object: string;
  source: string;
  episodeId: string;
  evidence: EvidenceType;
}

export interface SemanticKnowledgeOptions {
  databasePath?: string;
  now?: () => number;
  supportThreshold?: number;
}

export interface SemanticQueryOptions {
  limit?: number;
}

const DEFAULT_LIMIT = 100;
const DEFAULT_SUPPORT_THRESHOLD = 2;
const CONFIDENCE_DISPUTED_THRESHOLD = 0.5;

export class SemanticMemory {
  private db: Database.Database;
  private readonly now: () => number;
  private readonly supportThreshold: number;

  constructor(options: SemanticKnowledgeOptions = {}) {
    const databasePath = options.databasePath ?? "data/arcon.db";
    mkdirSync(dirname(databasePath), { recursive: true });

    this.db = new Database(databasePath);
    this.now = options.now ?? Date.now;
    this.supportThreshold =
      options.supportThreshold ?? DEFAULT_SUPPORT_THRESHOLD;

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS semantic_knowledge (
        id TEXT PRIMARY KEY,
        subject TEXT NOT NULL,
        predicate TEXT NOT NULL,
        object TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        supporting_episode_ids TEXT NOT NULL,
        contradicting_episode_ids TEXT NOT NULL,
        evidence_count INTEGER NOT NULL,
        confidence REAL NOT NULL,
        source TEXT NOT NULL,
        status TEXT NOT NULL
      );
    `);

    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_semantic_subject ON semantic_knowledge(subject);
    `);

    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_semantic_predicate ON semantic_knowledge(predicate);
    `);

    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_semantic_status ON semantic_knowledge(status);
    `);
  }

  private validateInput(input: SemanticCandidateInput): void {
    if (!input.subject || typeof input.subject !== "string") {
      throw new Error("subject must be a non-empty string.");
    }
    if (!input.predicate || typeof input.predicate !== "string") {
      throw new Error("predicate must be a non-empty string.");
    }
    if (!input.object || typeof input.object !== "string") {
      throw new Error("object must be a non-empty string.");
    }
    if (!input.source || typeof input.source !== "string") {
      throw new Error("source must be a non-empty string.");
    }
    if (!input.episodeId || typeof input.episodeId !== "string") {
      throw new Error("episodeId must be a non-empty string.");
    }
    if (input.evidence !== "supporting" && input.evidence !== "contradicting") {
      throw new Error("evidence must be 'supporting' or 'contradicting'.");
    }
  }

  private validateId(id: string): void {
    if (!id || typeof id !== "string") {
      throw new Error("Knowledge id must be a non-empty string.");
    }
  }

  private normalizeLimit(limit?: number): number {
    if (limit === undefined || limit === null) return DEFAULT_LIMIT;
    if (!Number.isInteger(limit) || limit < 1) {
      throw new Error("Limit must be a positive integer.");
    }
    return limit;
  }

  private computeStatus(
    supportingCount: number,
    contradictingCount: number,
    confidence: number,
  ): SemanticStatus {
    const totalEvidence = supportingCount + contradictingCount;

    // Contradicting evidence exists and confidence is at or below 0.5:
    // contradictions outweigh or match support.
    if (contradictingCount > 0 && confidence <= CONFIDENCE_DISPUTED_THRESHOLD) {
      return "disputed";
    }

    // Sufficient supporting evidence and confidence is above 0.5.
    if (
      supportingCount >= this.supportThreshold &&
      confidence > CONFIDENCE_DISPUTED_THRESHOLD
    ) {
      return "supported";
    }

    return "candidate";
  }

  private computeConfidence(
    supportingCount: number,
    contradictingCount: number,
  ): number {
    const totalEvidence = supportingCount + contradictingCount;
    if (totalEvidence === 0) return 0;
    return supportingCount / totalEvidence;
  }

  private snapshotKnowledge(knowledge: SemanticKnowledge): SemanticKnowledge {
    return structuredClone(knowledge);
  }

  private deserializeKnowledge(row: StoredKnowledgeRow): SemanticKnowledge {
    let supportingEpisodeIds: string[];
    try {
      supportingEpisodeIds = JSON.parse(row.supporting_episode_ids);
      if (!Array.isArray(supportingEpisodeIds)) {
        throw new Error("supporting_episode_ids is not an array");
      }
    } catch {
      throw new Error(
        `Corrupt knowledge ${row.id}: supporting_episode_ids is not valid JSON.`,
      );
    }

    let contradictingEpisodeIds: string[];
    try {
      contradictingEpisodeIds = JSON.parse(row.contradicting_episode_ids);
      if (!Array.isArray(contradictingEpisodeIds)) {
        throw new Error("contradicting_episode_ids is not an array");
      }
    } catch {
      throw new Error(
        `Corrupt knowledge ${row.id}: contradicting_episode_ids is not valid JSON.`,
      );
    }

    const evidenceCount =
      supportingEpisodeIds.length + contradictingEpisodeIds.length;
    const confidence = this.computeConfidence(
      supportingEpisodeIds.length,
      contradictingEpisodeIds.length,
    );
    const status = this.computeStatus(
      supportingEpisodeIds.length,
      contradictingEpisodeIds.length,
      confidence,
    );

    return {
      id: row.id,
      subject: row.subject,
      predicate: row.predicate,
      object: row.object,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      supportingEpisodeIds,
      contradictingEpisodeIds,
      evidenceCount,
      confidence,
      source: row.source,
      status,
    };
  }

  private deserializeKnowledgeSafe(row: StoredKnowledgeRow): SemanticKnowledge | null {
    try {
      return this.deserializeKnowledge(row);
    } catch {
      return null;
    }
  }

  addCandidateEvidence(input: SemanticCandidateInput): SemanticKnowledge {
    this.validateInput(input);

    const now = this.now();

    // Look for an existing knowledge record with the same subject/predicate/object.
    const existing = this.db
      .prepare(
        `
      SELECT id, subject, predicate, object, created_at, updated_at,
             supporting_episode_ids, contradicting_episode_ids,
             evidence_count, confidence, source, status
      FROM semantic_knowledge
      WHERE subject = ? AND predicate = ? AND object = ?
    `,
      )
      .get(input.subject, input.predicate, input.object) as
        | StoredKnowledgeRow
        | undefined;

    let knowledge: SemanticKnowledge;

    if (existing) {
      knowledge = this.deserializeKnowledge(existing);

      const isSupporting = input.evidence === "supporting";
      const targetList = isSupporting
        ? knowledge.supportingEpisodeIds
        : knowledge.contradictingEpisodeIds;

      // Avoid adding the same episode twice to the same evidence list.
      if (!targetList.includes(input.episodeId)) {
        targetList.push(input.episodeId);
      }

      knowledge.updatedAt = now;
    } else {
      knowledge = {
        id: randomUUID(),
        subject: input.subject,
        predicate: input.predicate,
        object: input.object,
        createdAt: now,
        updatedAt: now,
        supportingEpisodeIds: [],
        contradictingEpisodeIds: [],
        evidenceCount: 0,
        confidence: 0,
        source: input.source,
        status: "candidate",
      };

      const isSupporting = input.evidence === "supporting";
      const targetList = isSupporting
        ? knowledge.supportingEpisodeIds
        : knowledge.contradictingEpisodeIds;
      targetList.push(input.episodeId);
    }

    // Recalculate derived fields.
    knowledge.evidenceCount =
      knowledge.supportingEpisodeIds.length +
      knowledge.contradictingEpisodeIds.length;
    knowledge.confidence = this.computeConfidence(
      knowledge.supportingEpisodeIds.length,
      knowledge.contradictingEpisodeIds.length,
    );
    knowledge.status = this.computeStatus(
      knowledge.supportingEpisodeIds.length,
      knowledge.contradictingEpisodeIds.length,
      knowledge.confidence,
    );

    this.db
      .prepare(
        `
      INSERT INTO semantic_knowledge (
        id, subject, predicate, object, created_at, updated_at,
        supporting_episode_ids, contradicting_episode_ids,
        evidence_count, confidence, source, status
      )
      VALUES (
        @id, @subject, @predicate, @object, @createdAt, @updatedAt,
        @supportingEpisodeIds, @contradictingEpisodeIds,
        @evidenceCount, @confidence, @source, @status
      )
      ON CONFLICT(id) DO UPDATE SET
        subject = excluded.subject,
        predicate = excluded.predicate,
        object = excluded.object,
        updated_at = excluded.updated_at,
        supporting_episode_ids = excluded.supporting_episode_ids,
        contradicting_episode_ids = excluded.contradicting_episode_ids,
        evidence_count = excluded.evidence_count,
        confidence = excluded.confidence,
        source = excluded.source,
        status = excluded.status
    `,
      )
      .run({
        id: knowledge.id,
        subject: knowledge.subject,
        predicate: knowledge.predicate,
        object: knowledge.object,
        createdAt: knowledge.createdAt,
        updatedAt: knowledge.updatedAt,
        supportingEpisodeIds: JSON.stringify(knowledge.supportingEpisodeIds),
        contradictingEpisodeIds: JSON.stringify(
          knowledge.contradictingEpisodeIds,
        ),
        evidenceCount: knowledge.evidenceCount,
        confidence: knowledge.confidence,
        source: knowledge.source,
        status: knowledge.status,
      });

    return this.snapshotKnowledge(knowledge);
  }

  get(id: string): SemanticKnowledge | null {
    this.validateId(id);

    const row = this.db
      .prepare(
        `
      SELECT id, subject, predicate, object, created_at, updated_at,
             supporting_episode_ids, contradicting_episode_ids,
             evidence_count, confidence, source, status
      FROM semantic_knowledge WHERE id = ?
    `,
      )
      .get(id) as StoredKnowledgeRow | undefined;

    if (!row) return null;

    return this.snapshotKnowledge(this.deserializeKnowledge(row));
  }

  getBySubject(
    subject: string,
    options: SemanticQueryOptions = {},
  ): SemanticKnowledge[] {
    if (!subject || typeof subject !== "string") {
      throw new Error("subject must be a non-empty string.");
    }

    const limit = this.normalizeLimit(options.limit);
    const rows = this.db
      .prepare(
        `
      SELECT id, subject, predicate, object, created_at, updated_at,
             supporting_episode_ids, contradicting_episode_ids,
             evidence_count, confidence, source, status
      FROM semantic_knowledge
      WHERE subject = ?
      ORDER BY updated_at DESC, id DESC
      LIMIT ?
    `,
      )
      .all(subject, limit) as StoredKnowledgeRow[];

    const knowledge: SemanticKnowledge[] = [];
    for (const row of rows) {
      const item = this.deserializeKnowledgeSafe(row);
      if (item) knowledge.push(item);
    }
    return knowledge;
  }

  getByPredicate(
    predicate: string,
    options: SemanticQueryOptions = {},
  ): SemanticKnowledge[] {
    if (!predicate || typeof predicate !== "string") {
      throw new Error("predicate must be a non-empty string.");
    }

    const limit = this.normalizeLimit(options.limit);
    const rows = this.db
      .prepare(
        `
      SELECT id, subject, predicate, object, created_at, updated_at,
             supporting_episode_ids, contradicting_episode_ids,
             evidence_count, confidence, source, status
      FROM semantic_knowledge
      WHERE predicate = ?
      ORDER BY updated_at DESC, id DESC
      LIMIT ?
    `,
      )
      .all(predicate, limit) as StoredKnowledgeRow[];

    const knowledge: SemanticKnowledge[] = [];
    for (const row of rows) {
      const item = this.deserializeKnowledgeSafe(row);
      if (item) knowledge.push(item);
    }
    return knowledge;
  }

  getAll(options: SemanticQueryOptions = {}): SemanticKnowledge[] {
    const limit = this.normalizeLimit(options.limit);
    const rows = this.db
      .prepare(
        `
      SELECT id, subject, predicate, object, created_at, updated_at,
             supporting_episode_ids, contradicting_episode_ids,
             evidence_count, confidence, source, status
      FROM semantic_knowledge
      ORDER BY updated_at DESC, id DESC
      LIMIT ?
    `,
      )
      .all(limit) as StoredKnowledgeRow[];

    const knowledge: SemanticKnowledge[] = [];
    for (const row of rows) {
      const item = this.deserializeKnowledgeSafe(row);
      if (item) knowledge.push(item);
    }
    return knowledge;
  }

  getEntryCount(): number {
    const row = this.db
      .prepare("SELECT COUNT(*) AS count FROM semantic_knowledge")
      .get() as { count: number };
    return row.count;
  }

  close(): void {
    this.db.close();
  }
}

interface StoredKnowledgeRow {
  id: string;
  subject: string;
  predicate: string;
  object: string;
  created_at: number;
  updated_at: number;
  supporting_episode_ids: string;
  contradicting_episode_ids: string;
  evidence_count: number;
  confidence: number;
  source: string;
  status: SemanticStatus;
}
