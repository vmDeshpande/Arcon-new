/**
 * Deterministic probe for the five fixed cognitive scenarios (no model involved).

Run: npx tsx ml/arcon-slm/experiments/scenario_probe.ts
Uses a fresh temp database per scenario and prints episodes, prediction
fields, decision markers, semantic knowledge and goals actually produced
by the deterministic pipeline. Output is used to pre-register expected
outcomes in docs/experiments/LLM_COGNITIVE_SCENARIOS.md *before* any model
is evaluated on these scenarios.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Arcon } from "../../../src/core/Arcon.js";
import type { Observation } from "../../../src/core/types.js";
import { SCENARIOS } from "./scenarios.js";

const SCENARIO_SEQS = new Map(SCENARIOS.map((s) => [s.name, s.features]));

function run(name: string, seq: number[][]) {
  const dir = mkdtempSync(join(tmpdir(), `arcon-probe-${name}-`));
  const arcon = new Arcon({ databasePath: join(dir, "probe.db") });
  arcon.start();
  try {
    seq.forEach((features, i) => {
      const obs: Observation = { id: `${name}-o${i + 1}`, modality: "vision", timestamp: 1000 * (i + 1), features, source: "scenario_probe" };
      arcon.observe(obs);
    });
    const eps = arcon.episodicMemory.getByTimestampRange(0, 100000);
    const markers = arcon.workingMemory.getByType("cognitive_result").map((m) => {
      const c = m.content as Record<string, unknown>;
      return { candidateType: c.candidateType, score: c.score, evidenceRefs: (c.evidenceRefs as unknown[] | undefined)?.length };
    });
    const semantic = arcon.semanticMemory.getAll().map((k) => ({
      subject: k.subject, predicate: k.predicate, object: k.object,
      supporting: k.supportingEpisodeIds.length, contradicting: k.contradictingEpisodeIds.length,
      confidence: +k.confidence.toFixed(3), status: k.status,
    }));
    const goals = arcon.goals.getActiveGoals().map((g) => ({ id: g.id, type: g.type, status: g.status, progress: g.progress }));
    console.log(JSON.stringify({
      scenario: name,
      episodes: eps.map((e) => ({
        id: e.id, patternId: e.patternId,
        predicted: e.prediction?.predictedPatternId ?? null,
        pActual: e.prediction?.probabilityOfActual ?? null,
        pError: e.prediction?.predictionError ?? null,
        pAvailable: e.prediction?.predictionAvailable ?? null,
        novelty: +((e.attention as { novelty?: number } | undefined)?.novelty ?? -1).toFixed?.(3) ?? null,
      })),
      distinctPatterns: [...new Set(eps.map((e) => e.patternId))],
      markers,
      semantic,
      activeGoals: goals,
    }, null, 1));
  } finally {
    try { arcon.stop(); } catch { /* already stopped */ }
    rmSync(dir, { recursive: true, force: true });
  }
}

for (const [name, seq] of SCENARIO_SEQS) run(name, seq);
