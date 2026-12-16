# Start the full detached Arcon v0.3 experiment supervisor (Section 8.2).
# Creates a unique run directory + config snapshot, launches
# run_experiment.ps1 as an independent process, verifies it survives this
# launcher exiting, and returns without waiting for the experiment.
param(
  [string]$RunId,
  [switch]$AutoShutdown
)
$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..\..")).Path
$MlRoot = Join-Path $RepoRoot "ml\arcon-slm"
$RunsRoot = Join-Path $MlRoot "runs\v0.3"
if (-not $RunId) { $RunId = "v03-" + (Get-Date -Format "yyyyMMdd-HHmmss") }
$RunDir = Join-Path $RunsRoot $RunId
if (Test-Path $RunDir) { throw "Run dir already exists: $RunDir" }

# Duplicate-supervisor guard: refuse if any recorded supervisor PID is alive.
if (Test-Path $RunsRoot) {
  foreach ($prog in Get-ChildItem -LiteralPath $RunsRoot -Recurse -Filter "progress.json" -ErrorAction SilentlyContinue) {
    try {
      $p = Get-Content $prog.FullName -Raw | ConvertFrom-Json
      if ($p.supervisor_pid -and (Get-Process -Id $p.supervisor_pid -ErrorAction SilentlyContinue)) {
        throw "A supervisor (PID $($p.supervisor_pid)) already appears active for $($prog.Directory.Name). Refusing duplicate start."
      }
    } catch { if ($_.Exception.Message -like "*already appears*") { throw } }
  }
  $dupTrain = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq "python.exe" -and $_.CommandLine -like "*train_v03.py*" })
  if ($dupTrain.Count -gt 0) { throw "A train_v03.py process is already running; refusing duplicate start." }
}

New-Item -ItemType Directory -Force -Path (Join-Path $RunDir "results") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $RunDir "checkpoints") | Out-Null
$cfg = @{
  experiment_id = $RunId
  created_at = (Get-Date -Format "yyyy-MM-ddTHH:mm:sszzz")
  repo_root = $RepoRoot
  python_path = (Join-Path $MlRoot ".venv\Scripts\python.exe")
  base_model = "Qwen/Qwen3-1.7B-Base"
  base_revision = "ea980cb0a6c2ae4b936e82123acc929f1cec04c1"
  base_snapshot = "C:\Users\VEDANT\.cache\huggingface\hub\models--Qwen--Qwen3-1.7B-Base\snapshots\ea980cb0a6c2ae4b936e82123acc929f1cec04c1"
  adapter_v02 = (Join-Path $MlRoot "outputs\arcon-identity-pilot")
  adapter_v03_output = (Join-Path $MlRoot "outputs\arcon-identity-pilot-v0.3")
  dataset_v03 = (Join-Path $MlRoot "datasets\v0.3")
  learning_rate = 0.0001
  epochs = 3
  seed = 42
  auto_shutdown_on_success = [bool]$AutoShutdown
  report_path = (Join-Path $RepoRoot "docs\experiments\LLM1_PILOT_V03_REPORT.md")
  supervisor_script = (Join-Path $MlRoot "ops\run_experiment.ps1")
}
($cfg | ConvertTo-Json -Depth 6) | Set-Content -LiteralPath (Join-Path $RunDir "run_config.json") -Encoding UTF8
@() | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $RunDir "stage_history.json") -Encoding UTF8
@{ experiment_id = $RunId; stage = "supervisor"; status = "starting"; supervisor_pid = $null; updated_at = (Get-Date -Format "yyyy-MM-ddTHH:mm:sszzz"); auto_shutdown_on_success = [bool]$AutoShutdown } |
  ConvertTo-Json | Set-Content -LiteralPath (Join-Path $RunDir "progress.json") -Encoding UTF8

$supervisor = Join-Path $MlRoot "ops\run_experiment.ps1"
$argLine = "-NoProfile -ExecutionPolicy Bypass -File `"$supervisor`" -RunDir `"$RunDir`""
$proc = Start-Process -FilePath "powershell.exe" -ArgumentList $argLine -WorkingDirectory $RepoRoot `
  -RedirectStandardOutput (Join-Path $RunDir "stdout.log") -RedirectStandardError (Join-Path $RunDir "stderr.log") `
  -WindowStyle Hidden -PassThru
Start-Sleep -Seconds 4
$alive = $null -ne (Get-Process -Id $proc.Id -ErrorAction SilentlyContinue)
if (-not $alive) { throw "Supervisor PID $($proc.Id) exited immediately; see $RunDir\stderr.log" }
# Record supervisor PID in manifest/progress (supervisor also writes its own PID).
$manifest = @{ experiment_id = $RunId; supervisor_pid = $proc.Id; started_at = (Get-Date -Format "yyyy-MM-ddTHH:mm:sszzz"); run_dir = $RunDir; config = $cfg }
($manifest | ConvertTo-Json -Depth 6) | Set-Content -LiteralPath (Join-Path $RunDir "run_manifest.json") -Encoding UTF8
Write-Output "STARTED experiment=$RunId"
Write-Output "run_dir=$RunDir"
Write-Output "supervisor_pid=$($proc.Id) alive_after_launcher=$alive"
Write-Output "status: .\ml\arcon-slm\ops\experiment_status.ps1 -RunDir `"$RunDir`""
Write-Output "stop:   .\ml\arcon-slm\ops\stop_experiment.ps1 -RunDir `"$RunDir`""
Write-Output "resume: .\ml\arcon-slm\ops\resume_experiment.ps1 -RunDir `"$RunDir`""
