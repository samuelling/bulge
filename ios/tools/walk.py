#!/usr/bin/env python3
"""walk.py <Bulge.app> <tour.json> <out folder> <simulator name> [<name to fall back on> ...]
Boots a simulator, installs the app, and takes it through the steps of a tour (see tour.mjs and Bulge/SelfCheck.swift), one picture per step."""
import json, os, pathlib, shutil, subprocess as sp, sys, time
app, tour, out, *names = sys.argv[1:]; ID = 'com.samuelling.bulge'; out = pathlib.Path(out); out.mkdir(parents=True, exist_ok=True)
sim = lambda *a, **k: sp.run(['xcrun', 'simctl', *a], capture_output=True, text=True, **k)
have = [(r, d) for r, l in json.loads(sim('list', 'devices', 'available', '-j').stdout)['devices'].items() if 'iOS' in r for d in l]
pick = next(((r, d) for n in names for r, d in sorted(have, key=lambda x: x[0], reverse=True) if d['name'] == n or d['name'].startswith(n + ' (')), None)
if not pick: sys.exit('none of these simulators: ' + ', '.join(names) + '\nthere are: ' + ', '.join(sorted({d['name'] for _, d in have})))
run, dev = pick; U = dev['udid']; print(dev['name'], run.split('.')[-1], flush=True)
sim('boot', U); sim('bootstatus', U, '-b', timeout=600); sim('ui', U, 'appearance', 'dark')
r = sim('install', U, app); print('install', r.returncode, r.stderr[:300])
docs = pathlib.Path(sim('get_app_container', U, ID, 'data').stdout.strip()) / 'Documents'; docs.mkdir(exist_ok=True)
for f in docs.iterdir(): (shutil.rmtree if f.is_dir() else os.remove)(f)
steps = json.load(open(tour)); shutil.copy(tour, docs / 'tour.json')
scan = pathlib.Path(app) / 'Web/demo/mrhead.nii.gz'
if scan.exists(): shutil.copy(scan, docs / 'scan.nii.gz')
r = sim('launch', U, ID, '-BulgeTour', 'YES'); print('launch', r.stdout.strip(), r.stderr[:300], flush=True)
done, bad, last, t0 = [], 0, None, time.time()
while time.time() - t0 < 2400:
    try: at = json.loads((docs / 'at.json').read_text())
    except Exception: at = None
    if at is None or at.get('n') == last:
        if time.time() - t0 > (420 if last is None else 1500): print('::error::nothing more after', last); bad += 1; sim('io', U, 'screenshot', str(out / 'stuck.png')); break
        time.sleep(0.25); continue
    if at['n'] == -1: break
    last = at['n']; name = f"{last:02d}-{at['name']}"; sim('io', U, 'screenshot', '--type=png', str(out / f'{name}.png')); (docs / f'go-{last}').write_text('')
    wrong = str(at['came']).startswith('FAILED') or any(l.startswith(('uncaught', 'promise', 'error')) for l in at['log']); bad += wrong; done.append(at)
    print(('BAD ' if wrong else 'ok  ') + name, f"{at['secs']:.1f} s", str(at['came'])[:420], *(['\n       ' + l[:300] for l in at['log'][:4]]), flush=True); t0 = time.time()
json.dump(done, open(out / 'steps.json', 'w'), indent=1); print(len(done), 'of', len(steps), 'steps, bad:', bad)
sim('shutdown', U); sys.exit(1 if bad or len(done) < len(steps) else 0)
