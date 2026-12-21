// M15-A — Language architecture and data contracts.
//
// Foundational typed data structures for Arcon's language subsystem.
// Plain TypeScript data structures: serializable, model-independent,
// tokenizer-independent, and free of Python inference infrastructure.
//
// Architectural rule (see ../docs/architecture/LANGUAGE_ARCHITECTURE.md):
//   Language records reference existing cognitive identifiers
//   (observations, concepts, episodes, evidence) but never duplicate
//   authoritative semantic facts or become an independent source of truth.

import type { SensoryModality, Observation } from "../core/types.js";
import type { EvidenceReference } from "../cognition/reasoning/types.js";

// ---------------------------------------------------------------------------
// Grounding confidence
//
// Explicit representation of grounding quality. Distinct from a neural
// token probability. A bounded 0-1 ordinal assessment, not a calibrated
// probability. Unknown is distinguishable from a known value of zero.
// ---------------------------------------------------------------------------

export type GroundingConfidence =
  | { readonly kind: "unknown" }
  | { readonly kind: "known"; readonly value: number };

// ---------------------------------------------------------------------------
// Language observation
//
// Represents a language-related observation with its original provenance.
// Correlates to an existing Observation rather than duplicating it. The
// existing Observation lifecycle is not introduced or modified here.
// ---------------------------------------------------------------------------

export interface LanguageObservation {
  readonly id: string;
  readonly modality: SensoryModality;
  readonly timestamp: number;
  readonly source: string;

  // Correlation to the underlying authoritative Observation, when one exists.
  readonly originalObservationId: string | null;

  // Language content extracted from the input, where available.
  readonly languageContent: string | null;
}

// ---------------------------------------------------------------------------
// Token record
//
// A token-like unit produced by a future tokenizer. Associates the token
// with its source observation, source position/span, sequence position,
// and tokenization provenance. Tokenization itself is not implemented here.
// ---------------------------------------------------------------------------

export interface TokenRecord {
  readonly id: string;
  readonly sourceObservationId: string;
  readonly sequencePosition: number;
  readonly text: string;
  readonly span: { readonly start: number; readonly end: number } | null;
  readonly tokenizationProvenance: {
    readonly method: string | null;
    readonly sourceVocabulary: string | null;
  } | null;
}

// ---------------------------------------------------------------------------
// Segment record
//
// A linguistic segment consisting of one or more token-like units. The
// relationship between segments and their constituent tokens is preserved.
// Segmentation strategies are not implemented here.
// ---------------------------------------------------------------------------

export interface SegmentRecord {
  readonly id: string;
  readonly sourceObservationId: string;
  readonly tokenIds: readonly string[];
  readonly span: { readonly start: number; readonly end: number } | null;
}

// ---------------------------------------------------------------------------
// Lexical entry
//
// An acquired linguistic expression. Unknown linguistic attributes
// (lemma, part of speech, grounding) remain representable; they are not
// assumed to exist. This entry does not recreate semantic concepts.
// ---------------------------------------------------------------------------

export interface LexicalEntry {
  readonly id: string;
  readonly surfaceForm: string;
  readonly lemma: string | null;
  readonly partOfSpeech: string | null;
  readonly firstObservedAt: number;
  readonly encounterCount: number;
  readonly grounding: GroundingConfidence;
  readonly evidenceRefs: readonly EvidenceReference[];
  readonly receptive: boolean;
  readonly expressive: boolean;
}

// ---------------------------------------------------------------------------
// Word-concept association
//
// Explicit association between a lexical entry and an existing Arcon
// concept. Does not create or duplicate semantic concepts.
// ---------------------------------------------------------------------------

export interface WordConceptAssociation {
  readonly id: string;
  readonly lexicalEntryId: string;
  readonly conceptId: string;
  readonly evidenceRefs: readonly EvidenceReference[];
  readonly timestamp: number;
  readonly grounding: GroundingConfidence | null;
}

// ---------------------------------------------------------------------------
// Word-episode association
//
// Association between a lexical entry and an existing episodic memory
// record. Traceable to the experience from which it originated.
// ---------------------------------------------------------------------------

export interface WordEpisodeAssociation {
  readonly id: string;
  readonly lexicalEntryId: string;
  readonly episodeId: string;
  readonly source: EvidenceReference;
  readonly timestamp: number;
  readonly associationContext: string | null;
}

// ---------------------------------------------------------------------------
// Co-occurrence evidence
//
// Evidence that linguistic units occurred together within an identifiable
// context or bounded window. Deterministic and order-independent where
// collections are order-independent. No implementation of statistical
// learning algorithms.
// ---------------------------------------------------------------------------

export interface CoOccurrenceEvidence {
  readonly id: string;
  // Unit identifiers (token or lexical entry ids). Canonically sorted and
  // de-duplicated so the representation is deterministic and
  // order-independent for order-independent collections.
  readonly unitIds: readonly string[];
  readonly windowSize: number;
  readonly count: number;
  readonly sourceObservationId: string | null;
  readonly sourceEpisodeId: string | null;
}

// ---------------------------------------------------------------------------
// Language learning event
//
// A future language acquisition event. Data contract only; no learning or
// mutation of memory systems is implemented here.
// ---------------------------------------------------------------------------

export interface LanguageLearningEvent {
  readonly id: string;
  readonly sourceObservationId: string;
  readonly timestamp: number;
  readonly lexicalEntryIds: readonly string[];
  readonly associationChanges: {
    readonly added: readonly string[];
    readonly removed: readonly string[];
  } | null;
  readonly evidenceRefs: readonly EvidenceReference[];
  readonly provenance: string;
}

// ---------------------------------------------------------------------------
// Evaluation example
//
// A reproducible example for evaluating future language-related behavior.
// Not automatically populated from user conversations.
// ---------------------------------------------------------------------------

export interface EvaluationExample {
  readonly id: string;
  readonly input: string;
  readonly referenceOutput: string | null;
  readonly category: string;
  readonly expectedGroundingRefs: readonly EvidenceReference[];
  readonly provenance: string | null;
}

// ---------------------------------------------------------------------------
// Union of every contract record type. Useful for generic validation
// entry points and serialization helpers.
// ---------------------------------------------------------------------------

export type LanguageContractRecord =
  | LanguageObservation
  | TokenRecord
  | SegmentRecord
  | LexicalEntry
  | WordConceptAssociation
  | WordEpisodeAssociation
  | CoOccurrenceEvidence
  | LanguageLearningEvent
  | EvaluationExample;

export interface ObservationLike {
  readonly id: string;
  readonly modality: SensoryModality;
  readonly timestamp: number;
  readonly source: string;
}
