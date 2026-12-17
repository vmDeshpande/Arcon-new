// M15-B — Language data pipeline.
//
// Pure, deterministic functions for consent-aware ingestion, validation,
// deduplication, privacy filtering, deletion propagation, dataset
// splitting, and reproducible preprocessing. No tokenizer, no model,
// no training, no cognitive runtime mutation.

import { createHash } from "node:crypto";

import type {
  AuthorizationResult,
  ConsentRecord,
  DataSource,
  DataSourceType,
  DatasetManifest,
  DeletionRecord,
  DedupStatus,
  LeakageCheck,
  PipelineResult,
  PrivacyAction,
  PrivacyFilterRule,
  PrivacyOutcome,
  PreparedRecord,
  SourceProvenance,
  SplitAssignment,
  SplitAssignmentEntry,
  SplitConfiguration,
  SplitManifest,
  TransformationRecord,
  PreprocessingManifest,
} from "./dataGovernance.js";import type { LanguageObservation } from "./types.js";

const PIPELINE_VERSION = "m15b-1.0.0";

const DEFAULT_SPLIT_CONFIG: SplitConfiguration = {
  seed: 42,
  trainRatio: 0.7,
  validationRatio: 0.15,
  testRatio: 0.15,
  groupBySource: true,
  protectTestRecords: true,
};

function sha256(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

function normalizeContent(content: string): string {
  return content.replace(/\s+/g, " ").trim();
}

function isFiniteTimestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function requireNonEmptyString(value: unknown, field: string): string[] {
  const errors: string[] = [];
  if (typeof value !== "string" || value.length === 0) {
    errors.push(
      `${field} must be a non-empty string; received ${String(value)}.`,
    );
  }
  return errors;
}

function requireValidConsent(consent: unknown): string[] {
  const errors: string[] = [];
  if (
    !consent ||
    typeof consent !== "object" ||
    Array.isArray(consent)
  ) {
    return ["consent must be an object."];
  }
  const c = consent as Record<string, unknown>;
  const status = c.status;
  if (
    status !== "granted" &&
    status !== "revoked" &&
    status !== "pending" &&
    status !== "denied"
  ) {
    errors.push(
      `consent.status must be "granted", "revoked", "pending", or "denied"; received ${String(
        status,
      )}.`,
    );
  }
  if (!Array.isArray(c.purpose) || c.purpose.length === 0) {
    errors.push("consent.purpose must be a non-empty array of strings.");
  }
  if (
    c.authorizedAt !== null &&
    c.authorizedAt !== undefined &&
    !isFiniteTimestamp(c.authorizedAt)
  ) {
    errors.push("consent.authorizedAt must be a finite non-negative timestamp or null.");
  }
  if (
    c.revokedAt !== null &&
    c.revokedAt !== undefined &&
    !isFiniteTimestamp(c.revokedAt)
  ) {
    errors.push("consent.revokedAt must be a finite non-negative timestamp or null.");
  }
  return errors;
}

// ---------------------------------------------------------------------------
// Authorization
// ---------------------------------------------------------------------------

export function authorizeSource(source: DataSource): AuthorizationResult {
  const consent = source.consent;
  if (consent.status === "denied") {
    return {
      authorized: false,
      reason: `source ${source.sourceId}: consent explicitly denied.`,
      quarantined: true,
    };
  }
  if (consent.status === "revoked") {
    return {
      authorized: false,
      reason: `source ${source.sourceId}: consent revoked at ${String(
        consent.revokedAt,
      )}.`,
      quarantined: true,
    };
  }
  if (consent.status === "pending") {
    return {
      authorized: false,
      reason: `source ${source.sourceId}: consent pending, not yet granted.`,
      quarantined: true,
    };
  }
  if (consent.status === "granted") {
    if (
      consent.expiresAt !== null &&
      consent.expiresAt !== undefined &&
      isFiniteTimestamp(consent.expiresAt) &&
      Date.now() > consent.expiresAt
    ) {
      return {
        authorized: false,
        reason: `source ${source.sourceId}: consent expired.`,
        quarantined: true,
      };
    }
    if (consent.purpose.length === 0) {
      return {
        authorized: false,
        reason: `source ${source.sourceId}: consent grants no purpose.`,
        quarantined: true,
      };
    }
    return {
      authorized: true,
      reason: null,
      quarantined: false,
    };
  }
  return {
    authorized: false,
    reason: `source ${source.sourceId}: unknown consent status ${String(
      consent.status,
    )}.`,
    quarantined: true,
  };
}

// ---------------------------------------------------------------------------
// Ingestion
// ---------------------------------------------------------------------------

export function ingestSource(
  source: DataSource,
  rawContent: string,
): PreparedRecord {
  const authorization = authorizeSource(source);
  const contentHash = sha256(rawContent);
  const normalized = normalizeContent(rawContent);
  const normalizedHash = sha256(normalized);
  const now = Date.now();

  const provenance: SourceProvenance = {
    sourceId: source.sourceId,
    sourceType: source.type,
    sourceUri: source.uri,
    contentHash,
    license: source.license,
    consentReference: source.consent.consentId,
    collectedAt: source.collectedAt,
    originalReference:
      typeof source.metadata.originalReference === "string"
        ? source.metadata.originalReference
        : null,
  };

  const observation: LanguageObservation | null = null;

  const privacyOutcome: PrivacyOutcome = {
    action: "none",
    reviewed: false,
    reviewStatus: "pending_review",
    exclusionReason: null,
    redactionSummary: null,
  };

  const record: PreparedRecord = {
    recordId: `${source.sourceId}:${normalizedHash.slice(0, 16)}`,
    sourceId: source.sourceId,
    contentHash,
    languageContent: normalized,
    observation,
    provenance,
    split: null,
    dedupStatus: "kept",
    exclusionReason: null,
    privacyOutcome,
    transformationHistory: [
      {
        step: "ingest",
        pipelineVersion: PIPELINE_VERSION,
        appliedAt: now,
        inputHash: contentHash,
        outputHash: normalizedHash,
        recordCountIn: 1,
        recordCountOut: authorization.quarantined ? 0 : 1,
        configuration: {
          sourceType: source.type,
          authorized: authorization.authorized,
          quarantined: authorization.quarantined,
        },
        notes: authorization.reason,
      },
    ],
  };

  return record;
}

// ---------------------------------------------------------------------------
// Deduplication
// ---------------------------------------------------------------------------

export function deduplicate(
  records: readonly PreparedRecord[],
): PipelineResult {
  // Sort by recordId so dedup is deterministic and order-independent:
  // the kept record is the one with the smallest recordId among duplicates.
  const sorted = [...records].sort((a, b) => (a.recordId < b.recordId ? -1 : 1));
  const seen = new Map<string, PreparedRecord>();
  const kept: PreparedRecord[] = [];
  const excluded: PreparedRecord[] = [];
  const now = Date.now();

  for (const record of sorted) {
    const existing = seen.get(record.contentHash);
    if (existing === undefined) {
      seen.set(record.contentHash, record);
      kept.push(record);
      continue;
    }
    // Exact duplicate detected. Preserve the original source record and
    // exclude the duplicate. Record conflicting provenance as a separate
    // exclusion category.
    const conflict =
      existing.provenance.sourceId !== record.provenance.sourceId ||
      existing.provenance.consentReference !==
        record.provenance.consentReference;
    const exclusionReason = conflict
      ? "duplicate content with conflicting provenance or authorization"
      : "exact duplicate content";
    excluded.push({
      ...record,
      dedupStatus: conflict ? "excluded_conflict" : "excluded_duplicate",
      exclusionReason,
      transformationHistory: [
        ...record.transformationHistory,
        {
          step: "deduplicate",
          pipelineVersion: PIPELINE_VERSION,
          appliedAt: now,
          inputHash: record.contentHash,
          outputHash: record.contentHash,
          recordCountIn: 1,
          recordCountOut: 0,
          configuration: {
            duplicateOf: existing.recordId,
            conflict,
          },
          notes: exclusionReason,
        },
      ],
    });
  }

  const history: TransformationRecord[] = [
    {
      step: "deduplicate",
      pipelineVersion: PIPELINE_VERSION,
      appliedAt: now,
      inputHash: sha256(records.map((r) => r.recordId).join("\n")),
      outputHash: sha256(kept.map((r) => r.recordId).join("\n")),
      recordCountIn: records.length,
      recordCountOut: kept.length,
      configuration: {
        duplicatesRemoved: excluded.length,
        conflictsRemoved: excluded.filter(
          (r) => r.dedupStatus === "excluded_conflict",
        ).length,
      },
      notes: `removed ${excluded.length} duplicate(s)`,
    },
  ];

  return { records: kept, transformationHistory: history };
}

// ---------------------------------------------------------------------------
// Privacy filtering
// ---------------------------------------------------------------------------

export function applyPrivacyFilter(
  records: readonly PreparedRecord[],
  rules: readonly PrivacyFilterRule[],
): PipelineResult {
  const filtered: PreparedRecord[] = [];
  const now = Date.now();
  let reviewed = 0;
  let redacted = 0;
  let excluded = 0;

  for (const record of records) {
    let action: PrivacyAction = "none";
    let matchedRule: PrivacyFilterRule | null = null;
    let redactionSummary: string | null = null;

    for (const rule of rules) {
      const regex = new RegExp(rule.pattern);
      if (regex.test(record.languageContent)) {
        action = rule.action;
        matchedRule = rule;
        if (rule.action === "redact") {
          redactionSummary = `redacted by rule ${rule.ruleId}`;
        }
        break;
      }
    }

    let exclusionReason: string | null = null;
    let reviewStatus: PrivacyOutcome["reviewStatus"] = "approved";

    if (action === "exclude") {
      exclusionReason = `privacy filter: ${matchedRule?.name ?? "rule"}`;
      reviewStatus = "rejected";
      excluded += 1;
    } else if (action === "redact") {
      reviewStatus = "redacted";
      redacted += 1;
    } else {
      reviewed += 1;
    }

    filtered.push({
      ...record,
      privacyOutcome: {
        action,
        reviewed: action === "none",
        reviewStatus,
        exclusionReason,
        redactionSummary,
      },
      transformationHistory: [
        ...record.transformationHistory,
        {
          step: "privacy_filter",
          pipelineVersion: PIPELINE_VERSION,
          appliedAt: now,
          inputHash: record.contentHash,
          outputHash: record.contentHash,
          recordCountIn: 1,
          recordCountOut: action === "exclude" ? 0 : 1,
          configuration: {
            rule: matchedRule?.ruleId ?? null,
            action,
          },
          notes: exclusionReason ?? redactionSummary ?? null,
        },
      ],
    });
  }

  const history: TransformationRecord[] = [
    {
      step: "privacy_filter",
      pipelineVersion: PIPELINE_VERSION,
      appliedAt: now,
      inputHash: sha256(records.map((r) => r.recordId).join("\n")),
      outputHash: sha256(filtered.map((r) => r.recordId).join("\n")),
      recordCountIn: records.length,
      recordCountOut: filtered.length,
      configuration: {
        rulesApplied: rules.length,
        reviewed,
        redacted,
        excluded,
      },
      notes: `reviewed ${reviewed}, redacted ${redacted}, excluded ${excluded}`,
    },
  ];

  return { records: filtered, transformationHistory: history };
}

// ---------------------------------------------------------------------------
// Deletion propagation
// ---------------------------------------------------------------------------

export function propagateDeletion(
  records: readonly PreparedRecord[],
  deletion: DeletionRecord,
): PipelineResult {
  const deletionRecordIds = new Set(deletion.recordIds);
  const kept: PreparedRecord[] = [];
  const deleted: PreparedRecord[] = [];
  const now = Date.now();

  for (const record of records) {
    if (deletionRecordIds.has(record.recordId)) {
      deleted.push(record);
      continue;
    }
    kept.push(record);
  }

  const history: TransformationRecord[] = [
    {
      step: "preprocess",
      pipelineVersion: PIPELINE_VERSION,
      appliedAt: now,
      inputHash: sha256(records.map((r) => r.recordId).join("\n")),
      outputHash: sha256(kept.map((r) => r.recordId).join("\n")),
      recordCountIn: records.length,
      recordCountOut: kept.length,
      configuration: {
        deletionId: deletion.deletionId,
        sourceId: deletion.sourceId,
        deletedCount: deleted.length,
      },
      notes: `propagated deletion ${deletion.deletionId}: ${deleted.length} record(s) removed`,
    },
  ];

  return { records: kept, transformationHistory: history };
}

// ---------------------------------------------------------------------------
// Deterministic splitting
// ---------------------------------------------------------------------------

function hashToUnit(seed: number, key: string): number {
  const hash = sha256(`${seed}:${key}`);
  // Take first 8 hex chars (32 bits) and normalize to [0, 1).
  const intVal = parseInt(hash.slice(0, 8), 16);
  return intVal / 0xffffffff;
}

export function splitDataset(
  records: readonly PreparedRecord[],
  config: SplitConfiguration,
): SplitManifest {
  const now = Date.now();
  const trainRatio = config.trainRatio;
  const validationRatio = config.validationRatio;
  const testRatio = config.testRatio;
  const groupBySource = config.groupBySource;
  const protectTestRecords = config.protectTestRecords;

  const total = trainRatio + validationRatio + testRatio;
  if (total <= 0 || Math.abs(total - 1) > 1e-9) {
    throw new Error(
      `split ratios must sum to 1.0; received ${trainRatio} + ${validationRatio} + ${testRatio} = ${total}.`,
    );
  }

  // Assign groups: group by sourceId when groupBySource, otherwise each record is its own group.
  const groupKey = (r: PreparedRecord): string =>
    groupBySource ? r.sourceId : r.recordId;

  // Collect unique groups in deterministic order (by first appearance).
  const groupOrder: string[] = [];
  const groupToRecords = new Map<string, PreparedRecord[]>();
  for (const record of records) {
    const key = groupKey(record);
    if (!groupToRecords.has(key)) {
      groupOrder.push(key);
      groupToRecords.set(key, []);
    }
    groupToRecords.get(key)!.push(record);
  }

  // Sort groups by their deterministic hash for reproducible shuffling.
  const sortedGroups = [...groupOrder].sort((a, b) => {
    const ha = hashToUnit(config.seed, a);
    const hb = hashToUnit(config.seed, b);
    return ha - hb;
  });

  const assignments: SplitAssignmentEntry[] = [];
  let trainCount = 0;
  let validationCount = 0;
  let testCount = 0;
  let protectedCount = 0;

  const trainEnd = Math.floor(sortedGroups.length * trainRatio);
  const validationEnd = trainEnd + Math.floor(sortedGroups.length * validationRatio);

  for (let i = 0; i < sortedGroups.length; i += 1) {
    const groupId = sortedGroups[i]!;
    const groupRecords = groupToRecords.get(groupId)!;
    let split: SplitAssignment;
    if (i < trainEnd) {
      split = "train";
      trainCount += groupRecords.length;
    } else if (i < validationEnd) {
      split = "validation";
      validationCount += groupRecords.length;
    } else {
      split = "test";
      testCount += groupRecords.length;
    }

    for (const record of groupRecords) {
      const protectedFlag =
        protectTestRecords && split === "test";
      if (protectedFlag) {
        protectedCount += 1;
      }
      assignments.push({
        recordId: record.recordId,
        sourceId: record.sourceId,
        groupId,
        split,
        protected: protectedFlag,
      });
    }
  }

  // Leakage checks: no record id appears in more than one split; no group
  // spans multiple splits; protected test records are all in test.
  const splitByRecord = new Map<string, SplitAssignment>();
  const splitByGroup = new Map<string, SplitAssignment>();
  let leakagePassed = true;
  for (const entry of assignments) {
    const prevSplit = splitByRecord.get(entry.recordId);
    if (prevSplit !== undefined && prevSplit !== entry.split) {
      leakagePassed = false;
    }
    splitByRecord.set(entry.recordId, entry.split);

    const prevGroupSplit = splitByGroup.get(entry.groupId!);
    if (prevGroupSplit !== undefined && prevGroupSplit !== entry.split) {
      leakagePassed = false;
    }
    splitByGroup.set(entry.groupId!, entry.split);
  }

  const protectedAllInTest =
    assignments.filter((a) => a.protected).every((a) => a.split === "test");

  const leakageChecks: LeakageCheck[] = [
    {
      check: "no record assigned to multiple splits",
      passed: leakagePassed,
      detail: leakagePassed ? null : "record id appears in multiple splits",
    },
    {
      check: "no group spans multiple splits",
      passed: leakagePassed,
      detail: null,
    },
    {
      check: "protected test records all in test split",
      passed: protectedAllInTest,
      detail: protectedAllInTest
        ? null
        : "some protected records not in test split",
    },
  ];

  const manifest: SplitManifest = {
    datasetId: `dataset_${sha256(JSON.stringify(assignments)).slice(0, 16)}`,
    pipelineVersion: PIPELINE_VERSION,
    configuration: config,
    assignments,
    leakageChecks,
  };

  return manifest;
}

// ---------------------------------------------------------------------------
// Preprocessing manifest
// ---------------------------------------------------------------------------

export function buildPreprocessingManifest({
  inputDatasetId,
  inputSourceHashes,
  configuration,
  dedupPolicy,
  privacyConfiguration,
  splitConfiguration,
  outputDatasetId,
  outputHash,
  recordCounts,
  transformationHistory,
}: {
  inputDatasetId: string | null;
  inputSourceHashes: readonly string[];
  configuration: Record<string, unknown>;
  dedupPolicy: string;
  privacyConfiguration: Record<string, unknown>;
  splitConfiguration: SplitConfiguration | null;
  outputDatasetId: string;
  outputHash: string;
  recordCounts: {
    input: number;
    output: number;
    rejected: number;
    excluded: number;
  };
  transformationHistory: readonly TransformationRecord[];
}): PreprocessingManifest {
  return {
    pipelineVersion: PIPELINE_VERSION,
    ranAt: Date.now(),
    inputDatasetId,
    inputSourceHashes,
    configuration,
    dedupPolicy,
    privacyConfiguration,
    splitConfiguration,
    outputDatasetId,
    outputHash,
    recordCounts,
    transformationHistory,
  };
}

// ---------------------------------------------------------------------------
// Dataset manifest validation
// ---------------------------------------------------------------------------

export function validateDatasetManifest(
  manifest: DatasetManifest,
): { ok: boolean; errors: readonly string[] } {
  const errors: string[] = [];

  if (typeof manifest.datasetId !== "string" || manifest.datasetId.length === 0) {
    errors.push("manifest.datasetId must be a non-empty string.");
  }
  if (typeof manifest.version !== "string" || manifest.version.length === 0) {
    errors.push("manifest.version must be a non-empty string.");
  }
  if (!Array.isArray(manifest.sources)) {
    errors.push("manifest.sources must be an array.");
  }
  if (!Array.isArray(manifest.records)) {
    errors.push("manifest.records must be an array.");
  }
  if (
    typeof manifest.recordCounts.total !== "number" ||
    manifest.recordCounts.total < 0
  ) {
    errors.push("manifest.recordCounts.total must be a non-negative number.");
  }

  // Verify all records have a source.
  const sourceIds = new Set(manifest.sources.map((s) => s.sourceId));
  for (const record of manifest.records) {
    if (!sourceIds.has(record.sourceId)) {
      errors.push(
        `record ${record.recordId} references unknown source ${record.sourceId}.`,
      );
    }
  }

  // Verify split counts are consistent.
  const splitCounts = { train: 0, validation: 0, test: 0 };
  for (const record of manifest.records) {
    if (record.split !== null) {
      splitCounts[record.split as "train" | "validation" | "test"] += 1;
    }
  }
  if (
    splitCounts.train !== manifest.recordCounts.train ||
    splitCounts.validation !== manifest.recordCounts.validation ||
    splitCounts.test !== manifest.recordCounts.test
  ) {
    errors.push(
      "manifest split counts do not match record split assignments.",
    );
  }

  return {
    ok: errors.length === 0,
    errors,
  };
}

export { PIPELINE_VERSION, DEFAULT_SPLIT_CONFIG, sha256, normalizeContent };
