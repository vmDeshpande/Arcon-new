# Arcon pilot bootstrap dataset v0.2.0

Synthetic, human-reviewed pairs for the first Arcon fine-tuning pilot.
Fine-tuning is optional and is not a prerequisite for Arcon's identity or
personality; the Persona System maintains those independently under
`src/persona/`. This dataset is not a production dataset. No model-generated
targets, no private conversation history, no chain-of-thought traces.

## Composition (74 examples)

| Category | Train | Validation | Test | Total |
|---|---|---|---|---|
| arcon_identity | 11 | 4 | 3 | 18 |
| natural_conversation | 11 | 4 | 3 | 18 |
| cognitive_architecture | 9 | 4 | 3 | 16 |
| structured_proposal | 12 | 5 | 5 | 22 |
| **Total** | **43** | **17** | **14** | **74** |

Splits are stratified by category (target ~70/15/15, adjusted so every
category is represented in validation and test). The five fixed cognitive
integration scenarios (`docs/experiments/LLM_COGNITIVE_SCENARIOS.md`) are
excluded from all splits.

## Provenance

Every record carries `id`, `category`, `source`, `provenance`,
`generation_method` and `review_status`. Sources are the authoritative v2
documents (`ARCON_CORE_PRINCIPLE_v2`, `ARCON_ROADMAP_v2`,
`MODEL_DEVELOPMENT`, `COGNITIVE_ARCHITECTURE`), implemented TypeScript
contracts, and synthetic scenarios authored for this pilot. See
`manifest.json` for per-file SHA-256 hashes.

## Structured proposals

Proposal user turns embed the serialized cognitive context (schema v1,
see `src/llm/adapter.ts`). Assistant turns return a single-line JSON
proposal whose `proposed_intention` is a real `CandidateActionType`
(`src/cognition/decision/types.ts`) or `abstain`, and whose
`supporting_evidence_ids` are validated at generation time to exist in the
embedded context.

## Regenerate / validate

```
ml\arcon-slm\.venv\Scripts\python.exe ml\arcon-slm\scripts\prepare_dataset.py
ml\arcon-slm\.venv\Scripts\python.exe ml\arcon-slm\scripts\validate_dataset.py
```
