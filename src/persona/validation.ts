// Deterministic validation for persona contracts.
//
// Validation is pure and returns structured failures. It never mutates
// input and never fabricates missing values. Every loaded persona file must
// pass validation before it is used for retrieval, compilation, or changes.

import {
  BEHAVIORAL_TRAIT_NAMES,
  PERSONALITY_TRAIT_NAMES,
  PERSONA_SCHEMA_VERSION,
  type AdaptivePersonality,
  type ArconCharacter,
  type CharacterRecord,
  type CharacterRelationship,
  type CharacterStatus,
  type CharacterType,
  type CommunicationPreferences,
  type EvidenceReference,
  type EvidenceSourceKind,
  type FoundationalIdentity,
  type LoreDocument,
  type LoreDocumentType,
  type LoreMetadata,
  type LoreStatus,
  type PersonalityProfile,
  type PersonaChangeProposal,
  type PersonaEvent,
  type PersonaSourceType,
  type Provenance,
  type TraitValue,
  type VerificationStatus,
} from "./types.js";

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; errors: string[] };

export interface StableIdOptions {
  allowEmpty?: boolean;
}

const SAFE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export function isValidStableId(
  value: unknown,
  options: StableIdOptions = {},
): value is string {
  if (typeof value !== "string") return false;
  if (value.length === 0) return options.allowEmpty === true;
  return SAFE_ID_PATTERN.test(value);
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isFiniteTimestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isFiniteUnitInterval(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 1
  );
}

function isStringArray(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) &&
    value.every((item) => typeof item === "string" && item.length > 0)
  );
}

function isRecordOfPrimitives(
  value: unknown,
): value is Record<string, string | number | boolean | null> {
  if (!isPlainObject(value)) return false;
  return Object.values(value).every(
    (item) =>
      item === null ||
      typeof item === "string" ||
      typeof item === "number" ||
      typeof item === "boolean",
  );
}

function stringArrayErrors(
  value: unknown,
  field: string,
): string[] {
  if (!isStringArray(value)) {
    return [`${field} must be an array of non-empty strings.`];
  }
  return [];
}

function objectErrors(
  value: unknown,
  field: string,
): string[] {
  return isPlainObject(value) ? [] : [`${field} must be an object.`];
}

function provenanceErrors(value: unknown): string[] {
  if (!isPlainObject(value)) return ["provenance must be an object."];
  const errors: string[] = [];
  if (!isNonEmptyString(value.sourceId)) {
    errors.push("provenance.sourceId must be a non-empty string.");
  }
  if (
    typeof value.sourceType !== "string" ||
    !["system", "user", "lore", "event", "relationship", "import", "model_proposal", "derived"].includes(
      value.sourceType,
    )
  ) {
    errors.push(
      "provenance.sourceType must be one of system, user, lore, event, relationship, import, model_proposal, derived.",
    );
  }
  if (!isFiniteTimestamp(value.recordedAt)) {
    errors.push("provenance.recordedAt must be a finite non-negative timestamp.");
  }
  if (!isNonEmptyString(value.recordedBy)) {
    errors.push("provenance.recordedBy must be a non-empty string.");
  }
  if (typeof value.verified !== "boolean") {
    errors.push("provenance.verified must be a boolean.");
  }
  if (value.contentHash !== null && typeof value.contentHash !== "string") {
    errors.push("provenance.contentHash must be a string or null.");
  }
  if (value.sourcePath !== null && typeof value.sourcePath !== "string") {
    errors.push("provenance.sourcePath must be a string or null.");
  }
  if (value.notes !== undefined && value.notes !== null && typeof value.notes !== "string") {
    errors.push("provenance.notes must be a string or null when supplied.");
  }
  return errors;
}

function evidenceReferenceErrors(value: unknown): string[] {
  if (!isPlainObject(value)) return ["evidence reference must be an object."];
  const errors: string[] = [];
  const sources: readonly EvidenceSourceKind[] = [
    "character",
    "lore",
    "event",
    "relationship",
    "episodic",
    "semantic",
    "pattern",
    "concept",
    "working_memory",
    "goal",
    "model",
  ];
  if (
    typeof value.source !== "string" ||
    !sources.includes(value.source as EvidenceSourceKind)
  ) {
    errors.push("evidence reference source is invalid.");
  }
  if (!isNonEmptyString(value.sourceId)) {
    errors.push("evidence reference sourceId must be a non-empty string.");
  }
  if (!isFiniteTimestamp(value.retrievedAt)) {
    errors.push("evidence reference retrievedAt must be a finite non-negative timestamp.");
  }
  if (value.note !== undefined && value.note !== null && typeof value.note !== "string") {
    errors.push("evidence reference note must be a string or null when supplied.");
  }
  return errors;
}

function evidenceReferencesErrors(value: unknown, field: string): string[] {
  if (!Array.isArray(value)) return [`${field} must be an array.`];
  const errors: string[] = [];
  value.forEach((item, index) => {
    errors.push(...evidenceReferenceErrors(item).map((e) => `${field}[${index}]: ${e}`));
  });
  return errors;
}

function traitValueErrors(value: unknown, field: string): string[] {
  if (!isPlainObject(value)) return [`${field} must be an object.`];
  const kind = value.kind;
  if (kind === "unknown") return [];
  if (kind === "numeric") {
    return isFiniteUnitInterval(value.value)
      ? []
      : [`${field}.value must be a finite number in [0, 1].`];
  }
  if (kind === "enum") {
    const errors: string[] = [];
    if (typeof value.value !== "string" || value.value.length === 0) {
      errors.push(`${field}.value must be a non-empty string.`);
    }
    if (!Array.isArray(value.allowedValues) || value.allowedValues.length === 0) {
      errors.push(`${field}.allowedValues must be a non-empty array of strings.`);
    } else if (
      !value.allowedValues.every(
        (allowed: unknown) => typeof allowed === "string" && allowed.length > 0,
      )
    ) {
      errors.push(`${field}.allowedValues must contain only non-empty strings.`);
    } else if (
      typeof value.value === "string" &&
      !value.allowedValues.includes(value.value)
    ) {
      errors.push(`${field}.value must be one of ${value.allowedValues.join(", ")}.`);
    }
    return errors;
  }
  return [`${field}.kind must be "numeric", "enum", or "unknown".`];
}

function traitValue(value: unknown): TraitValue | null {
  if (!isPlainObject(value)) return null;
  if (value.kind === "unknown") return { kind: "unknown" };
  if (value.kind === "numeric" && isFiniteUnitInterval(value.value)) {
    return { kind: "numeric", value: value.value };
  }
  if (
    value.kind === "enum" &&
    typeof value.value === "string" &&
    Array.isArray(value.allowedValues) &&
    value.allowedValues.every((allowed: unknown) => typeof allowed === "string")
  ) {
    return {
      kind: "enum",
      value: value.value,
      allowedValues: [...value.allowedValues],
    };
  }
  return null;
}

function traitRecordErrors(
  value: unknown,
  field: string,
  allowedNames?: readonly string[],
): string[] {
  if (!isPlainObject(value)) return [`${field} must be an object.`];
  const errors: string[] = [];
  for (const [name, trait] of Object.entries(value)) {
    if (allowedNames && !allowedNames.includes(name)) {
      errors.push(`${field}.${name} is not a known personality trait.`);
    }
    errors.push(...traitValueErrors(trait, `${field}.${name}`));
  }
  return errors;
}

function foundationalIdentityErrors(value: unknown): string[] {
  if (!isPlainObject(value)) return ["foundationalIdentity must be an object."];
  const errors: string[] = [];
  if (!isNonEmptyString(value.identity)) {
    errors.push("foundationalIdentity.identity must be a non-empty string.");
  }
  if (!isNonEmptyString(value.purpose)) {
    errors.push("foundationalIdentity.purpose must be a non-empty string.");
  }
  errors.push(...stringArrayErrors(value.fundamentalPrinciples, "foundationalIdentity.fundamentalPrinciples"));
  if (
    Array.isArray(value.fundamentalPrinciples) &&
    value.fundamentalPrinciples.length === 0
  ) {
    errors.push("foundationalIdentity.fundamentalPrinciples must not be empty.");
  }
  errors.push(...stringArrayErrors(value.nonNegotiableBoundaries, "foundationalIdentity.nonNegotiableBoundaries"));
  if (
    Array.isArray(value.nonNegotiableBoundaries) &&
    value.nonNegotiableBoundaries.length === 0
  ) {
    errors.push("foundationalIdentity.nonNegotiableBoundaries must not be empty.");
  }
  if (!isNonEmptyString(value.cognitionEngineRelationship)) {
    errors.push(
      "foundationalIdentity.cognitionEngineRelationship must be a non-empty string.",
    );
  }
  return errors;
}

function communicationPreferencesErrors(value: unknown): string[] {
  if (!isPlainObject(value)) return ["communicationPreferences must be an object."];
  const errors: string[] = [];
  if (!isNonEmptyString(value.preferredLanguage)) {
    errors.push("communicationPreferences.preferredLanguage must be a non-empty string.");
  }
  for (const field of [
    "formality",
    "directness",
    "humor",
    "technicalDetail",
    "responseLength",
  ] as const) {
    errors.push(...traitValueErrors(value[field], `communicationPreferences.${field}`));
  }
  return errors;
}

export function validateTraitValue(value: unknown): ValidationResult<TraitValue> {
  const errors = traitValueErrors(value, "trait");
  return errors.length === 0 ? { ok: true, value: traitValue(value) as TraitValue } : { ok: false, errors };
}

export function validateFoundationalIdentity(
  value: unknown,
): ValidationResult<FoundationalIdentity> {
  const errors = foundationalIdentityErrors(value);
  if (errors.length > 0) return { ok: false, errors };
  const input = value as Record<string, unknown>;
  return {
    ok: true,
    value: {
      identity: input.identity as string,
      purpose: input.purpose as string,
      fundamentalPrinciples: [...(input.fundamentalPrinciples as readonly string[])],
      nonNegotiableBoundaries: [
        ...(input.nonNegotiableBoundaries as readonly string[]),
      ],
      cognitionEngineRelationship: input.cognitionEngineRelationship as string,
    },
  };
}

export function validatePersonalityProfile(
  value: unknown,
): ValidationResult<PersonalityProfile> {
  if (!isPlainObject(value)) return { ok: false, errors: ["personality must be an object."] };
  const errors: string[] = [];
  if (value.schemaVersion !== PERSONA_SCHEMA_VERSION) {
    errors.push("personality.schemaVersion must be 1.");
  }
  errors.push(...foundationalIdentityErrors(value.foundationalIdentity));
  errors.push(
    ...traitRecordErrors(
      value.personalityTraits,
      "personalityTraits",
      PERSONALITY_TRAIT_NAMES,
    ),
  );
  errors.push(
    ...traitRecordErrors(
      value.behavioralTendencies,
      "behavioralTendencies",
      BEHAVIORAL_TRAIT_NAMES,
    ),
  );

  if (!isPlainObject(value.expressionProfile)) {
    errors.push("expressionProfile must be an object.");
  } else {
    const expression = value.expressionProfile;
    errors.push(...traitValueErrors(expression.tone, "expressionProfile.tone"));
    errors.push(...stringArrayErrors(expression.vocabulary, "expressionProfile.vocabulary"));
    for (const field of [
      "verbosity",
      "conversationRhythm",
      "technicalCommunicationStyle",
      "informalityAndHumor",
    ] as const) {
      errors.push(...traitValueErrors(expression[field], `expressionProfile.${field}`));
    }
  }

  if (!isPlainObject(value.adaptivePersonality)) {
    errors.push("adaptivePersonality must be an object.");
  } else {
    const adaptive = value.adaptivePersonality;
    errors.push(...stringArrayErrors(adaptive.permittedChangeDomains, "adaptivePersonality.permittedChangeDomains"));
    errors.push(...evidenceReferencesErrors(adaptive.evidenceSupport, "adaptivePersonality.evidenceSupport"));
    if (!Array.isArray(adaptive.changeHistory)) {
      errors.push("adaptivePersonality.changeHistory must be an array.");
    }
    if (!isFiniteUnitInterval(adaptive.confidence)) {
      errors.push("adaptivePersonality.confidence must be a finite number in [0, 1].");
    }
    if (
      !["supported", "speculative", "contested", "insufficient"].includes(
        adaptive.supportStatus as unknown as string,
      )
    ) {
      errors.push("adaptivePersonality.supportStatus is invalid.");
    }
  }

  if (errors.length > 0) return { ok: false, errors };
  const input = value as Record<string, unknown>;
  const traits: Record<string, TraitValue> = {};
  for (const [name, trait] of Object.entries(input.personalityTraits as Record<string, unknown>)) {
    traits[name] = traitValue(trait) as TraitValue;
  }
  const behavioral: Record<string, TraitValue> = {};
  for (const [name, trait] of Object.entries(
    input.behavioralTendencies as Record<string, unknown>,
  )) {
    behavioral[name] = traitValue(trait) as TraitValue;
  }
  const expression = input.expressionProfile as Record<string, unknown>;
  const adaptive = input.adaptivePersonality as Record<string, unknown>;
  return {
    ok: true,
    value: {
      schemaVersion: PERSONA_SCHEMA_VERSION,
      foundationalIdentity: input.foundationalIdentity as unknown as FoundationalIdentity,
      personalityTraits: traits as PersonalityProfile["personalityTraits"],
      behavioralTendencies: behavioral as PersonalityProfile["behavioralTendencies"],
      expressionProfile: {
        tone: traitValue(expression.tone) as TraitValue,
        vocabulary: [...(expression.vocabulary as readonly string[])],
        verbosity: traitValue(expression.verbosity) as TraitValue,
        conversationRhythm: traitValue(expression.conversationRhythm) as TraitValue,
        technicalCommunicationStyle: traitValue(
          expression.technicalCommunicationStyle,
        ) as TraitValue,
        informalityAndHumor: traitValue(
          expression.informalityAndHumor,
        ) as TraitValue,
      },
      adaptivePersonality: {
        permittedChangeDomains: [
          ...(adaptive.permittedChangeDomains as readonly string[]),
        ],
        evidenceSupport: (
          adaptive.evidenceSupport as readonly EvidenceReference[]
        ).map((reference) => ({
          source: reference.source,
          sourceId: reference.sourceId,
          retrievedAt: reference.retrievedAt,
          ...(reference.note !== undefined ? { note: reference.note } : {}),
        })),
        changeHistory: (adaptive.changeHistory as unknown[]) as AdaptivePersonality["changeHistory"],
        confidence: adaptive.confidence as number,
        supportStatus: adaptive.supportStatus as AdaptivePersonality["supportStatus"],
      },
    },
  };
}

export function validateCharacter(
  value: unknown,
): ValidationResult<CharacterRecord> {
  if (!isPlainObject(value)) return { ok: false, errors: ["character must be an object."] };
  const errors: string[] = [];
  if (value.schemaVersion !== PERSONA_SCHEMA_VERSION) {
    errors.push("character.schemaVersion must be 1.");
  }
  if (!isValidStableId(value.id)) {
    errors.push("character.id must be a stable non-empty ID using letters, digits, '.', '_' or '-'.");
  }
  if (!isNonEmptyString(value.displayName)) {
    errors.push("character.displayName must be a non-empty string.");
  }
  if (
    typeof value.characterType !== "string" ||
    !["arcon", "user", "person", "fictional", "imported", "other"].includes(
      value.characterType,
    )
  ) {
    errors.push("character.characterType is invalid.");
  }
  if (typeof value.isArcon !== "boolean") {
    errors.push("character.isArcon must be a boolean.");
  }
  if (!isNonEmptyString(value.identityDescription)) {
    errors.push("character.identityDescription must be a non-empty string.");
  }
  errors.push(...traitRecordErrors(value.traits, "traits"));
  errors.push(...traitRecordErrors(value.behavioralCharacteristics, "behavioralCharacteristics"));
  errors.push(...communicationPreferencesErrors(value.communicationPreferences));
  if (!isRecordOfPrimitives(value.attributes)) {
    errors.push("character.attributes must be an object of primitive values.");
  }
  errors.push(...evidenceReferencesErrors(value.evidenceRefs, "character.evidenceRefs"));
  errors.push(...provenanceErrors(value.provenance));
  if (!isFiniteTimestamp(value.createdAt)) {
    errors.push("character.createdAt must be a finite non-negative timestamp.");
  }
  if (!isFiniteTimestamp(value.modifiedAt)) {
    errors.push("character.modifiedAt must be a finite non-negative timestamp.");
  }
  if (
    typeof value.version !== "number" ||
    !Number.isInteger(value.version) ||
    value.version < 1
  ) {
    errors.push("character.version must be a positive integer.");
  }
  if (
    typeof value.status !== "string" ||
    !["active", "archived", "proposed"].includes(value.status)
  ) {
    errors.push("character.status is invalid.");
  }
  if (
    typeof value.knowledgeAuthority !== "string" ||
    !["character_profile", "imported_profile", "derived_profile"].includes(
      value.knowledgeAuthority,
    )
  ) {
    errors.push("character.knowledgeAuthority is invalid.");
  }
  if (errors.length > 0) return { ok: false, errors };

  const input = value as Record<string, unknown>;
  const traits: Record<string, TraitValue> = {};
  for (const [name, trait] of Object.entries(input.traits as Record<string, unknown>)) {
    traits[name] = traitValue(trait) as TraitValue;
  }
  const behavioral: Record<string, TraitValue> = {};
  for (const [name, trait] of Object.entries(
    input.behavioralCharacteristics as Record<string, unknown>,
  )) {
    behavioral[name] = traitValue(trait) as TraitValue;
  }
  const communication = input.communicationPreferences as Record<string, unknown>;
  const resultValue: Record<string, unknown> = {
    schemaVersion: PERSONA_SCHEMA_VERSION,
    id: input.id as string,
    displayName: input.displayName as string,
    characterType: input.characterType as CharacterType,
    isArcon: input.isArcon as boolean,
    identityDescription: input.identityDescription as string,
    traits: traits,
    behavioralCharacteristics: behavioral,
    communicationPreferences: {
      preferredLanguage: communication.preferredLanguage as string,
      formality: traitValue(communication.formality) as TraitValue,
      directness: traitValue(communication.directness) as TraitValue,
      humor: traitValue(communication.humor) as TraitValue,
      technicalDetail: traitValue(communication.technicalDetail) as TraitValue,
      responseLength: traitValue(communication.responseLength) as TraitValue,
    },
    attributes: input.attributes as CharacterRecord["attributes"],
    evidenceRefs: (input.evidenceRefs as readonly EvidenceReference[]).map(
      (reference) => ({
        source: reference.source,
        sourceId: reference.sourceId,
        retrievedAt: reference.retrievedAt,
        ...(reference.note !== undefined ? { note: reference.note } : {}),
      }),
    ),
    provenance: input.provenance as Provenance,
    createdAt: input.createdAt as number,
    modifiedAt: input.modifiedAt as number,
    version: input.version as number,
    status: input.status as CharacterStatus,
    knowledgeAuthority: input.knowledgeAuthority as CharacterRecord["knowledgeAuthority"],
  };
  if ((input as Record<string, unknown>).personality !== undefined) {
    resultValue.personality = (input as Record<string, unknown>).personality;
  }
  return { ok: true, value: resultValue as unknown as CharacterRecord };
}

export function validateArconCharacter(
  value: unknown,
): ValidationResult<ArconCharacter> {
  const base = validateCharacter(value);
  if (!base.ok) return base;
  if (!isPlainObject(value) || value.isArcon !== true) {
    return { ok: false, errors: ["Arcon character must have isArcon=true."] };
  }
  const personalityResult = validatePersonalityProfile(
    (value as Record<string, unknown>).personality,
  );
  if (!personalityResult.ok) {
    return {
      ok: false,
      errors: ["Arcon personality is invalid.", ...personalityResult.errors],
    };
  }
  return { ok: true, value: base.value as ArconCharacter };
}

export function validateLoreMetadata(value: unknown): ValidationResult<LoreMetadata> {
  if (!isPlainObject(value)) return { ok: false, errors: ["lore metadata must be an object."] };
  const errors: string[] = [];
  if (!isValidStableId(value.id)) {
    errors.push("lore.id must be a stable non-empty ID.");
  }
  if (
    typeof value.type !== "string" ||
    !["backstory", "important_experience", "personality_development", "world", "character", "event", "other"].includes(
      value.type,
    )
  ) {
    errors.push("lore.type is invalid.");
  }
  if (!isNonEmptyString(value.title)) {
    errors.push("lore.title must be a non-empty string.");
  }
  errors.push(...stringArrayErrors(value.characterIds, "lore.characterIds"));
  errors.push(...stringArrayErrors(value.eventIds, "lore.eventIds"));
  if (!isFiniteTimestamp(value.createdAt)) {
    errors.push("lore.createdAt must be a finite non-negative timestamp.");
  }
  errors.push(...provenanceErrors(value.provenance));
  if (
    typeof value.status !== "string" ||
    !["active", "proposed", "archived", "disputed"].includes(value.status)
  ) {
    errors.push("lore.status is invalid.");
  }
  if (
    typeof value.verificationStatus !== "string" ||
    !["verified", "unverified", "disputed", "proposed"].includes(
      value.verificationStatus,
    )
  ) {
    errors.push("lore.verificationStatus is invalid.");
  }
  errors.push(...stringArrayErrors(value.sourceReferences, "lore.sourceReferences"));
  errors.push(...stringArrayErrors(value.tags, "lore.tags"));
  if (errors.length > 0) return { ok: false, errors };
  const input = value as Record<string, unknown>;
  return {
    ok: true,
    value: {
      id: input.id as string,
      type: input.type as LoreDocumentType,
      title: input.title as string,
      characterIds: [...(input.characterIds as readonly string[])],
      eventIds: [...(input.eventIds as readonly string[])],
      createdAt: input.createdAt as number,
      provenance: input.provenance as Provenance,
      status: input.status as LoreStatus,
      verificationStatus: input.verificationStatus as VerificationStatus,
      sourceReferences: [...(input.sourceReferences as readonly string[])],
      tags: [...(input.tags as readonly string[])],
    },
  };
}

export function validateLoreDocument(value: unknown): ValidationResult<LoreDocument> {
  const metadata = validateLoreMetadata(value);
  if (!metadata.ok) return metadata;
  if (!isPlainObject(value)) return { ok: false, errors: ["lore must be an object."] };
  const errors: string[] = [];
  if (value.schemaVersion !== PERSONA_SCHEMA_VERSION) {
    errors.push("lore.schemaVersion must be 1.");
  }
  if (typeof value.content !== "string" || value.content.trim().length === 0) {
    errors.push("lore.content must be a non-empty string.");
  }
  if (!isFiniteTimestamp(value.modifiedAt)) {
    errors.push("lore.modifiedAt must be a finite non-negative timestamp.");
  }
  if (
    typeof value.version !== "number" ||
    !Number.isInteger(value.version) ||
    value.version < 1
  ) {
    errors.push("lore.version must be a positive integer.");
  }
  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      ...metadata.value,
      schemaVersion: PERSONA_SCHEMA_VERSION,
      content: (value as Record<string, unknown>).content as string,
      modifiedAt: (value as Record<string, unknown>).modifiedAt as number,
      version: (value as Record<string, unknown>).version as number,
    },
  };
}

export function validatePersonaEvent(value: unknown): ValidationResult<PersonaEvent> {
  if (!isPlainObject(value)) return { ok: false, errors: ["event must be an object."] };
  const errors: string[] = [];
  if (value.schemaVersion !== PERSONA_SCHEMA_VERSION) {
    errors.push("event.schemaVersion must be 1.");
  }
  if (!isValidStableId(value.id)) errors.push("event.id must be a stable non-empty ID.");
  if (!isFiniteTimestamp(value.timestamp)) {
    errors.push("event.timestamp must be a finite non-negative timestamp.");
  }
  if (!isNonEmptyString(value.eventType)) {
    errors.push("event.eventType must be a non-empty string.");
  }
  errors.push(...stringArrayErrors(value.participants, "event.participants"));
  if (typeof value.description !== "string" || value.description.trim().length === 0) {
    errors.push("event.description must be a non-empty string.");
  }
  errors.push(...stringArrayErrors(value.observationIds, "event.observationIds"));
  errors.push(...stringArrayErrors(value.episodeIds, "event.episodeIds"));
  errors.push(...stringArrayErrors(value.conceptIds, "event.conceptIds"));
  errors.push(...stringArrayErrors(value.relatedLoreDocumentIds, "event.relatedLoreDocumentIds"));
  errors.push(...evidenceReferencesErrors(value.evidenceRefs, "event.evidenceRefs"));
  errors.push(...provenanceErrors(value.provenance));
  if (!isFiniteTimestamp(value.createdAt)) {
    errors.push("event.createdAt must be a finite non-negative timestamp.");
  }
  if (!isFiniteTimestamp(value.modifiedAt)) {
    errors.push("event.modifiedAt must be a finite non-negative timestamp.");
  }
  if (
    typeof value.version !== "number" ||
    !Number.isInteger(value.version) ||
    value.version < 1
  ) {
    errors.push("event.version must be a positive integer.");
  }
  if (!isRecordOfPrimitives(value.metadata)) {
    errors.push("event.metadata must be an object of primitive values.");
  }
  if (errors.length > 0) return { ok: false, errors };
  const input = value as Record<string, unknown>;
  return {
    ok: true,
    value: {
      schemaVersion: PERSONA_SCHEMA_VERSION,
      id: input.id as string,
      timestamp: input.timestamp as number,
      eventType: input.eventType as string,
      participants: [...(input.participants as readonly string[])],
      description: input.description as string,
      observationIds: [...(input.observationIds as readonly string[])],
      episodeIds: [...(input.episodeIds as readonly string[])],
      conceptIds: [...(input.conceptIds as readonly string[])],
      relatedLoreDocumentIds: [...(input.relatedLoreDocumentIds as readonly string[])],
      evidenceRefs: (input.evidenceRefs as readonly EvidenceReference[]).map(
        (reference) => ({
          source: reference.source,
          sourceId: reference.sourceId,
          retrievedAt: reference.retrievedAt,
          ...(reference.note !== undefined ? { note: reference.note } : {}),
        }),
      ),
      provenance: input.provenance as Provenance,
      createdAt: input.createdAt as number,
      modifiedAt: input.modifiedAt as number,
      version: input.version as number,
      metadata: input.metadata as Record<string, string | number | boolean | null>,
    },
  };
}

const SENSITIVE_ATTRIBUTE_KEYS = new Set([
  "address",
  "phone",
  "email",
  "financial",
  "health",
  "medical",
  "governmentId",
  "socialSecurity",
  "homeLocation",
]);

export function validateRelationship(
  value: unknown,
): ValidationResult<CharacterRelationship> {
  if (!isPlainObject(value)) return { ok: false, errors: ["relationship must be an object."] };
  const errors: string[] = [];
  if (value.schemaVersion !== PERSONA_SCHEMA_VERSION) {
    errors.push("relationship.schemaVersion must be 1.");
  }
  if (!isValidStableId(value.id)) errors.push("relationship.id must be a stable non-empty ID.");
  if (!isValidStableId(value.sourceCharacterId)) {
    errors.push("relationship.sourceCharacterId must be a stable non-empty ID.");
  }
  if (!isValidStableId(value.targetCharacterId)) {
    errors.push("relationship.targetCharacterId must be a stable non-empty ID.");
  }
  if (value.sourceCharacterId === value.targetCharacterId) {
    errors.push("relationship source and target must differ.");
  }
  if (!isNonEmptyString(value.relationshipType)) {
    errors.push("relationship.relationshipType must be a non-empty string.");
  }
  if (!isRecordOfPrimitives(value.attributes)) {
    errors.push("relationship.attributes must be an object of primitive values.");
  } else {
    for (const key of Object.keys(value.attributes as Record<string, unknown>)) {
      if (SENSITIVE_ATTRIBUTE_KEYS.has(key)) {
        errors.push(`relationship.attributes.${key} is a sensitive attribute and is not permitted.`);
      }
    }
  }
  errors.push(...stringArrayErrors(value.eventIds, "relationship.eventIds"));
  errors.push(...evidenceReferencesErrors(value.evidenceRefs, "relationship.evidenceRefs"));
  errors.push(...provenanceErrors(value.provenance));
  if (!isFiniteUnitInterval(value.confidence)) {
    errors.push("relationship.confidence must be a finite number in [0, 1].");
  }
  if (
    typeof value.supportStatus !== "string" ||
    !["supported", "candidate", "disputed", "insufficient"].includes(value.supportStatus)
  ) {
    errors.push("relationship.supportStatus is invalid.");
  }
  if (!isFiniteTimestamp(value.createdAt)) {
    errors.push("relationship.createdAt must be a finite non-negative timestamp.");
  }
  if (!isFiniteTimestamp(value.updatedAt)) {
    errors.push("relationship.updatedAt must be a finite non-negative timestamp.");
  }
  if (
    typeof value.version !== "number" ||
    !Number.isInteger(value.version) ||
    value.version < 1
  ) {
    errors.push("relationship.version must be a positive integer.");
  }
  if (!Array.isArray(value.historicalChanges)) {
    errors.push("relationship.historicalChanges must be an array.");
  }
  if (
    (Array.isArray(value.eventIds) && value.eventIds.length === 0) ||
    (Array.isArray(value.evidenceRefs) && value.evidenceRefs.length === 0)
  ) {
    errors.push("relationship must include at least one eventId or evidenceRef; relationship facts require evidence.");
  }
  if (errors.length > 0) return { ok: false, errors };
  const input = value as Record<string, unknown>;
  return {
    ok: true,
    value: {
      schemaVersion: PERSONA_SCHEMA_VERSION,
      id: input.id as string,
      sourceCharacterId: input.sourceCharacterId as string,
      targetCharacterId: input.targetCharacterId as string,
      relationshipType: input.relationshipType as string,
      attributes: input.attributes as CharacterRelationship["attributes"],
      eventIds: [...(input.eventIds as readonly string[])],
      evidenceRefs: (input.evidenceRefs as readonly EvidenceReference[]).map(
        (reference) => ({
          source: reference.source,
          sourceId: reference.sourceId,
          retrievedAt: reference.retrievedAt,
          ...(reference.note !== undefined ? { note: reference.note } : {}),
        }),
      ),
      provenance: input.provenance as Provenance,
      confidence: input.confidence as number,
      supportStatus: input.supportStatus as CharacterRelationship["supportStatus"],
      createdAt: input.createdAt as number,
      updatedAt: input.updatedAt as number,
      version: input.version as number,
      historicalChanges: input.historicalChanges as CharacterRelationship["historicalChanges"],
    },
  };
}

export function validateRelationshipCollection(
  value: unknown,
): ValidationResult<import("./types.js").RelationshipCollection> {
  if (!isPlainObject(value)) return { ok: false, errors: ["relationships must be an object."] };
  const errors: string[] = [];
  if (value.schemaVersion !== PERSONA_SCHEMA_VERSION) {
    errors.push("relationships.schemaVersion must be 1.");
  }
  if (!Array.isArray(value.relationships)) {
    errors.push("relationships.relationships must be an array.");
    return { ok: false, errors };
  }
  const items: CharacterRelationship[] = [];
  const rejected: string[] = [];
  value.relationships.forEach((item, index) => {
    const result = validateRelationship(item);
    if (result.ok) items.push(result.value);
    else rejected.push(`relationships[${index}]: ${result.errors.join(" ")}`);
  });
  if (rejected.length > 0) errors.push(...rejected);
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: { schemaVersion: PERSONA_SCHEMA_VERSION, relationships: items } };
}

export function validatePersonaChangeProposal(
  value: unknown,
): ValidationResult<PersonaChangeProposal> {
  if (!isPlainObject(value)) return { ok: false, errors: ["proposal must be an object."] };
  const errors: string[] = [];
  if (value.schemaVersion !== PERSONA_SCHEMA_VERSION) {
    errors.push("proposal.schemaVersion must be 1.");
  }
  if (!isValidStableId(value.proposalId)) {
    errors.push("proposal.proposalId must be a stable non-empty ID.");
  }
  if (!isValidStableId(value.targetRecordId)) {
    errors.push("proposal.targetRecordId must be a stable non-empty ID.");
  }
  if (
    typeof value.targetType !== "string" ||
    !["character", "relationship", "lore"].includes(value.targetType)
  ) {
    errors.push("proposal.targetType is invalid.");
  }
  if (
    typeof value.operation !== "string" ||
    ![
      "update_character_field",
      "update_relationship_attributes",
      "create_relationship",
      "append_lore",
    ].includes(value.operation)
  ) {
    errors.push("proposal.operation is invalid.");
  }
  if (
    value.targetField !== null &&
    value.targetField !== undefined &&
    typeof value.targetField !== "string"
  ) {
    errors.push("proposal.targetField must be a string or null.");
  }
  if (!isNonEmptyString(value.reason)) {
    errors.push("proposal.reason must be a non-empty string.");
  }
  errors.push(...evidenceReferencesErrors(value.supportingEvidenceRefs, "proposal.supportingEvidenceRefs"));
  errors.push(...stringArrayErrors(value.relatedEventIds, "proposal.relatedEventIds"));
  if (!isFiniteTimestamp(value.proposedAt)) {
    errors.push("proposal.proposedAt must be a finite non-negative timestamp.");
  }
  if (!isFiniteUnitInterval(value.confidence)) {
    errors.push("proposal.confidence must be a finite number in [0, 1].");
  }
  if (
    typeof value.supportStatus !== "string" ||
    !["supported", "speculative", "contested", "insufficient"].includes(value.supportStatus)
  ) {
    errors.push("proposal.supportStatus is invalid.");
  }
  if (value.requestedAuthorizationLevel !== "human_approval") {
    errors.push("proposal.requestedAuthorizationLevel must be 'human_approval'.");
  }
  if (
    typeof value.expectedVersion !== "number" ||
    !Number.isInteger(value.expectedVersion) ||
    value.expectedVersion < 0
  ) {
    errors.push("proposal.expectedVersion must be a non-negative integer.");
  }
  if (
    typeof value.status !== "string" ||
    ![
      "pending_human_approval",
      "rejected",
      "applied",
      "rejected_stale",
      "rolled_back",
    ].includes(value.status)
  ) {
    errors.push("proposal.status is invalid.");
  }
  if (typeof value.modelGenerated !== "boolean") {
    errors.push("proposal.modelGenerated must be a boolean.");
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: value as unknown as PersonaChangeProposal };
}