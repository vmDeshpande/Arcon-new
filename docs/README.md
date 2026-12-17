# Arcon Documentation

Authoritative project documentation for Arcon, an experimental developmental
cognitive agent.

## Canonical documents

| Document | Purpose |
|---|---|
| [ARCON_CORE_PRINCIPLE_v2.md](./ARCON_CORE_PRINCIPLE_v2.md) | **Authoritative (v2):** governing principles — architectural/cognitive independence, local-first, cognitive authority, memory/tool/learning governance |
| [ARCON_ROADMAP_v2.md](./ARCON_ROADMAP_v2.md) | **Authoritative (v2):** development roadmap — M14c-B–M14c-F, M15, LLM-0–LLM-3, M16, M17, M18+; current statuses |
| [ARCHITECTURE.md](./ARCHITECTURE.md) | Implemented system architecture, subsystems, data flow, persistence, TypeScript/Python boundary, official v2 direction |
| [COGNITIVE_ARCHITECTURE.md](./COGNITIVE_ARCHITECTURE.md) | The cognitive loop: Observation → Working Memory → Attention → ConceptFormation → Association → Prediction → Learning → PatternStore → Episodic/Semantic Memory → MemoryConsolidation → Motivation → Curiosity → Goals → GoalEvaluator → CognitiveRuntimeAdapter (M14c-A–D) |
| [COGNITIVE_RUNTIME.md](./COGNITIVE_RUNTIME.md) | M14c cognitive runtime implementation: M14c-A–D complete, M14c-E BLOCKED, M14c-F COMPLETE_WITH_LIMITATIONS; runtime ordering, authority, limitations |
| [LANGUAGE_INTEGRATION.md](./LANGUAGE_INTEGRATION.md) | M17 language integration design: Phase 1 COMPLETE, Phase 2 COMPLETE (smoke-tested), Phase 3 COMPLETE_WITH_LIMITATIONS, Production bridge COMPLETE; feature flag default OFF, conversation history, context serializer reuse, model authority boundaries |
| [LANGUAGE_ARCHITECTURE.md](./LANGUAGE_ARCHITECTURE.md) | M15-A language subsystem data contracts plus M15-B language data governance: language observations, token/segment records, lexical entries, associations, grounding confidence; consent-aware data collection, provenance, deduplication, privacy filtering, dataset splitting, and reproducible preprocessing; contracts only, no language acquisition |
| [MODEL_DEVELOPMENT.md](./MODEL_DEVELOPMENT.md) | Models, adapters, datasets, training experiments, evaluation, model selection and limitations; v0.2/v0.3/v0.4 pilot results |
| [DEVELOPMENT.md](./DEVELOPMENT.md) | Prerequisites, installation, configuration, running Arcon, development workflow, commands |
| [TESTING.md](./TESTING.md) | Test suites, test commands, verified results, milestone test history, Windows EBUSY investigation |

## Experiments (retained as historical reference)

| Document | Purpose |
|---|---|
| [experiments/LLM_COGNITIVE_SCENARIOS.md](./experiments/LLM_COGNITIVE_SCENARIOS.md) | Five pre-registered fixed cognitive scenarios — the evaluation contract; expected outcomes must not be edited after model results exist |

Individual milestone experiment reports (M14c-B–F, M17 Phase 2, M17 Phase 3, production bridge) have been consolidated into `LANGUAGE_INTEGRATION.md`, `TESTING.md`, and `ARCHITECTURE.md`. The standalone reports under `docs/experiments/` that predate this consolidation have been archived to `docs/archive/` where they contain unique empirical evidence; references to removed report paths have been updated.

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

Official direction: **pretrained foundation model + Arcon-specific
fine-tuning + independent cognitive architecture.** Selected candidate:
`Qwen/Qwen3-1.7B-Base` (Base checkpoint), subject to LLM-0 validation —
planned, not implemented. The language model may propose; the Cognition
Engine validates and decides; memory remains in Arcon-controlled stores;
tool execution requires separate validation/permissions.

Historical: [CORE PRINCIPLE RULE.txt](../research/CORE PRINCIPLE RULE.txt)
is retained with a superseded banner. Its from-scratch / no-pretrained-weights
rules were replaced by v2; its independence, grounding, memory-separation and
governance concerns remain in force in updated form.

## Status

M1–M13, M14a, M14b, M14c-A–D complete; M14c-E **BLOCKED**; M14c-F
**COMPLETE_WITH_LIMITATIONS**. M17 Phase 1 **COMPLETE**; M17 Phase 2
**COMPLETE**; M17 Phase 3 **COMPLETE_WITH_LIMITATIONS**; M17 Production
bridge **COMPLETE** (feature flag default OFF; no adapter promoted to
production). Latest suite: **838 tests passing across 48 files**.
See [COGNITIVE_RUNTIME.md](./COGNITIVE_RUNTIME.md),
[LANGUAGE_INTEGRATION.md](./LANGUAGE_INTEGRATION.md),
[TESTING.md](./TESTING.md) and [ARCON_ROADMAP_v2.md](./ARCON_ROADMAP_v2.md).
