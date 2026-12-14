import { randomUUID } from "node:crypto";

import type { ConceptFormation } from "../concept-formation/ConceptFormation.js";
import type { PredictionSystem } from "../prediction/PredictionSystem.js";
import type { StoredPattern } from "../../memory/PatternStore.js";
import type { SemanticKnowledge } from "../../memory/SemanticMemory.js";
import type {
  ComparisonConclusionDetails,
  EvidenceBundle,
  EvidenceReference,
  EvidenceStrengthLevel,
  KnowledgeSummary,
  ReasoningConclusion,
  ReasoningOperation,
  ReasoningResult,
  StrengthClaim,
} from "./types.js";

export type { StrengthClaim } from "./types.js";

export interface ReasoningEngineOptions {
  conceptFormation?: ConceptFormation;
  predictionSystem?: PredictionSystem;
  now?: () => number;
}

export interface TraverseOptions {
  subjectId: string;
  predicate?: string;
  maxDepth?: number;
}

export interface CompareOptions {
  knowledgeIdA: string;
  knowledgeIdB: string;
}

export interface SimilarOptions {
  patternId: string;
  threshold?: number;
  maxResults?: number;
}

export interface ContradictionOptions {
  subjectId?: string;
  predicate?: string;
  functionalPredicates?: string[];
}

interface RelationshipEdge {
  from: string;
  predicate: string;
  to: string;
  reference: EvidenceReference;
}

// Deterministic, evidence-bound reasoning over an EvidenceBundle.
// Operations never invent relationships, never treat bundle absence as
// fabricated knowledge, and never present ordinal strength or transition
// frequencies as calibrated probabilities. Conclusions without supporting
// evidence are reported as insufficient/unavailable, not as knowledge.
export class ReasoningEngine {
  private readonly conceptFormation?: ConceptFormation;
  private readonly predictionSystem?: PredictionSystem;
  private readonly now: () => number;

  constructor(options: ReasoningEngineOptions = {}) {
    this.conceptFormation = options.conceptFormation;
    this.predictionSystem = options.predictionSystem;
    this.now = options.now ?? Date.now;
  }

  traverseRelationships(bundle: EvidenceBundle, options: TraverseOptions): ReasoningResult {
    this.requireBundle(bundle);
    if (!options || typeof options.subjectId !== "string" || options.subjectId.length === 0) {
      throw new Error("traverseRelationships requires a non-empty subjectId.");
    }
    const maxDepth = options.maxDepth ?? 2;
    if (!Number.isInteger(maxDepth) || maxDepth < 0 || maxDepth > 10) {
      throw new Error("maxDepth must be an integer between 0 and 10.");
    }
    if (options.predicate !== undefined && (typeof options.predicate !== "string" || options.predicate.length === 0)) {
      throw new Error("predicate must be a non-empty string when supplied.");
    }

    const startedAt = this.now();
    const conclusions: ReasoningConclusion[] = [];
    const limitations: string[] = [];
    const adjacency = this.buildAdjacency(bundle, options.predicate);

    // Equivalent edges (same from/predicate/to) reported by multiple memory
    // systems merge into one conclusion with all supporting references, so
    // one observation represented twice cannot inflate relationship counts.
    const conclusionByEdge = new Map<string, ReasoningConclusion>();
    let mergedDuplicateEdges = 0;

    const visited = new Set<string>([options.subjectId]);
    let frontier: string[] = [options.subjectId];
    for (let depth = 1; depth <= maxDepth; depth++) {
      const next: string[] = [];
      for (const node of frontier) {
        for (const edge of adjacency.get(node) ?? []) {
          const edgeKey = JSON.stringify([edge.from, edge.predicate, edge.to]);
          const existing = conclusionByEdge.get(edgeKey);
          if (existing) {
            existing.evidenceRefs = dedupeRefs([...existing.evidenceRefs, edge.reference]);
            mergedDuplicateEdges++;
          } else {
            const conclusion: ReasoningConclusion = {
              id: randomUUID(),
              kind: "relationship",
              statement: `${edge.from} --${edge.predicate}--> ${edge.to} (depth ${depth})`,
              evidenceRefs: [edge.reference],
              details: { from: edge.from, predicate: edge.predicate, to: edge.to, depth },
            };
            conclusionByEdge.set(edgeKey, conclusion);
            conclusions.push(conclusion);
          }
          if (!visited.has(edge.to)) {
            visited.add(edge.to);
            next.push(edge.to);
          }
        }
      }
      frontier = next;
      if (frontier.length === 0) break;
    }

    if (conclusions.length === 0) {
      limitations.push(`No relationships from ${options.subjectId} were found in the evidence bundle within depth ${maxDepth}.`);
    }
    if (maxDepth === 0) {
      limitations.push("Traversal depth 0 was requested; no relationships were traversed.");
    }

    return this.result(bundle, "traverse_relationships", conclusions, limitations, {
      subjectId: options.subjectId,
      predicate: options.predicate ?? null,
      maxDepth,
      edgesTraversed: conclusions.length,
      duplicateEdgesMerged: mergedDuplicateEdges,
      durationMs: this.now() - startedAt,
    });
  }

  compareEvidence(bundle: EvidenceBundle, options: CompareOptions): ReasoningResult {
    this.requireBundle(bundle);
    if (
      !options ||
      typeof options.knowledgeIdA !== "string" || options.knowledgeIdA.length === 0 ||
      typeof options.knowledgeIdB !== "string" || options.knowledgeIdB.length === 0
    ) {
      throw new Error("compareEvidence requires non-empty string knowledgeIdA and knowledgeIdB.");
    }
    const a = this.findKnowledge(bundle, options.knowledgeIdA);
    const b = this.findKnowledge(bundle, options.knowledgeIdB);

    const sharedSupporting = intersection(a.supportingEpisodeIds, b.supportingEpisodeIds);
    const sharedContradicting = intersection(a.contradictingEpisodeIds, b.contradictingEpisodeIds);
    const details: ComparisonConclusionDetails = {
      knowledgeA: this.knowledgeSummary(a),
      knowledgeB: this.knowledgeSummary(b),
      sameSubject: a.subject === b.subject,
      samePredicate: a.predicate === b.predicate,
      sameObject: a.object === b.object,
      sharedSupportingEpisodeIds: sharedSupporting,
      sharedContradictingEpisodeIds: sharedContradicting,
      supportingOnlyInA: difference(a.supportingEpisodeIds, b.supportingEpisodeIds),
      supportingOnlyInB: difference(b.supportingEpisodeIds, a.supportingEpisodeIds),
      identicalRecordedFields:
        a.subject === b.subject &&
        a.predicate === b.predicate &&
        a.object === b.object &&
        a.status === b.status &&
        a.confidence === b.confidence &&
        a.evidenceCount === b.evidenceCount &&
        JSON.stringify([...a.supportingEpisodeIds].sort()) === JSON.stringify([...b.supportingEpisodeIds].sort()) &&
        JSON.stringify([...a.contradictingEpisodeIds].sort()) === JSON.stringify([...b.contradictingEpisodeIds].sort()),
    };

    const conclusion: ReasoningConclusion = {
      id: randomUUID(),
      kind: "comparison",
      statement:
        `${a.id} vs ${b.id}: subject ${a.subject === b.subject ? "same" : "different"}, ` +
        `predicate ${a.predicate === b.predicate ? "same" : "different"}, ` +
        `object ${a.object === b.object ? "same" : "different"}; ` +
        `${sharedSupporting.length} shared supporting episode(s). Recorded fields are not claimed semantically equivalent.`,
      evidenceRefs: [this.refFor(bundle, "semantic", a.id), this.refFor(bundle, "semantic", b.id)],
      details,
    };

    return this.result(bundle, "compare_evidence", [conclusion], [], {
      knowledgeIdA: a.id,
      knowledgeIdB: b.id,
    });
  }

  findSimilarPatterns(bundle: EvidenceBundle, options: SimilarOptions): ReasoningResult {
    this.requireBundle(bundle);
    if (!options || typeof options.patternId !== "string" || options.patternId.length === 0) {
      throw new Error("findSimilarPatterns requires a non-empty patternId.");
    }
    const maxResults = options.maxResults ?? 10;
    if (!Number.isInteger(maxResults) || maxResults < 1 || maxResults > 100) {
      throw new Error("maxResults must be an integer between 1 and 100.");
    }
    const threshold = options.threshold ?? this.conceptFormation?.getSimilarityThreshold() ?? 0.25;
    if (!Number.isFinite(threshold) || threshold <= 0) {
      throw new Error("threshold must be a finite positive number.");
    }

    const target = bundle.patterns.find((p) => p.id === options.patternId);
    if (!target) {
      throw new Error(`Pattern ${options.patternId} is not present in the evidence bundle.`);
    }

    const limitations: string[] = [];
    if (!this.conceptFormation) {
      limitations.push("No ConceptFormation was supplied; centroid RMS distance was computed locally with the same formula ConceptFormation uses.");
    }

    const scored: { pattern: StoredPattern; distance: number }[] = [];
    for (const candidate of bundle.patterns) {
      if (candidate.id === target.id) continue;
      if (candidate.modality !== target.modality) continue;
      if (candidate.centroid.length !== target.centroid.length) continue;
      let distance: number;
      try {
        distance = this.conceptFormation
          ? this.conceptFormation.centroidDistance(target.centroid, candidate.centroid)
          : rmsDistance(target.centroid, candidate.centroid);
      } catch {
        continue;
      }
      if (distance <= threshold) scored.push({ pattern: candidate, distance });
    }
    scored.sort((x, y) => x.distance - y.distance || x.pattern.id.localeCompare(y.pattern.id));

    const conclusions = scored.slice(0, maxResults).map(({ pattern, distance }) => ({
      id: randomUUID(),
      kind: "similar_pattern" as const,
      statement: `Pattern ${pattern.id} is similar to ${target.id} (RMS distance ${distance} <= threshold ${threshold}, modality ${target.modality}).`,
      evidenceRefs: [this.refFor(bundle, "pattern", pattern.id)],
      details: { patternId: pattern.id, targetPatternId: target.id, distance, threshold, modality: target.modality },
    }));

    if (conclusions.length === 0) {
      limitations.push(`No bundle patterns met the similarity threshold ${threshold} for ${target.id} with matching modality and dimensionality.`);
    }

    return this.result(bundle, "find_similar_patterns", conclusions, limitations, {
      patternId: target.id,
      threshold,
      comparedPatternIds: bundle.patterns.map((p) => p.id),
    });
  }

  identifyContradictions(bundle: EvidenceBundle, options: ContradictionOptions = {}): ReasoningResult {
    this.requireBundle(bundle);
    if (options.subjectId !== undefined && (typeof options.subjectId !== "string" || options.subjectId.length === 0)) {
      throw new Error("subjectId must be a non-empty string when supplied.");
    }
    if (options.predicate !== undefined && (typeof options.predicate !== "string" || options.predicate.length === 0)) {
      throw new Error("predicate must be a non-empty string when supplied.");
    }
    if (
      options.functionalPredicates !== undefined &&
      (!Array.isArray(options.functionalPredicates) ||
        options.functionalPredicates.some((p) => typeof p !== "string" || p.length === 0))
    ) {
      throw new Error("functionalPredicates must be an array of non-empty strings when supplied.");
    }
    const functional = new Set(options.functionalPredicates ?? []);
    const conclusions: ReasoningConclusion[] = [];
    const limitations: string[] = [];

    const scoped = bundle.semanticKnowledge.filter(
      (k) =>
        (options.subjectId === undefined || k.subject === options.subjectId) &&
        (options.predicate === undefined || k.predicate === options.predicate),
    );

    // Rule 1/2: internally disputed or disputed-status knowledge.
    for (const item of scoped) {
      const reasons: string[] = [];
      const overlap = intersection(item.supportingEpisodeIds, item.contradictingEpisodeIds);
      if (overlap.length > 0) reasons.push("same episode recorded as supporting and contradicting");
      if (item.status === "disputed") reasons.push("knowledge status is disputed");
      if (item.contradictingEpisodeIds.length > 0 && item.supportingEpisodeIds.length > 0 && reasons.length === 0) {
        reasons.push("both supporting and contradicting episodes recorded");
      }
      if (reasons.length > 0) {
        conclusions.push({
          id: randomUUID(),
          kind: "disputed_evidence",
          statement: `Disputed evidence for ${item.subject} --${item.predicate}--> ${item.object}: ${reasons.join("; ")}.`,
          evidenceRefs: [this.refFor(bundle, "semantic", item.id)],
          details: {
            knowledgeId: item.id,
            subject: item.subject,
            predicate: item.predicate,
            object: item.object,
            reasons,
            supportingEpisodeIds: [...item.supportingEpisodeIds],
            contradictingEpisodeIds: [...item.contradictingEpisodeIds],
            status: item.status,
          },
        });
      }
    }

    // Rule 3: caller-declared functional predicates with multiple objects.
    // Conservative default: no predicate is assumed functional, because
    // multiple observed successors (e.g. followed_by) represent branching,
    // not contradiction.
    if (functional.size > 0) {
      const groups = new Map<string, SemanticKnowledge[]>();
      for (const item of scoped) {
        if (!functional.has(item.predicate)) continue;
        const key = `${item.subject} ${item.predicate}`;
        const group = groups.get(key) ?? [];
        group.push(item);
        groups.set(key, group);
      }
      for (const group of groups.values()) {
        const objects = [...new Set(group.map((k) => k.object))].sort();
        if (objects.length > 1) {
          conclusions.push({
            id: randomUUID(),
            kind: "contradiction",
            statement: `Contradiction for functional predicate ${group[0]!.predicate} of ${group[0]!.subject}: multiple objects ${objects.join(", ")}.`,
            evidenceRefs: group.map((k) => this.refFor(bundle, "semantic", k.id)),
            details: {
              subject: group[0]!.subject,
              predicate: group[0]!.predicate,
              objects,
              knowledgeIds: group.map((k) => k.id),
            },
          });
        }
      }
    } else {
      limitations.push("No functional predicates were declared; multiple objects for one subject/predicate were not treated as contradictions (branching is possible).");
    }

    if (conclusions.length === 0) {
      limitations.push("No disputed or contradictory evidence was found in the scoped bundle knowledge.");
    }

    return this.result(bundle, "identify_contradictions", conclusions, limitations, {
      subjectId: options.subjectId ?? null,
      predicate: options.predicate ?? null,
      functionalPredicates: [...functional].sort(),
      scopedKnowledgeCount: scoped.length,
    });
  }

  assessEvidenceStrength(bundle: EvidenceBundle, claim: StrengthClaim): ReasoningResult {
    this.requireBundle(bundle);
    if (
      !claim || typeof claim !== "object" ||
      typeof claim.subject !== "string" || claim.subject.length === 0 ||
      typeof claim.predicate !== "string" || claim.predicate.length === 0 ||
      typeof claim.object !== "string" || claim.object.length === 0
    ) {
      throw new Error("assessEvidenceStrength requires a claim with non-empty string subject, predicate, and object.");
    }

    const matching = bundle.semanticKnowledge.filter(
      (k) => k.subject === claim.subject && k.predicate === claim.predicate && k.object === claim.object,
    );
    const supportingIds = new Set<string>();
    const contradictingIds = new Set<string>();
    for (const item of matching) {
      for (const id of item.supportingEpisodeIds) supportingIds.add(id);
      for (const id of item.contradictingEpisodeIds) contradictingIds.add(id);
    }

    let level = strengthLevel(supportingIds.size);
    if (supportingIds.size > 0 && contradictingIds.size >= supportingIds.size) {
      level = downgrade(level);
    }

    const limitations: string[] = [];
    if (matching.length === 0) {
      limitations.push("No semantic knowledge in the bundle matches the claim; strength is insufficient.");
    }
    limitations.push("Strength is an ordinal summary of distinct supporting/contradicting episode counts, not a calibrated probability.");

    const conclusion: ReasoningConclusion = {
      id: randomUUID(),
      kind: "evidence_strength",
      statement:
        matching.length === 0
          ? `Insufficient evidence in bundle for ${claim.subject} --${claim.predicate}--> ${claim.object}.`
          : `Evidence strength for ${claim.subject} --${claim.predicate}--> ${claim.object} is "${level}" ` +
            `(${supportingIds.size} distinct supporting episode(s), ${contradictingIds.size} distinct contradicting episode(s), ${matching.length} knowledge entr${matching.length === 1 ? "y" : "ies"}).`,
      evidenceRefs: matching.map((k) => this.refFor(bundle, "semantic", k.id)),
      details: {
        claim: { ...claim },
        level,
        supportingDistinctEpisodeCount: supportingIds.size,
        contradictingDistinctEpisodeCount: contradictingIds.size,
        supportingEpisodeIds: [...supportingIds].sort(),
        contradictingEpisodeIds: [...contradictingIds].sort(),
        matchingKnowledgeIds: matching.map((k) => k.id),
      },
    };

    const result = this.result(bundle, "assess_evidence_strength", [conclusion], limitations, {
      claim: { ...claim },
      level,
    });
    return result;
  }

  projectSequence(
    bundle: EvidenceBundle,
    context: { previousPatternId: string | null; previousPatternId2?: string | null },
  ): ReasoningResult {
    this.requireBundle(bundle);
    if (!context || (context.previousPatternId !== null && typeof context.previousPatternId !== "string")) {
      throw new Error("projectSequence requires previousPatternId to be a string or null.");
    }
    if (context.previousPatternId2 !== undefined && context.previousPatternId2 !== null && typeof context.previousPatternId2 !== "string") {
      throw new Error("projectSequence requires previousPatternId2 to be a string, null, or undefined.");
    }

    const limitations: string[] = [];
    const refs: EvidenceReference[] = [];
    if (context.previousPatternId && bundle.patterns.some((p) => p.id === context.previousPatternId)) {
      refs.push(this.refFor(bundle, "pattern", context.previousPatternId));
    }

    const unavailable = (message: string): ReasoningResult =>
      this.result(
        bundle,
        "project_sequence",
        [
          {
            id: randomUUID(),
            kind: "prediction_unavailable",
            statement: message,
            evidenceRefs: refs,
            details: { previousPatternId: context.previousPatternId, previousPatternId2: context.previousPatternId2 ?? null },
          },
        ],
        [...limitations, message],
        { predictionAvailable: false },
      );

    if (!this.predictionSystem) {
      return unavailable("Sequence projection unavailable: no PredictionSystem was supplied to the ReasoningEngine.");
    }
    if (!context.previousPatternId) {
      return unavailable("Sequence projection unavailable: no source pattern context was supplied.");
    }
    const sourcePatternId = context.previousPatternId;

    const prediction = this.predictionSystem.predictNext({
      previousPatternId: sourcePatternId,
      previousPatternId2: context.previousPatternId2 ?? null,
    });
    if (!prediction) {
      return unavailable(
        `Sequence projection unavailable: no recorded transitions follow ${sourcePatternId}` +
          (predictionSystemIsSecondOrder(this.predictionSystem) && context.previousPatternId2 ? ` after ${context.previousPatternId2}` : "") +
          ".",
      );
    }

    if (bundle.patterns.some((p) => p.id === prediction.predictedPatternId)) {
      refs.push(this.refFor(bundle, "pattern", prediction.predictedPatternId));
    }

    const conclusion: ReasoningConclusion = {
      id: randomUUID(),
      kind: "prediction",
      statement:
        `Prediction (not an observed fact): learned transitions suggest ${prediction.predictedPatternId} may follow ` +
        `${sourcePatternId} (predicted from ${prediction.totalOccurrences} recorded transition(s); ` +
        `share ${prediction.predictedProbability}). Other recorded successors: ` +
        prediction.candidates
          .filter((c) => c.patternId !== prediction.predictedPatternId)
          .map((c) => `${c.patternId} (${c.occurrences})`)
          .join(", ") || "none",
      evidenceRefs: refs,
      details: {
        previousPatternId: sourcePatternId,
        previousPatternId2: context.previousPatternId2 ?? null,
        predictedPatternId: prediction.predictedPatternId,
        predictedProbability: prediction.predictedProbability,
        totalOccurrences: prediction.totalOccurrences,
        candidates: prediction.candidates,
        contextLength: prediction.contextLength,
        isObservedFact: false,
      },
    };

    return this.result(bundle, "project_sequence", [conclusion], limitations, {
      predictionAvailable: true,
      predictedPatternId: prediction.predictedPatternId,
    });
  }

  private buildAdjacency(bundle: EvidenceBundle, predicateFilter?: string): Map<string, RelationshipEdge[]> {
    const adjacency = new Map<string, RelationshipEdge[]>();
    const add = (edge: RelationshipEdge) => {
      const list = adjacency.get(edge.from) ?? [];
      list.push(edge);
      adjacency.set(edge.from, list);
    };

    for (const item of bundle.semanticKnowledge) {
      if (predicateFilter && item.predicate !== predicateFilter) continue;
      add({
        from: item.subject,
        predicate: item.predicate,
        to: item.object,
        reference: this.refFor(bundle, "semantic", item.id),
      });
    }
    for (const memory of bundle.consolidatedMemories) {
      const to = memory.objectPatternId ?? memory.successorPatternId;
      if (!memory.subjectPatternId || !to) continue;
      const predicate = memory.predicate ?? "pattern_sequence";
      if (predicateFilter && predicate !== predicateFilter) continue;
      add({
        from: memory.subjectPatternId,
        predicate,
        to,
        reference: this.refFor(bundle, "consolidated", memory.id),
      });
    }

    for (const edges of adjacency.values()) {
      edges.sort(
        (a, b) =>
          a.predicate.localeCompare(b.predicate) ||
          a.to.localeCompare(b.to) ||
          a.reference.sourceId.localeCompare(b.reference.sourceId),
      );
    }
    return adjacency;
  }

  private findKnowledge(bundle: EvidenceBundle, id: string): SemanticKnowledge {
    const item = bundle.semanticKnowledge.find((k) => k.id === id);
    if (!item) throw new Error(`Semantic knowledge ${id} is not present in the evidence bundle.`);
    return item;
  }

  private knowledgeSummary(item: SemanticKnowledge): KnowledgeSummary {
    return {
      id: item.id,
      subject: item.subject,
      predicate: item.predicate,
      object: item.object,
      status: item.status,
      confidence: item.confidence,
      evidenceCount: item.evidenceCount,
      supportingEpisodeCount: item.supportingEpisodeIds.length,
      contradictingEpisodeCount: item.contradictingEpisodeIds.length,
    };
  }

  private refFor(bundle: EvidenceBundle, source: EvidenceReference["source"], sourceId: string): EvidenceReference {
    const found = bundle.references.find((r) => r.source === source && r.sourceId === sourceId);
    return found ? { ...found } : { source, sourceId, retrievedAt: bundle.retrievedAt };
  }

  private requireBundle(bundle: EvidenceBundle): void {
    if (!bundle || typeof bundle !== "object") {
      throw new Error("A valid EvidenceBundle is required.");
    }
    if (typeof bundle.retrievalId !== "string" || bundle.retrievalId.length === 0) {
      throw new Error("EvidenceBundle must have a non-empty string retrievalId.");
    }
    if (typeof bundle.retrievedAt !== "number" || !Number.isFinite(bundle.retrievedAt)) {
      throw new Error("EvidenceBundle must have a finite numeric retrievedAt.");
    }
    const arrayFields = [
      "episodes",
      "semanticKnowledge",
      "patterns",
      "concepts",
      "consolidatedMemories",
      "workingMemoryEntries",
      "references",
      "sourceStatus",
      "limitations",
    ] as const;
    for (const field of arrayFields) {
      if (!Array.isArray(bundle[field])) {
        throw new Error(`EvidenceBundle.${field} must be an array.`);
      }
    }
  }

  private result(
    bundle: EvidenceBundle,
    operation: ReasoningOperation,
    conclusions: ReasoningConclusion[],
    limitations: string[],
    metadata: Record<string, unknown>,
  ): ReasoningResult {
    const inputReferences = conclusions.flatMap((c) => c.evidenceRefs);
    return {
      id: randomUUID(),
      operation,
      timestamp: this.now(),
      bundleRetrievalId: bundle.retrievalId,
      inputReferences: dedupeRefs(inputReferences),
      conclusions,
      limitations,
      metadata,
    };
  }
}

function predictionSystemIsSecondOrder(system: PredictionSystem): boolean {
  // predictNext already enforces context length; this only labels messages.
  return (system as unknown as { contextLength?: number }).contextLength === 2;
}

function rmsDistance(a: number[], b: number[]): number {
  const squaredDifferences = a.map((value, index) => (value - b[index]!) ** 2);
  return Math.sqrt(
    squaredDifferences.reduce((sum, value) => sum + value, 0) / squaredDifferences.length,
  );
}

function strengthLevel(distinctSupporting: number): EvidenceStrengthLevel {
  if (distinctSupporting <= 0) return "insufficient";
  if (distinctSupporting === 1) return "weak";
  if (distinctSupporting <= 3) return "moderate";
  return "strong";
}

function downgrade(level: EvidenceStrengthLevel): EvidenceStrengthLevel {
  switch (level) {
    case "strong":
      return "moderate";
    case "moderate":
      return "weak";
    default:
      return "insufficient";
  }
}

function intersection(a: string[], b: string[]): string[] {
  const setB = new Set(b);
  return [...new Set(a.filter((id) => setB.has(id)))].sort();
}

function difference(a: string[], b: string[]): string[] {
  const setB = new Set(b);
  return [...new Set(a.filter((id) => !setB.has(id)))].sort();
}

function dedupeRefs(refs: EvidenceReference[]): EvidenceReference[] {
  const seen = new Set<string>();
  const result: EvidenceReference[] = [];
  for (const ref of refs) {
    const key = `${ref.source}:${ref.sourceId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(ref);
  }
  return result;
}
