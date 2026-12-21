// Foundational persona contracts for Arcon.
//
// The structured persona file is the source of truth for Arcon's identity and
// personality. The language model may read, communicate from, and propose
// changes to this data; it may not define it or authorize changes to it.
//
// This file intentionally contains no filesystem or model dependencies.

export const PERSONA_SCHEMA_VERSION = 1 as const;
export type PersonaSchemaVersion = typeof PERSONA_SCHEMA_VERSION;

export type PersonaSourceType =
  | "system"
  | "user"
  | "lore"
  | "event"
  | "relationship"
  | "import"
  | "model_proposal"
  | "derived";

export type PersonaTrustLevel = "trusted" | "untrusted";

export type VerificationStatus =
  | "verified"
  | "unverified"
  | "disputed"
  | "proposed";

export type CharacterStatus = "active" | "archived" | "proposed";

export type CharacterType =
  | "arcon"
  | "user"
  | "person"
  | "fictional"
  | "imported"
  | "other";

export type EvidenceSourceKind =
  | "character"
  | "lore"
  | "event"
  | "relationship"
  | "episodic"
  | "semantic"
  | "pattern"
  | "concept"
  | "working_memory"
  | "goal"
  | "model";

export interface EvidenceReference {
  source: EvidenceSourceKind;
  sourceId: string;
  retrievedAt: number;
  note?: string | null;
}

export interface Provenance {
  sourceId: string;
  sourceType: PersonaSourceType;
  recordedAt: number;
  recordedBy: string;
  verified: boolean;
  contentHash: string | null;
  sourcePath: string | null;
  notes?: string | null;
}

export type TraitValue =
  | { kind: "numeric"; value: number }
  | { kind: "enum"; value: string; allowedValues: readonly string[] }
  | { kind: "unknown" };

export const PERSONALITY_TRAIT_NAMES = [
  "curiosity",
  "patience",
  "humor",
  "confidence",
  "analyticalTendency",
  "adaptability",
] as const;

export type PersonalityTraitName = (typeof PERSONALITY_TRAIT_NAMES)[number];

export const BEHAVIORAL_TRAIT_NAMES = [
  "howItAsksQuestions",
  "expressesUncertainty",
  "handlesDisagreement",
  "approachesUnfamiliarSubjects",
  "respondsToIncompleteEvidence",
] as const;

export type BehavioralTraitName = (typeof BEHAVIORAL_TRAIT_NAMES)[number];

export interface FoundationalIdentity {
  identity: string;
  purpose: string;
  fundamentalPrinciples: readonly string[];
  nonNegotiableBoundaries: readonly string[];
  cognitionEngineRelationship: string;
}

export interface ExpressionProfile {
  tone: TraitValue;
  vocabulary: readonly string[];
  verbosity: TraitValue;
  conversationRhythm: TraitValue;
  technicalCommunicationStyle: TraitValue;
  informalityAndHumor: TraitValue;
}

export interface AdaptivePersonality {
  permittedChangeDomains: readonly string[];
  evidenceSupport: readonly EvidenceReference[];
  changeHistory: readonly PersonaChangeSummary[];
  confidence: number;
  supportStatus:
    | "supported"
    | "speculative"
    | "contested"
    | "insufficient";
}

export interface PersonalityProfile {
  schemaVersion: PersonaSchemaVersion;
  foundationalIdentity: FoundationalIdentity;
  personalityTraits: Record<PersonalityTraitName, TraitValue>;
  behavioralTendencies: Record<BehavioralTraitName, TraitValue>;
  expressionProfile: ExpressionProfile;
  adaptivePersonality: AdaptivePersonality;
}

export interface CommunicationPreferences {
  preferredLanguage: string;
  formality: TraitValue;
  directness: TraitValue;
  humor: TraitValue;
  technicalDetail: TraitValue;
  responseLength: TraitValue;
}

export interface CharacterRecord {
  schemaVersion: PersonaSchemaVersion;
  id: string;
  displayName: string;
  characterType: CharacterType;
  isArcon: boolean;
  identityDescription: string;
  traits: Record<string, TraitValue>;
  behavioralCharacteristics: Record<string, TraitValue>;
  communicationPreferences: CommunicationPreferences;
  attributes: Record<string, string | number | boolean | null>;
  evidenceRefs: readonly EvidenceReference[];
  provenance: Provenance;
  createdAt: number;
  modifiedAt: number;
  version: number;
  status: CharacterStatus;
  knowledgeAuthority:
    | "character_profile"
    | "imported_profile"
    | "derived_profile";
}

export interface ArconCharacter extends CharacterRecord {
  isArcon: true;
  personality: PersonalityProfile;
}

export type LoreDocumentType =
  | "backstory"
  | "important_experience"
  | "personality_development"
  | "world"
  | "character"
  | "event"
  | "other";

export type LoreStatus = "active" | "proposed" | "archived" | "disputed";

export interface LoreMetadata {
  id: string;
  type: LoreDocumentType;
  title: string;
  characterIds: readonly string[];
  eventIds: readonly string[];
  createdAt: number;
  provenance: Provenance;
  status: LoreStatus;
  verificationStatus: VerificationStatus;
  sourceReferences: readonly string[];
  tags: readonly string[];
}

export interface LoreDocument extends LoreMetadata {
  schemaVersion: PersonaSchemaVersion;
  content: string;
  modifiedAt: number;
  version: number;
}

export interface PersonaEvent {
  schemaVersion: PersonaSchemaVersion;
  id: string;
  timestamp: number;
  eventType: string;
  participants: readonly string[];
  description: string;
  observationIds: readonly string[];
  episodeIds: readonly string[];
  conceptIds: readonly string[];
  relatedLoreDocumentIds: readonly string[];
  evidenceRefs: readonly EvidenceReference[];
  provenance: Provenance;
  createdAt: number;
  modifiedAt: number;
  version: number;
  metadata: Record<string, string | number | boolean | null>;
}

export interface CharacterRelationship {
  schemaVersion: PersonaSchemaVersion;
  id: string;
  sourceCharacterId: string;
  targetCharacterId: string;
  relationshipType: string;
  attributes: Record<string, string | number | boolean | null>;
  eventIds: readonly string[];
  evidenceRefs: readonly EvidenceReference[];
  provenance: Provenance;
  confidence: number;
  supportStatus:
    | "supported"
    | "candidate"
    | "disputed"
    | "insufficient";
  createdAt: number;
  updatedAt: number;
  version: number;
  historicalChanges: readonly RelationshipChange[];
}

export interface RelationshipChange {
  changeId: string;
  changedAt: number;
  field: string;
  previousValue: unknown;
  newValue: unknown;
  reason: string;
  approvalId: string | null;
}

export interface RelationshipCollection {
  schemaVersion: PersonaSchemaVersion;
  relationships: readonly CharacterRelationship[];
}

export interface PersonaChangeSummary {
  changeId: string;
  changedAt: number;
  recordId: string;
  operation: string;
  field: string | null;
  reason: string;
  confidence: number;
  approvalId: string | null;
}

export type PersonaChangeOperation =
  | "update_character_field"
  | "update_relationship_attributes"
  | "create_relationship"
  | "append_lore";

export type PersonaChangeStatus =
  | "pending_human_approval"
  | "rejected"
  | "applied"
  | "rejected_stale"
  | "rolled_back";

export type PersonaChangeTargetType = "character" | "relationship" | "lore";

export interface PersonaChangeProposal {
  proposalId: string;
  schemaVersion: PersonaSchemaVersion;
  targetRecordId: string;
  targetType: PersonaChangeTargetType;
  operation: PersonaChangeOperation;
  targetField: string | null;
  previousValue: unknown;
  proposedValue: unknown;
  reason: string;
  supportingEvidenceRefs: readonly EvidenceReference[];
  relatedEventIds: readonly string[];
  proposedAt: number;
  confidence: number;
  supportStatus: AdaptivePersonality["supportStatus"];
  requestedAuthorizationLevel: "human_approval";
  expectedVersion: number;
  status: PersonaChangeStatus;
  modelGenerated: boolean;
}

export interface PersonaApproval {
  approvalId: string;
  proposalId: string;
  approvalKind: "human";
  approvedBy: string;
  approvedAt: number;
  expiresAt: number | null;
  scope: "persona_change";
  note?: string | null;
}

export interface PersonaChangeRecord {
  changeId: string;
  schemaVersion: PersonaSchemaVersion;
  changeType: "apply" | "rollback";
  proposalId: string | null;
  recordId: string;
  recordType: PersonaChangeTargetType;
  operation: PersonaChangeOperation;
  field: string | null;
  previousVersion: number;
  newVersion: number;
  previousValue: unknown;
  proposedValue: unknown;
  reason: string;
  supportingEvidenceRefs: readonly EvidenceReference[];
  relatedEventIds: readonly string[];
  approver: string;
  approvalId: string;
  changedAt: number;
  beforeSnapshotPath: string;
  afterSnapshotPath: string;
  status: "applied" | "rolled_back";
  rollbackOfChangeId: string | null;
}

export interface PersonaLoadResult<T> {
  ok: boolean;
  value: T | null;
  error: string | null;
  errors: string[];
}

export interface PersonaListingResult<T> {
  ok: boolean;
  items: T[];
  rejected: Array<{ file: string; error: string }>;
  limitations: string[];
}

export interface PersonaValidateResult {
  ok: boolean;
  valid: number;
  rejected: Array<{ file: string; error: string }>;
  errors: string[];
}