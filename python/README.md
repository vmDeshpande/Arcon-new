# Arcon Python Runtime

Optional computational worker for Arcon. TypeScript remains the cognitive
authority; Python is disabled by default and never owns cognitive state or
database access.

## Purpose

Standalone NDJSON worker exposing feature extraction and acoustic event
segmentation to the Arcon TypeScript runtime. Feature extraction uses NumPy
(`requirements.txt`); segmentation is pure Python. This worker is unrelated
to the planned foundation-model work (`../docs/experiments/llm/MODEL_DEVELOPMENT.md`,
LLM-0–LLM-3); no model training or inference code exists in this directory.

## Setup

Windows CMD:

```cmd
cd python
py -3 -m venv .venv
.venv\Scripts\activate
```

PowerShell:

```powershell
cd python
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1
```

Deactivate:

```cmd
deactivate
```

## Run worker

```cmd
.venv\Scripts\python.exe arcon_engine\runtime\worker.py
```

Reads NDJSON requests on stdin, writes NDJSON responses on stdout.

Supported request types: `initialize`, `health_check`, `get_metrics`,
`extract_features`, `segment_events`, `shutdown`. Protocol version 1, request
IDs required.

## Integration

`src/infrastructure/PythonWorker.ts` spawns the worker and exchanges NDJSON
messages with timeouts. `WorkerSupervisor` starts/stops it. Arcon starts the
worker only when constructed with `pythonEnabled: true`. Worker failures are
isolated; the TypeScript fallback works without Python.

## Tests

TypeScript parity test (vitest):

```bash
npm test
```

Includes `tests/Parity.test.ts` (TS vs Python feature and segmentation
parity). Python test:

```cmd
python -m unittest python/tests/test_worker.py
```

Requires the virtual environment activated.

## Status

Experimental. Algorithm parity verified (max error ~1e-14 for 440 Hz sine,
tolerance 1e-9); end-to-end performance benchmarking incomplete. Promote only
after broader parity and integration tests.
