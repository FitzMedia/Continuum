"use strict";
// Browser smoke tests. Requires Playwright (`npm install`) and a Chromium-family
// browser: the system Chrome or Edge is used when present, otherwise run
// `npx playwright install chromium`. Skips cleanly when Playwright is missing.
const test = require("node:test");
const assert = require("node:assert/strict");
const { startServer, loadPlaywright, launchBrowser } = require("./helpers");
const { readEmbeddedProfiles, listCommands } = require("../scripts/menu-profiles");

const playwright = loadPlaywright();
const VIEWPORT = { width: 1600, height: 1000 };
const OPEN_STUDIO = {
  "main-3d": ["model"],
  drawing: ["draw"],
  sketch: ["model", "#toolSketch"],
  blueprint: ["model", "#toolBlueprint"],
  scan: ["model", "#toolScan"],
  "image-forge": ["model", "#toolImage3D"]
};

test("Continuum UI", { skip: !playwright && "Playwright is not installed (run npm install)" }, async t => {
  const server = await startServer();
  const browser = await launchBrowser(playwright);
  t.after(async () => { await browser.close(); await server.stop(); });

  async function openPage() {
    const context = await browser.newContext({ viewport: VIEWPORT, acceptDownloads: true });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(`exception: ${error.message}`));
    page.on("console", message => { if (message.type() === "error") errors.push(`console: ${message.text()}`); });
    page.on("filechooser", () => {});
    await page.addInitScript(() => { window.open = () => null; window.confirm = () => true; window.alert = () => {}; window.prompt = () => null; });
    await page.goto(`${server.baseUrl}/continuum`, { waitUntil: "networkidle" });
    await page.waitForTimeout(800);
    return { page, context, errors };
  }

  async function openStudio(page, profile) {
    for (const step of OPEN_STUDIO[profile]) {
      if (step === "model") await page.locator('strong:text-is("Model")').first().click();
      else if (step === "draw") await page.locator('strong:text-is("Draw")').first().click();
      else await page.click(step);
      await page.waitForTimeout(700);
    }
  }

  await t.test("home loads without errors and shows the surface icons", async () => {
    const { page, context, errors } = await openPage();
    const iconSize = await page.$eval(".homeChoiceIcon", node => parseFloat(getComputedStyle(node).fontSize));
    assert.ok(iconSize >= 14, `surface icon glyph is ${iconSize}px`);
    assert.deepEqual(errors, []);
    await context.close();
  });

  const commands = listCommands(readEmbeddedProfiles());
  for (const profile of Object.keys(OPEN_STUDIO)) {
    await t.test(`${profile}: every implemented menu command runs without errors`, async () => {
      const { page, context, errors } = await openPage();
      await openStudio(page, profile);
      const seen = new Set(), missing = [];
      for (const { path, item } of commands.filter(entry => entry.profile === profile && entry.item.status === "implemented")) {
        const { type, selector } = item.action;
        if (!selector || seen.has(selector)) continue;
        seen.add(selector);
        const before = errors.length;
        const found = await page.evaluate(([css, kind]) => {
          const target = document.querySelector(css);
          if (!target) return false;
          if (kind === "click" && !target.disabled) target.click();
          if (kind === "focus") target.focus?.();
          return true;
        }, [selector, type]);
        if (!found) missing.push(`${path} → ${selector}`);
        await page.waitForTimeout(120);
        await page.keyboard.press("Escape");
        for (const error of errors.slice(before)) errors[errors.indexOf(error)] = `${path}: ${error}`;
      }
      assert.deepEqual(missing, [], "menu targets missing from the page");
      assert.deepEqual(errors, [], "errors while running menu commands");
      await context.close();
    });
  }

  await t.test("Image Forge opens fully on-screen with every footer action visible", async () => {
    const { page, context, errors } = await openPage();
    await openStudio(page, "image-forge");
    await page.waitForTimeout(500);
    const rect = await page.$eval("#imageForgePanel", node => node.getBoundingClientRect().toJSON());
    assert.ok(rect.top >= 0 && rect.bottom <= VIEWPORT.height, `forge window spans ${rect.top}..${rect.bottom}`);
    const clipped = await page.$$eval(".imageForgeFooter button", (buttons) => {
      const footer = buttons[0]?.closest(".imageForgeFooter")?.getBoundingClientRect();
      return buttons.filter(b => b.offsetParent !== null).filter(b => { const r = b.getBoundingClientRect(); return r.bottom > footer.bottom + 1 || r.top < footer.top - 1; }).map(b => b.textContent.trim());
    });
    assert.deepEqual(clipped, [], "footer actions clipped");
    assert.deepEqual(errors, []);
    await context.close();
  });

  // Paint a 16x16 test card into the active Drawing layer and return its pixels.
  async function drawingWithTestCard(page) {
    await openStudio(page, "drawing");
    return page.evaluate(() => {
      const studio = window.ContinuumDrawingStudio.instance;
      const canvas = document.createElement("canvas"); canvas.width = 16; canvas.height = 16;
      const context = canvas.getContext("2d");
      for (let i = 0; i < 256; i += 1) { context.fillStyle = `rgb(${i},${(i * 7) % 256},${255 - i})`; context.fillRect(i % 16, Math.floor(i / 16), 1, 1); }
      const href = canvas.toDataURL();
      studio.record();
      studio.document.width = 16; studio.document.height = 16;
      const layer = studio.activeLayer();
      studio.document.elements = [{ id: "card", layerId: layer.id, type: "image", x1: 0, y1: 0, x2: 16, y2: 16, href, sourceDataUrl: href, opacity: 1, rotation: 0, flipX: false, flipY: false }];
      studio.renderAll();
      return true;
    });
  }

  await t.test("Drawing adjustments render live exactly as the kernel computes", async () => {
    const { page, context, errors } = await openPage();
    await drawingWithTestCard(page);
    const worst = await page.evaluate(async () => {
      const studio = window.ContinuumDrawingStudio.instance, A = window.ContinuumStudio2D.Adjustments, layer = studio.activeLayer();
      const render = async () => {
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16">${studio.documentSvg(false)}</svg>`;
        const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
        const image = await studio.loadImageElement(url);
        const canvas = document.createElement("canvas"); canvas.width = 16; canvas.height = 16;
        const ctx = canvas.getContext("2d"); ctx.drawImage(image, 0, 0); URL.revokeObjectURL(url);
        return ctx.getImageData(0, 0, 16, 16).data;
      };
      const source = await render();
      const cases = [
        { levels: { enabled: true, master: { inBlack: 30, inWhite: 220, gamma: 1.4, outBlack: 10, outWhite: 240 } } },
        { curves: { enabled: true, points: [[0, 0], [64, 40], [192, 220], [255, 255]] } },
        { colorBalance: { enabled: true, cyanRed: 60, magentaGreen: -40, yellowBlue: 20 } },
        { blackWhite: { enabled: true } }, { invert: { enabled: true } },
        { posterize: { enabled: true, levels: 4 } }, { threshold: { enabled: true, level: 100 } },
        { levels: { enabled: true, master: { inBlack: 20, inWhite: 235, gamma: 0.8 } }, curves: { enabled: true, points: [[0, 0], [128, 150], [255, 255]] }, invert: { enabled: true } }
      ];
      let worst = 0;
      for (const adjustments of cases) {
        layer.adjustments = A.normalizeAdjustments(adjustments);
        const got = await render(), want = A.applyAdjustmentsToPixels(source, adjustments);
        for (let i = 0; i < got.length; i += 4) for (let c = 0; c < 3; c += 1) worst = Math.max(worst, Math.abs(got[i + c] - want[i + c]));
      }
      return worst;
    });
    assert.ok(worst <= 2, `SVG render differs from the kernel by up to ${worst}/255`);
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test("Drawing shortcuts open adjustments; Flatten Image bakes and undo restores", async () => {
    const { page, context, errors } = await openPage();
    await drawingWithTestCard(page);
    await page.evaluate(() => { const s = window.ContinuumDrawingStudio.instance; s.addLayer("Top"); s.renderAll(); });
    await page.keyboard.press("Control+i");
    await page.keyboard.press("Control+m");
    const enabled = await page.evaluate(() => { const a = window.ContinuumDrawingStudio.instance.activeLayer().adjustments; return [a.invert.enabled, a.curves.enabled]; });
    assert.deepEqual(enabled, [true, true], "Ctrl+I and Ctrl+M enable Invert and Curves");
    const layersBefore = await page.evaluate(() => window.ContinuumDrawingStudio.instance.document.layers.length);
    assert.ok(layersBefore >= 2);
    await page.click("#drawingFlattenImage");
    await page.waitForFunction(() => window.ContinuumDrawingStudio.instance.document.layers.length === 1);
    const flat = await page.evaluate(() => { const d = window.ContinuumDrawingStudio.instance.document; return { layers: d.layers.length, elements: d.elements.length, type: d.elements[0]?.type }; });
    assert.deepEqual(flat, { layers: 1, elements: 1, type: "image" });
    await page.keyboard.press("Control+z");
    const restored = await page.evaluate(() => window.ContinuumDrawingStudio.instance.document.layers.length);
    assert.equal(restored, layersBefore, "undo restores every layer");
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test("3D: display modes, world mirror, booleans, and glTF export from the menus", async () => {
    const { page, context, errors } = await openPage();
    await openStudio(page, "main-3d");
    const ids = await page.evaluate(() => {
      const api = window.ContinuumCreatorAPI;
      const a = api.addPrimitive("box", { position: [10, 10, 0], dimensions: [20, 20, 20] });
      const b = api.addPrimitive("box", { position: [20, 10, 0], dimensions: [20, 20, 20] });
      return [a.id, b.id];
    });
    const runMenu = label => page.evaluate(text => {
      const button = [...document.querySelectorAll(".continuumStudioMenuBar.main .csm-item")].find(node => node.firstElementChild?.textContent === text);
      if (!button) throw new Error(`menu item ${text} not found`);
      button.click();
    }, label);

    for (const [key, mode] of [["4", "wireframe"], ["6", "shaded-wireframe"], ["5", "shaded"]]) {
      await page.keyboard.press(key);
      assert.equal(await page.evaluate(() => window.ContinuumCreatorAPI.viewport().displayMode), mode, `key ${key}`);
    }
    await runMenu("Wireframe");
    assert.equal(await page.evaluate(() => window.ContinuumCreatorAPI.viewport().displayMode), "wireframe");

    await page.evaluate(id => window.ContinuumCreatorAPI.selectIds([id]), ids[0]);
    await runMenu("Mirror Across World X");
    assert.equal(await page.evaluate(id => window.ContinuumCreatorAPI.objectById(id).position[0], ids[0]), -10);

    await page.evaluate(([a, b]) => { const api = window.ContinuumCreatorAPI; api.replaceObject(a, { ...api.objectById(a), position: [10, 10, 0] }); api.selectIds([a, b]); }, ids);
    const before = await page.evaluate(() => window.ContinuumCreatorAPI.scene().length);
    await runMenu("Boolean Union");
    await page.waitForTimeout(300);
    const after = await page.evaluate(() => window.ContinuumCreatorAPI.scene().filter(o => o.visible !== false).length);
    assert.ok(after < before, `union combined the selection (${before} → ${after} visible)`);

    const download = page.waitForEvent("download");
    await runMenu("Export glTF (GLB)");
    const file = await download;
    assert.match(file.suggestedFilename(), /\.glb$/);
    const bytes = await require("fs").promises.readFile(await file.path());
    const parsed = require("../CONTINUUM SYSTEM/continuum/gltf-export.js").parseGlb(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    assert.ok(parsed.json.meshes.length >= 1);
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test("Drawing zoom controls do not overlap", async () => {
    const { page, context } = await openPage();
    await openStudio(page, "drawing");
    const overflowing = await page.$$eval(".drawingZoom button", buttons => buttons.filter(b => b.scrollWidth > b.clientWidth + 1).map(b => b.textContent.trim()));
    assert.deepEqual(overflowing, []);
    await context.close();
  });
});
