# Brico rollator website

Interactive documentation for the rollator: the whole assembly, each subassembly, and each part with
dimensions, material, description, and STEP / Fusion downloads. Visitors can recolour the tubes and the
3D-printed parts; fasteners and off-the-shelf parts keep their Fusion colours.

## Run it

```
npm install
npm run dev        # local preview at http://localhost:5173
npm run build      # static site in dist/, upload that folder to any static host
```

`dist/` is plain static files with relative paths, so it works on GitHub Pages, Netlify, Vercel or a
university web folder without configuration.

## Where things are

| File | What it holds |
| --- | --- |
| `src/content.js` | All text: part names, materials, descriptions, colour groups, colour swatches. Also `mechanism`: which parts fold with the rear frame, caster swivel axes, and the handle-height travel. |
| `public/models/` | Exported from Fusion: `manifest.json`, one `.stl` per part (for the viewer), `.step` and `.f3d` per part, per subassembly, and `full-assembly`. |
| `tools/export_from_fusion.py` | Re-exports everything in `public/models/` from the open Fusion design. |
| `src/viewer.js` | three.js viewer (orbit, picking, fold-bracket rotation, dimension box). |
| `src/main.js` | Pages and navigation (`#/`, `#/sub/<key>`, `#/part/<key>`). |

## After changing the CAD

Open the assembly in Fusion, run `tools/export_from_fusion.py` (Utilities > Scripts and Add-Ins), then
refresh the site. Text in `src/content.js` isn't touched by the export. A new part shows up with its
Fusion name until you add an entry for it in `content.js` (keys are the Fusion component name,
lower-cased with dashes; see `manifest.json`).

## Colour groups

`group` in `content.js` decides which picker controls a part: `tubes`, `printed`, or `fixed`.
