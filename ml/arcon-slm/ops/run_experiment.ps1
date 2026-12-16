# Top-level detached supervisor for the Arcon v0.3 experiment (Section 8).
# Owns the full ordered lifecycle, persists stage history/progress after
# every stage, verifies artifacts before marking stages complete, supports
# resume from persisted state, and performs the Section-17 finalization
# (completion marker + one-time cancellable shutdown) only on full success.
param(
  [Parameter(Mandatory = $true)][string]$RunDir
)
$ErrorActionPreference = "Continue"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..\..")).Path
$MlRoot = Join-Path $RepoRoot "ml\arcon-slm"
$Results = Join-Path $RunDir "results"
New-Item -ItemType Directory -Force -Path $Results | Out-Null
$LogFile = Join-Path $RunDir "experiment.log"
$ProgressFile = Join-Path $RunDir "progress.json"
$HistoryFile = Join-Path $RunDir "stage_history.json"
$CfgFile = Join-Path $RunDir "run_config.json"
$StopFile = Join-Path $RunDir "STOP_REQUESTED"
$script:StageArtifacts = @()

function Log([string]$Msg) {
  $line = "{0} {1}" -f (Get-Date -Format "yyyy-MM-ddTHH:mm:sszzz"), $Msg
  Add-Content -LiteralPath $LogFile -Value $line -Encoding UTF8
  Write-Host $line
}
function Save-JsonAtomic([string]$Path, $Obj) {
  $tmp = "$Path.tmp"
  ($Obj | ConvertTo-Json -Depth 8) | Set-Content -LiteralPath $tmp -Encoding UTF8
  Move-Item -LiteralPath $tmp -Destination $Path -Force
}
function Save-Progress([string]$Stage, [string]$Status, [string]$Detail) {
  Save-JsonAtomic $ProgressFile @{
    experiment_id = $Cfg.experiment_id; stage = $Stage; status = $Status; detail = $Detail
    supervisor_pid = $PID; updated_at = (Get-Date -Format "yyyy-MM-ddTHH:mm:sszzz")
    auto_shutdown_on_success = [bool]$Cfg.auto_shutdown_on_success
  }
}
function Get-History {
  if (Test-Path $HistoryFile) {
    try { return @(Get-Content $HistoryFile -Raw | ConvertFrom-Json) } catch { return @() }
  }
  return @()
}
function Save-History([array]$H) { Save-JsonAtomic $HistoryFile $H }
function Get-Sha([string]$Path) { (Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash.ToLower() }

function Already-Done([string]$Name) {
  $h = Get-History
  $entry = $h | Where-Object { $_.stage -eq $Name -and ($_.status -eq "completed" -or $_.status -eq "skipped") } | Select-Object -Last 1
  if (-not $entry) { return $false }
  if (-not $entry.artifacts) { return $false }
  foreach ($a in $entry.artifacts) {
    if (-not (Test-Path $a.path)) { return $false }
    if ((Get-Sha $a.path) -ne $a.sha256) { return $false }
  }
  return $true
}

function Invoke-Stage([string]$Name, [scriptblock]$Body) {
  if (Test-Path $StopFile) {
    Log "STOP_REQUESTED present before stage $Name; marking interrupted."
    Save-Progress $Name "interrupted" "stop sentinel present"
    return "stop"
  }
  $script:StageArtifacts = @()
  if (Already-Done $Name) {
    Log "Stage $Name already completed with verified artifacts; skipping."
    $prior = (Get-History | Where-Object { $_.stage -eq $Name -and $_.artifacts } | Select-Object -Last 1)
    $h = @(Get-History) + @{ stage = $Name; status = "skipped"; started_at = (Get-Date -Format "yyyy-MM-ddTHH:mm:sszzz"); finished_at = (Get-Date -Format "yyyy-MM-ddTHH:mm:sszzz"); exit_code = 0; artifacts = $prior.artifacts }
    Save-History $h
    Save-Progress $Name "skipped" "verified artifacts reused"
    return "ok"
  }
  Log "=== Stage $Name START ==="
  Save-Progress $Name "running" "stage started"
  $started = Get-Date -Format "yyyy-MM-ddTHH:mm:sszzz"
  $ok = $false
  try {
    $raw = & $Body
    if ($null -ne $raw) { $ok = (@($raw)[-1] -eq $true) }
  } catch { Log "Stage $Name exception: $($_.Exception.Message)"; $ok = $false }
  $artifacts = @()
  foreach ($p in $script:StageArtifacts) {
    if (Test-Path $p) { $artifacts += @{ path = $p; sha256 = (Get-Sha $p) } }
  }
  $status = if ($ok) { "completed" } else { "failed" }
  $h = @(Get-History) + @{ stage = $Name; status = $status; started_at = $started; finished_at = (Get-Date -Format "yyyy-MM-ddTHH:mm:sszzz"); exit_code = $(if ($ok) { 0 } else { 1 }); artifacts = $artifacts }
  Save-History $h
  Save-Progress $Name $status "stage finished"
  Log "=== Stage $Name $status ==="
  if ($ok) { return "ok" } else { return "failed" }
}

function Run-Cmd([string]$Label, [string]$Exe, [string[]]$ArgList, [string]$LogName, [string]$WorkDir) {
  $logPath = Join-Path $Results $LogName
  Log "RUN $Label : $Exe $($ArgList -join ' ')"
  Push-Location $WorkDir
  & $Exe @ArgList >> $logPath 2>&1
  $code = $LASTEXITCODE
  Pop-Location
  Log "EXIT $Label code=$code"
  return $code
}

if (-not (Test-Path $CfgFile)) { Write-Error "run_config.json missing in $RunDir"; exit 3 }
$Cfg = Get-Content $CfgFile -Raw | ConvertFrom-Json
$Py = $Cfg.python_path
$AdapterOut = $Cfg.adapter_v03_output
Log "Supervisor starting experiment=$($Cfg.experiment_id) runDir=$RunDir pid=$PID auto_shutdown=$($Cfg.auto_shutdown_on_success)"
Save-Progress "supervisor" "running" "supervisor started"

function Stage-Preflight {
  $ok = $true
  foreach ($p in @($Py, $Cfg.base_snapshot, $Cfg.adapter_v02, $Cfg.dataset_v03)) {
    if (-not (Test-Path $p)) { Log "preflight missing path: $p"; $ok = $false }
  }
  $disk = Get-PSDrive C
  if ($disk.Free -lt 8GB) { Log "preflight disk free too low: $($disk.Free)"; $ok = $false }
  $batt = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue
  if ($batt -and $batt.BatteryStatus -eq 1) { Log "preflight: laptop discharging (BatteryStatus=1)"; $ok = $false }
  Log "preflight: diskFreeGB=$([math]::Round($disk.Free/1GB,1)) batteryStatus=$($batt.BatteryStatus)"
  $gitPath = Join-Path $Results "git_status_preflight.txt"
  git -C $RepoRoot status --short --untracked-files=all | Set-Content -LiteralPath $gitPath -Encoding UTF8
  git -C $RepoRoot rev-parse HEAD | Add-Content -LiteralPath $gitPath -Encoding UTF8
  $code = Run-Cmd "validate-v02-dataset" $Py @((Join-Path $MlRoot "scripts\validate_dataset.py")) "dataset_v02_validate.log" $RepoRoot
  if ($code -ne 0) { $ok = $false }
  $obj = @{ experiment_id = $Cfg.experiment_id; checked_at = (Get-Date -Format "yyyy-MM-ddTHH:mm:sszzz"); disk_free_bytes = $disk.Free; battery_status = $batt.BatteryStatus; base_revision = $Cfg.base_revision; head = (git -C $RepoRoot rev-parse HEAD) }
  $prePath = Join-Path $Results "preflight.json"
  Save-JsonAtomic $prePath $obj
  $script:StageArtifacts = @($prePath, $gitPath, (Join-Path $Results "dataset_v02_validate.log"))
  return $ok
}

function Stage-Diagnose {
  $pre = Join-Path $MlRoot "outputs\diagnostics_v03_pre.json"
  $dest = Join-Path $Results "diagnostics.json"
  if (Test-Path $pre) {
    $d = Get-Content $pre -Raw | ConvertFrom-Json
    $names = @($d.candidates | ForEach-Object { $_.candidate })
    if ($names -contains "base" -and $names -contains "v02" -and $d.decoding.do_sample -eq $false) {
      Copy-Item -LiteralPath $pre -Destination $dest -Force
      Log "diagnose: reusing verified pre-launch diagnostics (config_sha256=$($d.config_sha256))"
      $script:StageArtifacts = @($dest)
      return $true
    }
    Log "diagnose: pre-launch diagnostics failed config check; rerunning"
  }
  $code = Run-Cmd "diagnose" $Py @((Join-Path $MlRoot "scripts\diagnose_generation.py"), "--candidates", "base,v02", "--out", $dest) "diagnose.log" $RepoRoot
  $script:StageArtifacts = @($dest, (Join-Path $Results "diagnose.log"))
  return ($code -eq 0 -and (Test-Path $dest))
}

function Stage-Dataset {
  $code = Run-Cmd "validate-v03-dataset" $Py @((Join-Path $MlRoot "scripts\validate_dataset_v03.py")) "dataset_v03_validate.log" $RepoRoot
  $script:StageArtifacts = @((Join-Path $Results "dataset_v03_validate.log"), (Join-Path $Cfg.dataset_v03 "manifest.json"))
  return ($code -eq 0)
}

function Stage-SerializerTests {
  $code = Run-Cmd "serializer-tests" "npx.cmd" @("vitest", "run", "tests/ContextSerializer.test.ts", "tests/ShadowMode.test.ts") "serializer_tests.log" $RepoRoot
  $script:StageArtifacts = @((Join-Path $Results "serializer_tests.log"))
  return ($code -eq 0)
}

function Stage-Recovery {
  $out = Join-Path $Results "recovery_result.json"
  $code = Run-Cmd "recovery-test" $Py @((Join-Path $MlRoot "scripts\recovery_test.py"), "--out", $out) "recovery.log" $RepoRoot
  $passed = $false
  if (Test-Path $out) { $passed = ((Get-Content $out -Raw | ConvertFrom-Json).passed -eq $true) }
  $script:StageArtifacts = @($out, (Join-Path $Results "recovery.log"))
  return ($code -eq 0 -and $passed)
}

function Find-ValidCheckpoint([string]$Dir) {
  if (-not (Test-Path $Dir)) { return $null }
  $cands = Get-ChildItem -LiteralPath $Dir -Directory -Filter "checkpoint-*" | Sort-Object { [int]($_.Name -replace "checkpoint-", "") }
  $best = $null
  foreach ($c in $cands) {
    & $Py (Join-Path $MlRoot "scripts\validate_checkpoint.py") $c.FullName *>> (Join-Path $Results "checkpoint_probe.log")
    if ($LASTEXITCODE -eq 0) { $best = $c.FullName }
  }
  return $best
}

function Stage-Train {
  $metaPath = Join-Path $AdapterOut "training_meta.json"
  $resume = $null
  if (Test-Path $metaPath) {
    $m = Get-Content $metaPath -Raw | ConvertFrom-Json
    if ($m.completed_global_step -ge $m.planned_steps -and (Test-Path (Join-Path $AdapterOut "adapter_model.safetensors"))) {
      Log "train: complete meta found (step $($m.completed_global_step)/$($m.planned_steps)); reusing"
      $script:StageArtifacts = @($metaPath)
      return $true
    }
    Log "train: incomplete meta (step $($m.completed_global_step)/$($m.planned_steps)); will resume"
  }
  $resume = Find-ValidCheckpoint $AdapterOut
  $argList = @((Join-Path $MlRoot "scripts\train_v03.py"), "--output-dir", $AdapterOut, "--lr", "$($Cfg.learning_rate)", "--epochs", "$($Cfg.epochs)", "--seed", "$($Cfg.seed)", "--data-dir", $Cfg.dataset_v03, "--stop-file", (Join-Path $AdapterOut "STOP_REQUESTED"))
  if ($resume) { Log "train: resuming from $resume"; $argList += @("--resume", $resume) }
  $code = Run-Cmd "train" $Py $argList "training.log" $RepoRoot
  if ($code -ne 0) { $script:StageArtifacts = @((Join-Path $Results "training.log")); return $false }
  $script:StageArtifacts = @($metaPath, (Join-Path $Results "training.log"))
  return (Test-Path $metaPath)
}

function Stage-AdapterValidation {
  $ok = $true
  foreach ($f in @("adapter_config.json", "adapter_model.safetensors")) {
    $p = Join-Path $AdapterOut $f
    if (-not (Test-Path $p) -or (Get-Item $p).Length -eq 0) { Log "adapter missing/empty: $f"; $ok = $false }
  }
  $ck = Find-ValidCheckpoint $AdapterOut
  if (-not $ck) { Log "adapter_validation: no valid checkpoint"; $ok = $false }
  else { & $Py (Join-Path $MlRoot "scripts\validate_checkpoint.py") $ck --write-manifest *>> (Join-Path $Results "adapter_validation.log") }
  $out = Join-Path $Results "adapter_reload.json"
  if ($ok) {
    $code = Run-Cmd "reload-smoke" $Py @((Join-Path $MlRoot "scripts\reload_smoke.py"), "--adapter", $AdapterOut, "--out", $out) "adapter_reload.log" $RepoRoot
    $ok = ($code -eq 0)
  }
  $script:StageArtifacts = @($out, (Join-Path $AdapterOut "adapter_model.safetensors"))
  return $ok
}

function Stage-Evaluate {
  $ok = $true
  $jobs = @(
    @{ name = "base"; args = @("--candidate", "base") },
    @{ name = "v02"; args = @("--candidate", "v02") },
    @{ name = "v03"; args = @("--candidate", "v03", "--adapter", $AdapterOut) }
  )
  foreach ($j in $jobs) {
    $out = Join-Path $Results "eval_$($j.name).json"
    $argList = @((Join-Path $MlRoot "scripts\evaluate_models.py")) + $j.args + @("--out", $out)
    $code = Run-Cmd "eval-$($j.name)" $Py $argList "eval_$($j.name).log" $RepoRoot
    if ($code -ne 0 -or -not (Test-Path $out)) { $ok = $false }
  }
  $script:StageArtifacts = @((Join-Path $Results "eval_base.json"), (Join-Path $Results "eval_v02.json"), (Join-Path $Results "eval_v03.json"))
  return $ok
}

function Stage-Scenarios {
  $runner = Join-Path $MlRoot "experiments\run_shadow_scenarios.ts"
  $out2 = Join-Path $Results "scenarios_v02.json"
  $out3 = Join-Path $Results "scenarios_v03.json"
  $c1 = Run-Cmd "scenarios-base-v02" "npx.cmd" @("tsx", $runner, "--adapter", $Cfg.adapter_v02, "--label", "v02", "--out", $out2) "scenarios_v02.log" $RepoRoot
  $c2 = Run-Cmd "scenarios-v03" "npx.cmd" @("tsx", $runner, "--skip-base", "--adapter", $AdapterOut, "--label", "v03", "--out", $out3) "scenarios_v03.log" $RepoRoot
  $script:StageArtifacts = @($out2, $out3)
  return ($c1 -eq 0 -and $c2 -eq 0 -and (Test-Path $out2) -and (Test-Path $out3))
}

function Stage-Regressions {
  $summary = @{}
  $cmds = @(
    @{ name = "typescript_tests"; exe = "npm.cmd"; args = @("test"); dir = $RepoRoot },
    @{ name = "python_worker_tests"; exe = (Join-Path $RepoRoot "python\.venv\Scripts\python.exe"); args = @("-m", "unittest", "discover", "-s", "tests"); dir = (Join-Path $RepoRoot "python") },
    @{ name = "dataset_v02_validate"; exe = $Py; args = @((Join-Path $MlRoot "scripts\validate_dataset.py")); dir = $RepoRoot },
    @{ name = "dataset_v03_validate"; exe = $Py; args = @((Join-Path $MlRoot "scripts\validate_dataset_v03.py")); dir = $RepoRoot },
    @{ name = "arcon_format_tests"; exe = $Py; args = @((Join-Path $MlRoot "scripts\test_arcon_format.py")); dir = $RepoRoot }
  )
  $ok = $true
  foreach ($c in $cmds) {
    $code = Run-Cmd $c.name $c.exe $c.args "regressions.log" $c.dir
    $summary[$c.name] = $code
    if ($code -ne 0) { $ok = $false }
  }
  Save-JsonAtomic (Join-Path $Results "regressions_summary.json") $summary
  $script:StageArtifacts = @((Join-Path $Results "regressions_summary.json"), (Join-Path $Results "regressions.log"))
  return $ok
}

function Stage-Report {
  $gitPath = Join-Path $Results "final_git_status.txt"
  git -C $RepoRoot status --short --untracked-files=all | Set-Content -LiteralPath $gitPath -Encoding UTF8
  git -C $RepoRoot rev-parse HEAD | Add-Content -LiteralPath $gitPath -Encoding UTF8
  $code = Run-Cmd "finalize-report" $Py @((Join-Path $MlRoot "scripts\finalize_report.py"), "--run-dir", $RunDir) "report.log" $RepoRoot
  $script:StageArtifacts = @($gitPath, (Join-Path $Results "finalize_summary.json"))
  return ($code -eq 0)
}

$stages = @(
  @{ name = "preflight"; body = { Stage-Preflight } },
  @{ name = "diagnose"; body = { Stage-Diagnose } },
  @{ name = "dataset"; body = { Stage-Dataset } },
  @{ name = "serializer_tests"; body = { Stage-SerializerTests } },
  @{ name = "recovery"; body = { Stage-Recovery } },
  @{ name = "train"; body = { Stage-Train } },
  @{ name = "adapter_validation"; body = { Stage-AdapterValidation } },
  @{ name = "evaluate"; body = { Stage-Evaluate } },
  @{ name = "scenarios"; body = { Stage-Scenarios } },
  @{ name = "regressions"; body = { Stage-Regressions } },
  @{ name = "report"; body = { Stage-Report } }
)

foreach ($s in $stages) {
  $r = Invoke-Stage $s.name $s.body
  if ($r -eq "stop") { Log "Supervisor stopping (interrupted). No shutdown will be scheduled."; exit 2 }
  if ($r -eq "failed") { Log "Stage $($s.name) FAILED. Supervisor exiting without shutdown; artifacts preserved."; Save-Progress $s.name "failed" "see experiment.log"; exit 1 }
}

# ---- Section 17 finalization ----
Log "All experiment stages complete; running finalization checks (Section 17)."
$blockers = @()
$summaryPath = Join-Path $Results "finalize_summary.json"
$summary = if (Test-Path $summaryPath) { Get-Content $summaryPath -Raw | ConvertFrom-Json } else { $null }
if (-not $summary) { $blockers += "finalize_summary missing" }
elseif ($summary.execution_status -notin @("COMPLETE", "COMPLETE_WITH_FINDINGS")) { $blockers += "execution_status=$($summary.execution_status)" }
$meta = Get-Content (Join-Path $AdapterOut "training_meta.json") -Raw | ConvertFrom-Json
$ck = Find-ValidCheckpoint $AdapterOut
if (-not $ck) { $blockers += "no valid checkpoint" }
$reload = Get-Content (Join-Path $Results "adapter_reload.json") -Raw | ConvertFrom-Json
if (-not $reload -or $reload.adapter -ne $AdapterOut) { $blockers += "adapter reload record missing/mismatched" }
# Note: reload.terminated is a model-quality signal judged in evaluation;
# it does not block finalization (Sections 16-17 distinction).
foreach ($n in @("base", "v02", "v03")) {
  $p = Join-Path $Results "eval_$n.json"
  if (-not (Test-Path $p)) { $blockers += "eval_$n missing" }
  elseif ((Get-Content $p -Raw | ConvertFrom-Json).n -lt 10) { $blockers += "eval_$n incomplete" }
}
foreach ($f in @("scenarios_v02.json", "scenarios_v03.json")) {
  $p = Join-Path $Results $f
  if (-not (Test-Path $p)) { $blockers += "$f missing" }
}
$reg = Get-Content (Join-Path $Results "regressions_summary.json") -Raw | ConvertFrom-Json
foreach ($prop in $reg.PSObject.Properties) { if ($prop.Value -ne 0) { $blockers += "regression $($prop.Name) exit $($prop.Value)" } }
if (-not (Test-Path $Cfg.report_path)) { $blockers += "report missing" }
$stray = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq "python.exe" -and $_.CommandLine -like "*arcon-slm*" })
if ($stray.Count -gt 0) { $blockers += "active arcon python processes: $($stray.Count)" }
if (Test-Path (Join-Path $Results "shutdown_scheduled.txt")) { $blockers += "shutdown already scheduled for this run" }

if ($blockers.Count -gt 0) {
  Log "FINALIZATION BLOCKED: $($blockers -join '; '). No completion marker, no shutdown."
  Save-Progress "finalize" "failed" ($blockers -join "; ")
  exit 1
}

$datasetManifest = Get-Content (Join-Path $Cfg.dataset_v03 "manifest.json") -Raw | ConvertFrom-Json
$marker = @{
  experiment_id = $Cfg.experiment_id
  execution_status = $summary.execution_status
  model_verdict = $summary.model_verdict
  base_model = "Qwen/Qwen3-1.7B-Base"; base_revision = $Cfg.base_revision
  dataset_version = $datasetManifest.dataset_version
  dataset_file_sha256 = $datasetManifest.file_sha256
  adapter_path = $AdapterOut
  adapter_model_sha256 = (Get-Sha (Join-Path $AdapterOut "adapter_model.safetensors"))
  final_checkpoint = $ck; final_global_step = $meta.completed_global_step
  evaluation = "completed"; evaluation_results = @((Join-Path $Results "eval_base.json"), (Join-Path $Results "eval_v02.json"), (Join-Path $Results "eval_v03.json"))
  scenarios = "completed"; scenario_results = @((Join-Path $Results "scenarios_v02.json"), (Join-Path $Results "scenarios_v03.json"))
  regressions = "passed"; regressions_summary = (Join-Path $Results "regressions_summary.json")
  report = $Cfg.report_path
  final_git_status = (Join-Path $Results "final_git_status.txt")
  completed_at = (Get-Date -Format "yyyy-MM-ddTHH:mm:sszzz")
  auto_shutdown_on_success = [bool]$Cfg.auto_shutdown_on_success
  shutdown_scheduled = $false
}
$markerPath = Join-Path $RunDir "experiment_complete.json"
Save-JsonAtomic $markerPath $marker
$verify = Get-Content $markerPath -Raw | ConvertFrom-Json
if ($verify.execution_status -notin @("COMPLETE", "COMPLETE_WITH_FINDINGS") -or -not $verify.adapter_model_sha256) {
  Log "Completion marker verification failed; no shutdown."
  exit 1
}
Save-Progress "finalize" "completed" "marker verified"

if ($Cfg.auto_shutdown_on_success) {
  $when = (Get-Date).AddMinutes(2)
  Log "FINAL: execution=$($summary.execution_status) model=$($summary.model_verdict) report=$($Cfg.report_path) adapter=$AdapterOut checkpoint=$ck"
  Log "Scheduling Windows shutdown in 2 minutes at $($when.ToString('yyyy-MM-ddTHH:mm:sszzz')). Cancel: shutdown.exe /a"
  & shutdown.exe /s /t 120 /c "Arcon v0.3 experiment completed. Windows will shut down in 2 minutes. Run shutdown.exe /a to cancel."
  if ($LASTEXITCODE -eq 0) {
    "scheduled $(Get-Date -Format 'yyyy-MM-ddTHH:mm:sszzz')" | Set-Content -LiteralPath (Join-Path $Results "shutdown_scheduled.txt") -Encoding UTF8
    $marker.shutdown_scheduled = $true
    Save-JsonAtomic $markerPath $marker
    Log "Shutdown scheduled once (code 0)."
  } else {
    Log "shutdown.exe failed code=$LASTEXITCODE; recorded, not retrying."
  }
} else {
  Log "auto_shutdown_on_success=false for this run; no shutdown scheduled."
}
Save-Progress "complete" "completed" "experiment finalized"
Log "Supervisor done."
exit 0
