"""Validate dataset v0.3 (no GPU): schema, provenance, splits, hashes,
leakage, proposal grounding/eligibility, tokenization/termination."""
import hashlib
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
BASE = Path(r"C:\Projects\Arcon-new\ml\arcon-slm\datasets\v0.3")
REAL = {"focus_attention", "retrieve_memory", "investigate_relationship",
        "investigate_uncertainty", "gather_evidence", "propose_subgoal", "await_evidence"}
CATS = {"architecture_fact_contrast", "eligible_ineligible_proposal", "structured_output",
        "termination_instruction", "identity_conversation"}
LEAK = ["scenario_probe", "pError", "pActual", "A B A B", "X X X X", "pre-registered expectation"]
fails = []


def check(c, m):
    if not c:
        fails.append(m)


manifest = json.loads((BASE / "manifest.json").read_text(encoding="utf-8"))
check(manifest["dataset_version"] == "0.3.0", "version mismatch")
from transformers import AutoTokenizer  # noqa: E402
from arcon_format import encode_example  # noqa: E402
tok = AutoTokenizer.from_pretrained(
    r"C:\Users\VEDANT\.cache\huggingface\hub\models--Qwen--Qwen3-1.7B-Base\snapshots\ea980cb0a6c2ae4b936e82123acc929f1cec04c1",
    use_fast=True)
seen_ids, seen_norm, total = set(), set(), 0
for split in ("train", "validation", "test"):
    blob = (BASE / split / f"{split}.jsonl").read_text(encoding="utf-8")
    check(hashlib.sha256(blob.encode()).hexdigest() == manifest["file_sha256"][f"{split}.jsonl"], f"{split} hash")
    rows = [json.loads(l) for l in blob.splitlines() if l.strip()]
    check(len(rows) == manifest["splits"][split], f"{split} count")
    total += len(rows)
    for e in rows:
        check(e["id"] not in seen_ids, f"dup id {e['id']}")
        seen_ids.add(e["id"])
        check(e["category"] in CATS, f"{e['id']} bad category {e['category']}")
        check(e.get("synthetic") is True, f"{e['id']} synthetic label")
        check(e["review_status"] == "reviewed", f"{e['id']} review")
        check(bool(e["source"]) and bool(e["provenance_note"]), f"{e['id']} provenance")
        check(e["dataset_version"] == "0.3.0", f"{e['id']} version field")
        u = e["messages"][0]["content"]
        a = e["messages"][1]["content"]
        norm = re.sub(r"\s+", " ", u.lower()).strip()
        check(norm not in seen_norm, f"{e['id']} near-duplicate prompt")
        seen_norm.add(norm)
        for bad in LEAK:
            check(bad not in u and bad not in a, f"{e['id']} leakage token {bad}")
        # tokenization + termination: completion must end with <|im_end|> supervised
        try:
            enc = encode_example(tok, u, a, max_len=1024)
            check(enc["input_ids"][-1] == 151645 and enc["labels"][-1] == 151645, f"{e['id']} termination token")
        except Exception as exc:
            fails.append(f"{e['id']} tokenization: {exc}")
        if e["category"] == "eligible_ineligible_proposal":
            ctx = json.loads(u.split("\nContext: ", 1)[1])
            ans = json.loads(a)
            refs = {x["ref"] for x in ctx["evidence"]}
            check(all(r.startswith("E") for r in refs), f"{e['id']} refs not compact")
            check(set(ans["supporting_evidence_ids"]) <= refs, f"{e['id']} cites unknown ref")
            check(len(ans["supporting_evidence_ids"]) <= 2, f"{e['id']} cites >2 refs")
            cand = {c["type"]: c["eligible"] for c in ctx["candidates"]}
            check(ans["abstain"] == (ans["proposed_intention"] == "abstain"), f"{e['id']} abstain mismatch")
            if not ans["abstain"]:
                t = ans["proposed_intention"]
                check(t in REAL and t in cand, f"{e['id']} intention not supplied/real")
                check(cand.get(t, False) or t == "await_evidence", f"{e['id']} teaches ineligible choice")
check(total == manifest["total_examples"], "total mismatch")
print(f"checked {total} examples, failures={len(fails)}")
for f in fails[:50]:
    print("FAIL", f)
sys.exit(1 if fails else 0)
