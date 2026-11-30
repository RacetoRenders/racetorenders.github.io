#!/usr/bin/env python3
"""Add offline support to kitchen/ on the website. Run from anywhere, after every copy of the kitchen artifact:

    python3 tools/kitchen-offline/apply.py

It is safe to run again. It
  1. copies vendor/ (three.js + Spark, self-hosted) to kitchen/vendor/ and points the page's import map at it,
  2. writes kitchen/sw.js with the list of files to keep offline and their hashes,
  3. adds the "Save for offline" button block (between <!-- r2r-offline --> markers) before </body>.
It exits with an error, changing nothing, if the page imports a module that vendor/ lacks (then run vendor_update.py).
"""
import hashlib, json, pathlib, re, shutil, sys

HERE = pathlib.Path(__file__).resolve().parent
KITCHEN = HERE.parent.parent / 'kitchen'
INDEX = KITCHEN / 'index.html'
VENDOR = HERE / 'vendor'
SKIP = re.compile(r'(^sw\.js$|\.map$|(^|/)\.|_nodraco)')     # the uncompressed model is only a fallback for a failed Draco decode
MAP = {'three': './vendor/three/build/three.module.js', 'three/addons/': './vendor/three/examples/jsm/',
       '@sparkjsdev/spark': './vendor/spark/spark.module.js'}

html = INDEX.read_text()
m = re.search(r'<script type="importmap">\s*(\{.*?\})\s*</script>', html, re.S)
if not m: sys.exit('import map not found in kitchen/index.html')
imports = json.loads(m.group(1))['imports']
unknown = set(imports) - set(MAP)
if unknown: sys.exit('import map has entries vendor/ does not cover: %s (run vendor_update.py)' % sorted(unknown))

# every module the page and xr.js import must exist in vendor/
IMPORT_RE = re.compile(r"""(?:import|export)\s*(?:[^'";]*?\sfrom\s*)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)""")
missing = []
for src in [INDEX] + sorted(KITCHEN.glob('*.js')):
    for a, b in IMPORT_RE.findall(src.read_text()):
        s = a or b
        if s.startswith('three/addons/') and not (VENDOR / 'three/examples/jsm' / s[13:]).exists(): missing.append(s)
if missing: sys.exit('vendor/ lacks %s (run vendor_update.py)' % sorted(set(missing)))

dst = KITCHEN / 'vendor'
if dst.exists(): shutil.rmtree(dst)
shutil.copytree(VENDOR, dst)

new_map = '<script type="importmap">\n{"imports":{\n' + ',\n'.join('  %s:%s' % (json.dumps(k), json.dumps(MAP[k])) for k in imports) + '\n}}\n</script>'
html = html[:m.start()] + new_map + html[m.end():]
block = (HERE / 'offline_ui.html').read_text().strip()
html = re.sub(r'\n?<!-- r2r-offline -->.*?<!-- r2r-offline -->\n?', '\n', html, flags=re.S)
i = html.rfind('</body>')
html = (html[:i] + block + '\n' + html[i:]) if i >= 0 else html + '\n' + block + '\n'
INDEX.write_text(html)

files, total = [], 0
for p in sorted(KITCHEN.rglob('*')):
    rel = p.relative_to(KITCHEN).as_posix()
    if p.is_file() and not SKIP.search(rel):
        b = p.read_bytes(); total += len(b); files.append([rel, hashlib.sha1(b).hexdigest()[:12]])
version = hashlib.sha1(json.dumps(files).encode()).hexdigest()[:10]
sw = (HERE / 'sw.template.js').read_text().replace('__VERSION__', version).replace('__TOTAL_MB__', str(round(total / 1e6))) \
    .replace('__FILES__', json.dumps(files, separators=(',', ':')))
(KITCHEN / 'sw.js').write_text(sw)
print('kitchen offline: %d files, %.1f MB, version %s' % (len(files), total / 1e6, version))
