# Arcon Language Architecture

M15-A — Language architecture and data contracts.

This document describes Arcon's language subsystem: its purpose, its
relationship with the Cognition Engine, the data contracts it defines,
and what remains for later milestones.

## 1. Purpose

Arcon's language subsystem represents linguistic observations, lexical
relationships, and grounding evidence. It is a data-and-contracts layer
that lets Arcon observe language, associate words with existing concepts
and episodes, and evaluate language-related behavior — without assuming
any particular tokenizer, model, or training pipeline.

The language subsystem may represent linguistic observations, lexical
relationships, and grounding evidence, but it must never become an
independent authority over the concepts, memories, decisions, or goals
maintained by the Cognition Engine.

## 2. Relationship with the Cognition Engine

The Cognition Engine remains the cognitive authority: it owns evidence
validation, reasoning control, uncertainty, goals, decisions, and
learning governance (see `../ARCON_CORE_PRINCIPLE_v2.md`, principle 5 and
the authority boundary).

The language subsystem:

- References existing cognitive identifiers (observation IDs, concept
  IDs, episode IDs, evidence references) rather than duplicating
  authoritative facts.
- Never mutates episodic memory, semantic memory, goals, or decisions.
- Never becomes an alternative source of truth for facts already
  maintained by the Cognition Engine.

Language is a subsystem, not the cognitive authority.

## 3. Language observation representation

`LanguageObservation` (`src/language/types.ts`) represents a
language-related observation with its original provenance. It correlates
to an existing `Observation` (`src/core/types.ts`) through
`originalObservationId` rather than duplicating the observation or its
lifecycle.

Fields:

- `id` — stable identity.
- `modality` — `"audio" | "vision" | "other"`, supporting the text/audio
  modality distinction identified in the roadmap.
- `timestamp` — when the observation was received.
- `source` — provenance of the input.
- `originalObservationId` — correlation to the authoritative
  `Observation`, or `null`.
- `languageContent` — extracted language content, where available.

M15-A defines the contract only; it does not introduce new input
processing and does not modify `Arcon.observe()`.

## 4. Token and segment contracts

### Token record (`TokenRecord`)

A token-like unit produced by a future tokenizer. Associates the token
with its source observation, textual span/source position, sequence
position, and tokenization provenance. No tokenizer is implemented and
no dependency on a specific tokenizer or model vocabulary is introduced.

### Segment record (`SegmentRecord`)

A linguistic segment consisting of one or more token-like units.
Preserves source observation references and the relationship between
segments and their constituent tokens. Supports future segmentation
strategies without implementing them now.

## 5. Lexical representation

`LexicalEntry` represents an acquired linguistic expression:

- Stable `id`.
- `surfaceForm`.
- `lemma` / `partOfSpeech`, both nullable — unknown linguistic attributes
  remain representable; not every encountered word has a known lemma,
  part of speech, or grounded meaning.
- `firstObservedAt` and `encounterCount`.
- `grounding` — a `GroundingConfidence` (see §8).
- `evidenceRefs` — provenance references.
- `receptive` / `expressive` — vocabulary status where required by the
  roadmap.

A lexical entry records information about a word or expression. It does
not independently recreate the complete semantic representation of a
concept. Lexical knowledge is kept separate from semantic memory
(§13).

## 6. Word-to-concept associations

`WordConceptAssociation` records an explicit association between a
lexical entry and an existing Arcon concept:

- `lexicalEntryId` and `conceptId` (an existing concept identifier).
- `evidenceRefs` and `timestamp`.
- Optional `grounding`.

It does not create or duplicate semantic concepts. Semantic Memory
remains responsible for the underlying concepts and authoritative
knowledge.

## 7. Word-to-episode associations

`WordEpisodeAssociation` records an association between a lexical entry
and an existing episodic memory record:

- `lexicalEntryId` and `episodeId`.
- `source` (an `EvidenceReference`) and `timestamp`.
- `associationContext` where available.

The association remains traceable to the experience from which it
originated.

## 8. Co-occurrence evidence

`CoOccurrenceEvidence` records that linguistic units occurred together
within an identifiable context or bounded window:

- `unitIds` — canonically sorted and de-duplicated, so the
  representation is deterministic and order-independent for
  order-independent collections.
- `windowSize` — explicit, bounded window information.
- `count` — occurrence count.
- `sourceObservationId` / `sourceEpisodeId` — provenance.

It supports future statistical association and segmentation work without
implementing those algorithms. Trivial self-association (a single unit)
is rejected as not meaningful.

## 9. Grounding confidence and uncertainty

`GroundingConfidence` is a discriminated union:

- `{ kind: "unknown" }` — grounding state is unknown.
- `{ kind: "known", value: number }` — a known value in `[0, 1]`.

Requirements:

- Unknown is distinguishable from a known value of zero.
- The value is ordinal, not a calibrated probability.
- Grounding confidence is kept separate from neural token probabilities;
  a token probability is never implicitly substituted for grounding
  confidence.
- Invalid values are rejected by runtime validation rather than
  silently clamped or rewritten.

## 10. Language learning event representation

`LanguageLearningEvent` represents a future language acquisition event:

- `id`, `sourceObservationId`, `timestamp`.
- `lexicalEntryIds` and optional `associationChanges`.
- `evidenceRefs` and `provenance`.

This is a data contract only. No learning or mutation of memory systems
is implemented.

## 11. Evaluation examples

`EvaluationExample` represents a reproducible example for evaluating
future language-related behavior:

- Stable `id`, `input`, optional `referenceOutput`, `category`.
- `expectedGroundingRefs` where applicable.
- `provenance` / benchmark metadata.

It is not automatically populated from user conversations, and no
automatic dataset collection is introduced.

## 12. Provenance requirements

Language-related records preserve the evidence needed to understand
where an association or observation originated:

- Source observation ID.
- Evidence references.
- Episode IDs.
- Timestamps.
- Source modality.
- Association provenance.

Never create fabricated provenance. Validators reject missing or
malformed provenance rather than inventing values.

## 13. Lexical versus semantic knowledge separation

A lexical entry represents information about a word or expression — for
example, that the expression `"apple"` has been encountered and is
associated with an existing concept. The lexical entry must not
independently recreate the complete semantic representation of that
concept. Semantic Memory remains responsible for the underlying concepts
and authoritative knowledge. Associations link lexical records to
concepts and episodes through explicit references only.

## 14. What M15-A implements

M15-A establishes the data architecture for language representation,
lexical acquisition, grounding, and language-related evidence. It
implements:

- Typed data contracts in `src/language/types.ts` covering language
  observations, token records, segment records, lexical entries,
  word-concept associations, word-episode associations, co-occurrence
  evidence, grounding confidence, language learning events, and
  evaluation examples.
- Runtime contract validators in `src/language/contracts.ts` that reject
  malformed input without mutating caller objects or fabricating values.
- Tests in `tests/LanguageContracts.test.ts`.

M15-A is a definitions-and-contracts milestone. It does not implement:

- Tokenizers, audio transcription, or text segmentation algorithms.
- Language-model training, fine-tuning, or downloads.
- Language data collection or persistent lexical storage.
- Automatic vocabulary learning or word-to-concept learning algorithms.
- Semantic Memory or Episodic Memory mutations.
- Goal creation or changes to `Arcon.observe()`.
- Tool execution or changes to the M17 production bridge or model
  selection.

These belong to M15-B, M15-C, M15-D, M16, and the LLM workstream.

## 15. What remains for later milestones

- M15-B: language data collection and provenance (consent-aware local
  pipeline, dataset manifest, preprocessing).
- M15-C: tokenization and segmentation interfaces (tokenizer/chat
  template contract, reproducible tokenization tests).
- M15-D: grounded lexical learning (co-occurrence tracking, statistical
  segmentation, cross-situational word-to-referent learning).
- M16: cognitive runtime integration for language proposals.
- LLM workstream: model selection, adapter evaluation, benchmarking.

## Data-flow diagram (conceptual)

```mermaid
flowchart LR
    input[(Raw input)] --> obs[LanguageObservation]
    obs --> tok[TokenRecord]
    tok --> seg[SegmentRecord]
    seg --> lex[LexicalEntry]
    lex --> wca[WordConceptAssociation]
    lex --> wea[WordEpisodeAssociation]
    lex --> coe[CoOccurrenceEvidence]
    wca -.-> concept[(Existing Concept<br/>Semantic Memory)]
    wea -.-> episode[(Existing Episode<br/>Episodic Memory)]
    coe --> event[LanguageLearningEvent]
    event --> eval[EvaluationExample]
    grounding[GroundingConfidence] -.-> lex
    grounding -.-> wca
    style concept fill:#e1f5e1,stroke:#333
    style episode fill:#e1f5e1,stroke:#333
    style lex fill:#fff4e1,stroke:#333
```

The shaded `Concept` and `Episode` nodes are authoritative cognitive
stores owned by the Cognition Engine; the language subsystem only
references them by ID.

## 16. M15-B — Language data collection and provenance

M15-B establishes a governed, reproducible, privacy-conscious language
data collection and preparation foundation. It builds on the M15-A
contracts (`src/language/types.ts`) and adds data-governance types and
a pure, deterministic pipeline in:

- `src/language/dataGovernance.ts` — types for data sources, consent
  records, provenance, transformation history, prepared records, split
  configuration and manifest, dataset manifest, preprocessing manifest,
  privacy filter rules, ingestion results, and deletion records.
- `src/language/dataPipeline.ts` — pure functions for authorization,
  ingestion, deduplication, privacy filtering, deletion propagation,
  deterministic splitting, preprocessing manifest generation, and
  manifest validation.
- `tests/LanguageDataPipeline.test.ts` — focused tests covering
  authorization, provenance, ingestion, deduplication, privacy,
  splitting, preprocessing, and end-to-end pipeline behavior.

### 16.1 Authorized data sources

Every collected source is represented by a `DataSource` with a required
`ConsentRecord`. Consent statuses are `granted`, `revoked`, `pending`,
and `denied`. A source is authorized only when consent is `granted`,
not expired, and grants at least one purpose. `denied`, `revoked`,
`pending`, and expired consent all result in a quarantined (rejected)
source. Sources with missing or ambiguous authorization are rejected.

No conversation is automatically included in a dataset. There is no
background conversation collector and no automatic collection through
application startup. Ingestion requires an explicit `DataSource`.

### 16.2 Consent lifecycle

- **Granted**: source may be ingested for the authorized purposes.
- **Revoked**: source is quarantined; a `DeletionRecord` can propagate
  the deletion to derived records.
- **Pending**: source is rejected until consent is granted.
- **Denied**: source is rejected.
- **Expired**: a `granted` consent with a past `expiresAt` is treated as
  unauthorized.

Consent is tied to a specific source and permitted purpose. Data must
not be reused for a different purpose without appropriate authorization.

### 16.3 Provenance model

Every `PreparedRecord` carries a `SourceProvenance` with:

- Source ID, type, URI, and content hash (SHA-256 of raw content).
- License and consent reference.
- Collection timestamp and original source reference.

A `TransformationRecord` is appended for every pipeline step
(`ingest`, `deduplicate`, `privacy_filter`, `split`, `preprocess`),
recording input/output hashes, record counts, pipeline version, and
configuration. Source provenance is never overwritten during
transformations. Immutable source records and explicitly versioned
derived datasets are preferred.

### 16.4 Ingestion and validation

`ingestSource` validates source authorization, computes the content
hash, normalizes whitespace, and produces a `PreparedRecord`. Malformed
or unauthorized sources are rejected with a descriptive reason. Original
input is not mutated.

### 16.5 Deduplication

`deduplicate` performs exact duplicate detection using SHA-256 content
hashing on normalized content. It is deterministic and order-independent
(records are sorted by recordId before processing). The original source
record is preserved; duplicates are excluded with reason
`excluded_duplicate` or `excluded_conflict` when provenance or
authorization conflicts. Conflicting provenance is never silently
merged.

### 16.6 Privacy filtering and deletion

`applyPrivacyFilter` applies configurable `PrivacyFilterRule` entries
(regex pattern + action: `none`, `redact`, or `exclude`). Each record
receives a `PrivacyOutcome` with action, review status, exclusion
reason, and a redaction summary that never contains the sensitive
content itself. Automated privacy detection has documented limitations;
a regex-based filter does not guarantee complete PII removal.

`propagateDeletion` removes records matching a `DeletionRecord` and
ensures deleted records do not reappear in subsequent pipeline runs.

### 16.7 Dataset splitting

`splitDataset` produces reproducible train/validation/test assignments
using a recorded seed and hash-based deterministic sorting. When
`groupBySource` is enabled, all records from the same source are
assigned to the same split to prevent leakage. `protectTestRecords`
marks test records as protected so they are never reassigned to
training. Leakage checks verify no record or group spans multiple
splits and that protected test records remain in test.

If a dataset contains too little data for a valid split, the split
ratios must sum to 1.0; the pipeline reports the limitation rather than
inventing examples.

### 16.8 Reproducible preprocessing

`buildPreprocessingManifest` and `validateDatasetManifest` generate and
verify reproducible preprocessing manifests. Every manifest records:

- Input dataset ID and source hashes.
- Pipeline version and configuration.
- Deduplication policy and privacy configuration.
- Split configuration.
- Output dataset ID and hash.
- Record counts (input, output, rejected, excluded).
- Transformation history.

Equivalent inputs and configuration produce reproducible outputs. There
are no hidden environmental dependencies or uncontrolled randomness.

### 16.9 Boundaries between milestones

M15-B does not implement:

- Tokenization or segmentation algorithms (M15-C).
- Lexical learning or word-to-concept learning (M15-D).
- Language-model training, fine-tuning, or model selection (LLM-1+).
- Automatic memory mutation, goal creation, or decision changes.
- Automatic capture of user conversations.
- Changes to M14c, M17, or the Core Principle.

Previous experimental datasets under `ml/arcon-slm/datasets/` (v0.2,
v0.3, v0.4, v0.4.1) remain unchanged. M15-B documents which existing
assets are pilot experiment artifacts and which are governed under the
new pipeline.

