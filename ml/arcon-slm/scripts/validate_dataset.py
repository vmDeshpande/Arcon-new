"""Validate the pilot dataset files + manifest (no GPU). Non-zero exit on failure."""
import hashlib
import json
import sys
from pathlib import Path

BASE = Path(r"C:\Projects\Arcon-new\ml\arcon-slm\datasets")
REAL_CANDIDATES = {"focus_attention", "retrieve_memory", "investigate_relationship",
                   "investigate_uncertainty", "gather_evidence", "propose_subgoal", "await_evidence"}
fails = []


def check(cond, msg):
    if not cond:
        fails.append(msg)


manifest = json.loads((BASE / "manifest.json").read_text(encoding="utf-8"))
seen_ids, seen_users = set(), set()
total = 0
for split in ("train", "validation", "test"):
    path = BASE / split / f"{split}.jsonl"
    blob = path.read_text(encoding="utf-8")
    check(hashlib.sha256(blob.encode()).hexdigest() == manifest["file_sha256"][f"{split}.jsonl"],
          f"{split} hash mismatch vs manifest")
    rows = [json.loads(l) for l in blob.splitlines() if l.strip()]
    check(len(rows) == manifest["splits"][split], f"{split} count mismatch")
    total += len(rows)
    for e in rows:
        check(e["id"] not in seen_ids, f"dup id {e['id']}")
        seen_ids.add(e["id"])
        u = e["messages"][0]["content"]
        check(u not in seen_users, f"dup user prompt {e['id']}")
        seen_users.add(u)
        check(e["review_status"] == "reviewed", f"{e['id']} not reviewed")
        check(bool(e["provenance"]) and bool(e["source"]), f"{e['id']} missing provenance/source")
        if e["category"] == "structured_proposal":
            ctx = json.loads(u.split("\nContext: ", 1)[1])
            ans = json.loads(e["messages"][1]["content"])
            refs = {x["ref"] for x in ctx["evidence"]}
            check(set(ans["supporting_evidence_ids"]) <= refs, f"{e['id']} cites unknown evidence")
            cand = {c["type"] for c in ctx["candidates"]}
            check(ans["proposed_intention"] == "abstain" or ans["proposed_intention"] in cand,
                  f"{e['id']} intention not supplied in context")
            check(ans["proposed_intention"] in REAL_CANDIDATES or ans["proposed_intention"] == "abstain",
                  f"{e['id']} invented candidate type")
            check(ans["abstain"] == (ans["proposed_intention"] == "abstain"), f"{e['id']} abstain mismatch")
check(total == manifest["total_examples"], "total mismatch")
print(f"checked {total} examples, failures={len(fails)}")
for f in fails:
    print("FAIL", f)
sys.exit(1 if fails else 0)
