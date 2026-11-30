#!/usr/bin/env python3
"""Refresh tools/kitchen-offline/vendor/ from npm packages (run only when the kitchen's three or Spark version changes).

Usage: python3 vendor_update.py <node_modules dir>
It copies three's build files, every examples/jsm addon the kitchen imports (and what those import, recursively),
and Spark's module build. Entry points are read from kitchen/index.html and kitchen/xr.js.
"""
import os, re, shutil, sys, pathlib

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parent.parent
NM = pathlib.Path(sys.argv[1]).resolve()
OUT = HERE / 'vendor'
IMPORT_RE = re.compile(r"""(?:import|export)\s*(?:[^'";]*?\sfrom\s*)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)""")

def specs(text):
    return [a or b for a, b in IMPORT_RE.findall(text)]

def resolve(spec, base):
    if spec == 'three': return NM / 'three/build/three.module.js'
    if spec.startswith('three/addons/'): return NM / 'three/examples/jsm' / spec[len('three/addons/'):]
    if spec == '@sparkjsdev/spark': return NM / '@sparkjsdev/spark/dist/spark.module.js'
    if spec.startswith('.'): return (base.parent / spec).resolve()
    return None

if OUT.exists(): shutil.rmtree(OUT)
seen, todo = set(), []
for entry in ('kitchen/index.html', 'kitchen/xr.js'):
    for s in specs((REPO / entry).read_text()):
        p = resolve(s, REPO / entry)
        if p and NM in p.parents: todo.append(p)
while todo:
    p = todo.pop()
    if p in seen: continue
    seen.add(p)
    for s in specs(p.read_text()):
        q = resolve(s, p)
        if q and NM in q.parents: todo.append(q)
for p in sorted(seen):
    rel = p.relative_to(NM)
    rel = pathlib.Path('spark') / rel.name if rel.parts[0] == '@sparkjsdev' else rel
    dst = OUT / rel
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(p, dst)
for lic in ('three/LICENSE', '@sparkjsdev/spark/LICENSE'):
    if (NM / lic).exists():
        d = OUT / ('spark/LICENSE' if 'spark' in lic else 'three/LICENSE'); d.parent.mkdir(parents=True, exist_ok=True); shutil.copy2(NM / lic, d)
hands = NM / '@webxr-input-profiles/assets/dist/profiles/generic-hand'   # npm i @webxr-input-profiles/assets@1.0
if hands.exists():
    (OUT / 'hands').mkdir(parents=True, exist_ok=True)
    for f in ('left.glb', 'right.glb'): shutil.copy2(hands / f, OUT / 'hands' / f)
else: print('WARNING: @webxr-input-profiles/assets not installed; the hand meshes will not work offline')
print(len(seen), 'files ->', OUT)
