import { describe, expect, it } from "vitest";

import {
  ShadowModeSession,
  buildCognitiveContext,
  parseProposalText,
  serializeContext,
  validateProposal,
  type CognitiveContext,
  type ProposalTransport,
} from "../../../src/llm/adapter.js";

function ctx(): CognitiveContext {
  return {
    schemaVersion: 1,
    observation: { id: "obs_1", modality: "vision", timestamp: 5000, features: [0.1, 0.2], source: "test" },
    workingMemory: [],
    evidence: [{ ref: "episodic:ep_1", source: "episodic", sourceId: "ep_1", retrievedAt: 4900 }],
    semantic: [],
    prediction: { predictedPatternId: "pat_B", predictedProbability: 0.8, previousPatternId: "pat_A" },
    reasoningConclusions: [],
    goals: [{ id: "goal_1", status: "active", priority: 0.5, description: "monitor" }],
    candidates: [{ id: "cand_1", type: "await_evidence", eligible: true, evidenceRefs: ["episodic:ep_1"] }],
  };
}

function proposal(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 1,
    observation_summary: "matches prediction",
    proposed_intention: "await_evidence",
    supporting_evidence_ids: ["episodic:ep_1"],
    missing_information: [],
    abstain: false,
    rationale: "low error",
    ...overrides,
  };
}

describe("cognitive context serializer", () => {
  it("serializes deterministically and preserves numeric features", () => {
    const c = ctx();
    expect(serializeContext(c)).toBe(serializeContext(c));
    const parsed = JSON.parse(serializeContext(c)) as CognitiveContext;
    expect(parsed.observation.features).toEqual([0.1, 0.2]);
    expect(parsed.evidence[0]?.ref).toBe("episodic:ep_1");
  });

  it("buildCognitiveContext bounds arrays and extracts prediction conclusions", () => {
    const c = buildCognitiveContext({
      observation: { id: "o", modality: "vision", timestamp: 1, features: [1, Number.NaN], source: "t" },
    });
    expect(c.observation.features).toEqual([1, 0]);
    expect(c.evidence).toEqual([]);
    expect(c.prediction).toBeNull();
  });
});

describe("proposal validation", () => {
  it("accepts a grounded proposal", () => {
    expect(validateProposal(proposal(), ctx()).ok).toBe(true);
  });
  it("rejects unknown evidence ids", () => {
    const v = validateProposal(proposal({ supporting_evidence_ids: ["episodic:nope"] }), ctx());
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.reason).toContain("unknown_evidence");
  });
  it("rejects invented intentions and ineligible intentions", () => {
    expect(validateProposal(proposal({ proposed_intention: "wait" }), ctx()).ok).toBe(false);
    const v = validateProposal(proposal({ proposed_intention: "gather_evidence" }), ctx());
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.reason).toContain("intention_not_eligible");
  });
  it("rejects unexpected fields, missing fields, wrong schema, abstain mismatch", () => {
    expect(validateProposal(proposal({ surprise: 1 }), ctx()).ok).toBe(false);
    const missing = proposal(); delete missing.rationale;
    expect(validateProposal(missing, ctx()).ok).toBe(false);
    expect(validateProposal(proposal({ schemaVersion: 2 }), ctx()).ok).toBe(false);
    expect(validateProposal(proposal({ abstain: true }), ctx()).ok).toBe(false);
  });
  it("accepts the await_evidence fallback even though DecisionSystem marks it eligible=false", () => {
    const c = ctx();
    c.candidates = [{ id: "cand_1", type: "await_evidence", eligible: false, evidenceRefs: [] }];
    expect(validateProposal(proposal(), c).ok).toBe(true);
  });
  it("accepts a consistent abstention with no eligible candidates", () => {
    const c = { ...ctx(), candidates: [] };
    const v = validateProposal(
      proposal({ proposed_intention: "abstain", abstain: true, supporting_evidence_ids: [] }), c);
    expect(v.ok).toBe(true);
  });
  it("parseProposalText extracts one JSON object and rejects garbage", () => {
    const ok = parseProposalText(`sure:\n${JSON.stringify(proposal())}\ndone`, ctx());
    expect(ok.ok).toBe(true);
    expect(parseProposalText("no json here", ctx()).ok).toBe(false);
  });
});

describe("shadow mode session", () => {
  const stub = (text: string): ProposalTransport => ({ propose: async () => ({ text }) });

  it("is disabled by default and never calls the transport", async () => {
    let calls = 0;
    const session = new ShadowModeSession({ transport: { propose: async () => { calls++; return { text: "{}" }; } } });
    const r = await session.propose(ctx(), "await_evidence");
    expect(r.status).toBe("disabled");
    expect(calls).toBe(0);
  });

  it("accepts a valid proposal and compares against the deterministic decision", async () => {
    const session = new ShadowModeSession({ enabled: true, transport: stub(JSON.stringify(proposal())) });
    const r = await session.propose(ctx(), "await_evidence");
    expect(r.status).toBe("accepted");
    if (r.status === "accepted") expect(r.agreesWithDeterministic).toBe(true);
  });

  it("rejects invalid proposals and reports disagreement visibly", async () => {
    const bad = new ShadowModeSession({ enabled: true, transport: stub("not json") });
    expect((await bad.propose(ctx())).status).toBe("rejected");
    const disagree = new ShadowModeSession({
      enabled: true,
      transport: stub(JSON.stringify(proposal({ proposed_intention: "abstain", abstain: true, supporting_evidence_ids: [] }))),
    });
    const r = await disagree.propose(ctx(), "await_evidence");
    expect(r.status).toBe("accepted");
    if (r.status === "accepted") expect(r.agreesWithDeterministic).toBe(false);
    expect(disagree.getLog().map((e) => e.status)).toEqual(["accepted"]);
  });

  it("converts transport failures into transport_error without throwing", async () => {
    const session = new ShadowModeSession({
      enabled: true,
      transport: { propose: async () => { throw new Error("boom"); } },
    });
    const r = await session.propose(ctx());
    expect(r.status).toBe("transport_error");
  });
});


