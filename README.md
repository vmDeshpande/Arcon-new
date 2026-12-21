# Arcon

Arcon is a local-first, independently governed cognitive AI agent.

## Core architectural direction

**Arcon owns its identity, personality, cognition, and controlled evolution. The LLM is a replaceable language engine — it is not Arcon.**

This is a deliberate architectural transition. Earlier roadmap thinking assumed that Arcon's personality would be embedded in model weights through fine-tuning. That dependency is now removed. Arcon's identity is maintained independently as editable persona files (character, personality, lore, events, relationships), and any compatible local language model can be used without losing Arcon's identity or history.

## Architecture

```
                         ARCON
                           |
          +----------------+----------------+
          |                                 |
     Persona System                   Cognitive System
          |                                 |
      Identity                         Working Memory
      Personality                      Episodic Memory
      Lore                             Semantic Memory
      Relationships                    Reasoning
      Experiences                      Goals / Decisions
          |                                 |
          +---------------+-----------------+
                          |
                   Unified RAG
                          |
              Persona Context Compiler
                          |
                  Language Interface
                          |
                     LLM Adapter
                          |
                Pluggable Language Models
                   +------+------+
                   |      |      |
                  Qwen  Mistral  Cloud APIs
                          |
                  Structured Tool Calls
                          |
              Arcon Tool Execution Engine
                          |
                Authorized Operations
                          |
               Persona / Files / Applications
```

### Persona System — who Arcon is

The Persona System owns Arcon's editable identity and character representation:

- Foundational identity, personality, adaptive traits
- Behavioral tendencies and expression profile
- Character profiles, lore, events, relationships
- Versioned, human-approved personality-change proposals
- Change history and rollback

Persona data lives independently of model weights. Arcon can use a different LLM without losing its identity or character history. The Persona System is a persistent application subsystem with schemas, repository operations, validation, retrieval, versioning, and governed modifications — not merely a prompt template.

### Cognitive System — how Arcon processes information

The Cognition Engine remains responsible for observation, working memory, episodic memory, semantic memory, attention, prediction, reasoning, goals, decisions, and learning governance. These systems retain their storage, lifecycle, provenance, and authority. RAG is a retrieval mechanism, not a replacement memory architecture.

### Unified RAG

Retrieves relevant information from working memory, episodic memory, semantic memory, character profiles, personality configuration, lore, events, and relationships. Different sources use different retrieval strategies. RAG retrieves information — it does not independently decide what is true.

### Persona Context Compiler

Brings together stable identity, current personality, relevant character/lore/event/relationship information, and current cognitive context for language generation. Preserves source references and provenance. Distinguishes verified information from interpretations and unverified content. Does not authorize decisions or actions.

### Language Interface and pluggable LLMs

The Language Interface depends on normalized model capabilities, not a specific foundation model. The LLM converses, explains retrieved context, and proposes structured operations. It does not define authoritative identity, own memory, verify truth independently, authorize decisions, or directly modify persona files. The model can be replaced without rebuilding the Persona or Cognitive System.

Local models (Qwen, Mistral, etc.) are primary. Cloud APIs are optional and opt-in, with explicit data-sharing policies. Local inference remains possible without requiring a cloud service.

### Tool Execution Engine (next major workstream)

The Tool Execution Engine will provide model-independent structured tool execution: registration, typed schemas, argument validation, permission and risk checks, human approval, execution isolation, result validation, provenance, and error recovery. Persona operations are the initial integration target. The LLM may request operations but cannot authorize itself.

## Implementation status

| Area | Status |
|---|---|
| Cognitive Runtime (M1–M14c-F) | Implemented (M14c-E BLOCKED) |
| Persona System | Implemented (verified by tests) |
| Persona Context Compiler | Implemented |
| Persona retrieval (deterministic keyword) | Implemented |
| Persona change proposals + human approval | Implemented |
| Language Interface + production bridge | Implemented (feature flag default OFF) |
| Persistent proposal storage | Not implemented |
| Persona delete operation | Not implemented |
| Tool Execution Engine | Not started |
| Multi-provider LLM support | Not implemented (local worker exists) |
| Fine-tuning as mandatory requirement | Removed — optional only |

## Technology stack

- **TypeScript** — cognitive runtime, Persona System, language interface, tool execution
- **Python** — optional local model inference worker (NDJSON protocol), feature extraction
- **SQLite** (`better-sqlite3`) — cognitive memory persistence (`data/arcon.db`)
- **vitest** — test suite

## Repository structure

| Directory | Purpose |
|---|---|
| `src/core/` | Arcon runtime, EventBus, types |
| `src/cognition/` | Attention, concepts, prediction, association, learning, motivation, goals, reasoning, decision |
| `src/memory/` | Working, Episodic, Semantic memory; PatternStore; consolidation |
| `src/persona/` | Persona contracts, repository, retrieval, context compiler, self-evolution |
| `src/llm/` | Language interface, conversational prompt, model transport, Arcon bridge |
| `src/language/` | Language data contracts (M15-A/B) |
| `src/infrastructure/` | Python worker, transport, supervisor |
| `src/perception/` | Optional audio pipeline |
| `tests/` | TypeScript test suite (vitest) |
| `python/` | Optional Python computational worker |
| `ml/arcon-slm/` | Experimental language-model adaptation workspace |
| `docs/` | Canonical documentation |

## Getting started

```bash
# Install dependencies
npm install

# Run the Arcon demonstration (no Python required)
npm run dev

# Run the test suite
npm test

# Run tests in watch mode
npm run test:watch
```

Python is optional — required only for the model worker and feature extraction. See `docs/DEVELOPMENT.md` for Python environment setup.

## Testing

The verified test suite is **950 tests across 56 files**, all passing.

```bash
npm test
```

No test requires the Python worker except `tests/Parity.test.ts`, which spawns the Python worker directly.

## Documentation

| Document | Purpose |
|---|---|
| `docs/ARCON_CORE_PRINCIPLE_v2.md` | Governing principles — independence, local-first, cognitive authority |
| `docs/ARCON_ROADMAP_v2.md` | Revised roadmap — Persona-independent architecture, pluggable providers |
| `docs/ARCHITECTURE.md` | System architecture, subsystems, data flow |
| `docs/COGNITIVE_ARCHITECTURE.md` | Cognitive loop, memory systems, reasoning |
| `docs/COGNITIVE_RUNTIME.md` | M14c cognitive runtime integration |
| `docs/LANGUAGE_INTEGRATION.md` | Language Interface, provider boundary, M17 |
| `docs/LANGUAGE_ARCHITECTURE.md` | Language contracts (M15-A/B) |
| `docs/MODEL_DEVELOPMENT.md` | Provider evaluation, optional model adaptation |
| `docs/PERSONA_ARCHITECTURE.md` | Persona System — identity, self-evolution, governance |
| `docs/PERSONA_SYSTEM_VERIFICATION_AND_TECHNOLOGY_REVIEW.md` | Persona implementation audit and technology decisions |
| `docs/TESTING.md` | Test strategy and verified results |
| `docs/DEVELOPMENT.md` | Setup, commands, contributor workflow |
| `docs/README.md` | Documentation index |

## Development direction

The immediate next engineering priority is the **Tool Execution Engine** for persona operations — enabling structured, authorized persona changes through tool calls. Fine-tuning is optional and must be justified by measurable benefits; it is not a prerequisite for Arcon's personality.

## License

Preserve the real repository license (see `LICENSE` if present).