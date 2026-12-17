import { Arcon } from "./core/Arcon.js";
import { LanguageInterface } from "./llm/languageInterface.js";
import { ArconLanguageBridge } from "./llm/arconLanguageBridge.js";

const arcon = new Arcon();

// Language integration defaults OFF: no Python worker starts, no model loads.
const languageInterface = new LanguageInterface();
const bridge = new ArconLanguageBridge({ arcon, languageInterface });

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
  console.log("Previous pattern:", result.previousPatternId?.slice(0, 8) ?? "None");
  console.log("Previous previous pattern:", result.previousPatternId2?.slice(0, 8) ?? "None");
  console.log("Predicted pattern:", result.predictedPatternId?.slice(0, 8) ?? "None");
  console.log("Actual pattern:", result.actualPatternId.slice(0, 8));
  console.log("Prediction available:", result.predictionAvailable);
  console.log("Probability of actual:", result.probabilityOfActual?.toFixed(3) ?? "N/A");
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

// Demonstrate the production conversation path: each observe() is followed by
// a converse() turn through the bridge. The bridge's CognitiveContextProvider
// reads genuine cognitive context from Arcon state without calling
// Arcon.observe() and without mutating any cognitive store. With the feature
// flag disabled (default), converse() returns "disabled" without starting
// the Python worker.
void (async () => {
  const response = await bridge.converse({
    conversationId: "demo-conv",
    message: "What do you observe?",
  });
  console.log(`\n[converse] status=${response.status} model=${response.model}`);
  console.log(`[converse] ${response.content}`);

  // Stale context prevention: converse() without a new observe() returns
  // context_unavailable when enabled; disabled returns "disabled".
  const response2 = await bridge.converse({
    conversationId: "demo-conv",
    message: "Second turn without new observation.",
  });
  console.log(`\n[converse 2] status=${response2.status}`);
})();

observePattern("A");
observePattern("C");

arcon.stop();
