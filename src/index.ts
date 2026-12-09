import { Arcon } from "./core/Arcon.js";

const arcon = new Arcon();

const patterns = {
  A: [0.1, 0.2, 0.3],
  B: [0.8, 0.7, 0.6],
  C: [0.4, 0.5, 0.6],
};

arcon.events.subscribe("PREDICTION_UPDATED", (event) => {
  const result = event.payload as {
    previousPatternId: string | null;
    actualPatternId: string;
    predictedPatternId: string | null;
    predictionAvailable: boolean;
    probabilityOfActual: number | null;
    predictionError: number | null;
    previousPatternId2: string | null;
  };

  console.log("\n--- PREDICTION UPDATE ---");

  console.log(
    "Previous pattern:",
    result.previousPatternId?.slice(0, 8) ?? "None",
  );
  console.log(
    "Previous previous pattern:",
    result.previousPatternId2?.slice(0, 8) ?? "None",
  );

  console.log(
    "Predicted pattern:",
    result.predictedPatternId?.slice(0, 8) ?? "None",
  );

  console.log("Actual pattern:", result.actualPatternId.slice(0, 8));

  console.log("Prediction available:", result.predictionAvailable);

  console.log(
    "Probability of actual:",
    result.probabilityOfActual?.toFixed(3) ?? "N/A",
  );

  console.log("Prediction error:", result.predictionError?.toFixed(3) ?? "N/A");
});

arcon.start();

function observePattern(name: keyof typeof patterns) {
  console.log(`\nObserving pattern ${name}`);

  arcon.observe({
    id: crypto.randomUUID(),
    modality: "audio",
    timestamp: Date.now(),
    features: patterns[name],
    source: "sequence-experiment",
  });
}

// First learn the repeating sequence A -> B.
console.log("\n========== LEARNING SEQUENCE ==========");

observePattern("A");
observePattern("B");
observePattern("A");
observePattern("B");
observePattern("A");
observePattern("B");

// Now introduce an unexpected pattern.
console.log("\n========== TESTING PREDICTION ==========");

observePattern("A");
observePattern("C");

arcon.stop();
