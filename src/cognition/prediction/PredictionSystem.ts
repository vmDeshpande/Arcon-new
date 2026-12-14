import {
  PatternStore,
  type StoredTransition,
  type StoredTransition2,
} from "../../memory/PatternStore.js";

export interface PredictionResult {
  // Immediately preceding pattern
  previousPatternId: string | null;

  // Pattern before the immediately preceding pattern
  previousPatternId2: string | null;

  actualPatternId: string;
  predictedPatternId: string | null;

  predictionAvailable: boolean;
  probabilityOfActual: number | null;
  predictionError: number | null;
}

type ContextLength = 1 | 2;

export interface SequenceContext {
  previousPatternId: string | null;
  previousPatternId2?: string | null;
}

export interface NextPrediction {
  predictedPatternId: string;
  predictedProbability: number;
  totalOccurrences: number;
  candidates: { patternId: string; occurrences: number }[];
  contextLength: ContextLength;
}

export class PredictionSystem {
  private readonly contextLength: ContextLength;

  private previousPattern1: string | null = null;
  private previousPattern2: string | null = null;

  // First-order transition memory
  private transitions1 = new Map<string, Map<string, number>>();

  // Second-order transition memory
  private transitions2 = new Map<string, Map<string, number>>();

  constructor(
    private readonly store?: PatternStore,
    contextLength: ContextLength = 1,
  ) {
    this.contextLength = contextLength;

    // Restore first-order transitions.
    if (this.contextLength === 1) {
      const savedTransitions = this.store?.loadTransitions() ?? [];

      for (const transition of savedTransitions) {
        this.addFirstOrderTransition(transition);
      }
    }

    // Restore second-order transitions.
    if (this.contextLength === 2) {
      const savedTransitions = this.store?.loadTransitions2() ?? [];

      for (const transition of savedTransitions) {
        this.addSecondOrderTransition(transition);
      }
    }
  }

  observe(actualPatternId: string): PredictionResult {
    const previous1 = this.previousPattern1;
    const previous2 = this.previousPattern2;

    let predictedPatternId: string | null = null;
    let probabilityOfActual: number | null = null;
    let predictionError: number | null = null;

    // FIRST-ORDER PREDICTION
    if (this.contextLength === 1 && previous1 !== null) {
      const possibleNext = this.transitions1.get(previous1);

      if (possibleNext && possibleNext.size > 0) {
        const result = this.evaluatePrediction(possibleNext, actualPatternId);

        predictedPatternId = result.predictedPatternId;
        probabilityOfActual = result.probabilityOfActual;
        predictionError = result.predictionError;
      }
    }

    // SECOND-ORDER PREDICTION
    if (this.contextLength === 2 && previous1 !== null && previous2 !== null) {
      const contextKey = this.createContextKey(previous2, previous1);

      const possibleNext = this.transitions2.get(contextKey);

      if (possibleNext && possibleNext.size > 0) {
        const result = this.evaluatePrediction(possibleNext, actualPatternId);

        predictedPatternId = result.predictedPatternId;
        probabilityOfActual = result.probabilityOfActual;
        predictionError = result.predictionError;
      }
    }

    // IMPORTANT:
    // Evaluate the prediction BEFORE learning the current transition.
    // This prevents the actual observation from leaking into its own prediction.

    if (this.contextLength === 1 && previous1 !== null) {
      this.store?.recordTransition(previous1, actualPatternId);

      this.addFirstOrderTransition({
        fromPatternId: previous1,
        toPatternId: actualPatternId,
        occurrences: 1,
      });
    }

    if (this.contextLength === 2 && previous1 !== null && previous2 !== null) {
      this.store?.recordTransition2(previous2, previous1, actualPatternId);

      this.addSecondOrderTransition({
        fromPatternId1: previous2,
        fromPatternId2: previous1,
        toPatternId: actualPatternId,
        occurrences: 1,
      });
    }

    // Move the sequence history forward.
    this.previousPattern2 = this.previousPattern1;
    this.previousPattern1 = actualPatternId;

    return {
      previousPatternId: previous1,
      previousPatternId2: previous2,
      actualPatternId,
      predictedPatternId,
      predictionAvailable: predictedPatternId !== null,
      probabilityOfActual,
      predictionError,
    };
  }

  private evaluatePrediction(
    possibleNext: Map<string, number>,
    actualPatternId: string,
  ): {
    predictedPatternId: string | null;
    probabilityOfActual: number;
    predictionError: number;
  } {
    let totalOccurrences = 0;
    let highestOccurrences = -1;
    let predictedPatternId: string | null = null;

    for (const [patternId, occurrences] of possibleNext) {
      totalOccurrences += occurrences;

      if (occurrences > highestOccurrences) {
        highestOccurrences = occurrences;
        predictedPatternId = patternId;
      }
    }

    const actualOccurrences = possibleNext.get(actualPatternId) ?? 0;

    const probabilityOfActual = actualOccurrences / totalOccurrences;

    return {
      predictedPatternId,
      probabilityOfActual,
      predictionError: 1 - probabilityOfActual,
    };
  }

  private createContextKey(previous2: string, previous1: string): string {
    // JSON encoding avoids ambiguity from delimiter characters in IDs.
    return JSON.stringify([previous2, previous1]);
  }

  private addFirstOrderTransition(transition: StoredTransition): void {
    let nextPatterns = this.transitions1.get(transition.fromPatternId);

    if (!nextPatterns) {
      nextPatterns = new Map<string, number>();

      this.transitions1.set(transition.fromPatternId, nextPatterns);
    }

    const currentCount = nextPatterns.get(transition.toPatternId) ?? 0;

    nextPatterns.set(
      transition.toPatternId,
      currentCount + transition.occurrences,
    );
  }

  private addSecondOrderTransition(transition: StoredTransition2): void {
    const contextKey = this.createContextKey(
      transition.fromPatternId1,
      transition.fromPatternId2,
    );

    let nextPatterns = this.transitions2.get(contextKey);

    if (!nextPatterns) {
      nextPatterns = new Map<string, number>();

      this.transitions2.set(contextKey, nextPatterns);
    }

    const currentCount = nextPatterns.get(transition.toPatternId) ?? 0;

    nextPatterns.set(
      transition.toPatternId,
      currentCount + transition.occurrences,
    );
  }

  resetSequence(): void {
    // Clear only temporary sequence context.
    // Learned transition memory remains intact.
    this.previousPattern1 = null;
    this.previousPattern2 = null;
  }

  // Read-only next-pattern suggestion from already-learned transitions.
  // Unlike observe(), this records nothing and does not advance sequence
  // context, so it is safe for reasoning over existing knowledge.
  // Returns null when the supplied context has no recorded transitions.
  predictNext(context: SequenceContext): NextPrediction | null {
    let possibleNext: Map<string, number> | undefined;

    if (this.contextLength === 1) {
      if (!context.previousPatternId) return null;
      possibleNext = this.transitions1.get(context.previousPatternId);
    } else {
      if (!context.previousPatternId || !context.previousPatternId2) return null;
      const contextKey = this.createContextKey(
        context.previousPatternId2,
        context.previousPatternId,
      );
      possibleNext = this.transitions2.get(contextKey);
    }

    if (!possibleNext || possibleNext.size === 0) return null;

    let totalOccurrences = 0;
    let highestOccurrences = -1;
    let predictedPatternId: string | null = null;
    const candidates: { patternId: string; occurrences: number }[] = [];

    for (const [patternId, occurrences] of possibleNext) {
      totalOccurrences += occurrences;
      candidates.push({ patternId, occurrences });
      if (occurrences > highestOccurrences) {
        highestOccurrences = occurrences;
        predictedPatternId = patternId;
      }
    }

    if (predictedPatternId === null || totalOccurrences === 0) return null;

    return {
      predictedPatternId,
      predictedProbability: highestOccurrences / totalOccurrences,
      totalOccurrences,
      candidates,
      contextLength: this.contextLength,
    };
  }
}
