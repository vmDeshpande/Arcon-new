# Read-only experiment status (Section 8.5). Never starts/stops/resumes anything.
param([string]$RunDir)
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..\..")).Path
$MlRoot = Join-Path $RepoRoot "ml\arcon-slm"
if (-not $RunDir) {
  $runs = Join-Path $MlRoot "runs\v0.3"
  $latest = Get-ChildItem -LiteralPath $runs -Directory -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if (-not $latest) { Write-Output "no runs found"; exit 0 }
  $RunDir = $latest.FullName
}
Write-Output "run_dir=$RunDir"
foreach ($f in @("run_config.json", "progress.json")) {
  $p = Join-Path $RunDir $f
  if (Test-Path $p) { Write-Output "--- $f"; Get-Content $p -Raw }
}
$cfg = Get-Content (Join-Path $RunDir "run_config.json") -Raw | ConvertFrom-Json
Write-Output "auto_shutdown_on_success=$($cfg.auto_shutdown_on_success)"
$prog = Get-Content (Join-Path $RunDir "progress.json") -Raw | ConvertFrom-Json
if ($prog.supervisor_pid) {
  $alive = $null -ne (Get-Process -Id $prog.supervisor_pid -ErrorAction SilentlyContinue)
  Write-Output "supervisor_pid=$($prog.supervisor_pid) alive=$alive"
}
$tp = Join-Path $cfg.adapter_v03_output "train_progress.json"
if (Test-Path $tp) { Write-Output "--- train_progress.json"; Get-Content $tp -Raw }
Get-ChildItem -LiteralPath $cfg.adapter_v03_output -Directory -Filter "checkpoint-*" -ErrorAction SilentlyContinue |
  ForEach-Object { Write-Output "checkpoint $($_.Name)" }
$hist = Join-Path $RunDir "stage_history.json"
if (Test-Path $hist) { Write-Output "--- stage_history.json"; Get-Content $hist -Raw }
Write-Output "--- GPU"
nvidia-smi --query-gpu=name,memory.used,memory.total,utilization.gpu --format=csv 2>$null
Write-Output "--- arcon python processes"
Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
  Where-Object { $_.Name -eq "python.exe" -and $_.CommandLine -like "*arcon-slm*" } |
  ForEach-Object { Write-Output "pid=$($_.ProcessId) $($_.CommandLine)" }
$log = Join-Path $RunDir "experiment.log"
if (Test-Path $log) { Write-Output "--- last log lines"; Get-Content $log -Tail 15 }
$marker = Join-Path $RunDir "experiment_complete.json"
Write-Output "experiment_complete_exists=$(Test-Path $marker)"
if (Test-Path $marker) { Get-Content $marker -Raw }
