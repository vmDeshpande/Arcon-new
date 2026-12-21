<div align="center">

# Arcon

### An independent cognitive agent with an identity of its own

A local-first AI architecture built around persistent identity, cognitive memory, evidence-grounded reasoning, and replaceable language models.

<p>
  <a href="LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-blue.svg?style=flat-square"></a>
  <img alt="Architecture" src="https://img.shields.io/badge/architecture-persona--first-7957d5?style=flat-square">
  <img alt="Deployment" src="https://img.shields.io/badge/deployment-local--first-16865b?style=flat-square">
  <img alt="Runtime" src="https://img.shields.io/badge/runtime-TypeScript-3178c6?style=flat-square">
  <img alt="Status" src="https://img.shields.io/badge/status-experimental-d99026?style=flat-square">
  <img alt="Tests" src="https://img.shields.io/badge/tests-1021%20passing-2f9d62?style=flat-square">
  <img alt="Last commit" src="https://img.shields.io/github/last-commit/vmDeshpande/Arcon-new?style=flat-square">
  <a href="https://github.com/vmDeshpande/Arcon-new/stargazers"><img alt="Stars" src="https://img.shields.io/github/stars/vmDeshpande/Arcon-new?style=social"></a>
</p>

<p>
  <a href="docs/ARCON_ROADMAP_v2.md"><strong>Roadmap</strong></a> ·
  <a href="docs/architecture/ARCHITECTURE.md"><strong>Architecture</strong></a> ·
  <a href="docs/architecture/PERSONA_ARCHITECTURE.md"><strong>Persona System</strong></a> ·
  <a href="docs/development/DEVELOPMENT.md"><strong>Development Guide</strong></a> ·
  <a href="https://github.com/vmDeshpande/Arcon-new/issues"><strong>Issues</strong></a>
</p>

<p>
  <a href="#the-idea">The Idea</a> ·
  <a href="#architecture-at-a-glance">Architecture</a> ·
  <a href="#what-exists-today">Current Status</a> ·
  <a href="#getting-started">Quick Start</a> ·
  <a href="#documentation">Documentation</a>
</p>

</div>

---

## The Idea

Arcon is an experimental, local-first cognitive AI agent. Its identity, personality, memories, reasoning, and controlled evolution belong to **Arcon itself**—not to the weights of a particular language model.

> **Arcon owns its identity, personality, cognition, and controlled evolution. The LLM is a replaceable language engine — it is not Arcon.**

Instead of fine-tuning a model every time Arcon's character or communication style changes, Arcon maintains an independent **Persona System** through structured, editable, versioned data. Its Cognitive System maintains memory and evaluates evidence. Retrieval brings relevant information together for each interaction. A language model expresses the result.

Fine-tuning remains an optional optimization for measurable model-specific improvements. It is not how Arcon gets its identity.

## What Makes Arcon Different

<table>
  <tr>
    <td width="50%">
      <strong>🧬 Independent Persona</strong><br>
      Identity, personality, character profiles, lore, events, and relationships live outside model weights.
    </td>
    <td width="50%">
      <strong>🧠 Cognitive Architecture</strong><br>
      Dedicated memory, evidence retrieval, reasoning, motivation, goals, and decisions remain under Arcon's authority.
    </td>
  </tr>
  <tr>
    <td width="50%">
      <strong>🔎 Provenance-Aware Retrieval</strong><br>
      Persona and cognitive information can be retrieved with source references instead of being guessed from model knowledge.
    </td>
    <td width="50%">
      <strong>🔌 Replaceable Language Models</strong><br>
      Arcon's identity is independent of its LLM. Local models are the priority; cloud providers are optional integrations.
    </td>
  </tr>
  <tr>
    <td width="50%">
      <strong>🛡️ Governed Self-Evolution</strong><br>
      Persona changes use structured proposals, validation, human approval, version history, and rollback.
    </td>
    <td width="50%">
      <strong>⚙️ Controlled Tool Execution</strong><br>
      A model-independent execution engine is the next major workstream, beginning with Persona operations.
    </td>
  </tr>
</table>

## Architecture At A Glance

This is the target architecture. The Tool Execution Engine is implemented
in `src/tools/` with the Persona system as its first tool provider.

```mermaid
flowchart TB
    subgraph ARCON["ARCON — Independent Cognitive Agent"]
        direction LR
        subgraph PERSONA["Persona System"]
            P1["Identity & Personality"]
            P2["Characters & Relationships"]
            P3["Lore & Experiences"]
        end
        subgraph COGNITION["Cognitive System"]
            C1["Working Memory"]
            C2["Episodic Memory"]
            C3["Semantic Memory"]
            C4["Reasoning · Goals · Decisions"]
        end
        PERSONA --> RAG["Unified Retrieval / RAG"]
        COGNITION --> RAG
        RAG --> COMPILER["Persona Context Compiler"]
        COMPILER --> LANGUAGE["Language Interface"]
        LANGUAGE --> ADAPTER["LLM Adapter"]
        ADAPTER --> MODELS["Pluggable Language Models"]
        MODELS --> CALLS["Structured Tool Requests"]
        CALLS -. planned .-> TOOLS["Arcon Tool Execution Engine"]
        TOOLS -. authorized .-> OPS["Persona · Files · Applications"]
    end
    AUTH["Cognition Governance & Human Approval"] -. governs .-> TOOLS
```

| Layer | Responsibility |
|---|---|
| **Persona System** | Identity, personality, character records, lore, events, relationships, and governed persona changes. |
| **Cognitive System** | Observations, working/episodic/semantic memory, attention, reasoning, goals, decisions, and learning governance. |
| **Unified Retrieval / RAG** | Finds relevant information across persona and cognitive sources while preserving provenance. It does not decide what is true. |
| **Persona Context Compiler** | Builds bounded, relevant, provenance-preserving context for an interaction. |
| **Language Interface** | Connects persona/cognitive context to a model-independent language boundary. |
| **LLM Adapter** | Normalizes communication with a configured provider and its supported capabilities. |
| **Tool Execution Engine** | **Implemented:** `src/tools/` validates structured requests, checks permissions, obtains approval, executes allowlisted tools, and records results in an append-only audit log. Persona is the first tool provider. |
| **Cognition Governance** | Retains authority over evidence evaluation, decisions, permissions, and controlled changes. The LLM cannot authorize itself. |

## Core Systems

### 🧬 Persona System — Who Arcon Is

The Persona System is a persistent application subsystem, not just a system prompt. It maintains foundational identity, personality traits, adaptive personality, behavioral tendencies, expression preferences, character profiles, lore, experiences, events, relationships, and versioned change history.

The current implementation includes file-backed storage, schema validation, deterministic retrieval, a bounded context compiler, and a governed change service.

**Current boundary:** changes can be proposed through structured persona tools and applied through the human-approved service. Model-driven tool execution is implemented in `src/tools/`; pending proposals are persisted via `FileProposalStore` (append-only JSONL).

Read the [Persona Architecture](docs/architecture/PERSONA_ARCHITECTURE.md).

### 🧠 Cognitive System — How Arcon Processes Information

The Cognition Engine owns Arcon's cognitive state and evidence:

- Working Memory for active cognitive state.
- Episodic Memory for recorded experiences.
- Semantic Memory for evidence-backed knowledge.
- Attention, concept formation, association, and prediction.
- Learning and memory consolidation.
- Motivation, curiosity, and goal management.
- Evidence retrieval, reasoning, decision selection, and outcome evaluation.

These systems retain their own storage, lifecycle, and provenance. RAG can retrieve from them, but does not replace them.

See [Cognitive Architecture](docs/architecture/COGNITIVE_ARCHITECTURE.md) and [Cognitive Runtime](docs/reference/COGNITIVE_RUNTIME.md).

### 🔎 Unified Retrieval and RAG

Arcon's direction is to retrieve relevant information from Persona and cognitive sources using the strategy appropriate to each source:

- **Working Memory:** current state, active tasks, goals, and priority-aware selection.
- **Episodic Memory:** experiences, participants, associations, and temporal context.
- **Semantic Memory:** structured facts, concepts, relationships, and supporting evidence.
- **Persona data:** characters, personality, lore, events, relationships, and change history.

The current Persona retrieval service uses deterministic keyword/token search. Full unified semantic/vector RAG is not yet implemented. Vector storage is not a replacement for authoritative memory.

### 🧩 Persona Context Compiler

The compiler combines stable identity, current personality, relevant persona records, and available cognitive context into a bounded representation for language generation. It preserves provenance and distinguishes verified information from interpretations or unverified content. It does not authorize actions or determine factual truth.

### 🔌 Language Interface and Pluggable Models

The Language Interface separates Arcon's architecture from a particular LLM.

| Provider direction | Status |
|---|---|
| Python NDJSON model-worker path | Implemented experimentally |
| Qwen | Used in local inference experiments; not production-promoted |
| Mistral and other local models | Candidates; integration not yet verified |
| Cloud LLM APIs | Optional future integrations; not currently a complete provider set |
| Fine-tuning / adapters | Experimental and optional; not required for Arcon's identity |

Providers must explicitly support the capabilities Arcon needs, such as structured output or tool calling. Unsupported providers should remain in chat-only mode. The language integration feature flag is **OFF by default**; no experimental adapter is promoted to production.

See [Language Integration](docs/guides/LANGUAGE_INTEGRATION.md) and [Model Development](docs/experiments/llm/MODEL_DEVELOPMENT.md).

### ⚙️ Tool Execution Engine — Implemented

The Tool Execution Engine (`src/tools/`) is a reusable, model-independent
engine for controlled tool execution. The Persona system is its first tool
provider: read identity, search lore and events, inspect relationships, and
submit structured proposals for personality or character changes.

```text
LLM tool request
      ↓
Tool registry and schema validation
      ↓
Policy and permission checks
      ↓
Human approval when required
      ↓
Authorized handler execution
      ↓
Result validation, provenance, and audit
      ↓
Tool result returned to the LLM
```

The engine enforces authority boundaries: the model principal cannot
self-approve or bypass policy. Only read-only, permission-free tools are
executable by the model principal. Human/system principals may be granted
capabilities through the trusted `grantCapability`/`revokeCapability`
boundary. The LLM will never be able to approve its own actions or obtain
unrestricted filesystem or shell access.

## What Exists Today

The table distinguishes implemented foundations from planned capabilities.

| Area | Current status |
|---|---|
| Cognitive Runtime | Implemented through M14c-F with limitations; M14c-E guarded subgoal creation remains **BLOCKED** |
| Working, Episodic, Semantic Memory | Implemented |
| Evidence retrieval, reasoning, decisions | Implemented with documented boundaries |
| M15-A language contracts | **Complete** |
| M15-B governed language data pipeline | **Complete** |
| Persona System | Implemented and covered by dedicated tests |
| Persona repository and versioned changes | Implemented |
| Persona retrieval | Implemented — deterministic keyword/token search |
| Persona Context Compiler | Implemented and connected to the language integration path |
| Persona self-evolution | Human-approved proposal and change service implemented |
| M17 Language Interface and production bridge | Implemented with limitations; feature flag OFF by default |
| Full unified semantic/vector RAG | Not implemented |
| Persistent pending Persona proposals | Implemented (`FileProposalStore` append-only JSONL + `MemoryProposalStore`) |
| Persona deletion operation | Not implemented |
| Time-based stale-context rejection | Incomplete |
| Multi-provider LLM support | Not implemented as a complete provider system |
| Model-driven tool execution | Not started |

### Current Verification

<p>
  <img alt="Verified tests" src="https://img.shields.io/badge/verified%20tests-1021%20passing-2f9d62?style=flat-square">
  <img alt="Test files" src="https://img.shields.io/badge/test%20files-64-3178c6?style=flat-square">
</p>

The latest reported full suite contains **1021 passing tests across 64 files**. See [Testing](docs/testing/TESTING.md) for the test strategy and recorded verification details.

## Technology Stack

| Technology | Role |
|---|---|
| **TypeScript** | Core runtime, cognition, memory orchestration, Persona System, and language integration |
| **Node.js** | Application runtime |
| **SQLite / better-sqlite3** | Cognitive memory persistence |
| **Python** | Optional computational worker and experimental local model inference infrastructure |
| **Vitest** | TypeScript test suite |
| **PyTorch / Hugging Face ecosystem** | Experimental model evaluation and adaptation workspace |

The core TypeScript runtime does not require a remote AI provider. Python components are optional and used only for their corresponding worker or model workflow.

## Getting Started

Arcon is under active development. The quickest way to explore the current TypeScript runtime is to run its built-in demonstration.

### Prerequisites

- Node.js LTS.
- npm.
- Python is optional; it is needed only for the optional Python computational worker or the separate experimental model workspace.

### 1. Clone the repository

```bash
git clone https://github.com/vmDeshpande/Arcon-new.git
cd Arcon-new
```

### 2. Install dependencies

```bash
npm install
```

### 3. Run the demonstration

```bash
npm run dev
```

The current entry point runs a built-in demonstration of a repeating sequence (A → B) followed by an unexpected pattern (C). Python is disabled by default.

### 4. Run tests

```bash
npm test
```

Run tests in watch mode:

```bash
npm run test:watch
```

For optional Python worker setup, see [python/README.md](python/README.md). For experimental model scripts, datasets, and inference setup, see [ml/arcon-slm/README.md](ml/arcon-slm/README.md).

## Repository Structure

```text
Arcon-new/
├── src/
│   ├── core/             # Arcon runtime, events, and core types
│   ├── cognition/        # Attention, reasoning, goals, decisions, learning
│   ├── memory/           # Working, episodic, semantic memory, consolidation
│   ├── persona/          # Identity, personality, repository, retrieval, changes
│   ├── language/         # Language data contracts and governance
│   ├── llm/              # Language interface, prompts, model transport, bridge
│   ├── infrastructure/   # Optional workers, protocols, supervision
│   └── perception/       # Perception and optional audio pipeline
├── python/               # Optional computational worker
├── ml/arcon-slm/         # Experimental model, dataset, and inference workspace
├── docs/                 # Architecture, roadmap, development, and research docs
├── research/             # Historical research and principle references
├── tests/                # Vitest test suite
├── data/                 # Local runtime data (not source-controlled)
├── package.json
└── README.md
```

## Roadmap and Development Direction

Arcon's direction is **Persona-first, cognition-governed, and model-independent**.

The **Tool Execution Engine** is implemented (`src/tools/`), beginning with Persona operations:

1. Built a reusable execution and authorization core.
2. Connected Persona operations through structured, validated tool calls.
3. Expanded retrieval across cognitive and persona sources.
4. Improved evidence-grounded, persona-consistent conversation.
5. Add provider adapters according to demonstrated capability needs.
6. Develop more advanced, governed self-evolution and additional tools.

M15-C/M15-D language acquisition, model adaptation, embeddings, and other research remain independent or optional workstreams where justified. Fine-tuning is not a prerequisite for Arcon's personality or tool execution.

See the [Development Roadmap](docs/ARCON_ROADMAP_v2.md) for dependencies and status.

## Documentation

| Document | What it covers |
|---|---|
| [Core Principle](docs/ARCON_CORE_PRINCIPLE_v2.md) | Governing principles: independence, local-first operation, and cognitive authority |
| [Development Roadmap](docs/ARCON_ROADMAP_v2.md) | Direction, milestones, dependencies, and status |
| [System Architecture](docs/architecture/ARCHITECTURE.md) | High-level components, responsibilities, and data flow |
| [Cognitive Architecture](docs/architecture/COGNITIVE_ARCHITECTURE.md) | Cognitive lifecycle, memory, reasoning, and decisions |
| [Cognitive Runtime](docs/reference/COGNITIVE_RUNTIME.md) | Runtime integration, M14c status, and authority boundaries |
| [Persona Architecture](docs/architecture/PERSONA_ARCHITECTURE.md) | Identity, personality, lore, relationships, and controlled evolution |
| [Language Architecture](docs/architecture/LANGUAGE_ARCHITECTURE.md) | M15-A/B contracts, data governance, and provenance |
| [Language Integration](docs/guides/LANGUAGE_INTEGRATION.md) | Language Interface, model worker, context bridge, and M17 |
| [Model Development](docs/experiments/llm/MODEL_DEVELOPMENT.md) | Model experiments, evaluation, adapters, and optional fine-tuning |
| [Development Guide](docs/development/DEVELOPMENT.md) | Setup, configuration, commands, and contributor workflow |
| [Testing Guide](docs/testing/TESTING.md) | Test suites, verification, and known limitations |
| [Documentation Index](docs/README.md) | Complete documentation map |

## Contributing

Arcon is an evolving research and engineering project. Before changing a subsystem:

1. Read the [Core Principle](docs/ARCON_CORE_PRINCIPLE_v2.md).
2. Check the [Roadmap](docs/ARCON_ROADMAP_v2.md) and its dependencies.
3. Preserve the separation between Persona, cognition, retrieval, language, and execution.
4. Keep model-generated proposals separate from deterministic authorization.
5. Add tests for new behavior and preserve evidence provenance.

For setup and development conventions, see the [Development Guide](docs/development/DEVELOPMENT.md).

## Repository Resources

| Resource | Purpose |
|---|---|
| [Contributing Guide](CONTRIBUTING.md) | How to contribute, commit conventions, and development setup |
| [Code of Conduct](CODE_OF_CONDUCT.md) | Community standards and enforcement (Contributor Covenant v2.1) |
| [Security Policy](SECURITY.md) | Private vulnerability reporting and scope |
| [Support](SUPPORT.md) | How to get help and what to include in reports |
| [Changelog](CHANGELOG.md) | Notable changes by release |
| [Documentation Index](docs/README.md) | Complete documentation map |

## License

Apache License 2.0. See [LICENSE](LICENSE).

---

<div align="center">

**Arcon is not a model trained to be a character. It is an independent system that uses language models to express its identity.**

<sub>Built around independent identity, cognitive authority, and controlled evolution.</sub>

</div>
