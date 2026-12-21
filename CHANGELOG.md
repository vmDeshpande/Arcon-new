# Changelog

All notable changes to the Arcon project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to Keep a Changelog as far as possible for an
experimental development repository.

Entries distinguish between:

- **Added** — new functionality.
- **Changed** — changes to existing functionality or architecture.
- **Deprecated** — soon-to-be-removed functionality.
- **Removed** — functionality that has been removed.
- **Fixed** — bug fixes.
- **Security** — security-related changes.

Unreleased work is listed under `[Unreleased]` and does not imply an
official release. Commit history supports each entry.

## [Unreleased]

### Added
- Persona System: file-backed identity, personality, character profiles,
  lore, events, relationships, and governed self-evolution
  (`src/persona/`, `tests/persona/`).
- Persona Context Compiler: bounded, provenance-preserving context
  assembly for language generation.
- Persona retrieval: deterministic keyword/token search over persona
  sources with provenance and trust levels.
- Persona self-evolution: structured change proposals, validation,
  protected identity fields, human approval, atomic application, and
  rollback with change history.
- Language Interface integration: `PERSONA CONTEXT` block injected into
  conversational prompts behind a feature flag; read-only persona context
  passed from `ArconLanguageBridge` via `CognitiveContextProvider`.
- `AGENTS.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`,
  `SUPPORT.md`, GitHub issue/PR templates, `.editorconfig`,
  `.gitattributes`, and this changelog.

### Changed
- Roadmap reframed around a persona-first, pluggable-language-engine
  architecture; fine-tuning is documented as optional, not mandatory.
- Root README rewritten to reflect the Persona-first architecture and the
  LLM-as-replaceable-language-engine direction.
- Canonical documentation updated so Persona and Cognitive System
  responsibilities are described accurately and separately.

### Fixed
- Persona repository validation preserves the `personality` field on
  `ArconCharacter` records.
- Persona retrieval relevance scores are propagated to returned items.
- Persona change application looks up human approvals by the correct key.
- Rollback approvals are created directly rather than delegated to
  proposal approval.

## [0.1.0] — Development baseline

### Added
- Cognitive runtime: observation processing, WorkingMemory, Episodic
  Memory, Semantic Memory, PatternStore, MemoryConsolidation.
- Attention, concept formation, association, prediction, and learning
  systems.
- Motivation, curiosity, goal lifecycle, and GoalEvaluator.
- M14a: EvidenceRetriever and ReasoningEngine.
- M14b: DecisionSystem and OutcomeEvaluator.
- M14c-A: CognitiveRuntimeAdapter integrated into the observation
  lifecycle.
- M14c-B: TemporalEvidenceAdapter for bounded strict-after-cutoff
  retrieval.
- M14c-C: PendingDecisionStore/Lifecycle with decision-bound evaluation.
- M14c-D: InternalIntentionDispatcher with eligibility-gated handlers.
- M14c-F: Integrated cognitive Beta verification (end-to-end scenarios
  through `Arcon.observe()`).
- M15-A: language architecture and data contracts.
- M15-B: governed language data pipeline with consent, provenance,
  deduplication, privacy filtering, and splitting.
- M17 Phase 1: language interface and bounded conversation context.
- M17 Phase 2: conversational model wiring via NDJSON transport and
  Python model worker (local inference experiments).
- M17 Phase 3: typed `EvidenceBundle` contract, `CognitiveContextProvider`,
  ShadowModeSession wiring, authority boundaries.
- M17 Production bridge: `ArconLanguageBridge` connecting `Arcon` to
  `LanguageInterface` via `CognitiveContextProvider` (feature flag OFF
  by default).

### Changed
- Cognitive authority kept outside the language model; model proposals
  validated against evidence, goals, and policy.
- Local-first deployment established as the default; no external LLM API
  is mandatory.

### Removed
- Historical research milestone sections that described planned LLM work
  as mandatory were superseded by the persona-first roadmap.

## Historical note

Early experimental model-adaptation work (QLoRA pilots v0.2/v0.3/v0.4
against `Qwen/Qwen3-1.7B-Base`) is preserved under
`ml/arcon-slm/` but no adapter was production-promoted. None of the
adapters demonstrated reliable grounded structured proposals
(`grounded 0/31` across all four on the v0.4.1 test split). Fine-tuning
remains optional and is not required for Arcon's identity or
personality.

[0.1.0]: https://github.com/vmDeshpande/Arcon-new/releases/tag/v0.1.0