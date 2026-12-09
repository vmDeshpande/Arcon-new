# Arcon

Arcon is an experimental developmental cognitive architecture. It is not a finished intelligent system and does not claim consciousness or human-level intelligence.

## Core philosophy

Arcon develops capabilities through its own perception, memory, learning, prediction, association, and adaptive mechanisms. External AI may act as a teacher, but not as Arcon's cognitive core.

## Current status

Implemented:
- Pattern recognition and persistent pattern memory
- Familiarity/novelty tracking
- First- and second-order prediction
- Prediction-error classification
- Adaptive learning rates
- Associative memory
- Audio PCM feature extraction and event segmentation
- Optional Python NDJSON worker runtime

Experimental:
- Audio perception pipeline
- Acoustic representation learning

Planned:
- Cross-modal perception
- Richer reasoning and memory systems

## Architecture

TypeScript owns cognitive coordination, lifecycle, persistence, and safety. Python is an optional computational worker (NDJSON over stdin/stdout). No pretrained LLM is used as the cognitive core.

## Prerequisites

- Node.js (see package.json)
- Python 3.10+ (for optional Python runtime)

## Installation

```bash
npm install
```

Python (optional):
```cmd
cd python
py -3 -m venv .venv
.venv\Scripts\activate
```

## Running

```bash
npm run dev
```

Disable Python by default (not enabled unless configured).

## Tests

```bash
npm test
```

Known: one Windows file-lock (EBUSY) flake in `tests/Prediction.test.ts`.

## Configuration

No required environment variables currently. `.env.example` not needed.

## Communication

TypeScript spawns `python/.venv/Scripts/python.exe` (or bin/python) running `python/arcon_engine/runtime/worker.py`. NDJSON request/response with request IDs.

## Limitations

- Experimental; no semantic understanding.
- No speech recognition or pretrained models.
- Audio perception basic.
- Python perception not migrated.

## Roadmap

See docs/architecture/MILESTONE_6_1_EVALUATION.md.

## Contributing

Contributions welcome. Do not introduce pretrained LLMs as cognitive core.

## License

Licensed under the Apache License, Version 2.0 (Apache-2.0). See LICENSE.