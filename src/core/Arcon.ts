import { randomUUID } from "node:crypto";

import { EventBus } from "./EventBus.js";
import { AttentionSystem } from "../cognition/attention/AttentionSystem.js";
import { PatternStore } from "../memory/PatternStore.js";
import { PredictionSystem } from "../cognition/prediction/PredictionSystem.js";
import { WorkerSupervisor } from "../infrastructure/WorkerSupervisor.js";
import { AssociativeMemory } from "../cognition/association/AssociativeMemory.js";
import { LearningEngine } from "../cognition/learning/LearningEngine.js";
import { WorkingMemory } from "../memory/WorkingMemory.js";

import type { Observation } from "./types.js";

export class Arcon {
  readonly events = new EventBus();

  private readonly patternStore: PatternStore;
  readonly attention: AttentionSystem;
  readonly prediction: PredictionSystem;
  readonly learning: LearningEngine;
  readonly associative: AssociativeMemory;

  readonly audioPipeline?: any;
  readonly workingMemory: WorkingMemory;
  private workerSupervisor?: WorkerSupervisor;
  private pythonEnabled: boolean;

  private running = false;

  constructor(options?: { audioPipeline?: any; pythonEnabled?: boolean; repoRoot?: string; databasePath?: string; workingMemory?: WorkingMemory }) {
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

    this.events.subscribe<Observation>("OBSERVATION_RECEIVED", (event) => {
      const result = this.attention.process(event.payload);
      this.associative.observe(result.patternId, event.payload.timestamp);
      const prediction = this.prediction.observe(result.patternId);

      const learningResult = this.learning.process({
        actualPatternId: result.patternId,
        previousPatternId: prediction.previousPatternId,
        previousPatternId2: prediction.previousPatternId2,
        predictionError: prediction.predictionError,
        isNewPattern: result.isNewPattern,
        timestamp: event.payload.timestamp,
      });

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
    });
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

    // Publish the observation to Working Memory as active context.
    this.workingMemory.add({
      type: "observation",
      content: observation,
      source: "Arcon",
      sourceObservationId: observation.id,
      patternIds: [],
    });

    this.events.publish({
      id: randomUUID(),
      type: "OBSERVATION_RECEIVED",
      timestamp: Date.now(),
      payload: observation,
    });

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
    this.patternStore.close();

    console.log("Arcon stopped.");
  }
}
