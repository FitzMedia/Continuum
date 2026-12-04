# Continuum

Continuum is a local, professional creation studio. One project moves between
connected workspaces:

| Studio | What it does |
| --- | --- |
| **3D Model** | Parametric primitives, solid booleans, holes, patterns, editable meshes, subdivision, deformers, NURBS curves and surfaces, STL/OBJ import and export |
| **Drawing (2D Studio)** | Layered raster and vector editing with masks, blend modes, filters, brushes, type, and PNG/JPEG/WebP/SVG export |
| **Sketch** | Constrained 2D sketches on a model face, turned into features |
| **Blueprint** | Front/back/side/top orthographic sheets with dimensions; SVG, DXF, and a reversible Blueprint package |
| **Object Scan** | Six-view capture to an editable visual-hull draft |
| **Image Forge** | Evidence-first multi-view reference to 3D reconstruction |
| **Continuum One** | Seed → Ripple → Proof → Make → Reality → Time loop for the Adaptive Mount |

Everything runs on this computer at `http://127.0.0.1:4319/continuum`. The
optional Sentra link is read-only counsel and is sealed by default.

## Desktop app (recommended)

Continuum is also a standalone desktop program with its own window — no web
browser and no Node.js install needed. The `desktop/` folder packages it with
Electron; GitHub Actions builds it on every push (workflow **Desktop app**):

- **Windows:** `Continuum-Setup-4.0.0.exe` (installer with desktop and Start-menu
  shortcuts) or `Continuum-Portable-4.0.0.exe` (runs without installing)
- **macOS:** `.dmg` · **Linux:** `.AppImage` / `.deb`

Projects are kept in `Documents/Continuum/data`. On first start the app offers
to copy projects from an existing `E:\CONTINUUM` (or C:/D:) install. To build
locally: `cd desktop && npm install && npm run dist`.

## Run it (script version)

Continuum is a standalone program for anyone; it needs nothing but
[Node.js](https://nodejs.org/) 20 or newer.

- **Windows:** double-click `Start Continuum.cmd`. For a desktop and Start-menu
  icon, double-click `Create Desktop Shortcut.cmd` once.
- **macOS:** double-click `Start Continuum.command` (the first time, right-click
  it and choose Open).
- **Linux:** run `./Start Continuum.command`; `./Create Linux Menu Entry.sh` adds
  it to the application menu and desktop.
- **Any platform:** `npm start`, then open <http://127.0.0.1:4319/continuum>.

`Start SENTRA Continuum.cmd` is the same program with the optional Sentra
link switched on, for setups that run Sentra.

Project data is stored in `CONTINUUM SYSTEM/data/` (ignored by git).

## Test it

```sh
npm install          # once: installs Playwright for the browser tests
npm test             # server, menu, engine, and browser UI tests
npm run test:unit    # fast tests only, no browser needed
npm run self-test    # the launcher's own startup check
```

The UI tests drive your installed Chrome or Edge. If neither is found, run
`npx playwright install chromium`, or point `CONTINUUM_BROWSER` at a Chromium
executable.

What the suites cover:

- `tests/server.test.js`: health, version, every page script served, asset
  allowlist (no path traversal), capability endpoints, loopback-only binding.
- `tests/menus.test.js`: the published menu map matches the runtime menus, and
  every implemented command has a real action and target.
- `tests/engines.test.js`: exact CSG volumes, watertight booleans, STL
  round-trip, mesh topology, Adaptive Mount geometry, and glTF conformance.
- `tests/adjustments.test.js`: Levels, Curves, Color Balance, Auto Tone/Color.
- `tests/sketch.test.js`: new entities and constraints, trim, extend, offset,
  mirror, polygon, slot, DXF, and sketch-to-solid extrusion.
- `tests/pdf.test.js`: PDF structure (exact xref offsets), text, monochrome.
- `tests/ui.test.js`: opens every studio, runs every implemented menu command
  and fails on any page error, and drives the new tools with real clicks.
- `CONTINUUM SYSTEM/continuum/tests/`: desktop regression and Sentra operator
  suites.

## Project layout

```text
CONTINUUM SYSTEM/
  launcher.js              Starts the runtime (and the optional Sentra tunnel)
  server.js                Loopback HTTP server, health, and routing
  continuum/
    release.js             Product version (single source of truth)
    index.js               API routes and the browser-asset allowlist
    ui.js                  The canvas page (HTML and base styles)
    creator-app.js         3D workspace controller (window.ContinuumCreatorAPI)
    *-studio.js            Studio front ends (drawing, sketch, scan, blueprint)
    csg-engine.js          Solid modeling (BSP booleans, import/export)
    geometry-core.js       Mesh, curve, and surface operations
    studio2d-tools.js      2D document model and image adjustment kernel
    sketch-kernel.js       Sketch entities and constraint solver
    sketch-ops.js          Trim, extend, offset, mirror, polygon, slot, DXF
    gltf-export.js         glTF 2.0 (GLB) writer
    svg-pdf.js             Vector PDF writer for drawings
    drawing-adjustments.js Drawing: Adjustments panel, Merge Visible, Flatten
    studio3d-commands.js   3D: display modes, world mirror, glTF, menu commands
    sketch-tools.js        Sketch: new tools, modify panel, undo/redo
    blueprint-annotate.js  Blueprint: dimensions, PDF/plot, zoom/pan
    studio-menu-system.js  Studio menu bars and shortcuts (runtime menu authority)
    continuum-polish.js    Final UI fixes layered over the studio styles
scripts/                   Menu sync, menu editing, capability report
docs/CAPABILITY-MAP.md     Studio-by-studio comparison with Adobe and Autodesk
tests/                     Automated tests
```

## Making changes

- **Version:** change `PRODUCT_VERSION` in `continuum/release.js` only. Engine
  and file-format versions (Image Forge pipelines, Blueprint packages, the
  Sentra protocol) are versioned separately on purpose.
- **Menus:** edit the profiles in `studio-menu-system.js`, then run
  `npm run sync:menus` to regenerate `professional-studio-menus.json`. A test
  fails if the two drift apart.
- **A new browser module:** add its file name to `BROWSER_ASSETS` in
  `continuum/index.js` and a `<script>` tag in `ui.js`.
- **A UI fix:** prefer a small, commented rule in `continuum-polish.js` over
  adding yet another override inside a studio's stylesheet.
- **A new studio tool:** the Drawing, Sketch, and Blueprint studios expose
  `extend(fn)` hooks (for example `ContinuumSketchStudio.extend`), and the 3D
  app exposes `window.ContinuumCreatorAPI`. Add tools in their own module, keep
  the math in a pure, unit-tested file, and point the menu item at a stable
  trigger (`[data-sketch-command="…"]` and similar) so it works in any state.
- **Coverage:** `npm run capabilities` prints implemented vs planned commands
  per studio (`-- --planned` lists what is left).

## Truth boundaries

Continuum keeps modeled, observed, and inferred information separate.
Blueprints are exact to the current geometry, but they only become
dimensionally real once a trusted measurement is supplied. Exterior images
cannot reveal hidden interiors, and digital checks are not physical
certification. No printer, machine, upload, or purchasing control is exposed.
See `READ ME FIRST.txt` for the full release history.
