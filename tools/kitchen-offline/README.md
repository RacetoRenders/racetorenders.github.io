# Kitchen offline mode

Adds a **Save for offline** button to `kitchen/`. One press on wifi stores the whole walkthrough (model, lightmaps,
both splats, 360s, farmhouse sink, three.js, Spark and the VR hand meshes) on the device, about 43 MB. After that the page loads and runs
with no connection, including after a reload. The button then reads **Ready offline ✓**; when the site changes it
reads **Update for offline** and only the changed files download again.

The kitchen files are copied here from the claude.ai artifact, which replaces `kitchen/index.html`. So this is a layer:

    python3 tools/kitchen-offline/apply.py      # after every copy of the kitchen files

- `apply.py`: copies `vendor/` to `kitchen/vendor/`, points the import map at it, writes `kitchen/sw.js` (file list +
  hashes), and adds the button block between `<!-- r2r-offline -->` markers. Re-running is safe. It stops with an
  error if the page imports a three.js addon that `vendor/` lacks.
- `vendor_update.py <node_modules>`: refresh `vendor/` after `npm i three@X @sparkjsdev/spark@Y @webxr-input-profiles/assets@1.0` when the kitchen
  changes versions or adds an addon.
- `sw.template.js`, `offline_ui.html`: the service worker and the button.

The service worker only works on the real site (or localhost), not inside the claude.ai frame.
