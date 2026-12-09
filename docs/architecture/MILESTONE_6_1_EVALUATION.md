# Milestone 6.1 — Cognitive Engine Architecture Evaluation

## 1. Current architecture assessment

Arcon is a TypeScript-first cognitive runtime with a Node.js entry point (`src/index.ts`), an event-driven core (`Arcon.ts`, `EventBus.ts`), SQLite persistence (`PatternStore.ts`), and cognitive subsystems for attention, prediction, association, and adaptive learning. Audio perception modules extract PCM features and segment acoustic events. Milestone 6.0 added an optional Python NDJSON worker for future computational tasks.

Existing test suite: 46 tests (1 pre-existing Windows EBUSY lock failure in `Prediction.test.ts` unrelated to logic).

## 2. Subsystem inventory

| Subsystem | Location | Language |
|---|---|---|
| Core lifecycle | src/core/Arcon.ts | TS |
| Event bus | src/core/EventBus.ts | TS |
| Types | src/core/types.ts | TS |
| Attention | src/cognition/attention/AttentionSystem.ts | TS |
| Prediction | src/cognition/prediction/PredictionSystem.ts | TS |
| Associative memory | src/cognition/association/AssociativeMemory.ts | TS |
| Learning engine | src/cognition/learning/LearningEngine.ts | TS |
| Pattern store | src/memory/PatternStore.ts | TS (better-sqlite3) |
| Audio capture | src/perception/audio/AudioCapture.ts | TS |
| PCM features | src/perception/audio/PcmFeatures.ts | TS |
| Audio pipeline | src/perception/audio/AudioPipeline.ts | TS |
| Segmenter | src/perception/audio/AcousticEventSegmenter.ts | TS |
| Python worker | python/arcon_engine/runtime/worker.py | Python |
| TS supervisor | src/infrastructure/PythonWorker.ts etc | TS |

## 3. Algorithm analysis

- Attention: Euclidean distance, centroid prototypes, familiarity EMA, adaptive rate. O(n patterns * d). Basic online clustering.
- Prediction: first/second-order successor counts, probability, error. O(1) per observation.
- Associative: sliding window co-occurrence, normalized strength with time decay. O(window).
- LearningEngine: EMA of prediction error, adaptive rate, classification. O(1).
- Audio: DFT O(N^2) for N<=512, 19-dim frame, 41-dim event.

## 4. Language suitability

- TypeScript sufficient for coordination, lifecycle, persistence, event routing. Weak for heavy numerical/signal processing.
- Python offers NumPy/SciPy for signal processing and future online learning; suitable for perception and experimental algorithms. IPC overhead for high-frequency streams.
- Rust candidate for performance-critical numerical kernels and high-throughput audio; higher complexity.
- C/C++ only if native interop needed; not justified yet.

## 5. Library evaluation

Candidates: NumPy, SciPy, River, scikit-learn, PyTorch, FAISS, hnswlib. None installed. NumPy/SciPy would materially improve spectral features. River could support incremental learning experiments. PyTorch not needed now (no pretrained models). FAISS/hnswlib premature.

## 6. Proposed algorithm improvements

- Replace DFT with FFT (NumPy) in Python perception when migrated.
- Variable-order Markov prediction (experiment).
- Incremental clustering with adaptive thresholds.
- Online concept drift detection in LearningEngine.

## 7. Performance

Current TS DFT O(N^2) per frame; acceptable for 16kHz/40ms. IPC NDJSON adequate for control and small payloads; not for high-frequency raw audio. Keep NDJSON for control; consider binary/shared memory only if profiling demands.

## 8. Benchmarking methodology

Baseline TS implementations; compare Python NumPy and Rust if needed. Measure latency, throughput, CPU/RAM, accuracy, false merge/split, prediction accuracy, stability, growth. Use deterministic synthetic audio.

## 9. Proposed multi-language architecture

- TypeScript: core, lifecycle, event routing, persistence ownership, safety.
- Python: numerical perception, signal processing, online learning experiments.
- Rust: optional future high-throughput kernels if profiling shows need.
- IPC: NDJSON control; future binary for streams.

## 10. Communication/persistence recommendations

Keep SQLite ownership in TS. Python must not access DB. Versioned protocol, request IDs, timeouts, supervision. Add provenance metadata for future.

## 11. Migration risks

- IPC overhead, process lifecycle, debugging complexity, behavioral drift, test burden.

## 12. Recommended migration order

1. Python audio feature extraction (experiment).
2. Python acoustic segmentation.
3. Python online learning experiments.
4. Prediction improvements (experiment).
5. Rust only if profiling demands.

## 13. Benefits/costs

Benefits: better numerical libraries, faster iteration. Costs: process management, serialization, complexity.

## 14. KEEP (TypeScript)

Core, EventBus, types, lifecycle, PatternStore, Attention coordination, LearningEngine control, AssociativeMemory coordination, Arcon.

## 15. MIGRATE (Python, EXPERIMENT first)

PcmFeatures, AcousticEventSegmenter, AudioPipeline numerical parts.

## 16. Rust/other

Deferred; only if profiling shows bottleneck.

## 17. UNCHANGED

PredictionSystem core, AssociativeMemory core, LearningEngine EMA, database schema.

## Classification table

| Component | Category |
|---|---|
| Arcon core | KEEP |
| EventBus | KEEP |
| PatternStore/SQLite | KEEP |
| AttentionSystem | KEEP (coordination), EXPERIMENT Python similarity |
| PredictionSystem | KEEP, EXPERIMENT variable-order |
| AssociativeMemory | KEEP |
| LearningEngine | KEEP, EXPERIMENT drift detection |
| PCM features | MIGRATE (Python experiment) |
| Event segmenter | MIGRATE (Python experiment) |
| Audio capture | KEEP (TS lifecycle) |
| Python worker | KEEP |
| NDJSON protocol | KEEP, evaluate binary later |

## Architecture diagram

```
TypeScript Core (authority)
  ├── EventBus / Lifecycle
  ├── Cognitive systems (attention, prediction, association, learning)
  ├── PatternStore (SQLite owner)
  └── AudioPipeline (optional segmenter)
        └── Python Worker (NDJSON) [future numerical perception]
```

## Final recommendation

Prioritize cognitive capability over language purity. Keep TS as cognitive authority. Experimentally migrate numerical perception to Python with benchmarks before replacing TS implementations. Do not introduce Rust/ML libraries until evidence. No pretrained LLMs.<|end|><|start|>tool_calls_section_begin|><<|start|>assistant to=bash<|channel|>analysis <|constrain|>xml<|message|><rfl:parameter name="command">
cd C:\Projects\Arcon-new; git add -A 2>$null; echo done