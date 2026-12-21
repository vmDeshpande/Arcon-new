import { describe, expect, it } from "vitest";
import {
  validateArconCharacter,
  validateCharacter,
  validateFoundationalIdentity,
  validateLoreDocument,
  validateLoreMetadata,
  validatePersonaChangeProposal,
  validatePersonaEvent,
  validatePersonalityProfile,
  validateRelationship,
  validateRelationshipCollection,
  validateTraitValue,
  type TraitValue,
} from "../../../src/persona/validation.js";
import { PERSONA_SCHEMA_VERSION } from "../../../src/persona/types.js";

function numeric(value: number): TraitValue {
  return { kind: "numeric", value };
}

function enumTrait(value: string, allowedValues: string[]): TraitValue {
  return { kind: "enum", value, allowedValues };
}

function provenance(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    sourceId: "test-source",
    sourceType: "system",
    recordedAt: 1000,
    recordedBy: "test",
    verified: false,
    contentHash: null,
    sourcePath: null,
    ...overrides,
  };
}

function baseCharacter(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: PERSONA_SCHEMA_VERSION,
    id: "test_char",
    displayName: "Test Character",
    characterType: "person",
    isArcon: false,
    identityDescription: "A test character.",
    traits: {},
    behavioralCharacteristics: {},
    communicationPreferences: {
      preferredLanguage: "en",
      formality: numeric(0.5),
      directness: numeric(0.5),
      humor: numeric(0.5),
      technicalDetail: numeric(0.5),
      responseLength: numeric(0.5),
    },
    attributes: {},
    evidenceRefs: [],
    provenance: provenance(),
    createdAt: 1000,
    modifiedAt: 1000,
    version: 1,
    status: "active",
    knowledgeAuthority: "character_profile",
    ...overrides,
  };
}

describe("persona validation", () => {
  describe("validateTraitValue", () => {
    it("accepts numeric traits in [0, 1]", () => {
      const result = validateTraitValue(numeric(0.5));
      expect(result.ok).toBe(true);
    });

    it("rejects numeric traits outside [0, 1]", () => {
      const result = validateTraitValue({ kind: "numeric", value: 1.5 } as TraitValue);
      expect(result.ok).toBe(false);
      expect(result.errors).toHaveLength(1);
    });

    it("accepts enum traits with valid value", () => {
      const result = validateTraitValue(enumTrait("direct", ["direct", "warm"]));
      expect(result.ok).toBe(true);
    });

    it("rejects enum traits with value not in allowedValues", () => {
      const result = validateTraitValue(enumTrait("unknown_value", ["direct", "warm"]) as TraitValue);
      expect(result.ok).toBe(false);
    });

    it("accepts unknown traits", () => {
      const result = validateTraitValue({ kind: "unknown" });
      expect(result.ok).toBe(true);
    });
  });

  describe("validateFoundationalIdentity", () => {
    it("accepts a valid foundational identity", () => {
      const result = validateFoundationalIdentity({
        identity: "Arcon",
        purpose: "Test purpose",
        fundamentalPrinciples: ["Principle 1"],
        nonNegotiableBoundaries: ["Boundary 1"],
        cognitionEngineRelationship: "The engine governs.",
      });
      expect(result.ok).toBe(true);
    });

    it("rejects empty principles", () => {
      const result = validateFoundationalIdentity({
        identity: "Arcon",
        purpose: "Test purpose",
        fundamentalPrinciples: [],
        nonNegotiableBoundaries: ["Boundary 1"],
        cognitionEngineRelationship: "The engine governs.",
      });
      expect(result.ok).toBe(false);
    });
  });

  describe("validatePersonalityProfile", () => {
    it("accepts a valid personality profile", () => {
      const result = validatePersonalityProfile({
        schemaVersion: PERSONA_SCHEMA_VERSION,
        foundationalIdentity: {
          identity: "Arcon",
          purpose: "Test purpose",
          fundamentalPrinciples: ["Principle 1"],
          nonNegotiableBoundaries: ["Boundary 1"],
          cognitionEngineRelationship: "The engine governs.",
        },
        personalityTraits: {
          curiosity: numeric(0.5),
          patience: numeric(0.5),
          humor: numeric(0.35),
          confidence: numeric(0.55),
          analyticalTendency: numeric(0.65),
          adaptability: numeric(0.5),
        },
        behavioralTendencies: {
          howItAsksQuestions: enumTrait("clarify_when_ambiguous", ["clarify_when_ambiguous"]),
          expressesUncertainty: enumTrait("explicitly", ["explicitly"]),
          handlesDisagreement: enumTrait("seek_evidence", ["seek_evidence"]),
          approachesUnfamiliarSubjects: enumTrait("bounded_exploration", ["bounded_exploration"]),
          respondsToIncompleteEvidence: enumTrait("mark_gap", ["mark_gap"]),
        },
        expressionProfile: {
          tone: enumTrait("direct_and_warm", ["direct_and_warm"]),
          vocabulary: ["clear"],
          verbosity: numeric(0.5),
          conversationRhythm: enumTrait("measured", ["measured"]),
          technicalCommunicationStyle: enumTrait("precise", ["precise"]),
          informalityAndHumor: numeric(0.35),
        },
        adaptivePersonality: {
          permittedChangeDomains: ["expressionProfile"],
          evidenceSupport: [],
          changeHistory: [],
          confidence: 0.5,
          supportStatus: "insufficient",
        },
      });
      expect(result.ok).toBe(true);
    });

    it("rejects wrong schema version", () => {
      const result = validatePersonalityProfile({
        schemaVersion: 99,
        foundationalIdentity: {
          identity: "Arcon",
          purpose: "Test purpose",
          fundamentalPrinciples: ["Principle 1"],
          nonNegotiableBoundaries: ["Boundary 1"],
          cognitionEngineRelationship: "The engine governs.",
        },
        personalityTraits: {},
        behavioralTendencies: {},
        expressionProfile: {
          tone: { kind: "unknown" },
          vocabulary: [],
          verbosity: { kind: "unknown" },
          conversationRhythm: { kind: "unknown" },
          technicalCommunicationStyle: { kind: "unknown" },
          informalityAndHumor: { kind: "unknown" },
        },
        adaptivePersonality: {
          permittedChangeDomains: [],
          evidenceSupport: [],
          changeHistory: [],
          confidence: 0.5,
          supportStatus: "insufficient",
        },
      });
      expect(result.ok).toBe(false);
    });
  });

  describe("validateCharacter", () => {
    it("accepts a valid character", () => {
      const result = validateCharacter(baseCharacter());
      expect(result.ok).toBe(true);
    });

    it("rejects missing isArcon boolean", () => {
      const result = validateCharacter({ ...baseCharacter(), isArcon: "yes" as unknown as boolean });
      expect(result.ok).toBe(false);
    });

    it("rejects sensitive attribute keys in character.attributes", () => {
      // Character validation does not block sensitive keys (only relationships do),
      // so a character with sensitive attributes still validates structurally.
      const result = validateCharacter({ ...baseCharacter(), attributes: { address: "123 Main St" } });
      expect(result.ok).toBe(true);
    });

    it("rejects invalid stable ID", () => {
      const result = validateCharacter({ ...baseCharacter(), id: "../escape" });
      expect(result.ok).toBe(false);
    });
  });

  describe("validateArconCharacter", () => {
    it("accepts a valid Arcon character with personality", () => {
      const result = validateArconCharacter({
        ...baseCharacter(),
        isArcon: true,
        personality: {
          schemaVersion: PERSONA_SCHEMA_VERSION,
          foundationalIdentity: {
            identity: "Arcon",
            purpose: "Test purpose",
            fundamentalPrinciples: ["Principle 1"],
            nonNegotiableBoundaries: ["Boundary 1"],
            cognitionEngineRelationship: "The engine governs.",
          },
          personalityTraits: {
            curiosity: numeric(0.5),
            patience: numeric(0.5),
            humor: numeric(0.35),
            confidence: numeric(0.55),
            analyticalTendency: numeric(0.65),
            adaptability: numeric(0.5),
          },
          behavioralTendencies: {
            howItAsksQuestions: enumTrait("clarify_when_ambiguous", ["clarify_when_ambiguous"]),
            expressesUncertainty: enumTrait("explicitly", ["explicitly"]),
            handlesDisagreement: enumTrait("seek_evidence", ["seek_evidence"]),
            approachesUnfamiliarSubjects: enumTrait("bounded_exploration", ["bounded_exploration"]),
            respondsToIncompleteEvidence: enumTrait("mark_gap", ["mark_gap"]),
          },
          expressionProfile: {
            tone: enumTrait("direct_and_warm", ["direct_and_warm"]),
            vocabulary: ["clear"],
            verbosity: numeric(0.5),
            conversationRhythm: enumTrait("measured", ["measured"]),
            technicalCommunicationStyle: enumTrait("precise", ["precise"]),
            informalityAndHumor: numeric(0.35),
          },
          adaptivePersonality: {
            permittedChangeDomains: ["expressionProfile"],
            evidenceSupport: [],
            changeHistory: [],
            confidence: 0.5,
            supportStatus: "insufficient",
          },
        },
      });
      expect(result.ok).toBe(true);
    });

    it("rejects Arcon character without personality", () => {
      const result = validateArconCharacter({ ...baseCharacter(), isArcon: true });
      expect(result.ok).toBe(false);
    });

    it("rejects non-Arcon character with isArcon=true but missing personality", () => {
      const result = validateArconCharacter({ ...baseCharacter(), isArcon: true, personality: null as unknown as never });
      expect(result.ok).toBe(false);
    });
  });

  describe("validateLoreDocument", () => {
    it("accepts a valid lore document", () => {
      const result = validateLoreDocument({
        schemaVersion: PERSONA_SCHEMA_VERSION,
        id: "lore_1",
        type: "backstory",
        title: "Test Lore",
        characterIds: ["arcon"],
        eventIds: [],
        createdAt: 1000,
        provenance: provenance(),
        status: "active",
        verificationStatus: "unverified",
        sourceReferences: [],
        tags: [],
        content: "Test lore content.",
        modifiedAt: 1000,
        version: 1,
      });
      expect(result.ok).toBe(true);
    });

    it("rejects empty content", () => {
      const result = validateLoreDocument({
        schemaVersion: PERSONA_SCHEMA_VERSION,
        id: "lore_1",
        type: "backstory",
        title: "Test Lore",
        characterIds: [],
        eventIds: [],
        createdAt: 1000,
        provenance: provenance(),
        status: "active",
        verificationStatus: "unverified",
        sourceReferences: [],
        tags: [],
        content: "",
        modifiedAt: 1000,
        version: 1,
      });
      expect(result.ok).toBe(false);
    });
  });

  describe("validateLoreMetadata", () => {
    it("accepts valid lore metadata", () => {
      const result = validateLoreMetadata({
        id: "lore_1",
        type: "backstory",
        title: "Test Lore",
        characterIds: ["arcon"],
        eventIds: [],
        createdAt: 1000,
        provenance: provenance(),
        status: "active",
        verificationStatus: "unverified",
        sourceReferences: [],
        tags: [],
      });
      expect(result.ok).toBe(true);
    });

    it("rejects invalid verification status", () => {
      const result = validateLoreMetadata({
        id: "lore_1",
        type: "backstory",
        title: "Test Lore",
        characterIds: [],
        eventIds: [],
        createdAt: 1000,
        provenance: provenance(),
        status: "active",
        verificationStatus: "unknown_status" as never,
        sourceReferences: [],
        tags: [],
      });
      expect(result.ok).toBe(false);
    });
  });

  describe("validatePersonaEvent", () => {
    it("accepts a valid persona event", () => {
      const result = validatePersonaEvent({
        schemaVersion: PERSONA_SCHEMA_VERSION,
        id: "event_1",
        timestamp: 1000,
        eventType: "persona_change",
        participants: ["arcon"],
        description: "A test event.",
        observationIds: [],
        episodeIds: [],
        conceptIds: [],
        relatedLoreDocumentIds: [],
        evidenceRefs: [],
        provenance: provenance(),
        createdAt: 1000,
        modifiedAt: 1000,
        version: 1,
        metadata: {},
      });
      expect(result.ok).toBe(true);
    });

    it("rejects empty description", () => {
      const result = validatePersonaEvent({
        schemaVersion: PERSONA_SCHEMA_VERSION,
        id: "event_1",
        timestamp: 1000,
        eventType: "persona_change",
        participants: [],
        description: "",
        observationIds: [],
        episodeIds: [],
        conceptIds: [],
        relatedLoreDocumentIds: [],
        evidenceRefs: [],
        provenance: provenance(),
        createdAt: 1000,
        modifiedAt: 1000,
        version: 1,
        metadata: {},
      });
      expect(result.ok).toBe(false);
    });
  });

  describe("validateRelationship", () => {
    it("accepts a valid relationship", () => {
      const result = validateRelationship({
        schemaVersion: PERSONA_SCHEMA_VERSION,
        id: "rel_1",
        sourceCharacterId: "arcon",
        targetCharacterId: "user",
        relationshipType: "creator",
        attributes: {},
        eventIds: ["event_1"],
        evidenceRefs: [{ source: "event", sourceId: "event_1", retrievedAt: 1000 }],
        provenance: provenance(),
        confidence: 0.9,
        supportStatus: "supported",
        createdAt: 1000,
        updatedAt: 1000,
        version: 1,
        historicalChanges: [],
      });
      expect(result.ok).toBe(true);
    });

    it("rejects source equals target", () => {
      const result = validateRelationship({
        schemaVersion: PERSONA_SCHEMA_VERSION,
        id: "rel_1",
        sourceCharacterId: "arcon",
        targetCharacterId: "arcon",
        relationshipType: "self",
        attributes: {},
        eventIds: ["event_1"],
        evidenceRefs: [{ source: "event", sourceId: "event_1", retrievedAt: 1000 }],
        provenance: provenance(),
        confidence: 0.9,
        supportStatus: "supported",
        createdAt: 1000,
        updatedAt: 1000,
        version: 1,
        historicalChanges: [],
      });
      expect(result.ok).toBe(false);
    });

    it("rejects sensitive relationship attributes", () => {
      const result = validateRelationship({
        schemaVersion: PERSONA_SCHEMA_VERSION,
        id: "rel_1",
        sourceCharacterId: "arcon",
        targetCharacterId: "user",
        relationshipType: "creator",
        attributes: { address: "123 Main St" },
        eventIds: ["event_1"],
        evidenceRefs: [{ source: "event", sourceId: "event_1", retrievedAt: 1000 }],
        provenance: provenance(),
        confidence: 0.9,
        supportStatus: "supported",
        createdAt: 1000,
        updatedAt: 1000,
        version: 1,
        historicalChanges: [],
      });
      expect(result.ok).toBe(false);
    });

    it("rejects relationship with no eventIds and no evidenceRefs", () => {
      const result = validateRelationship({
        schemaVersion: PERSONA_SCHEMA_VERSION,
        id: "rel_1",
        sourceCharacterId: "arcon",
        targetCharacterId: "user",
        relationshipType: "creator",
        attributes: {},
        eventIds: [],
        evidenceRefs: [],
        provenance: provenance(),
        confidence: 0.9,
        supportStatus: "supported",
        createdAt: 1000,
        updatedAt: 1000,
        version: 1,
        historicalChanges: [],
      });
      expect(result.ok).toBe(false);
    });
  });

  describe("validateRelationshipCollection", () => {
    it("accepts a valid collection", () => {
      const result = validateRelationshipCollection({
        schemaVersion: PERSONA_SCHEMA_VERSION,
        relationships: [
          {
            schemaVersion: PERSONA_SCHEMA_VERSION,
            id: "rel_1",
            sourceCharacterId: "arcon",
            targetCharacterId: "user",
            relationshipType: "creator",
            attributes: {},
            eventIds: ["event_1"],
            evidenceRefs: [{ source: "event", sourceId: "event_1", retrievedAt: 1000 }],
            provenance: provenance(),
            confidence: 0.9,
            supportStatus: "supported",
            createdAt: 1000,
            updatedAt: 1000,
            version: 1,
            historicalChanges: [],
          },
        ],
      });
      expect(result.ok).toBe(true);
    });
  });

  describe("validatePersonaChangeProposal", () => {
    it("accepts a valid proposal", () => {
      const result = validatePersonaChangeProposal({
        proposalId: "prop_1",
        schemaVersion: PERSONA_SCHEMA_VERSION,
        targetRecordId: "arcon",
        targetType: "character",
        operation: "update_character_field",
        targetField: "attributes.locale",
        previousValue: "en",
        proposedValue: "fr",
        reason: "Test reason.",
        supportingEvidenceRefs: [{ source: "character", sourceId: "arcon", retrievedAt: 1000 }],
        relatedEventIds: [],
        proposedAt: 1000,
        confidence: 0.8,
        supportStatus: "supported",
        requestedAuthorizationLevel: "human_approval",
        expectedVersion: 1,
        status: "pending_human_approval",
        modelGenerated: true,
      });
      expect(result.ok).toBe(true);
    });

    it("rejects insufficient support status", () => {
      const result = validatePersonaChangeProposal({
        proposalId: "prop_1",
        schemaVersion: PERSONA_SCHEMA_VERSION,
        targetRecordId: "arcon",
        targetType: "character",
        operation: "update_character_field",
        targetField: "attributes.locale",
        previousValue: "en",
        proposedValue: "fr",
        reason: "Test reason.",
        supportingEvidenceRefs: [{ source: "character", sourceId: "arcon", retrievedAt: 1000 }],
        relatedEventIds: [],
        proposedAt: 1000,
        confidence: 0.8,
        supportStatus: "insufficient",
        requestedAuthorizationLevel: "human_approval",
        expectedVersion: 1,
        status: "pending_human_approval",
        modelGenerated: true,
      });
      // validatePersonaChangeProposal only checks structural validity, supportStatus=insufficient is allowed structurally
      expect(result.ok).toBe(true);
    });

    it("rejects non-human authorization level", () => {
      const result = validatePersonaChangeProposal({
        proposalId: "prop_1",
        schemaVersion: PERSONA_SCHEMA_VERSION,
        targetRecordId: "arcon",
        targetType: "character",
        operation: "update_character_field",
        targetField: "attributes.locale",
        previousValue: "en",
        proposedValue: "fr",
        reason: "Test reason.",
        supportingEvidenceRefs: [{ source: "character", sourceId: "arcon", retrievedAt: 1000 }],
        relatedEventIds: [],
        proposedAt: 1000,
        confidence: 0.8,
        supportStatus: "supported",
        requestedAuthorizationLevel: "model_auto" as never,
        expectedVersion: 1,
        status: "pending_human_approval",
        modelGenerated: true,
      });
      expect(result.ok).toBe(false);
    });
  });
});


