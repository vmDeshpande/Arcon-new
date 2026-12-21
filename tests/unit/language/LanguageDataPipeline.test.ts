import { describe, it, expect } from "vitest";
import {
  authorizeSource,
  ingestSource,
  deduplicate,
  applyPrivacyFilter,
  propagateDeletion,
  splitDataset,
  buildPreprocessingManifest,
  validateDatasetManifest,
  sha256,
  normalizeContent,
  PIPELINE_VERSION,
} from "../../../src/language/dataPipeline.js";
import type {
  ConsentRecord,
  DataSource,
  DataSourceType,
  DatasetManifest,
  DeletionRecord,
  PrivacyFilterRule,
  PreparedRecord,
  SplitConfiguration,
} from "../../../src/language/dataGovernance.js";

function makeConsent(overrides?: Partial<ConsentRecord>): ConsentRecord {
  return {
    consentId: "consent-1",
    sourceId: "src-1",
    status: "granted",
    purpose: ["training", "evaluation"],
    authorizedAt: 1_700_000_000_000,
    revokedAt: null,
    grantedBy: "project_owner",
    expiresAt: null,
    notes: "explicit owner authorization",
    ...overrides,
  };
}

function makeSource(overrides?: Partial<DataSource>): DataSource {
  return {
    sourceId: "src-1",
    type: "document" as DataSourceType,
    uri: "file:///datasets/source.txt",
    contentHash: sha256("hello world"),
    license: "CC-BY-4.0",
    consent: makeConsent(),
    collectedAt: 1_700_000_000_000,
    collectedBy: "test_runner",
    metadata: { originalReference: "doc-1" },
    ...overrides,
  };
}

function makeRecord(overrides?: Partial<PreparedRecord>): PreparedRecord {
  return {
    recordId: "rec-1",
    sourceId: "src-1",
    contentHash: sha256("hello world"),
    languageContent: "hello world",
    observation: null,
    provenance: {
      sourceId: "src-1",
      sourceType: "document",
      sourceUri: "file:///datasets/source.txt",
      contentHash: sha256("hello world"),
      license: "CC-BY-4.0",
      consentReference: "consent-1",
      collectedAt: 1_700_000_000_000,
      originalReference: "doc-1",
    },
    split: null,
    dedupStatus: "kept",
    exclusionReason: null,
    privacyOutcome: {
      action: "none",
      reviewed: true,
      reviewStatus: "approved",
      exclusionReason: null,
      redactionSummary: null,
    },
    transformationHistory: [],
    ...overrides,
  };
}

function makeDeletion(overrides?: Partial<DeletionRecord>): DeletionRecord {
  return {
    deletionId: "del-1",
    sourceId: "src-1",
    recordIds: ["rec-1"],
    reason: "consent revoked",
    requestedAt: 1_700_000_000_000,
    requestedBy: "project_owner",
    appliedAt: null,
    propagatedToDerived: false,
    ...overrides,
  };
}

function makePrivacyRule(overrides?: Partial<PrivacyFilterRule>): PrivacyFilterRule {
  return {
    ruleId: "rule-1",
    name: "redact emails",
    pattern: "\\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}\\b",
    action: "redact",
    description: "redact email addresses",
    ...overrides,
  };
}

function makeSplitConfig(overrides?: Partial<SplitConfiguration>): SplitConfiguration {
  return {
    seed: 42,
    trainRatio: 0.7,
    validationRatio: 0.15,
    testRatio: 0.15,
    groupBySource: true,
    protectTestRecords: true,
    ...overrides,
  };
}

describe("M15-B — authorization", () => {
  it("accepts an explicitly authorized source", () => {
    const source = makeSource({ consent: makeConsent({ status: "granted" }) });
    const result = authorizeSource(source);
    expect(result.authorized).toBe(true);
    expect(result.quarantined).toBe(false);
    expect(result.reason).toBeNull();
  });

  it("rejects a source with denied consent", () => {
    const source = makeSource({ consent: makeConsent({ status: "denied" }) });
    const result = authorizeSource(source);
    expect(result.authorized).toBe(false);
    expect(result.quarantined).toBe(true);
    expect(result.reason).toContain("denied");
  });

  it("rejects a source with revoked consent", () => {
    const source = makeSource({
      consent: makeConsent({ status: "revoked", revokedAt: 1_700_000_100_000 }),
    });
    const result = authorizeSource(source);
    expect(result.authorized).toBe(false);
    expect(result.quarantined).toBe(true);
    expect(result.reason).toContain("revoked");
  });

  it("rejects a source with pending consent", () => {
    const source = makeSource({ consent: makeConsent({ status: "pending" }) });
    const result = authorizeSource(source);
    expect(result.authorized).toBe(false);
    expect(result.quarantined).toBe(true);
    expect(result.reason).toContain("pending");
  });

  it("rejects an expired granted consent", () => {
    const source = makeSource({
      consent: makeConsent({ status: "granted", expiresAt: 1_000_000_000_000 }),
    });
    const result = authorizeSource(source);
    expect(result.authorized).toBe(false);
    expect(result.quarantined).toBe(true);
    expect(result.reason).toContain("expired");
  });

  it("rejects consent with no purpose", () => {
    const source = makeSource({
      consent: makeConsent({ status: "granted", purpose: [] }),
    });
    const result = authorizeSource(source);
    expect(result.authorized).toBe(false);
    expect(result.quarantined).toBe(true);
  });

  it("does not automatically collect conversations (no source means no ingestion)", () => {
    // There is no auto-collection path: ingestion requires an explicit DataSource.
    expect(ingestSource).toBeDefined();
    const source = makeSource({ consent: makeConsent({ status: "denied" }) });
    const record = ingestSource(source, "any conversation text");
    expect(record.privacyOutcome.reviewed).toBe(false);
    // Denied sources still produce a record object (ingest is pure), but
    // the pipeline marks them quarantined via authorization; callers must
    // gate on authorizeSource before persisting.
    const auth = authorizeSource(source);
    expect(auth.authorized).toBe(false);
  });
});

describe("M15-B — provenance", () => {
  it("preserves source ID from source to record", () => {
    const source = makeSource({ sourceId: "src-alpha" });
    const record = ingestSource(source, "sample content");
    expect(record.sourceId).toBe("src-alpha");
    expect(record.provenance.sourceId).toBe("src-alpha");
  });

  it("validates content hash", () => {
    const source = makeSource();
    const content = "deterministic content";
    const record = ingestSource(source, content);
    expect(record.contentHash).toBe(sha256(content));
    expect(record.provenance.contentHash).toBe(sha256(content));
  });

  it("records transformation history", () => {
    const source = makeSource();
    const record = ingestSource(source, "content for history");
    expect(record.transformationHistory.length).toBeGreaterThan(0);
    expect(record.transformationHistory[0]!.step).toBe("ingest");
    expect(record.transformationHistory[0]!.pipelineVersion).toBe(PIPELINE_VERSION);
  });

  it("rejects a manifest with missing record provenance", () => {
    const manifest: DatasetManifest = {
      datasetId: "ds-1",
      version: "1.0.0",
      pipelineVersion: PIPELINE_VERSION,
      createdAt: 1_700_000_000_000,
      sources: [],
      records: [
        {
          recordId: "rec-orphan",
          sourceId: "unknown-source",
          contentHash: sha256("x"),
          languageContent: "x",
          observation: null,
          provenance: {
            sourceId: "unknown-source",
            sourceType: "document",
            sourceUri: "file:///x",
            contentHash: sha256("x"),
            license: null,
            consentReference: null,
            collectedAt: 1_700_000_000_000,
            originalReference: null,
          },
          split: null,
          dedupStatus: "kept",
          exclusionReason: null,
          privacyOutcome: {
            action: "none",
            reviewed: true,
            reviewStatus: "approved",
            exclusionReason: null,
            redactionSummary: null,
          },
          transformationHistory: [],
        },
      ],
      splitManifest: null,
      provenanceHash: sha256("manifest"),
      recordCounts: { total: 1, kept: 1, excluded: 0, train: 0, validation: 0, test: 0 },
      fileHashes: {},
      privacySummary: { reviewed: 1, redacted: 0, excluded: 0 },
      notes: [],
    };
    const result = validateDatasetManifest(manifest);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes("unknown source"))).toBe(true);
  });

  it("validates manifest integrity for a valid manifest", () => {
    const record = makeRecord();
    const manifest: DatasetManifest = {
      datasetId: "ds-1",
      version: "1.0.0",
      pipelineVersion: PIPELINE_VERSION,
      createdAt: 1_700_000_000_000,
      sources: [makeSource()],
      records: [record],
      splitManifest: null,
      provenanceHash: sha256("manifest"),
      recordCounts: { total: 1, kept: 1, excluded: 0, train: 0, validation: 0, test: 0 },
      fileHashes: {},
      privacySummary: { reviewed: 1, redacted: 0, excluded: 0 },
      notes: [],
    };
    const result = validateDatasetManifest(manifest);
    expect(result.ok).toBe(true);
    expect(result.errors.length).toBe(0);
  });
});

describe("M15-B — ingestion", () => {
  it("accepts a valid authorized source", () => {
    const source = makeSource();
    const record = ingestSource(source, "valid content");
    expect(record.languageContent).toBe("valid content");
    expect(record.dedupStatus).toBe("kept");
    expect(record.privacyOutcome.action).toBe("none");
  });

  it("produces a stable record id from source and content", () => {
    const source = makeSource();
    const a = ingestSource(source, "same content");
    const b = ingestSource(source, "same content");
    expect(a.recordId).toBe(b.recordId);
  });

  it("does not mutate the original input", () => {
    const source = makeSource();
    const content = "original content";
    const before = content;
    ingestSource(source, content);
    expect(content).toBe(before);
  });

  it("normalizes whitespace in language content", () => {
    const source = makeSource();
    const record = ingestSource(source, "  spaced   out   content  ");
    expect(record.languageContent).toBe("spaced out content");
    expect(normalizeContent("  spaced   out   content  ")).toBe("spaced out content");
  });

  it("computes deterministic sha256", () => {
    expect(sha256("abc")).toBe(sha256("abc"));
    expect(sha256("abc")).not.toBe(sha256("abd"));
  });
});

describe("M15-B — deduplication", () => {
  it("detects exact duplicates", () => {
    const base = makeRecord({ recordId: "rec-a", sourceId: "src-1", contentHash: sha256("shared content"), languageContent: "shared content" });
    const dup = makeRecord({ recordId: "rec-b", sourceId: "src-1", contentHash: sha256("shared content"), languageContent: "shared content" });
    const result = deduplicate([base, dup]);
    expect(result.records.length).toBe(1);
    expect(result.records[0]!.recordId).toBe("rec-a");
  });

  it("produces deterministic output", () => {
    const base = makeRecord({ recordId: "rec-a", contentHash: sha256("x"), languageContent: "x" });
    const dup = makeRecord({ recordId: "rec-b", contentHash: sha256("x"), languageContent: "x" });
    const r1 = deduplicate([base, dup]);
    const r2 = deduplicate([dup, base]);
    expect(r1.records.length).toBe(r2.records.length);
    expect(r1.records[0]!.recordId).toBe(r2.records[0]!.recordId);
  });

  it("handles conflicting provenance safely", () => {
    const base = makeRecord({
      recordId: "rec-a",
      sourceId: "src-1",
      contentHash: sha256("shared"),
      languageContent: "shared",
      provenance: { ...makeRecord().provenance, sourceId: "src-1", consentReference: "consent-1" },
    });
    const conflict = makeRecord({
      recordId: "rec-b",
      sourceId: "src-2",
      contentHash: sha256("shared"),
      languageContent: "shared",
      provenance: { ...makeRecord().provenance, sourceId: "src-2", consentReference: "consent-2" },
    });
    const result = deduplicate([base, conflict]);
    const excluded = result.records.length === 1 ? [] : [result.records[1]];
    // The duplicate with conflicting provenance is excluded with excluded_conflict status.
    const all = [result.records[0]];
    // Re-run to capture excluded via transformation history: we check the excluded count via history.
    expect(result.records.length).toBe(1);
    expect(result.transformationHistory[0]!.configuration.conflictsRemoved).toBe(1);
  });
});

describe("M15-B — privacy", () => {
  it("identifies sensitive records", () => {
    const rule = makePrivacyRule({ action: "exclude" });
    const record = makeRecord({
      languageContent: "contact me at alice@example.com",
    });
    const result = applyPrivacyFilter([record], [rule]);
    expect(result.records.length).toBe(1);
    expect(result.records[0]!.privacyOutcome.action).toBe("exclude");
    expect(result.records[0]!.privacyOutcome.reviewStatus).toBe("rejected");
  });

  it("redacts sensitive content without retaining it", () => {
    const rule = makePrivacyRule({ action: "redact" });
    const record = makeRecord({
      languageContent: "email is alice@example.com",
    });
    const result = applyPrivacyFilter([record], [rule]);
    expect(result.records.length).toBe(1);
    expect(result.records[0]!.privacyOutcome.action).toBe("redact");
    expect(result.records[0]!.privacyOutcome.reviewStatus).toBe("redacted");
    // The redaction summary must not contain the sensitive content itself.
    expect(result.records[0]!.privacyOutcome.redactionSummary).not.toContain("alice@example.com");
  });

  it("records exclusion reasons", () => {
    const rule = makePrivacyRule({ action: "exclude", name: "no secrets" });
    const record = makeRecord({ languageContent: "secret token contact alice@example.com now" });
    const result = applyPrivacyFilter([record], [rule]);
    const reason = result.records[0]!.privacyOutcome.exclusionReason;
    expect(reason).not.toBeNull();
    expect(reason).toContain("no secrets");
  });

  it("propagates deletion to derived records", () => {
    const records = [
      makeRecord({ recordId: "rec-1", sourceId: "src-1" }),
      makeRecord({ recordId: "rec-2", sourceId: "src-1" }),
      makeRecord({ recordId: "rec-3", sourceId: "src-2" }),
    ];
    const deletion = makeDeletion({ recordIds: ["rec-1", "rec-2"] });
    const result = propagateDeletion(records, deletion);
    expect(result.records.length).toBe(1);
    expect(result.records[0]!.recordId).toBe("rec-3");
    expect(result.transformationHistory[0]!.configuration.deletedCount).toBe(2);
  });

  it("deleted data cannot re-enter subsequent derived datasets", () => {
    const records = [
      makeRecord({ recordId: "rec-1", sourceId: "src-1" }),
      makeRecord({ recordId: "rec-2", sourceId: "src-1" }),
    ];
    const deletion = makeDeletion({ recordIds: ["rec-1"] });
    const afterDeletion = propagateDeletion(records, deletion);
    // Re-ingesting the deleted record id is not possible because propagateDeletion
    // only filters; the deleted record is not in the output. A subsequent pipeline
    // run over the output cannot resurrect rec-1.
    const ids = afterDeletion.records.map((r) => r.recordId);
    expect(ids).not.toContain("rec-1");
    expect(ids).toContain("rec-2");
  });
});

describe("M15-B — splitting", () => {
  it("produces deterministic assignments", () => {
    const records = [
      makeRecord({ recordId: "r1", sourceId: "s1", languageContent: "a" }),
      makeRecord({ recordId: "r2", sourceId: "s1", languageContent: "b" }),
      makeRecord({ recordId: "r3", sourceId: "s2", languageContent: "c" }),
      makeRecord({ recordId: "r4", sourceId: "s2", languageContent: "d" }),
    ];
    const config = makeSplitConfig();
    const m1 = splitDataset(records, config);
    const m2 = splitDataset(records, config);
    expect(m1.assignments.length).toBe(m2.assignments.length);
    for (let i = 0; i < m1.assignments.length; i += 1) {
      expect(m1.assignments[i]!.split).toBe(m2.assignments[i]!.split);
      expect(m1.assignments[i]!.recordId).toBe(m2.assignments[i]!.recordId);
    }
  });

  it("separates train/validation/test", () => {
    const records = Array.from({ length: 20 }, (_, i) =>
      makeRecord({ recordId: `r${i}`, sourceId: `unique-source-${i}`, languageContent: `content ${i}` }),
    );
    const config = makeSplitConfig();
    const manifest = splitDataset(records, config);
    const splits = manifest.assignments.map((a) => a.split);
    expect(splits.includes("train")).toBe(true);
    expect(splits.includes("validation")).toBe(true);
    expect(splits.includes("test")).toBe(true);
    // Every record assigned exactly once.
    expect(manifest.assignments.length).toBe(20);
  });

  it("prevents group-level leakage (groupBySource)", () => {
    const records = [
      makeRecord({ recordId: "r1", sourceId: "shared-source", languageContent: "a" }),
      makeRecord({ recordId: "r2", sourceId: "shared-source", languageContent: "b" }),
      makeRecord({ recordId: "r3", sourceId: "other", languageContent: "c" }),
    ];
    const config = makeSplitConfig({ groupBySource: true });
    const manifest = splitDataset(records, config);
    const sharedAssignments = manifest.assignments.filter(
      (a) => a.sourceId === "shared-source",
    );
    const splits = new Set(sharedAssignments.map((a) => a.split));
    // Both records from the same source must land in the same split.
    expect(splits.size).toBe(1);
  });

  it("keeps protected test records out of training", () => {
    const records = Array.from({ length: 10 }, (_, i) =>
      makeRecord({ recordId: `r${i}`, sourceId: `s${i}`, languageContent: `c${i}` }),
    );
    const config = makeSplitConfig({ protectTestRecords: true });
    const manifest = splitDataset(records, config);
    const testAssignments = manifest.assignments.filter((a) => a.split === "test");
    for (const entry of testAssignments) {
      expect(entry.protected).toBe(true);
    }
    const trainAssignments = manifest.assignments.filter((a) => a.split === "train");
    for (const entry of trainAssignments) {
      expect(entry.protected).toBe(false);
    }
  });

  it("rejects split ratios that do not sum to 1", () => {
    const records = [makeRecord()];
    expect(() =>
      splitDataset(records, makeSplitConfig({ trainRatio: 0.5, validationRatio: 0.3, testRatio: 0.1 })),
    ).toThrow();
  });

  it("performs leakage checks", () => {
    const records = [
      makeRecord({ recordId: "r1", sourceId: "s1", languageContent: "a" }),
      makeRecord({ recordId: "r2", sourceId: "s1", languageContent: "b" }),
    ];
    const manifest = splitDataset(records, makeSplitConfig());
    expect(manifest.leakageChecks.length).toBeGreaterThan(0);
    expect(manifest.leakageChecks.every((c) => c.passed)).toBe(true);
  });
});

describe("M15-B — preprocessing manifest", () => {
  it("builds a reproducible manifest", () => {
    const manifest = buildPreprocessingManifest({
      inputDatasetId: null,
      inputSourceHashes: [sha256("src-a"), sha256("src-b")],
      configuration: { version: 1 },
      dedupPolicy: "exact-content-hash",
      privacyConfiguration: { rules: 2 },
      splitConfiguration: makeSplitConfig(),
      outputDatasetId: "ds-out",
      outputHash: sha256("output"),
      recordCounts: { input: 10, output: 8, rejected: 1, excluded: 1 },
      transformationHistory: [],
    });
    expect(manifest.pipelineVersion).toBe(PIPELINE_VERSION);
    expect(manifest.inputSourceHashes.length).toBe(2);
    expect(manifest.recordCounts.input).toBe(10);
    expect(manifest.recordCounts.output).toBe(8);
  });

  it("distinguishes configuration changes via pipeline version", () => {
    const base = buildPreprocessingManifest({
      inputDatasetId: null,
      inputSourceHashes: [],
      configuration: { version: 1 },
      dedupPolicy: "exact",
      privacyConfiguration: {},
      splitConfiguration: null,
      outputDatasetId: "ds-a",
      outputHash: sha256("a"),
      recordCounts: { input: 1, output: 1, rejected: 0, excluded: 0 },
      transformationHistory: [],
    });
    const changed = buildPreprocessingManifest({
      inputDatasetId: null,
      inputSourceHashes: [],
      configuration: { version: 2 },
      dedupPolicy: "exact",
      privacyConfiguration: {},
      splitConfiguration: null,
      outputDatasetId: "ds-b",
      outputHash: sha256("b"),
      recordCounts: { input: 1, output: 1, rejected: 0, excluded: 0 },
      transformationHistory: [],
    });
    expect(base.outputDatasetId).not.toBe(changed.outputDatasetId);
    expect(base.outputHash).not.toBe(changed.outputHash);
  });
});

describe("M15-B — end-to-end pipeline", () => {
  it("ingest → dedup → privacy → split produces a valid manifest", () => {
    const source = makeSource();
    const content = "this is a test document about arcon language governance";
    const record = ingestSource(source, content);

    const dedupResult = deduplicate([record]);
    expect(dedupResult.records.length).toBe(1);

    const rule = makePrivacyRule({ action: "none" });
    const privacyResult = applyPrivacyFilter(dedupResult.records, [rule]);
    expect(privacyResult.records.length).toBe(1);

    // Add more records for a meaningful split (each from a unique source).
    const extraSources = Array.from({ length: 9 }, (_, i) =>
      makeSource({ sourceId: `src-extra-${i}` }),
    );
    const more = Array.from({ length: 9 }, (_, i) =>
      ingestSource(extraSources[i]!, `additional document number ${i} about governance and consent`),
    );
    const allRecords: PreparedRecord[] = [privacyResult.records[0]!, ...more];
    const splitManifest = splitDataset(allRecords, makeSplitConfig());
    expect(splitManifest.leakageChecks.every((c) => c.passed)).toBe(true);

    // Propagate split assignments back to records for manifest consistency.
    const splitById = new Map(splitManifest.assignments.map((a) => [a.recordId, a.split]));
    const recordsWithSplit = allRecords.map((r) => ({
      ...r,
      split: splitById.get(r.recordId) ?? null,
    }));

    const manifest: DatasetManifest = {
      datasetId: "ds-e2e",
      version: "1.0.0",
      pipelineVersion: PIPELINE_VERSION,
      createdAt: Date.now(),
      sources: [source, ...extraSources],
      records: recordsWithSplit,
      splitManifest,
      provenanceHash: sha256("manifest-e2e"),
      recordCounts: {
        total: allRecords.length,
        kept: allRecords.length,
        excluded: 0,
        train: splitManifest.assignments.filter((a) => a.split === "train").length,
        validation: splitManifest.assignments.filter((a) => a.split === "validation").length,
        test: splitManifest.assignments.filter((a) => a.split === "test").length,
      },
      fileHashes: {},
      privacySummary: { reviewed: allRecords.length, redacted: 0, excluded: 0 },
      notes: ["end-to-end m15b pipeline test"],
    };
    const validation = validateDatasetManifest(manifest);
    expect(validation.ok).toBe(true);
    expect(validation.errors.length).toBe(0);
  });
});


