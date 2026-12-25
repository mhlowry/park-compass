#!/usr/bin/env python3
"""Build viewing.json, the fireworks and parade viewing spots the app loads,
from research/viewing.json.

Usage: python3 tools/build_viewing.py   (run from the repo root)

research/viewing.json is a JSON array of
  {show (8-char catalog id prefix), p, n, running, length, route?, tips, src,
   spots: [{name, where, view, claim, claim_light, near (8-char prefix), exit}]}
claim / claim_light are minutes before showtime to arrive on a busy / quiet
night. Shows and spots that don't match data.js are dropped with a note.
"""
import json, re, sys, pathlib, datetime

root = pathlib.Path(__file__).resolve().parent.parent
m = re.search(r'window\.CATALOG\s*=\s*(\[.*?\]);', (root / 'data.js').read_text(), re.S)
ids = {c['id'][:8]: c for c in (json.loads(m.group(1)) if m else [])}
num = lambda v, d=0: max(0, min(240, int(v))) if isinstance(v, (int, float)) else d

out, problems = [], []
for s in json.loads((root / 'research' / 'viewing.json').read_text()):
    show = s.get('show')
    if show not in ids or ids[show]['p'] != s.get('p'):
        problems.append(f"{s.get('n')}: show {show} is not a {s.get('p')} catalog entry, dropped")
        continue
    if s.get('running') is False:
        continue
    spots = []
    for x in s.get('spots') or []:
        near = x.get('near')
        if near not in ids or ids[near]['p'] != s['p']:
            problems.append(f"{s['n']} / {x.get('name')}: near {near} not in this park, using the show itself")
            near = show
        spots.append({'name': str(x.get('name', ''))[:40], 'where': str(x.get('where', ''))[:200],
                      'view': str(x.get('view', ''))[:200], 'claim': num(x.get('claim')),
                      'light': num(x.get('claim_light'), num(x.get('claim'))), 'near': near,
                      'exit': str(x.get('exit') or '')[:140]})
    if spots:
        out.append({'show': show, 'p': s['p'], 'n': s.get('n') or ids[show]['n'], 'len': num(s.get('length'), 15),
                    'route': str(s.get('route') or '')[:240], 'tips': str(s.get('tips') or '')[:240],
                    'src': s.get('src') or [], 'spots': spots})

doc = {'updated': datetime.date.today().isoformat(),
       'about': 'Where to watch nighttime spectaculars and parades, and how early to arrive, compiled from fan guides and written in our own words. Claim times are typical guidance. Rebuild with tools/build_viewing.py.',
       'list': out}
(root / 'viewing.json').write_text(json.dumps(doc, ensure_ascii=False, indent=0))
print('viewing.json:', len(out), 'shows,', sum(len(s['spots']) for s in out), 'spots')
for p in problems:
    print('note:', p, file=sys.stderr)
