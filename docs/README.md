# Arcon Documentation

Authoritative project documentation for Arcon, an experimental developmental
cognitive agent.

## Canonical documents

| Document | Purpose |
|---|---|
| [ARCON_CORE_PRINCIPLE_v2.md](./ARCON_CORE_PRINCIPLE_v2.md) | **Authoritative (v2):** governing principles — architectural/cognitive independence, local-first, cognitive authority, memory/tool/learning governance |
| [ARCON_ROADMAP_v2.md](./ARCON_ROADMAP_v2.md) | **Authoritative (v2):** development roadmap — persona-first architecture, pluggable language engine, Tool Execution Engine, grounded language; current statuses |

## Architecture

| Document | Purpose |
|---|---|
| [architecture/ARCHITECTURE.md](./architecture/ARCHITECTURE.md) | Implemented system architecture, subsystems, data flow, persistence, TypeScript/Python boundary, official v2 direction; Persona System layer |
| [architecture/COGNITIVE_ARCHITECTURE.md](./architecture/COGNITIVE_ARCHITECTURE.md) | The cognitive loop: Observation → Working Memory → Attention → ConceptFormation → Association → Prediction → Learning → PatternStore → Episodic/Semantic Memory → MemoryConsolidation → Motivation → Curiosity → Goals → GoalEvaluator → CognitiveRuntimeAdapter (M14c-A–D) |
| [architecture/PERSONA_ARCHITECTURE.md](./architecture/PERSONA_ARCHITECTURE.md) | Persona System — independent identity, personality, character profiles, lore, events, relationships, governed self-evolution, change history, rollback |
| [architecture/LANGUAGE_ARCHITECTURE.md](./architecture/LANGUAGE_ARCHITECTURE.md) | M15-A language subsystem data contracts plus M15-B language data governance; contracts only, no language acquisition |
| [architecture/TOOL_EXECUTION_ARCHITECTURE.md](./architecture/TOOL_EXECUTION_ARCHITECTURE.md) | Tool Execution Engine design: model-independent pipeline, policy, approval, audit, executor, persona provider |

## Reference

| Document | Purpose |
|---|---|
| [reference/COGNITIVE_RUNTIME.md](./reference/COGNITIVE_RUNTIME.md) | M14c cognitive runtime implementation: M14c-A–D complete, M14c-E BLOCKED, M14c-F COMPLETE_WITH_LIMITATIONS; runtime ordering, authority, limitations |
| [reference/PERSONA_SYSTEM_VERIFICATION_AND_TECHNOLOGY_REVIEW.md](./reference/PERSONA_SYSTEM_VERIFICATION_AND_TECHNOLOGY_REVIEW.md) | Persona implementation audit — what exists, missing capabilities, technology decisions, test-coverage matrix, language recommendations |

## Guides

| Document | Purpose |
|---|---|
| [guides/LANGUAGE_INTEGRATION.md](./guides/LANGUAGE_INTEGRATION.md) | M17 language integration design: Phase 1 COMPLETE, Phase 2 COMPLETE (smoke-tested), Phase 3 COMPLETE_WITH_LIMITATIONS, Production bridge COMPLETE; feature flag default OFF, conversation history, context serializer reuse, model authority boundaries |

## Development

| Document | Purpose |
|---|---|
| [development/DEVELOPMENT.md](./development/DEVELOPMENT.md) | Prerequisites, installation, configuration, running Arcon, development workflow, commands |

## Testing

| Document | Purpose |
|---|---|
| [testing/TESTING.md](./testing/TESTING.md) | Test suites, test commands, verified results, milestone test history, Windows EBUSY investigation |

## Experiments (retained as historical reference)

| Document | Purpose |
|---|---|
| [experiments/llm/MODEL_DEVELOPMENT.md](./experiments/llm/MODEL_DEVELOPMENT.md) | Models, adapters, datasets, training experiments, evaluation, model selection and limitations; v0.2/v0.3/v0.4 pilot results; fine-tuning is optional |
| [experiments/llm/LLM_COGNITIVE_SCENARIOS.md](./experiments/llm/LLM_COGNITIVE_SCENARIOS.md) | Five pre-registered fixed cognitive scenarios — the evaluation contract; expected outcomes must not be edited after model results exist |
| [experiments/llm/LLM_2_ACCEPTANCE_AUDIT.md](./experiments/llm/LLM_2_ACCEPTANCE_AUDIT.md) | LLM-2 acceptance audit for Tool Execution Engine integration |
| [experiments/other/RESEARCH.md](./experiments/other/RESEARCH.md) | Future research directions — uncertainty estimation, variable-order prediction, concept drift, hierarchical representations; research only, not implemented |

Individual milestone experiment reports (M14c-B–F, M17 Phase 2, M17 Phase 3, production bridge) have been consolidated into `guides/LANGUAGE_INTEGRATION.md`, `testing/TESTING.md`, and `architecture/ARCHITECTURE.md`. The standalone reports under `docs/experiments/` that predate this consolidation have been archived to `docs/archive/` where they contain unique empirical evidence; references to removed report paths have been updated.

## Archive (superseded reports)

| Document | Purpose |
|---|---|
| [archive/M13_M14_AUDIT_REPORT.md](./archive/M13_M14_AUDIT_REPORT.md) | Historical pre-M14 audit and M14 blueprint; superseded where it conflicts with the v2 documents |
| [archive/BETA_STATUS.md](./archive/BETA_STATUS.md) | Historical per-milestone verified test evidence; consolidated into TESTING.md |
| [archive/M17_PHASE_2_LIVE_INFERENCE_REPORT.md](./archive/M17_PHASE_2_LIVE_INFERENCE_REPORT.md) | Historical M17 Phase 2 smoke test results; consolidated into LANGUAGE_INTEGRATION.md and TESTING.md |
| [archive/M17_PHASE_3_RUNTIME_VERIFICATION_REPORT.md](./archive/M17_PHASE_3_RUNTIME_VERIFICATION_REPORT.md) | Historical M17 Phase 3 live verification results (Flow A/Flow B grounding assessment); consolidated into TESTING.md and LANGUAGE_INTEGRATION.md |

## Project principle

[ARCON_CORE_PRINCIPLE_v2.md](./ARCON_CORE_PRINCIPLE_v2.md)

> Arcon must remain architecturally and cognitively independent, not
> necessarily pretrained-weight independent.

**Persona-first architecture:** Arcon's identity, personality, character profiles, lore, events, relationships, and governed self-evolution are maintained independently of any language model. The LLM is a replaceable language engine — it is not Arcon. Fine-tuning is optional and is not a prerequisite for Arcon's personality or conversational capability.

Historical: [CORE PRINCIPLE RULE.txt](../research/CORE PRINCIPLE RULE.txt)
is retained with a superseded banner. Its from-scratch / no-pretrained-weights
rules were replaced by v2; its independence, grounding, memory-separation and
governance concerns remain in force in updated form.

## Status

M1–M13, M14a, M14b, M14c-A–D complete; M14c-E **BLOCKED**; M14c-F
**COMPLETE_WITH_LIMITATIONS**. Persona System **IMPLEMENTED** (verified by
tests). M17 Phase 1 **COMPLETE**; M17 Phase 2 **COMPLETE**; M17 Phase 3
**COMPLETE_WITH_LIMITATIONS**; M17 Production bridge **COMPLETE** (feature flag default OFF; no adapter promoted to production). Latest suite: **1021 tests passing across 64 files**.
See [reference/COGNITIVE_RUNTIME.md](./reference/COGNITIVE_RUNTIME.md),
[guides/LANGUAGE_INTEGRATION.md](./guides/LANGUAGE_INTEGRATION.md),
[testing/TESTING.md](./testing/TESTING.md),
[architecture/PERSONA_ARCHITECTURE.md](./architecture/PERSONA_ARCHITECTURE.md),
and [ARCON_ROADMAP_v2.md](./ARCON_ROADMAP_v2.md).
