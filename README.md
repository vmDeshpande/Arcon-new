<div align="center">

# Arcon

### A developmental cognitive agent with an independent cognitive architecture

A local-first cognitive system designed to build internal representations, learn from experience, preserve evidence, and progressively develop language capabilities around an independent cognitive core.

<p>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-Apache%202.0-green.svg"></a>
  <img alt="Status" src="https://img.shields.io/badge/status-experimental-orange">
  <img alt="Architecture" src="https://img.shields.io/badge/architecture-modular-blue">
  <img alt="Local first" src="https://img.shields.io/badge/local--first-yes-important">
  <img alt="Cognitive runtime" src="https://img.shields.io/badge/M14c-F-complete_with_limitations-success">
  <img alt="Language integration" src="https://img.shields.io/badge/M17%20P1-complete-blue">
  <img alt="Last commit" src="https://img.shields.io/github/last-commit/vmDeshpande/Arcon-new">
  <img alt="Stars" src="https://img.shields.io/github/stars/vmDeshpande/Arcon-new?style=social">
</p>

<p>
  <a href="docs/ARCON_CORE_PRINCIPLE_v2.md"><strong>Core Principle</strong></a>
  &middot;
  <a href="docs/ARCON_ROADMAP_v2.md"><strong>Roadmap</strong></a>
  &middot;
  <a href="docs/ARCHITECTURE.md"><strong>Architecture</strong></a>
  &middot;
  <a href="docs/COGNITIVE_RUNTIME.md"><strong>Cognitive Runtime</strong></a>
  &middot;
  <a href="docs/LANGUAGE_INTEGRATION.md"><strong>Language Integration</strong></a>
  &middot;
  <a href="docs/MODEL_DEVELOPMENT.md"><strong>Model Development</strong></a>
  &middot;
  <a href="https://github.com/vmDeshpande/Arcon-new/issues"><strong>Issues</strong></a>
</p>

<p>
  <a href="#overview">Overview</a>
  &middot;
  <a href="#architecture">Architecture</a>
  &middot;
  <a href="#current-capabilities">Capabilities</a>
  &middot;
  <a href="#getting-started">Getting Started</a>
  &middot;
  <a href="#development-roadmap">Roadmap</a>
  &middot;
  <a href="#contributing">Contributing</a>
</p>

</div>

---

## Overview

**Arcon is an experimental developmental cognitive agent.** It is built around the idea that an agent should have its own cognitive architecture: systems for perception, attention, memory, association, prediction, learning, motivation, goals, evidence retrieval, reasoning, and decision evaluation.

Rather than treating a language model as the entire agent, Arcon treats language as one capability within a larger system. Its cognitive state and experience are managed by Arcon-owned components, with explicit persistence, evidence provenance, evaluation, and bounded interfaces. The language system is being integrated around that architecture; it does not replace it.

The project is local-first. Its core cognitive runtime is implemented in TypeScript and uses SQLite for persistence. An optional Python perception worker provides an experimental path for feature extraction and audio segmentation.

Arcon is a work in progress. It is not a finished intelligent system and makes no claim of consciousness, sentience, general intelligence, human-like understanding, or equivalence to a biological brain.

<table>
  <tr>
    <td width="33%">
      <strong>Independent cognition</strong><br>
      Memory, evidence, goals, decisions, and cognitive runtime remain under Arcon's control.
    </td>
    <td width="33%">
      <strong>Experience-driven systems</strong><br>
      Observations feed pattern learning, prediction, association, memory, and evaluation.
    </td>
    <td width="33%">
      <strong>Local-first design</strong><br>
      The implemented cognitive runtime runs locally without requiring a hosted LLM API.
    </td>
  </tr>
</table>

## Core Principle

> **Arcon must remain architecturally and cognitively independent, not necessarily pretrained-weight independent.**

Arcon may use a pretrained foundation model as its language foundation and fine-tune it for Arcon's identity, personality, English conversation, instruction following, planning proposals, and structured tool use.

Pretrained weights do not compromise Arcon's independence. Arcon continues to own its cognitive architecture, runtime, memory, goals, evidence, decisions, tools, permissions, learning governance, and model lifecycle.

**Authoritative documents:**
- [Arcon Core Principle v2](docs/ARCON_CORE_PRINCIPLE_v2.md)
- [Arcon Development Roadmap v2](docs/ARCON_ROADMAP_v2.md)

## Current development status

| Area | Status | Notes |
|---|---|---|
| Cognitive runtime (M14c) | M14c-F **COMPLETE_WITH_LIMITATIONS** | M14c-A–D complete; M14c-E **BLOCKED** (subgoal creation, marker-only `propose_subgoal`) |
| Language integration (M17) | Phase 1 **COMPLETE**; Phase 2 **COMPLETE**; Phase 3 **COMPLETE_WITH_LIMITATIONS**; Production bridge **COMPLETE** | Feature flag default OFF; no adapter promoted to production |
| Model development (LLM-0+) | Pilot family executed | v0.2 = experimental conversational reference candidate; v0.4 = `NO_MEANINGFUL_IMPROVEMENT`, not promoted; none production-ready |

## Architecture

Arcon is composed of coordinated layers with different responsibilities and authority.

### Architecture at a glance

```mermaid
flowchart TB
    Human["Human input / environment"]
    Perception["Perception and input normalization"]
    Language["Arcon Language Model<br/>(planned: Qwen3-1.7B-Base adaptation; Phase 1 boundary only)"]
    Cognition["Cognition Engine<br/>(evidence, reasoning, goals, decisions — M14c complete)"]
    Memory["Memory Systems<br/>(working, episodic, semantic, patterns)"]
    Learning["Learning, prediction and association"]
    Tools["Specialized systems (no tool executor yet)"]
    Response["Validated result / language response (planned stage)"]

    Human --> Perception
    Perception --> Language
    Language -->|"structured interpretation / proposal"| Cognition
    Cognition <--> Memory
    Cognition <--> Learning
    Cognition -->|"validated internal request"| Tools
    Tools --> Cognition
    Cognition --> Response
    Response --> Human
```

### 1. Language Model — planned

The intended local foundation model will provide:

- Natural-language conversation and instruction interpretation.
- Arcon's conversational identity, personality, and style.
- Structured plan proposals.
- Structured tool requests using registered schemas.
- Natural-language explanations based on evidence and results supplied by Arcon's systems.

The model may interpret and propose. It cannot independently authorize actions, overwrite authoritative memory, or override the Cognition Engine.

**Current state:** M17 Phase 1 delivers the typed conversational interface boundary (feature flag default OFF, bounded conversation history, `converse` / `requestCognitiveContext`). M17 Phase 2 (model wiring, response generation) is COMPLETE and smoke-tested against the local v0.2 adapter. M17 Phase 3 (cognitive context wiring, ShadowModeSession integration) is COMPLETE_WITH_LIMITATIONS. The M17 Production bridge (`ArconLanguageBridge`) connects Arcon's cognitive runtime to `LanguageInterface` via `CognitiveContextProvider` — observe → converse via bridge, with stale-context prevention. No natural-language conversation exists in the runtime by default; the feature flag must be explicitly enabled.

### 2. Cognition Engine — implemented through M14c-F

The Cognition Engine provides the control and evaluation layer:

- Evidence retrieval and provenance.
- Deterministic reasoning operations.
- Uncertainty and contradiction handling.
- Goal management and evaluation.
- Decision-candidate generation and selection.
- Outcome evaluation.
- Cognitive runtime integration.

M14c-A–D wire `EvidenceRetriever`, `ReasoningEngine`, `DecisionSystem`, `OutcomeEvaluator`, `PendingDecisionStore`/`PendingDecisionLifecycle`, and `InternalIntentionDispatcher` into `Arcon.observe()`. M14c-F verified the complete lifecycle end to end. M14c-E (guarded subgoal creation) remains BLOCKED; `propose_subgoal` is marker-only.

### 3. Specialized cognitive systems

| System | Responsibility |
|---|---|
| **Working Memory** | Bounded active context and Global Workspace. |
| **Attention** | Prioritizes observed patterns and active context. |
| **Concept Formation** | Groups similar attention patterns into higher-level concepts. |
| **Association** | Tracks co-occurrence relationships over a sliding window. |
| **Prediction** | Predicts successor patterns and exposes prediction errors. |
| **Learning** | Classifies observations and adjusts learning from prediction errors. |
| **PatternStore** | Persists patterns, transitions, and association state in SQLite. |
| **Episodic Memory** | Stores timestamped observation experiences. |
| **Semantic Memory** | Stores evidence-backed candidate relationships and provenance. |
| **Memory Consolidation** | Produces bounded statistical summaries from past episodes. |
| **Motivation and Curiosity** | Derive motivation signals and propose investigation goals. |
| **Goal System** | Manages persistent goal lifecycle and progress evaluation. |
| **Evidence Retriever** | Retrieves bounded evidence from cognitive stores. |
| **Reasoning Engine** | Performs supported relationship, comparison, similarity, contradiction, and sequence operations. |
| **Decision System** | Scores and selects eligible internal decision candidates. |
| **Outcome Evaluator** | Evaluates decisions against later, eligible evidence. |
| **Cognitive Runtime Adapter** | Connects M14a/M14b/M14c into the observation lifecycle. |

### Authority, memory, and tools

- **Cognitive authority:** The Cognition Engine validates model proposals against actual state, evidence, goals, uncertainty, and policy.
- **Memory independence:** Model weights are not Arcon's live or authoritative memory. Dynamic facts and experiences must be retrieved from Arcon-controlled memory systems with provenance.
- **Tool boundary:** A model may propose a structured tool request. A separate executor must validate tool identity, schema, arguments, permissions, risk, and approval requirements before execution. High-impact operations require human approval. No Tool Execution Engine exists yet.
- **Learning governance:** Model updates follow a controlled, reproducible, evaluated, versioned, and reversible process. Private conversations and memory records are not automatically training data.

## Current capabilities

The implemented cognitive runtime has reached **M14c-F (COMPLETE_WITH_LIMITATIONS)**. The following capabilities are represented in the current TypeScript implementation:

<table>
  <tr>
    <td width="50%">
      <strong>Pattern learning and prediction</strong><br>
      Online prototype clustering, familiarity and novelty tracking, successor prediction, prediction-error classification, and adaptive learning rates.
    </td>
    <td width="50%">
      <strong>Persistent memory</strong><br>
      SQLite-backed pattern state, episodic observations, semantic candidate knowledge, and explicit statistical memory consolidation.
    </td>
  </tr>
  <tr>
    <td width="50%">
      <strong>Concepts and associations</strong><br>
      Incremental concept formation from attention patterns and sliding-window co-occurrence associations.
    </td>
    <td width="50%">
      <strong>Motivation and goals</strong><br>
      Motivation signals, curiosity-driven investigation proposals, persistent goal lifecycle, and progress evaluation.
    </td>
  </tr>
  <tr>
    <td width="50%">
      <strong>Evidence and reasoning</strong><br>
      Bounded evidence retrieval, relationship traversal, evidence comparison, pattern similarity, contradiction identification, and sequence projection.
    </td>
    <td width="50%">
      <strong>Decision evaluation</strong><br>
      Evidence-bound decision candidates, deterministic scoring and deduplication, and temporal outcome evaluation.
    </td>
  </tr>
  <tr>
    <td width="50%">
      <strong>Runtime integration (M14c)</strong><br>
      Evidence retrieval, reasoning, decision selection, pending-decision lifecycle, and intention dispatch integrated into the observation pipeline. M14c-E subgoal creation BLOCKED (marker-only).
    </td>
    <td width="50%">
      <strong>Language interface boundary (M17 Phase 1–3)</strong><br>
      Typed conversational interface, feature flag default OFF, bounded conversation history; context serializer reuse; CognitiveContextProvider; ShadowModeSession wired into `propose()`; `context_unavailable` when no context available; ArconLanguageBridge connects cognitive runtime to LanguageInterface via CognitiveContextProvider (observe → converse via bridge; stale-context prevention). No model connected to live conversation by default.
    </td>
  </tr>
  <tr>
    <td width="50%">
      <strong>Optional perception path</strong><br>
      Synthetic PCM feature extraction, audio event segmentation, and an optional Python worker for NumPy-based feature extraction.
    </td>
    <td width="50%">
      <strong>Model experimentation (ML workspace)</strong><br>
      Three QLoRA pilot adapters (v0.2/v0.3/v0.4) trained and evaluated against the pinned Qwen3-1.7B-Base; none production-ready.
    </td>
  </tr>
</table>

### What is not implemented yet

- A production tool execution system and permission framework (no Tool Execution Engine exists; LLM-2 not started).
- Real microphone capture, speech recognition, and speech synthesis.
- Multimodal language/cognition integration (M16/M18+).
- Cross-restart retention of pending/handler state (process-local only).
- LLM-1 acceptance criteria not met (v0.4 verdict: NO_MEANINGFUL_IMPROVEMENT; no adapter production-ready).

See [Testing](docs/TESTING.md) for verified implementation status and limitations.

## Cognitive processing pipeline

The implemented observation pipeline is:

```text
Observation
    |
    v
Working Memory
    |
    v
Attention
    |
    v
Concept Formation
    |
    v
Association
    |
    v
Prediction
    |
    v
Learning
    |
    v
PatternStore
    |
    v
Episodic Memory
    |
    v
Semantic Memory
    |
    v
Motivation -> Curiosity -> Goal System -> Goal Evaluator
    |
    v
CognitiveRuntimeAdapter (M14c-A–D):
    +-- Evidence Retrieval
    +-- Supported Reasoning Operations
    +-- Decision Selection
    +-- Marker-only cognitive_result + DECISION_MADE
    +-- M14c-C Pending-decision registration/evaluation
    +-- M14c-D Intention dispatch (propose_subgoal marker-only)
```

Memory consolidation is an explicit operation, not an automatic stage in every observation.

## Technology stack

| Layer | Technology | Role |
|---|---|---|
| Cognitive runtime | TypeScript / Node.js | Owns observation processing and cognitive orchestration. |
| Persistence | SQLite / better-sqlite3 | Local persistence for patterns, episodes, semantic knowledge, and goals. |
| Development runner | tsx | Runs the TypeScript entry point. |
| Tests | Vitest | Unit, integration, and regression testing. |
| Optional perception worker | Python 3.10+ | Experimental NDJSON worker for feature extraction and segmentation. |
| Python feature extraction | NumPy | Used by the optional Python perception worker. |
| ML experimentation | Python / PyTorch / transformers / peft | Dataset preparation, QLoRA training, evaluation (ml/arcon-slm). |
| Planned language foundation | Qwen3-1.7B-Base | Candidate for local Arcon-specific language adaptation after LLM-0 validation. |

The TypeScript runtime remains the cognitive authority. The Python worker is optional, disabled by default, and does not own cognitive state or access the SQLite database.

## Getting started

Arcon currently runs a local cognitive demonstration. It does not require an LLM provider key or a downloaded model.

### Prerequisites

- Node.js (LTS recommended).
- npm.
- Python 3.10+ only if using the optional Python perception worker or the ML training workspace.

### 1. Clone the repository

```bash
git clone https://github.com/vmDeshpande/Arcon-new.git
cd Arcon-new
```

### 2. Install dependencies

```bash
npm install
```

### 3. Run the cognitive demonstration

```bash
npm run dev
```

The current entry point runs a built-in demonstration that observes the repeating sequence A -> B and then an unexpected C, logging prediction updates.

Python is disabled by default. The demonstration does not exercise a language model.

### Optional: Python perception worker

Create a virtual environment from the repository root:

**Windows CMD**

```cmd
cd python
py -3 -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
```

**PowerShell**

```powershell
cd python
py -3 -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

The Python worker uses NumPy for feature extraction. Segmentation is implemented in pure Python. The worker is optional and disabled by default; see [Python README](python/README.md).

## Development and testing

Run the test suite:

```bash
npm test
```

Run tests in watch mode:

```bash
npm run test:watch
```

Run the demonstration:

```bash
npm run dev
```

Tests use Vitest. SQLite tests use isolated temporary databases and avoid modifying the local runtime database.

### Verified test history

| Stage | Reported result |
|---|---|
| M13 closure | 335 tests passing. |
| M14a | 377 tests passing. |
| M14b | 455 tests passing across 31 files. |
| M14c-F | 629 tests passing across 38 files (full suite, disposable copy). |

These are milestone-specific historical results, not a claim that every test was rerun at the current revision.

Repo-wide TypeScript diagnostics have known configuration/strictness debt (`tsc --noEmit --skipLibCheck` exits 1 on pre-existing TS1295/TS1287 configuration-class errors). M14c and M17 Phase 1 source files add zero new semantic errors. Do not interpret a passing test run as a clean TypeScript result; see [Testing](docs/TESTING.md).

## Project structure

```text
Arcon-new/
|-- src/
|   |-- core/                  # Arcon lifecycle, event bus, core types
|   |-- cognition/
|   |   |-- attention/         # Attention system
|   |   |-- concept-formation/ # Incremental concept formation
|   |   |-- association/       # Co-occurrence association
|   |   |-- prediction/        # Successor prediction
|   |   |-- learning/          # Prediction-error-driven learning
|   |   |-- motivation/        # Motivation and curiosity
|   |   |-- goals/             # Goal lifecycle and evaluation
|   |   |-- reasoning/         # Evidence retrieval and reasoning (M14a)
|   |   |-- decision/          # Decision and outcome evaluation (M14b)
|   |   '-- runtime/           # Cognitive runtime adapter (M14c-A–D)
|   |-- llm/                   # Language integration boundary (M17 Phase 1)
|   |-- memory/                # Pattern, working, episodic, semantic memory
|   |-- perception/audio/      # Optional audio feature pipeline
|   '-- infrastructure/       # Optional Python worker supervision
|-- tests/                     # Vitest unit, integration and regression tests
|-- python/                    # Optional Python NDJSON perception worker
|-- data/                      # Local runtime SQLite data (gitignored)
|-- docs/                      # Principles, roadmap, architecture and guides
|   |-- COGNITIVE_RUNTIME.md   # M14c implementation reference
|   |-- LANGUAGE_INTEGRATION.md # M17 language integration reference
|   |-- MODEL_DEVELOPMENT.md   # Models, adapters, datasets, evaluation
|   '-- archive/               # Historical engineering reports
|-- ml/arcon-slm/              # ML experimentation workspace (datasets, adapters, checkpoints)
|-- research/                  # Historical research material and diagrams
|-- package.json
|-- tsconfig.json
|-- vitest.config.ts
'-- LICENSE
```

## Development roadmap

Milestones are dependency-based, not calendar promises. Work advances when acceptance criteria pass.

| Milestone | Focus | Status |
|---|---|---|
| M1–M13 | Core cognitive systems, memory, motivation, and goals | Complete |
| M14a | Evidence Retrieval and Reasoning Engine | Complete |
| M14b | DecisionSystem and OutcomeEvaluator | Complete |
| M14c-A | Initial cognitive runtime integration | Complete |
| M14c-B | Temporal evidence adapter | Complete |
| M14c-C | Pending decision lifecycle | Complete |
| M14c-D | Internal intention handlers | Complete |
| M14c-E | Guarded subgoal creation | **BLOCKED** (marker-only `propose_subgoal`) |
| M14c-F | Integrated cognitive Beta verification | **COMPLETE_WITH_LIMITATIONS** |
| M15 | Language foundations | Language interfaces, data governance, grounding contracts (not started) |
| LLM-0 | Validate Qwen3-1.7B-Base and local training feasibility | Design level |
| LLM-1 | Arcon identity and language adaptation | Pilot executed; criteria not met |
| LLM-2 | Structured planning and tool interaction | Not started |
| M16 | Grounded language and memory integration | Not started |
| LLM-3 | Evaluation and controlled model improvement | Not started |
| M17 Phase 1 | Language interface & conversation context foundation | **COMPLETE** |
| M17 Phase 2 | Conversational model wiring & response generation | **COMPLETE** (smoke-tested against local v0.2 adapter) |
| M17 Phase 3 | Cognitive context wiring & ShadowModeSession integration | **COMPLETE_WITH_LIMITATIONS** |
| M17 Production | Arcon → LanguageInterface bridge via CognitiveContextProvider | **COMPLETE** (feature flag default OFF) |
| M18+ | Voice and multimodal development | Future |

### Model development sequence

1. **LLM-0 — Validation:** Verify checkpoint revision and license, inspect tokenizer/chat template, benchmark local inference, measure VRAM, and test LoRA/QLoRA feasibility on the actual target machine.
2. **LLM-1 — Identity and language:** Adapt identity, personality, English conversation, instruction following, uncertainty, and grounded self-description. (Pilot executed; acceptance criteria not met.)
3. **LLM-2 — Structured interaction:** Train and evaluate schema-valid tool proposals, bounded multi-step plans, result interpretation, and error recovery.
4. **LLM-3 — Evaluation and governance:** Maintain fixed benchmarks, regression tests, versioned adapters, reproducibility, human approval, promotion, and rollback.

Primary development hardware documented for LLM-0:

- NVIDIA RTX 3050 Laptop GPU, 6 GB VRAM.
- 16 GB system RAM.
- Intel i5 13th generation.
- Windows 11.

These specifications are a benchmark target, not a guarantee that a particular fine-tuning configuration will fit. Measure actual VRAM and stability before training.

See [Roadmap](docs/ARCON_ROADMAP_v2.md), [Cognitive Runtime](docs/COGNITIVE_RUNTIME.md), [Language Integration](docs/LANGUAGE_INTEGRATION.md), and [Model Development](docs/MODEL_DEVELOPMENT.md) for acceptance criteria and details.

## Documentation

| Document | Description |
|---|---|
| [Core Principle v2](docs/ARCON_CORE_PRINCIPLE_v2.md) | Governing principles, independence, authority, memory, tools, and learning governance. |
| [Development Roadmap v2](docs/ARCON_ROADMAP_v2.md) | Authoritative milestone plan from M14c-B through M18+. |
| [Cognitive Runtime](docs/COGNITIVE_RUNTIME.md) | M14c implementation reference: statuses, runtime ordering, authority, limitations. |
| [Language Integration](docs/LANGUAGE_INTEGRATION.md) | M17 design: Phase 1 COMPLETE, Phase 2 COMPLETE, Phase 3 COMPLETE_WITH_LIMITATIONS, Production bridge COMPLETE; feature flag, conversation history, authority boundaries. |
| [Model Development](docs/MODEL_DEVELOPMENT.md) | Qwen foundation validation, adaptation stages, evaluation, and rollback. |
| [Architecture](docs/ARCHITECTURE.md) | Implemented system structure, modules, data flow, and persistence. |
| [Cognitive Architecture](docs/COGNITIVE_ARCHITECTURE.md) | Detailed cognitive lifecycle and component behavior. |
| [Development](docs/DEVELOPMENT.md) | Setup, configuration, commands, and contributor workflow. |
| [Testing](docs/TESTING.md) | Test organization, commands, results, milestone test history, and known issues. |
| [Research](docs/RESEARCH.md) | Research directions clearly separated from implemented functionality. |
| [Documentation Index](docs/README.md) | Entry point for project documentation. |
| [Python Worker](python/README.md) | Optional perception worker setup and protocol. |
| [ML Workspace](ml/arcon-slm/README.md) | Dataset, training, and inference setup for the ML experimentation workspace. |
| [Archive](docs/archive/) | Superseded reports: BETA_STATUS, M17 Phase 2/3 verification reports, M13/M14 audit. |

## Contributing

Arcon is an evolving research and engineering project. Contributions should preserve the separation between language generation and cognitive authority.

Before proposing changes:

1. Read the [Core Principle](docs/ARCON_CORE_PRINCIPLE_v2.md).
2. Review the [Roadmap](docs/ARCON_ROADMAP_v2.md).
3. Understand the relevant subsystem in [Architecture](docs/ARCHITECTURE.md), [Cognitive Architecture](docs/COGNITIVE_ARCHITECTURE.md), [Cognitive Runtime](docs/COGNITIVE_RUNTIME.md), and [Language Integration](docs/LANGUAGE_INTEGRATION.md).
4. Add tests for behavior changes and preserve evidence/provenance guarantees.
5. Keep documentation aligned with actual implementation status.

Do not describe planned functionality as implemented. Do not bypass memory ownership, evidence validation, decision governance, or tool permission boundaries.

For bugs, questions, and proposals, use [GitHub Issues](https://github.com/vmDeshpande/Arcon-new/issues).

## License

Arcon is licensed under the [Apache License 2.0](LICENSE).

---

<div align="center">

**Arcon — independent cognition, grounded in experience.**

<sub>Experimental software. Capabilities are limited to the implemented and verified milestones.</sub>

</div>
