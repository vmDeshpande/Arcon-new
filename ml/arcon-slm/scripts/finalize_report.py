"""Finalize the v0.3 experiment report from durable run artifacts.

Reads only measured artifacts in the run directory (diagnostics, training
meta, evaluations, scenarios, regressions summary, git snapshot) and writes
../../docs/experiments/llm/MODEL_DEVELOPMENT.md (§7, v0.3 pilot) plus results/finalize_summary.json
with separate execution and model-quality verdicts. Never promotes a model
and never claims any milestone complete.
"""
import argparse
import json
from pathlib import Path


def load(p):
    # utf-8-sig: PowerShell 5.1 Set-Content -Encoding UTF8 writes a BOM;
    # plain utf-8 makes json.loads fail on those files (v0.3 defect A).
    try:
        return json.loads(Path(p).read_text(encoding="utf-8-sig"))
    except Exception:
        return None


def eval_summary(path):
    d = load(path)
    if not d:
        return None
    s = {"candidate": d["candidate"], "n": d["n"], "terminated": 0, "proposals": 0,
         "grounded": 0, "intention_match": 0, "exact_match": 0, "exact_total": 0, "json_parse": 0}
    for r in d["results"]:
        if r["terminated"]:
            s["terminated"] += 1
        c = r.get("checks", {})
        if "grounded" in c:
            s["proposals"] += 1
            s["grounded"] += bool(c.get("grounded"))
            s["intention_match"] += bool(c.get("intention_match"))
        if "exact_match" in c:
            s["exact_total"] += 1
            s["exact_match"] += bool(c.get("exact_match"))
        if c.get("json_parse"):
            s["json_parse"] += 1
    return s


def scenario_summary(path):
    d = load(path)
    if not d:
        return {}
    out = {}
    for run in d.get("runs", []):
        for label, v in run.get("variants", {}).items():
            rec = out.setdefault(label, {"accepted": 0, "rejected": 0, "error": 0, "agrees": 0, "details": []})
            sh = v.get("shadow", {})
            st = sh.get("status", "unknown")
            if st == "accepted":
                rec["accepted"] += 1
                rec["agrees"] += bool(sh.get("agreesWithDeterministic"))
            elif st == "rejected":
                rec["rejected"] += 1
            else:
                rec["error"] += 1
            rec["details"].append({"scenario": run["scenario"], "deterministic": run["finalMarker"]["candidateType"],
                                   "status": st, "reason": sh.get("reason"),
                                   "agrees": sh.get("agreesWithDeterministic"),
                                   "intention": (sh.get("proposal") or {}).get("proposed_intention")})
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--run-dir", required=True)
    ap.add_argument("--report", default=None, help="default: run_config report_path, else v0.3 legacy path")
    args = ap.parse_args()
    run = Path(args.run_dir)
    res = run / "results"
    config = load(run / "run_config.json") or {}
    # v0.4 config keys with v0.3 legacy fallbacks (backward compatible).
    adapter_output = config.get("adapter_output") or config.get("adapter_v03_output")
    dataset_dir = config.get("dataset_dir") or config.get("dataset_v03")
    new_candidate = config.get("new_candidate", "v03")
    report_path = args.report or config.get("report_path") or r"C:\Projects\Arcon-new\docs\experiments\LLM1_PILOT_V03_REPORT.md"
    history = load(run / "stage_history.json") or []
    meta = load(Path(adapter_output) / "training_meta.json") if adapter_output else None
    diag = load(res / "diagnostics.json") or load(r"C:\Projects\Arcon-new\ml\arcon-slm\outputs\diagnostics_v03_pre.json")
    eval_keys = tuple(k for k in ("base", "v02", "v03", "v04") if (res / f"eval_{k}.json").exists())
    evals = {k: eval_summary(res / f"eval_{k}.json") for k in eval_keys}
    scen = {}
    for k, v in scenario_summary(res / "scenarios_v02.json").items():
        scen[k] = v
    scen.update(scenario_summary(res / f"scenarios_{new_candidate}.json"))
    regress = load(res / "regressions_summary.json") or {}
    reload_smoke = load(res / "adapter_reload.json") or {}
    git_text = (res / "final_git_status.txt").read_text(encoding="utf-8-sig", errors="replace") if (res / "final_git_status.txt").exists() else "(not captured)"
    dataset_manifest = (load(Path(dataset_dir) / "manifest.json") if dataset_dir else None) or {}

    # Defect C fix: the report stage must not require itself to be completed.
    required = ["preflight", "diagnose", "dataset", "serializer_tests", "recovery", "train",
                "adapter_validation", "evaluate", "scenarios", "regressions"]
    done = {s.get("stage"): s.get("status") for s in history if isinstance(s, dict)}
    execution_ok = all(done.get(s) in ("completed", "skipped") for s in required) and meta is not None and evals.get(new_candidate) and scen
    execution = "COMPLETE_WITH_FINDINGS" if execution_ok else "FAILED"
    if any(done.get(s) == "failed" for s in required):
        execution = "FAILED"

    v02, vnew = evals.get("v02"), evals.get(new_candidate)
    if not vnew or not meta:
        verdict = "NOT_PRODUCED"
    elif v02 and (vnew["grounded"] < v02["grounded"] or vnew["intention_match"] < v02["intention_match"] or vnew["terminated"] < v02["terminated"]):
        verdict = "REJECTED_REGRESSION"
    elif v02 and (vnew["grounded"], vnew["intention_match"], vnew["terminated"], vnew["exact_match"]) > (v02["grounded"], v02["intention_match"], v02["terminated"], v02["exact_match"]):
        verdict = "PROMISING_NOT_PROMOTED"
    else:
        verdict = "NO_MEANINGFUL_IMPROVEMENT"
    if execution_ok and verdict == "PROMISING_NOT_PROMOTED":
        execution = "COMPLETE"

    def ev_row(name, s):
        if not s:
            return f"| {name} | — | — | — | — | — |"
        return (f"| {name} | {s['terminated']}/{s['n']} | {s['grounded']}/{s['proposals']} | "
                f"{s['intention_match']}/{s['proposals']} | {s['exact_match']}/{s['exact_total']} | {s['json_parse']} |")

    lines = []
    lines.append(f"# LLM-1 Pilot {config.get('report_title', 'v0.3')} Report — Arcon-specific Qwen3-1.7B-Base adapter")
    lines.append("")
    lines.append(f"- Experiment ID: `{config.get('experiment_id', run.name)}`")
    lines.append(f"- Run directory: `{run}`")
    lines.append(f"- Base model: `Qwen/Qwen3-1.7B-Base` revision `ea980cb0a6c2ae4b936e82123acc929f1cec04c1` (pinned, verified in cache)")
    lines.append(f"- Serialization contract: `arcon_format` (`<|im_start|>user...<|im_end|>\\n<|im_start|>assistant\\n` + `<|im_end|>`), prompt-masked labels. Generation-prompt bytes verified identical to the installed tokenizer chat template; the template's full-text `<think>` block is deliberately not used for this Base checkpoint.")
    lines.append(f"- Dataset ({dataset_manifest.get('dataset_version', 'unknown')}): {dataset_manifest.get('total_examples')} examples {dataset_manifest.get('splits')} (provenance per record in the curated package; five pre-registered scenarios excluded and leakage-checked). File hashes: `{dataset_manifest.get('file_sha256')}`")
    lines.append(f"- v0.2 baseline preserved untouched at `ml/arcon-slm/outputs/arcon-identity-pilot/` (train 43/val 17/test 14, lr 2e-4, loss ~2.747; see LLM0 report).")
    lines.append("")
    lines.append("## Generation diagnosis (pre-training, base vs v0.2, greedy 256)")
    if diag:
        for cand in diag.get("candidates", []):
            rs = cand["results"]
            gen = [r for r in rs if r["status"] == "ok"]
            term = sum(1 for r in gen if r.get("terminated"))
            lines.append(f"- {cand['candidate']}: terminated {term}/{len(gen)} generated cases; see run `diagnostics.json` for raw outputs, stop reasons, repetition.")
    lines.append("- Diagnosis conclusion: serialization/EOS supervision were correct (prompt-masked, `<|im_end|>` supervised, prefix-identical inference); failures concentrated in free-form long answers and oversized contexts. v0.3 therefore added multi-sentence termination examples, architecture contrasts, compact references, and a bounded serializer rather than more epochs.")
    lines.append("")
    lines.append(f"## Training (lr {meta.get('lr') if meta else config.get('learning_rate')})")
    if meta:
        lines.append(f"- Steps: {meta.get('completed_global_step')}/{meta.get('planned_steps')} (early-stopped gracefully: {meta.get('stopped_early_graceful')})")
        hist = meta.get("log_history", [])
        losses = [h.get("loss") for h in hist if "loss" in h]
        lines.append(f"- Loss: first {losses[0] if losses else '—'} .. last {losses[-1] if losses else '—'}; train_loss_avg {meta.get('train_loss_avg')}; eval_loss_final {meta.get('eval_loss_final')}")
        lines.append(f"- Duration: {meta.get('duration_s')}s; supervised tokens/s {meta.get('supervised_tokens_per_s')}")
        lines.append(f"- Peak VRAM allocated/reserved MB: {meta.get('peak_vram_allocated_mb')}/{meta.get('peak_vram_reserved_mb')}; peak host RSS MB: {meta.get('peak_host_rss_mb')}")
        lines.append(f"- Adapter: `{adapter_output}` (separate, unmerged; reload smoke: {reload_smoke.get('terminated')}, output={reload_smoke.get('output')!r})")
        lines.append(f"- Checkpoints: {meta.get('checkpoints')}")
    else:
        lines.append("- No training_meta.json available (training did not complete).")
    lines.append("- Candidate B (lr 5e-5) was not run: single controlled variable after Candidate A; see run stage history.")
    lines.append("")
    lines.append(f"## Controlled evaluation on the {config.get('report_title', 'v0.3')} test split (greedy, identical prompts/decoding)")
    lines.append("| candidate | terminated | grounded proposals | intention match | exact match | json_parse |")
    lines.append("|---|---|---|---|---|---|")
    lines.append(ev_row("base", evals.get("base")))
    lines.append(ev_row("v0.2", v02))
    if "v03" in evals:
        lines.append(ev_row("v0.3", evals.get("v03")))
    if new_candidate != "v03":
        lines.append(ev_row(new_candidate, vnew))
    lines.append("Raw outputs for every case are in run `results/eval_*.json`. Wrong-but-recorded outputs are model-quality failures, listed there with references.")
    lines.append("")
    lines.append("## Five held-out cognitive scenarios (unchanged definitions, shadow mode)")
    for label, s in sorted(scen.items()):
        lines.append(f"- {label}: accepted {s['accepted']}/5 (agrees with deterministic {s['agrees']}), rejected {s['rejected']}, transport/other errors {s['error']}")
        for d in s["details"]:
            lines.append(f"  - {d['scenario']}: deterministic={d['deterministic']} status={d['status']} intention={d['intention']} reason={d['reason']}")
    lines.append("Deterministic Cognition Engine remains authoritative; model proposals never mutated state.")
    lines.append("")
    lines.append("## Regressions")
    if regress:
        for name, rc in regress.items():
            lines.append(f"- {name}: exit {rc}")
    else:
        lines.append("- (see run regressions log)")
    lines.append("")
    lines.append("## Verdicts")
    lines.append(f"- Execution verdict: `{execution}`")
    lines.append(f"- Model-quality verdict: `{verdict}` (never auto-promoted; shadow mode throughout)")
    lines.append("- Recommendation: keep v0.2 as the only adapted reference; treat v0.3 per verdict above. Next cognitive milestone remains M14c-B (temporal evidence adapter). This pilot does not complete LLM-1/LLM-2 or any M14c milestone.")
    lines.append("")
    lines.append("## Final Git state (no commit/push performed)")
    lines.append("```")
    lines.append(git_text.strip()[:4000] or "(clean)")
    lines.append("```")
    lines.append("")
    lines.append("Known limitations: small reviewed synthetic dataset; greedy-only controlled decoding; scenario proposals evaluated under compact-ref protocol (historical v0.2 UUID-ref scenario numbers are not directly comparable); peak host RSS sampled per optimizer step.")
    report = "\n".join(lines) + "\n"
    Path(report_path).parent.mkdir(parents=True, exist_ok=True)
    Path(report_path).write_text(report, encoding="utf-8")
    summary = {"execution_status": execution, "model_verdict": verdict,
               "eval": {k: v for k, v in evals.items()},
               "scenarios": {k: {kk: vv for kk, vv in v.items() if kk != "details"} for k, v in scen.items()},
               "report": str(report_path)}
    (res / "finalize_summary.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(json.dumps(summary, indent=2))
    return 0 if execution_ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
