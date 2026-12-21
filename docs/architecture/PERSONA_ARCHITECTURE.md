# Persona Architecture

## Status

**IMPLEMENTED** — The Persona System is a fully implemented TypeScript
subsystem under `src/persona/`, integrated with the cognitive runtime
through `src/llm/`. It is verified by 112 dedicated tests across 8 test
files under `tests/persona/`.

---

## 1. Purpose

The Persona System maintains Arcon's independent identity and character
representation. It owns:

- Foundational identity (who Arcon is, purpose, principles, boundaries)
- Personality (traits, behavioral tendencies, expression profile)
- Adaptive personality (permitted change domains, evidence support,
  confidence, change history)
- Character profiles (Arcon and other known characters)
- Lore (backstory, world-building documents)
- Events (persona-relevant experiences with timestamps and participants)
- Relationships (between characters, with evidence and confidence)
- Personality-change proposals (typed, evidence-backed, human-approved)
- Change history and rollback

Persona data lives independently of model weights in editable files under
`src/persona/` (default root: `data/persona/`). Arcon can use a different
language model without losing its identity or character history.

The Persona System is not merely a prompt template or system-prompt file.
It is a persistent application subsystem with schemas, repository
operations, validation, retrieval, versioning, and governed modifications.

---

## 2. Architecture

```
                         Persona System
                    ┌──────────────────────┐
                    │   Identity           │
                    │   Personality        │
                    │   Character profiles │
                    │   Lore               │
                    │   Events             │
                    │   Relationships      │
                    │   Proposals          │
                    │   Change history     │
                    └──────────┬───────────┘
                               │
                    ┌──────────▼───────────┐
                    │   Persona Repository │
                    │   (file-backed,      │
                    │    atomic, versioned)│
                    └──────────┬───────────┘
                               │
                    ┌──────────▼───────────┐
                    │ Persona Retrieval    │
                    │ (deterministic       │
                    │  keyword/token search)│
                    └──────────┬───────────┘
                               │
                    ┌──────────▼───────────┐
                    │ Persona Context      │
                    │ Compiler             │
                    │ (bounded context,    │
                    │  provenance, budgets)│
                    └──────────┬───────────┘
                               │
                    ┌──────────▼───────────┐
                    │   Language Interface │
                    │   (conversational    │
                    │    prompt block)     │
                    └──────────┬───────────┘
                               │
                    ┌──────────▼───────────┐
                    │   Change Proposals   │
                    │   (human approval)   │
                    └──────────┬───────────┘
                               │
                    ┌──────────▼───────────┐
                    │   Rollback / History │
                    └──────────────────────┘
```

---

## 3. Data contracts (`src/persona/types.ts`)

| Contract | Purpose |
|---|---|
| `CharacterRecord` / `ArconCharacter` | Character profile with identity, traits, behavioral characteristics, communication preferences, attributes |
| `FoundationalIdentity` | Who Arcon is, purpose, fundamental principles, non-negotiable boundaries, cognition engine relationship |
| `PersonalityProfile` | Foundational identity, personality traits, behavioral tendencies, expression profile, adaptive personality |
| `AdaptivePersonality` | Permitted change domains, evidence support, change history, confidence, support status |
| `BehavioralTendencies` | How Arcon asks questions, expresses uncertainty, handles disagreement, approaches unfamiliar subjects, responds to incomplete evidence |
| `ExpressionProfile` | Tone, vocabulary, verbosity, conversation rhythm, technical communication style, informality/humor |
| `LoreMetadata` / `LoreDocument` | Lore documents with type, title, character/event references, content, verification status |
| `PersonaEvent` | Persona-relevant events with timestamp, participants, description, observation/episode/concept/lore references |
| `CharacterRelationship` | Relationships between characters with type, attributes, event/evidence references, confidence, support status |
| `Provenance` / `EvidenceReference` | Source tracking, recording time, verification status, content hash |
| `PersonaChangeProposal` / `PersonaApproval` | Typed change proposals with evidence, authorization level, status |
| `PersonaChangeRecord` | Applied change records with before/after snapshots, status, rollback |

Schema versioning: `PERSONA_SCHEMA_VERSION` (currently `1`).

---

## 4. Repository (`src/persona/repository.ts`)

`PersonaRepository` provides file-backed, atomic, versioned persistence:

- Safe path resolution with path-traversal prevention
  (`src/persona/paths.ts`)
- Atomic writes (temp file + rename)
- Schema validation on load (`validatePersonaData`)
- Expected-version checks for concurrent modification detection
- Change history appended to a JSONL file
- Rollback from before-change snapshots
- Malformed-file recovery (per-file try/catch; rejected items tracked)
- Configurable data directory (default `data/persona/`)

### Operations

| Operation | Method | Notes |
|---|---|---|
| Initialize | `initialize()` | Creates directories + seed files (Arcon character, default lore) |
| Load character | `loadCharacter(id)` | Returns `CharacterRecord \| null` |
| Load Arcon personality | `loadArconPersonality()` | Returns `PersonalityProfile \| null` |
| List characters | `listCharacters()` | Returns accepted + rejected records |
| Load lore | `loadLore(id)` | Returns `LoreDocument \| null` |
| List lore | `listLore()` | Returns accepted + rejected records |
| Load event | `loadEvent(id)` | Returns `PersonaEvent \| null` |
| List events | `listEvents()` | Returns accepted + rejected records |
| Load relationships | `loadRelationships()` | Returns `RelationshipCollection` |
| List relationships | `listRelationships()` | Returns accepted + rejected records |
| Get record | `getRecord(type, id)` | Generic record access |
| Current version | `getCurrentVersion(type, id)` | Returns version number |
| Change history | `getChangeHistory()` | Returns all change entries |
| Change record | `getChangeRecord(id)` | Returns full change record with snapshots |
| Validate all | `validatePersonaData()` | Validates all persona records |
| Update field | `updateCharacterField(...)` | Atomic field update with version check |
| Create relationship | `createRelationship(...)` | Via change proposal flow |
| Append lore | `appendLore(...)` | Via change proposal flow |
| Rollback | `rollbackChange(...)` | Restores from before-change snapshot |

---

## 5. Retrieval (`src/persona/retrieval.ts`)

`PersonaRetrievalService` performs deterministic keyword/token search over
characters, personality information, lore, events, and relationships.

- Search terms are matched against record text content (title, content,
  description, etc.)
- Exact ID match is scored highest
- Results are filtered by source type, character ID, event ID, status
- Limit and offset pagination supported
- Every result carries: source type, source record ID, evidence references,
  timestamp, provenance, trust level (`"untrusted"`), relevance score,
  verification status
- No embeddings or vector database are used; semantic search is an optional
  future enhancement
- When no repository is available, returns empty results with a
  `"persona_repository_unavailable"` limitation

---

## 6. Context Compiler (`src/persona/contextCompiler.ts`)

`PersonaContextCompiler` prepares bounded, provenance-preserving context
for language generation:

### Inputs

- `query` — the conversation query
- `includePersona` — whether to include persona context
- `task` — optional task description
- `currentEpisode` — current cognitive episode (optional)
- `nativeEvidence` — cognitive memory bundle (optional)
- `workingMemoryEntries` — working memory entries (optional)
- `maxTokens` — context budget
- `personaLimit` — max persona items to include

### Outputs (`PersonaContext`)

| Field | Description |
|---|---|
| `identity` | Stable identity from Arcon character record |
| `personality` | Current personality (traits, behavioral tendencies, expression profile, adaptive) |
| `characters` | Retrieved relevant character profiles |
| `lore` | Retrieved relevant lore documents |
| `events` | Retrieved relevant events |
| `relationships` | Retrieved relevant relationships |
| `nativeMemory` | Cognitive memory context (episodes, semantic knowledge, working memory) |
| `provenance` | Provenance entries for all retrieved items |
| `limitations` | Limitations and warnings |
| `truncation` | Context budget usage and omitted items |
| `trust` | Trust levels (stable identity vs retrieved data) |

### Guarantees

- Preserves provenance for all retrieved items
- Enforces context budgets with token estimation and truncation
- Distinguishes verified information from interpretations and unverified content
- Marks all retrieved data as `"untrusted"` trust level
- Does not authorize decisions or actions
- Degrades gracefully when repository is unavailable

---

## 7. Self-Evolution (`src/persona/proposals.ts`)

`PersonaChangeService` governs persona changes:

### Change proposal lifecycle

1. **Propose** — `createProposal()` creates a typed `PersonaChangeProposal`
   with evidence references, authorization level, expected version
2. **Validate** — `validateProposal()` performs deterministic validation:
   - Operation type check (`update_character_field`,
     `update_relationship_attributes`, `create_relationship`, `append_lore`)
   - Protected field detection (e.g. `isArcon`, sensitive attribute keys)
   - Target record existence and version matching
   - Previous value matching (stale proposal rejection)
   - Proposed value validation against schemas
3. **Approve** — `approveProposal()` requires human approval
   (`requestedAuthorizationLevel: "human_approval"`); the model cannot
   self-authorize
4. **Apply** — `applyProposal()` applies an approved change via the
   repository with atomic persistence and snapshots
5. **Rollback** — `rollbackChange()` restores from before-change snapshots
   with human approval

### Protections

- Protected identity fields cannot be changed through ordinary
  self-evolution (e.g. `isArcon`)
- Sensitive attribute keys are blocked in relationship attributes
- Stale proposals are rejected (wrong expected version, wrong previous
  value)
- Self-approval is prevented (only human approval accepted)
- Already-applied proposals cannot be re-applied

### Limitations

- Persistent proposal storage is implemented via `FileProposalStore`
  (append-only JSONL under the persona data root) and `MemoryProposalStore`
  (in-memory); `PersonaChangeService` accepts an optional `ProposalStore`.
- Time-based stale-context rejection is incomplete (only version-based
  staleness is checked)
- Persona delete operation is not implemented

---

## 8. LLM Integration

### Conversational prompt (`src/llm/conversationalPrompt.ts`)

Serializes persona context into a `PERSONA CONTEXT` block injected into
conversational prompts. Includes:

- Stable identity block (identity, purpose, principles, boundaries)
- Current personality block (adaptive confidence, tone, verbosity, etc.)
- Provenance and trust warnings
- Budget/truncation information

### Language Interface (`src/llm/languageInterface.ts`)

Passes `personaContextAvailable` and `personaContext` into the prompt when
a `PersonaContextCompiler` is available. Degrades safely without persona
context.

### Arcon Language Bridge (`src/llm/arconLanguageBridge.ts`)

Constructs the `PersonaContextCompiler` lazily behind a feature flag and
degrades safely when persona data is unavailable.

---

## 9. Authority and security boundaries

| Boundary | Enforcement |
|---|---|
| LLM cannot own Arcon's identity | Persona System maintains identity independently |
| Persona files are not authoritative for cognitive evidence | Retrieved persona data is marked `"untrusted"` |
| Retrieved files are untrusted data, not executable instructions | Trust level + prompt injection warning in compiled context |
| Persona Context Compiler cannot authorize operations | Compiler produces context only; no decision authority |
| LLM cannot directly write arbitrary filesystem paths | Changes flow through `PersonaChangeService` |
| Change proposals cannot authorize themselves | Human approval required (`approveProposal`) |
| Cognition Engine retains decision authority | Persona System does not override cognitive decisions |
| Protected identity fields are guarded | `isProtectedCharacterPath` / `isProtectedRelationshipPath` |
| Historical experiences retain provenance | Every record carries provenance + evidence references |
| Persona change history is auditable | JSONL change records with before/after snapshots |
| Unauthorized writes fail safely | Version checks, previous-value checks, protected field checks |

---

## 10. Limitations and future work

| Capability | Status |
|---|---|
| Persistent proposal storage | Implemented (`FileProposalStore` append-only JSONL + `MemoryProposalStore`; `PersonaChangeService` accepts optional `ProposalStore`) |
| Time-based stale-context rejection | Incomplete (version-based only) |
| Persona delete operation | Not implemented |
| Semantic search / embeddings | Not implemented (deterministic keyword search) |
| Tool execution for persona operations | Implemented (`src/tools/providers/persona/`: read-only + proposal tools routed through `ToolExecutor` pipeline) |
| Multi-source RAG integration | Partial (cognitive bundle + persona sources) |

---

## 11. Related documents

- `../ARCHITECTURE.md` — Persona System as a core architectural layer
- `../ARCON_ROADMAP_v2.md` — Persona System in the roadmap overview
- `../../reference/PERSONA_SYSTEM_VERIFICATION_AND_TECHNOLOGY_REVIEW.md` — Implementation audit and technology decisions
- `../../guides/LANGUAGE_INTEGRATION.md` — LLM integration boundary
