# Resume ONLY the training stage in the foreground (supervisor-recovery
# alternative when the supervisor is dead). Validates the checkpoint and
# run_config hashes via train_v03.py before continuing. Prefer
# resume_experiment.ps1 for normal recovery.
param(
  [Parameter(Mandatory = $true)][string]$CheckpointDir,
  [string]$AdapterOutput = "C:\Projects\Arcon-new\ml\arcon-slm\outputs\arcon-identity-pilot-v0.3",
  [double]$LearningRate = 0.0001
)
$ErrorActionPreference = "Stop"
$MlRoot = "C:\Projects\Arcon-new\ml\arcon-slm"
$Py = Join-Path $MlRoot ".venv\Scripts\python.exe"
& $Py (Join-Path $MlRoot "scripts\validate_checkpoint.py") $CheckpointDir
if ($LASTEXITCODE -ne 0) { throw "checkpoint invalid; refusing resume" }
$dup = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq "python.exe" -and $_.CommandLine -like "*train_v03.py*" })
if ($dup.Count -gt 0) { throw "train_v03.py already running; refusing duplicate" }
& $Py (Join-Path $MlRoot "scripts\train_v03.py") --output-dir $AdapterOutput --lr $LearningRate --resume $CheckpointDir `
  --data-dir (Join-Path $MlRoot "datasets\v0.3") --stop-file (Join-Path $AdapterOutput "STOP_REQUESTED")
exit $LASTEXITCODE
