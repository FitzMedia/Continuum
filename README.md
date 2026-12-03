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

## Run it

Requires [Node.js](https://nodejs.org/) 20 or newer.

- **Windows:** double-click `Start SENTRA Continuum.cmd`.
- **Any platform:** `npm start`, then open <http://127.0.0.1:4319/continuum>.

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
- `tests/engines.test.js`: exact CSG volumes, watertight boolean results, STL
  round-trip, mesh topology, sketch math, and Adaptive Mount geometry.
- `tests/ui.test.js`: opens every studio, runs every implemented menu command
  and fails on any page error, and checks key layouts.

## Project layout

```text
CONTINUUM SYSTEM/
  launcher.js            Starts the runtime (and the optional Sentra tunnel)
  server.js              Loopback HTTP server, health, and routing
  continuum/
    release.js           Product version (single source of truth)
    index.js             API routes and the browser-asset allowlist
    ui.js                The canvas page (HTML and base styles)
    *-studio.js          Studio front ends (drawing, sketch, scan, blueprint)
    creator-app.js       3D workspace controller
    csg-engine.js        Solid modeling (BSP booleans, import/export)
    geometry-core.js     Mesh, curve, and surface operations
    studio3d-tools.js    Mesh deformers and topology tools
    studio-menu-system.js  Studio menu bars (runtime menu authority)
    continuum-polish.js  Final UI fixes layered over the studio styles
scripts/                 Maintenance scripts (menu sync, capability report)
tests/                   Automated tests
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

## Truth boundaries

Continuum keeps modeled, observed, and inferred information separate.
Blueprints are exact to the current geometry, but they only become
dimensionally real once a trusted measurement is supplied. Exterior images
cannot reveal hidden interiors, and digital checks are not physical
certification. No printer, machine, upload, or purchasing control is exposed.
See `READ ME FIRST.txt` for the full release history.
