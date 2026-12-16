/**
 * Five-scenario shadow-mode integration runner.
 *
 * For each pre-registered scenario (docs/experiments/LLM_COGNITIVE_SCENARIOS.md):
 *  1. Run deterministic Arcon in a temp DB; capture episodes, final marker,
 *     semantic knowledge, goals.
 *  2. Rebuild an evidence bundle + reasoning results for the final
 *     observation and enumerate DecisionSystem candidates.
 *  3. Serialize that real context and propose through (a) the untouched
 *     base model and (b) the pilot adapter, via persistent NDJSON workers.
 *  4. Validate every proposal with the TS shadow-mode validator.
 *
 * Run: npx tsx ml/arcon-slm/experiments/run_shadow_scenarios.ts [--skip-base] [--adapter <path>] [--out <path>]
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { Arcon } from "../../../src/core/Arcon.js";
import type { Observation } from "../../../src/core/types.js";
import type { ReasoningResult } from "../../../src/cognition/reasoning/types.js";
import {
  buildCognitiveContext,
  type CognitiveContext,
} from "../../../src/llm/adapter.js";
import {
  resolveCompactProposal,
  toCompactContext,
} from "../../../src/llm/contextSerializer.js";
import { NdjsonModelTransport } from "../../../src/llm/transport.js";
import { SCENARIOS } from "./scenarios.js";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..", "..");
const argv = process.argv.slice(2);
const skipBase = argv.includes("--skip-base");
const adapterArg = argv.indexOf("--adapter");
const adapterPath = adapterArg >= 0 ? argv[adapterArg + 1] : join(repoRoot, "ml", "arcon-slm", "outputs", "arcon-identity-pilot");
const outArg = argv.indexOf("--out");
const outPath = outArg >= 0 ? argv[outArg + 1] : join(repoRoot, "ml", "arcon-slm", "outputs", "scenario_results.json");
const labelArg = argv.indexOf("--label");
const adaptedLabel = labelArg >= 0 ? argv[labelArg + 1]! : "adapted";

interface ScenarioRun {
  scenario: string;
  episodes: { id: string; patternId: string | null; predicted: string | null; pActual: number | null; pError: number | null; pAvailable: boolean | null }[];
  distinctPatterns: number;
  finalMarker: { candidateType: string | null; score: number | null; evidenceRefs: number };
  markerCount: number;
  semantic: { subject: string; predicate: string; object: string; supporting: number; contradicting: number; confidence: number; status: string }[];
  activeGoalTypes: string[];
  context: CognitiveContext;
  variants: Record<string, unknown>;
}

function deterministicRun(name: string, featuresSeq: number[][]): Omit<ScenarioRun, "variants"> {
  const dir = mkdtempSync(join(tmpdir(), `arcon-shadow-${name}-`));
  const arcon = new Arcon({ databasePath: join(dir, "scenario.db") });
  // Capture the exact DecisionResult the runtime adapter used at the final
  // observation (post-hoc decide() calls see a different bundle moment).
  let runtimeDecision: ReturnType<Arcon["cognitiveRuntime"]["decisionSystem"]["decide"]> | null = null;
  const ds = arcon.cognitiveRuntime.decisionSystem as unknown as Record<string, unknown>;
  const originalDecide = (ds.decide as (...a: unknown[]) => unknown).bind(arcon.cognitiveRuntime.decisionSystem);
  ds.decide = (...args: unknown[]) => {
    const r = originalDecide(...args);
    runtimeDecision = r as typeof runtimeDecision;
    return r;
  };
  arcon.start();
  try {
    const observations: Observation[] = featuresSeq.map((features, i) => ({
      id: `${name}-o${i + 1}`,
      modality: "vision",
      timestamp: 1000 * (i + 1),
      features,
      source: "scenario_probe",
    }));
    for (const obs of observations) arcon.observe(obs);

    const eps = arcon.episodicMemory.getByTimestampRange(0, 1000000);
    const markers = arcon.workingMemory.getByType("cognitive_result");
    const finalMarkerRaw = markers.length ? (markers[markers.length - 1]!.content as Record<string, unknown>) : null;
    const lastEpisode = eps[eps.length - 1]!;
    const lastObs = observations[observations.length - 1]!;

    const bundle = arcon.evidenceRetriever.retrieve({
      currentEpisode: lastEpisode,
      episodeId: lastEpisode.id,
      patternIds: lastEpisode.patternId ? [lastEpisode.patternId] : [],
    });
    const reasoningResults: ReasoningResult[] = [];
    const safe = (fn: () => ReasoningResult) => { try { reasoningResults.push(fn()); } catch { /* isolated */ } };
    for (const k of bundle.semanticKnowledge) {
      safe(() => arcon.reasoningEngine.assessEvidenceStrength(bundle, { subject: k.subject, predicate: k.predicate, object: k.object }));
    }
    safe(() => arcon.reasoningEngine.identifyContradictions(bundle, lastEpisode.patternId ? { subjectId: lastEpisode.patternId } : {}));
    if (lastEpisode.patternId && bundle.patterns.some((p) => p.id === lastEpisode.patternId)) {
      safe(() => arcon.reasoningEngine.findSimilarPatterns(bundle, { patternId: lastEpisode.patternId }));
    }
    const prev1 = eps.length >= 2 ? eps[eps.length - 2]!.patternId : null;
    const prev2 = eps.length >= 3 ? eps[eps.length - 3]!.patternId : null;
    if (prev1) safe(() => arcon.reasoningEngine.projectSequence(bundle, { previousPatternId: prev1, previousPatternId2: prev2 }));
    if (bundle.semanticKnowledge.length >= 2) {
      const byId = [...bundle.semanticKnowledge].sort((a, b) => a.id.localeCompare(b.id));
      safe(() => arcon.reasoningEngine.compareEvidence(bundle, { knowledgeIdA: byId[0]!.id, knowledgeIdB: byId[1]!.id }));
    }

    const decision = runtimeDecision ?? arcon.cognitiveRuntime.decisionSystem.decide({ bundle, reasoningResults });
    const context = buildCognitiveContext({
      observation: lastObs,
      bundle,
      reasoningResults,
      goals: arcon.goals.getActiveGoals(),
      evaluatedCandidates: decision.candidates,
    });

    return {
      scenario: name,
      episodes: eps.map((e) => ({
        id: e.id,
        patternId: e.patternId ?? null,
        predicted: e.prediction?.predictedPatternId ?? null,
        pActual: e.prediction?.probabilityOfActual ?? null,
        pError: e.prediction?.predictionError ?? null,
        pAvailable: e.prediction?.predictionAvailable ?? null,
      })),
      distinctPatterns: new Set(eps.map((e) => e.patternId)).size,
      finalMarker: {
        candidateType: typeof finalMarkerRaw?.candidateType === "string" ? finalMarkerRaw.candidateType : null,
        score: typeof finalMarkerRaw?.score === "number" ? finalMarkerRaw.score : null,
        evidenceRefs: Array.isArray(finalMarkerRaw?.evidenceRefs) ? (finalMarkerRaw.evidenceRefs as unknown[]).length : 0,
      },
      markerCount: markers.length,
      semantic: arcon.semanticMemory.getAll().map((k) => ({
        subject: k.subject, predicate: k.predicate, object: k.object,
        supporting: k.supportingEpisodeIds.length, contradicting: k.contradictingEpisodeIds.length,
        confidence: +k.confidence.toFixed(3), status: k.status,
      })),
      activeGoalTypes: arcon.goals.getActiveGoals().map((g) => g.type),
      context,
    };
  } finally {
    try { arcon.stop(); } catch { /* already stopped */ }
    rmSync(dir, { recursive: true, force: true });
  }
}

async function runVariant(label: string, adapter: string | null, runs: ScenarioRun[]): Promise<void> {
  const transport = new NdjsonModelTransport({
    pythonPath: join(repoRoot, "ml", "arcon-slm", ".venv", "Scripts", "python.exe"),
    scriptPath: join(repoRoot, "ml", "arcon-slm", "inference", "model_worker.py"),
    adapterPath: adapter,
    timeoutMs: 240_000,
    maxNewTokens: 512,
    logger: (m) => console.error(m),
  });
  transport.start();
  try {
    await transport.initialize();
    console.error(`[${label}] worker initialized`);
    for (const run of runs) {
      // v0.3+ protocol: model sees compact refs; TS resolves E# -> original
      // refKeys and validates with the strict validator (fail closed).
      const compact = toCompactContext(run.context);
      const deterministic = run.finalMarker.candidateType as never;
      let rawText: string | null = null;
      let shadow: Record<string, unknown>;
      try {
        const out = await transport.proposeRaw(compact.context);
        rawText = out.text;
        const resolved = resolveCompactProposal(out.text, compact.refMap, run.context);
        if (resolved.ok) {
          shadow = {
            status: "accepted",
            deterministicCandidateType: deterministic,
            proposal: resolved.proposal,
            compactProposal: resolved.compactProposal,
            agreesWithDeterministic: resolved.proposal.proposed_intention === deterministic,
            latencyMs: out.latencyMs,
          };
        } else {
          shadow = {
            status: "rejected",
            deterministicCandidateType: deterministic,
            proposal: null,
            reason: resolved.reason,
            agreesWithDeterministic: null,
            latencyMs: out.latencyMs,
          };
        }
      } catch (err) {
        shadow = {
          status: "transport_error",
          deterministicCandidateType: deterministic,
          proposal: null,
          reason: err instanceof Error ? err.message : String(err),
          agreesWithDeterministic: null,
        };
      }
      run.variants[label] = {
        shadow,
        rawText,
        compactContext: compact.context,
        refMap: compact.refMap,
        warnings: compact.warnings,
        log: [{ status: shadow.status, reason: (shadow.reason as string | undefined) ?? null }],
      };
      console.error(`[${label}] ${run.scenario}: ${shadow.status as string}`);
    }
  } finally {
    await transport.shutdown();
  }
}

async function main() {
  const runs: ScenarioRun[] = SCENARIOS.map((s) => ({ ...deterministicRun(s.name, s.features), variants: {} }));
  for (const r of runs) {
    console.error(`[deterministic] ${r.scenario}: patterns=${r.distinctPatterns} final=${r.finalMarker.candidateType} semantic=${r.semantic.length}`);
  }
  if (!skipBase) await runVariant("base", null, runs);
  await runVariant(adaptedLabel, adapterPath, runs);

  const { writeFileSync } = await import("node:fs");
  writeFileSync(outPath, JSON.stringify({ generatedFrom: "run_shadow_scenarios.ts", adapterPath, runs }, null, 2));
  console.error(`wrote ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
