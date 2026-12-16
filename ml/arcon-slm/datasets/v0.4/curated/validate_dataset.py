#!/usr/bin/env python3
"""Validate the Arcon v0.4 curated SFT seed dataset without modifying it."""
import json, re, sys
from pathlib import Path
from collections import Counter
from itertools import combinations
ROOT = Path(__file__).resolve().parent
SPLITS = ('train','validation','test')
errors=[]
ids=set(); groups={s:set() for s in SPLITS}; normalized={s:set() for s in SPLITS}; prompts={s:set() for s in SPLITS}
counts={}
for split in SPLITS:
    path=ROOT/f'{split}.jsonl'
    if not path.exists():
        errors.append(f'missing {path.name}'); continue
    rows=[]
    for n,line in enumerate(path.read_text(encoding='utf-8').splitlines(),1):
        if not line.strip():
            errors.append(f'{path.name}:{n}: blank line'); continue
        try: r=json.loads(line)
        except Exception as e:
            errors.append(f'{path.name}:{n}: invalid JSON: {e}'); continue
        if not isinstance(r,dict): errors.append(f'{path.name}:{n}: record is not object'); continue
        for key in ('id','messages','metadata'):
            if key not in r: errors.append(f'{path.name}:{n}: missing {key}')
        rid=r.get('id')
        if rid in ids: errors.append(f'{path.name}:{n}: duplicate id {rid}')
        ids.add(rid)
        msgs=r.get('messages') or []
        if not isinstance(msgs,list) or len(msgs)<2:
            errors.append(f'{path.name}:{n}: need at least 2 messages'); continue
        roles=[]
        for m in msgs:
            if not isinstance(m,dict) or m.get('role') not in ('user','assistant') or not isinstance(m.get('content'),str) or not m['content'].strip():
                errors.append(f'{path.name}:{n}: invalid message'); break
            roles.append(m['role'])
        if roles and (roles[0]!='user' or roles[-1]!='assistant'):
            errors.append(f'{path.name}:{n}: conversation must start user/end assistant')
        if roles.count('assistant') < 1: errors.append(f'{path.name}:{n}: missing assistant target')
        md=r.get('metadata') or {}
        for key in ('category','objective','split_group','source_type','source_refs','review_status'):
            if not md.get(key): errors.append(f'{path.name}:{n}: missing metadata.{key}')
        if md.get('source_type')!='original_curated_example': errors.append(f'{path.name}:{n}: unexpected source_type')
        if md.get('contains_private_conversation_data') is not False: errors.append(f'{path.name}:{n}: privacy flag must be false')
        if md.get('third_party_text_included') is not False: errors.append(f'{path.name}:{n}: third-party text flag must be false')
        group=md.get('split_group')
        if group in groups[split]: errors.append(f'{path.name}:{n}: duplicate split_group {group}')
        groups[split].add(group)
        text=' '.join(m['content'].strip().lower() for m in msgs)
        text=re.sub(r'\s+',' ',text)
        if text in normalized[split]: errors.append(f'{path.name}:{n}: duplicate normalized conversation')
        normalized[split].add(text)
        prompt=' '.join(m['content'].strip().lower() for m in msgs if m['role']=='user')
        prompt=re.sub(r'\s+',' ',prompt)
        prompts[split].add(prompt)
        rows.append(r)
    counts[split]={'rows':len(rows),'categories':dict(Counter(r.get('metadata',{}).get('category','unknown') for r in rows))}
for a,b in combinations(SPLITS,2):
    overlap=groups[a]&groups[b]
    if overlap: errors.append(f'split group leakage {a}/{b}: {sorted(overlap)}')
    prompt_overlap=prompts[a]&prompts[b]
    if prompt_overlap: errors.append(f'exact prompt leakage {a}/{b}: {sorted(prompt_overlap)}')
manifest=json.loads((ROOT/'manifest.json').read_text(encoding='utf-8'))
for split in SPLITS:
    expected=manifest.get('counts',{}).get(split)
    got=counts.get(split,{}).get('rows')
    if expected!=got: errors.append(f'manifest count mismatch for {split}: expected {expected}, got {got}')
print(json.dumps({'status':'FAIL' if errors else 'PASS','counts':counts,'errors':errors},indent=2))
sys.exit(1 if errors else 0)
