import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";

import { EpisodicMemory, type Episode } from "../../../src/memory/EpisodicMemory.js";
import {
  TemporalEvidenceAdapter,
  TEMPORAL_EVIDENCE_DEFAULT_LIMIT,
  TEMPORAL_EVIDENCE_MAX_LIMIT,
  TEMPORAL_EVIDENCE_TIMESTAMP_DOMAIN,
  type TemporalEpisodeSource,
} from "../../../src/cognition/decision/TemporalEvidenceAdapter.js";
import { DecisionSystem } from "../../../src/cognition/decision/DecisionSystem.js";
import { OutcomeEvaluator } from "../../../src/cognition/decision/OutcomeEvaluator.js";
import {
  DEFAULT_EVIDENCE_LIMITS,
  type EvidenceBundle,
  type EvidenceReference,
  type PredictionConclusion,
  type ReasoningConclusion,
  type ReasoningResult,
} from "../../../src/cognition/reasoning/types.js";
import type { StoredPattern } from "../../../src/memory/PatternStore.js";

// Windows briefly holds a SQLite file lock after close(); retry cleanup so a
// cleanup race cannot mask assertion failures (same pattern as
// EpisodicMemory.test.ts).
function removeDir(dir: string): void {
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      rmSync(dir, { recursive: true, force: true });
      return;
    } catch {
      // Swallow cleanup failures only.
    }
  }
}

function episode(id: string, patternId: string | null, timestamp: unknown): Episode {
  return {
    id,
    timestamp: timestamp as number,
    modality: "vision",
    observation: {
      id: `obs-${id}`,
      modality: "vision",
      features: [0.1],
      timestamp: timestamp as number,
      source: "test",
    },
    patternId,
    attention: null,
    prediction: null,
    learning: null,
    source: "test",
    metadata: {},
  };
}

interface ScanMeta {
  scannedRowCount?: number;
  malformedDroppedCount?: number;
  hasMore?: boolean;
}

function fakeSource(
  episodes: Episode[],
  meta: ScanMeta = {},
  captured?: { cutoff: number; limit: number }[],
): TemporalEpisodeSource {
  return {
    getEpisodesAfterTimestamp(cutoff, options) {
      captured?.push({ cutoff, limit: options.limit });
      return {
        episodes,
        scannedRowCount: meta.scannedRowCount ?? episodes.length,
        malformedDroppedCount: meta.malformedDroppedCount ?? 0,
        hasMore: meta.hasMore ?? false,
      };
    },
  };
}

function recordAt(em: EpisodicMemory, id: string, patternId: string, timestamp: number): Episode {
  return em.record({
    observation: {
      id,
      modality: "vision",
      timestamp,
      features: [0.1],
      source: "test",
    },
    patternId,
    attention: null,
    prediction: null,
    learning: null,
    source: "test",
  });
}

function ref(source: EvidenceReference["source"], sourceId: string): EvidenceReference {
  return { source, sourceId, retrievedAt: 1000 };
}

function pattern(id: string): StoredPattern {
  return { id, modality: "vision", centroid: [0, 0, 0], encounters: 1, familiarity: 0.5, lastSeenAt: 100 };
}

function makeBundle(overrides: Partial<EvidenceBundle> = {}): EvidenceBundle {
  const episodes = overrides.episodes ?? [];
  const patterns = overrides.patterns ?? [];
  const generated: EvidenceReference[] = [
    ...episodes.map((e) => ref("episodic", e.id)),
    ...patterns.map((p) => ref("pattern", p.id)),
  ];
  const seen = new Set<string>();
  const references: EvidenceReference[] = [];
  for (const r of [...(overrides.references ?? []), ...generated]) {
    const key = `${r.source}:${r.sourceId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    references.push(r);
  }
  if (overrides.currentEpisode) {
    const key = `episodic:${overrides.currentEpisode.id}`;
    if (!seen.has(key)) references.push(ref("episodic", overrides.currentEpisode.id));
  }
  return {
    retrievalId: "bundle-orig",
    retrievedAt: 1000,
    goal: null,
    currentEpisode: null,
    semanticKnowledge: [],
    concepts: [],
    consolidatedMemories: [],
    workingMemoryEntries: [],
    sourceStatus: [],
    limitations: [],
    limits: { ...DEFAULT_EVIDENCE_LIMITS },
    ...overrides,
    episodes,
    patterns,
    references,
  };
}

// Prediction fixture mirroring OutcomeEvaluator.test.ts: pPrev -> pNext,
// decided at observation-domain time 1500, confident prediction selects
// focus_attention.
function makePredictionFixture() {
  const originalEpisode = episode("ep-orig", "pPrev", 1000);
  const originalBundle = makeBundle({
    retrievalId: "bundle-orig",
    episodes: [originalEpisode],
    currentEpisode: originalEpisode,
    patterns: [pattern("pPrev"), pattern("pNext")],
  });
  const prediction: PredictionConclusion = {
    id: "pred-1",
    kind: "prediction",
    statement: "prediction (not an observed fact)",
    evidenceRefs: [ref("episodic", "ep-orig"), ref("pattern", "pNext")],
    details: {
      previousPatternId: "pPrev",
      previousPatternId2: null,
      predictedPatternId: "pNext",
      predictedProbability: 0.9,
      totalOccurrences: 10,
      candidates: [{ patternId: "pNext", occurrences: 9 }],
      contextLength: 1,
      isObservedFact: false,
    },
  };
  const reasoningResult: ReasoningResult = {
    id: "rr-pred",
    operation: "project_sequence",
    timestamp: 1100,
    bundleRetrievalId: originalBundle.retrievalId,
    inputReferences: prediction.evidenceRefs,
    conclusions: [prediction] as ReasoningConclusion[],
    limitations: [],
    metadata: {},
  };
  const decision = new DecisionSystem({ now: () => 1500 }).decide({
    bundle: originalBundle,
    reasoningResults: [reasoningResult],
    config: { minSelectionUtility: 0.1 },
  });
  expect(decision.selectedCandidate.type).toBe("focus_attention");
  expect(decision.createdAt).toBe(1500);
  return { decision, reasoningResult, originalBundle, prediction };
}

describe("TemporalEvidenceAdapter (fake source boundary)", () => {
  const CUTOFF = 1500;

  it("excludes before-cutoff, exactly-at-cutoff; keeps strictly-after only", () => {
    const adapter = new TemporalEvidenceAdapter(
      fakeSource([
        episode("before", "pPrev", 1499),
        episode("at", "pNext", 1500),
        episode("after", "pPrev", 1501),
      ]),
    );
    const result = adapter.retrieveAfterCutoff({ cutoff: CUTOFF });
    expect(result.episodes.map((e) => e.id)).toEqual(["after"]);
    expect(result.diagnostics.excludedAtOrBeforeCutoffEpisodeIds).toEqual(["at", "before"]);
    // A source violating its strict-> contract cannot support a contiguous claim.
    expect(result.continuity).toBe("unknown");
  });

  it.each([
    ["NaN", NaN],
    ["Infinity", Infinity],
    ["-Infinity", -Infinity],
    ["numeric string", "1500"],
    ["null", null],
    ["undefined", undefined],
  ])("rejects invalid cutoff (%s) without substituting the wall clock", (_label, cutoff) => {
    const adapter = new TemporalEvidenceAdapter(fakeSource([]));
    expect(() => adapter.retrieveAfterCutoff({ cutoff: cutoff as number })).toThrow();
  });

  it("rejects an explicit non-observation timestamp domain instead of converting units", () => {
    const adapter = new TemporalEvidenceAdapter(fakeSource([episode("a", "pA", 2000)]));
    expect(() =>
      adapter.retrieveAfterCutoff({ cutoff: CUTOFF, domain: "wall-clock-ms" }),
    ).toThrow(/observation-timestamp/);
    expect(() =>
      adapter.retrieveAfterCutoff({ cutoff: CUTOFF, domain: "seconds" }),
    ).toThrow(/Refusing to guess/);
    const ok = adapter.retrieveAfterCutoff({
      cutoff: CUTOFF,
      domain: TEMPORAL_EVIDENCE_TIMESTAMP_DOMAIN,
    });
    expect(ok.timestampDomain).toBe("observation-timestamp");
    expect(ok.episodes.map((e) => e.id)).toEqual(["a"]);
    expect(ok.episodes[0]!.timestamp).toBe(2000);
  });

  it("returns deterministic chronological order with id tie-break for equal timestamps", () => {
    const adapter = new TemporalEvidenceAdapter(
      fakeSource([
        episode("c", "pC", 3000),
        episode("b", "pB", 2000),
        episode("a", "pA", 2000),
      ]),
    );
    const result = adapter.retrieveAfterCutoff({ cutoff: CUTOFF });
    expect(result.episodes.map((e) => e.id)).toEqual(["a", "b", "c"]);
    // Equal-time distinct ids are both retained (no dedup by timestamp).
    expect(result.episodes.filter((e) => e.timestamp === 2000)).toHaveLength(2);
    expect(result.continuity).toBe("contiguous");
  });

  it("handles duplicate ids deterministically, reports them, and never claims contiguous", () => {
    const first = episode("dup", "pFirst", 2000);
    const laterDup = episode("dup", "pSecond", 2100);
    const adapter = new TemporalEvidenceAdapter(
      fakeSource([laterDup, episode("other", "pX", 2200), first]),
    );
    const result = adapter.retrieveAfterCutoff({ cutoff: CUTOFF });
    expect(result.diagnostics.duplicateEpisodeIds).toEqual(["dup"]);
    expect(result.episodes.map((e) => e.id)).toEqual(["dup", "other"]);
    // First in (timestamp, id) order retained.
    expect(result.episodes[0]!.patternId).toBe("pFirst");
    expect(result.continuity).toBe("unknown");
  });

  it("produces stable output on repeated calls over unchanged data", () => {
    const source = fakeSource([episode("b", "pB", 2000), episode("a", "pA", 2000)]);
    const adapter = new TemporalEvidenceAdapter(source);
    const r1 = adapter.retrieveAfterCutoff({ cutoff: CUTOFF });
    const r2 = adapter.retrieveAfterCutoff({ cutoff: CUTOFF });
    expect(r2.episodes.map((e) => e.id)).toEqual(r1.episodes.map((e) => e.id));
    expect(r2.continuity).toBe(r1.continuity);
    expect(r2.diagnostics).toEqual(r1.diagnostics);
  });

  it.each([
    ["missing (undefined)", undefined],
    ["NaN", NaN],
    ["Infinity", Infinity],
    ["numeric string", "2000"],
    ["null", null],
  ])("excludes invalid episode timestamp (%s) without coercion", (_label, ts) => {
    const adapter = new TemporalEvidenceAdapter(
      fakeSource([episode("bad", "pBad", ts), episode("good", "pGood", 2000)]),
    );
    const result = adapter.retrieveAfterCutoff({ cutoff: CUTOFF });
    expect(result.episodes.map((e) => e.id)).toEqual(["good"]);
    expect(result.diagnostics.invalidTimestampEpisodeIds).toEqual(["bad"]);
    expect(result.continuity).toBe("unknown");
  });

  it("preserves valid fractional timestamps exactly (no integer coercion)", () => {
    const adapter = new TemporalEvidenceAdapter(fakeSource([episode("frac", "pF", 2000.5)]));
    const result = adapter.retrieveAfterCutoff({ cutoff: CUTOFF });
    expect(result.episodes[0]!.timestamp).toBe(2000.5);
    expect(result.continuity).toBe("contiguous");
  });

  it("sorted but incomplete (dropped malformed rows) cannot claim contiguous", () => {
    const adapter = new TemporalEvidenceAdapter(
      fakeSource([episode("a", "pA", 2000), episode("b", "pB", 2100)], {
        malformedDroppedCount: 1,
      }),
    );
    const result = adapter.retrieveAfterCutoff({ cutoff: CUTOFF });
    expect(result.continuity).toBe("unknown");
    expect(result.diagnostics.malformedDroppedCount).toBe(1);
    expect(result.limitations.join(" ")).toMatch(/malformed/);
  });

  it("missing/incomplete scan metadata yields unknown, not contiguous", () => {
    const incomplete = {
      getEpisodesAfterTimestamp: () => ({ episodes: [episode("a", "pA", 2000)] }),
    } as unknown as TemporalEpisodeSource;
    const adapter = new TemporalEvidenceAdapter(incomplete);
    const result = adapter.retrieveAfterCutoff({ cutoff: CUTOFF });
    expect(result.episodes.map((e) => e.id)).toEqual(["a"]);
    expect(result.continuity).toBe("unknown");
  });

  it("malformed scan result (no episodes array) yields empty unknown result, no fabricated evidence", () => {
    const malformed = {
      getEpisodesAfterTimestamp: () => ({ nope: true }),
    } as unknown as TemporalEpisodeSource;
    const adapter = new TemporalEvidenceAdapter(malformed);
    const result = adapter.retrieveAfterCutoff({ cutoff: CUTOFF });
    expect(result.episodes).toEqual([]);
    expect(result.continuity).toBe("unknown");
  });

  it("clean empty result may be contiguous (source proved the interval empty)", () => {
    const adapter = new TemporalEvidenceAdapter(fakeSource([]));
    const result = adapter.retrieveAfterCutoff({ cutoff: CUTOFF });
    expect(result.episodes).toEqual([]);
    expect(result.continuity).toBe("contiguous");
    expect(result.limitReached).toBe(false);
  });

  it("truncated scan (hasMore) is filtered, never contiguous, with limitReached set", () => {
    const adapter = new TemporalEvidenceAdapter(
      fakeSource([episode("a", "pA", 2000), episode("b", "pB", 2100)], { hasMore: true }),
    );
    const result = adapter.retrieveAfterCutoff({ cutoff: CUTOFF, limit: 2 });
    expect(result.continuity).toBe("filtered");
    expect(result.limitReached).toBe(true);
    expect(result.episodes.map((e) => e.id)).toEqual(["a", "b"]);
  });

  it("requests exactly the caller limit from the source in one bounded call", () => {
    const captured: { cutoff: number; limit: number }[] = [];
    const adapter = new TemporalEvidenceAdapter(
      fakeSource([episode("a", "pA", 2000)], {}, captured),
    );
    adapter.retrieveAfterCutoff({ cutoff: CUTOFF, limit: 7 });
    expect(captured).toEqual([{ cutoff: CUTOFF, limit: 7 }]);
  });

  it("enforces limit bounds: default 100, hard max 1000, rejects 0/negative/fractional/NaN/1001", () => {
    const adapter = new TemporalEvidenceAdapter(fakeSource([]));
    expect(adapter.retrieveAfterCutoff({ cutoff: CUTOFF }).limit).toBe(
      TEMPORAL_EVIDENCE_DEFAULT_LIMIT,
    );
    expect(adapter.retrieveAfterCutoff({ cutoff: CUTOFF, limit: TEMPORAL_EVIDENCE_MAX_LIMIT }).limit).toBe(1000);
    for (const bad of [0, -1, 1.5, NaN, 1001]) {
      expect(() => adapter.retrieveAfterCutoff({ cutoff: CUTOFF, limit: bad })).toThrow();
    }
  });

  it("propagates storage errors as thrown errors and fabricates no result", () => {
    const failing: TemporalEpisodeSource = {
      getEpisodesAfterTimestamp() {
        throw new Error("database is locked");
      },
    };
    const adapter = new TemporalEvidenceAdapter(failing);
    expect(() => adapter.retrieveAfterCutoff({ cutoff: CUTOFF })).toThrow(/retrieval failed.*database is locked/);
  });

  it("rejects a source without the bounded scan method at construction", () => {
    expect(() => new TemporalEvidenceAdapter({} as TemporalEpisodeSource)).toThrow();
    expect(() => new TemporalEvidenceAdapter(null as unknown as TemporalEpisodeSource)).toThrow();
  });

  it("retrieveAfterDecision uses decision.createdAt and rejects invalid decisions", () => {
    const adapter = new TemporalEvidenceAdapter(fakeSource([episode("a", "pA", 2000)]));
    const ok = adapter.retrieveAfterDecision({ createdAt: CUTOFF });
    expect(ok.cutoff).toBe(CUTOFF);
    expect(ok.episodes.map((e) => e.id)).toEqual(["a"]);
    expect(() => adapter.retrieveAfterDecision({ createdAt: NaN })).toThrow();
    expect(() => adapter.retrieveAfterDecision(null as unknown as { createdAt: number })).toThrow();
  });
});

describe("TemporalEvidenceAdapter + EpisodicMemory storage scan (temp database)", () => {
  let dir: string;
  let db: string;
  let em: EpisodicMemory;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "arcon-temporal-"));
    db = join(dir, "episodes.db");
    em = new EpisodicMemory({ databasePath: db });
  });

  afterEach(() => {
    try {
      em.close();
    } catch {
      // Already closed.
    }
    removeDir(dir);
  });

  it("storage scan is strictly-after at SQL level and bounded by a limit+1 probe", () => {
    recordAt(em, "obs-before", "pA", 1499);
    recordAt(em, "obs-at", "pA", 1500);
    recordAt(em, "obs-after", "pA", 1501);
    recordAt(em, "obs-after2", "pA", 1502);
    recordAt(em, "obs-after3", "pA", 1503);

    const scan = em.getEpisodesAfterTimestamp(1500, { limit: 2 });
    expect(scan.episodes.map((e) => e.observation.id)).toEqual(["obs-after", "obs-after2"]);
    expect(scan.scannedRowCount).toBe(3);
    expect(scan.hasMore).toBe(true);
    expect(scan.malformedDroppedCount).toBe(0);

    // The pre-existing inclusive range query is unchanged (contrast).
    expect(em.getByTimestampRange(1500, 1500).map((e) => e.observation.id)).toEqual(["obs-at"]);
  });

  it("genuinely complete stored interval is contiguous; empty interval is contiguous", () => {
    recordAt(em, "obs-before", "pA", 1000);
    recordAt(em, "obs-at", "pA", 1500);
    const a = recordAt(em, "obs-a", "pA", 2000);
    const b = recordAt(em, "obs-b", "pB", 2100);

    const adapter = new TemporalEvidenceAdapter(em);
    const result = adapter.retrieveAfterCutoff({ cutoff: 1500, limit: 100 });
    expect(result.episodes.map((e) => e.id)).toEqual([a.id, b.id]);
    expect(result.continuity).toBe("contiguous");
    expect(result.limitReached).toBe(false);

    const empty = adapter.retrieveAfterCutoff({ cutoff: 9999, limit: 100 });
    expect(empty.episodes).toEqual([]);
    expect(empty.continuity).toBe("contiguous");
  });

  it("exact-fit at the limit without hasMore is not truncated", () => {
    recordAt(em, "obs-a", "pA", 2000);
    recordAt(em, "obs-b", "pB", 2100);
    const adapter = new TemporalEvidenceAdapter(em);
    const result = adapter.retrieveAfterCutoff({ cutoff: 1500, limit: 2 });
    expect(result.episodes).toHaveLength(2);
    expect(result.limitReached).toBe(false);
    expect(result.continuity).toBe("contiguous");
  });

  it("limit truncation over real storage is filtered with the chronological prefix", () => {
    recordAt(em, "obs-a", "pA", 2000);
    recordAt(em, "obs-b", "pB", 2100);
    recordAt(em, "obs-c", "pC", 2200);
    const adapter = new TemporalEvidenceAdapter(em);
    const result = adapter.retrieveAfterCutoff({ cutoff: 1500, limit: 2 });
    expect(result.episodes.map((e) => e.timestamp)).toEqual([2000, 2100]);
    expect(result.continuity).toBe("filtered");
    expect(result.limitReached).toBe(true);
    expect(result.diagnostics.scannedRowCount).toBe(3);
  });

  it("corrupt JSON row after the cutoff is counted dropped and blocks contiguous", () => {
    recordAt(em, "obs-good", "pA", 2000);
    em["db"]
      .prepare(
        "INSERT INTO episodes (id, timestamp, modality, observation, pattern_id, attention, prediction, learning, source, metadata, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run("corrupt-id", 2100, "audio", "{not valid json", null, null, null, null, "bad", "{}", 2100);

    const adapter = new TemporalEvidenceAdapter(em);
    const result = adapter.retrieveAfterCutoff({ cutoff: 1500, limit: 100 });
    expect(result.episodes.map((e) => e.observation.id)).toEqual(["obs-good"]);
    expect(result.diagnostics.malformedDroppedCount).toBe(1);
    expect(result.continuity).toBe("unknown");
  });

  it("corrupt row before the cutoff does not pollute the after-cutoff interval", () => {
    recordAt(em, "obs-good", "pA", 2000);
    em["db"]
      .prepare(
        "INSERT INTO episodes (id, timestamp, modality, observation, pattern_id, attention, prediction, learning, source, metadata, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run("corrupt-before", 500, "audio", "{not valid json", null, null, null, null, "bad", "{}", 500);

    const adapter = new TemporalEvidenceAdapter(em);
    const result = adapter.retrieveAfterCutoff({ cutoff: 1500, limit: 100 });
    expect(result.episodes.map((e) => e.observation.id)).toEqual(["obs-good"]);
    expect(result.diagnostics.malformedDroppedCount).toBe(0);
    expect(result.continuity).toBe("contiguous");
  });

  it("non-numeric timestamp column value is counted malformed, never coerced", () => {
    recordAt(em, "obs-good", "pA", 2000);
    em["db"]
      .prepare(
        "INSERT INTO episodes (id, timestamp, modality, observation, pattern_id, attention, prediction, learning, source, metadata, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        "text-ts-id",
        "not-a-number",
        "vision",
        JSON.stringify({ id: "obs-text", modality: "vision", timestamp: 2100, features: [0.1], source: "test" }),
        "pB",
        null,
        null,
        null,
        "bad",
        "{}",
        2100,
      );

    const adapter = new TemporalEvidenceAdapter(em);
    const result = adapter.retrieveAfterCutoff({ cutoff: 1500, limit: 100 });
    expect(result.episodes.map((e) => e.observation.id)).toEqual(["obs-good"]);
    expect(result.diagnostics.malformedDroppedCount).toBe(1);
    expect(result.continuity).toBe("unknown");
  });

  it("storage scan itself rejects invalid cutoff and limit", () => {
    expect(() => em.getEpisodesAfterTimestamp(NaN, { limit: 10 })).toThrow();
    expect(() => em.getEpisodesAfterTimestamp(1500, { limit: 0 })).toThrow();
    expect(() => em.getEpisodesAfterTimestamp(1500, { limit: 1.5 })).toThrow();
  });

  it("repeated retrieval over unchanged storage is stable", () => {
    recordAt(em, "obs-b", "pB", 2000);
    recordAt(em, "obs-a", "pA", 2000);
    recordAt(em, "obs-c", "pC", 1900);
    const adapter = new TemporalEvidenceAdapter(em);
    const r1 = adapter.retrieveAfterCutoff({ cutoff: 1500 });
    const r2 = adapter.retrieveAfterCutoff({ cutoff: 1500 });
    expect(r2.episodes.map((e) => e.id)).toEqual(r1.episodes.map((e) => e.id));
    expect(r1.episodes.map((e) => e.timestamp)).toEqual([1900, 2000, 2000]);
  });
});

describe("TemporalEvidenceAdapter downstream of OutcomeEvaluator", () => {
  let dir: string;
  let em: EpisodicMemory;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "arcon-temporal-outcome-"));
    em = new EpisodicMemory({ databasePath: join(dir, "episodes.db") });
  });

  afterEach(() => {
    try {
      em.close();
    } catch {
      // Already closed.
    }
    removeDir(dir);
  });

  function subsequentFromTemporal(temporalEpisodes: Episode[]): EvidenceBundle {
    return makeBundle({
      retrievalId: "bundle-later",
      episodes: temporalEpisodes,
      patterns: [pattern("pPrev"), pattern("pNext"), pattern("pOther")],
    });
  }

  it("pre-decision and exactly-at-cutoff episodes never reach OutcomeEvaluator as later evidence", () => {
    const fx = makePredictionFixture();
    recordAt(em, "obs-trap-prev", "pPrev", 1400);
    recordAt(em, "obs-trap-next", "pNext", 1500);
    recordAt(em, "obs-later-prev", "pPrev", 2000);
    recordAt(em, "obs-later-next", "pNext", 2100);

    const adapter = new TemporalEvidenceAdapter(em);
    const temporal = adapter.retrieveAfterDecision(fx.decision);
    expect(temporal.episodes.map((e) => e.observation.id)).toEqual([
      "obs-later-prev",
      "obs-later-next",
    ]);
    expect(temporal.continuity).toBe("contiguous");

    const feedback = new OutcomeEvaluator({ now: () => 9000 }).evaluate({
      decision: fx.decision,
      reasoningResult: fx.reasoningResult,
      predictionConclusionId: fx.prediction.id,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentFromTemporal(temporal.episodes),
      continuity: temporal.continuity,
    });
    expect(feedback.laterEpisodeIds).toEqual(temporal.episodes.map((e) => e.id));
    expect(feedback.category).toBe("success");
  });

  it("only pre/at-cutoff patterns in storage yield no later evidence and no false success", () => {
    const fx = makePredictionFixture();
    recordAt(em, "obs-trap-prev", "pPrev", 1400);
    recordAt(em, "obs-trap-next", "pNext", 1500);

    const adapter = new TemporalEvidenceAdapter(em);
    const temporal = adapter.retrieveAfterDecision(fx.decision);
    expect(temporal.episodes).toEqual([]);
    expect(temporal.continuity).toBe("contiguous");

    const feedback = new OutcomeEvaluator({ now: () => 9000 }).evaluate({
      decision: fx.decision,
      reasoningResult: fx.reasoningResult,
      predictionConclusionId: fx.prediction.id,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentFromTemporal(temporal.episodes),
      continuity: temporal.continuity,
    });
    expect(feedback.category).toBe("awaiting_evidence");
    expect(feedback.predictionComparison?.kind).toBe("no_observation");
    expect(feedback.laterEpisodeIds).toEqual([]);
  });

  it("filtered (truncated) temporal evidence cannot produce a conclusive helped/hindered outcome", () => {
    const fx = makePredictionFixture();
    recordAt(em, "obs-later-prev", "pPrev", 2000);
    recordAt(em, "obs-later-next", "pNext", 2100);
    recordAt(em, "obs-extra", "pOther", 2200);

    const adapter = new TemporalEvidenceAdapter(em);
    const temporal = adapter.retrieveAfterDecision(fx.decision, { limit: 2 });
    expect(temporal.continuity).toBe("filtered");
    expect(temporal.limitReached).toBe(true);

    const feedback = new OutcomeEvaluator({ now: () => 9000 }).evaluate({
      decision: fx.decision,
      reasoningResult: fx.reasoningResult,
      predictionConclusionId: fx.prediction.id,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentFromTemporal(temporal.episodes),
      continuity: temporal.continuity,
    });
    // M14b downgrades non-contiguous adjacency to inconclusive, never success/failure.
    expect(feedback.category).toBe("inconclusive");
    expect(feedback.continuity).toBe("filtered");
  });

  it("empty temporal evidence is awaiting evidence, never failure", () => {
    const fx = makePredictionFixture();
    const adapter = new TemporalEvidenceAdapter(em);
    const temporal = adapter.retrieveAfterDecision(fx.decision);
    expect(temporal.episodes).toEqual([]);

    const feedback = new OutcomeEvaluator({ now: () => 9000 }).evaluate({
      decision: fx.decision,
      reasoningResult: fx.reasoningResult,
      predictionConclusionId: fx.prediction.id,
      originalBundle: fx.originalBundle,
      subsequentBundle: subsequentFromTemporal(temporal.episodes),
      continuity: temporal.continuity,
    });
    expect(feedback.category).toBe("awaiting_evidence");
  });
});


