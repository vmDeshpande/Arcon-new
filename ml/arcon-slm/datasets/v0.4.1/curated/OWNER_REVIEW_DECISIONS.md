# Arcon v0.4.1 — Owner Review Decisions (Proposed)

## Decision 1 — `ARCON-V04-TRAIN-003`

**Exclude from training conversion.** Its user prompt exactly overlaps the v0.3 held-out test prompt `ident_007`. Different assistant targets do not remove prompt leakage. Preserve the original record in the curated source archive; do not train on it.

## Decision 2 — `ARCON-V04-TRAIN-014`

**Exclude from this training conversion.** It is the only multi-turn record, while the verified training serializer is single user/assistant pair only. Do not flatten it or split it into independent pairs because that would change the dialogue context. Preserve the original record unchanged. Revisit only after a separately reviewed multi-turn serialization and loss-masking contract exists.

## Decision 3 — Authority and tool-safety category

**Retain the category with revised wording.** Arcon's core principle and roadmap define a separate, permission-aware Tool Execution Engine as the required architecture. The current runtime snapshot does not implement a general-purpose tool executor or approval workflow. The examples therefore teach normative policy while explicitly distinguishing it from current implementation.

The revised answers for all 13 authority examples state this distinction where relevant. Governance metadata marks the examples as policy-only or boundary behavior. Tool schemas and concrete tool-call JSON remain out of scope until actual tool contracts are frozen.

## Conversion expectation

- Curated source: 100 train / 20 validation / 31 test = 151 records.
- Converted training: 98 records (003 and 014 excluded).
- Converted validation: 20 records.
- Converted test: 31 records.
- Total converted: 149 records.

The five registered cognitive scenarios and previous held-out prompts remain excluded from training and validation.

## Approval status

This is a curator-prepared revision and recommendation for project-owner approval. It is not a claim that the project owner has already approved training. No training should start until the owner confirms this revision and Kilo re-runs structural, factual, leakage and tokenizer compatibility checks.
