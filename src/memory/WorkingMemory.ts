import { randomUUID } from "node:crypto";

export type WorkspaceEntryType =
  | "observation"
  | "goal"
  | "memory_reference"
  | "cognitive_result"
  | "task_state";

export interface WorkspaceEntry {
  id: string;
  type: WorkspaceEntryType;
  content: unknown;
  source: string;
  sourceObservationId: string | null;
  createdAt: number;
  activatedAt: number;
  activation: number;
  expiresAt: number | null;
  patternIds: string[];
  metadata: Record<string, unknown>;
}

export interface WorkspaceEntryInput {
  type: WorkspaceEntryType;
  content: unknown;
  source: string;
  sourceObservationId?: string | null;
  expiresAt?: number | null;
  patternIds?: string[];
  metadata?: Record<string, unknown>;
}

export interface WorkingMemoryOptions {
  maxEntries?: number;
  maxAgeMs?: number | null;
  now?: () => number;
}

export interface WorkspaceMaintenanceResult {
  evictedIds: string[];
  reason: "maintenance";
}

export class WorkingMemory {
  private readonly entries = new Map<string, WorkspaceEntry>();

  private goalId: string | null = null;

  private readonly maxEntries: number;
  private readonly maxAgeMs: number | null;
  private readonly now: () => number;

  constructor(options: WorkingMemoryOptions = {}) {
    this.maxEntries = options.maxEntries ?? 100;
    this.maxAgeMs = options.maxAgeMs ?? null;
    this.now = options.now ?? Date.now;

    if (!Number.isFinite(this.maxEntries) || this.maxEntries < 1) {
      throw new Error("maxEntries must be a finite positive integer.");
    }

    if (
      this.maxAgeMs !== null &&
      this.maxAgeMs !== undefined &&
      (!Number.isFinite(this.maxAgeMs) || this.maxAgeMs < 0)
    ) {
      throw new Error(
        "maxAgeMs must be null, undefined, or a non-negative finite number."
      );
    }
  }

  private validateInput(input: WorkspaceEntryInput): void {
    if (!input.type) {
      throw new Error("Entry type is required.");
    }
    if (!input.source || typeof input.source !== "string") {
      throw new Error("Entry source must be a non-empty string.");
    }
    if (
      input.sourceObservationId !== undefined &&
      input.sourceObservationId !== null &&
      typeof input.sourceObservationId !== "string"
    ) {
      throw new Error("sourceObservationId must be a string or null.");
    }
    if (
      input.expiresAt !== undefined &&
      input.expiresAt !== null &&
      (!Number.isFinite(input.expiresAt) || input.expiresAt < 0)
    ) {
      throw new Error(
        "expiresAt must be null or a non-negative finite number."
      );
    }
  }

  private snapshotEntry(entry: WorkspaceEntry): WorkspaceEntry {
    return structuredClone(entry);
  }

  add(input: WorkspaceEntryInput): WorkspaceEntry {
    this.validateInput(input);

    const now = this.now();

    const entry: WorkspaceEntry = {
      id: randomUUID(),
      type: input.type,
      content: structuredClone(input.content),
      source: input.source,
      sourceObservationId: input.sourceObservationId ?? null,
      createdAt: now,
      activatedAt: now,
      activation: 1,
      expiresAt: input.expiresAt ?? null,
      patternIds: [...(input.patternIds ?? [])],
      metadata: { ...(input.metadata ?? {}) },
    };

    this.evictExpired(now);

    this.entries.set(entry.id, entry);
    this.enforceCapacity();

    return this.snapshotEntry(entry);
  }

  private evictExpired(now: number): string[] {
    const evicted: string[] = [];
    for (const [id, entry] of this.entries) {
      if (id === this.goalId) continue;
      if (entry.expiresAt !== null && entry.expiresAt <= now) {
        this.entries.delete(id);
        evicted.push(id);
      }
    }
    return evicted;
  }

  private enforceCapacity(): void {
    while (this.entries.size > this.maxEntries) {
      const victim = this.selectVictim();
      if (victim === null) break;
      this.entries.delete(victim);
    }
  }

  private selectVictim(): string | null {
    let victim: string | null = null;
    let victimActivation = Infinity;
    let victimCreatedAt = Infinity;

    for (const [id, entry] of this.entries) {
      if (id === this.goalId) continue;
      if (
        entry.activation < victimActivation ||
        (entry.activation === victimActivation &&
          entry.createdAt < victimCreatedAt)
      ) {
        victim = id;
        victimActivation = entry.activation;
        victimCreatedAt = entry.createdAt;
      }
    }
    return victim;
  }

  get(id: string): WorkspaceEntry | null {
    const entry = this.entries.get(id);
    if (!entry) return null;
    entry.activatedAt = this.now();
    return this.snapshotEntry(entry);
  }

  getAll(): WorkspaceEntry[] {
    return [...this.entries.values()].map((entry) =>
      this.snapshotEntry(entry)
    );
  }

  getByType(type: WorkspaceEntryType): WorkspaceEntry[] {
    return this.getAll().filter((entry) => entry.type === type);
  }

  getGoal(): WorkspaceEntry | null {
    if (this.goalId === null) return null;
    return this.get(this.goalId);
  }

  setGoal(
    content: unknown,
    source: string,
    options?: {
      expiresAt?: number | null;
      metadata?: Record<string, unknown>;
    }
  ): WorkspaceEntry {
    if (this.goalId !== null) {
      this.entries.delete(this.goalId);
      this.goalId = null;
    }

    const entry = this.add({
      type: "goal",
      content,
      source,
      expiresAt: options?.expiresAt ?? null,
      metadata: options?.metadata ?? {},
    });

    this.goalId = entry.id;
    return entry;
  }

  update(
    id: string,
    updates: {
      content?: unknown;
      activation?: number;
      expiresAt?: number | null;
      patternIds?: string[];
      metadata?: Record<string, unknown>;
    }
  ): WorkspaceEntry | null {
    const entry = this.entries.get(id);
    if (!entry) return null;

    if (updates.content !== undefined) {
      entry.content = structuredClone(updates.content);
    }
    if (updates.activation !== undefined) {
      if (
        !Number.isFinite(updates.activation) ||
        updates.activation < 0 ||
        updates.activation > 1
      ) {
        throw new Error("activation must be a finite number in [0, 1].");
      }
      entry.activation = updates.activation;
    }
    if (updates.expiresAt !== undefined) {
      if (
        updates.expiresAt !== null &&
        (!Number.isFinite(updates.expiresAt) || updates.expiresAt < 0)
      ) {
        throw new Error(
          "expiresAt must be null or a non-negative finite number."
        );
      }
      entry.expiresAt = updates.expiresAt;
    }
    if (updates.patternIds !== undefined) {
      entry.patternIds = [...updates.patternIds];
    }
    if (updates.metadata !== undefined) {
      entry.metadata = { ...updates.metadata };
    }

    entry.activatedAt = this.now();
    return this.snapshotEntry(entry);
  }

  remove(id: string): boolean {
    if (id === this.goalId) {
      this.goalId = null;
    }
    return this.entries.delete(id);
  }

  clear(): void {
    this.entries.clear();
    this.goalId = null;
  }

  snapshot(): ReadonlyArray<WorkspaceEntry> {
    return this.getAll();
  }

  getEntryCount(): number {
    return this.entries.size;
  }

  getCapacity(): number {
    return this.maxEntries;
  }

  maintain(now?: number): WorkspaceMaintenanceResult {
    const time = now ?? this.now();
    const evicted = this.evictExpired(time);
    return { evictedIds: evicted, reason: "maintenance" };
  }
}
