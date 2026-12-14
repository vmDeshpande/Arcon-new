import { randomUUID } from "node:crypto";
import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

import type { CuriosityProposal, CuriosityGoalType, GoalStatus, CuriosityTarget, CuriosityEvidence } from "../motivation/CuriositySystem.js";

export type GoalType = CuriosityGoalType | "user_defined";

export interface Goal {
  id: string;
  type: GoalType;
  description: string;
  target: CuriosityTarget;
  status: GoalStatus;
  priority: number;
  progress: number;
  completionCriteria: CompletionCriteria;
  evidenceEpisodeIds: string[];
  evidenceKnowledgeIds: string[];
  source: "curiosity" | "user";
  motivationSnapshot: MotivationSnapshot | null;
  createdFromEpisodeId: string | null;
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
  metadata: Record<string, unknown>;
}

export interface CompletionCriteria {
  kind: "evidence_count" | "confidence_threshold" | "prediction_accuracy" | "observation_count" | "custom";
  targetValue: number;
  currentValue: number;
  relatedPatternIds: string[];
  relatedConceptIds: string[];
}

export interface MotivationSnapshot {
  novelty: number;
  predictionUncertainty: number;
  predictionError: number;
  knowledgeGap: number;
  explorationOpportunity: number;
  timestamp: number;
}

export interface GoalSystemOptions {
  databasePath?: string;
  maxGoals?: number;
  now?: () => number;
  onGoalUpdated?: (goal: Goal) => void;
}

const DEFAULT_MAX_GOALS = 100;
const GOALS_TABLE = "goals";

const GOAL_CREATED_FROM_EPISODE_ID = "created_from_episode_id";
const GOAL_EVIDENCE_KNOWLEDGE_IDS = "evidence_knowledge_ids";

interface StoredGoalRow {
  id: string;
  type: string;
  description: string;
  target_kind: string;
  target_id: string;
  target_related_pattern_ids: string;
  target_related_concept_ids: string;
  status: string;
  priority: number;
  progress: number;
  completion_criteria_kind: string;
  completion_criteria_target: number;
  completion_criteria_current: number;
  completion_criteria_pattern_ids: string;
  completion_criteria_concept_ids: string;
  evidence_episode_ids: string;
  source: string;
  motivation_snapshot: string | null;
  created_from_episode_id: string | null;
  evidence_knowledge_ids: string;
  created_at: number;
  updated_at: number;
  completed_at: number | null;
  metadata: string;
}

export class GoalSystem {
  private db: Database.Database;
  private readonly now: () => number;
  private readonly maxGoals: number;
  private readonly onGoalUpdated?: (goal: Goal) => void;
  private memoryGoals: Map<string, Goal> = new Map();

  constructor(options: GoalSystemOptions = {}) {
    const databasePath = options.databasePath ?? "data/arcon.db";
    mkdirSync(dirname(databasePath), { recursive: true });

    this.db = new Database(databasePath);
    this.now = options.now ?? Date.now;
    this.maxGoals = options.maxGoals ?? DEFAULT_MAX_GOALS;
    this.onGoalUpdated = options.onGoalUpdated;

    this.initializeSchema();
    this.ensureSchemaColumns();
    this.loadFromDatabase();
  }

  private initializeSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS ${GOALS_TABLE} (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        description TEXT NOT NULL,
        target_kind TEXT NOT NULL,
        target_id TEXT NOT NULL,
        target_related_pattern_ids TEXT NOT NULL,
        target_related_concept_ids TEXT NOT NULL,
        status TEXT NOT NULL,
        priority REAL NOT NULL,
        progress REAL NOT NULL DEFAULT 0,
        completion_criteria_kind TEXT NOT NULL,
        completion_criteria_target REAL NOT NULL,
        completion_criteria_current REAL NOT NULL DEFAULT 0,
        completion_criteria_pattern_ids TEXT NOT NULL,
        completion_criteria_concept_ids TEXT NOT NULL,
        evidence_episode_ids TEXT NOT NULL,
        source TEXT NOT NULL,
        motivation_snapshot TEXT,
        created_from_episode_id TEXT,
        evidence_knowledge_ids TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        completed_at INTEGER,
        metadata TEXT NOT NULL
      );
    `);

    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_goals_status ON ${GOALS_TABLE}(status);
    `);
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_goals_type ON ${GOALS_TABLE}(type);
    `);
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_goals_target ON ${GOALS_TABLE}(target_id);
    `);
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_goals_priority ON ${GOALS_TABLE}(priority DESC);
    `);

    this.ensureSchemaColumns();
  }

  private ensureSchemaColumns(): void {
    const existing = new Set(
      (this.db
        .prepare(`PRAGMA table_info(${GOALS_TABLE})`)
        .all() as { name: string }[]
    ).map((column) => column.name));

    if (!existing.has(GOAL_CREATED_FROM_EPISODE_ID)) {
      this.db
        .prepare(
          `ALTER TABLE ${GOALS_TABLE} ADD COLUMN ${GOAL_CREATED_FROM_EPISODE_ID} TEXT`
        )
        .run();
    }
    if (!existing.has(GOAL_EVIDENCE_KNOWLEDGE_IDS)) {
      this.db
        .prepare(
          `ALTER TABLE ${GOALS_TABLE} ADD COLUMN ${GOAL_EVIDENCE_KNOWLEDGE_IDS} TEXT NOT NULL DEFAULT '[]'`
        )
        .run();
    }
  }

  private loadFromDatabase(): void {
    const rows = this.db
      .prepare(`SELECT * FROM ${GOALS_TABLE} ORDER BY created_at ASC`)
      .all() as StoredGoalRow[];

    for (const row of rows) {
      const goal = this.deserializeGoal(row);
      this.memoryGoals.set(goal.id, goal);
    }
  }

  private deserializeGoal(row: StoredGoalRow): Goal {
    let targetRelatedPatternIds: string[];
    let targetRelatedConceptIds: string[];
    let evidenceEpisodeIds: string[];
    let completionCriteriaPatternIds: string[];
    let completionCriteriaConceptIds: string[];
    let motivationSnapshot: MotivationSnapshot | null = null;
    let metadata: Record<string, unknown> = {};

    try {
      targetRelatedPatternIds = JSON.parse(row.target_related_pattern_ids);
    } catch {
      targetRelatedPatternIds = [];
    }
    try {
      targetRelatedConceptIds = JSON.parse(row.target_related_concept_ids);
    } catch {
      targetRelatedConceptIds = [];
    }
    try {
      evidenceEpisodeIds = JSON.parse(row.evidence_episode_ids);
    } catch {
      evidenceEpisodeIds = [];
    }
    try {
      completionCriteriaPatternIds = JSON.parse(row.completion_criteria_pattern_ids);
    } catch {
      completionCriteriaPatternIds = [];
    }
    try {
      completionCriteriaConceptIds = JSON.parse(row.completion_criteria_concept_ids);
    } catch {
      completionCriteriaConceptIds = [];
    }
    try {
      if (row.motivation_snapshot) {
        motivationSnapshot = JSON.parse(row.motivation_snapshot);
      }
    } catch {
      motivationSnapshot = null;
    }
    let createdFromEpisodeId: string | null = null;
    try {
      createdFromEpisodeId = row.created_from_episode_id ?? null;
    } catch {
      createdFromEpisodeId = null;
    }
    let evidenceKnowledgeIds: string[] = [];
    try {
      evidenceKnowledgeIds = JSON.parse(row.evidence_knowledge_ids ?? "[]");
      if (!Array.isArray(evidenceKnowledgeIds)) {
        evidenceKnowledgeIds = [];
      }
    } catch {
      evidenceKnowledgeIds = [];
    }
    try {
      metadata = JSON.parse(row.metadata);
    } catch {
      metadata = {};
    }

    return {
      id: row.id,
      type: row.type as GoalType,
      description: row.description,
      target: {
        kind: row.target_kind as Goal["target"]["kind"],
        id: row.target_id,
        relatedPatternIds: targetRelatedPatternIds,
        relatedConceptIds: targetRelatedConceptIds,
      },
      status: row.status as GoalStatus,
      priority: row.priority,
      progress: row.progress,
      completionCriteria: {
        kind: row.completion_criteria_kind as CompletionCriteria["kind"],
        targetValue: row.completion_criteria_target,
        currentValue: row.completion_criteria_current,
        relatedPatternIds: completionCriteriaPatternIds,
        relatedConceptIds: completionCriteriaConceptIds,
      },
      evidenceEpisodeIds,
      evidenceKnowledgeIds,
      source: row.source as Goal["source"],
      motivationSnapshot,
      createdFromEpisodeId,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      completedAt: row.completed_at ?? null,
      metadata,
    };
  }

  private serializeGoal(goal: Goal): StoredGoalRow {
    return {
      id: goal.id,
      type: goal.type,
      description: goal.description,
      target_kind: goal.target.kind,
      target_id: goal.target.id,
      target_related_pattern_ids: JSON.stringify(goal.target.relatedPatternIds),
      target_related_concept_ids: JSON.stringify(goal.target.relatedConceptIds),
      status: goal.status,
      priority: goal.priority,
      progress: goal.progress,
      completion_criteria_kind: goal.completionCriteria.kind,
      completion_criteria_target: goal.completionCriteria.targetValue,
      completion_criteria_current: goal.completionCriteria.currentValue,
      completion_criteria_pattern_ids: JSON.stringify(goal.completionCriteria.relatedPatternIds),
      completion_criteria_concept_ids: JSON.stringify(goal.completionCriteria.relatedConceptIds),
      evidence_episode_ids: JSON.stringify(goal.evidenceEpisodeIds),
      source: goal.source,
      motivation_snapshot: goal.motivationSnapshot ? JSON.stringify(goal.motivationSnapshot) : null,
      created_from_episode_id: goal.createdFromEpisodeId,
      evidence_knowledge_ids: JSON.stringify(goal.evidenceKnowledgeIds),
      created_at: goal.createdAt,
      updated_at: goal.updatedAt,
      completed_at: goal.completedAt,
      metadata: JSON.stringify(goal.metadata),
    };
  }

  createFromProposal(proposal: CuriosityProposal): Goal {
    const now = this.now();
    const completionCriteria = this.inferCompletionCriteria(proposal);

    const goal: Goal = {
      id: proposal.id,
      type: proposal.type,
      description: proposal.description,
      target: proposal.target,
      status: "active",
      priority: proposal.priority,
      progress: 0,
      completionCriteria,
      evidenceEpisodeIds: [...proposal.evidence.episodeIds],
      evidenceKnowledgeIds: [],
      source: "curiosity",
      motivationSnapshot: {
        novelty: proposal.motivationSnapshot.signals.novelty,
        predictionUncertainty: proposal.motivationSnapshot.signals.predictionUncertainty,
        predictionError: proposal.motivationSnapshot.signals.predictionError,
        knowledgeGap: proposal.motivationSnapshot.signals.knowledgeGap,
        explorationOpportunity: proposal.motivationSnapshot.signals.explorationOpportunity,
        timestamp: proposal.motivationSnapshot.signals.timestamp,
      },
      createdFromEpisodeId: proposal.evidence.episodeIds[0] ?? null,
      createdAt: proposal.proposedAt,
      updatedAt: now,
      completedAt: null,
      metadata: {},
    };

    this.memoryGoals.set(goal.id, goal);
    try {
      this.persistGoal(goal);
    } catch (error) {
      this.memoryGoals.delete(goal.id);
      throw error;
    }
    return goal;
  }

  private inferCompletionCriteria(proposal: CuriosityProposal): CompletionCriteria {
    const relatedPatternIds = proposal.target.relatedPatternIds;
    const relatedConceptIds = proposal.target.relatedConceptIds;

    switch (proposal.type) {
      case "investigate_pattern":
        return {
          kind: "observation_count",
          targetValue: 5,
          currentValue: 0,
          relatedPatternIds,
          relatedConceptIds,
        };
      case "explore_concept":
        return {
          kind: "evidence_count",
          targetValue: 3,
          currentValue: 0,
          relatedPatternIds,
          relatedConceptIds,
        };
      case "resolve_uncertainty":
        return {
          kind: "prediction_accuracy",
          targetValue: 0.7,
          currentValue: 0,
          relatedPatternIds,
          relatedConceptIds,
        };
      case "investigate_prediction_failure":
        return {
          kind: "prediction_accuracy",
          targetValue: 0.8,
          currentValue: 0,
          relatedPatternIds,
          relatedConceptIds,
        };
      case "gather_evidence":
        return {
          kind: "evidence_count",
          targetValue: 3,
          currentValue: 0,
          relatedPatternIds,
          relatedConceptIds,
        };
      default:
        return {
          kind: "custom",
          targetValue: 1,
          currentValue: 0,
          relatedPatternIds,
          relatedConceptIds,
        };
    }
  }

  createUserGoal(
    description: string,
    target: CuriosityTarget,
    type: GoalType = "user_defined",
    priority = 0.5,
    completionCriteria?: Partial<CompletionCriteria>,
    metadata: Record<string, unknown> = {},
  ): Goal {
    const now = this.now();
    const id = randomUUID();

    const criteria: CompletionCriteria = {
      kind: completionCriteria?.kind ?? "custom",
      targetValue: completionCriteria?.targetValue ?? 1,
      currentValue: 0,
      relatedPatternIds: completionCriteria?.relatedPatternIds ?? target.relatedPatternIds,
      relatedConceptIds: completionCriteria?.relatedConceptIds ?? target.relatedConceptIds,
    };

    const goal: Goal = {
      id,
      type,
      description,
      target,
      status: "proposed",
      priority,
      progress: 0,
      completionCriteria: criteria,
      evidenceEpisodeIds: [],
      evidenceKnowledgeIds: [],
      source: "user",
      motivationSnapshot: null,
      createdFromEpisodeId: null,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
      metadata,
    };

    this.memoryGoals.set(goal.id, goal);
    try {
      this.persistGoal(goal);
    } catch (error) {
      this.memoryGoals.delete(goal.id);
      throw error;
    }
    return goal;
  }

  private persistGoal(goal: Goal): void {
    const row = this.serializeGoal(goal);
    const upsert = this.db.prepare(`
        INSERT INTO ${GOALS_TABLE} (
          id, type, description, target_kind, target_id,
          target_related_pattern_ids, target_related_concept_ids,
          status, priority, progress,
          completion_criteria_kind, completion_criteria_target, completion_criteria_current,
          completion_criteria_pattern_ids, completion_criteria_concept_ids,
          evidence_episode_ids, source, motivation_snapshot,
          created_from_episode_id, evidence_knowledge_ids,
          created_at, updated_at, completed_at, metadata
        ) VALUES (
          @id, @type, @description, @target_kind, @target_id,
          @target_related_pattern_ids, @target_related_concept_ids,
          @status, @priority, @progress,
          @completion_criteria_kind, @completion_criteria_target, @completion_criteria_current,
          @completion_criteria_pattern_ids, @completion_criteria_concept_ids,
          @evidence_episode_ids, @source, @motivation_snapshot,
          @created_from_episode_id, @evidence_knowledge_ids,
          @created_at, @updated_at, @completed_at, @metadata
        )
        ON CONFLICT(id) DO UPDATE SET
          type = excluded.type,
          description = excluded.description,
          target_kind = excluded.target_kind,
          target_id = excluded.target_id,
          target_related_pattern_ids = excluded.target_related_pattern_ids,
          target_related_concept_ids = excluded.target_related_concept_ids,
          status = excluded.status,
          priority = excluded.priority,
          progress = excluded.progress,
          completion_criteria_kind = excluded.completion_criteria_kind,
          completion_criteria_target = excluded.completion_criteria_target,
          completion_criteria_current = excluded.completion_criteria_current,
          completion_criteria_pattern_ids = excluded.completion_criteria_pattern_ids,
          completion_criteria_concept_ids = excluded.completion_criteria_concept_ids,
          evidence_episode_ids = excluded.evidence_episode_ids,
          source = excluded.source,
          motivation_snapshot = excluded.motivation_snapshot,
          created_from_episode_id = excluded.created_from_episode_id,
          evidence_knowledge_ids = excluded.evidence_knowledge_ids,
          updated_at = excluded.updated_at,
          completed_at = excluded.completed_at,
          metadata = excluded.metadata
      `);

    // D7: the goal upsert and any capacity deletions commit together. If a
    // deletion fails, the whole transaction rolls back (including the
    // upsert), so the database never diverges from in-memory state; callers
    // roll back their in-memory change when this throws. In-memory eviction
    // and the Working Memory callback happen only after commit.
    let evictedIds: string[] = [];
    const run = this.db.transaction(() => {
      upsert.run(row);
      evictedIds = this.deleteOverCapacity();
    });
    try {
      run();
    } catch (error) {
      console.error("GoalSystem persistence failed; database and memory left unchanged:", error);
      throw error;
    }

    for (const id of evictedIds) {
      this.memoryGoals.delete(id);
    }

    if (this.memoryGoals.has(goal.id)) {
      this.onGoalUpdated?.(goal);
    }
  }

  private deleteOverCapacity(): string[] {
    const count = this.getEntryCount();
    if (count <= this.maxGoals) return [];

    const toRemove = count - this.maxGoals;
    const removable = this.getGoalsByStatus(["completed", "abandoned"])
      .sort((a, b) => a.updatedAt - b.updatedAt)
      .slice(0, toRemove);
    if (removable.length === 0) return [];

    const ids = removable.map((goal) => goal.id);
    for (const id of ids) {
      this.db.prepare(`DELETE FROM ${GOALS_TABLE} WHERE id = ?`).run(id);
    }
    return ids;
  }

  get(id: string): Goal | null {
    return this.memoryGoals.get(id) ?? null;
  }

  getAll(): Goal[] {
    return [...this.memoryGoals.values()].sort((a, b) => b.priority - a.priority);
  }

  getGoalsByStatus(statuses: GoalStatus[]): Goal[] {
    return this.getAll().filter((g) => statuses.includes(g.status));
  }

  getActiveGoals(): Goal[] {
    return this.getGoalsByStatus(["active", "paused"]);
  }

  getGoalsByTarget(targetId: string): Goal[] {
    return this.getAll().filter((g) => g.target.id === targetId);
  }

  updateGoal(id: string, updates: Partial<Pick<Goal, "description" | "priority" | "metadata" | "status" | "progress">>): Goal | null {
    const goal = this.memoryGoals.get(id);
    if (!goal) return null;

    const snapshot = structuredClone(goal);

    if (updates.status !== undefined) {
      if (!this.isValidTransition(goal.status, updates.status)) {
        throw new Error(`Invalid status transition from ${goal.status} to ${updates.status}`);
      }
      goal.status = updates.status;
      if (updates.status === "completed") {
        goal.completedAt = this.now();
        goal.progress = 1;
      }
    }

    if (updates.progress !== undefined) {
      goal.progress = Math.max(0, Math.min(1, updates.progress));
    }

    if (updates.description !== undefined) {
      goal.description = updates.description;
    }
    if (updates.priority !== undefined) {
      goal.priority = Math.max(0, Math.min(1, updates.priority));
    }
    if (updates.metadata !== undefined) {
      goal.metadata = { ...goal.metadata, ...updates.metadata };
    }

    goal.updatedAt = this.now();
    try {
      this.persistGoal(goal);
    } catch (error) {
      this.memoryGoals.set(id, snapshot);
      throw error;
    }
    return this.memoryGoals.get(id) ?? goal;
  }

  updateProgress(
    id: string,
    progress: number,
    evidenceEpisodeId?: string,
    evidenceKnowledgeIds?: string[],
  ): Goal | null {
    const goal = this.memoryGoals.get(id);
    if (!goal) return null;

    if (goal.status !== "active" && goal.status !== "paused") {
      return null;
    }

    const snapshot = structuredClone(goal);

    goal.progress = Math.max(0, Math.min(1, progress));
    goal.completionCriteria.currentValue = Math.max(
      goal.completionCriteria.currentValue,
      progress * goal.completionCriteria.targetValue,
    );

    if (evidenceEpisodeId && !goal.evidenceEpisodeIds.includes(evidenceEpisodeId)) {
      goal.evidenceEpisodeIds.push(evidenceEpisodeId);
    }

    if (evidenceKnowledgeIds) {
      for (const knowledgeId of evidenceKnowledgeIds) {
        if (!goal.evidenceKnowledgeIds.includes(knowledgeId)) {
          goal.evidenceKnowledgeIds.push(knowledgeId);
        }
      }
    }

    if (goal.progress >= 1 || goal.completionCriteria.currentValue >= goal.completionCriteria.targetValue) {
      goal.progress = 1;
      goal.completionCriteria.currentValue = goal.completionCriteria.targetValue;
      goal.status = "completed";
      goal.completedAt = this.now();
    }

    goal.updatedAt = this.now();
    try {
      this.persistGoal(goal);
    } catch (error) {
      this.memoryGoals.set(id, snapshot);
      throw error;
    }
    return this.memoryGoals.get(id) ?? goal;
  }

  completeGoal(id: string, evidenceEpisodeId?: string): Goal | null {
    return this.updateProgress(id, 1, evidenceEpisodeId);
  }

  abandonGoal(id: string): Goal | null {
    return this.updateGoal(id, { status: "abandoned" });
  }

  pauseGoal(id: string): Goal | null {
    return this.updateGoal(id, { status: "paused" });
  }

  activateGoal(id: string): Goal | null {
    return this.updateGoal(id, { status: "active" });
  }

  private isValidTransition(from: GoalStatus, to: GoalStatus): boolean {
    if (from === to) return true;
    const validTransitions: Record<GoalStatus, GoalStatus[]> = {
      proposed: ["active", "abandoned"],
      active: ["paused", "completed", "abandoned"],
      paused: ["active", "abandoned"],
      completed: [],
      abandoned: [],
    };
    return validTransitions[from]?.includes(to) ?? false;
  }

  getEntryCount(): number {
    return this.memoryGoals.size;
  }

  close(): void {
    this.db.close();
  }
}