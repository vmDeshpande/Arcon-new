import type {
  Episode,
  EpisodesAfterTimestampResult,
} from "../../memory/EpisodicMemory.js";
import type { DecisionResult, SequenceContinuity } from "./types.js";

// M14c-B TemporalEvidenceAdapter: bounded, read-only retrieval of episodes
// strictly after a decision-time cutoff, for later outcome evaluation
// (M14c-C). This module prepares trustworthy subsequent evidence only; it
// registers no pending decision, executes no intention, creates no goal and
// modifies no store. M14a EvidenceRetriever semantics are unchanged.
//
// Timestamp contract (verified against the current codebase):
// - The canonical episode timestamp is Episode.timestamp, copied unchanged
//   from Observation.timestamp at record time and stored in the numeric
//   `timestamp` column of EpisodicMemory. There is no unit field anywhere in
//   Episode/Observation storage: values are plain finite numbers preserved
//   exactly as supplied (in practice epoch milliseconds when observations
//   are stamped with Date.now(), but the schema enforces no unit and no
//   integer rounding). This adapter therefore validates "finite number" —
//   the same invariant EpisodicMemory.record() and OutcomeEvaluator apply —
//   and never converts between units.
// - The decision cutoff is DecisionResult.createdAt. In the integrated
//   M14c-A runtime, CognitiveRuntimeAdapter constructs DecisionSystem with a
//   monotonic observation-timestamp clock, so createdAt is in the same
//   observation-timestamp domain as Episode.timestamp and the comparison is
//   sound. A standalone DecisionSystem defaults to Date.now(); its
//   createdAt is compatible only when observations use that same clock
//   domain. Callers must pass cutoffs in the observation-timestamp domain;
//   an explicit non-observation domain is rejected rather than converted,
//   and a missing/invalid cutoff is never replaced with the wall clock.
//
// Eligibility is strict: episode.timestamp > cutoff. Episodes at or before
// the cutoff are ineligible outcome evidence. The strict comparison is
// applied in the storage query and re-validated at this adapter boundary.
//
// Ordering is (timestamp ASC, id ASC): the storage range-query order,
// re-applied here so output is deterministic regardless of source order.
// `id` is only a deterministic tie-breaker for equal timestamps; it does not
// establish causal order between equal-time episodes, and distinct ids with
// equal timestamps are all retained.
//
// Continuity semantics (reusing M14b SequenceContinuity):
// - "contiguous": the complete stored interval (cutoff, infinity) was
//   retrieved within the limit — the storage scan reported no more raw rows
//   beyond the limit, no malformed rows were dropped, and boundary
//   validation found no invalid, duplicate, or at/before-cutoff episodes.
//   This proves completeness of the stored episode sequence after the
//   cutoff at query time; it does not prove observations were never lost
//   before recording, and timestamp gaps alone do not break it (adjacency
//   means consecutive stored episodes, as OutcomeEvaluator defines it).
// - "filtered": retrieval is known to be a subset of the eligible interval
//   because the limit truncated the scan. Returned episodes are still
//   strictly-after-cutoff evidence, but adjacency must not be trusted.
// - "unknown": completeness cannot be established — malformed rows were
//   dropped, invalid/duplicate/at-or-before-cutoff episodes surfaced at the
//   boundary, or the source returned incomplete scan metadata. A sorted
//   list is never, by itself, treated as proof of continuity.
//
// Retrieval is bounded end to end: the storage scan applies SQL LIMIT
// (limit + 1 probe row), the caller limit is validated against a hard
// maximum, and the adapter never loads full history to slice afterwards.

export const TEMPORAL_EVIDENCE_TIMESTAMP_DOMAIN = "observation-timestamp";
export const TEMPORAL_EVIDENCE_DEFAULT_LIMIT = 100;
export const TEMPORAL_EVIDENCE_MAX_LIMIT = 1000;

export interface TemporalEpisodeSource {
  getEpisodesAfterTimestamp(
    cutoff: number,
    options: { limit: number },
  ): EpisodesAfterTimestampResult;
}

export interface TemporalEvidenceRequest {
  cutoff: number;
  domain?: string;
  limit?: number;
}

export interface TemporalEvidenceDiagnostics {
  duplicateEpisodeIds: string[];
  invalidTimestampEpisodeIds: string[];
  excludedAtOrBeforeCutoffEpisodeIds: string[];
  invalidEpisodeCount: number;
  malformedDroppedCount: number;
  scannedRowCount: number;
}

export interface TemporalEvidenceResult {
  episodes: Episode[];
  cutoff: number;
  timestampDomain: typeof TEMPORAL_EVIDENCE_TIMESTAMP_DOMAIN;
  continuity: SequenceContinuity;
  limit: number;
  limitReached: boolean;
  diagnostics: TemporalEvidenceDiagnostics;
  limitations: string[];
}

export class TemporalEvidenceAdapter {
  private readonly source: TemporalEpisodeSource;

  constructor(source: TemporalEpisodeSource) {
    if (
      !source ||
      typeof source !== "object" ||
      typeof source.getEpisodesAfterTimestamp !== "function"
    ) {
      throw new Error(
        "TemporalEvidenceAdapter requires an episode source with getEpisodesAfterTimestamp().",
      );
    }
    this.source = source;
  }

  retrieveAfterCutoff(request: TemporalEvidenceRequest): TemporalEvidenceResult {
    if (!request || typeof request !== "object") {
      throw new Error("TemporalEvidenceAdapter requires a request object with a cutoff.");
    }
    this.validateDomain(request.domain);
    const cutoff = this.validateCutoff(request.cutoff);
    const limit = this.validateLimit(request.limit);

    let scan: EpisodesAfterTimestampResult;
    try {
      scan = this.source.getEpisodesAfterTimestamp(cutoff, { limit });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`TemporalEvidenceAdapter episode retrieval failed: ${message}`);
    }

    return this.buildResult(cutoff, limit, scan);
  }

  // Convenience for the decision-shaped input M14c-C will supply. The
  // decision's createdAt must be in the observation-timestamp domain (see
  // the module contract above); it is used exactly as recorded.
  retrieveAfterDecision(
    decision: Pick<DecisionResult, "createdAt">,
    options: { limit?: number; domain?: string } = {},
  ): TemporalEvidenceResult {
    if (!decision || typeof decision !== "object") {
      throw new Error("TemporalEvidenceAdapter.retrieveAfterDecision requires a decision object.");
    }
    const request: TemporalEvidenceRequest = { cutoff: decision.createdAt };
    if (options.domain !== undefined) request.domain = options.domain;
    if (options.limit !== undefined) request.limit = options.limit;
    return this.retrieveAfterCutoff(request);
  }

  private buildResult(
    cutoff: number,
    limit: number,
    scan: EpisodesAfterTimestampResult,
  ): TemporalEvidenceResult {
    const limitations: string[] = [
      `Only episodes with timestamps strictly greater than the cutoff ${cutoff} are returned as subsequent evidence; episodes at or before it are ineligible.`,
      "Ordering is (timestamp ASC, id ASC); the id tie-breaker makes equal-timestamp output deterministic and does not imply causal order between equal-time episodes.",
    ];

    if (!scan || typeof scan !== "object" || !Array.isArray(scan.episodes)) {
      limitations.push(
        "Episode source returned a malformed scan result; no episodes are reported and continuity is unknown.",
      );
      return {
        episodes: [],
        cutoff,
        timestampDomain: TEMPORAL_EVIDENCE_TIMESTAMP_DOMAIN,
        continuity: "unknown",
        limit,
        limitReached: false,
        diagnostics: {
          duplicateEpisodeIds: [],
          invalidTimestampEpisodeIds: [],
          excludedAtOrBeforeCutoffEpisodeIds: [],
          invalidEpisodeCount: 0,
          malformedDroppedCount: 0,
          scannedRowCount: 0,
        },
        limitations,
      };
    }

    const metadata = this.readScanMetadata(scan);
    if (!metadata.complete) {
      limitations.push(
        "Episode source scan metadata is missing or invalid; completeness cannot be established, so continuity is unknown.",
      );
    }

    const invalidTimestampEpisodeIds = new Set<string>();
    const excludedAtOrBeforeCutoffEpisodeIds = new Set<string>();
    let invalidEpisodeCount = 0;
    const candidates: Episode[] = [];

    for (const episode of scan.episodes) {
      if (
        !episode ||
        typeof episode !== "object" ||
        typeof episode.id !== "string" ||
        episode.id.length === 0
      ) {
        invalidEpisodeCount += 1;
        continue;
      }
      if (typeof episode.timestamp !== "number" || !Number.isFinite(episode.timestamp)) {
        invalidTimestampEpisodeIds.add(episode.id);
        continue;
      }
      if (episode.timestamp <= cutoff) {
        excludedAtOrBeforeCutoffEpisodeIds.add(episode.id);
        continue;
      }
      candidates.push(episode);
    }

    candidates.sort(
      (a, b) => a.timestamp - b.timestamp || a.id.localeCompare(b.id),
    );

    const seenIds = new Set<string>();
    const duplicateEpisodeIds = new Set<string>();
    const deduped: Episode[] = [];
    for (const episode of candidates) {
      if (seenIds.has(episode.id)) {
        duplicateEpisodeIds.add(episode.id);
        continue;
      }
      seenIds.add(episode.id);
      deduped.push(episode);
    }

    const slicedOff = deduped.length > limit;
    const truncated = slicedOff || metadata.hasMore === true;
    const episodes = deduped.slice(0, limit).map((e) => structuredClone(e));

    const uncertain =
      !metadata.complete ||
      metadata.malformedDroppedCount > 0 ||
      invalidEpisodeCount > 0 ||
      invalidTimestampEpisodeIds.size > 0 ||
      excludedAtOrBeforeCutoffEpisodeIds.size > 0 ||
      duplicateEpisodeIds.size > 0;

    if (metadata.malformedDroppedCount > 0) {
      limitations.push(
        `${metadata.malformedDroppedCount} stored episode row(s) after the cutoff were malformed and dropped by deserialization; the surviving sequence is not a proven complete history.`,
      );
    }
    if (invalidTimestampEpisodeIds.size > 0) {
      limitations.push(
        `Episode(s) with missing or non-finite timestamps were excluded and never coerced to a valid time: ${[...invalidTimestampEpisodeIds].sort().join(", ")}.`,
      );
    }
    if (invalidEpisodeCount > 0) {
      limitations.push(
        `${invalidEpisodeCount} episode entries(s) without a valid non-empty string id were excluded; completeness is therefore unknown.`,
      );
    }
    if (excludedAtOrBeforeCutoffEpisodeIds.size > 0) {
      limitations.push(
        `Episode source returned episode(s) at or before the cutoff despite the strict storage filter (${[...excludedAtOrBeforeCutoffEpisodeIds].sort().join(", ")}); they were excluded and continuity is unknown because the source contract was violated.`,
      );
    }
    if (duplicateEpisodeIds.size > 0) {
      limitations.push(
        `Duplicate episode id(s) were resolved deterministically (first in timestamp/id order retained): ${[...duplicateEpisodeIds].sort().join(", ")}; continuity is unknown because duplication may conceal conflicting storage records.`,
      );
    }
    if (truncated) {
      limitations.push(
        `Retrieval was truncated by the limit (${limit}); eligible stored episodes beyond the returned prefix may exist, so the result is a filtered prefix, not the complete chronological interval.`,
      );
    }

    const continuity: SequenceContinuity = uncertain
      ? "unknown"
      : truncated
        ? "filtered"
        : "contiguous";
    if (continuity === "contiguous") {
      limitations.push(
        "Continuity is contiguous: the storage scan established that the complete stored interval after the cutoff was retrieved within the limit, with no dropped, truncated, invalid, or duplicate records. This concerns stored episodes only and does not prove observations were never lost before recording.",
      );
    }

    return {
      episodes,
      cutoff,
      timestampDomain: TEMPORAL_EVIDENCE_TIMESTAMP_DOMAIN,
      continuity,
      limit,
      limitReached: truncated,
      diagnostics: {
        duplicateEpisodeIds: [...duplicateEpisodeIds].sort(),
        invalidTimestampEpisodeIds: [...invalidTimestampEpisodeIds].sort(),
        excludedAtOrBeforeCutoffEpisodeIds: [...excludedAtOrBeforeCutoffEpisodeIds].sort(),
        invalidEpisodeCount,
        malformedDroppedCount: metadata.malformedDroppedCount,
        scannedRowCount: metadata.scannedRowCount,
      },
      limitations,
    };
  }

  private readScanMetadata(scan: EpisodesAfterTimestampResult): {
    complete: boolean;
    malformedDroppedCount: number;
    hasMore: boolean;
    scannedRowCount: number;
  } {
    const malformedValid =
      Number.isInteger(scan.malformedDroppedCount) && scan.malformedDroppedCount >= 0;
    const hasMoreValid = typeof scan.hasMore === "boolean";
    const scannedValid =
      Number.isInteger(scan.scannedRowCount) && scan.scannedRowCount >= 0;
    return {
      complete: malformedValid && hasMoreValid && scannedValid,
      malformedDroppedCount: malformedValid ? scan.malformedDroppedCount : 0,
      hasMore: hasMoreValid ? scan.hasMore : false,
      scannedRowCount: scannedValid ? scan.scannedRowCount : scan.episodes.length,
    };
  }

  private validateDomain(domain: string | undefined): void {
    if (domain === undefined || domain === null) return;
    if (domain !== TEMPORAL_EVIDENCE_TIMESTAMP_DOMAIN) {
      throw new Error(
        `TemporalEvidenceAdapter only supports the "${TEMPORAL_EVIDENCE_TIMESTAMP_DOMAIN}" domain (Episode.timestamp domain, preserved without conversion); received "${String(domain)}". Refusing to guess or convert between timestamp units.`,
      );
    }
  }

  private validateCutoff(cutoff: number): number {
    if (typeof cutoff !== "number" || !Number.isFinite(cutoff)) {
      throw new Error(
        "Temporal evidence cutoff must be a finite number in the observation-timestamp domain (typically DecisionResult.createdAt). Missing or invalid cutoffs are rejected; the wall clock is never substituted.",
      );
    }
    return cutoff;
  }

  private validateLimit(limit: number | undefined): number {
    if (limit === undefined || limit === null) return TEMPORAL_EVIDENCE_DEFAULT_LIMIT;
    if (!Number.isInteger(limit) || limit < 1 || limit > TEMPORAL_EVIDENCE_MAX_LIMIT) {
      throw new Error(
        `Temporal evidence limit must be an integer between 1 and ${TEMPORAL_EVIDENCE_MAX_LIMIT}.`,
      );
    }
    return limit;
  }
}
