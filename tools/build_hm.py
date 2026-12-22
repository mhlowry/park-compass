#!/usr/bin/env python3
"""Merge research/hm_<park>.json into hm.json, the Hidden Mickey checklist the app loads.

Usage: python3 tools/build_hm.py   (run from the repo root)

Each research file is a JSON array of
  {id, p, where, item (8-char catalog id prefix or null), zone, hint, spot, confidence, src}.
Entries are checked against data.js so a wrong `item` is dropped to null rather than
pointing at the wrong ride. Ids must be unique; duplicates keep the first.
"""
import json, re, sys, pathlib, datetime

root = pathlib.Path(__file__).resolve().parent.parent
cat_src = (root / 'data.js').read_text()
m = re.search(r'window\.CATALOG\s*=\s*(\[.*?\]);', cat_src, re.S)
catalog = json.loads(m.group(1)) if m else []
ids = {c['id'][:8]: c for c in catalog}

out, seen, problems = [], set(), []
for park in ['mk', 'ep', 'hs', 'ak']:
    f = root / 'research' / f'hm_{park}.json'
    if not f.exists():
        problems.append(f'{f.name}: missing')
        continue
    for h in json.loads(f.read_text()):
        if not isinstance(h, dict) or not h.get('id') or not h.get('where'):
            continue
        if h['id'] in seen:
            problems.append(f"duplicate id {h['id']}")
            continue
        item = h.get('item')
        if item and (item not in ids or ids[item]['p'] != park):
            problems.append(f"{h['id']}: item {item} is not a {park} catalog entry, set to null")
            item = None
        seen.add(h['id'])
        out.append({'id': h['id'][:60], 'p': park, 'where': str(h['where'])[:80], 'item': item,
                    'zone': h.get('zone'), 'hint': str(h.get('hint') or '')[:140], 'spot': str(h.get('spot') or '')[:240],
                    'confidence': h.get('confidence'), 'src': h.get('src')})

doc = {'updated': datetime.date.today().isoformat(),
       'about': 'Hidden Mickeys by park, compiled from fan guides and recent trip reports, written in our own words. Rebuild with tools/build_hm.py.',
       'list': out}
(root / 'hm.json').write_text(json.dumps(doc, ensure_ascii=False, indent=0))
by = {p: sum(1 for h in out if h['p'] == p) for p in ['mk', 'ep', 'hs', 'ak']}
print('hm.json:', len(out), by)
for p in problems:
    print('note:', p, file=sys.stderr)
