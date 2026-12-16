// Compact, provenance-preserving cognitive-context serialization (v0.3).
//
// The model-facing context replaces long UUID-bearing identifiers with
// short per-request references: evidence E1.., patterns P1.., goals G1..,
// semantic records S1... The original identifiers, source and timestamps
// are preserved in an external CompactRefMap that never leaves TypeScript.
// Model proposals cite only E# refs; resolveCompactProposal maps them back
// to the original refKeys and validates with the existing strict validator
// against the original CognitiveContext. Unknown or wrong-namespace refs
// are rejected. Nothing here mutates authoritative state or the input ctx.

import type { CognitiveContext, ModelProposal } from "./adapter.js";
import { validateProposal } from "./adapter.js";

export interface CompactEvidence {
  ref: string;
  source: string;
  retrievedAt: number;
}

export interface CompactCognitiveContext {
  schemaVersion: 1;
  observation: { modality: string; timestamp: number; features: number[]; source: string };
  workingMemory: { type: string; source: string }[];
  evidence: CompactEvidence[];
  semantic: { ref: string; subject: string; predicate: string; object: string; confidence: number }[];
  prediction: { predictedPattern: string; predictedProbability: number; previousPattern: string | null } | null;
  reasoningConclusions: { kind: string; statement: string }[];
  goals: { ref: string; status: string; priority: number; description: string }[];
  candidates: { type: string; eligible: boolean; evidenceRefs: string[] }[];
}

export interface CompactRefMap {
  evidence: Record<string, { ref: string; source: string; sourceId: string; retrievedAt: number }>;
  patterns: Record<string, string>;
  goals: Record<string, string>;
  semantic: Record<string, string>;
  observationId: string;
}

export interface CompactSerialization {
  context: CompactCognitiveContext;
  refMap: CompactRefMap;
  warnings: string[];
}

const DEFAULT_MAX_CHARS = 6000;

export function toCompactContext(ctx: CognitiveContext, opts?: { maxChars?: number }): CompactSerialization {
  const warnings: string[] = [];
  const evidenceMap: CompactRefMap["evidence"] = {};
  const byOriginalRef = new Map<string, string>();
  const evidence: CompactEvidence[] = [];
  for (const e of ctx.evidence) {
    const prior = byOriginalRef.get(e.ref);
    if (prior) {
      warnings.push(`duplicate_evidence_ref:${e.ref}`);
      continue;
    }
    const compact = `E${evidence.length + 1}`;
    byOriginalRef.set(e.ref, compact);
    evidenceMap[compact] = { ref: e.ref, source: e.source, sourceId: e.sourceId, retrievedAt: e.retrievedAt };
    evidence.push({ ref: compact, source: e.source, retrievedAt: e.retrievedAt });
  }

  const patterns: Record<string, string> = {};
  const patternOf = (pid: string): string => {
    const hit = Object.keys(patterns).find((k) => patterns[k] === pid);
    if (hit) return hit;
    const compact = `P${Object.keys(patterns).length + 1}`;
    patterns[compact] = pid;
    return compact;
  };
  const semantic = ctx.semantic.map((k) => ({
    ref: `S${ctx.semantic.indexOf(k) + 1}`,
    subject: patternOf(k.subject),
    predicate: k.predicate,
    object: patternOf(k.object),
    confidence: k.confidence,
  }));
  const semanticMap: Record<string, string> = {};
  ctx.semantic.forEach((k, i) => { semanticMap[`S${i + 1}`] = k.id; });

  if (ctx.prediction) patternOf(ctx.prediction.predictedPatternId);
  if (ctx.prediction?.previousPatternId) patternOf(ctx.prediction.previousPatternId);

  const goalsMap: Record<string, string> = {};
  const goals = ctx.goals.map((g, i) => {
    const ref = `G${i + 1}`;
    goalsMap[ref] = g.id;
    return { ref, status: g.status, priority: g.priority, description: g.description };
  });

  // Replace original identifiers inside reasoning statements (longest first).
  const replacements: [string, string][] = [];
  for (const [compact, orig] of Object.entries(evidenceMap)) replacements.push([orig.sourceId, compact]);
  for (const [compact, orig] of Object.entries(patterns)) replacements.push([orig, compact]);
  for (const [compact, orig] of Object.entries(goalsMap)) replacements.push([orig, compact]);
  for (const [compact, orig] of Object.entries(semanticMap)) replacements.push([orig, compact]);
  replacements.sort((a, b) => b[0].length - a[0].length);
  const rewrite = (s: string): string => {
    let out = s;
    for (const [orig, compact] of replacements) {
      if (orig.length >= 2 && out.includes(orig)) out = out.split(orig).join(compact);
    }
    return out;
  };

  const candidates = ctx.candidates.map((c) => ({
    type: c.type,
    eligible: c.eligible,
    evidenceRefs: c.evidenceRefs.flatMap((r) => {
      const hit = byOriginalRef.get(r);
      if (!hit) {
        warnings.push(`unknown_candidate_ref:${r}`);
        return [];
      }
      return [hit];
    }),
  }));

  const compactCtx: CompactCognitiveContext = {
    schemaVersion: 1,
    observation: {
      modality: ctx.observation.modality,
      timestamp: ctx.observation.timestamp,
      features: [...ctx.observation.features],
      source: ctx.observation.source,
    },
    workingMemory: ctx.workingMemory.map((w) => ({ type: w.type, source: w.source })),
    evidence,
    semantic,
    prediction: ctx.prediction ? {
      predictedPattern: patternOf(ctx.prediction.predictedPatternId),
      predictedProbability: ctx.prediction.predictedProbability,
      previousPattern: ctx.prediction.previousPatternId ? patternOf(ctx.prediction.previousPatternId) : null,
    } : null,
    reasoningConclusions: ctx.reasoningConclusions.map((r) => ({ kind: r.kind, statement: rewrite(r.statement) })),
    goals,
    candidates,
  };

  // Long-context bounding: drop bulky free-text first, then trim evidence
  // from the end. Candidates/schema/observation are never dropped silently;
  // any trim is recorded in warnings.
  const maxChars = opts?.maxChars ?? DEFAULT_MAX_CHARS;
  while (JSON.stringify(compactCtx).length > maxChars) {
    if (compactCtx.reasoningConclusions.length > 0) {
      compactCtx.reasoningConclusions = [];
      warnings.push("dropped_reasoning_conclusions_for_length");
    } else if (compactCtx.workingMemory.length > 0) {
      compactCtx.workingMemory = [];
      warnings.push("dropped_working_memory_for_length");
    } else if (compactCtx.evidence.length > 1) {
      const dropped = compactCtx.evidence.pop()!;
      delete evidenceMap[dropped.ref];
      warnings.push(`dropped_evidence:${dropped.ref}_for_length`);
    } else {
      warnings.push("context_exceeds_max_chars_minimal_form");
      break;
    }
  }

  return {
    context: compactCtx,
    refMap: { evidence: evidenceMap, patterns, goals: goalsMap, semantic: semanticMap, observationId: ctx.observation.id },
    warnings,
  };
}

export function serializeCompactContext(compact: CompactCognitiveContext): string {
  return JSON.stringify(compact);
}

export type CompactResolution =
  | { ok: true; proposal: ModelProposal; compactProposal: ModelProposal }
  | { ok: false; reason: string };

/** Parse compact-ref model text, map E# -> original refKeys, then validate strictly. */
export function resolveCompactProposal(
  text: string,
  refMap: CompactRefMap,
  originalCtx: CognitiveContext,
): CompactResolution {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start < 0 || end <= start) return { ok: false, reason: "invalid_json" };
    try {
      parsed = JSON.parse(text.slice(start, end + 1));
    } catch {
      return { ok: false, reason: "invalid_json" };
    }
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return { ok: false, reason: "not_object" };
  const r = parsed as Record<string, unknown>;
  const cited = r.supporting_evidence_ids;
  if (Array.isArray(cited)) {
    for (const id of cited) {
      if (typeof id !== "string") return { ok: false, reason: "bad_supporting_evidence_ids" };
      if (/^P\d+$/.test(id) || /^G\d+$/.test(id) || /^S\d+$/.test(id)) return { ok: false, reason: `wrong_ref_type:${id}` };
      if (!/^E\d+$/.test(id)) return { ok: false, reason: `unknown_compact_ref:${id}` };
      if (!refMap.evidence[id]) return { ok: false, reason: `unknown_compact_ref:${id}` };
    }
    const resolved: Record<string, unknown> = {
      ...r,
      supporting_evidence_ids: cited.map((id) => refMap.evidence[id as string]!.ref),
    };
    const v = validateProposal(resolved, originalCtx);
    if (!v.ok) return { ok: false, reason: v.reason };
    return { ok: true, proposal: v.proposal, compactProposal: r as unknown as ModelProposal };
  }
  // Non-array cited ids: let the strict validator produce the reason.
  const v = validateProposal(r, originalCtx);
  return v.ok ? { ok: true, proposal: v.proposal, compactProposal: r as unknown as ModelProposal } : { ok: false, reason: v.reason };
}
