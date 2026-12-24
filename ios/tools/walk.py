#!/usr/bin/env python3
"""walk.py <Bulge.app> <tour.json> <out folder> <simulator name> [<name to fall back on> ...]   (a name can be followed by @18 for that iOS)
Boots a simulator, installs the app, and takes it through the steps of a tour (see tour.mjs and Bulge/SelfCheck.swift), one picture per step.
Afterwards it stops the page's process the way iOS does when memory runs out, and opens a file from outside."""
import json, os, pathlib, shutil, subprocess as sp, sys, time
app, tour, out, *names = sys.argv[1:]; ID = 'com.samuelling.bulge'; out = pathlib.Path(out); out.mkdir(parents=True, exist_ok=True); full = '--after' in names; names = [n for n in names if n != '--after']
sim = lambda *a, **k: sp.run(['xcrun', 'simctl', *a], capture_output=True, text=True, **k)
have = [(r, d) for r, l in json.loads(sim('list', 'devices', 'available', '-j').stdout)['devices'].items() if 'iOS' in r for d in l]
def find(n):
    n, _, ios = n.partition('@'); return next(((r, d) for r, d in sorted(have, key=lambda x: [int(q) for q in x[0].split('iOS-')[1].split('-')], reverse=True) if (d['name'] == n or d['name'].startswith(n + ' (')) and ('iOS-' + ios) in r), None)
pick = next((p for p in map(find, names) if p), None)
if not pick: sys.exit('none of these simulators: ' + ', '.join(names) + '\nthere are: ' + ', '.join(sorted({d['name'] + ' ' + r.split('.')[-1] for r, d in have})))
run, dev = pick; U = dev['udid']; print(dev['name'], run.split('.')[-1], flush=True); pad = 'iPad' in dev['name']
sim('boot', U); sim('bootstatus', U, '-b', timeout=900); sim('ui', U, 'appearance', 'dark')
r = sim('install', U, app); print('install', r.returncode, r.stderr[:300])
docs = pathlib.Path(sim('get_app_container', U, ID, 'data').stdout.strip()) / 'Documents'; docs.mkdir(exist_ok=True)
for f in docs.iterdir(): (shutil.rmtree if f.is_dir() else os.remove)(f)
steps = json.load(open(tour)); shutil.copy(tour, docs / 'tour.json')
scan = pathlib.Path(app) / 'Web/demo/mrhead.nii.gz'
if scan.exists(): shutil.copy(scan, docs / 'scan.nii.gz')
def shot(name): t = time.time(); r = sim('io', U, 'screenshot', '--type=png', str(out / f'{name}.png')); return time.time() - t if r.returncode == 0 else print('no picture:', r.stderr[:200]) or 0
def turn(way):   # an iPad cannot be turned from inside the app; the Simulator's own menu can (Rotate Right / Left)
    sp.run(['open', '-a', 'Simulator', '--args', '-CurrentDeviceUDID', U]); time.sleep(6)
    r = sp.run(['osascript', '-e', 'tell application "Simulator" to activate', '-e', 'delay 1', '-e', f'tell application "System Events" to key code {124 if way == "side" else 123} using command down'], capture_output=True, text=True, timeout=60); print('turn', way, r.returncode, r.stderr.strip()[:200], flush=True)
r = sim('launch', U, ID, '-BulgeTour', 'YES'); print('launch', r.stdout.strip(), r.stderr[:300], flush=True)
done, bad, last, t0 = [], 0, None, time.time()
while time.time() - t0 < 2400:
    try: at = json.loads((docs / 'at.json').read_text())
    except Exception: at = None
    if at is None or at.get('n') == last:
        if time.time() - t0 > (420 if last is None else 1500): print('::error::nothing more after', last); bad += 1; shot('stuck'); break
        time.sleep(0.25); continue
    if at['n'] == -1: break
    last = at['n']; name = f"{last:02d}-{at['name']}"; took = shot(name); nxt = steps[last + 1] if last + 1 < len(steps) else {}
    if pad and nxt.get('turn'):
        try: turn(nxt['turn'])
        except Exception as e: print('could not turn it:', e)
    (docs / f'go-{last}').write_text('')
    log = [l for l in at['log'] if not l.startswith(('error: INFO:', 'error: W0', 'error: I0', 'warn: W0')) and 'ResizeObserver loop' not in l]     # (the face tracker reports for duty as an error, and turning the phone is no fault)
    wrong = str(at['came']).startswith('FAILED') or any(l.startswith(('uncaught', 'promise', 'error')) for l in log); bad += wrong; done.append(at)
    print(('BAD ' if wrong else 'ok  ') + name, f"{at['secs']:.1f} s, calm after {at.get('calm', 0):.1f}, picture {took:.1f}", str(at['came'])[:420], *(['\n       ' + l[:300] for l in log[:4]]), flush=True); t0 = time.time()
json.dump(done, open(out / 'steps.json', 'w'), indent=1); print(len(done), 'of', len(steps), 'steps, bad:', bad)
if full:
    (docs / 'at.json').unlink(missing_ok=True); r = sp.run('ps -Ao pid,rss,command | grep WebKit.WebContent | grep -v grep', shell=True, capture_output=True, text=True); print('page process:', r.stdout.strip()[:300])
    pids = [l.split()[0] for l in r.stdout.splitlines() if l.strip()]; sp.run(['kill', '-9', *pids]) if pids else None; time.sleep(25); shot('90-after-a-stop')
    f = next((pathlib.Path(app) / 'Web/demo').glob('mrhead*.bulge'), None); inbox = docs / 'from outside.bulge'
    if f: shutil.copy(f, inbox); r = sim('openurl', U, 'file://' + str(inbox).replace(' ', '%20')); print('open from outside:', r.returncode, r.stderr.strip()[:200]); time.sleep(20); shot('91-opened-from-outside')
    r = sim('spawn', U, 'log', 'show', '--last', '4m', '--style', 'compact', '--predicate', 'process == "Bulge" AND messageType >= 16'); print('\n'.join(r.stdout.splitlines()[-25:])[:4000])
sim('shutdown', U); sys.exit(1 if bad or len(done) < len(steps) else 0)
