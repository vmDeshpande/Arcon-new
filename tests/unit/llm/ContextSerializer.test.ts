import { describe, expect, it } from "vitest";

import type { CognitiveContext } from "../../../src/llm/adapter.js";
import { resolveCompactProposal, serializeCompactContext, toCompactContext } from "../../../src/llm/contextSerializer.js";

function ctx(): CognitiveContext {
  return {
    schemaVersion: 1,
    observation: { id: "obs-uuid-1", modality: "vision", timestamp: 5000, features: [0.1, 0.2], source: "test" },
    workingMemory: [{ id: "wm_1", type: "cognitive_result", source: "CognitiveRuntimeAdapter" }],
    evidence: [
      { ref: "episodic:ep-uuid-1", source: "episodic", sourceId: "ep-uuid-1", retrievedAt: 4900 },
      { ref: "pattern:pat-uuid-9", source: "pattern", sourceId: "pat-uuid-9", retrievedAt: 4901 },
    ],
    semantic: [{ id: "kn-uuid-1", subject: "pat-uuid-9", predicate: "followed_by", object: "pat-uuid-2", confidence: 0.7 }],
    prediction: { predictedPatternId: "pat-uuid-2", predictedProbability: 0.8, previousPatternId: "pat-uuid-9" },
    reasoningConclusions: [{ id: "rc_1", kind: "relationship", statement: "pat-uuid-9 followed_by pat-uuid-2 is supported" }],
    goals: [{ id: "goal-uuid-1", status: "active", priority: 0.5, description: "monitor" }],
    candidates: [
      { id: "cand_1", type: "focus_attention", eligible: true, evidenceRefs: ["pattern:pat-uuid-9"] },
      { id: "cand_2", type: "await_evidence", eligible: false, evidenceRefs: [] },
    ],
  };
}

describe("compact context serializer", () => {
  it("assigns stable per-request refs and preserves provenance in the map", () => {
    const { context, refMap } = toCompactContext(ctx());
    expect(context.evidence.map((e) => e.ref)).toEqual(["E1", "E2"]);
    expect(context.evidence[0]).toEqual({ ref: "E1", source: "episodic", retrievedAt: 4900 });
    expect(refMap.evidence["E1"]).toEqual({ ref: "episodic:ep-uuid-1", source: "episodic", sourceId: "ep-uuid-1", retrievedAt: 4900 });
    expect(Object.values(refMap.patterns)).toContain("pat-uuid-9");
    expect(refMap.goals["G1"]).toBe("goal-uuid-1");
    expect(refMap.observationId).toBe("obs-uuid-1");
    // No UUIDs leak into the model-facing context.
    const serialized = serializeCompactContext(context);
    expect(serialized).not.toContain("uuid");
    expect(context.observation.timestamp).toBe(5000);
    expect(context.observation.features).toEqual([0.1, 0.2]);
    // Statement ids are rewritten to compact tokens (evidence ref for the
    // pattern sourceId, pattern ref for the object); no UUID survives.
    expect(context.reasoningConclusions[0]?.statement).toMatch(/E2|P1/);
    expect(context.reasoningConclusions[0]?.statement).toContain("P2");
    expect(context.reasoningConclusions[0]?.statement).not.toContain("pat-uuid-9");
  });

  it("handles duplicate evidence refs by mapping to the first compact ref", () => {
    const c = ctx();
    c.evidence.push({ ref: "episodic:ep-uuid-1", source: "episodic", sourceId: "ep-uuid-1", retrievedAt: 4902 });
    const { context, warnings } = toCompactContext(c);
    expect(context.evidence).toHaveLength(2);
    expect(warnings.some((w) => w.startsWith("duplicate_evidence_ref"))).toBe(true);
  });

  it("keeps E/P/G/S namespaces unambiguous", () => {
    const { context } = toCompactContext(ctx());
    expect(context.goals[0]?.ref).toMatch(/^G1$/);
    expect(context.semantic[0]?.ref).toMatch(/^S1$/);
    expect(context.semantic[0]?.subject).toMatch(/^P\d+$/);
    expect(context.candidates[0]?.evidenceRefs).toEqual(["E2"]);
  });

  it("bounds long contexts deterministically without dropping candidates", () => {
    const c = ctx();
    c.reasoningConclusions = Array.from({ length: 6 }, (_, i) => ({ id: `rc_${i}`, kind: "relationship", statement: "x".repeat(500) }));
    const { context, warnings } = toCompactContext(c, { maxChars: 700 });
    expect(serializeCompactContext(context).length).toBeLessThanOrEqual(700);
    expect(context.candidates).toHaveLength(2);
    expect(context.reasoningConclusions).toEqual([]);
    expect(warnings.length).toBeGreaterThan(0);
  });

  it("does not mutate the input context", () => {
    const c = ctx();
    const before = JSON.stringify(c);
    toCompactContext(c);
    expect(JSON.stringify(c)).toBe(before);
  });
});

describe("compact proposal resolution", () => {
  const compactProposal = (over: Record<string, unknown> = {}) => JSON.stringify({
    schemaVersion: 1,
    observation_summary: "established pattern",
    proposed_intention: "focus_attention",
    supporting_evidence_ids: ["E2"],
    missing_information: [],
    abstain: false,
    rationale: "eligible and grounded",
    ...over,
  });

  it("maps E# back to original refKeys and passes strict validation", () => {
    const c = ctx();
    const { refMap } = toCompactContext(c);
    const r = resolveCompactProposal(compactProposal(), refMap, c);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.proposal.supporting_evidence_ids).toEqual(["pattern:pat-uuid-9"]);
  });

  it("rejects unknown compact refs, wrong-namespace refs, and UUID citations", () => {
    const c = ctx();
    const { refMap } = toCompactContext(c);
    expect(resolveCompactProposal(compactProposal({ supporting_evidence_ids: ["E9"] }), refMap, c)).toMatchObject({ ok: false, reason: "unknown_compact_ref:E9" });
    expect(resolveCompactProposal(compactProposal({ supporting_evidence_ids: ["P1"] }), refMap, c)).toMatchObject({ ok: false, reason: "wrong_ref_type:P1" });
    expect(resolveCompactProposal(compactProposal({ supporting_evidence_ids: ["episodic:ep-uuid-1"] }), refMap, c)).toMatchObject({ ok: false });
  });

  it("rejects ineligible intentions after resolution", () => {
    const c = ctx();
    const { refMap } = toCompactContext(c);
    const r = resolveCompactProposal(compactProposal({ proposed_intention: "gather_evidence" }), refMap, c);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain("intention_not_eligible");
  });

  it("accepts abstention with empty citations", () => {
    const c = ctx();
    const { refMap } = toCompactContext(c);
    const r = resolveCompactProposal(
      compactProposal({ proposed_intention: "abstain", abstain: true, supporting_evidence_ids: [] }), refMap, c);
    expect(r.ok).toBe(true);
  });
});


