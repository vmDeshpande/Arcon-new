import { randomUUID } from "node:crypto";

import { EventBus } from "./EventBus.js";
import { AttentionSystem } from "../cognition/attention/AttentionSystem.js";
import { PatternStore } from "../memory/PatternStore.js";
import { PredictionSystem } from "../cognition/prediction/PredictionSystem.js";
import { WorkerSupervisor } from "../infrastructure/WorkerSupervisor.js";
import { AssociativeMemory } from "../cognition/association/AssociativeMemory.js";
import { LearningEngine } from "../cognition/learning/LearningEngine.js";
import { WorkingMemory } from "../memory/WorkingMemory.js";
import { EpisodicMemory } from "../memory/EpisodicMemory.js";
import { SemanticMemory } from "../memory/SemanticMemory.js";
import { ConceptFormation } from "../cognition/concept-formation/ConceptFormation.js";
import { MemoryConsolidation, createConsolidationEngine, type ConsolidationResult } from "../memory/MemoryConsolidation.js";
import { MotivationSystem } from "../cognition/motivation/MotivationSystem.js";
import { CuriositySystem } from "../cognition/motivation/CuriositySystem.js";
import { GoalSystem } from "../cognition/goals/GoalSystem.js";
import { GoalEvaluator } from "../cognition/goals/GoalEvaluator.js";
import { EvidenceRetriever } from "../cognition/reasoning/EvidenceRetriever.js";
import { ReasoningEngine } from "../cognition/reasoning/ReasoningEngine.js";
import { CognitiveRuntimeAdapter } from "../cognition/runtime/CognitiveRuntimeAdapter.js";
import { PendingDecisionLifecycle } from "../cognition/runtime/PendingDecisionLifecycle.js";
import { InternalIntentionDispatcher } from "../cognition/runtime/InternalIntentionHandlers.js";
import { PendingDecisionStore } from "../cognition/decision/PendingDecisionStore.js";
import { TemporalEvidenceAdapter } from "../cognition/decision/TemporalEvidenceAdapter.js";
import { OutcomeEvaluator } from "../cognition/decision/OutcomeEvaluator.js";

import type { Observation } from "./types.js";
import type { Episode } from "../memory/EpisodicMemory.js";
import type { StoredPattern } from "../memory/PatternStore.js";
import type { SemanticKnowledge } from "../memory/SemanticMemory.js";
import type { Concept } from "../cognition/concept-formation/ConceptFormation.js";
import type { PredictionResult } from "../cognition/prediction/PredictionSystem.js";
import type { LearningObservation } from "../cognition/learning/LearningEngine.js";
import type { MotivationSignals, MotivationSnapshot } from "../cognition/motivation/MotivationSystem.js";
import type { CuriosityProposal, GoalStatus } from "../cognition/motivation/CuriositySystem.js";
import type { Goal } from "../cognition/goals/GoalSystem.js";

export class Arcon {
  readonly events = new EventBus();

  private readonly patternStore: PatternStore;
  readonly attention: AttentionSystem;
  readonly prediction: PredictionSystem;
  readonly learning: LearningEngine;
  readonly associative: AssociativeMemory;

  readonly audioPipeline?: any;
  readonly workingMemory: WorkingMemory;
  readonly episodicMemory: EpisodicMemory;
  readonly semanticMemory: SemanticMemory;
  readonly conceptFormation: ConceptFormation;
  readonly memoryConsolidation: MemoryConsolidation;
  private readonly consolidationEngine: ReturnType<typeof createConsolidationEngine>;

  readonly motivation: MotivationSystem;
  readonly curiosity: CuriositySystem;
  readonly goals: GoalSystem;
  readonly goalEvaluator: GoalEvaluator;

  readonly evidenceRetriever: EvidenceRetriever;
  readonly reasoningEngine: ReasoningEngine;
  readonly cognitiveRuntime: CognitiveRuntimeAdapter;
  // M14c-C: bounded in-memory pending-decision lifecycle (process-local;
  // state is lost on restart). Exposed read-only for diagnostics/tests; the
  // CognitiveRuntimeAdapter drives it during observe().
  readonly pendingDecisionStore: PendingDecisionStore;
  readonly pendingDecisionLifecycle: PendingDecisionLifecycle;
  // M14c-D: controlled internal intention handlers over verified APIs
  // (WorkingMemory markers, EvidenceRetriever, ReasoningEngine). Exposed
  // read-only for diagnostics/tests; driven by CognitiveRuntimeAdapter.
  readonly intentionDispatcher: InternalIntentionDispatcher;

  private pendingWorkspaceEntryId: string | null = null;
  private readonly goalWmEntries = new Map<string, string>();
  private workerSupervisor?: WorkerSupervisor;
  private pythonEnabled: boolean;

  private running = false;

  constructor(options?: { audioPipeline?: any; pythonEnabled?: boolean; repoRoot?: string; databasePath?: string; workingMemory?: WorkingMemory; episodicMemory?: EpisodicMemory; semanticMemory?: SemanticMemory; conceptFormation?: ConceptFormation; conceptSimilarityThreshold?: number }) {
    this.patternStore = new PatternStore(options?.databasePath ?? "data/arcon.db");

    this.learning = new LearningEngine({ store: this.patternStore });

    this.associative = new AssociativeMemory({ store: this.patternStore });

    this.audioPipeline = options?.audioPipeline;

    this.pythonEnabled = options?.pythonEnabled ?? false;
    if (this.pythonEnabled) {
      this.workerSupervisor = new WorkerSupervisor(options?.repoRoot ?? process.cwd());
    }

    this.attention = new AttentionSystem({
      store: this.patternStore,
      learningRateProvider: () => this.learning.getLearningRate(),
    });

    this.prediction = new PredictionSystem(this.patternStore, 2);

    this.workingMemory = options?.workingMemory ?? new WorkingMemory();

    this.episodicMemory =
      options?.episodicMemory ??
      new EpisodicMemory({ databasePath: options?.databasePath ?? "data/arcon.db" });

    this.semanticMemory =
      options?.semanticMemory ??
      new SemanticMemory({ databasePath: options?.databasePath ?? "data/arcon.db" });

    this.conceptFormation =
      options?.conceptFormation ??
      new ConceptFormation(
        options?.conceptSimilarityThreshold !== undefined
          ? { similarityThreshold: options.conceptSimilarityThreshold }
          : {},
      );

    this.memoryConsolidation =
      options?.memoryConsolidation ??
      new MemoryConsolidation({ databasePath: options?.databasePath ?? "data/arcon.db" });

    this.consolidationEngine = createConsolidationEngine(this.memoryConsolidation);

    this.motivation = new MotivationSystem({});

    // GoalSystem must be constructed before CuriositySystem so the
    // persistent GoalSystem reference is actually assigned when
    // CuriositySystem captures it (D1/D2 persistent deduplication).
    this.goals = new GoalSystem({
      databasePath: options?.databasePath ?? "data/arcon.db",
      onGoalUpdated: (goal) => this.syncGoalToWorkingMemory(goal),
    });

    this.curiosity = new CuriositySystem({
      goalSystem: this.goals,
    });

    this.goalEvaluator = new GoalEvaluator();

    // M14c-A: long-lived M14a/M14b runtime components, constructed once
    // alongside the existing systems. The adapter owns the DecisionSystem
    // (with its monotonic observation-time clock) and is invoked once per
    // observation, after the existing goal lifecycle. It opens no new
    // database connections and needs no shutdown hook.
    this.evidenceRetriever = new EvidenceRetriever({
      episodicMemory: this.episodicMemory,
      semanticMemory: this.semanticMemory,
      patternStore: this.patternStore,
      conceptFormation: this.conceptFormation,
      memoryConsolidation: this.memoryConsolidation,
      workingMemory: this.workingMemory,
      goalSystem: this.goals,
    });

    this.reasoningEngine = new ReasoningEngine({
      conceptFormation: this.conceptFormation,
      predictionSystem: this.prediction,
    });

    // M14c-C: pending decisions are evaluated only through the M14c-B
    // temporal adapter over the same EpisodicMemory and the existing
    // OutcomeEvaluator. In-memory only; no persistence and no shutdown hook.
    this.pendingDecisionStore = new PendingDecisionStore();
    this.pendingDecisionLifecycle = new PendingDecisionLifecycle({
      store: this.pendingDecisionStore,
      temporalAdapter: new TemporalEvidenceAdapter(this.episodicMemory),
      outcomeEvaluator: new OutcomeEvaluator(),
      events: this.events,
    });
    this.intentionDispatcher = new InternalIntentionDispatcher({
      workingMemory: this.workingMemory,
      retriever: this.evidenceRetriever,
      reasoningEngine: this.reasoningEngine,
    });

    this.cognitiveRuntime = new CognitiveRuntimeAdapter({
      retriever: this.evidenceRetriever,
      reasoningEngine: this.reasoningEngine,
      workingMemory: this.workingMemory,
      events: this.events,
      pendingDecisionLifecycle: this.pendingDecisionLifecycle,
      intentionDispatcher: this.intentionDispatcher,
    });

    this.reconstructConcepts();

    // Restore Working Memory representations for persisted active/paused goals
    // after a restart, so Working Memory stays consistent with GoalSystem state.
    for (const goal of this.goals.getActiveGoals()) {
      try {
        this.syncGoalToWorkingMemory(goal);
      } catch (error) {
        console.error(
          `Working Memory goal restoration failed for goal ${goal.id}:`,
          error,
        );
      }
    }

    this.events.subscribe<Observation>("OBSERVATION_RECEIVED", (event) => {
    const observation = event.payload;
      const result = this.attention.process(observation);
      try {
        const pattern = this.patternStore.getPattern(result.patternId);
        if (pattern) {
          const assignment = this.conceptFormation.process(
            pattern.id,
            pattern.modality,
            pattern.centroid,
            pattern.encounters,
          );
          this.updateWorkingMemoryConcept(assignment, pattern.id, observation.id);
        }
      } catch (error) {
        console.error("ConceptFormation failed for observation:", error);
      }
      this.associative.observe(result.patternId, observation.timestamp);
      const prediction = this.prediction.observe(result.patternId);

      const learningResult = this.learning.process({
        actualPatternId: result.patternId,
        previousPatternId: prediction.previousPatternId,
        previousPatternId2: prediction.previousPatternId2,
        predictionError: prediction.predictionError,
        isNewPattern: result.isNewPattern,
        timestamp: observation.timestamp,
      });

      // Record one episodic memory entry per observation, capturing the
      // original observation together with its cognitive outcomes. All results
      // are available synchronously here; one OBSERVATION_RECEIVED per observe()
      // guarantees exactly one episode per observation with no duplicates.
      const episode = this.episodicMemory.record({
        observation,
        patternId: result.patternId,
        attention: {
          patternId: result.patternId,
          matchStatus: result.matchStatus,
          isNewPattern: result.isNewPattern,
          novelty: result.novelty,
          familiarity: result.familiarity,
          attention: result.attention,
        },
        prediction: {
          predictedPatternId: prediction.predictedPatternId,
          probabilityOfActual: prediction.probabilityOfActual,
          predictionError: prediction.predictionError,
          predictionAvailable: prediction.predictionAvailable,
        },
        learning: {
          classification: learningResult.classification,
          learningRate: learningResult.learningRate,
        },
        source: "Arcon",
      });

      // Derive a temporal "followed_by" candidate relationship from the
      // previous pattern to the current pattern. This is an observed sequence,
      // not a causal claim. Only recorded when a previous pattern exists.
      if (prediction.previousPatternId !== null) {
        this.semanticMemory.addCandidateEvidence({
          subject: prediction.previousPatternId,
          predicate: "followed_by",
          object: result.patternId,
          episodeId: episode.id,
          evidence: "supporting",
          source: "Arcon",
        });
      }

      this.events.publish({
        id: randomUUID(),
        type: "LEARNING_UPDATED",
        timestamp: Date.now(),
        payload: learningResult,
      });

      this.events.publish({
        id: randomUUID(),
        type: "PREDICTION_UPDATED",
        timestamp: Date.now(),
        payload: prediction,
      });

      this.events.publish({
        id: randomUUID(),
        type: "ATTENTION_UPDATED",
        timestamp: Date.now(),
        payload: result,
      });

      // Evaluate curiosity and propose new goals. Each M13 stage runs behind
      // its own failure boundary so an exception in one stage cannot interrupt
      // the observation pipeline or prevent core cognitive events from
      // publishing.
      const pattern = this.patternStore.getPattern(episode.patternId ?? "") ?? null;
      const concept = pattern ? this.conceptFormation.getConceptForPattern(pattern.id) : null;
      const semanticKnowledge = this.semanticMemory.getAll();
      const learningObs = {
        actualPatternId: result.patternId,
        previousPatternId: prediction.previousPatternId,
        previousPatternId2: prediction.previousPatternId2,
        predictionError: prediction.predictionError,
        isNewPattern: result.isNewPattern,
        timestamp: observation.timestamp,
      };

      // 1. MotivationSystem evaluation (isolated)
      let motivationSignals: MotivationSignals | null = null;
      try {
        motivationSignals = this.motivation.evaluate(
          episode,
          pattern,
          concept,
          semanticKnowledge,
          prediction,
          learningObs,
        );
      } catch (error) {
        console.error(
          `MotivationSystem evaluation failed for observation ${observation.id}:`,
          error,
        );
      }

      // 2. CuriositySystem proposal generation (isolated)
      let proposals: CuriosityProposal[] = [];
      if (motivationSignals) {
        try {
          proposals = this.curiosity.evaluateAndPropose(
            episode,
            pattern,
            concept,
            semanticKnowledge,
            motivationSignals,
            {
              signals: motivationSignals,
              patternId: episode.patternId ?? null,
              conceptId: concept?.id ?? null,
              sourceEpisodeId: episode.id,
            },
          );
        } catch (error) {
          console.error(
            `CuriositySystem proposal generation failed for observation ${observation.id}:`,
            error,
          );
        }
      }

      // 3. GoalSystem goal creation (isolated per goal)
      // 4. Working Memory goal synchronization (isolated per goal)
      for (const proposal of proposals) {
        try {
          const goal = this.goals.createFromProposal(proposal);
          this.events.publish({
            id: randomUUID(),
            type: "GOAL_CREATED",
            timestamp: Date.now(),
            payload: goal,
          });
          try {
            this.syncGoalToWorkingMemory(goal);
          } catch (wmError) {
            console.error(
              `Working Memory goal synchronization failed for goal ${goal.id}:`,
              wmError,
            );
          }
        } catch (error) {
          console.error(
            `GoalSystem goal creation failed for proposal ${proposal.id}:`,
            error,
          );
        }
      }

      // 5. GoalEvaluator evaluation (isolated per goal)
      // 6. Goal progress persistence (isolated per goal)
      try {
        const activeGoals = this.goals.getActiveGoals();
        const concepts = this.conceptFormation.getAllConcepts();
        const learningObservation = {
          actualPatternId: result.patternId,
          previousPatternId: prediction.previousPatternId,
          previousPatternId2: prediction.previousPatternId2,
          predictionError: prediction.predictionError,
          isNewPattern: result.isNewPattern,
          timestamp: observation.timestamp,
        };
        for (const goal of activeGoals) {
          try {
            const evalResult = this.goalEvaluator.evaluate(
              goal,
              episode,
              prediction,
              learningObservation,
              semanticKnowledge,
              concepts,
            );
            if (evalResult.updated) {
              try {
                const updated = this.goals.updateProgress(
                  goal.id,
                  evalResult.newProgress,
                  episode.id,
                  evalResult.knowledgeAdded,
                );
                if (updated) {
                  this.syncGoalToWorkingMemory(updated);
                }
                if (evalResult.completed) {
                  this.goals.completeGoal(goal.id, episode.id);
                  const completed = this.goals.get(goal.id);
                  if (completed) {
                    this.syncGoalToWorkingMemory(completed);
                  }
                  this.events.publish({
                    id: randomUUID(),
                    type: "GOAL_COMPLETED",
                    timestamp: Date.now(),
                    payload: { goalId: goal.id, episodeId: episode.id },
                  });
                }
              } catch (progressError) {
                console.error(
                  `Goal progress persistence failed for goal ${goal.id}:`,
                  progressError,
                );
              }
            }
          } catch (evalError) {
            console.error(
              `GoalEvaluator evaluation failed for goal ${goal.id} (episode ${episode.id}):`,
              evalError,
            );
          }
        }
      } catch (error) {
        console.error(
          `Goal progress evaluation failed for observation ${observation.id}:`,
          error,
        );
      }

      // 7. M14c-A cognitive runtime adapter (isolated, marker-only).
      // Runs after motivation/curiosity and goal creation/evaluation/
      // completion, reusing the episode persisted above. A failure here
      // must never prevent observe() from returning its workspace snapshot;
      // the adapter already isolates its substages, and this boundary is
      // the final guard.
      try {
        const cognition = this.cognitiveRuntime.onObservation({
          observation,
          episode,
          previousPatternId: prediction.previousPatternId,
          previousPatternId2: prediction.previousPatternId2,
        });
        if (cognition.status === "failed") {
          console.error(
            `M14c-A cognitive runtime failed at stage ${cognition.stage ?? "unknown"} for observation ${observation.id}: ${cognition.error ?? "unknown error"}`,
          );
        }
      } catch (error) {
        console.error(
          `M14c-A cognitive runtime failed for observation ${observation.id}:`,
          error,
        );
      }
    });
  }

  private reconstructConcepts(): void {
    let persisted;
    try {
      persisted = this.patternStore.loadAll();
    } catch (error) {
      console.error("ConceptFormation reconstruction failed:", error);
      return;
    }
    persisted.sort((a, b) => {
      if (a.lastSeenAt !== b.lastSeenAt) return a.lastSeenAt - b.lastSeenAt;
      if (a.id < b.id) return -1;
      if (a.id > b.id) return 1;
      return 0;
    });
    for (const pattern of persisted) {
      try {
        this.conceptFormation.process(
          pattern.id,
          pattern.modality,
          pattern.centroid,
          pattern.encounters,
        );
      } catch (error) {
        console.error(
          `ConceptFormation reconstruction failed for pattern ${pattern.id}:`,
          error,
        );
      }
    }
  }

  private updateWorkingMemoryConcept(
    assignment: { conceptId: string | null },
    patternId: string,
    observationId: string,
  ): void {
    if (!assignment.conceptId || !this.pendingWorkspaceEntryId) return;
    const entry = this.workingMemory.get(this.pendingWorkspaceEntryId);
    if (!entry) return;
    if (entry.sourceObservationId !== observationId) return;
    this.workingMemory.update(entry.id, {
      patternIds: [patternId],
      metadata: {
        ...entry.metadata,
        conceptId: assignment.conceptId,
        patternId,
      },
    });
  }

  private syncGoalToWorkingMemory(goal: Goal): void {
    try {
      const entryId = this.goalWmEntries.get(goal.id);
      const content = {
        goalId: goal.id,
        type: goal.type,
        status: goal.status,
        progress: goal.progress,
        priority: goal.priority,
        description: goal.description,
        target: goal.target,
      };

      if (entryId) {
        const existing = this.workingMemory.get(entryId);
        if (existing) {
          this.workingMemory.update(entryId, {
            content,
            metadata: { ...existing.metadata, syncedAt: Date.now() },
          });
          return;
        }
      }

      const entry = this.workingMemory.add({
        type: "goal",
        content,
        source: "Arcon",
        patternIds: [...(goal.target.relatedPatternIds ?? [])],
        metadata: { source: "Arcon", syncedAt: Date.now() },
      });
      this.goalWmEntries.set(goal.id, entry.id);
    } catch (error) {
      // Working Memory is ephemeral and optional for goal persistence: a
      // synchronization failure must not break goal creation or progress.
      console.error(
        `Working Memory goal synchronization failed for goal ${goal.id}:`,
        error,
      );
    }
  }

  start(): void {
    if (this.running) return;

    this.running = true;
    console.log("Arcon initialized.");

    if (this.pythonEnabled && this.workerSupervisor) {
      try {
        const worker = this.workerSupervisor.start();
        // fire and forget init
        worker.request("initialize").catch(() => {});
      } catch (e) {
        console.error("Python startup failed:", e);
      }
    }
    console.log(
      `Restored ${this.attention.getPatternCount()} familiar patterns.`,
    );

    this.events.publish({
      id: randomUUID(),
      type: "ARCON_STARTED",
      timestamp: Date.now(),
      payload: {},
    });
  }

  observe(observation: Observation): void {
    if (!this.running) {
      throw new Error("Arcon is not running.");
    }

    const workspaceEntry = this.workingMemory.add({
      type: "observation",
      content: observation,
      source: "Arcon",
      sourceObservationId: observation.id,
      patternIds: [],
    });

    this.pendingWorkspaceEntryId = workspaceEntry.id;
    try {
      this.events.publish({
        id: randomUUID(),
        type: "OBSERVATION_RECEIVED",
        timestamp: Date.now(),
        payload: observation,
      });
    } finally {
      this.pendingWorkspaceEntryId = null;
    }

    this.events.publish({
      id: randomUUID(),
      type: "WORKSPACE_UPDATED",
      timestamp: Date.now(),
      payload: { entryCount: this.workingMemory.getEntryCount() },
    });
  }

  stop(): void {
    if (!this.running) return;

    this.running = false;
    if (this.workerSupervisor) {
      this.workerSupervisor.stop().catch(() => {});
    }

    const closeErrors: Error[] = [];

    for (const close of [
      () => this.patternStore.close(),
      () => this.episodicMemory.close(),
      () => this.semanticMemory?.close(),
      () => this.conceptFormation.close(),
      () => this.memoryConsolidation.close(),
      () => this.goals?.close?.(),
    ]) {
      try {
        close();
      } catch (error) {
        closeErrors.push(error instanceof Error ? error : new Error(String(error)));
      }
    }

    if (closeErrors.length > 0) {
      const messages = closeErrors.map((e) => e.message).join("; ");
      console.error(`Arcon shutdown close errors: ${messages}`);
    }

    console.log("Arcon stopped.");
  }

  consolidateMemories(options?: { limit?: number; sinceTimestamp?: number }): ConsolidationResult {
    if (!this.running) {
      throw new Error("Arcon is not running.");
    }

    const limit = options?.limit ?? this.memoryConsolidation.getBatchSize();
    const sinceTimestamp = options?.sinceTimestamp ?? 0;

    const episodes = this.episodicMemory.getByTimestampRange(sinceTimestamp, Date.now(), { limit });

    const patternMap = new Map<string, StoredPattern>();
    for (const episode of episodes) {
      if (episode.patternId && !patternMap.has(episode.patternId)) {
        const pattern = this.patternStore.getPattern(episode.patternId);
        if (pattern) {
          patternMap.set(episode.patternId, pattern);
        }
      }
    }

    return this.consolidationEngine.consolidate(episodes, patternMap);
  }
}
