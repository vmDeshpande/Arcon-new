import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { AssociativeMemory } from "../../../src/cognition/association/AssociativeMemory.js";
import { PatternStore } from "../../../src/memory/PatternStore.js";

describe("Associative memory", () => {
  it("repeated associations count", () => {
    const a = new AssociativeMemory();
    a.observe("X", 1);
    a.observe("Y", 2);
    a.observe("X", 3);
    a.observe("Y", 4);
    const res = a.getAssociations("X", 4);
    expect(res[0].count).toBe(4);
  });

  it("excludes self", () => {
    const a = new AssociativeMemory();
    a.observe("X", 1);
    a.observe("X", 2);
    expect(a.getAssociations("X", 2)).toHaveLength(0);
  });

  it("window maxGapMs", () => {
    const a = new AssociativeMemory({ maxGapMs: 1 });
    a.observe("X", 1);
    a.observe("Y", 100);
    expect(a.getAssociations("X", 100)).toHaveLength(0);
  });

  it("window maxObservations", () => {
    const a = new AssociativeMemory({ maxObservations: 2 });
    a.observe("X", 1);
    a.observe("Y", 2);
    a.observe("Z", 3);
    // X should no longer be in window for Z? association X-Z not created due to window
    const res = a.getAssociations("X", 3);
    expect(res.find(r => r.patternId === "Z")).toBeUndefined();
  });

  it("pair canonical ordering", () => {
    const a = new AssociativeMemory();
    a.observe("B", 1);
    a.observe("A", 2);
    const res = a.getAssociations("A", 2);
    expect(res[0].patternId).toBe("B");
  });

  it("strength normalized and decay", () => {
    const a = new AssociativeMemory({ normalizationConstant: 1, decayFactor: 0.1 });
    a.observe("X", 1);
    a.observe("Y", 2);
    const s = a.getAssociations("X", 2)[0].strength;
    expect(s).toBeGreaterThan(0);
    expect(s).toBeLessThanOrEqual(1);
  });

  it("invalid timestamp throws", () => {
    const a = new AssociativeMemory();
    expect(() => a.observe("X", NaN)).toThrow();
  });

  it("out-of-order safe", () => {
    const a = new AssociativeMemory();
    a.observe("X", 5);
    a.observe("Y", 3);
    expect(() => a.getAssociations("X", 5)).not.toThrow();
  });

  it("persists across restart", () => {
    const dir = mkdtempSync(join(tmpdir(), "arcon-assoc-"));
    const db = join(dir, "arcon.db");
    let store: PatternStore | undefined;
    try {
      store = new PatternStore(db);
      const a = new AssociativeMemory({ store });
      a.observe("X", 1);
      a.observe("Y", 2);
      store.close();
      store = undefined;
      const store2 = new PatternStore(db);
      const a2 = new AssociativeMemory({ store: store2 });
      expect(a2.getAssociations("X", 2)[0].count).toBe(1);
      store2.close();
    } finally {
      store?.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

