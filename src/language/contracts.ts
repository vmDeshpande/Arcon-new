// M15-A — Runtime contract validation for language contracts.
//
// Protects boundaries where language records are created, loaded, or
// exchanged. Returns descriptive validation failures; never mutates
// caller-supplied objects; never fabricates missing values.
//
// Uses a discriminated validation result rather than throwing, so callers
// can decide how to handle invalid input at their own boundary.

import type {
  GroundingConfidence,
  LanguageObservation,
  TokenRecord,
  SegmentRecord,
  LexicalEntry,
  WordConceptAssociation,
  WordEpisodeAssociation,
  CoOccurrenceEvidence,
  LanguageLearningEvent,
  EvaluationExample,
} from "./types.js";

export type {
  GroundingConfidence,
  LanguageObservation,
  TokenRecord,
  SegmentRecord,
  LexicalEntry,
  WordConceptAssociation,
  WordEpisodeAssociation,
  CoOccurrenceEvidence,
  LanguageLearningEvent,
  EvaluationExample,
} from "./types.js";

export interface ValidationSuccess<T> {
  readonly ok: true;
  readonly value: T;
}

export interface ValidationFailure {
  readonly ok: false;
  readonly errors: readonly string[];
}

export type ValidationResult<T> = ValidationSuccess<T> | ValidationFailure;

function failure(errors: string[]): ValidationFailure {
  return { ok: false, errors };
}

function success<T>(value: T): ValidationSuccess<T> {
  return { ok: true, value };
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isNonEmptyString(value: unknown): value is string {
  return isString(value) && value.length > 0;
}

function requireNonEmptyString(
  value: unknown,
  field: string,
): string[] {
  if (!isNonEmptyString(value)) {
    return [`${field} must be a non-empty string; received ${String(value)}.`];
  }
  return [];
}

function requireValidId(value: unknown, field: string): string[] {
  return requireNonEmptyString(value, field);
}

function requireFiniteTimestamp(value: unknown, field: string): string[] {
  if (!isFiniteNumber(value) || value < 0) {
    return [
      `${field} must be a finite non-negative timestamp; received ${String(
        value,
      )}.`,
    ];
  }
  return [];
}

function requireNonNegativeInteger(
  value: unknown,
  field: string,
): string[] {
  if (
    !isFiniteNumber(value) ||
    !Number.isInteger(value) ||
    value < 0
  ) {
    return [
      `${field} must be a non-negative integer; received ${String(value)}.`,
    ];
  }
  return [];
}

function requireInRange(
  value: unknown,
  min: number,
  max: number,
  field: string,
): string[] {
  if (!isFiniteNumber(value) || value < min || value > max) {
    return [
      `${field} must be a finite number in [${min}, ${max}]; received ${String(
        value,
      )}.`,
    ];
  }
  return [];
}

function requirePlainObject(
  value: unknown,
  field: string,
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireArrayOfStrings(
  value: unknown,
  field: string,
): value is readonly string[] {
  return (
    Array.isArray(value) &&
    value.every((item): item is string => isNonEmptyString(item))
  );
}

function validateEvidenceReferences(
  refs: unknown,
  field: string,
): string[] {
  if (!Array.isArray(refs)) {
    return [`${field} must be an array; received ${String(refs)}.`];
  }
  const errors: string[] = [];
  for (let i = 0; i < refs.length; i += 1) {
    const ref = refs[i];
    if (!requirePlainObject(ref, `${field}[${i}]`)) {
      errors.push(
        `${field}[${i}] must be an object; received ${String(ref)}.`,
      );
      continue;
    }
    if (!isNonEmptyString(ref.source)) {
      errors.push(
        `${field}[${i}].source must be a non-empty string; received ${String(
          ref.source,
        )}.`,
      );
    }
    if (!isNonEmptyString(ref.sourceId)) {
      errors.push(
        `${field}[${i}].sourceId must be a non-empty string; received ${String(
          ref.sourceId,
        )}.`,
      );
    }
    if (!isFiniteNumber(ref.retrievedAt) || ref.retrievedAt < 0) {
      errors.push(
        `${field}[${i}].retrievedAt must be a finite non-negative number; received ${String(
          ref.retrievedAt,
        )}.`,
      );
    }
  }
  return errors;
}

function validateGroundingConfidence(
  value: unknown,
  field: string,
): string[] {
  if (!requirePlainObject(value, field)) {
    return [
      `${field} must be an object; received ${String(value)}.`,
    ];
  }
  const kind = value.kind;
  if (kind === "unknown") {
    return [];
  }
  if (kind === "known") {
    const val = value.value;
    if (!isFiniteNumber(val) || val < 0 || val > 1) {
      return [
        `${field}.value must be a finite number in [0, 1] when kind is "known"; received ${String(
          val,
        )}.`,
      ];
    }
    return [];
  }
  return [
    `${field}.kind must be "unknown" or "known"; received ${String(kind)}.`,
  ];
}

// ---------------------------------------------------------------------------
// Per-type validators
// ---------------------------------------------------------------------------

export function validateLanguageObservation(
  value: unknown,
): ValidationResult<LanguageObservation> {
  const errors: string[] = [];

  if (!requirePlainObject(value, "LanguageObservation")) {
    return failure([
      `LanguageObservation must be an object; received ${String(value)}.`,
    ]);
  }

  errors.push(...requireValidId(value.id, "id"));
  errors.push(...requireFiniteTimestamp(value.timestamp, "timestamp"));
  errors.push(...requireNonEmptyString(value.source, "source"));

  if (
    value.modality !== "audio" &&
    value.modality !== "vision" &&
    value.modality !== "other"
  ) {
    errors.push(
      `modality must be "audio", "vision", or "other"; received ${String(
        value.modality,
      )}.`,
    );
  }

  if (value.originalObservationId !== null && value.originalObservationId !== undefined) {
    errors.push(
      ...requireValidId(value.originalObservationId, "originalObservationId"),
    );
  }

  if (
    value.languageContent !== null &&
    value.languageContent !== undefined &&
    !isString(value.languageContent)
  ) {
    errors.push(
      `languageContent must be a string or null; received ${String(
        value.languageContent,
      )}.`,
    );
  }

  if (errors.length > 0) {
    return failure(errors);
  }
  return success(value as unknown as LanguageObservation);
}

export function validateTokenRecord(value: unknown): ValidationResult<TokenRecord> {
  const errors: string[] = [];

  if (!requirePlainObject(value, "TokenRecord")) {
    return failure([
      `TokenRecord must be an object; received ${String(value)}.`,
    ]);
  }

  errors.push(...requireValidId(value.id, "id"));
  errors.push(...requireValidId(value.sourceObservationId, "sourceObservationId"));
  errors.push(...requireNonNegativeInteger(value.sequencePosition, "sequencePosition"));
  errors.push(...requireNonEmptyString(value.text, "text"));

  if (
    value.span !== null && value.span !== undefined &&
    !requirePlainObject(value.span, "span")
  ) {
    errors.push(`span must be an object or null; received ${String(value.span)}.`);
  } else if (value.span) {
    errors.push(
      ...requireNonNegativeInteger(value.span.start, "span.start"),
    );
    errors.push(
      ...requireNonNegativeInteger(value.span.end, "span.end"),
    );
  }

  if (
    value.tokenizationProvenance !== null &&
    value.tokenizationProvenance !== undefined &&
    !requirePlainObject(value.tokenizationProvenance, "tokenizationProvenance")
  ) {
    errors.push(
      `tokenizationProvenance must be an object or null; received ${String(
        value.tokenizationProvenance,
      )}.`,
    );
  }

  if (errors.length > 0) {
    return failure(errors);
  }
  return success(value as unknown as TokenRecord);
}

export function validateSegmentRecord(
  value: unknown,
): ValidationResult<SegmentRecord> {
  const errors: string[] = [];

  if (!requirePlainObject(value, "SegmentRecord")) {
    return failure([
      `SegmentRecord must be an object; received ${String(value)}.`,
    ]);
  }

  errors.push(...requireValidId(value.id, "id"));
  errors.push(...requireValidId(value.sourceObservationId, "sourceObservationId"));

  if (!requireArrayOfStrings(value.tokenIds, "tokenIds")) {
    errors.push(
      `tokenIds must be an array of non-empty strings; received ${String(
        value.tokenIds,
      )}.`,
    );
  }

  if (
    value.span !== null && value.span !== undefined &&
    !requirePlainObject(value.span, "span")
  ) {
    errors.push(`span must be an object or null; received ${String(value.span)}.`);
  } else if (value.span) {
    errors.push(
      ...requireNonNegativeInteger(value.span.start, "span.start"),
    );
    errors.push(
      ...requireNonNegativeInteger(value.span.end, "span.end"),
    );
  }

  if (errors.length > 0) {
    return failure(errors);
  }
  return success(value as unknown as SegmentRecord);
}

export function validateLexicalEntry(
  value: unknown,
): ValidationResult<LexicalEntry> {
  const errors: string[] = [];

  if (!requirePlainObject(value, "LexicalEntry")) {
    return failure([
      `LexicalEntry must be an object; received ${String(value)}.`,
    ]);
  }

  errors.push(...requireValidId(value.id, "id"));
  errors.push(...requireNonEmptyString(value.surfaceForm, "surfaceForm"));

  if (
    value.lemma !== null && value.lemma !== undefined && !isString(value.lemma)
  ) {
    errors.push(
      `lemma must be a string or null; received ${String(value.lemma)}.`,
    );
  }

  if (
    value.partOfSpeech !== null &&
    value.partOfSpeech !== undefined &&
    !isString(value.partOfSpeech)
  ) {
    errors.push(
      `partOfSpeech must be a string or null; received ${String(
        value.partOfSpeech,
      )}.`,
    );
  }

  errors.push(...requireFiniteTimestamp(value.firstObservedAt, "firstObservedAt"));
  errors.push(...requireNonNegativeInteger(value.encounterCount, "encounterCount"));
  errors.push(...validateGroundingConfidence(value.grounding, "grounding"));

  errors.push(...validateEvidenceReferences(value.evidenceRefs, "evidenceRefs"));

  if (typeof value.receptive !== "boolean") {
    errors.push(`receptive must be a boolean; received ${String(value.receptive)}.`);
  }
  if (typeof value.expressive !== "boolean") {
    errors.push(`expressive must be a boolean; received ${String(value.expressive)}.`);
  }

  if (errors.length > 0) {
    return failure(errors);
  }
  return success(value as unknown as LexicalEntry);
}

export function validateWordConceptAssociation(
  value: unknown,
): ValidationResult<WordConceptAssociation> {
  const errors: string[] = [];

  if (!requirePlainObject(value, "WordConceptAssociation")) {
    return failure([
      `WordConceptAssociation must be an object; received ${String(value)}.`,
    ]);
  }

  errors.push(...requireValidId(value.id, "id"));
  errors.push(...requireValidId(value.lexicalEntryId, "lexicalEntryId"));
  errors.push(...requireValidId(value.conceptId, "conceptId"));
  errors.push(...validateEvidenceReferences(value.evidenceRefs, "evidenceRefs"));
  errors.push(...requireFiniteTimestamp(value.timestamp, "timestamp"));

  if (
    value.grounding !== null && value.grounding !== undefined
  ) {
    errors.push(
      ...validateGroundingConfidence(value.grounding, "grounding"),
    );
  }

  if (errors.length > 0) {
    return failure(errors);
  }
  return success(value as unknown as WordConceptAssociation);
}

export function validateWordEpisodeAssociation(
  value: unknown,
): ValidationResult<WordEpisodeAssociation> {
  const errors: string[] = [];

  if (!requirePlainObject(value, "WordEpisodeAssociation")) {
    return failure([
      `WordEpisodeAssociation must be an object; received ${String(value)}.`,
    ]);
  }

  errors.push(...requireValidId(value.id, "id"));
  errors.push(...requireValidId(value.lexicalEntryId, "lexicalEntryId"));
  errors.push(...requireValidId(value.episodeId, "episodeId"));
  errors.push(...validateEvidenceReferences([value.source], "source"));

  if (!requirePlainObject(value.source, "source")) {
    errors.push(
      `source must be an object; received ${String(value.source)}.`,
    );
  } else {
    errors.push(
      ...validateEvidenceReferences([value.source], "source"),
    );
  }

  errors.push(...requireFiniteTimestamp(value.timestamp, "timestamp"));

  if (
    value.associationContext !== null &&
    value.associationContext !== undefined &&
    !isString(value.associationContext)
  ) {
    errors.push(
      `associationContext must be a string or null; received ${String(
        value.associationContext,
      )}.`,
    );
  }

  if (errors.length > 0) {
    return failure(errors);
  }
  return success(value as unknown as WordEpisodeAssociation);
}

export function validateCoOccurrenceEvidence(
  value: unknown,
): ValidationResult<CoOccurrenceEvidence> {
  const errors: string[] = [];

  if (!requirePlainObject(value, "CoOccurrenceEvidence")) {
    return failure([
      `CoOccurrenceEvidence must be an object; received ${String(value)}.`,
    ]);
  }

  errors.push(...requireValidId(value.id, "id"));

  if (!requireArrayOfStrings(value.unitIds, "unitIds")) {
    errors.push(
      `unitIds must be an array of non-empty strings; received ${String(
        value.unitIds,
      )}.`,
    );
  } else {
    const seen = new Set<string>();
    const dupes: string[] = [];
    for (const id of value.unitIds) {
      if (seen.has(id)) {
        dupes.push(id);
      }
      seen.add(id);
    }
    if (dupes.length > 0) {
      errors.push(
        `unitIds must not contain duplicates; duplicates: ${dupes.join(", ")}.`,
      );
    }
    // Reject trivial self-association: a single unit paired with itself is not meaningful.
    if (value.unitIds.length === 1) {
      errors.push(
        `unitIds must contain more than one unit; self-association is not meaningful.`,
      );
    }
  }

  errors.push(...requireNonNegativeInteger(value.windowSize, "windowSize"));
  if (isFiniteNumber(value.windowSize) && value.windowSize < 1) {
    errors.push(`windowSize must be at least 1; received ${value.windowSize}.`);
  }
  errors.push(...requireNonNegativeInteger(value.count, "count"));

  if (
    value.sourceObservationId !== null &&
    value.sourceObservationId !== undefined
  ) {
    errors.push(
      ...requireValidId(value.sourceObservationId, "sourceObservationId"),
    );
  }

  if (
    value.sourceEpisodeId !== null &&
    value.sourceEpisodeId !== undefined
  ) {
    errors.push(
      ...requireValidId(value.sourceEpisodeId, "sourceEpisodeId"),
    );
  }

  if (errors.length > 0) {
    return failure(errors);
  }
  return success(value as unknown as CoOccurrenceEvidence);
}

export function validateLanguageLearningEvent(
  value: unknown,
): ValidationResult<LanguageLearningEvent> {
  const errors: string[] = [];

  if (!requirePlainObject(value, "LanguageLearningEvent")) {
    return failure([
      `LanguageLearningEvent must be an object; received ${String(value)}.`,
    ]);
  }

  errors.push(...requireValidId(value.id, "id"));
  errors.push(...requireValidId(value.sourceObservationId, "sourceObservationId"));
  errors.push(...requireFiniteTimestamp(value.timestamp, "timestamp"));

  if (!requireArrayOfStrings(value.lexicalEntryIds, "lexicalEntryIds")) {
    errors.push(
      `lexicalEntryIds must be an array of non-empty strings; received ${String(
        value.lexicalEntryIds,
      )}.`,
    );
  }

  if (
    value.associationChanges !== null &&
    value.associationChanges !== undefined &&
    !requirePlainObject(value.associationChanges, "associationChanges")
  ) {
    errors.push(
      `associationChanges must be an object or null; received ${String(
        value.associationChanges,
      )}.`,
    );
  } else if (value.associationChanges) {
    if (
      !requireArrayOfStrings(
        value.associationChanges.added,
        "associationChanges.added",
      )
    ) {
      errors.push(
        `associationChanges.added must be an array of non-empty strings; received ${String(
          value.associationChanges.added,
        )}.`,
      );
    }
    if (
      !requireArrayOfStrings(
        value.associationChanges.removed,
        "associationChanges.removed",
      )
    ) {
      errors.push(
        `associationChanges.removed must be an array of non-empty strings; received ${String(
          value.associationChanges.removed,
        )}.`,
      );
    }
  }

  errors.push(...validateEvidenceReferences(value.evidenceRefs, "evidenceRefs"));

  if (
    value.provenance !== null && value.provenance !== undefined &&
    !isString(value.provenance)
  ) {
    errors.push(
      `provenance must be a string or null; received ${String(value.provenance)}.`,
    );
  }

  if (errors.length > 0) {
    return failure(errors);
  }
  return success(value as unknown as LanguageLearningEvent);
}

export function validateEvaluationExample(
  value: unknown,
): ValidationResult<EvaluationExample> {
  const errors: string[] = [];

  if (!requirePlainObject(value, "EvaluationExample")) {
    return failure([
      `EvaluationExample must be an object; received ${String(value)}.`,
    ]);
  }

  errors.push(...requireValidId(value.id, "id"));
  errors.push(...requireNonEmptyString(value.input, "input"));

  if (
    value.referenceOutput !== null &&
    value.referenceOutput !== undefined &&
    !isString(value.referenceOutput)
  ) {
    errors.push(
      `referenceOutput must be a string or null; received ${String(
        value.referenceOutput,
      )}.`,
    );
  }

  errors.push(...requireNonEmptyString(value.category, "category"));

  errors.push(
    ...validateEvidenceReferences(
      value.expectedGroundingRefs,
      "expectedGroundingRefs",
    ),
  );

  if (
    value.provenance !== null &&
    value.provenance !== undefined &&
    !isString(value.provenance)
  ) {
    errors.push(
      `provenance must be a string or null; received ${String(value.provenance)}.`,
    );
  }

  if (errors.length > 0) {
    return failure(errors);
  }
  return success(value as unknown as EvaluationExample);
}

// ---------------------------------------------------------------------------
// Validator registry: maps a contract type name to its validator. Callers
// that know the record kind dispatch explicitly; plain data types carry no
// discriminating `kind` field by design.
// ---------------------------------------------------------------------------

export type ContractKind =
  | "languageObservation"
  | "tokenRecord"
  | "segmentRecord"
  | "lexicalEntry"
  | "wordConceptAssociation"
  | "wordEpisodeAssociation"
  | "coOccurrenceEvidence"
  | "languageLearningEvent"
  | "evaluationExample";

const CONTRACT_VALIDATORS: ReadonlyMap<
  ContractKind,
  (value: unknown) => ValidationResult<unknown>
> = new Map([
  [
    "languageObservation",
    validateLanguageObservation as (value: unknown) => ValidationResult<unknown>,
  ],
  [
    "tokenRecord",
    validateTokenRecord as (value: unknown) => ValidationResult<unknown>,
  ],
  [
    "segmentRecord",
    validateSegmentRecord as (value: unknown) => ValidationResult<unknown>,
  ],
  [
    "lexicalEntry",
    validateLexicalEntry as (value: unknown) => ValidationResult<unknown>,
  ],
  [
    "wordConceptAssociation",
    validateWordConceptAssociation as (value: unknown) => ValidationResult<unknown>,
  ],
  [
    "wordEpisodeAssociation",
    validateWordEpisodeAssociation as (value: unknown) => ValidationResult<unknown>,
  ],
  [
    "coOccurrenceEvidence",
    validateCoOccurrenceEvidence as (value: unknown) => ValidationResult<unknown>,
  ],
  [
    "languageLearningEvent",
    validateLanguageLearningEvent as (value: unknown) => ValidationResult<unknown>,
  ],
  [
    "evaluationExample",
    validateEvaluationExample as (value: unknown) => ValidationResult<unknown>,
  ],
]);

export function validateLanguageContractByKind(
  kind: ContractKind,
  value: unknown,
): ValidationResult<unknown> {
  const validator = CONTRACT_VALIDATORS.get(kind);
  if (!validator) {
    return failure([
      `Unknown contract kind "${kind}"; expected one of: ${Array.from(
        CONTRACT_VALIDATORS.keys(),
      ).join(", ")}.`,
    ]);
  }
  return validator(value);
}

export function assertLanguageContractByKind(
  kind: ContractKind,
  value: unknown,
): unknown {
  const result = validateLanguageContractByKind(kind, value);
  if (!result.ok) {
    throw new Error((result as ValidationFailure).errors.join(" "));
  }
  return result.value;
}
