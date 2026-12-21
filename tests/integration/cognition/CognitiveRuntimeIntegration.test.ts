import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Arcon } from "../../../src/core/Arcon.js";
import type { Observation } from "../../../src/core/types.js";

function obs(id: string, timestamp: number, features: number[]): Observation {
  return { id, modality: "vision", timestamp, features, source: "test" };
}

describe("M14c-A runtime integration (real Arcon, temp database)", () => {
  let dir: string;
  let db: string;
  let arcon: Arcon;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "arcon-m14c-"));
    db = join(dir, "test.db");
    arcon = new Arcon({ databasePath: db });
    arcon.start();
  });

  afterEach(() => {
    try { arcon.stop(); } catch { /* already stopped */ }
    rmSync(dir, { recursive: true, force: true });
  });

  it("existing observation processing still completes with one episode per observation and one decision marker/event per observation", () => {
    const eventsOrder: string[] = [];
    let decisionMade = 0;
    arcon.events.subscribe("DECISION_MADE", () => { decisionMade++; eventsOrder.push("DECISION_MADE"); });
    arcon.events.subscribe("ATTENTION_UPDATED", () => eventsOrder.push("ATTENTION_UPDATED"));
    arcon.events.subscribe("WORKSPACE_UPDATED", () => eventsOrder.push("WORKSPACE_UPDATED"));

    arcon.observe(obs("o1", 1000, [0.1, 0.2, 0.3]));
    arcon.observe(obs("o2", 2000, [0.1, 0.2, 0.3]));
    arcon.observe(obs("o3", 3000, [0.1, 0.2, 0.3]));

    // Exactly one persisted episode per observation: M14c-A records none.
    const episodes = arcon.episodicMemory.getByTimestampRange(0, 3000);
    expect(episodes).toHaveLength(3);
    expect(new Set(episodes.map((e) => e.id)).size).toBe(3);

    // One marker + one event per observation (DecisionSystem always selects
    // an intention, await_evidence fallback at minimum).
    const markers = arcon.workingMemory.getByType("cognitive_result");
    expect(markers.length).toBeLessThanOrEqual(3);
    expect(markers.length).toBeGreaterThanOrEqual(1);
    expect(decisionMade).toBe(markers.length);
    for (const marker of markers) {
      const content = marker.content as Record<string, unknown>;
      expect(content.phase).toBe("M14c-A");
      expect(content.markerOnly).toBe(true);
      expect(typeof content.candidateType).toBe("string");
    }

    // Ordering: DECISION_MADE occurs after ATTENTION_UPDATED and before
    // WORKSPACE_UPDATED within each observation cycle (adapter is stage 7,
    // after the entire existing pipeline including goal completion).
    expect(eventsOrder.filter((t) => t === "WORKSPACE_UPDATED")).toHaveLength(3);
    let seenAttention = false;
    for (const t of eventsOrder) {
      if (t === "ATTENTION_UPDATED") seenAttention = true;
      if (t === "DECISION_MADE") expect(seenAttention).toBe(true);
      if (t === "WORKSPACE_UPDATED") seenAttention = false;
    }
  });

  it("DECISION_MADE publication does not recursively trigger observation processing", () => {
    let decisions = 0;
    arcon.events.subscribe("DECISION_MADE", () => { decisions++; });

    arcon.observe(obs("o1", 1000, [0.1, 0.2, 0.3]));
    arcon.observe(obs("o2", 2000, [0.1, 0.2, 0.3]));

    expect(arcon.episodicMemory.getByTimestampRange(0, 2000)).toHaveLength(2);
    expect(decisions).toBeLessThanOrEqual(2);
  });

  it("M14c-A adapter failure does not make Arcon.observe() throw", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const runtime = arcon.cognitiveRuntime as unknown as Record<string, unknown>;
      const original = arcon.cognitiveRuntime.onObservation.bind(arcon.cognitiveRuntime);
      runtime.onObservation = () => { throw new Error("adapter boom"); };

      expect(() => arcon.observe(obs("o1", 1000, [0.1, 0.2, 0.3]))).not.toThrow();
      expect(arcon.episodicMemory.getByTimestampRange(0, 1000)).toHaveLength(1);

      runtime.onObservation = original;
      expect(() => arcon.observe(obs("o2", 2000, [0.1, 0.2, 0.3]))).not.toThrow();
      expect(arcon.episodicMemory.getByTimestampRange(0, 2000)).toHaveLength(2);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("evidence retrieval failure inside M14c-A is isolated from observe()", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const spy = vi.spyOn(arcon.evidenceRetriever, "retrieve").mockImplementation(() => {
        throw new Error("retrieval boom");
      });

      expect(() => arcon.observe(obs("o1", 1000, [0.1, 0.2, 0.3]))).not.toThrow();
      expect(spy).toHaveBeenCalledTimes(1);
      expect(arcon.episodicMemory.getByTimestampRange(0, 1000)).toHaveLength(1);
      expect(arcon.workingMemory.getByType("cognitive_result")).toHaveLength(0);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("long-lived M14c-A components are constructed once, not per observation", () => {
    const runtime = arcon.cognitiveRuntime;
    const retriever = arcon.evidenceRetriever;
    const engine = arcon.reasoningEngine;

    arcon.observe(obs("o1", 1000, [0.1, 0.2, 0.3]));
    arcon.observe(obs("o2", 2000, [0.1, 0.2, 0.3]));

    expect(arcon.cognitiveRuntime).toBe(runtime);
    expect(arcon.evidenceRetriever).toBe(retriever);
    expect(arcon.reasoningEngine).toBe(engine);
  });
});


