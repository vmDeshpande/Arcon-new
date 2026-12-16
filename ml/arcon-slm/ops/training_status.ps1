# Read-only lower-level training status (adapter output dir + GPU).
param([string]$AdapterOutput = "C:\Projects\Arcon-new\ml\arcon-slm\outputs\arcon-identity-pilot-v0.3")
$tp = Join-Path $AdapterOutput "train_progress.json"
if (Test-Path $tp) { Write-Output "--- train_progress.json"; Get-Content $tp -Raw } else { Write-Output "no train_progress.json (training not started or pre-v0.3)" }
Get-ChildItem -LiteralPath $AdapterOutput -Directory -Filter "checkpoint-*" -ErrorAction SilentlyContinue |
  ForEach-Object { Write-Output "checkpoint $($_.Name)"; & "C:\Projects\Arcon-new\ml\arcon-slm\.venv\Scripts\python.exe" "C:\Projects\Arcon-new\ml\arcon-slm\scripts\validate_checkpoint.py" $_.FullName }
nvidia-smi --query-gpu=memory.used,memory.total,utilization.gpu --format=csv 2>$null
