import { randomUUID } from "node:crypto";

import type { SensoryModality } from "../../core/types.js";

export interface ConceptAssignment {
  conceptId: string | null;
  isNewConcept: boolean;
  distance: number | null;
  threshold: number;
  status: "assigned" | "unassigned";
}

export interface Concept {
  id: string;
  modality: SensoryModality;
  centroid: number[];
  memberPatternIds: string[];
  encounterCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface ConceptFormationOptions {
  similarityThreshold?: number;
  now?: () => number;
}

interface MemberRecord {
  conceptId: string;
  modality: SensoryModality;
  centroid: number[];
  encounters: number;
}

interface InternalConcept {
  id: string;
  modality: SensoryModality;
  centroid: number[];
  memberPatternIds: string[];
  encounterCount: number;
  createdAt: number;
  updatedAt: number;
  sequence: number;
}

export class ConceptFormation {
  private readonly similarityThreshold: number;
  private readonly now: () => number;
  private readonly concepts = new Map<string, InternalConcept>();
  private readonly membership = new Map<string, MemberRecord>();
  private sequenceCounter = 0;
  private closed = false;

  constructor(options: ConceptFormationOptions = {}) {
    this.similarityThreshold = options.similarityThreshold ?? 0.25;
    this.now = options.now ?? Date.now;

    if (
      !Number.isFinite(this.similarityThreshold) ||
      this.similarityThreshold <= 0
    ) {
      throw new Error("Similarity threshold must be finite and positive.");
    }
  }

  process(
    patternId: string,
    modality: SensoryModality,
    centroid: number[],
    encounters: number,
  ): ConceptAssignment {
    if (this.closed) {
      throw new Error("ConceptFormation is closed.");
    }
    if (!patternId || typeof patternId !== "string") {
      throw new Error("Pattern id must be a non-empty string.");
    }
    if (!modality || typeof modality !== "string") {
      throw new Error("Modality must be a non-empty string.");
    }
    if (!Array.isArray(centroid) || centroid.length === 0) {
      throw new Error("Centroid must be a non-empty array.");
    }
    if (centroid.some((value) => !Number.isFinite(value))) {
      throw new Error("Centroid values must be finite numbers.");
    }
    if (!Number.isFinite(encounters) || encounters < 0) {
      throw new Error("Encounters must be a finite non-negative number.");
    }

    const incoming = [...centroid];
    const existing = this.membership.get(patternId);

    if (existing) {
      return this.updateExistingMember(
        patternId,
        existing,
        modality,
        incoming,
        encounters,
      );
    }

    return this.assignNewPattern(patternId, modality, incoming, encounters);
  }

  private updateExistingMember(
    patternId: string,
    existing: MemberRecord,
    modality: SensoryModality,
    centroid: number[],
    encounters: number,
  ): ConceptAssignment {
    if (existing.modality !== modality) {
      throw new Error(
        `Pattern ${patternId} modality mismatch: was ${existing.modality}, got ${modality}.`,
      );
    }
    if (existing.centroid.length !== centroid.length) {
      throw new Error(
        `Pattern ${patternId} dimension mismatch: was ${existing.centroid.length}, got ${centroid.length}.`,
      );
    }

    const concept = this.concepts.get(existing.conceptId);
    if (!concept) {
      throw new Error(`Concept ${existing.conceptId} is missing.`);
    }

    const identical = existing.centroid.every(
      (value, index) => value === centroid[index],
    );

    if (identical) {
      if (existing.encounters !== encounters) {
        existing.encounters = encounters;
        concept.encounterCount = this.sumEncounters(concept);
        concept.updatedAt = this.now();
      }
      return {
        conceptId: concept.id,
        isNewConcept: false,
        distance: this.distance(centroid, concept.centroid),
        threshold: this.similarityThreshold,
        status: "assigned",
      };
    }

    existing.centroid = centroid;
    existing.encounters = encounters;
    concept.centroid = this.meanOfMembers(concept);
    concept.encounterCount = this.sumEncounters(concept);
    concept.updatedAt = this.now();

    return {
      conceptId: concept.id,
      isNewConcept: false,
      distance: this.distance(centroid, concept.centroid),
      threshold: this.similarityThreshold,
      status: "assigned",
    };
  }

  private assignNewPattern(
    patternId: string,
    modality: SensoryModality,
    centroid: number[],
    encounters: number,
  ): ConceptAssignment {
    let nearest: InternalConcept | null = null;
    let nearestDistance = Infinity;

    for (const concept of this.concepts.values()) {
      if (concept.modality !== modality) continue;
      if (concept.centroid.length !== centroid.length) continue;
      const distance = this.distance(centroid, concept.centroid);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearest = concept;
      }
    }

    if (nearest && nearestDistance <= this.similarityThreshold) {
      this.membership.set(patternId, {
        conceptId: nearest.id,
        modality,
        centroid: [...centroid],
        encounters,
      });
      nearest.memberPatternIds.push(patternId);
      nearest.centroid = this.meanOfMembers(nearest);
      nearest.encounterCount = this.sumEncounters(nearest);
      nearest.updatedAt = this.now();

      return {
        conceptId: nearest.id,
        isNewConcept: false,
        distance: nearestDistance,
        threshold: this.similarityThreshold,
        status: "assigned",
      };
    }

    const now = this.now();
    const concept: InternalConcept = {
      id: randomUUID(),
      modality,
      centroid: [...centroid],
      memberPatternIds: [patternId],
      encounterCount: encounters,
      createdAt: now,
      updatedAt: now,
      sequence: ++this.sequenceCounter,
    };
    this.concepts.set(concept.id, concept);
    this.membership.set(patternId, {
      conceptId: concept.id,
      modality,
      centroid: [...centroid],
      encounters,
    });

    return {
      conceptId: concept.id,
      isNewConcept: true,
      distance: nearest ? nearestDistance : null,
      threshold: this.similarityThreshold,
      status: "assigned",
    };
  }

  private meanOfMembers(concept: InternalConcept): number[] {
    const members = concept.memberPatternIds.map((patternId) => {
      const member = this.membership.get(patternId);
      if (!member) {
        throw new Error(`Member pattern ${patternId} is missing.`);
      }
      return member.centroid;
    });
    const first = members[0];
    if (!first) {
      throw new Error(`Concept ${concept.id} has no members.`);
    }
    return first.map((_, index) =>
      members.reduce((sum, centroid) => sum + centroid[index]!, 0) /
      members.length,
    );
  }

  private sumEncounters(concept: InternalConcept): number {
    return concept.memberPatternIds.reduce((sum, patternId) => {
      const member = this.membership.get(patternId);
      return sum + (member ? member.encounters : 0);
    }, 0);
  }

  private distance(a: number[], b: number[]): number {
    const squaredDifferences = a.map(
      (value, index) => (value - b[index]!) ** 2,
    );
    return Math.sqrt(
      squaredDifferences.reduce((sum, value) => sum + value, 0) /
        squaredDifferences.length,
    );
  }

  private snapshot(concept: InternalConcept): Concept {
    return {
      id: concept.id,
      modality: concept.modality,
      centroid: [...concept.centroid],
      memberPatternIds: [...concept.memberPatternIds],
      encounterCount: concept.encounterCount,
      createdAt: concept.createdAt,
      updatedAt: concept.updatedAt,
    };
  }

  getConcept(id: string): Concept | null {
    if (!id || typeof id !== "string") {
      throw new Error("Concept id must be a non-empty string.");
    }
    const concept = this.concepts.get(id);
    return concept ? this.snapshot(concept) : null;
  }

  getAllConcepts(): Concept[] {
    return [...this.concepts.values()]
      .sort((a, b) => a.sequence - b.sequence)
      .map((concept) => this.snapshot(concept));
  }

  getConceptCount(): number {
    return this.concepts.size;
  }

  getConceptForPattern(patternId: string): Concept | null {
    if (!patternId || typeof patternId !== "string") {
      throw new Error("Pattern id must be a non-empty string.");
    }
    const member = this.membership.get(patternId);
    if (!member) return null;
    return this.getConcept(member.conceptId);
  }

  getSimilarityThreshold(): number {
    return this.similarityThreshold;
  }

  // The same RMS centroid distance used for concept assignment, exposed
  // read-only so other cognition modules do not invent a second metric.
  centroidDistance(a: number[], b: number[]): number {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || a.length !== b.length) {
      throw new Error("Centroids must be non-empty arrays of equal length.");
    }
    if (a.some((value) => !Number.isFinite(value)) || b.some((value) => !Number.isFinite(value))) {
      throw new Error("Centroid values must be finite numbers.");
    }
    return this.distance(a, b);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.concepts.clear();
    this.membership.clear();
  }
}
