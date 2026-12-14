# ARCON — CORE PRINCIPLE
Version: 2.0
Adopted: 14 December 2026

Arcon must remain architecturally and cognitively independent, not
necessarily pretrained-weight independent.

Arcon is permitted to use a pretrained foundation model as its language
foundation and fine-tune it specifically for Arcon's identity,
personality, English conversation, instruction following, planning
proposals and structured tool use. The use of pretrained weights is not
a violation of Arcon's independence.

The objective is to build an independent, locally controlled cognitive
agent whose architecture, memory, goals, evidence, decisions, tools,
runtime and model lifecycle are owned and controlled by Arcon.

## Mandatory principles

1. **Architectural independence:** Arcon owns and controls its cognitive
   architecture, runtime, internal state and system interfaces.
2. **Local-first operation:** Core conversational and cognitive
   functionality must be capable of running locally without requiring
   an external LLM API.
3. **Model ownership:** The base model, exact revision, license,
   tokenizer, quantization, datasets, fine-tuning configuration,
   adapters and evaluation results must be documented and versioned.
4. **Arcon-specific adaptation:** The language model must be adapted and
   evaluated for Arcon's identity, personality, communication patterns,
   English conversation, planning proposals and tool interaction.
5. **Cognitive authority:** The Cognition Engine remains responsible for
   evidence validation, reasoning control, uncertainty, goals, decisions
   and learning governance. The language model may propose; it does not
   unilaterally authorize.
6. **Memory independence:** Episodic, semantic and procedural memories
   remain in Arcon-controlled stores. Model weights are not authoritative
   or current memory. Live facts must be retrieved from actual engines.
7. **Controlled tool execution:** The model emits structured tool
   requests. A separate Tool Execution Engine validates tool identity,
   arguments, permissions and risk before execution. High-impact
   operations require explicit approval.
8. **Controlled learning:** Model updates follow
   propose → prepare data → train candidate → evaluate → human approval
   → promote → rollback if needed. Never silently overwrite the active
   model.
9. **Data governance:** Training data must have provenance, appropriate
   rights, privacy filtering and train/validation/test separation.
   Private conversations and memory records are not automatically
   training data.
10. **Evidence over fluency:** Fluent language, confidence or lower
    training loss does not establish factual correctness, understanding
    or safe tool use.
11. **Honest capability claims:** Do not claim consciousness or
    capabilities that have not been demonstrated.
12. **Beta First, Sophistication Later:** Build the smallest reliable
    implementation that meets acceptance criteria.

## Authority boundary

The language model handles natural-language interpretation,
conversation, personality, identity presentation, response generation
and proposals for plans or tool calls.

The Cognition Engine validates proposals against Arcon's actual goals,
evidence, uncertainty and policies.

Specialized engines own memory, retrieval, perception, prediction,
learning and tool execution.

The language model must not bypass the Cognition Engine, directly
execute arbitrary commands, or silently modify authoritative memory.

## Model lifecycle

The pretrained base checkpoint remains identifiable and recoverable.
Arcon-specific adapters and fine-tuning artifacts are versioned
separately where possible. Every promoted model must have reproducible
training metadata, evaluation results and a rollback path.

## Superseded rule

The previous blanket prohibition on pretrained LLMs/SLMs and the
requirement that the conversational model be initialized randomly are
officially superseded by Version 2.0. The requirement for Arcon-owned
cognition, memory, evidence, decision-making, tool permissions and
local-first operation remains in force.
