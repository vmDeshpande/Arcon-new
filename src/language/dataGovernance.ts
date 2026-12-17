// M15-B — Language data governance contracts.
//
// Typed structures for consent-aware data collection, provenance,
// deduplication, privacy filtering, deletion, dataset splitting, and
// reproducible preprocessing. All structures are plain, readonly,
// serializable TypeScript data. Reuses M15-A contracts (`LanguageObservation`,
// `EvidenceReference`) without duplicating them.

import type { LanguageObservation } from "./types.js";

// ---------------------------------------------------------------------------
// Source consent and authorization
// ---------------------------------------------------------------------------

export type DataSourceType =
  | "document"
  | "code"
  | "synthetic"
  | "external_dataset"
  | "user_provided";

export type ConsentStatus = "granted" | "revoked" | "pending" | "denied";

export interface ConsentRecord {
  readonly consentId: string;
  readonly sourceId: string;
  readonly status: ConsentStatus;
  readonly purpose: readonly string[];
  readonly authorizedAt: number | null;
  readonly revokedAt: number | null;
  readonly grantedBy: string | null;
  readonly expiresAt: number | null;
  readonly notes: string | null;
}

export interface DataSource {
  readonly sourceId: string;
  readonly type: DataSourceType;
  readonly uri: string;
  readonly contentHash: string;
  readonly license: string | null;
  readonly consent: ConsentRecord;
  readonly collectedAt: number;
  readonly collectedBy: string;
  readonly metadata: Record<string, unknown>;
}

export interface AuthorizationResult {
  readonly authorized: boolean;
  readonly reason: string | null;
  readonly quarantined: boolean;
}

// ---------------------------------------------------------------------------
// Provenance
// ---------------------------------------------------------------------------

export interface SourceProvenance {
  readonly sourceId: string;
  readonly sourceType: DataSourceType;
  readonly sourceUri: string;
  readonly contentHash: string;
  readonly license: string | null;
  readonly consentReference: string | null;
  readonly collectedAt: number;
  readonly originalReference: string | null;
}

export interface TransformationRecord {
  readonly step:
    | "ingest"
    | "deduplicate"
    | "privacy_filter"
    | "split"
    | "preprocess";
  readonly pipelineVersion: string;
  readonly appliedAt: number;
  readonly inputHash: string;
  readonly outputHash: string;
  readonly recordCountIn: number;
  readonly recordCountOut: number;
  readonly configuration: Record<string, unknown>;
  readonly notes: string | null;
}

// ---------------------------------------------------------------------------
// Pipeline records
// ---------------------------------------------------------------------------

export type SplitAssignment = "train" | "validation" | "test";

export type DedupStatus = "kept" | "excluded_duplicate" | "excluded_conflict";

export type PrivacyAction = "none" | "redact" | "exclude";

export interface PrivacyOutcome {
  readonly action: PrivacyAction;
  readonly reviewed: boolean;
  readonly reviewStatus:
    | "approved"
    | "rejected"
    | "pending_review"
    | "redacted";
  readonly exclusionReason: string | null;
  readonly redactionSummary: string | null;
}

export interface DeletionRecord {
  readonly deletionId: string;
  readonly sourceId: string;
  readonly recordIds: readonly string[];
  readonly reason: string;
  readonly requestedAt: number;
  readonly requestedBy: string;
  readonly appliedAt: number | null;
  readonly propagatedToDerived: boolean;
}

export interface PreparedRecord {
  readonly recordId: string;
  readonly sourceId: string;
  readonly contentHash: string;
  readonly languageContent: string;
  readonly observation: LanguageObservation | null;
  readonly provenance: SourceProvenance;
  readonly split: SplitAssignment | null;
  readonly dedupStatus: DedupStatus;
  readonly exclusionReason: string | null;
  readonly privacyOutcome: PrivacyOutcome;
  readonly transformationHistory: readonly TransformationRecord[];
}

// ---------------------------------------------------------------------------
// Splitting
// ---------------------------------------------------------------------------

export interface SplitConfiguration {
  readonly seed: number;
  readonly trainRatio: number;
  readonly validationRatio: number;
  readonly testRatio: number;
  readonly groupBySource: boolean;
  readonly protectTestRecords: boolean;
}

export interface SplitManifest {
  readonly datasetId: string;
  readonly pipelineVersion: string;
  readonly configuration: SplitConfiguration;
  readonly assignments: readonly SplitAssignmentEntry[];
  readonly leakageChecks: readonly LeakageCheck[];
}

export interface SplitAssignmentEntry {
  readonly recordId: string;
  readonly sourceId: string;
  readonly groupId: string | null;
  readonly split: SplitAssignment;
  readonly protected: boolean;
}

export interface LeakageCheck {
  readonly check: string;
  readonly passed: boolean;
  readonly detail: string | null;
}

// ---------------------------------------------------------------------------
// Dataset manifest and preprocessing
// ---------------------------------------------------------------------------

export interface DatasetManifest {
  readonly datasetId: string;
  readonly version: string;
  readonly pipelineVersion: string;
  readonly createdAt: number;
  readonly sources: readonly DataSource[];
  readonly records: readonly PreparedRecord[];
  readonly splitManifest: SplitManifest | null;
  readonly provenanceHash: string;
  readonly recordCounts: {
    readonly total: number;
    readonly kept: number;
    readonly excluded: number;
    readonly train: number;
    readonly validation: number;
    readonly test: number;
  };
  readonly fileHashes: Record<string, string>;
  readonly privacySummary: {
    readonly reviewed: number;
    readonly redacted: number;
    readonly excluded: number;
  };
  readonly notes: readonly string[];
}

export interface PreprocessingManifest {
  readonly pipelineVersion: string;
  readonly ranAt: number;
  readonly inputDatasetId: string | null;
  readonly inputSourceHashes: readonly string[];
  readonly configuration: Record<string, unknown>;
  readonly dedupPolicy: string;
  readonly privacyConfiguration: Record<string, unknown>;
  readonly splitConfiguration: SplitConfiguration | null;
  readonly outputDatasetId: string;
  readonly outputHash: string;
  readonly recordCounts: {
    readonly input: number;
    readonly output: number;
    readonly rejected: number;
    readonly excluded: number;
  };
  readonly transformationHistory: readonly TransformationRecord[];
}

// ---------------------------------------------------------------------------
// Privacy rules
// ---------------------------------------------------------------------------

export interface PrivacyFilterRule {
  readonly ruleId: string;
  readonly name: string;
  readonly pattern: string;
  readonly action: PrivacyAction;
  readonly description: string;
}

// ---------------------------------------------------------------------------
// Ingestion result
// ---------------------------------------------------------------------------

export interface IngestionResult {
  readonly record: PreparedRecord | null;
  readonly accepted: boolean;
  readonly rejectionReason: string | null;
}

// ---------------------------------------------------------------------------
// Pipeline result
// ---------------------------------------------------------------------------

export interface PipelineResult {
  readonly records: readonly PreparedRecord[];
  readonly transformationHistory: readonly TransformationRecord[];
}
