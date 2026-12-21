# Research

This document records genuine future research directions for Arcon. Everything
here is **research, not implemented functionality**. None of these items is
part of the current Beta, and none should be described as working capability.

## Source

This material was consolidated from the original deep cognitive architecture
research report (`docs/architecture/MILESTONE_6_3_COGNITIVE_RESEARCH.md`,
removed). The original report mixed established findings, hypotheses, analogies
and rejected ideas; this document keeps only the useful future directions,
each clearly labeled.

## 1. Uncertainty estimation

Estimated successor probability `p = n / N` with evidence strength `N`.
Normalized entropy `H / log(K)` as outcome uncertainty; Dirichlet posterior
variance as parameter uncertainty. Research only — not implemented.

## 2. Variable-order prediction

Context tree with backoff to shorter contexts when evidence is sparse;
bounded memory via pruning low-count contexts. Arcon currently uses fixed
first- and second-order contexts only. Research only.

## 3. Concept drift detection

ADWIN / Page-Hinkley / CUSUM style detection on the prediction-error stream,
with non-destructive response: mark drift, create new prototypes, keep old
ones. Not implemented.

## 4. Hierarchical / compositional representations

Factorization of representations (e.g. color, shape, movement) and online
disentangled feature learning. Clustering alone does not separate factors.
Not implemented.

## 5. Intrinsic motivation

Learning progress (reduction in prediction error over time) as an exploration
signal, balanced against raw novelty (noise chasing). A minimum viable
signal-driven mechanism is **implemented (M13)** — see `../../archive/BETA_STATUS.md`.
Principled signal derivation and learning-progress formulations remain
research directions.

## Superseded direction (v2)

The original research blanket-prohibited pretrained language models and
required a from-scratch, randomly initialized conversational model. That
rule is **superseded** by `../../ARCON_CORE_PRINCIPLE_v2.md`: Arcon may use
a pretrained foundation model (`Qwen/Qwen3-1.7B-Base` candidate) as its
language foundation, with fine-tuning **optional** and **not required** for
Arcon's identity or personality, while remaining architecturally and
cognitively independent. Sensorimotor grounding, statistical learning,
cross-situational association, receptive language, curiosity and memory
consolidation research remains useful; external models/datasets still
require license, privacy, local-operation and evaluation review. No
language capability below is implemented.

## Rejected approaches (from the original research)

- Pretrained LLM as cognitive core/authority — still rejected: a foundation
  model may be the *language* component (v2), never the replacement for
  Arcon's perception, memory, evidence, decisions or tool governance. The
  former blanket ban on pretrained weights as a language foundation is
  superseded (see above).
- Immediate deep neural networks — data/compute requirements, low
  explainability.
- Raw novelty maximization — noise chasing.

## Evaluation candidates (not adopted)

NumPy/SciPy, River, scikit-learn, PyTorch, FAISS/hnswlib were considered for
Python perception. None are repository dependencies; none are needed for the
current Beta. Future model training (LLM-1/LLM-2) may use ML tooling in a
separate workspace — see `../llm/MODEL_DEVELOPMENT.md` — without changing the
TypeScript runtime's dependencies.
Rust was considered for performance-critical kernels and deferred pending
profiling evidence.

## Open questions

- Optimal context depth for variable-order prediction?
- How to factorize features without labels?
- How to evaluate concept formation objectively?
