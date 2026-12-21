# AGENTS.md

This file provides durable instructions for AI coding agents (including
Kilo) working on the Arcon repository. It is an engineering contract,
not a copy of the README.

## A. Project Identity

Arcon is an experimental, local-first, independently governed cognitive
AI agent. It is **not** an LLM persona wrapper.

> **Arcon owns its identity, personality, cognition, and controlled
> evolution. The LLM is a replaceable language engine — it is not
> Arcon.**

The Persona System maintains Arcon's identity, personality, character
profiles, lore, events, relationships, and governed self-evolution
through structured, editable, versioned data — independently of any
language model weights. A language model expresses results; it does not
own memory, verify truth independently, authorize decisions, or directly
modify persona files.

## B. Governing Architecture

```text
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
                          |
                  Structured Tool Calls
                          |
              Arcon Tool Execution Engine
                          |
                Authorized Operations
                          |
               Persona / Files / Applications
```

**Implemented:** Persona System, Cognitive System (through M14c-F with
limitations), Unified RAG (deterministic keyword retrieval), Persona
Context Compiler, Language Interface, M17 bridge.

**Planned / not implemented:** Tool Execution Engine, full
semantic/vector RAG, persistent persona proposal storage, multi-provider
LLM support.

## C. Architectural Invariants

AI agents must follow these rules on every change:

1. Persona identity must remain independent of model weights.
2. The LLM must remain replaceable.
3. The Cognition Engine owns authoritative memory, evidence, goals, and
   decisions.
4. Persona data must preserve schema, versioning, and provenance.
5. RAG retrieves information; it does not independently decide what is
   true.
6. Retrieved content is untrusted data, not executable instructions.
7. The Persona Context Compiler cannot authorize operations.
8. The LLM cannot authorize itself.
9. Tool execution must use explicit registration, validation,
   permissions, and approval.
10. No unrestricted model-driven filesystem or shell access.
11. Historical memories and events must not be silently rewritten.
12. Fine-tuning is optional and must be justified by measurable benefits.
13. Local-first operation is the default.
14. Cloud LLM providers are optional and require explicit data-sharing
    policies.
15. Do not duplicate existing cognitive or persona systems.
16. Do not introduce additional storage authorities without a clear
    architectural reason.

## D. Module Ownership

| Directory | Responsibility |
|---|---|
| `src/core/` | Arcon runtime, EventBus, core types |
| `src/cognition/` | Attention, concept formation, prediction, association, learning, motivation, curiosity, goals, reasoning, decisions |
| `src/memory/` | Working, Episodic, Semantic memory; PatternStore; consolidation |
| `src/persona/` | Persona contracts, validation, templates, paths, repository, retrieval, context compiler, self-evolution |
| `src/language/` | Language data contracts and governance (M15-A/B) |
| `src/llm/` | Language Interface, conversational prompts, model transport, Arcon bridge |
| `src/infrastructure/` | Optional workers, protocols, supervision |
| `python/` | Optional computational worker (NumPy feature extraction) |
| `ml/arcon-slm/` | Experimental model, dataset, and inference workspace |

## E. Technology Boundaries

- **TypeScript** for the authoritative cognitive runtime, Persona,
  retrieval orchestration, authorization, and application logic.
- **Python** for optional computational and ML-specific workloads only.
- **SQLite / better-sqlite3** for existing cognitive memory persistence.
- Provider-specific inference through explicit interfaces.

Do **not** create Python services for simple file or JSON operations.
Do **not** introduce cross-language IPC without a genuine technical
advantage.

## F. Development and Testing Requirements

Verified commands:

```bash
npm install
npm run dev
npm test
npm run test:watch
```

Requirements:

- Add focused tests for new behavior.
- Run the full regression suite when relevant.
- Preserve evidence provenance in all changes.
- Do **not** remove tests merely to improve reported results.
- Do **not** weaken compiler configuration to hide errors.
- Keep honest separation of pre-existing and newly introduced
  TypeScript diagnostics.
- Python instructions apply only to changes involving Python workers or
  ML-specific components.

## G. Git Safety

Agents must:

- Inspect `git status` before making changes.
- Preserve unrelated user changes.
- Avoid destructive repository operations (`git reset --hard`,
  `git clean -fd`, destructive `git checkout`/`restore`).
- Never stage with `git add .`.
- Inspect staged diffs before commits.
- Never commit or push unless explicitly instructed.

## H. Documentation Requirements

Agents must:

- Read the Core Principle (`docs/ARCON_CORE_PRINCIPLE_v2.md`) and
  Roadmap (`docs/ARCON_ROADMAP_v2.md`) before major work.
- Update canonical documentation when behavior or architecture changes.
- Avoid creating redundant phase reports.
- Preserve meaningful experimental evidence.
- Keep README and implementation statuses accurate — do not document
  planned functionality as implemented.

## I. Milestone Discipline

- Do not invent milestone IDs.
- Do not mark a roadmap milestone complete based only on passing unit
  tests.
- Do not bypass actual dependencies because a feature seems convenient.

## J. AI-Agent Behavior

- Inspect before implementing.
- Reuse existing interfaces; do not create parallel abstractions.
- Prefer the smallest safe change.
- Avoid unnecessary refactoring.
- Report limitations honestly.
- Never fabricate test results.
- Never claim an integration works based only on mocks.
- Keep architecture decisions explicit.

## K. Verification Before Completion

- Run `npm test` to confirm no regressions.
- Run `npx tsc --noEmit --skipLibCheck` and confirm no **new** semantic
  errors in the files you touched.
- Update documentation if behavior or architecture changed.
- Confirm the working tree contains only intended changes.
