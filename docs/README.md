# Arcon Documentation

Authoritative project documentation for Arcon, an experimental developmental
cognitive agent.

## Permanent documents

| Document | Purpose |
|---|---|
| [ARCON_CORE_PRINCIPLE_v2.md](./ARCON_CORE_PRINCIPLE_v2.md) | **Authoritative (v2):** governing principles — architectural/cognitive independence, local-first, cognitive authority, memory/tool/learning governance |
| [ARCON_ROADMAP_v2.md](./ARCON_ROADMAP_v2.md) | **Authoritative (v2):** post-M14c-A roadmap — M14c-B–M14c-F, M15, LLM-0–LLM-3, M16, M17, M18+ |
| [MODEL_DEVELOPMENT.md](./MODEL_DEVELOPMENT.md) | Planned model sequence: LLM-0 validation of `Qwen/Qwen3-1.7B-Base`, LLM-1 identity/language adaptation, LLM-2 structured planning/tool use, LLM-3 evaluation/governance. Nothing implemented yet |
| [ARCHITECTURE.md](./ARCHITECTURE.md) | Implemented system architecture, subsystems, data flow, persistence, TypeScript/Python boundary, official v2 direction |
| [COGNITIVE_ARCHITECTURE.md](./COGNITIVE_ARCHITECTURE.md) | The cognitive loop: Observation → Working Memory → Attention → ConceptFormation → Association → Prediction → Learning → PatternStore → Episodic/Semantic Memory → Motivation → Curiosity → Goals → GoalEvaluator → CognitiveRuntimeAdapter (M14c-A) |
| [DEVELOPMENT.md](./DEVELOPMENT.md) | Prerequisites, installation, configuration, running Arcon, development workflow, commands |
| [TESTING.md](./TESTING.md) | Test suites, test commands, verified results, Windows EBUSY investigation |
| [BETA_STATUS.md](./BETA_STATUS.md) | Milestone status (M1–M13, M14a, M14b, M14c-A implemented; M14c-B next), verdicts, documented limitations |
| [RESEARCH.md](./RESEARCH.md) | Future research directions, labeled as research, not implemented functionality |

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

Historical: [CORE PRINCIPLE RULE.txt](../research/CORE%20PRINCIPLE%20RULE.txt)
is retained with a superseded banner. Its from-scratch / no-pretrained-weights
rules were replaced by v2; its independence, grounding, memory-separation and
governance concerns remain in force in updated form. The pre-M14 audit and
blueprint report lives at
[archive/M13_M14_AUDIT_REPORT.md](./archive/M13_M14_AUDIT_REPORT.md)
(historical; superseded where it conflicts with the v2 documents).

## Status

M1–M13, M14a, M14b, and M14c-A implemented (see BETA_STATUS.md for verified
test evidence). Next: M14c-B. No language model is integrated yet. See
[BETA_STATUS.md](./BETA_STATUS.md) and [ARCON_ROADMAP_v2.md](./ARCON_ROADMAP_v2.md).
