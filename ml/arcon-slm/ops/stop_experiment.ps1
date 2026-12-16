# Request a graceful stop (Section 8.6): writes sentinels only. The training
# process finishes its current optimizer step, saves a full checkpoint,
# verifies it, and exits; the supervisor marks the run interrupted and never
# schedules shutdown. No process is killed by this script.
param([string]$RunDir)
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..\..")).Path
$MlRoot = Join-Path $RepoRoot "ml\arcon-slm"
if (-not $RunDir) {
  $runs = Join-Path $MlRoot "runs\v0.3"
  $latest = Get-ChildItem -LiteralPath $runs -Directory -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if (-not $latest) { throw "no run directory found" }
  $RunDir = $latest.FullName
}
"stop requested $(Get-Date -Format 'yyyy-MM-ddTHH:mm:sszzz') by stop_experiment.ps1" |
  Set-Content -LiteralPath (Join-Path $RunDir "STOP_REQUESTED") -Encoding UTF8
try {
  $cfg = Get-Content (Join-Path $RunDir "run_config.json") -Raw | ConvertFrom-Json
  if (Test-Path $cfg.adapter_v03_output) {
    "stop requested" | Set-Content -LiteralPath (Join-Path $cfg.adapter_v03_output "STOP_REQUESTED") -Encoding UTF8
    Write-Output "training stop sentinel written: $($cfg.adapter_v03_output)\STOP_REQUESTED"
  }
} catch { Write-Output "warning: could not write training sentinel: $($_.Exception.Message)" }
Write-Output "graceful stop requested for $RunDir (supervisor will notice between stages; training stops at next step boundary)."
Write-Output "Track with: .\ml\arcon-slm\ops\experiment_status.ps1 -RunDir `"$RunDir`""
