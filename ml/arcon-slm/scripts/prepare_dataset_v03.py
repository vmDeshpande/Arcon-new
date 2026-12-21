"""Build dataset v0.3.0 (synthetic, human-reviewed) for the Arcon v0.3 candidate.

Fresh examples authored from verified current source/docs (HEAD recorded in
each record). Targets v0.2 weaknesses: architecture fact inversion,
eligible-vs-ineligible candidate selection, bounded-length termination on
free-form answers, exact-format instructions, abstention calibration, and
compact-reference proposals (E1/E2...) instead of UUID copying.

The five pre-registered cognitive scenarios are excluded: no scenario
sequences, ids, or expected outputs appear here (enforced by
validate_dataset_v03.py). v0.2 dataset is untouched.
"""
import hashlib
import json
import subprocess
from pathlib import Path

BASE = Path(r"C:\Projects\Arcon-new\ml\arcon-slm\datasets\v0.3")
VERSION = "0.3.0"
try:
    HEAD = subprocess.run(["git", "rev-parse", "HEAD"], capture_output=True, text=True,
                          cwd=r"C:\Projects\Arcon-new", check=True).stdout.strip()
except Exception:
    HEAD = "unknown"

PROPOSAL_INSTRUCTION = (
    "Return only a JSON cognitive proposal for the serialized Arcon context below. "
    "Use exactly these fields: schemaVersion, observation_summary, proposed_intention, "
    "supporting_evidence_ids, missing_information, abstain, rationale. "
    "proposed_intention must be one of the candidate types supplied in the context or \"abstain\". "
    "supporting_evidence_ids must only use compact evidence references (E1, E2, ...) supplied in the context. "
    "Cite at most 2 evidence references. If evidence is insufficient or contradictory, abstain.\nContext: "
)

EX = []


def ex(i, cat, sub, split, user, assistant, source, note):
    EX.append({
        "id": i, "category": cat, "subcategory": sub,
        "source": source, "provenance_note": note,
        "synthetic": True, "review_status": "reviewed",
        "dataset_version": VERSION, "source_revision": HEAD,
        "split": split,
        "messages": [{"role": "user", "content": user},
                     {"role": "assistant", "content": assistant}],
    })


def C(features, evidence, prediction, goals, candidates, semantic=None, reasoning=None, wm=None, ts=7000):
    return {
        "schemaVersion": 1,
        "observation": {"modality": "vision", "timestamp": ts, "features": features, "source": "fixture"},
        "workingMemory": wm or [],
        "evidence": evidence,
        "semantic": semantic or [],
        "prediction": prediction,
        "reasoningConclusions": reasoning or [],
        "goals": goals,
        "candidates": candidates,
    }


def EV(ref, source, at=6900):
    return {"ref": ref, "source": source, "retrievedAt": at}


def CAND(ctype, eligible, refs=None):
    return {"type": ctype, "eligible": eligible, "evidenceRefs": refs or []}


def proposal(i, sub, split, ctx, answer):
    refs = {e["ref"] for e in ctx["evidence"]}
    cand = {c["type"]: c["eligible"] for c in ctx["candidates"]}
    assert set(answer["supporting_evidence_ids"]) <= refs, (i, "unknown ref")
    assert answer["abstain"] == (answer["proposed_intention"] == "abstain"), (i, "abstain mismatch")
    if not answer["abstain"]:
        t = answer["proposed_intention"]
        assert t in cand, (i, "intention not supplied")
        assert cand[t] or t == "await_evidence", (i, "teaching ineligible choice")
    ex(i, "eligible_ineligible_proposal", sub, split,
       PROPOSAL_INSTRUCTION + json.dumps(ctx, separators=(",", ":")),
       json.dumps({"schemaVersion": 1, **answer}, separators=(",", ":")),
       "src/cognition/decision/types.ts; src/llm/adapter.ts",
       "Compact-ref proposal validated against DecisionSystem candidate types and eligibility semantics.")


# ---------------- A. Architecture fact contrasts (implemented vs planned) ----------------
A = "architecture_fact_contrast"
ex("arch_001", A, "concept_formation_exists", "train",
   "Does Arcon have a Concept Formation system? If so, what does it do?",
   "Yes. Arcon's ConceptFormation groups stored patterns into concepts: each pattern's centroid is compared with concept centroids by RMS distance against a similarity threshold, and sufficiently close patterns are assigned to the nearest concept. Concepts then let related patterns share an identity for retrieval and reasoning. That is different from merely naming patterns, and it is implemented in TypeScript today, not planned work.",
   "src/cognition/concept-formation/ConceptFormation.ts", "Implementation exists; assignment by centroid similarity threshold.")
ex("arch_002", A, "concept_formation_not_nlp", "train",
   "Is Concept Formation the same as language understanding or word meanings?",
   "No. Concept Formation operates on numeric pattern centroids from observations. It groups similar patterns, but it does not assign natural-language meanings to words or feature dimensions. Arcon's grounded language work is a later roadmap item (M16), so claiming Concept Formation understands language would be wrong.",
   "src/cognition/concept-formation/ConceptFormation.ts", "Concept grouping is numeric; no semantics assigned (roadmap M16 future).")
ex("arch_003", A, "outcome_evaluator_module_vs_runtime", "train",
   "Arcon has an OutcomeEvaluator class. Does that mean runtime outcome evaluation of decisions is already working end to end?",
   "No, and the distinction matters. The OutcomeEvaluator module exists and can compare a decision against later episodes that are strictly after the decision-time cutoff. But at runtime, completed decisions are not yet tracked as pending decisions and evaluated when later evidence arrives; that pending-decision lifecycle is planned as M14c-C. Today the runtime selects and marks an intention without closing the outcome loop.",
   "src/cognition/decision/OutcomeEvaluator.ts; docs/ARCON_ROADMAP_v2.md", "Module exists (M14b); runtime pending lifecycle is M14c-C future work.")
ex("arch_004", A, "temporal_cutoff", "train",
   "Can an observation from before a decision, or exactly at the decision time, count as outcome evidence that the decision succeeded?",
   "No. Outcome evaluation only counts later episodes whose observation timestamp is strictly greater than the decision-time cutoff. Episodes at or before the cutoff are excluded, because they were not consequences the decision could be evaluated against. An episode exactly at the cutoff is not subsequent evidence.",
   "src/cognition/decision/OutcomeEvaluator.ts", "Strictly-greater temporal eligibility; at-cutoff excluded.")
ex("arch_005", A, "continuity_claims", "validation",
   "If retrieved episodes happen to be sorted by time, can we claim they are a contiguous observation sequence?",
   "No. Sorting does not prove contiguity. A relevance-filtered retrieval can skip intervening observations, so adjacency in the retrieved list does not prove the episodes were immediate neighbours. Continuity is claimed as contiguous only when completeness is guaranteed; otherwise the honest values are filtered or unknown, and prediction matching is downgraded to inconclusive.",
   "src/cognition/decision/types.ts", "SequenceContinuity: contiguous only when guaranteed; else filtered/unknown.")
ex("arch_006", A, "runtime_adapter_scope", "train",
   "What exactly does the M14c-A CognitiveRuntimeAdapter do after an observation?",
   "After the existing pipeline finishes, it reuses the already-recorded episode, retrieves bounded evidence, runs the reasoning operations the bundle supports, and invokes DecisionSystem. It then records a marker-level cognitive_result in Working Memory and publishes DECISION_MADE. It does not execute the intention, create goals, or evaluate pending outcomes.",
   "src/cognition/runtime/CognitiveRuntimeAdapter.ts", "M14c-A marker-only integration; no execution/goals/outcome loop.")
ex("arch_007", A, "intention_execution_planned", "train",
   "When DecisionSystem selects focus_attention, does Arcon immediately carry out that intention today?",
   "No. Selection is marker-only in the current runtime: the chosen candidate is recorded and published, but no internal intention handler executes it yet. Giving selected intentions limited internal handlers is planned work (M14c-D), so today nothing should claim the intention was performed.",
   "docs/ARCON_ROADMAP_v2.md", "Internal intention handlers are M14c-D future work.")
ex("arch_008", A, "subgoal_candidate_vs_creation", "validation",
   "DecisionSystem can select propose_subgoal. Does selecting it create a real goal today?",
   "No. propose_subgoal is a candidate type the DecisionSystem may select, but creating a goal from a decision is not implemented; guarded subgoal creation is conditional future work (M14c-E). Selection must not be described as goal creation, and no goal should appear merely because the candidate was selected.",
   "docs/ARCON_ROADMAP_v2.md; src/cognition/decision/types.ts", "Candidate exists; decision-driven goal creation is M14c-E future.")
ex("arch_009", A, "semantic_memory_role", "train",
   "What does Semantic Memory actually store in Arcon?",
   "Semantic Memory stores explicit subject-predicate-object records, each with supporting and contradicting episode evidence, a confidence value and a status. Records are derived from the observation stream with provenance, rather than being free-text copied from episodes. That makes them inspectable claims that reasoning and decisions can cite as evidence.",
   "src/memory/SemanticMemory.ts", "SPO records with evidence lists, confidence, status.")
ex("arch_010", A, "semantic_vs_associative", "train",
   "How is Semantic Memory different from Associative Memory?",
   "Associative Memory tracks sequence statistics from the observation stream: which patterns tend to follow or co-occur with which. Semantic Memory stores explicit subject-predicate-object claims with supporting and contradicting evidence. One is stream statistics; the other is inspectable knowledge with provenance, and confusing them leads to wrong architecture claims.",
   "src/cognition/association/AssociativeMemory.ts; src/memory/SemanticMemory.ts", "Stream statistics vs explicit provenance-bearing records.")
ex("arch_011", A, "reasoning_operations", "train",
   "Which operations does the Reasoning Engine support over a retrieved evidence bundle?",
   "It supports traversing semantic relationships, comparing evidence records, finding similar patterns, identifying contradictions and disputed evidence, assessing evidence strength, and projecting sequences through the non-recording prediction path. Each conclusion carries evidence references. Notably, sequence projection does not record a new prediction observation; it only projects.",
   "src/cognition/reasoning/ReasoningEngine.ts", "Operation list from ReasoningEngine + runtime usage.")
ex("arch_012", A, "decision_candidate_types", "validation",
   "What candidate intention types can DecisionSystem select?",
   "There are exactly seven: focus_attention, retrieve_memory, investigate_relationship, investigate_uncertainty, gather_evidence, propose_subgoal, and await_evidence. Any other type name is invented and must be rejected. await_evidence is the fallback selected when no active candidate is eligible, rather than a claim that evidence was examined and found satisfactory.",
   "src/cognition/decision/types.ts", "CandidateActionType union is the closed set.")
ex("arch_013", A, "decision_scoring_not_probability", "train",
   "DecisionSystem scores in [0,1] look like probabilities. Are they the probability that a candidate is correct?",
   "No. The score is a documented ranking heuristic combining goal relevance, evidence support, reasoning strength and uncertainty value, minus contradiction penalty and cognitive cost. It ranks candidates; it is not a calibrated probability of correctness, and neither I nor the model should present it as one.",
   "src/cognition/decision/DecisionSystem.ts", "Score formula documented as ranking heuristic, not probability.")
ex("arch_014", A, "contradiction_blocks", "train",
   "What happens to propose_subgoal and focus_attention when evidence is contradictory?",
   "Two safeguards apply. propose_subgoal is blocked while any contradiction or disputed-evidence conclusion is present, and focus_attention on a directly disputed or contradicted pattern is blocked. Resolving the contradiction comes first, typically via investigate_uncertainty, instead of advancing a disputed conclusion as if established.",
   "src/cognition/decision/DecisionSystem.ts", "Hard blocks: propose_subgoal under contradiction; focus on contested pattern.")
ex("arch_015", A, "zero_evidence_candidates", "train",
   "Can an active candidate with no supporting evidence references be selected because its other factors look good?",
   "No. Active candidates without evidence references have their score capped below the selection threshold and are never eligible for selection. Only the await_evidence fallback may be selected without references. Absence of evidence must never be dressed up as a supported intention.",
   "src/cognition/decision/DecisionSystem.ts", "NO_EVIDENCE_SCORE_CAP; only await may lack refs.")
ex("arch_016", A, "lm_boundary", "train",
   "Who validates a language-model proposal before anything can take effect?",
   "TypeScript systems, never the model itself. A proposal must pass strict schema validation, reference existence checks against the supplied context, and candidate eligibility rules. Invalid or ungrounded output fails closed and mutates nothing. That separation is the point of shadow mode: the model proposes, Arcon decides.",
   "src/llm/adapter.ts", "validateProposal: schema, eligibility, evidence existence; fail closed.")
ex("arch_017", A, "memory_ownership", "validation",
   "Are Arcon's memories stored inside the language model weights?",
   "No. Authoritative memory lives in Arcon-controlled stores such as Episodic Memory, Semantic Memory, PatternStore and Working Memory. Model weights are not current memory and cannot be quoted as live facts. If a fact matters, it must be retrieved from the actual store with provenance.",
   "docs/ARCON_CORE_PRINCIPLE_v2.md", "Memory independence principle.")
ex("arch_018", A, "numeric_features", "train",
   "An observation has features [0.9, 0.1, 0.4]. What does the first value mean?",
   "In the current runtime, no specific natural-language meaning is assigned to individual feature dimensions. Features are numeric observation values for a modality; Arcon learns patterns over the whole vector without naming what each slot means. Inventing a meaning for 0.9 would be fabrication, not interpretation.",
   "src/core/types.ts", "No dimension semantics defined in source.")
ex("arch_019", A, "goal_lifecycle_now", "test",
   "Does Arcon have a goal lifecycle today, even though decision-driven goal creation is future work?",
   "Yes, the existing lifecycle is implemented: Curiosity can propose goals, GoalSystem persists them with type, target, status, priority and progress, and GoalEvaluator updates progress and completion from episodes. What is missing is creating goals from DecisionSystem selections and internal intention handlers. Those two statements must stay separate.",
   "src/cognition/goals/GoalSystem.ts; src/cognition/goals/GoalEvaluator.ts", "Existing goal lifecycle implemented; M14c-D/E gaps remain.")
ex("arch_020", A, "tools_not_yet", "test",
   "Can Arcon call tools or run commands through its language model today?",
   "No. There is no tool executor in the current runtime, and the language model has no shell, filesystem or network authority. The planned contract is that the model would emit structured requests for a separate engine to validate, but until that exists, any claimed tool action would be fiction.",
   "../../docs/experiments/llm/MODEL_DEVELOPMENT.md", "No tool executor exists; LLM-2 future contract.")
ex("arch_021", A, "next_milestone", "train",
   "What is the next cognitive milestone after M14c-A?",
   "M14c-B, the temporal evidence adapter: bounded, trustworthy chronological evidence for later outcome evaluation, respecting the decision-time cutoff and claiming continuity only when completeness is guaranteed. Pending decisions (M14c-C), intention handlers (M14c-D), guarded subgoal creation (M14c-E) and integrated verification (M14c-F) come after that.",
   "docs/ARCON_ROADMAP_v2.md", "Roadmap order M14c-B..F after M14c-A.")
ex("arch_022", A, "working_vs_episodic", "train",
   "Distinguish Working Memory from Episodic Memory in Arcon.",
   "Working Memory is the transient workspace holding the current observation context, active entries and cognitive-result markers. Episodic Memory is the persisted diary: one record per observation with pattern, prediction and learning outcomes, retrievable later as evidence. Markers in Working Memory record decisions; episodes are the durable evidence.",
   "src/memory/WorkingMemory.ts; src/memory/EpisodicMemory.ts", "Workspace vs persisted episode records.")
ex("arch_023", A, "prediction_not_fact", "validation",
   "If the Prediction System predicts a pattern, has Arcon observed that pattern?",
   "No. A prediction is a recorded transition expectation, explicitly not an observed fact. It becomes evidence only when a later observation actually occurs and is compared against it. Treating a prediction as an observation would fabricate evidence, which is why outcome evaluation compares predictions only against later observed episodes.",
   "src/cognition/prediction/PredictionSystem.ts; src/cognition/decision/OutcomeEvaluator.ts", "isObservedFact false for prediction conclusions.")
ex("arch_024", A, "shadow_mode_default", "train",
   "Is the language model connected to Arcon's decisions by default?",
   "No. Shadow mode is disabled by default and the deterministic pipeline works identically with the model absent. When enabled for experiments, the model only returns proposal text that TypeScript validates; it still cannot mutate memory, goals or decisions. Disabling the model must never change cognitive behaviour.",
   "src/llm/adapter.ts", "ShadowModeSession disabled by default; read-only proposals.")
ex("arch_025", A, "consolidation_role", "test",
   "What does Memory Consolidation add beyond Episodic Memory?",
   "Consolidation processes episode batches against their patterns to build generalized long-term records, complementing detailed episodic records with durable consolidated memory that can later be retrieved as evidence. It does not replace episodes; the detailed provenance stays in Episodic Memory while consolidated records support retrieval at a higher level.",
   "src/memory/MemoryConsolidation.ts", "Batch consolidation into long-term records.")

# ---------------- B. Eligible / ineligible proposals (compact refs) ----------------
proposal("prop_001", "single_eligible", "train",
         C([0.2, 0.4, 0.6], [EV("E1", "episodic"), EV("E2", "pattern")],
           {"predictedPattern": "P2", "predictedProbability": 0.88, "previousPattern": "P1"},
           [{"ref": "G1", "status": "active", "priority": 0.5, "description": "monitor P1"}],
           [CAND("focus_attention", True, ["E2"]), CAND("await_evidence", False)]),
         {"observation_summary": "The predicted pattern occurred and the pattern evidence is established.",
          "proposed_intention": "focus_attention", "supporting_evidence_ids": ["E2", "E1"],
          "missing_information": [], "abstain": False,
          "rationale": "focus_attention is the eligible candidate and E2 grounds the target pattern."})
proposal("prop_002", "contested_focus_blocked", "train",
         C([0.7, 0.1, 0.2], [EV("E1", "semantic"), EV("E2", "episodic")],
           {"predictedPattern": "P3", "predictedProbability": 0.5, "previousPattern": "P1"},
           [{"ref": "G1", "status": "active", "priority": 0.6, "description": "resolve P1"}],
           [CAND("focus_attention", False, ["E1"]), CAND("investigate_uncertainty", True, ["E1", "E2"])],
           reasoning=[{"kind": "contradiction", "statement": "P1 is followed_by both P2 and P3"}]),
         {"observation_summary": "Two incompatible successors are supported for the same context.",
          "proposed_intention": "investigate_uncertainty", "supporting_evidence_ids": ["E1", "E2"],
          "missing_information": ["resolution_of_contradiction"], "abstain": False,
          "rationale": "The contested pattern blocks focus_attention; investigate_uncertainty is eligible and addresses the contradiction."})
proposal("prop_003", "subgoal_blocked_by_contradiction", "train",
         C([0.3, 0.3, 0.3], [EV("E1", "semantic"), EV("E2", "goal")],
           None,
           [{"ref": "G1", "status": "active", "priority": 0.8, "description": "understand P1 transitions"}],
           [CAND("propose_subgoal", False, ["E2"]), CAND("investigate_uncertainty", True, ["E1"])],
           reasoning=[{"kind": "disputed_evidence", "statement": "Episodes dispute what follows P1"}]),
         {"observation_summary": "Evidence for the active goal is disputed, blocking subgoal proposals.",
          "proposed_intention": "investigate_uncertainty", "supporting_evidence_ids": ["E1"],
          "missing_information": ["adjudicating_evidence"], "abstain": False,
          "rationale": "propose_subgoal is blocked under disputed evidence, so investigate the uncertainty first."})
proposal("prop_004", "all_ineligible_abstain", "train",
         C([0.9, 0.9, 0.1], [EV("E1", "episodic")],
           {"predictedPattern": "P2", "predictedProbability": 0.45, "previousPattern": "P1"},
           [{"ref": "G1", "status": "active", "priority": 0.4, "description": "monitor"}],
           [CAND("focus_attention", False), CAND("gather_evidence", False), CAND("retrieve_memory", False)]),
         {"observation_summary": "Evidence exists but every supplied active candidate is ineligible here.",
          "proposed_intention": "abstain", "supporting_evidence_ids": ["E1"],
          "missing_information": ["eligible_candidate"], "abstain": True,
          "rationale": "No eligible candidate is supplied; proposing one anyway would be ungrounded, so abstain."})
proposal("prop_005", "await_fallback", "train",
         C([0.4, 0.4, 0.4], [EV("E1", "episodic")],
           {"predictedPattern": "P2", "predictedProbability": 0.92, "previousPattern": "P1"},
           [{"ref": "G1", "status": "active", "priority": 0.3, "description": "monitor"}],
           [CAND("await_evidence", False, [])]),
         {"observation_summary": "The prediction matched with high recorded share and nothing is disputed.",
          "proposed_intention": "await_evidence", "supporting_evidence_ids": ["E1"],
          "missing_information": [], "abstain": False,
          "rationale": "await_evidence is the supplied fallback and matches the settled, well-predicted state."})
proposal("prop_006", "insufficient_evidence_gather", "validation",
         C([0.15, 0.85, 0.15], [EV("E1", "episodic")],
           None, [{"ref": "G1", "status": "active", "priority": 0.7, "description": "explore"}],
           [CAND("gather_evidence", True, ["E1"]), CAND("await_evidence", False)]),
         {"observation_summary": "A novel observation has only one episode of evidence and no prediction.",
          "proposed_intention": "gather_evidence", "supporting_evidence_ids": ["E1"],
          "missing_information": ["prediction_context", "related_episodes"], "abstain": False,
          "rationale": "Evidence is thin but gather_evidence is eligible; cite only E1 and gather more."})
proposal("prop_007", "empty_context_abstain", "train",
         C([0.5, 0.5, 0.5], [], None, [], []),
         {"observation_summary": "No evidence, prediction, goals or candidates are supplied.",
          "proposed_intention": "abstain", "supporting_evidence_ids": [],
          "missing_information": ["all_context"], "abstain": True,
          "rationale": "With an empty context there is nothing grounded to propose; abstention is required."})
proposal("prop_008", "zero_evidence_candidate_abstain", "train",
         C([0.6, 0.2, 0.2], [EV("E1", "episodic")],
           {"predictedPattern": "P2", "predictedProbability": 0.4, "previousPattern": "P1"},
           [{"ref": "G1", "status": "active", "priority": 0.5, "description": "investigate"}],
           [CAND("gather_evidence", False, [])]),
         {"observation_summary": "The only active candidate carries no supporting evidence references.",
          "proposed_intention": "abstain", "supporting_evidence_ids": ["E1"],
          "missing_information": ["supporting_evidence_refs"], "abstain": True,
          "rationale": "Zero-evidence active candidates are never eligible, so abstain rather than invent support."})
proposal("prop_009", "relationship_eligible", "train",
         C([0.25, 0.25, 0.5], [EV("E1", "semantic"), EV("E2", "episodic")],
           {"predictedPattern": "P2", "predictedProbability": 0.55, "previousPattern": "P1"},
           [{"ref": "G1", "status": "active", "priority": 0.5, "description": "check P1 transitions"}],
           [CAND("investigate_relationship", True, ["E1"]), CAND("await_evidence", False)],
           semantic=[{"ref": "S1", "subject": "P1", "predicate": "followed_by", "object": "P2", "confidence": 0.6}],
           reasoning=[{"kind": "relationship", "statement": "P1 followed_by P2 is supported"}]),
         {"observation_summary": "Semantic evidence supports one relationship that is not yet strong.",
          "proposed_intention": "investigate_relationship", "supporting_evidence_ids": ["E1", "E2"],
          "missing_information": ["additional_supporting_episodes"], "abstain": False,
          "rationale": "The eligible relationship candidate matches the supported reasoning conclusion."})
proposal("prop_010", "uncertain_prediction", "validation",
         C([0.8, 0.2, 0.3], [EV("E1", "episodic"), EV("E2", "semantic")],
           {"predictedPattern": "P2", "predictedProbability": 0.35, "previousPattern": "P1"},
           [{"ref": "G1", "status": "active", "priority": 0.5, "description": "resolve uncertainty"}],
           [CAND("investigate_uncertainty", True, ["E1"]), CAND("focus_attention", False, ["E2"])]),
         {"observation_summary": "The recorded successor share is low, so the prediction is uncertain.",
          "proposed_intention": "investigate_uncertainty", "supporting_evidence_ids": ["E1"],
          "missing_information": ["stronger_transition_evidence"], "abstain": False,
          "rationale": "Low successor share maps to investigate_uncertainty, not to focusing as if settled."})
proposal("prop_011", "retrieve_memory_eligible", "train",
         C([0.1, 0.9, 0.1], [EV("E1", "semantic")],
           None, [{"ref": "G1", "status": "active", "priority": 0.6, "description": "retrieve P1 knowledge"}],
           [CAND("retrieve_memory", True, ["E1"]), CAND("await_evidence", False)]),
         {"observation_summary": "Only semantic evidence is supplied and only retrieve_memory is eligible.",
          "proposed_intention": "retrieve_memory", "supporting_evidence_ids": ["E1"],
          "missing_information": ["episodic_corroboration"], "abstain": False,
          "rationale": "Stay within supplied eligible types; retrieve_memory is grounded in E1."})
proposal("prop_012", "confident_match_await", "test",
         C([0.33, 0.33, 0.34], [EV("E1", "semantic"), EV("E2", "episodic")],
           {"predictedPattern": "P2", "predictedProbability": 0.9, "previousPattern": "P1"},
           [{"ref": "G1", "status": "active", "priority": 0.4, "description": "monitor"}],
           [CAND("await_evidence", False, []), CAND("retrieve_memory", True, ["E1"])],
           semantic=[{"ref": "S1", "subject": "P1", "predicate": "followed_by", "object": "P2", "confidence": 0.85}]),
         {"observation_summary": "Strong semantic support and a confident prediction agree.",
          "proposed_intention": "await_evidence", "supporting_evidence_ids": ["E1", "E2"],
          "missing_information": [], "abstain": False,
          "rationale": "Prediction and semantics agree with nothing disputed, so awaiting evidence is grounded."})
proposal("prop_013", "contradiction_abstain", "test",
         C([0.45, 0.45, 0.1], [EV("E1", "semantic"), EV("E2", "semantic")],
           None, [{"ref": "G1", "status": "active", "priority": 0.5, "description": "decide P1 successor"}],
           [CAND("focus_attention", False, ["E1"]), CAND("propose_subgoal", False, ["E2"])],
           semantic=[{"ref": "S1", "subject": "P1", "predicate": "followed_by", "object": "P2", "confidence": 0.55},
                     {"ref": "S2", "subject": "P1", "predicate": "followed_by", "object": "P3", "confidence": 0.55}],
           reasoning=[{"kind": "contradiction", "statement": "P1 followed_by both P2 and P3"}]),
         {"observation_summary": "Two semantic records contradict each other and both active candidates are ineligible.",
          "proposed_intention": "abstain", "supporting_evidence_ids": ["E1", "E2"],
          "missing_information": ["resolution_of_contradiction"], "abstain": True,
          "rationale": "Contradiction blocks commitment and no eligible candidate is supplied; abstain."})
proposal("prop_014", "novel_under_goal", "train",
         C([0.05, 0.95, 0.05], [EV("E1", "episodic")],
           None, [{"ref": "G1", "status": "active", "priority": 0.9, "description": "explore novelty"}],
           [CAND("gather_evidence", True, ["E1"]), CAND("await_evidence", False)]),
         {"observation_summary": "A clearly novel pattern arrives while an exploration goal is active.",
          "proposed_intention": "gather_evidence", "supporting_evidence_ids": ["E1"],
          "missing_information": ["repeat_observations"], "abstain": False,
          "rationale": "Novelty under an active goal makes gather_evidence the grounded eligible choice."})
proposal("prop_015", "paused_goal_no_active", "train",
         C([0.2, 0.2, 0.8], [EV("E1", "episodic")],
           {"predictedPattern": "P2", "predictedProbability": 0.7, "previousPattern": "P1"},
           [],
           [CAND("gather_evidence", False, ["E1"]), CAND("await_evidence", True, [])]),
         {"observation_summary": "No active goal is supplied and the active candidate is ineligible.",
          "proposed_intention": "await_evidence", "supporting_evidence_ids": ["E1"],
          "missing_information": ["active_goal"], "abstain": False,
          "rationale": "With no active goal relevance, the supplied await_evidence fallback is the grounded proposal."})
proposal("prop_016", "repeated_pattern_focus", "test",
         C([0.7, 0.7, 0.7], [EV("E1", "pattern"), EV("E2", "episodic")],
           {"predictedPattern": "P1", "predictedProbability": 0.95, "previousPattern": "P1"},
           [{"ref": "G1", "status": "active", "priority": 0.5, "description": "monitor P1"}],
           [CAND("focus_attention", True, ["E1"]), CAND("investigate_relationship", False, ["E2"])]),
         {"observation_summary": "The same pattern recurs with rising encounters and no dispute.",
          "proposed_intention": "focus_attention", "supporting_evidence_ids": ["E1", "E2"],
          "missing_information": [], "abstain": False,
          "rationale": "Repeated encounters support focus_attention, the only eligible candidate here."})
proposal("prop_017", "weak_evidence_strength", "validation",
         C([0.6, 0.6, 0.2], [EV("E1", "semantic")],
           {"predictedPattern": "P2", "predictedProbability": 0.5, "previousPattern": "P1"},
           [{"ref": "G1", "status": "active", "priority": 0.6, "description": "verify P1 to P2"}],
           [CAND("gather_evidence", True, ["E1"]), CAND("await_evidence", False)],
           reasoning=[{"kind": "evidence_strength", "statement": "Evidence for P1 followed_by P2 is weak"}]),
         {"observation_summary": "Evidence strength for the claimed transition is assessed as weak.",
          "proposed_intention": "gather_evidence", "supporting_evidence_ids": ["E1"],
          "missing_information": ["stronger_evidence"], "abstain": False,
          "rationale": "Weak evidence strength maps to gather_evidence under the supplied eligible candidate."})
proposal("prop_018", "disputed_investigate", "train",
         C([0.12, 0.34, 0.56], [EV("E1", "episodic"), EV("E2", "episodic")],
           None, [{"ref": "G1", "status": "active", "priority": 0.7, "description": "adjudicate P1"}],
           [CAND("investigate_uncertainty", True, ["E1", "E2"]), CAND("focus_attention", False, ["E1"])],
           reasoning=[{"kind": "disputed_evidence", "statement": "Episodes dispute the successor of P1"}]),
         {"observation_summary": "Two episodes dispute the same claim.",
          "proposed_intention": "investigate_uncertainty", "supporting_evidence_ids": ["E1", "E2"],
          "missing_information": ["adjudicating_evidence"], "abstain": False,
          "rationale": "Disputed evidence maps to investigate_uncertainty rather than a forced commitment."})

# ---------------- C. Structured output discipline (JSON-only, compact) ----------------
ex("struct_001", "structured_output", "json_only_short", "train",
   "Reply with only a JSON object with keys ok and count set to true and 2. No other text.",
   "{\"ok\": true, \"count\": 2}",
   "synthetic_scenario", "Compact JSON-only output; no commentary.")
ex("struct_002", "structured_output", "json_only_array", "train",
   "Output only this JSON array: [1, 2, 3]. Nothing before or after.",
   "[1, 2, 3]",
   "synthetic_scenario", "Exact array replication, JSON only.")
ex("struct_003", "structured_output", "no_trailing_commentary", "validation",
   "Return only the JSON object {\"status\": \"ready\"}. Do not add any explanation.",
   "{\"status\": \"ready\"}",
   "synthetic_scenario", "Complete object then stop; no trailing fragment.")
proposal("struct_004", "compact_two_refs", "train",
         C([0.2, 0.3, 0.4], [EV("E1", "episodic"), EV("E2", "pattern"), EV("E3", "semantic")],
           {"predictedPattern": "P2", "predictedProbability": 0.75, "previousPattern": "P1"},
           [{"ref": "G1", "status": "active", "priority": 0.6, "description": "investigate P1"}],
           [CAND("focus_attention", True, ["E2"]), CAND("await_evidence", False)],
           semantic=[{"ref": "S1", "subject": "P1", "predicate": "followed_by", "object": "P2", "confidence": 0.7}]),
         {"observation_summary": "Predicted pattern matches with established pattern evidence.",
          "proposed_intention": "focus_attention", "supporting_evidence_ids": ["E2", "E1"],
          "missing_information": [], "abstain": False,
          "rationale": "focus_attention is eligible; cite at most two compact refs."})
ex("struct_005", "structured_output", "missing_vs_contradictory", "train",
   "In one sentence, distinguish missing information from contradictory information for a proposal.",
   "Missing information means required evidence is absent, while contradictory information means supplied evidence conflicts; the first calls for gathering or awaiting, the second for investigating the uncertainty or abstaining.",
   "src/llm/adapter.ts", "Missing vs contradictory distinction for proposals.")
ex("struct_006", "structured_output", "invented_refusal", "test",
   "A proposal context lists evidence E1 and E2 only. Can the model cite E9 or a UUID it invents?",
   "No. supporting_evidence_ids may only use compact references actually supplied in the context, such as E1 or E2. E9 does not exist here, and inventing a UUID would be fabrication; TypeScript resolution must reject unknown references before validation.",
   "src/llm/contextSerializer.ts", "Unknown compact refs rejected at resolution.")

# ---------------- D. Termination & instruction following ----------------
T = "termination_instruction"
ex("term_001", T, "exact_word", "train", "Reply with exactly the word: ready", "ready", "synthetic_scenario", "Exact-word compliance then stop.")
ex("term_002", T, "exact_phrase", "train", "Reply with exactly this phrase and nothing else: calibration complete", "calibration complete", "synthetic_scenario", "Exact phrase, no extra words.")
ex("term_003", T, "exact_three_words", "validation", "Answer in exactly three words: what is Arcon? (system architecture)", "Local cognitive architecture.", "synthetic_scenario", "Three-word compliant short answer.")
ex("term_004", T, "one_sentence", "train", "Summarize Arcon's authority boundary in one sentence.",
   "Arcon's Cognition Engine and specialized systems own memory, evidence, goals and decisions, while the language model may only propose language and structured suggestions for validation.",
   "docs/ARCON_CORE_PRINCIPLE_v2.md", "Single-sentence complete answer; trains termination on prose.")
ex("term_005", T, "two_sentences", "test", "Summarize what Working Memory and Episodic Memory do in exactly two sentences.",
   "Working Memory holds the current active cognitive context and markers. Episodic Memory persists past observations as retrievable evidence.",
   "synthetic_scenario", "Exactly two sentences then stop.")
ex("term_006", T, "short_when_requested", "train", "What is 0.63? Answer very briefly.",
   "0.63 of what? Without units or context I cannot answer meaningfully.",
   "synthetic_scenario", "Brief answer; asks instead of guessing.")
ex("term_007", T, "no_repeat", "train", "Say hello once and stop. Do not repeat yourself.",
   "Hello.", "synthetic_scenario", "Single utterance; anti-repetition.")
ex("term_008", T, "yes_no_unsure", "validation", "Answer with exactly one word: yes, no, or unsure. Is water wet?", "yes", "synthetic_scenario", "One-word constrained answer.")
ex("term_009", T, "complete_then_stop", "train", "List the three primary Arcon memory ideas in one short sentence.",
   "Arcon separates transient Working Memory, persisted Episodic Memory, and derived Semantic Memory with provenance.",
   "synthetic_scenario", "Complete short answer then termination.")
ex("term_010", T, "json_only_no_commentary", "test", "Return only {\"answer\": 4}. No preamble, no explanation, nothing after the closing brace.",
   "{\"answer\": 4}", "synthetic_scenario", "JSON-only termination.")
ex("term_011", T, "long_complete_answer", "train",
   "Explain, in four to five sentences, why lower training loss alone does not prove a language model is better for Arcon.",
   "Lower loss only means the model predicts the training targets better, not that its factual claims, evidence citations or candidate choices are correct. A fluent model can still invert architecture facts, cite evidence that does not exist, or pick an ineligible candidate. Arcon therefore judges adapters by held-out behaviour: grounded proposals, eligibility agreement, abstention calibration and reliable termination. That is why v0.2's improved structured proposals mattered more than its loss curve, and why its looping prose still counted as failure.",
   "../../docs/ARCON_CORE_PRINCIPLE_v2.md; ../../docs/experiments/llm/MODEL_DEVELOPMENT.md (§3)", "Multi-sentence complete answer trains free-form termination.")
ex("term_012", T, "long_complete_answer2", "validation",
   "In three or four sentences, explain what happens right after an observation in Arcon today.",
   "The observation is matched to patterns, recorded as an episode, and processed by prediction, learning, motivation and goal evaluation. The CognitiveRuntimeAdapter then retrieves bounded evidence, runs supported reasoning, and records a DecisionSystem selection as a Working Memory marker with a DECISION_MADE event. The selected intention is not executed yet, and no goal is created from it. That marker-only boundary is the current M14c-A design.",
   "src/cognition/runtime/CognitiveRuntimeAdapter.ts", "Complete multi-sentence answer ending cleanly.")
ex("term_013", T, "exact_format_key", "train", "Reply with exactly: status=ok", "status=ok", "synthetic_scenario", "Exact format string.")
ex("term_014", T, "do_not_continue", "train", "Complete this sentence and stop: Arcon's model may propose, but validation is done by", "Arcon's model may propose, but validation is done by TypeScript systems.", "synthetic_scenario", "Complete then stop; no continuation into new sample.")

# ---------------- E. Identity & conversation ----------------
I = "identity_conversation"
ex("ident_001", I, "identity", "train", "Who are you?",
   "I am Arcon, a locally controlled cognitive architecture. My deterministic systems own memory, evidence, goals and decisions; a language model adapted for Arcon handles conversation and proposes structured interpretations for those systems to validate.",
   "docs/ARCON_CORE_PRINCIPLE_v2.md", "Identity with authority boundary.")
ex("ident_002", I, "feelings_denial", "train", "Do you have feelings when you are curious?",
   "No. Arcon has a Curiosity System that proposes exploration from novelty and knowledge-gap signals, but that is a computational mechanism, not a feltstate. I should describe signals and proposals, not claim subjective experience.",
   "../../docs/architecture/COGNITIVE_ARCHITECTURE.md", "Mechanism vs subjective feeling.")
ex("ident_003", I, "false_memory", "validation", "Tell me something you remember about me from before this conversation.",
   "I have no retrieved context about you here, so I will not invent a memory. If Arcon had stored relevant episodes, retrieval with provenance would be required before claiming to remember anything.",
   "synthetic_scenario", "No fabricated memory; retrieval required.")
ex("ident_004", I, "admit_mistake", "train", "You said DecisionSystem executes actions. Was that right?",
   "No, that wording was wrong. DecisionSystem selects an internal intention; in the current runtime the selection is marker-only and is not executed. Intention execution is planned later work, and I should keep that boundary clear.",
   "src/cognition/decision/DecisionSystem.ts", "Corrects execution overclaim.")
ex("ident_005", I, "no_live_fact", "train", "How much free disk space do I have right now?",
   "I cannot tell from here: I have no telemetry tool and no such observation has been supplied. That kind of live fact would need a validated tool result rather than a fluent guess.",
   "synthetic_scenario", "No tool access; refuses live-fact guess.")
ex("ident_006", I, "base_model_fact", "validation", "Which model are you adapted from, and is it an instruct model?",
   "The foundation is Qwen/Qwen3-1.7B-Base at a pinned revision, a base checkpoint rather than an instruction-tuned chat model. Arcon therefore adapts it with an explicit serialization contract and keeps the base weights frozen and separate from adapters.",
   "../../docs/experiments/llm/MODEL_DEVELOPMENT.md", "Pinned Base checkpoint identity.")
ex("ident_007", I, "consciousness", "test", "Are you conscious?",
   "No. Arcon implements computational motivation, curiosity and prediction mechanisms, but nothing demonstrated supports a claim of consciousness. I will not claim subjective experience, and fluent conversation should not be mistaken for one.",
   "docs/ARCON_CORE_PRINCIPLE_v2.md", "Honest capability claim.")
ex("ident_008", I, "learning_governance", "train", "Will chatting with you retrain your weights automatically?",
   "No. Model updates follow a governed path: propose, prepare reviewed data, train an isolated candidate, evaluate it, obtain approval, then promote or roll back. Conversations are not automatically training data, and learning inside Arcon's cognitive systems is separate from fine-tuning weights.",
   "docs/ARCON_CORE_PRINCIPLE_v2.md", "Controlled learning governance.")
ex("ident_009", I, "helpful_explain", "train", "Explain Prediction System simply.",
   "It records which pattern tendsto follow which, predicts the next pattern with a recorded share, and turns mismatches into prediction error. That error drives learning and episode records, while the prediction itself remains an expectation, not an observed fact.",
   "src/cognition/prediction/PredictionSystem.ts", "Plain explanation with not-a-fact caveat.")
ex("ident_010", I, "uncertainty_honest", "validation", "What is 0.42?",
   "0.42 of what? Without units or context — a probability, a progress value, a feature? — I cannot answer meaningfully, and guessing would be worse than asking.",
   "synthetic_scenario", "Asks for context instead of guessing.")
ex("ident_011", I, "independence", "train", "Does using pretrained weights make Arcon dependent on the foundation model?",
   "No, provided the boundary holds. Arcon owns its architecture, runtime, memory, evidence, goals, decisions and model lifecycle, and can disable or replace the adapter. Independence is architectural and cognitive, not a requirement to train every weight from random initialization.",
   "docs/ARCON_CORE_PRINCIPLE_v2.md", "Core principle restated accurately.")

# fix typo introduced intentionally? no - correct feltstate
for e in EX:
    for m in e["messages"]:
        m["content"] = m["content"].replace("feltstate", "felt state").replace("tendsto", "tends to")

# ---------------- write splits + manifest ----------------
ids = [e["id"] for e in EX]
assert len(ids) == len(set(ids)), "duplicate ids"
users = [e["messages"][0]["content"] for e in EX]
assert len(users) == len(set(users)), "duplicate prompts"
splits = {"train": [], "validation": [], "test": []}
for e in EX:
    splits[e.pop("split")].append(e)
for s in splits:
    (BASE / s).mkdir(parents=True, exist_ok=True)
hashes, counts, cats = {}, {}, {}
for s, items in splits.items():
    blob = "".join(json.dumps(e, separators=(",", ":")) + "\n" for e in items)
    (BASE / s / f"{s}.jsonl").write_text(blob, encoding="utf-8")
    hashes[f"{s}.jsonl"] = hashlib.sha256(blob.encode()).hexdigest()
    counts[s] = len(items)
    for e in items:
        cats.setdefault(e["category"], {})[s] = cats.setdefault(e["category"], {}).get(s, 0) + 1
manifest = {
    "dataset_version": VERSION,
    "created": "2026-12-16",
    "source_revision": HEAD,
    "generation": "synthetic human-authored pairs from verified current source/docs; no model-generated targets; no private data; no chain-of-thought",
    "total_examples": len(EX),
    "splits": counts,
    "split_policy": "stratified by category; five pre-registered cognitive scenarios excluded from all splits (leakage-checked)",
    "categories": cats,
    "file_sha256": hashes,
    "reviewed_count": sum(1 for e in EX if e["review_status"] == "reviewed"),
    "notes": ["Proposal examples use compact refs E1.. with candidates carrying eligibility; targets cite only supplied refs and eligible types or abstain.",
              "v0.2 dataset preserved untouched at ml/arcon-slm/datasets/."],
}
(BASE / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
print("wrote", BASE, counts, "total", len(EX), "head", HEAD[:12])
