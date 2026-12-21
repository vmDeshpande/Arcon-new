import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { WorkingMemory } from "../../../src/memory/WorkingMemory.js";
import { Arcon } from "../../../src/core/Arcon.js";

// Windows can hold the SQLite file briefly after close(); retry removal
// instead of failing an otherwise-passing test on cleanup (EBUSY).
function removeDirectoryWithRetry(directory: string): void {
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      rmSync(directory, { recursive: true, force: true });
      return;
    } catch {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  try {
    rmSync(directory, { recursive: true, force: true });
  } catch {}
}

function makeEntry(overrides: Partial<Parameters<WorkingMemory["add"]>[0]> = {}) {
  return {
    type: "observation" as const,
    content: { value: 1 },
    source: "test",
    ...overrides,
  };
}

describe("Working Memory", () => {
  let wm: WorkingMemory;

  beforeEach(() => {
    wm = new WorkingMemory({ maxEntries: 5 });
  });

  describe("basic operation", () => {
    it("adds and retrieves a workspace entry", () => {
      const entry = wm.add(makeEntry());
      expect(entry.id).toBeDefined();
      expect(entry.type).toBe("observation");
      expect(entry.source).toBe("test");
      expect(Number.isFinite(entry.createdAt)).toBe(true);
      expect(entry.activation).toBe(1);

      const retrieved = wm.get(entry.id);
      expect(retrieved).not.toBeNull();
      expect(retrieved!.id).toBe(entry.id);
      expect(retrieved!.content).toEqual({ value: 1 });
    });

    it("returns null for unknown id", () => {
      expect(wm.get("unknown-id")).toBeNull();
    });

    it("updates an entry", () => {
      const entry = wm.add(makeEntry());
      const updated = wm.update(entry.id, { activation: 0.5 });
      expect(updated).not.toBeNull();
      expect(updated!.activation).toBe(0.5);
      expect(updated!.id).toBe(entry.id);
    });

    it("update on unknown id returns null", () => {
      expect(wm.update("unknown", { activation: 0.5 })).toBeNull();
    });

    it("removes an entry", () => {
      const entry = wm.add(makeEntry());
      expect(wm.getEntryCount()).toBe(1);
      expect(wm.remove(entry.id)).toBe(true);
      expect(wm.getEntryCount()).toBe(0);
      expect(wm.get(entry.id)).toBeNull();
    });

    it("removing unknown id returns false", () => {
      expect(wm.remove("unknown")).toBe(false);
    });

    it("clears the workspace", () => {
      wm.add(makeEntry());
      wm.add(makeEntry({ type: "goal" }));
      expect(wm.getEntryCount()).toBe(2);
      wm.clear();
      expect(wm.getEntryCount()).toBe(0);
      expect(wm.getGoal()).toBeNull();
    });
  });

  describe("capacity and eviction", () => {
    it("respects maximum capacity", () => {
      for (let i = 0; i < 10; i++) {
        wm.add(makeEntry({ content: { i } }));
      }
      expect(wm.getEntryCount()).toBeLessThanOrEqual(wm.getCapacity());
    });

    it("evicts lowest activation entries first deterministically", () => {
      const a = wm.add(makeEntry({ content: { i: 1 } }));
      const b = wm.add(makeEntry({ content: { i: 2 } }));
      const c = wm.add(makeEntry({ content: { i: 3 } }));

      wm.update(a.id, { activation: 0.1 });
      wm.update(b.id, { activation: 0.2 });
      // c keeps activation 1

      // Total will be 8 entries; capacity 5 forces 3 evictions: a, b, then c.
      for (const i of [4, 5, 6, 7, 8]) {
        wm.add(makeEntry({ content: { i } }));
      }

      expect(wm.get(a.id)).toBeNull();
      expect(wm.get(b.id)).toBeNull();
      expect(wm.get(c.id)).toBeNull();
    });

    it("evicts oldest among equal activation deterministically", () => {
      const a = wm.add(makeEntry({ content: { i: 1 } }));
      const b = wm.add(makeEntry({ content: { i: 2 } }));
      const c = wm.add(makeEntry({ content: { i: 3 } }));

      // All activation 1. Total 8 entries; capacity 5 forces 3 evictions: a, b, c.
      for (const i of [4, 5, 6, 7, 8]) {
        wm.add(makeEntry({ content: { i } }));
      }

      expect(wm.get(a.id)).toBeNull();
      expect(wm.get(b.id)).toBeNull();
      expect(wm.get(c.id)).toBeNull();
    });

    it("never evicts the active goal", () => {
      const goal = wm.setGoal("remember A->B", "test");
      for (let i = 0; i < 10; i++) {
        wm.add(makeEntry({ content: { i } }));
      }
      expect(wm.getEntryCount()).toBeLessThanOrEqual(wm.getCapacity());
      expect(wm.getGoal()).not.toBeNull();
      expect(wm.get(goal.id)).not.toBeNull();
    });

    it("replacing a goal removes the previous goal", () => {
      const g1 = wm.setGoal("first", "test");
      const g2 = wm.setGoal("second", "test");
      expect(wm.get(g1.id)).toBeNull();
      expect(wm.getGoal()!.id).toBe(g2.id);
      expect(wm.getEntryCount()).toBe(1);
    });

    it("evicts expired entries during maintenance", () => {
      const now = 1000;
      const wm2 = new WorkingMemory({ maxEntries: 100, now: () => now });
      const entry = wm2.add(makeEntry({ expiresAt: 500 }));
      expect(wm2.get(entry.id)).not.toBeNull();

      const result = wm2.maintain(1000);
      expect(result.evictedIds).toContain(entry.id);
      expect(wm2.get(entry.id)).toBeNull();
    });

    it("does not evict non-expired entries during maintenance", () => {
      const now = 1000;
      const wm2 = new WorkingMemory({ maxEntries: 100, now: () => now });
      const entry = wm2.add(makeEntry({ expiresAt: 2000 }));
      wm2.maintain(1000);
      expect(wm2.get(entry.id)).not.toBeNull();
    });

    it("never evicts the goal by expiry", () => {
      const now = 1000;
      const wm2 = new WorkingMemory({ maxEntries: 100, now: () => now });
      const goal = wm2.setGoal("persist", "test", { expiresAt: 500 });
      wm2.maintain(1000);
      expect(wm2.getGoal()!.id).toBe(goal.id);
    });
  });

  describe("context management", () => {
    it("maintains multiple observations", () => {
      const e1 = wm.add(makeEntry({ content: { obs: 1 } }));
      const e2 = wm.add(makeEntry({ content: { obs: 2 } }));
      const all = wm.getAll();
      expect(all.length).toBe(2);
      expect(all.map((e) => e.content)).toEqual(
        expect.arrayContaining([{ obs: 1 }, { obs: 2 }])
      );
    });

    it("filters entries by type", () => {
      wm.add(makeEntry({ type: "observation" }));
      wm.add(makeEntry({ type: "goal" }));
      wm.add(makeEntry({ type: "cognitive_result" }));
      const goals = wm.getByType("goal");
      expect(goals.length).toBe(1);
      expect(goals[0].type).toBe("goal");
    });

    it("getGoal returns null when no goal set", () => {
      expect(wm.getGoal()).toBeNull();
    });

    it("snapshot cannot mutate internal state", () => {
      const entry = wm.add(makeEntry({ content: { value: 1 } }));
      const snap = wm.snapshot();
      snap[0].content = { mutated: true };
      const original = wm.get(entry.id);
      expect(original!.content).toEqual({ value: 1 });
    });

    it("get returns a copy that cannot mutate internal state", () => {
      const entry = wm.add(makeEntry({ content: { value: 1 } }));
      const copy = wm.get(entry.id)!;
      copy.activation = 99;
      const original = wm.get(entry.id);
      expect(original!.activation).toBe(1);
    });
  });

  describe("validation", () => {
    it("rejects entry with empty source", () => {
      expect(() =>
        wm.add({ ...makeEntry(), source: "" })
      ).toThrow();
    });

    it("rejects activation outside [0, 1]", () => {
      const entry = wm.add(makeEntry());
      expect(() => wm.update(entry.id, { activation: 1.5 })).toThrow();
      expect(() => wm.update(entry.id, { activation: -0.1 })).toThrow();
    });

    it("rejects negative expiresAt", () => {
      expect(() =>
        wm.add({ ...makeEntry(), expiresAt: -1 })
      ).toThrow();
    });

    it("rejects invalid maxEntries", () => {
      expect(() => new WorkingMemory({ maxEntries: 0 })).toThrow();
      expect(() => new WorkingMemory({ maxEntries: -1 })).toThrow();
    });
  });

  describe("integration with Arcon", () => {
    it("Arcon exposes workingMemory and observes into it", () => {
      const dir = mkdtempSync(join(tmpdir(), "arcon-wm-"));
      const db = join(dir, "arcon.db");
      try {
        const arcon = new Arcon({ databasePath: db });
        arcon.start();

        const obsId = "obs-1";
        arcon.observe({
          id: obsId,
          modality: "audio",
          timestamp: Date.now(),
          features: [0.1, 0.2, 0.3],
          source: "integration",
        });

        expect(arcon.workingMemory.getEntryCount()).toBeGreaterThan(0);
        const obsEntry = arcon
          .workingMemory
          .getByType("observation")
          .find((e) => e.sourceObservationId === obsId);
        expect(obsEntry).not.toBeUndefined();
        expect(obsEntry!.type).toBe("observation");

        arcon.stop();
      } finally {
        removeDirectoryWithRetry(dir);
      }
    });

    it("two Arcon instances do not share working memory", () => {
      const dir1 = mkdtempSync(join(tmpdir(), "arcon-wm1-"));
      const dir2 = mkdtempSync(join(tmpdir(), "arcon-wm2-"));
      try {
        const a1 = new Arcon({ databasePath: join(dir1, "a.db") });
        const a2 = new Arcon({ databasePath: join(dir2, "a.db") });
        a1.start();
        a2.start();

        a1.observe({
          id: "x",
          modality: "audio",
          timestamp: Date.now(),
          features: [0.1],
          source: "a1",
        });

        // a1's observation (and any M13 goal entries it generated) must not
        // leak into a2's working memory.
        expect(a2.workingMemory.getEntryCount()).toBe(0);
        const a1Observations = a1.workingMemory
          .getByType("observation")
          .filter((e) => e.sourceObservationId === "x");
        expect(a1Observations.length).toBe(1);
        expect(
          a2.workingMemory
            .getByType("observation")
            .some((e) => e.sourceObservationId === "x"),
        ).toBe(false);

        a1.stop();
        a2.stop();
      } finally {
        removeDirectoryWithRetry(dir1);
        removeDirectoryWithRetry(dir2);
      }
    });

    it("Arcon publishes WORKSPACE_UPDATED event", () => {
      const dir = mkdtempSync(join(tmpdir(), "arcon-wm3-"));
      const db = join(dir, "arcon.db");
      try {
        const arcon = new Arcon({ databasePath: db });
        let updatedCount = 0;
        arcon.events.subscribe("WORKSPACE_UPDATED", () => {
          updatedCount++;
        });
        arcon.start();

        arcon.observe({
          id: "x",
          modality: "audio",
          timestamp: Date.now(),
          features: [0.1],
          source: "evt",
        });

        expect(updatedCount).toBe(1);
        arcon.stop();
      } finally {
        removeDirectoryWithRetry(dir);
      }
    });
  });
});


