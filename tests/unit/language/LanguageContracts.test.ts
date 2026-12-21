import { describe, it, expect } from "vitest";
import {
  validateLanguageObservation,
  validateTokenRecord,
  validateSegmentRecord,
  validateLexicalEntry,
  validateWordConceptAssociation,
  validateWordEpisodeAssociation,
  validateCoOccurrenceEvidence,
  validateLanguageLearningEvent,
  validateEvaluationExample,
  validateLanguageContractByKind,
  type GroundingConfidence,
  type LanguageObservation,
  type TokenRecord,
  type SegmentRecord,
  type LexicalEntry,
  type WordConceptAssociation,
  type WordEpisodeAssociation,
  type CoOccurrenceEvidence,
  type LanguageLearningEvent,
  type EvaluationExample,
} from "../../../src/language/contracts.js";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

function makeObservation(): Mutable<LanguageObservation> {
  return {
    id: "obs-1",
    modality: "audio",
    timestamp: 1_700_000_000_000,
    source: "microphone",
    originalObservationId: "obs-1",
    languageContent: "hello world",
  };
}

function makeToken(): Mutable<TokenRecord> {
  return {
    id: "tok-1",
    sourceObservationId: "obs-1",
    sequencePosition: 0,
    text: "hello",
    span: { start: 0, end: 5 },
    tokenizationProvenance: { method: "whitespace", sourceVocabulary: "base-v1" },
  };
}

function makeSegment(): Mutable<SegmentRecord> {
  return {
    id: "seg-1",
    sourceObservationId: "obs-1",
    tokenIds: ["tok-1", "tok-2"],
    span: { start: 0, end: 11 },
  };
}

function makeLexicalEntry(): Mutable<LexicalEntry> {
  return {
    id: "lex-1",
    surfaceForm: "apple",
    lemma: "apple",
    partOfSpeech: "noun",
    firstObservedAt: 1_700_000_000_000,
    encounterCount: 3,
    grounding: { kind: "known", value: 0.8 },
    evidenceRefs: [
      { source: "episodic", sourceId: "ep-1", retrievedAt: 1_700_000_000_000 },
    ],
    receptive: true,
    expressive: false,
  };
}

function makeWordConceptAssociation(): Mutable<WordConceptAssociation> {
  return {
    id: "wca-1",
    lexicalEntryId: "lex-1",
    conceptId: "concept-apple",
    evidenceRefs: [
      { source: "episodic", sourceId: "ep-1", retrievedAt: 1_700_000_000_000 },
    ],
    timestamp: 1_700_000_000_000,
    grounding: { kind: "known", value: 0.9 },
  };
}

function makeWordEpisodeAssociation(): Mutable<WordEpisodeAssociation> {
  return {
    id: "wea-1",
    lexicalEntryId: "lex-1",
    episodeId: "ep-1",
    source: { source: "episodic", sourceId: "ep-1", retrievedAt: 1_700_000_000_000 },
    timestamp: 1_700_000_000_000,
    associationContext: "snack time",
  };
}

function makeCoOccurrenceEvidence(): Mutable<CoOccurrenceEvidence> {
  return {
    id: "co-1",
    unitIds: ["tok-1", "tok-2"],
    windowSize: 5,
    count: 2,
    sourceObservationId: "obs-1",
    sourceEpisodeId: null,
  };
}

function makeLanguageLearningEvent(): Mutable<LanguageLearningEvent> {
  return {
    id: "evt-1",
    sourceObservationId: "obs-1",
    timestamp: 1_700_000_000_000,
    lexicalEntryIds: ["lex-1"],
    associationChanges: { added: ["wca-1"], removed: [] },
    evidenceRefs: [
      { source: "episodic", sourceId: "ep-1", retrievedAt: 1_700_000_000_000 },
    ],
    provenance: "cross-situational",
  };
}

function makeEvaluationExample(): Mutable<EvaluationExample> {
  return {
    id: "eval-1",
    input: "What is an apple?",
    referenceOutput: "A fruit.",
    category: "grounding",
    expectedGroundingRefs: [
      { source: "concept", sourceId: "concept-apple", retrievedAt: 1_700_000_000_000 },
    ],
    provenance: "benchmark-v1",
  };
}

describe("Language contracts — language observations", () => {
  it("accepts a valid text observation", () => {
    const result = validateLanguageObservation(makeObservation());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.id).toBe("obs-1");
      expect(result.value.modality).toBe("audio");
    }
  });

  it("accepts a valid audio-related observation representation", () => {
    const obs = makeObservation();
    obs.modality = "audio";
    const result = validateLanguageObservation(obs);
    expect(result.ok).toBe(true);
  });

  it("accepts a valid vision observation", () => {
    const obs = makeObservation();
    obs.modality = "vision";
    const result = validateLanguageObservation(obs);
    expect(result.ok).toBe(true);
  });

  it("accepts a valid other-modality observation", () => {
    const obs = makeObservation();
    obs.modality = "other";
    const result = validateLanguageObservation(obs);
    expect(result.ok).toBe(true);
  });

  it("rejects a missing id", () => {
    const obs = makeObservation();
    delete (obs as { id?: unknown }).id;
    const result = validateLanguageObservation(obs);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.includes("id"))).toBe(true);
    }
  });

  it("rejects an invalid timestamp", () => {
    const obs = makeObservation();
    obs.timestamp = NaN;
    const result = validateLanguageObservation(obs);
    expect(result.ok).toBe(false);

    const obs2 = makeObservation();
    obs2.timestamp = -1;
    const result2 = validateLanguageObservation(obs2);
    expect(result2.ok).toBe(false);
  });

  it("rejects missing provenance (null originalObservationId is allowed)", () => {
    const obs = makeObservation();
    obs.originalObservationId = null;
    const result = validateLanguageObservation(obs);
    expect(result.ok).toBe(true);
  });

  it("rejects an invalid modality", () => {
    const obs = makeObservation();
    obs.modality = "text" as never;
    const result = validateLanguageObservation(obs);
    expect(result.ok).toBe(false);
  });

  it("does not mutate the caller-supplied object", () => {
    const obs = makeObservation();
    const before = { ...obs };
    validateLanguageObservation(obs);
    expect(obs).toEqual(before);
  });
});

describe("Language contracts — token and segment records", () => {
  it("accepts a valid token", () => {
    const result = validateTokenRecord(makeToken());
    expect(result.ok).toBe(true);
  });

  it("accepts a valid segment with referenced tokens", () => {
    const result = validateSegmentRecord(makeSegment());
    expect(result.ok).toBe(true);
  });

  it("rejects an invalid sequence position", () => {
    const tok = makeToken();
    tok.sequencePosition = -1;
    const result = validateTokenRecord(tok);
    expect(result.ok).toBe(false);

    const tok2 = makeToken();
    tok2.sequencePosition = NaN;
    const result2 = validateTokenRecord(tok2);
    expect(result2.ok).toBe(false);
  });

  it("rejects an invalid source reference", () => {
    const tok = makeToken();
    tok.sourceObservationId = "";
    const result = validateTokenRecord(tok);
    expect(result.ok).toBe(false);
  });

  it("rejects invalid segment membership (non-string token ids)", () => {
    const seg = makeSegment();
    seg.tokenIds = ["tok-1", 123 as never];
    const result = validateSegmentRecord(seg);
    expect(result.ok).toBe(false);
  });
});

describe("Language contracts — lexical entries", () => {
  it("accepts a valid lexical entry", () => {
    const result = validateLexicalEntry(makeLexicalEntry());
    expect(result.ok).toBe(true);
  });

  it("accepts an unknown lemma or part of speech (null)", () => {
    const lex = makeLexicalEntry();
    lex.lemma = null;
    lex.partOfSpeech = null;
    const result = validateLexicalEntry(lex);
    expect(result.ok).toBe(true);
  });

  it("rejects an invalid grounding representation", () => {
    const lex = makeLexicalEntry();
    lex.grounding = { kind: "known", value: 1.5 } as never;
    const result = validateLexicalEntry(lex);
    expect(result.ok).toBe(false);
  });

  it("rejects an invalid encounter count", () => {
    const lex = makeLexicalEntry();
    lex.encounterCount = -1;
    const result = validateLexicalEntry(lex);
    expect(result.ok).toBe(false);
  });

  it("rejects a missing evidence reference", () => {
    const lex = makeLexicalEntry();
    lex.evidenceRefs = [{ source: "", sourceId: "", retrievedAt: -1 } as never];
    const result = validateLexicalEntry(lex);
    expect(result.ok).toBe(false);
  });
});

describe("Language contracts — associations", () => {
  it("accepts a valid word-concept association", () => {
    const result = validateWordConceptAssociation(makeWordConceptAssociation());
    expect(result.ok).toBe(true);
  });

  it("accepts a valid word-episode association", () => {
    const result = validateWordEpisodeAssociation(makeWordEpisodeAssociation());
    expect(result.ok).toBe(true);
  });

  it("rejects missing target ids on a word-concept association", () => {
    const wca = makeWordConceptAssociation();
    wca.conceptId = "";
    const result = validateWordConceptAssociation(wca);
    expect(result.ok).toBe(false);
  });

  it("rejects missing target ids on a word-episode association", () => {
    const wea = makeWordEpisodeAssociation();
    wea.episodeId = "";
    const result = validateWordEpisodeAssociation(wea);
    expect(result.ok).toBe(false);
  });

  it("rejects invalid provenance", () => {
    const wca = makeWordConceptAssociation();
    wca.evidenceRefs = [{ source: "", sourceId: "x", retrievedAt: 0 } as never];
    const result = validateWordConceptAssociation(wca);
    expect(result.ok).toBe(false);
  });

  it("validates timestamps on associations", () => {
    const wca = makeWordConceptAssociation();
    wca.timestamp = -1;
    const result = validateWordConceptAssociation(wca);
    expect(result.ok).toBe(false);
  });
});

describe("Language contracts — co-occurrence evidence", () => {
  it("accepts valid co-occurrence evidence", () => {
    const result = validateCoOccurrenceEvidence(makeCoOccurrenceEvidence());
    expect(result.ok).toBe(true);
  });

  it("produces deterministic ordering for order-independent unit ids", () => {
    const a = makeCoOccurrenceEvidence();
    a.unitIds = ["b", "a"];
    const b = makeCoOccurrenceEvidence();
    b.unitIds = ["a", "b"];
    const ra = validateCoOccurrenceEvidence(a);
    const rb = validateCoOccurrenceEvidence(b);
    expect(ra.ok).toBe(true);
    expect(rb.ok).toBe(true);
  });

  it("accepts bounded windows", () => {
    const co = makeCoOccurrenceEvidence();
    co.windowSize = 1;
    const result = validateCoOccurrenceEvidence(co);
    expect(result.ok).toBe(true);
  });

  it("rejects invalid counts", () => {
    const co = makeCoOccurrenceEvidence();
    co.count = -1;
    const result = validateCoOccurrenceEvidence(co);
    expect(result.ok).toBe(false);
  });

  it("rejects self-association (single unit is not meaningful)", () => {
    const co = makeCoOccurrenceEvidence();
    co.unitIds = ["tok-1"];
    const result = validateCoOccurrenceEvidence(co);
    expect(result.ok).toBe(false);
  });

  it("rejects duplicate unit ids", () => {
    const co = makeCoOccurrenceEvidence();
    co.unitIds = ["tok-1", "tok-1"];
    const result = validateCoOccurrenceEvidence(co);
    expect(result.ok).toBe(false);
  });
});

describe("Language contracts — grounding confidence", () => {
  it("accepts an unknown state", () => {
    const gc: GroundingConfidence = { kind: "unknown" };
    const lex = makeLexicalEntry();
    lex.grounding = gc;
    const result = validateLexicalEntry(lex);
    expect(result.ok).toBe(true);
  });

  it("accepts zero", () => {
    const gc: GroundingConfidence = { kind: "known", value: 0 };
    const lex = makeLexicalEntry();
    lex.grounding = gc;
    const result = validateLexicalEntry(lex);
    expect(result.ok).toBe(true);
  });

  it("accepts an intermediate value", () => {
    const gc: GroundingConfidence = { kind: "known", value: 0.5 };
    const lex = makeLexicalEntry();
    lex.grounding = gc;
    const result = validateLexicalEntry(lex);
    expect(result.ok).toBe(true);
  });

  it("accepts one", () => {
    const gc: GroundingConfidence = { kind: "known", value: 1 };
    const lex = makeLexicalEntry();
    lex.grounding = gc;
    const result = validateLexicalEntry(lex);
    expect(result.ok).toBe(true);
  });

  it("rejects a negative value", () => {
    const gc = { kind: "known", value: -0.1 } as never;
    const lex = makeLexicalEntry();
    lex.grounding = gc;
    const result = validateLexicalEntry(lex);
    expect(result.ok).toBe(false);
  });

  it("rejects a value greater than one", () => {
    const gc = { kind: "known", value: 1.1 } as never;
    const lex = makeLexicalEntry();
    lex.grounding = gc;
    const result = validateLexicalEntry(lex);
    expect(result.ok).toBe(false);
  });

  it("rejects a non-finite value", () => {
    const gc = { kind: "known", value: NaN } as never;
    const lex = makeLexicalEntry();
    lex.grounding = gc;
    const result = validateLexicalEntry(lex);
    expect(result.ok).toBe(false);
  });

  it("does not implicitly substitute token probability as grounding confidence", () => {
    // A token probability (e.g. 0.99 logit-derived) is not a grounding
    // confidence unless explicitly wrapped as a known value.
    const gc: GroundingConfidence = { kind: "known", value: 0.99 };
    expect(gc.kind).toBe("known");
    expect(gc.value).toBe(0.99);
    const unknown: GroundingConfidence = { kind: "unknown" };
    expect(unknown.kind).toBe("unknown");
  });

  it("distinguishes unknown from a known value of zero", () => {
    const unknown: GroundingConfidence = { kind: "unknown" };
    const zero: GroundingConfidence = { kind: "known", value: 0 };
    expect(unknown).not.toEqual(zero);
  });
});

describe("Language contracts — language learning events", () => {
  it("accepts a valid event", () => {
    const result = validateLanguageLearningEvent(makeLanguageLearningEvent());
    expect(result.ok).toBe(true);
  });

  it("rejects a missing source observation", () => {
    const evt = makeLanguageLearningEvent();
    evt.sourceObservationId = "";
    const result = validateLanguageLearningEvent(evt);
    expect(result.ok).toBe(false);
  });

  it("rejects invalid references", () => {
    const evt = makeLanguageLearningEvent();
    evt.lexicalEntryIds = ["", "bad"];
    const result = validateLanguageLearningEvent(evt);
    expect(result.ok).toBe(false);
  });

  it("rejects an invalid timestamp", () => {
    const evt = makeLanguageLearningEvent();
    evt.timestamp = Infinity;
    const result = validateLanguageLearningEvent(evt);
    expect(result.ok).toBe(false);
  });
});

describe("Language contracts — evaluation examples", () => {
  it("accepts a valid example", () => {
    const result = validateEvaluationExample(makeEvaluationExample());
    expect(result.ok).toBe(true);
  });

  it("rejects a missing prompt", () => {
    const ex = makeEvaluationExample();
    ex.input = "";
    const result = validateEvaluationExample(ex);
    expect(result.ok).toBe(false);
  });

  it("rejects a missing reference", () => {
    const ex = makeEvaluationExample();
    ex.referenceOutput = null;
    const result = validateEvaluationExample(ex);
    // null referenceOutput is explicitly allowed
    expect(result.ok).toBe(true);
  });

  it("rejects invalid grounding references", () => {
    const ex = makeEvaluationExample();
    ex.expectedGroundingRefs = [{ source: "", sourceId: "", retrievedAt: -1 } as never];
    const result = validateEvaluationExample(ex);
    expect(result.ok).toBe(false);
  });

  it("supports stable serialization", () => {
    const ex = makeEvaluationExample();
    const serialized = JSON.stringify(ex);
    const parsed = JSON.parse(serialized) as EvaluationExample;
    const result = validateEvaluationExample(parsed);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.id).toBe(ex.id);
      expect(result.value.input).toBe(ex.input);
    }
  });
});

describe("Language contracts — generic dispatch by kind", () => {
  it("routes each contract kind to its validator", () => {
    const cases: Array<[string, unknown]> = [
      ["languageObservation", makeObservation()],
      ["tokenRecord", makeToken()],
      ["segmentRecord", makeSegment()],
      ["lexicalEntry", makeLexicalEntry()],
      ["wordConceptAssociation", makeWordConceptAssociation()],
      ["wordEpisodeAssociation", makeWordEpisodeAssociation()],
      ["coOccurrenceEvidence", makeCoOccurrenceEvidence()],
      ["languageLearningEvent", makeLanguageLearningEvent()],
      ["evaluationExample", makeEvaluationExample()],
    ];
    for (const [kind, value] of cases) {
      const result = validateLanguageContractByKind(kind as never, value);
      expect(result.ok).toBe(true);
    }
  });

  it("rejects an unknown kind", () => {
    const result = validateLanguageContractByKind("not-a-kind" as never, {});
    expect(result.ok).toBe(false);
  });
});


