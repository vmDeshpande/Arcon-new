# Resume an interrupted Arcon v0.3 run from persisted state (Section 8.4).
# Validates manifest/config, ensures no duplicate supervisor/training is
# active, and relaunches the same supervisor (same run dir/ID); completed
# stages with verified artifact hashes are skipped by the supervisor.
param([string]$RunDir)
$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..\..")).Path
$MlRoot = Join-Path $RepoRoot "ml\arcon-slm"
if (-not $RunDir) {
  $runs = Join-Path $MlRoot "runs\v0.3"
  $cands = Get-ChildItem -LiteralPath $runs -Directory -ErrorAction SilentlyContinue |
    Where-Object { -not (Test-Path (Join-Path $_.FullName "experiment_complete.json")) } |
    Sort-Object LastWriteTime -Descending
  if (-not $cands) { throw "no incomplete run found" }
  $RunDir = $cands[0].FullName
}
$cfgPath = Join-Path $RunDir "run_config.json"
if (-not (Test-Path $cfgPath)) { throw "run_config.json missing in $RunDir; refusing resume" }
$cfg = Get-Content $cfgPath -Raw | ConvertFrom-Json
foreach ($p in @($cfg.python_path, $cfg.base_snapshot, $cfg.adapter_v02, $cfg.dataset_v03)) {
  if (-not (Test-Path $p)) { throw "resume prerequisite missing: $p" }
}
$progPath = Join-Path $RunDir "progress.json"
if (Test-Path $progPath) {
  $prog = Get-Content $progPath -Raw | ConvertFrom-Json
  if ($prog.supervisor_pid -and (Get-Process -Id $prog.supervisor_pid -ErrorAction SilentlyContinue)) {
    throw "Supervisor PID $($prog.supervisor_pid) is still alive; refusing duplicate resume."
  }
}
$dup = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq "python.exe" -and $_.CommandLine -like "*train_v03.py*" })
if ($dup.Count -gt 0) { throw "train_v03.py already running (PID $($dup[0].ProcessId)); refusing duplicate resume." }
# Clear a stale stop sentinel only on explicit resume.
Remove-Item -LiteralPath (Join-Path $RunDir "STOP_REQUESTED") -ErrorAction SilentlyContinue
$supervisor = Join-Path $MlRoot "ops\run_experiment.ps1"
$argLine = "-NoProfile -ExecutionPolicy Bypass -File `"$supervisor`" -RunDir `"$RunDir`""
$proc = Start-Process -FilePath "powershell.exe" -ArgumentList $argLine -WorkingDirectory $RepoRoot `
  -RedirectStandardOutput (Join-Path $RunDir "stdout.log") -RedirectStandardError (Join-Path $RunDir "stderr.log") `
  -WindowStyle Hidden -PassThru
Start-Sleep -Seconds 4
$alive = $null -ne (Get-Process -Id $proc.Id -ErrorAction SilentlyContinue)
if (-not $alive) { throw "Resumed supervisor PID $($proc.Id) exited immediately; see stderr.log" }
Write-Output "RESUMED run=$($cfg.experiment_id) run_dir=$RunDir supervisor_pid=$($proc.Id) alive=$alive"
Write-Output "status: .\ml\arcon-slm\ops\experiment_status.ps1 -RunDir `"$RunDir`""
