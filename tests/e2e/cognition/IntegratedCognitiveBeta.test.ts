import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { Arcon } from "../../../src/core/Arcon.js";
import type { Observation } from "../../../src/core/types.js";
import { EpisodicMemory, type Episode } from "../../../src/memory/EpisodicMemory.js";
import { WorkingMemory } from "../../../src/memory/WorkingMemory.js";
import type { StoredPattern } from "../../../src/memory/PatternStore.js";
import type { SemanticKnowledge } from "../../../src/memory/SemanticMemory.js";
import { SCENARIOS } from "../../../ml/arcon-slm/experiments/scenarios.js";
import { TemporalEvidenceAdapter, TEMPORAL_EVIDENCE_TIMESTAMP_DOMAIN, type TemporalEvidenceResult } from "../../../src/cognition/decision/TemporalEvidenceAdapter.js";
import { PendingDecisionStore } from "../../../src/cognition/decision/PendingDecisionStore.js";
import { PendingDecisionLifecycle } from "../../../src/cognition/runtime/PendingDecisionLifecycle.js";
import { OutcomeEvaluator } from "../../../src/cognition/decision/OutcomeEvaluator.js";
import { InternalIntentionDispatcher, type InternalIntentionInput, type InternalIntentionOutcome } from "../../../src/cognition/runtime/InternalIntentionHandlers.js";
import { ReasoningEngine } from "../../../src/cognition/reasoning/ReasoningEngine.js";
import { EventBus } from "../../../src/core/EventBus.js";
import { DEFAULT_DECISION_CONFIG, type CandidateAction, type DecisionResult, type EvaluatedCandidate } from "../../../src/cognition/decision/types.js";
import { DEFAULT_EVIDENCE_LIMITS, type EvidenceBundle, type EvidenceReference, type ReasoningResult } from "../../../src/cognition/reasoning/types.js";

// M14c-F integrated cognitive Beta verification. Scenarios A-J are exercised
// primarily through the real Arcon.observe() entry point on temporary
// databases. A small number of lifecycle/dispatcher tests are explicitly
// isolated-interface tests (expiry with a reduced wait limit, handler
// mapping table, propose_subgoal marker-only) because the wired runtime
// never generates propose_subgoal candidates (no bundle.goal seeding) and
// long waits cannot be driven deterministically through observe() alone;
// those tests never claim end-to-end reachability.

const VECTORS = {
  A: [0.1, 0.2, 0.3],
  B: [0.9, 0.8, 0.7],
  C: [0.2, 0.9, 0.1],
  X: [0.3, 0.3, 0.3],
  Z: [0.55, 0.55, 0.55],
} as const;

function removeDir(dir: string): void {
  for (let attempt = 0; attempt < 10; attempt++) {
    try { rmSync(dir, { recursive: true, force: true }); return; } catch { /* Windows EBUSY retry */ }
  }
}

function obs(id: string, timestamp: number, features: readonly number[]): Observation {
  return { id, modality: "vision", timestamp, features: [...features], source: "m14cf" };
}

function makeArcon() {
  const dir = mkdtempSync(join(tmpdir(), "arcon-m14cf-"));
  const arcon = new Arcon({ databasePath: join(dir, "test.db") });
  arcon.start();
  return { arcon, dir, cleanup: () => { try { arcon.stop(); } catch { /* stopped */ } removeDir(dir); } };
}

function runSeq(arcon: Arcon, name: string, seq: readonly (readonly number[])[], startAt = 1000): void {
  seq.forEach((f, i) => arcon.observe(obs(`${name}-o${i + 1}`, startAt + i * 1000, f)));
}

function collectEvents(arcon: Arcon) {
  const decisionMade: Record<string, unknown>[] = [];
  const evaluated: Record<string, unknown>[] = [];
  arcon.events.subscribe("DECISION_MADE", (e) => decisionMade.push(e.payload as Record<string, unknown>));
  arcon.events.subscribe("DECISION_EVALUATED", (e) => evaluated.push(e.payload as Record<string, unknown>));
  return { decisionMade, evaluated };
}

function markersOf(arcon: Arcon) {
  return arcon.workingMemory.getByType("cognitive_result").map((m) => m.content as Record<string, unknown>);
}

function ref(source: EvidenceReference["source"], sourceId: string): EvidenceReference {
  return { source, sourceId, retrievedAt: 1000 };
}

function pattern(id: string): StoredPattern {
  return { id, modality: "vision", centroid: [0, 0, 0], encounters: 1, familiarity: 0.5, lastSeenAt: 100 };
}

function episode(id: string, patternId: string | null, timestamp = 1000): Episode {
  return {
    id, timestamp, modality: "vision",
    observation: { id: `obs-${id}`, modality: "vision", features: [0.1], timestamp, source: "test" },
    patternId, attention: null, prediction: null, learning: null, source: "test", metadata: {},
  };
}

function knowledge(id: string, subject: string, predicate: string, object: string, supporting: string[], contradicting: string[] = []): SemanticKnowledge {
  return {
    id, subject, predicate, object, createdAt: 100, updatedAt: 200,
    supportingEpisodeIds: supporting, contradictingEpisodeIds: contradicting,
    evidenceCount: supporting.length, confidence: 0.5, source: "test", status: "candidate",
  };
}

function bundleWith(overrides: Partial<EvidenceBundle> = {}): EvidenceBundle {
  const source = episode("ep-src", "pA");
  return {
    retrievalId: "bundle-1", retrievedAt: 1000, goal: null, currentEpisode: source,
    episodes: [source],
    semanticKnowledge: [knowledge("k1", "pA", "followed_by", "pB", ["ep-a", "ep-b"], ["ep-x"])],
    patterns: [pattern("pA"), pattern("pB")], concepts: [], consolidatedMemories: [], workingMemoryEntries: [],
    references: [ref("episodic", "ep-src"), ref("pattern", "pA"), ref("pattern", "pB"), ref("semantic", "k1")],
    sourceStatus: [], limitations: [], limits: { ...DEFAULT_EVIDENCE_LIMITS },
    ...overrides,
  };
}

function fakeReasoning(bundleId = "bundle-1"): ReasoningResult {
  return {
    id: "rr-1", operation: "project_sequence", timestamp: 1100, bundleRetrievalId: bundleId,
    inputReferences: [ref("episodic", "ep-src")], conclusions: [], limitations: [], metadata: {},
  };
}

function candidateBase(type: CandidateAction["type"], extra: Record<string, unknown> = {}): CandidateAction {
  return {
    id: `cand-${type}`, type, goalId: null,
    evidenceRefs: [ref("episodic", "ep-src")], reasoningResultIds: ["rr-1"], conclusionIds: [],
    reason: "test", limitations: [], metadata: {}, ...extra,
  } as unknown as CandidateAction;
}

function decisionFor(candidate: CandidateAction, opts: { id?: string; eligible?: boolean; disposition?: EvaluatedCandidate["disposition"]; createdAt?: number } = {}): { decision: DecisionResult; evaluated: EvaluatedCandidate } {
  const evaluated: EvaluatedCandidate = {
    candidate, decisionKey: "key-1",
    factors: { goalRelevance: 0, evidenceSupport: 0.6, reasoningStrength: 0.9, uncertaintyValue: 0.1, contradictionPenalty: 0, cognitiveCost: 0.05, score: 0.9, notes: [] },
    eligible: opts.eligible ?? true, disposition: opts.disposition ?? "selected", dispositionReason: "test",
  };
  const decision: DecisionResult = {
    id: opts.id ?? "dec-1", createdAt: opts.createdAt ?? 1500, goalId: null, bundleRetrievalId: "bundle-1",
    reasoningResultIds: ["rr-1"], candidates: [evaluated], selectedCandidate: candidate, selectedDecisionKey: "key-1",
    deferredCandidates: [], evidenceRefs: candidate.evidenceRefs, explanation: "test", limitations: [],
    config: { ...DEFAULT_DECISION_CONFIG }, metadata: {},
  };
  return { decision, evaluated };
}

function inputFor(candidate: CandidateAction, bundle: EvidenceBundle, opts: { eligible?: boolean; decisionId?: string; pendingRegistration?: InternalIntentionInput["pendingRegistration"] } = {}): InternalIntentionInput {
  const decisionOpts: Parameters<typeof decisionFor>[1] = {};
  if (opts.decisionId !== undefined) decisionOpts.id = opts.decisionId;
  if (opts.eligible !== undefined) decisionOpts.eligible = opts.eligible;
  const { decision, evaluated } = decisionFor(candidate, decisionOpts);
  return {
    decision, evaluated, bundle, reasoningResults: [],
    episode: bundle.currentEpisode ?? episode("ep-src", "pA"), now: 1500,
    pendingRegistration: opts.pendingRegistration ?? null,
  };
}

function registerFocus(store: PendingDecisionStore, id: string) {
  const cand = { ...candidateBase("focus_attention", { targetPatternId: "pA", targetConceptId: null }), id: `cand-${id}` } as unknown as CandidateAction;
  const { decision } = decisionFor(cand, { id });
  return store.register({ decision, reasoningResults: [fakeReasoning()], originalBundle: bundleWith(), registeredAt: 1500 });
}

// Isolated lifecycle fixture (expiry/filtered/unknown): real store, real
// OutcomeEvaluator, real EventBus; only the temporal source is a controlled
// stub returning cumulative later episodes with a chosen continuity.
function makeLifecycleFixture(config: ConstructorParameters<typeof PendingDecisionStore>[0], continuity: TemporalEvidenceResult["continuity"], malformed = 0) {
  const store = new PendingDecisionStore(config);
  const events = new EventBus();
  const evaluated: Record<string, unknown>[] = [];
  events.subscribe("DECISION_EVALUATED", (e) => evaluated.push(e.payload as Record<string, unknown>));
  const laterEpisodes: Episode[] = [];
  const realEvaluator = new OutcomeEvaluator();
  const evalSpy = vi.fn((input: Parameters<OutcomeEvaluator["evaluate"]>[0]) => realEvaluator.evaluate(input));
  const temporalStub = {
    retrieveAfterDecision: vi.fn((_decision: { createdAt: number }, _opts?: { limit?: number }) => ({
      episodes: laterEpisodes.map((e) => structuredClone(e)),
      cutoff: 1500, timestampDomain: TEMPORAL_EVIDENCE_TIMESTAMP_DOMAIN,
      continuity, limit: 10, limitReached: false,
      diagnostics: { duplicateEpisodeIds: [], invalidTimestampEpisodeIds: [], excludedAtOrBeforeCutoffEpisodeIds: [], invalidEpisodeCount: 0, malformedDroppedCount: malformed, scannedRowCount: laterEpisodes.length },
      limitations: [],
    }) as TemporalEvidenceResult),
  };
  const lifecycle = new PendingDecisionLifecycle({
    store,
    temporalAdapter: temporalStub as unknown as TemporalEvidenceAdapter,
    outcomeEvaluator: { evaluate: evalSpy } as unknown as OutcomeEvaluator,
    events,
  });
  return { store, lifecycle, laterEpisodes, evalSpy, evaluated };
}

afterEach(() => { vi.restoreAllMocks(); });

describe("M14c-F registered scenarios S1-S5 via real Arcon.observe() (temp database)", () => {
  const EXPECTED_FINAL: Record<string, string> = {
    S1_familiar_prediction: "await_evidence",
    S2_unexpected_prediction_error: "await_evidence",
    S3_repeated_strengthening: "focus_attention",
    S4_contradictory_evidence: "await_evidence",
    S5_insufficient_evidence: "await_evidence",
  };

  it("all five pre-registered final markers, episode counts, and marker semantics hold", () => {
    for (const scenario of SCENARIOS) {
      const ctx = makeArcon();
      try {
        const { decisionMade } = collectEvents(ctx.arcon);
        runSeq(ctx.arcon, scenario.name, scenario.features);
        const episodes = ctx.arcon.episodicMemory.getByTimestampRange(0, Number.MAX_SAFE_INTEGER);
        expect(episodes, scenario.name).toHaveLength(scenario.features.length);
        expect(new Set(episodes.map((e) => e.id)).size).toBe(scenario.features.length);
        const markers = markersOf(ctx.arcon);
        expect(markers, scenario.name).toHaveLength(scenario.features.length);
        expect(decisionMade, scenario.name).toHaveLength(markers.length);
        for (const m of markers) {
          expect(m.phase).toBe("M14c-A");
          expect(m.markerOnly).toBe(true);
          // The wired runtime never seeds bundle.goal, so goalId stays null
          // and propose_subgoal is unreachable from observe() (M14c-E gap).
          expect(m.goalId).toBeNull();
          expect(m.candidateType).not.toBe("propose_subgoal");
        }
        const final = markers[markers.length - 1]!;
        expect(final.candidateType, scenario.name).toBe(EXPECTED_FINAL[scenario.name]);
        if (scenario.name === "S5_insufficient_evidence") {
          expect(ctx.arcon.semanticMemory.getAll()).toHaveLength(0);
          expect(ctx.arcon.pendingDecisionStore.size).toBe(0);
        }
        if (scenario.name === "S3_repeated_strengthening") {
          expect(new Set(episodes.map((e) => e.patternId)).size).toBe(1);
        }
      } finally { ctx.cleanup(); }
    }
  });
});

describe("M14c-F Scenario A/B/C: eligible decision, await fallback, terminal later evidence (real Arcon)", () => {
  it("A: eligible focus_attention is pending-registered, dispatched exactly once, no duplicate episode/prediction", () => {
    const ctx = makeArcon();
    try {
      const orig = ctx.arcon.intentionDispatcher.dispatch.bind(ctx.arcon.intentionDispatcher);
      const outcomes: InternalIntentionOutcome[] = [];
      vi.spyOn(ctx.arcon.intentionDispatcher, "dispatch").mockImplementation(((input: InternalIntentionInput) => {
        const out = orig(input); outcomes.push(out); return out;
      }) as typeof orig);
      runSeq(ctx.arcon, "A", [VECTORS.X, VECTORS.X, VECTORS.X, VECTORS.X, VECTORS.X]);
      const episodes = ctx.arcon.episodicMemory.getByTimestampRange(0, Number.MAX_SAFE_INTEGER);
      expect(episodes).toHaveLength(5);
      const pending = ctx.arcon.pendingDecisionStore.list();
      expect(pending.some((r) => r.selectedCandidate.type === "focus_attention" && r.cutoff === 5000 && r.waitCount === 0)).toBe(true);
      const handledFocus = outcomes.filter((o) => o.intention === "focus_attention" && o.status === "handled");
      expect(handledFocus.length).toBeGreaterThanOrEqual(1);
      expect(new Set(handledFocus.map((o) => o.decisionId)).size).toBe(handledFocus.length);
      expect(outcomes.filter((o) => o.status === "duplicate")).toHaveLength(0);
      const taskStates = ctx.arcon.workingMemory.getByType("task_state");
      expect(taskStates.length).toBe(handledFocus.length);
      // Focus marker is a WorkingMemory task_state entry, never a pattern mutation proof.
      for (const t of taskStates) expect((t.content as Record<string, unknown>).intention).toBe("focus_attention");
      const focusMarkers = markersOf(ctx.arcon).filter((m) => m.candidateType === "focus_attention");
      expect(focusMarkers.length).toBe(handledFocus.length);
      void episodes;
    } finally { ctx.cleanup(); }
  });

  it("B: single novel observation yields the ineligible await_evidence fallback, no pending record, no evaluation event", () => {
    const ctx = makeArcon();
    try {
      const orig = ctx.arcon.intentionDispatcher.dispatch.bind(ctx.arcon.intentionDispatcher);
      const outcomes: InternalIntentionOutcome[] = [];
      vi.spyOn(ctx.arcon.intentionDispatcher, "dispatch").mockImplementation(((input: InternalIntentionInput) => {
        const out = orig(input); outcomes.push(out); return out;
      }) as typeof orig);
      const { evaluated } = collectEvents(ctx.arcon);
      runSeq(ctx.arcon, "B", [VECTORS.Z]);
      expect(ctx.arcon.episodicMemory.getByTimestampRange(0, Number.MAX_SAFE_INTEGER)).toHaveLength(1);
      expect(markersOf(ctx.arcon)[0]!.candidateType).toBe("await_evidence");
      expect(ctx.arcon.pendingDecisionStore.size).toBe(0);
      expect(evaluated).toHaveLength(0);
      expect(outcomes).toHaveLength(1);
      expect(outcomes[0]!.status).toBe("ineligible");
    } finally { ctx.cleanup(); }
  });

  it("C: later observations terminally evaluate earlier focus decisions exactly once and remove them", () => {
    const ctx = makeArcon();
    try {
      const { evaluated } = collectEvents(ctx.arcon);
      runSeq(ctx.arcon, "S1", [VECTORS.A, VECTORS.B, VECTORS.A, VECTORS.B, VECTORS.A, VECTORS.B]);
      const before = ctx.arcon.pendingDecisionStore.list().map((r) => r.decisionId);
      expect(before.length).toBeGreaterThanOrEqual(2);
      runSeq(ctx.arcon, "late", [VECTORS.A, VECTORS.B, VECTORS.A], 7000);
      const byId = new Map<string, Record<string, unknown>[]>();
      for (const e of evaluated) {
        const arr = byId.get(String(e.decisionId)) ?? [];
        arr.push(e); byId.set(String(e.decisionId), arr);
      }
      for (const arr of byId.values()) expect(arr).toHaveLength(1);
      const terminal = evaluated.filter((e) => e.status === "terminal");
      expect(terminal.length).toBeGreaterThanOrEqual(2);
      expect(terminal.every((e) => e.category === "success")).toBe(true);
      expect(terminal.every((e) => e.continuity === "contiguous")).toBe(true);
      const epTs = new Map(ctx.arcon.episodicMemory.getByTimestampRange(0, Number.MAX_SAFE_INTEGER).map((e) => [e.id, e.timestamp]));
      for (const e of terminal) {
        expect(ctx.arcon.pendingDecisionStore.has(String(e.decisionId))).toBe(false);
        expect(ctx.arcon.pendingDecisionStore.isTerminal(String(e.decisionId))).toBe(true);
        for (const id of e.laterEpisodeIds as string[]) expect(epTs.get(id)!).toBeGreaterThan(3000);
      }
      const countBefore = evaluated.length;
      ctx.arcon.observe(obs("C-extra", 10000, VECTORS.B));
      expect(evaluated.filter((e) => byId.has(String(e.decisionId)))).toHaveLength(countBefore);
      expect(ctx.arcon.episodicMemory.getByTimestampRange(0, Number.MAX_SAFE_INTEGER)).toHaveLength(10);
    } finally { ctx.cleanup(); }
  });
});

describe("M14c-F Scenario D/E: strict temporal cutoff and honest uncertainty", () => {
  it("D: episodes at or before the decision cutoff never become outcome evidence (real pipeline)", () => {
    const ctx = makeArcon();
    try {
      runSeq(ctx.arcon, "D", [VECTORS.X, VECTORS.X, VECTORS.X]);
      const pending = ctx.arcon.pendingDecisionStore.list().find((r) => r.cutoff === 3000);
      expect(pending).toBeDefined();
      const temporal = new TemporalEvidenceAdapter(ctx.arcon.episodicMemory);
      expect(temporal.retrieveAfterDecision({ createdAt: 3000 }).episodes).toHaveLength(0);
      ctx.arcon.observe(obs("D-eq", 3000, VECTORS.B));
      ctx.arcon.observe(obs("D-before", 2000, VECTORS.B));
      const after = temporal.retrieveAfterDecision({ createdAt: 3000 });
      expect(after.episodes).toHaveLength(0);
      expect(after.continuity).toBe("contiguous");
      const record = ctx.arcon.pendingDecisionStore.get(pending!.decisionId);
      expect(record!.waitCount).toBe(0);
      ctx.arcon.observe(obs("D-after", 4000, VECTORS.A));
      const later = temporal.retrieveAfterDecision({ createdAt: 3000 });
      expect(later.episodes.map((e) => e.timestamp)).toEqual([4000]);
    } finally { ctx.cleanup(); }
  });

  it("D2: real EpisodicMemory strict-after retrieval orders deterministically and rejects invalid cutoffs/limits", () => {
    const dir = mkdtempSync(join(tmpdir(), "arcon-m14cf-t-"));
    const em = new EpisodicMemory({ databasePath: join(dir, "t.db") });
    try {
      const rec = (obsId: string, ts: number) => em.record({ observation: obs(obsId, ts, [0.1]), patternId: "p1", attention: null, prediction: null, learning: null, source: "test" });
      rec("at-500", 500); const atCutoff = rec("at-1000", 1000); rec("at-1500", 1500);
      rec("eq-b", 2000); rec("eq-a", 2000);
      const adapter = new TemporalEvidenceAdapter(em);
      const res = adapter.retrieveAfterCutoff({ cutoff: 1000 });
      expect(res.episodes.every((e) => e.timestamp > 1000)).toBe(true);
      expect(res.episodes.map((e) => e.id)).not.toContain(atCutoff.id);
      expect(res.continuity).toBe("contiguous");
      const eq = res.episodes.filter((e) => e.timestamp === 2000);
      expect(eq).toHaveLength(2);
      expect(eq.map((e) => e.id)).toEqual([...eq.map((e) => e.id)].sort());
      expect(() => adapter.retrieveAfterCutoff({ cutoff: Number.NaN })).toThrow();
      expect(() => adapter.retrieveAfterCutoff({ cutoff: 1000, limit: 1001 })).toThrow();
      expect(() => adapter.retrieveAfterCutoff({ cutoff: 1000, domain: "wall-clock" })).toThrow();
    } finally { try { em.close(); } catch { /* closed */ } removeDir(dir); }
  });

  it("E: contradictory S4 evidence is preserved without adjudication; filtered/unknown temporal evidence never terminates", () => {
    const ctx = makeArcon();
    try {
      runSeq(ctx.arcon, "S4", [VECTORS.A, VECTORS.B, VECTORS.A, VECTORS.C, VECTORS.A, VECTORS.B, VECTORS.A, VECTORS.C]);
      expect(markersOf(ctx.arcon).at(-1)!.candidateType).toBe("await_evidence");
      const supported = ctx.arcon.semanticMemory.getAll().filter((k) => k.status === "supported" && k.predicate === "followed_by");
      const bySubject = new Map<string, Set<string>>();
      for (const k of supported) { const s = bySubject.get(k.subject) ?? new Set(); s.add(k.object); bySubject.set(k.subject, s); }
      expect([...bySubject.values()].some((objs) => objs.size >= 2)).toBe(true);
    } finally { ctx.cleanup(); }

    for (const [continuity, malformed] of [["filtered", 0], ["unknown", 1]] as const) {
      const fx = makeLifecycleFixture({}, continuity, malformed);
      expect(registerFocus(fx.store, "dec-e").status).toBe("registered");
      fx.laterEpisodes.push(episode("ep-late-1", "pB", 2500));
      const outcomes = fx.lifecycle.processPendingDecisions({ now: 2500 });
      expect(outcomes[0]!.status).toBe("retained");
      expect(fx.store.has("dec-e")).toBe(true);
      expect(fx.evaluated).toHaveLength(0);
    }
  });
});

describe("M14c-F Scenario F/G: expiry boundary and duplicate delivery (isolated lifecycle)", () => {
  it("F: the final permitted later observation is evaluated before inconclusive expiry (wait limit 3)", () => {
    const fx = makeLifecycleFixture({ maxWaitObservations: 3, evidenceWindow: 10 }, "contiguous");
    expect(registerFocus(fx.store, "dec-exp").status).toBe("registered");
    fx.laterEpisodes.push(episode("ep-w1", "pOther", 2000));
    expect(fx.lifecycle.processPendingDecisions({ now: 2000 })[0]!.status).toBe("retained");
    fx.laterEpisodes.push(episode("ep-w2", "pOther", 3000));
    expect(fx.lifecycle.processPendingDecisions({ now: 3000 })[0]!.status).toBe("retained");
    expect(fx.evalSpy).toHaveBeenCalledTimes(2);
    fx.laterEpisodes.push(episode("ep-w3", "pOther", 4000));
    const third = fx.lifecycle.processPendingDecisions({ now: 4000 })[0]!;
    expect(third.status).toBe("expired");
    expect(third.reason).toBe("observation_limit_reached");
    expect(fx.evalSpy).toHaveBeenCalledTimes(3);
    expect(fx.store.has("dec-exp")).toBe(false);
    expect(fx.store.isTerminal("dec-exp")).toBe(true);
    expect(fx.evaluated).toHaveLength(1);
    expect(fx.evaluated[0]!.status).toBe("expired");
    expect(["inconclusive", "awaiting_evidence"]).toContain(fx.evaluated[0]!.category);
    expect(fx.lifecycle.processPendingDecisions({ now: 5000 })).toHaveLength(0);
    expect(fx.evaluated).toHaveLength(1);
  });

  it("G: duplicate processing with unchanged evidence is a no-op; duplicate adapter episode is ignored (real Arcon)", () => {
    const fx = makeLifecycleFixture({}, "contiguous");
    expect(registerFocus(fx.store, "dec-dup").status).toBe("registered");
    fx.laterEpisodes.push(episode("ep-w1", "pOther", 2000));
    fx.lifecycle.processPendingDecisions({ now: 2000 });
    fx.lifecycle.processPendingDecisions({ now: 2000 });
    expect(fx.evalSpy).toHaveBeenCalledTimes(1);

    const ctx = makeArcon();
    try {
      ctx.arcon.observe(obs("G1", 1000, VECTORS.X));
      const ep = ctx.arcon.episodicMemory.getByTimestampRange(0, 1000)[0]!;
      const before = markersOf(ctx.arcon).length;
      const dup = ctx.arcon.cognitiveRuntime.onObservation({ observation: ep.observation, episode: ep });
      expect(dup.status).toBe("duplicate");
      expect(markersOf(ctx.arcon)).toHaveLength(before);
      expect(ctx.arcon.episodicMemory.getByTimestampRange(0, 1000)).toHaveLength(1);
    } finally { ctx.cleanup(); }
  });
});

describe("M14c-F Scenario H/J: handler and boundary failure isolation (real Arcon)", () => {
  it("H: a throwing focus handler does not corrupt the marker, pending registration, or later observations", () => {
    const ctx = makeArcon();
    const errors: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => { errors.push(args.map(String).join(" ")); });
    try {
      const orig = ctx.arcon.intentionDispatcher.dispatch.bind(ctx.arcon.intentionDispatcher);
      const spy = vi.spyOn(ctx.arcon.intentionDispatcher, "dispatch").mockImplementation(((input: InternalIntentionInput) => {
        if (input.decision.selectedCandidate.type === "focus_attention") throw new Error("handler boom");
        return orig(input);
      }) as typeof orig);
      runSeq(ctx.arcon, "H", [VECTORS.X, VECTORS.X, VECTORS.X, VECTORS.X, VECTORS.X]);
      expect(ctx.arcon.episodicMemory.getByTimestampRange(0, Number.MAX_SAFE_INTEGER)).toHaveLength(5);
      expect(markersOf(ctx.arcon)).toHaveLength(5);
      expect(ctx.arcon.pendingDecisionStore.list().some((r) => r.selectedCandidate.type === "focus_attention")).toBe(true);
      expect(errors.some((e) => e.includes("intention handling failed"))).toBe(true);
      spy.mockRestore();
      ctx.arcon.observe(obs("H-o6", 6000, VECTORS.X));
      expect(ctx.arcon.episodicMemory.getByTimestampRange(0, Number.MAX_SAFE_INTEGER)).toHaveLength(6);
    } finally { ctx.cleanup(); }
  });

  it("J: retrieval, reasoning, decision, pending-processing, temporal-access and publication failures are isolated per boundary", () => {
    // (a) retrieval failure
    let ctx = makeArcon();
    try {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const spy = vi.spyOn(ctx.arcon.evidenceRetriever, "retrieve").mockImplementation(() => { throw new Error("retrieval boom"); });
      ctx.arcon.observe(obs("J-a1", 1000, VECTORS.Z));
      expect(ctx.arcon.episodicMemory.getByTimestampRange(0, 1000)).toHaveLength(1);
      expect(markersOf(ctx.arcon)).toHaveLength(0);
      spy.mockRestore();
      ctx.arcon.observe(obs("J-a2", 2000, VECTORS.Z));
      expect(markersOf(ctx.arcon).length).toBeGreaterThanOrEqual(1);
    } finally { ctx.cleanup(); }

    // (b) reasoning-operation failure: other operations and the decision survive
    ctx = makeArcon();
    try {
      vi.spyOn(console, "error").mockImplementation(() => {});
      vi.spyOn(ctx.arcon.reasoningEngine, "traverseRelationships").mockImplementation(() => { throw new Error("reasoning boom"); });
      ctx.arcon.observe(obs("J-b1", 1000, VECTORS.X));
      ctx.arcon.observe(obs("J-b2", 2000, VECTORS.X));
      ctx.arcon.observe(obs("J-b3", 3000, VECTORS.X));
      expect(ctx.arcon.episodicMemory.getByTimestampRange(0, 3000)).toHaveLength(3);
      expect(markersOf(ctx.arcon)).toHaveLength(3);
    } finally { ctx.cleanup(); }

    // (c) decision generation failure: episode stands, no marker, observe returns
    ctx = makeArcon();
    try {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const ds = ctx.arcon.cognitiveRuntime.decisionSystem as unknown as { decide: (...a: unknown[]) => unknown };
      vi.spyOn(ds, "decide").mockImplementation(() => { throw new Error("decision boom"); });
      ctx.arcon.observe(obs("J-c1", 1000, VECTORS.X));
      expect(ctx.arcon.episodicMemory.getByTimestampRange(0, 1000)).toHaveLength(1);
      expect(markersOf(ctx.arcon)).toHaveLength(0);
    } finally { ctx.cleanup(); }

    // (d) pending-processing failure does not block the current decision path
    ctx = makeArcon();
    try {
      vi.spyOn(console, "error").mockImplementation(() => {});
      vi.spyOn(ctx.arcon.pendingDecisionLifecycle, "processPendingDecisions").mockImplementation(() => { throw new Error("pending boom"); });
      runSeq(ctx.arcon, "Jd", [VECTORS.X, VECTORS.X, VECTORS.X]);
      expect(markersOf(ctx.arcon)).toHaveLength(3);
      expect(ctx.arcon.episodicMemory.getByTimestampRange(0, 3000)).toHaveLength(3);
    } finally { ctx.cleanup(); }
  });

  it("J2: temporal-access failure retains pending decisions retryably; DECISION_EVALUATED publication failure still tombstones", () => {
    const ctx = makeArcon();
    try {
      vi.spyOn(console, "error").mockImplementation(() => {});
      runSeq(ctx.arcon, "S3", [VECTORS.X, VECTORS.X, VECTORS.X, VECTORS.X, VECTORS.X]);
      const pendingBefore = ctx.arcon.pendingDecisionStore.list().map((r) => r.decisionId);
      expect(pendingBefore.length).toBeGreaterThanOrEqual(1);
      const spy = vi.spyOn(ctx.arcon.episodicMemory, "getEpisodesAfterTimestamp").mockImplementation(() => { throw new Error("temporal boom"); });
      ctx.arcon.observe(obs("J2-o6", 6000, VECTORS.X));
      expect(ctx.arcon.pendingDecisionStore.list().some((r) => pendingBefore.includes(r.decisionId))).toBe(true);
      spy.mockRestore();
      ctx.arcon.observe(obs("J2-o7", 7000, VECTORS.X));
      expect(ctx.arcon.episodicMemory.getByTimestampRange(0, 7000)).toHaveLength(7);
    } finally { ctx.cleanup(); }

    const ctx2 = makeArcon();
    try {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const { evaluated } = collectEvents(ctx2.arcon);
      runSeq(ctx2.arcon, "S1", [VECTORS.A, VECTORS.B, VECTORS.A, VECTORS.B, VECTORS.A, VECTORS.B]);
      const ids = ctx2.arcon.pendingDecisionStore.list().map((r) => r.decisionId);
      const origPublish = ctx2.arcon.events.publish.bind(ctx2.arcon.events);
      vi.spyOn(ctx2.arcon.events, "publish").mockImplementation(((event: { type: string }) => {
        if (event.type === "DECISION_EVALUATED") throw new Error("publish boom");
        return origPublish(event as never);
      }) as unknown as typeof origPublish);
      runSeq(ctx2.arcon, "late", [VECTORS.A, VECTORS.B, VECTORS.A], 7000);
      expect(evaluated).toHaveLength(0);
      for (const id of ids) {
        expect(ctx2.arcon.pendingDecisionStore.has(id)).toBe(false);
        expect(ctx2.arcon.pendingDecisionStore.isTerminal(id)).toBe(true);
      }
      expect(ctx2.arcon.episodicMemory.getByTimestampRange(0, Number.MAX_SAFE_INTEGER)).toHaveLength(9);
    } finally { ctx2.cleanup(); }
  });

  it("J3: episode-recording failure is the documented non-isolated boundary (existing behavior)", () => {
    const ctx = makeArcon();
    try {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const spy = vi.spyOn(ctx.arcon.episodicMemory, "record").mockImplementation(() => { throw new Error("record boom"); });
      expect(() => ctx.arcon.observe(obs("J3-o1", 1000, VECTORS.X))).toThrow("record boom");
      spy.mockRestore();
      ctx.arcon.observe(obs("J3-o2", 2000, VECTORS.X));
      expect(ctx.arcon.episodicMemory.getByTimestampRange(0, 2000)).toHaveLength(1);
    } finally { ctx.cleanup(); }
  });
});

describe("M14c-F intention mapping and M14c-E marker-only preservation (isolated dispatcher)", () => {
  it("maps every registered intention, rejects ineligible/unknown/missing-capability, and never creates a goal for propose_subgoal", () => {
    const bundle = bundleWith();
    const wm = new WorkingMemory();
    const retrieveImpl = () => bundleWith({
      episodes: [episode("ep-src", "pA"), episode("ep-extra", "pB", 2000)],
      references: [ref("episodic", "ep-src"), ref("episodic", "ep-extra")],
    });
    const retrieveStub = vi.fn(retrieveImpl);
    const mk = (deps: ConstructorParameters<typeof InternalIntentionDispatcher>[0] = {}) =>
      new InternalIntentionDispatcher({ workingMemory: wm, retriever: { retrieve: retrieveStub }, reasoningEngine: new ReasoningEngine({}), ...deps });

    const focus = mk().dispatch(inputFor(candidateBase("focus_attention", { targetPatternId: "pA", targetConceptId: null }), bundle));
    expect(focus.status).toBe("handled");
    expect(focus.mutatedState).toBe(true);
    expect(wm.getByType("task_state")).toHaveLength(1);

    const retrieve = mk().dispatch(inputFor(candidateBase("retrieve_memory", { targetPatternId: "pA", targetConceptId: null, knowledgeIds: [] }), bundle));
    expect(retrieve.status).toBe("handled");
    expect(retrieve.evidenceRefs.some((r) => r.sourceId === "ep-extra")).toBe(true);

    const rel = mk().dispatch(inputFor(candidateBase("investigate_relationship", { subject: "pA", predicate: "followed_by", object: "pB", knowledgeIds: ["k1"] }), bundle));
    expect(rel.status).toBe("handled");

    const unc = mk().dispatch(inputFor(candidateBase("investigate_uncertainty", { uncertaintyKind: "contradiction", subject: "pA", predicate: "followed_by", relatedPatternIds: [], relatedKnowledgeIds: ["k1"] }), bundle));
    expect(unc.status).toBe("handled");

    const gatherSpy = vi.fn(retrieveImpl);
    const gather = new InternalIntentionDispatcher({ workingMemory: wm, retriever: { retrieve: gatherSpy }, reasoningEngine: new ReasoningEngine({}) })
      .dispatch(inputFor(candidateBase("gather_evidence", { subject: "pA", predicate: null, object: null, relatedPatternIds: ["pA"], relatedKnowledgeIds: [] }), bundle));
    expect(gather.status).toBe("request_prepared");
    expect(gatherSpy).not.toHaveBeenCalled();

    const awaitEligible = mk().dispatch(inputFor(candidateBase("await_evidence"), bundle, {
      pendingRegistration: { status: "registered", reason: null, message: "ok", decisionId: "dec-1" },
    }));
    expect(awaitEligible.status).toBe("handled");
    const awaitFallback = mk().dispatch(inputFor(candidateBase("await_evidence"), bundle, { eligible: false }));
    expect(awaitFallback.status).toBe("ineligible");

    const wmBefore = wm.getEntryCount();
    const subgoal = mk().dispatch(inputFor(candidateBase("propose_subgoal", { parentGoalId: "goal-x", description: "sub", targetPatternId: "pA", targetConceptId: null }), bundle));
    expect(subgoal.status).toBe("marker_only");
    expect(subgoal.mutatedState).toBe(false);
    expect(subgoal.summary).toContain("blocked");
    expect(wm.getEntryCount()).toBe(wmBefore);

    const unknown = mk().dispatch(inputFor(candidateBase("teleport" as CandidateAction["type"]), bundle));
    expect(unknown.status).toBe("unsupported");
    const missing = new InternalIntentionDispatcher({}).dispatch(inputFor(candidateBase("focus_attention", { targetPatternId: "pA", targetConceptId: null }), bundle));
    expect(missing.status).toBe("unsupported");

    const dupDispatcher = mk();
    const dupInput = inputFor(candidateBase("focus_attention", { targetPatternId: "pA", targetConceptId: null }), bundle, { decisionId: "dec-dup-x" });
    expect(dupDispatcher.dispatch(dupInput).status).toBe("handled");
    expect(dupDispatcher.dispatch(dupInput).status).toBe("duplicate");
  });

  it("I: real observe() never emits propose_subgoal and creates no goal through the cognitive runtime", () => {
    const ctx = makeArcon();
    try {
      const goalsBefore = ctx.arcon.goals.getAll().length;
      runSeq(ctx.arcon, "I", [VECTORS.X, VECTORS.X, VECTORS.X, VECTORS.X, VECTORS.X, VECTORS.A, VECTORS.B, VECTORS.A]);
      expect(markersOf(ctx.arcon).every((m) => m.candidateType !== "propose_subgoal")).toBe(true);
      expect(markersOf(ctx.arcon).every((m) => m.goalId === null)).toBe(true);
      // Goals may exist only from the pre-existing curiosity pipeline; the
      // cognitive marker path itself adds none (no marker references a goal).
      expect(ctx.arcon.goals.getAll().length).toBeGreaterThanOrEqual(goalsBefore);
      expect(ctx.arcon.workingMemory.getByType("task_state").every((t) => {
        const c = t.content as Record<string, unknown>;
        return c.intention !== "propose_subgoal";
      })).toBe(true);
    } finally { ctx.cleanup(); }
  });
});

describe("M14c-F bounded state under repeated input", () => {
  it("pending capacity (20) rejects without eviction; tombstone and handler dedupe are FIFO-bounded", () => {
    const store = new PendingDecisionStore();
    for (let i = 0; i < 20; i++) expect(registerFocus(store, `dec-cap-${i}`).status).toBe("registered");
    const overflow = registerFocus(store, "dec-cap-20");
    expect(overflow.status).toBe("rejected");
    expect(overflow.reason).toBe("capacity_limit");
    expect(store.size).toBe(20);
    expect(store.has("dec-cap-0")).toBe(true);
    expect(registerFocus(store, "dec-cap-0").status).toBe("duplicate");

    const small = new PendingDecisionStore({ terminalRecordLimit: 2 });
    for (const id of ["dec-t1", "dec-t2", "dec-t3"]) registerFocus(small, id);
    for (const id of ["dec-t1", "dec-t2", "dec-t3"]) small.markTerminal(id);
    expect(small.isTerminal("dec-t1")).toBe(false);
    expect(small.isTerminal("dec-t2")).toBe(true);
    expect(small.isTerminal("dec-t3")).toBe(true);
  });

  it("handler dedupe FIFO bound allows an ancient decision only after eviction (documented limitation)", () => {
    const dispatcher = new InternalIntentionDispatcher({ workingMemory: new WorkingMemory() }, { handledDecisionLimit: 2 });
    const bundle = bundleWith();
    const mkInput = (id: string) => inputFor(candidateBase("focus_attention", { targetPatternId: "pA", targetConceptId: null }), bundle, { decisionId: id });
    expect(dispatcher.dispatch(mkInput("h-1")).status).toBe("handled");
    expect(dispatcher.dispatch(mkInput("h-2")).status).toBe("handled");
    expect(dispatcher.dispatch(mkInput("h-1")).status).toBe("duplicate");
    expect(dispatcher.dispatch(mkInput("h-3")).status).toBe("handled");
    expect(dispatcher.dispatch(mkInput("h-1")).status).toBe("handled");
  });

  it("40 repeated real observations keep episodes, pending store, event counts and WorkingMemory bounded", () => {
    const ctx = makeArcon();
    try {
      const { evaluated } = collectEvents(ctx.arcon);
      for (let i = 1; i <= 40; i++) ctx.arcon.observe(obs(`R-${i}`, i * 1000, i % 2 === 0 ? VECTORS.B : VECTORS.A));
      const episodes = ctx.arcon.episodicMemory.getByTimestampRange(0, Number.MAX_SAFE_INTEGER);
      expect(episodes).toHaveLength(40);
      expect(new Set(episodes.map((e) => e.id)).size).toBe(40);
      expect(ctx.arcon.pendingDecisionStore.size).toBeLessThanOrEqual(20);
      expect(ctx.arcon.workingMemory.getEntryCount()).toBeLessThanOrEqual(ctx.arcon.workingMemory.getCapacity());
      const counts = new Map<string, number>();
      for (const e of evaluated) counts.set(String(e.decisionId), (counts.get(String(e.decisionId)) ?? 0) + 1);
      for (const n of counts.values()) expect(n).toBe(1);
    } finally { ctx.cleanup(); }
  });
});

describe("M14c-F operational smoke (no benchmark claim)", () => {
  it("S3 sequence completes through the real pipeline with a measured duration", () => {
    const ctx = makeArcon();
    try {
      const start = performance.now();
      runSeq(ctx.arcon, "P", [VECTORS.X, VECTORS.X, VECTORS.X, VECTORS.X, VECTORS.X]);
      const durationMs = performance.now() - start;
      console.log(`M14CF_PERF_S3_5OBS_MS=${durationMs.toFixed(1)}`);
      expect(durationMs).toBeGreaterThan(0);
      expect(durationMs).toBeLessThan(10000);
      expect(ctx.arcon.episodicMemory.getByTimestampRange(0, Number.MAX_SAFE_INTEGER)).toHaveLength(5);
    } finally { ctx.cleanup(); }
  });
});


