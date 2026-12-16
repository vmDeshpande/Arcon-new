# Training-only start is intentionally refused: the normal entry point is the
# full detached supervisor (start_experiment.ps1), which owns training as one
# stage. This guard prevents parallel/orphaned training processes.
Write-Output "Refused: use .\ml\arcon-slm\ops\start_experiment.ps1 (full experiment supervisor)."
exit 2
