# Arcon Python Runtime

Optional computational worker. Standard library only.

## Setup (Windows CMD)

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

Run worker:
```cmd
.venv\Scripts\python.exe arcon_engine\runtime\worker.py
```

Dependencies: none (requirements.txt empty).<|end|>