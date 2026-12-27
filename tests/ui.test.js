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
  blueprint: ["blueprint"],
  scan: ["scan"],
  "image-forge": ["forge"]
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
      if (step.startsWith("#")) await page.click(step);
      else await page.click(`[data-studio-tab="${step}"]`);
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

  await t.test("sketch on an empty plane, drag to extrude, cut through, save 3MF", async () => {
    const { page, context, errors } = await openPage();
    await page.click("[data-sketch-start]");
    await page.click("#sketchPlaneGround");
    await page.waitForTimeout(400);
    const canvas = await page.locator("#studioCanvas").boundingBox();
    const at = (x, y) => page.mouse.click(canvas.x + canvas.width / 2 + x, canvas.y + canvas.height / 2 + y);
    await page.click('[data-studio-tool="rectangle"]'); await at(-150, -100); await at(150, 100);
    await page.click('[data-studio-tool="circle"]'); await at(0, 0); await at(50, 0);
    await page.fill("#studioDraft", "8");
    await page.waitForTimeout(300);
    assert.equal(await page.locator('#studioOperation option[value="cut"]').isDisabled(), true, "nothing to cut yet");
    const preview = await page.locator("#studioPreview").boundingBox();
    const handle = await page.evaluate(() => window.ContinuumSketchStudio.instance.extrudePreview.handle());
    await page.mouse.move(preview.x + handle[0], preview.y + handle[1]); await page.mouse.down();
    await page.mouse.move(preview.x + handle[0], preview.y + handle[1] - 30, { steps: 5 }); await page.mouse.up();
    assert.ok(Number(await page.inputValue("#studioDepth")) > 10, "dragging the arrow up makes it deeper");
    await page.click("#studioCreateFeature");
    await page.waitForTimeout(500);
    await page.click("#toolSketch"); await page.click("#sketchPlaneFront"); await page.waitForTimeout(400);
    await page.click('[data-studio-tool="circle"]'); await at(0, -30); await at(12, -30);
    await page.selectOption("#studioOperation", "cut"); await page.selectOption("#studioExtent", "through");
    await page.waitForTimeout(400);
    assert.equal(await page.getAttribute("#studioPreview", "data-ready"), "yes");
    await page.click("#studioCreateFeature");
    await page.waitForTimeout(500);
    const [download] = await Promise.all([page.waitForEvent("download"), page.evaluate(() => document.querySelector("#modelExport3mf").click())]);
    assert.match(download.suggestedFilename(), /\.3mf$/);
    assert.match(await page.textContent("#notice"), /sealed and ready to slice/);
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test("the look: studio colour, drawn icons, bundled typeface, sentence case", async () => {
    const { page, context, errors } = await openPage();
    const accent = () => page.evaluate(() => getComputedStyle(document.body).getPropertyValue("--accent-rgb").trim());
    await openStudio(page, "main-3d"); const model = await accent();
    await openStudio(page, "drawing"); assert.notEqual(await accent(), model);
    const facts = await page.evaluate(async () => {
      await document.fonts.ready;
      const visible = e => e.offsetParent !== null;
      return {
        font: document.fonts.check('13px "Instrument Sans"') && [...document.fonts].some(f => f.status === "loaded"),
        plain: [...document.querySelectorAll(".drawingTool, .toolRail .toolButton")].filter(b => visible(b) && !b.querySelector("svg")).map(b => b.id || b.dataset.drawingTool),
        shouting: [...document.querySelectorAll("button")].filter(b => visible(b) && /^[A-Z]{4,}( [A-Z]{2,})*$/.test(b.textContent.trim())).map(b => b.textContent.trim())
      };
    });
    assert.deepEqual(facts, { font: true, plain: [], shouting: [] });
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
        // Liquids, smoke and fire have their own test; remove them so later commands (playblast,
        // render, timeline) do not spend minutes simulating them.
        if (/data-fx-command="(liquid|pour|fill|smoke|fire)"/.test(selector)) await page.evaluate(() => { for (const o of window.ContinuumCreatorAPI.scene().filter(x => x.rig?.kind === "liquid" || x.rig?.kind === "smoke")) window.ContinuumFX.removeEffect(o.id); });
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
    await runMenu("Flip left to right");
    assert.equal(await page.evaluate(id => window.ContinuumCreatorAPI.objectById(id).position[0], ids[0]), -10);

    await page.evaluate(([a, b]) => { const api = window.ContinuumCreatorAPI; api.replaceObject(a, { ...api.objectById(a), position: [10, 10, 0] }); api.selectIds([a, b]); }, ids);
    const before = await page.evaluate(() => window.ContinuumCreatorAPI.scene().length);
    await runMenu("Combine parts");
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

  await t.test("studio tabs switch surfaces and menus still reach moved controls", async () => {
    const { page, context, errors } = await openPage();
    const active = () => page.evaluate(() => window.ContinuumShell.activeTab());
    assert.equal(await active(), "home");
    for (const tab of ["model", "draw", "blueprint", "scan", "forge", "sketch", "model"]) {
      await page.click(`[data-studio-tab="${tab}"]`);
      await page.waitForTimeout(500);
      assert.equal(await active(), tab, `tab ${tab} became active`);
      const selected = await page.$$eval('.shellTab[aria-selected="true"]', nodes => nodes.map(node => node.dataset.studioTab));
      assert.deepEqual(selected, [tab]);
    }
    // Old launchers are hidden from the rail but remain reachable from the menus.
    assert.equal(await page.isVisible("#toolBlueprint"), false);
    await page.click('.continuumStudioMenuBar.main .csm-menuLabel:text-is("Add")');
    await page.locator('.continuumStudioMenuBar.main .csm-menu.open .csm-item', { hasText: /^Blueprint drawing/ }).first().click();
    await page.waitForTimeout(500);
    assert.equal(await active(), "blueprint");
    // The header keeps project, Sentra and the More menu; the old status strip is gone.
    assert.equal(await page.isVisible(".creationFlow"), false);
    assert.equal(await page.isVisible("#coreBadge"), true);
    await page.click(".shellMore > button");
    const items = await page.$$eval(".shellMenu [role=menuitem]", nodes => nodes.map(node => node.textContent));
    assert.ok(items.includes("Projects…"), "More menu lists Projects");
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test("hovering a tool shows its name, shortcut and description in every studio", async () => {
    const { page, context, errors } = await openPage();
    const tipFor = async selector => {
      await page.mouse.move(2, 2);
      await page.waitForTimeout(120);
      await page.hover(selector);
      await page.waitForSelector(".ctTip.show", { timeout: 2000 });
      return page.$eval(".ctTip", node => ({ name: node.querySelector("strong")?.textContent, key: node.querySelector("kbd")?.textContent || "", detail: node.querySelector("small")?.textContent || "" }));
    };
    await page.click('[data-studio-tab="model"]');
    const move = await tipFor("#toolMove");
    assert.equal(move.name, "Move");
    assert.equal(move.key, "W", "shortcut comes from the live menu definition");
    await page.click('[data-studio-tab="draw"]');
    await page.waitForTimeout(400);
    const lasso = await tipFor('[data-drawing-tool="lasso"]');
    assert.deepEqual([lasso.name, lasso.key], ["Lasso", "L"]);
    assert.ok(lasso.detail.length > 10);
    assert.equal(await page.$eval('[data-drawing-tool="lasso"]', node => node.hasAttribute("title")), false, "no native tooltip on top of ours");
    await page.click('[data-studio-tab="blueprint"]');
    await page.waitForTimeout(400);
    assert.equal((await tipFor('[data-blueprint-tool="angular"]')).name, "Angular Dimension");
    await page.click('[data-studio-tab="forge"]');
    await page.waitForTimeout(400);
    await page.click('.forgeStep[data-forge-step="3"]');
    assert.equal((await tipFor('[data-forge-interaction="anchors"]')).name, "Move Anchors");
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test("Draw: one Export menu, folding panel sections, navigator off by default", async () => {
    const { page, context, errors } = await openPage();
    await page.click('[data-studio-tab="draw"]');
    await page.waitForTimeout(500);
    for (const id of ["drawingExportPng", "drawingExportJpg", "drawingExportWebp", "drawingExportSvg", "drawingExportProject"]) {
      assert.equal(await page.isVisible(`#${id}`), false, `${id} moved into Export`);
    }
    await page.click("#shellDrawExport");
    const items = await page.$$eval(".shellExportMenu.open [role=menuitem]", nodes => nodes.map(node => node.textContent));
    assert.deepEqual(items, ["PNG image", "JPG image", "WebP image", "SVG vector", "Continuum project file"]);
    const [download] = await Promise.all([page.waitForEvent("download"), page.click('.shellExportMenu.open [role=menuitem]:text-is("SVG vector")')]);
    assert.match(download.suggestedFilename(), /\.svg$/);
    assert.equal(await page.isVisible("#drawingNavigator"), false);
    const adjustments = page.locator("#drawingRightPanel .shellSectionHead", { hasText: "ADJUSTMENTS" });
    assert.equal(await adjustments.getAttribute("aria-expanded"), "false");
    assert.equal(await page.isVisible("#drawingAutoTone"), false);
    await adjustments.click();
    assert.equal(await page.isVisible("#drawingAutoTone"), true);
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test("Image Forge: five steps show only their own controls", async () => {
    const { page, context, errors } = await openPage();
    await page.click('[data-studio-tab="forge"]');
    await page.waitForTimeout(500);
    const step = () => page.evaluate(() => window.ContinuumForgeSteps.current());
    assert.equal(await step(), 1);
    assert.equal(await page.isVisible("#imageFrontChooseInner"), true, "load buttons on step 1");
    assert.equal(await page.isVisible(".imageForgeBrush"), false, "mask brush waits for step 2");
    assert.equal(await page.isVisible("#imageForgeBuild3D"), false, "build waits for step 5");
    await page.click('[data-forge-nav="next"]');
    assert.equal(await step(), 2);
    assert.equal(await page.isVisible(".imageForgeBrush"), true);
    await page.click('.forgeStep[data-forge-step="5"]');
    assert.equal(await page.isVisible("#imageForgeBuild3D"), true);
    assert.equal(await page.isVisible(".imageForgeBrush"), false);
    assert.equal(await page.isVisible('[data-forge-nav="next"]'), false, "no Next on the last step");
    // Using a control from another step (as menus and Sentra do) jumps to that step.
    await page.evaluate(() => document.querySelector('[data-forge-interaction="anchors"]').click());
    assert.equal(await step(), 3);
    assert.equal(await page.isVisible("#imageForgeAlignViews"), true);
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test("plain words replace internal jargon, including text written later", async () => {
    const { page, context, errors } = await openPage();
    await page.click('[data-studio-tab="forge"]');
    await page.waitForTimeout(500);
    const forgeText = await page.$eval("#imageForgePanel", node => node.innerText);
    assert.ok(forgeText.includes("Front · Needed"), "view header uses plain words");
    assert.ok(!forgeText.includes("REQUIRED X/Z"));
    assert.equal(await page.isVisible(".csm-capability"), false, "REAL + PLANNED badge hidden");
    // Text that modules write later is rewritten too; unrelated text is left alone.
    const later = await page.evaluate(async () => {
      const probe = document.createElement("div");
      document.body.appendChild(probe);
      probe.textContent = "SCALE UNRESOLVED";
      const other = document.createElement("div");
      other.textContent = "PERSPECTIVE";
      document.body.appendChild(other);
      await new Promise(resolve => setTimeout(resolve, 50));
      const result = [probe.textContent, other.textContent];
      probe.remove();
      other.remove();
      return result;
    });
    assert.deepEqual(later, ["SIZE NOT SET", "PERSPECTIVE"], "Image Forge-only words stay unchanged elsewhere");
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test("Image Forge builds a rough shape from one front image", async () => {
    const { page, context, errors } = await openPage();
    await page.click('[data-studio-tab="forge"]');
    await page.waitForTimeout(400);
    const dataUrl = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 300;
      canvas.height = 400;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#4a8cc8";
      ctx.beginPath();
      ctx.roundRect(90, 60, 120, 300, 30);
      ctx.fill();
      return canvas.toDataURL("image/png");
    });
    await page.setInputFiles("#imageFrontInput", { name: "front.png", mimeType: "image/png", buffer: Buffer.from(dataUrl.split(",")[1], "base64") });
    await page.waitForTimeout(1500);
    // Loading a front image builds the first draft; Rough Shape rebuilds it.
    await page.click('.forgeStep[data-forge-step="5"]');
    await page.click("#imageForgeGenerate");
    await page.waitForTimeout(1500);
    const failures = await page.$$eval(".notice.error", nodes => nodes.map(node => node.textContent));
    assert.deepEqual(failures, [], "no build error notice");
    assert.equal(await page.isEnabled("#imageForgeCommit"), true, "a draft exists to add to the project");
    assert.equal(await page.isEnabled("#imageForgeInspect3D"), true);
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test("Render: progressive path-traced render, passes, EXR, batch ZIP and camera depth of field", async () => {
    const { page, context, errors } = await openPage();
    await page.click('[data-studio-tab="model"]');
    await page.evaluate(() => {
      const A = window.ContinuumCreatorAPI;
      const make = (name, primitive, position, dimensions, color, material) => ({ id: A.createId(), name, primitive, position, rotation: [0, 0, 0], dimensions, color, visible: true, locked: false, operation: "add", group_id: null, created_from: "test", mesh_hash: "", mesh: null, feature: null, modifiers: [], material: Object.assign({ model: "continuum-standard", metalness: 0, roughness: 0.5, emission: 0 }, material), source_ids: [] });
      A.mutateScene(list => {
        list.push(make("Floor", "plate", [0, 1.5, 0], [300, 3, 300], [0.8, 0.8, 0.8, 1], {}));
        list.push(make("Ball", "sphere", [0, 30, 0], [50, 50, 50], [0.9, 0.2, 0.1, 1], { roughness: 0.3 }));
      }, { message: "render test scene" });
      window.ContinuumRender.update({ width: 64, height: 40, samples: 4, cameraId: "view", layers: [{ id: "beauty", name: "Beauty", enabled: true, objectIds: null, override: "none" }] });
    });
    // Menu: Rendering › Render › Render Current Frame.
    await page.selectOption(".continuumStudioMenuBar.main .csm-menuSet", "Rendering");
    await page.click('.continuumStudioMenuBar.main .csm-menuLabel:text-is("Render")');
    await page.locator(".continuumStudioMenuBar.main .csm-menu.open .csm-item", { hasText: /^Render current frame/ }).first().click();
    await page.waitForFunction(() => document.querySelector("#renderStudio")?.dataset.renderState === "done", null, { timeout: 60000 });
    assert.match(await page.textContent("#renderStatus"), /Done · 4 samples/);
    // The image is lit: the centre (the red ball) is reddish and not black.
    const centre = await page.evaluate(() => Array.from(document.querySelector("#renderCanvas").getContext("2d").getImageData(32, 20, 1, 1).data));
    assert.ok(centre[0] > 60 && centre[0] > centre[2], `centre pixel ${centre}`);
    for (const pass of ["albedo", "normal", "depth", "objectId"]) assert.equal(await page.isEnabled(`[data-rs-pass="${pass}"]`), true, `${pass} pass available`);
    await page.click('[data-rs-pass="depth"]');
    // OpenEXR: linear float with passes, readable by the kernel's own decoder.
    await page.click("#renderSave");
    const [exr] = await Promise.all([page.waitForEvent("download"), page.click('[data-save="exr"]')]);
    const exrBytes = require("node:fs").readFileSync(await exr.path());
    const decoded = require("../CONTINUUM SYSTEM/continuum/render-kernel.js").decodeExr(new Uint8Array(exrBytes));
    assert.equal(decoded.width, 64);
    for (const ch of ["R", "G", "B", "A", "Z", "N.X", "albedo.R", "id.R"]) assert.ok(decoded.channels[ch], `EXR has ${ch}`);
    assert.ok(decoded.channels.Z[20 * 64 + 32] > 10, "depth is in millimetres");
    // Batch: two layers into one ZIP.
    await page.evaluate(() => window.ContinuumRender.update({ batch: { cameras: "current", frames: false, start: 1, end: 1, step: 1, format: "png" }, layers: [{ id: "a", name: "Beauty", enabled: true, objectIds: null, override: "none" }, { id: "b", name: "Clay", enabled: true, objectIds: null, override: "clay" }] }));
    const [zip] = await Promise.all([page.waitForEvent("download", { timeout: 60000 }), page.click("#renderBatch")]);
    assert.match(zip.suggestedFilename(), /-batch\.zip$/);
    const zipBytes = require("node:fs").readFileSync(await zip.path());
    const names = [];
    for (let i = 0; i + 4 <= zipBytes.length; i++) if (zipBytes.readUInt32LE(i) === 0x02014b50) { const n = zipBytes.readUInt16LE(i + 28); names.push(zipBytes.slice(i + 46, i + 46 + n).toString()); }
    assert.ok(names.includes("Beauty_Current-view.png") && names.includes("Clay_Current-view.png"), names.join(", "));
    assert.ok(names.includes("manifest.json") && names.some(n => n.startsWith("passes/")), names.join(", "));
    // Depth of field typed for a scene camera is saved on that camera.
    await page.click('.continuumStudioMenuBar.main .csm-menuLabel:text-is("Cameras")');
    await page.locator(".continuumStudioMenuBar.main .csm-menu.open .csm-item", { hasText: /^Create camera/ }).first().click();
    await page.click('.continuumStudioMenuBar.main .csm-menuLabel:text-is("Cameras")');
    await page.locator(".continuumStudioMenuBar.main .csm-menu.open .csm-item", { hasText: /^Depth of field/ }).first().click();
    const camId = await page.evaluate(() => window.ContinuumCreatorAPI.scene().find(o => o.rig?.kind === "camera").id);
    await page.selectOption("#renderCamera", camId);
    await page.fill('[data-rs="dof.fStop"]', "2.8");
    await page.dispatchEvent('[data-rs="dof.fStop"]', "change");
    assert.equal(await page.evaluate(id => window.ContinuumCreatorAPI.scene().find(o => o.id === id).rig.fStop, camId), 2.8);
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test("Shader graph: presets save to the material, images upload and box-project, UDIM maps tiles, textured render is denoised", async () => {
    const { page, context, errors } = await openPage();
    await page.click('[data-studio-tab="model"]');
    const ballId = await page.evaluate(() => {
      const A = window.ContinuumCreatorAPI;
      const o = A.addPrimitive("sphere", {});
      A.selectIds([o.id]);
      return o.id;
    });
    // Menu: Rendering › Lighting / Shading › Shader Graph opens the editor on the selection.
    await page.selectOption(".continuumStudioMenuBar.main .csm-menuSet", "Rendering");
    await page.click('.continuumStudioMenuBar.main .csm-menuLabel:text-is("Lighting / Shading")');
    await page.locator(".continuumStudioMenuBar.main .csm-menu.open .csm-item", { hasText: /^Shader graph/ }).first().click();
    await page.waitForSelector("#materialGraph:not([hidden])");
    await page.selectOption("#mgPreset", "marble");
    await page.waitForFunction(id => window.ContinuumCreatorAPI.scene().find(o => o.id === id).material?.graph?.nodes?.wave1 || Object.values(window.ContinuumCreatorAPI.scene().find(o => o.id === id).material?.graph?.nodes || {}).some(n => n.type === "wave"), ballId, { timeout: 5000 });
    const saved = await page.evaluate(id => window.ContinuumCreatorAPI.scene().find(o => o.id === id).material.graph, ballId);
    assert.ok(Object.values(saved.nodes).some(n => n.type === "wave"), "marble graph saved on the object");
    await page.waitForFunction(() => /Preview/.test(document.querySelector("#mgPreviewNote").textContent) && document.querySelector("#mgPreview").getContext("2d").getImageData(64, 64, 1, 1).data[3] > 0, null, { timeout: 15000 });
    // Image texture: a built-in sphere has no UV map, so the image is box-projected from object space.
    const png = await page.evaluate(() => { const c = document.createElement("canvas"); c.width = c.height = 8; const g = c.getContext("2d"); for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) { g.fillStyle = (i + j) % 2 ? "#ffffff" : "#1030d0"; g.fillRect(i, j, 1, 1); } return c.toDataURL("image/png").split(",")[1]; });
    await page.selectOption("#mgPreset", "image");
    await page.setInputFiles("#mgImageFile", { name: "tiles.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
    await page.waitForFunction(id => /^[0-9a-f]{64}$/.test(window.ContinuumCreatorAPI.scene().find(o => o.id === id).material?.graph?.nodes?.img?.params?.image || ""), ballId, { timeout: 10000 });
    const img = await page.evaluate(id => window.ContinuumCreatorAPI.scene().find(o => o.id === id).material.graph, ballId);
    assert.equal(img.nodes.img.params.projection, "box");
    assert.ok(img.links.some(l => img.nodes[l.from[0]].type === "texcoord" && l.from[1] === "object"), "box projection reads object coordinates");
    // UDIM: tile numbers come from the file names.
    await page.click('.continuumStudioMenuBar.main .csm-menuLabel:text-is("Texturing")');
    await page.locator(".continuumStudioMenuBar.main .csm-menu.open .csm-item", { hasText: /^UDIM workflows/ }).first().click();
    await page.setInputFiles("#mgUdimFiles", [1001, 1002].map(t => ({ name: `paint.${t}.png`, mimeType: "image/png", buffer: Buffer.from(png, "base64") })));
    await page.waitForFunction(id => { const g = window.ContinuumCreatorAPI.scene().find(o => o.id === id).material.graph; return Object.values(g.nodes).some(n => n.params?.udim && n.params.udim[1001] && n.params.udim[1002]); }, ballId, { timeout: 10000 });
    // Back to the box-projected image, then render: the ball shows two colours and the result is denoised.
    await page.evaluate(g => window.ContinuumShaderGraph.setGraph(g), img);
    await page.click("#mgClose");
    await page.evaluate(() => window.ContinuumRender.update({ width: 64, height: 40, samples: 4, cameraId: "view", denoise: { enabled: true, strength: 1 }, layers: [{ id: "beauty", name: "Beauty", enabled: true, objectIds: null, override: "none" }] }));
    await page.click('.continuumStudioMenuBar.main .csm-menuLabel:text-is("Render")');
    await page.locator(".continuumStudioMenuBar.main .csm-menu.open .csm-item", { hasText: /^Render current frame/ }).first().click();
    await page.waitForFunction(() => document.querySelector("#renderStudio")?.dataset.renderState === "done", null, { timeout: 60000 });
    assert.match(await page.textContent("#renderStatus"), /denoised in/);
    assert.equal(await page.isChecked('[data-rs="denoise.enabled"]'), true);
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test("Camera Sequencer: shots cut between cameras, reorder, save an EDL and render the sequence", async () => {
    const { page, context, errors } = await openPage();
    await page.click('[data-studio-tab="model"]');
    await page.evaluate(() => {
      const A = window.ContinuumCreatorAPI;
      const base = { rotation: [0, 0, 0], dimensions: [8, 8, 8], color: [0, 0, 0, 1], visible: true, locked: false, operation: "add", group_id: null, created_from: "test", mesh_hash: "", mesh: null, feature: null, modifiers: [], material: null, source_ids: [] };
      A.mutateScene(list => {
        list.push(Object.assign({}, base, { id: A.createId(), name: "Ball", primitive: "sphere", position: [0, 25, 0], dimensions: [50, 50, 50], color: [0.9, 0.3, 0.2, 1], material: { model: "continuum-standard", metalness: 0, roughness: 0.5, emission: 0 } }));
        list.push(Object.assign({}, base, { id: "camWide", name: "Wide Cam", primitive: "rig", position: [300, 200, 300], rig: { kind: "camera", target: [0, 25, 0], fov: 50 } }));
        list.push(Object.assign({}, base, { id: "camClose", name: "Close Cam", primitive: "rig", position: [60, 40, 90], rig: { kind: "camera", target: [0, 25, 0], fov: 30 } }));
      }, { message: "sequencer test scene" });
    });
    // Menu: Rendering › Cameras › Camera Sequencer.
    await page.selectOption(".continuumStudioMenuBar.main .csm-menuSet", "Rendering");
    await page.click('.continuumStudioMenuBar.main .csm-menuLabel:text-is("Cameras")');
    await page.locator(".continuumStudioMenuBar.main .csm-menu.open .csm-item", { hasText: /^Camera sequencer/ }).first().click();
    await page.waitForSelector("#cameraSequencer.open");
    await page.click("#csqAdd");
    await page.click("#csqAdd");
    assert.equal(await page.locator(".csqShot").count(), 2);
    // Second shot: close camera, frames 100–101; first shot trimmed to 1–2.
    const ids = await page.evaluate(() => window.ContinuumCameraSequencer.shots().map(s => s.id));
    await page.evaluate(([a, b]) => { const S = window.ContinuumCameraSequencer; S.updateShot(a, { cameraId: "camWide", start: 1, end: 2 }); S.updateShot(b, { cameraId: "camClose", start: 100, end: 101 }); }, ids);
    await page.waitForFunction(() => /2 shots · 4 frames/.test(document.querySelector("#csqStatus").textContent));
    // Sequence frame 3 is the close-up: scene frame 100, looking through the 30° camera.
    await page.evaluate(() => window.ContinuumCameraSequencer.goto(3));
    const view = await page.evaluate(() => ({ t: window.ContinuumAnimation.time(), fov: Math.round(window.ContinuumCreatorAPI.viewport().camera.fov * 180 / Math.PI) }));
    assert.deepEqual(view, { t: 100, fov: 30 });
    // Drag the second shot in front of the first.
    await page.waitForFunction(() => document.querySelectorAll(".csqShot").length === 2 && document.querySelector(".csqShot").offsetWidth > 0);
    const [first, second] = await page.evaluate(() => [...document.querySelectorAll(".csqShot")].map(n => { const r = n.getBoundingClientRect(); return { x: r.x, y: r.y }; }));
    await page.mouse.move(second.x + 10, second.y + 20); await page.mouse.down();
    await page.mouse.move(first.x + 2, first.y + 20, { steps: 6 }); await page.mouse.up();
    await page.waitForFunction(b => window.ContinuumCameraSequencer.shots()[0].id === b, ids[1]);
    // Undo restores the order.
    await page.evaluate(() => document.querySelector("#undoCreator").click());
    await page.waitForFunction(a => window.ContinuumCameraSequencer.shots()[0].id === a, ids[0]);
    // EDL.
    const [edl] = await Promise.all([page.waitForEvent("download"), page.click("#csqEdl")]);
    const text = require("node:fs").readFileSync(await edl.path(), "utf8");
    assert.match(text, /^001 {2}SHOT1 /m);
    assert.match(text, /^002 {2}SHOT2 .* 00:00:04:04 00:00:04:06 00:00:00:02 00:00:00:04$/m);
    // Render the sequence: four numbered frames in one ZIP, with the shot list in the manifest.
    await page.evaluate(() => window.ContinuumRender.update({ width: 24, height: 16, samples: 1, denoise: { enabled: false, strength: 1 }, layers: [{ id: "beauty", name: "Beauty", enabled: true, objectIds: null, override: "none" }] }));
    const [zip] = await Promise.all([page.waitForEvent("download", { timeout: 90000 }), page.click("#csqRender")]);
    const bytes = require("node:fs").readFileSync(await zip.path());
    const names = [];
    for (let i = 0; i + 4 <= bytes.length; i++) if (bytes.readUInt32LE(i) === 0x02014b50) { const n = bytes.readUInt16LE(i + 28); names.push(bytes.slice(i + 46, i + 46 + n).toString()); }
    assert.deepEqual(names.filter(n => n.endsWith(".png") && !n.startsWith("passes/")).sort(), ["Beauty_seq_f0001.png", "Beauty_seq_f0002.png", "Beauty_seq_f0003.png", "Beauty_seq_f0004.png"]);
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test("Render on the graphics card: same image as the processor, textured, through the Render window", async () => {
    const { page, context, errors } = await openPage();
    await page.click('[data-studio-tab="model"]');
    const gpu = await page.evaluate(() => window.ContinuumRenderGPU.available());
    if (!gpu.ok) { t.diagnostic(`GPU renderer unavailable here: ${gpu.reason}`); await context.close(); return; }
    await page.evaluate(() => {
      const A = window.ContinuumCreatorAPI, N = window.ContinuumRenderNodes;
      const make = (name, primitive, position, dimensions, color, graph) => ({ id: A.createId(), name, primitive, position, rotation: [0, 0, 0], dimensions, color, visible: true, locked: false, operation: "add", group_id: null, created_from: "test", mesh_hash: "", mesh: null, feature: null, modifiers: [], material: { model: "continuum-standard", metalness: 0, roughness: 0.5, emission: 0, graph }, source_ids: [] });
      A.mutateScene(list => {
        list.push(make("Floor", "plate", [0, 1.5, 0], [300, 3, 300], [0.8, 0.8, 0.8, 1], N.PRESETS.checker()));
        list.push(make("Ball", "sphere", [0, 30, 0], [50, 50, 50], [0.9, 0.2, 0.1, 1], N.PRESETS.marble()));
      }, { message: "gpu test scene" });
    });
    const renderOn = async device => {
      await page.evaluate(d => window.ContinuumRender.update({ device: d, width: 48, height: 30, samples: 16, cameraId: "view", denoise: { enabled: false, strength: 1 }, layers: [{ id: "beauty", name: "Beauty", enabled: true, objectIds: null, override: "none" }] }), device);
      await page.evaluate(() => { const r = document.querySelector("#renderStudio"); if (r) r.dataset.renderState = ""; window.ContinuumRender.renderNow(); });
      await page.waitForFunction(() => document.querySelector("#renderStudio")?.dataset.renderState === "done", null, { timeout: 90000 });
      return page.evaluate(() => {
        const f = window.ContinuumRender.session.frame, out = [];
        // 6×6 blocks of mean radiance, to compare through the noise.
        for (let by = 0; by < 5; by++) for (let bx = 0; bx < 8; bx++) { let a = 0; for (let y = by * 6; y < by * 6 + 6; y++) for (let x = bx * 6; x < bx * 6 + 6; x++) { const i = y * 48 + x; a += (f.beauty[i * 4] + f.beauty[i * 4 + 1] + f.beauty[i * 4 + 2]) / f.samples[i]; } out.push(a / 108); }
        return { blocks: out, device: document.querySelector("#renderStudio").dataset.renderDevice, status: document.querySelector("#renderStatus").textContent };
      });
    };
    const g = await renderOn("gpu"), c = await renderOn("cpu");
    assert.equal(g.device, "gpu", g.status); assert.match(g.status, /graphics card/);
    assert.equal(c.device, "cpu"); assert.match(c.status, /processor/);
    const diff = g.blocks.reduce((s, v, i) => s + Math.abs(v - c.blocks[i]), 0) / c.blocks.reduce((s, v) => s + v, 0);
    assert.ok(diff < 0.01, `GPU and CPU images differ by ${(diff * 100).toFixed(2)}%`);
    // Automatic avoids software-emulated WebGL.
    await page.evaluate(() => window.ContinuumRender.update({ device: "auto" }));
    const auto = await page.evaluate(() => window.ContinuumRenderGPU.available().software);
    if (auto) { const a = await renderOn("auto"); assert.equal(a.device, "cpu"); }
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test("FX: rigid bodies, colliders, cloth and particles from the menus play on the timeline, render, and bake to keys", async () => {
    const { page, context, errors } = await openPage();
    await page.click('[data-studio-tab="model"]');
    const ids = await page.evaluate(() => {
      const A = window.ContinuumCreatorAPI;
      const mk = (name, primitive, position, dimensions) => ({ id: A.createId(), name, primitive, position, rotation: [0, 0, 0], dimensions, color: [0.7, 0.6, 0.4, 1], visible: true, locked: false, operation: "add", group_id: null, created_from: "test", mesh_hash: "", mesh: null, feature: null, modifiers: [], material: { model: "continuum-standard", metalness: 0, roughness: 0.5, emission: 0 }, source_ids: [] });
      const crate = mk("Crate", "box", [150, 200, 0], [40, 40, 40]), ball = mk("Ball", "sphere", [0, 50, 0], [100, 100, 100]), sheet = mk("Sheet", "plate", [0, 180, 0], [200, 2, 200]);
      A.mutateScene(l => l.push(crate, ball, sheet), { message: "fx scene" });
      return { crate: crate.id, ball: ball.id, sheet: sheet.id };
    });
    const menu = async (set, label, item) => {
      await page.selectOption(".continuumStudioMenuBar.main .csm-menuSet", set);
      await page.click(`.continuumStudioMenuBar.main .csm-menuLabel:text-is("${label}")`);
      await page.locator(".continuumStudioMenuBar.main .csm-menu.open .csm-item", { hasText: new RegExp("^" + item.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }).first().click();
    };
    const select = id => page.evaluate(i => window.ContinuumCreatorAPI.selectIds([i]), id);
    await select(ids.crate); await menu("FX", "Fields / Solvers", "Rigid body solver");
    await select(ids.ball); await menu("FX", "Fields / Solvers", "Collision solver");
    await select(ids.sheet); await menu("FX", "Cloth / Hair", "Cloth");
    await menu("FX", "Particles", "Particle system");
    await menu("FX", "Fields / Solvers", "Gravity / turbulence fields");
    const fx = await page.evaluate(i => { const s = window.ContinuumCreatorAPI.scene(); return { crate: s.find(o => o.id === i.crate).fx, ball: s.find(o => o.id === i.ball).fx, sheet: [s.find(o => o.id === i.sheet).primitive, Boolean(s.find(o => o.id === i.sheet).fx?.cloth)], particles: s.filter(o => o.rig?.kind === "particles").length, fields: s.filter(o => o.rig?.kind === "field").length }; }, ids);
    assert.equal(fx.crate.rigid.type, "active"); assert.ok(fx.ball.collider); assert.deepEqual(fx.sheet, ["mesh", true]);
    assert.equal(fx.particles, 1); assert.equal(fx.fields, 1);
    assert.ok(await page.isVisible("#fxPanel"), "the Effects panel opens on the new effect");
    // Frame 30: the viewport shows the simulated state.
    await page.evaluate(() => window.ContinuumAnimation.setTime(30));
    const shown = await page.evaluate(i => { const vs = window.ContinuumCreatorAPI.viewport().creatorScene; return { crateY: vs.find(o => o.id === i.crate).position[1], cloth: vs.find(o => o.id === i.sheet).mesh_hash, points: vs.some(o => /--particles$/.test(o.id)) }; }, ids);
    assert.ok(shown.crateY < 25, `crate landed (y ${shown.crateY})`);
    assert.match(shown.cloth, /^fx:/); assert.ok(shown.points, "particles shown");
    // The renderer sees the same frame.
    await page.evaluate(() => window.ContinuumRender.update({ width: 32, height: 20, samples: 1, device: "cpu", denoise: { enabled: false, strength: 1 } }));
    await page.evaluate(() => window.ContinuumRender.renderNow());
    await page.waitForFunction(() => document.querySelector("#renderStudio")?.dataset.renderState === "done", null, { timeout: 60000 });
    const snapCrate = await page.evaluate(i => window.ContinuumRender.scene({}).objects.find(o => o.id === i.crate)?.position?.[1] ?? null, ids);
    if (snapCrate != null) assert.ok(snapCrate < 25);
    await page.evaluate(() => window.ContinuumRender.close());
    // Solver settings live in the Effects panel.
    await menu("FX", "Fields / Solvers", "Effects panel");
    await page.fill('[data-fx-group="solver"][data-fx-path="gravity"]', "4000");
    await page.dispatchEvent('[data-fx-group="solver"][data-fx-path="gravity"]', "change");
    assert.equal(await page.evaluate(() => window.ContinuumAnimationKernel.settingsOf(window.ContinuumCreatorAPI.scene()).fx.gravity), 4000);
    // Bake: the crate gets keyframes and stops being simulated.
    await menu("FX", "Fields / Solvers", "Bake rigid bodies to keys");
    const baked = await page.evaluate(i => { const o = window.ContinuumCreatorAPI.scene().find(x => x.id === i.crate); return { keys: o.anim?.layers?.base?.ty?.length || 0, rigid: Boolean(o.fx?.rigid) }; }, ids);
    assert.ok(baked.keys >= 100, `${baked.keys} keys`); assert.equal(baked.rigid, false);
    // Undo brings the rigid body back.
    await page.evaluate(() => document.querySelector("#undoCreator").click());
    assert.equal(await page.evaluate(i => Boolean(window.ContinuumCreatorAPI.scene().find(x => x.id === i.crate).fx?.rigid), ids), true);
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test("FX fluids: liquid, pour and fire from the menus play, show surfaces and render", async () => {
    const { page, context, errors } = await openPage();
    await page.click('[data-studio-tab="model"]');
    const menu = async (set, label, item) => {
      await page.selectOption(".continuumStudioMenuBar.main .csm-menuSet", set);
      await page.click(`.continuumStudioMenuBar.main .csm-menuLabel:text-is("${label}")`);
      await page.locator(".continuumStudioMenuBar.main .csm-menu.open .csm-item", { hasText: new RegExp("^" + item.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }).first().click();
    };
    await menu("FX", "Fluids", "Liquid simulation");
    // Keep the browser test quick: a small, coarse block.
    await page.fill('[data-fx-group="liquid"][data-fx-path="size"]', "30, 30, 30");
    await page.dispatchEvent('[data-fx-group="liquid"][data-fx-path="size"]', "change");
    await page.fill('[data-fx-group="liquid"][data-fx-path="spacing"]', "5");
    await page.dispatchEvent('[data-fx-group="liquid"][data-fx-path="spacing"]', "change");
    await page.evaluate(() => window.ContinuumCreatorAPI.selectIds([]));
    await menu("FX", "Fluids", "Fire");
    await page.fill('[data-fx-group="smoke"][data-fx-path="resolution"]', "16");
    await page.dispatchEvent('[data-fx-group="smoke"][data-fx-path="resolution"]', "change");
    const kinds = await page.evaluate(() => window.ContinuumCreatorAPI.scene().filter(o => o.rig?.kind === "liquid" || o.rig?.kind === "smoke").map(o => [o.rig.kind, o.rig.fuel || 0, o.rig.spacing || o.rig.resolution]));
    assert.deepEqual(kinds, [["liquid", 0, 5], ["smoke", 1, 16]]);
    await page.evaluate(() => window.ContinuumAnimation.setTime(12));
    await page.waitForFunction(() => { const vs = window.ContinuumCreatorAPI.viewport().creatorScene; return vs.some(o => /--liquid$/.test(o.id)) && vs.some(o => /--flame$/.test(o.id)); }, null, { timeout: 60000 });
    const shown = await page.evaluate(() => window.ContinuumCreatorAPI.viewport().creatorScene.filter(o => /--/.test(o.id)).map(o => [o.id.split("--")[1], (o.mesh?.indices?.length || 0) > 0]));
    assert.ok(shown.some(([k, ok]) => k === "liquid" && ok) && shown.some(([k, ok]) => k === "flame" && ok), JSON.stringify(shown));
    await page.evaluate(() => window.ContinuumRender.update({ width: 32, height: 20, samples: 1, device: "cpu", denoise: { enabled: false, strength: 1 } }));
    await page.evaluate(() => window.ContinuumRender.renderNow());
    await page.waitForFunction(() => document.querySelector("#renderStudio")?.dataset.renderState === "done", null, { timeout: 60000 });
    await page.evaluate(() => window.ContinuumRender.close());
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test("Round Edges: exact on a box, rebuilt on a boolean result, one Undo each, drawn rounded", async () => {
    const { page, context, errors } = await openPage();
    await openStudio(page, "main-3d");
    const runMenu = label => page.evaluate(text => {
      const button = [...document.querySelectorAll(".continuumStudioMenuBar.main .csm-item")].find(node => node.firstElementChild?.textContent === text);
      if (!button) throw new Error(`menu item ${text} not found`);
      button.click();
    }, label);
    const api = (fn, arg) => page.evaluate(fn, arg);
    const id = await api(() => { const a = window.ContinuumCreatorAPI.addPrimitive("box", { position: [0, 15, 0], dimensions: [60, 30, 40] }); window.ContinuumCreatorAPI.selectIds([a.id]); return a.id; });
    const pixels = () => page.evaluate(() => { const v = window.ContinuumCreatorAPI.viewport(); v.setView("front"); v.render?.(); return v.canvas.toDataURL("image/png").length; });
    const sharp = await pixels();
    await runMenu("Round edges…");
    await page.fill("#stEdgeSize", "8");
    await page.click("#stEdgeApply");
    assert.deepEqual(await api(id => window.ContinuumCreatorAPI.objectById(id).edge, id), { kind: "round", size: 8, segments: 8 });
    assert.notEqual(await pixels(), sharp, "the viewport draws the rounded box");
    await runMenu("Chamfer edges…");
    assert.equal(await page.$eval("#stEdgeKind", n => n.value), "chamfer");
    assert.equal(await page.$eval("#stEdgeSize", n => n.value), "8", "the panel shows the current size");
    await page.fill("#stEdgeSize", "3");
    await page.click("#stEdgeApply");
    assert.deepEqual(await api(id => window.ContinuumCreatorAPI.objectById(id).edge, id), { kind: "chamfer", size: 3, segments: 8 });
    await page.click("#undoCreator");
    assert.equal(await api(id => window.ContinuumCreatorAPI.objectById(id).edge.kind, id), "round");

    // A boolean result is rebuilt with its inside corner filleted.
    await api(() => { const api = window.ContinuumCreatorAPI; const a = api.addPrimitive("box", { position: [100, 5, 0], dimensions: [40, 10, 30] }); const b = api.addPrimitive("cylinder", { position: [100, 15, 0], dimensions: [14, 20, 14] }); api.selectIds([a.id, b.id]); });
    await runMenu("Combine parts");
    const union = await api(() => window.ContinuumCreatorAPI.selectedObjects()[0]);
    assert.equal(union.primitive, "mesh");
    await runMenu("Round edges…");
    await page.fill("#stEdgeSize", "2");
    await page.selectOption("#stEdgeWhich", "inner");
    await page.selectOption("#stEdgeQuality", "draft");
    await page.click("#stEdgeApply");
    const rounded = await api(() => window.ContinuumCreatorAPI.selectedObjects()[0]);
    assert.equal(rounded.feature.type, "round_edges");
    assert.ok(rounded.mesh.indices.length > union.mesh.indices.length);
    const integrity = await api(o => window.ContinuumCSG.meshIntegrity(window.ContinuumCSG.worldTrianglesFromGeometry(o)), rounded);
    assert.equal(integrity.watertight, true, JSON.stringify(integrity).slice(0, 200));
    await page.click("#undoCreator");
    assert.equal(await api(() => window.ContinuumCreatorAPI.selectedObjects()[0].feature?.type || ""), union.feature?.type || "");
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test("A Sentra scene file opens into the project in one undoable step", async () => {
    const { page, context, errors } = await openPage();
    await page.click('[data-studio-tab="model"]');
    const { applyPlan } = require("../CONTINUUM SYSTEM/continuum/sentra-operator.js");
    const { scene } = applyPlan([], { units: "mm", ops: [
      { op: "add", id: "table", primitive: "plate", size: [300, 20, 200], at: [0, 10, 0] },
      { op: "add", id: "crate", primitive: "plate", size: [40, 40, 40], at: [0, 200, 0] },
      { op: "effect", kind: "rigid", target: "crate" },
      { op: "camera", id: "hero", at: [300, 200, 300], target_point: [0, 50, 0] },
      { op: "timeline", start: 1, end: 48, fps: 24 },
      { op: "shot", id: "s1", camera: "hero", start: 1, end: 48 }
    ] });
    const before = await page.evaluate(() => window.ContinuumCreatorAPI.scene().length);
    await page.setInputFiles("#modelImportInput", { name: "scene.continuum.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ format: "continuum.scene.v1", title: "Crate drop", scene })) });
    await page.waitForFunction(n => window.ContinuumCreatorAPI.scene().length > n, before);
    const after = await page.evaluate(() => { const s = window.ContinuumCreatorAPI.scene(); const st = window.ContinuumAnimationKernel.settingsOf(s); return { ids: s.map(o => o.id), rigid: Boolean(s.find(o => o.id === "crate")?.fx?.rigid), end: st.end, shots: (st.shots || []).map(x => x.cameraId) }; });
    for (const id of ["table", "crate", "hero"]) assert.ok(after.ids.includes(id), id);
    assert.equal(after.rigid, true); assert.equal(after.end, 48); assert.deepEqual(after.shots, ["hero"]);
    await page.evaluate(() => document.querySelector("#undoCreator").click());
    assert.equal(await page.evaluate(() => window.ContinuumCreatorAPI.scene().filter(o => ["table", "crate", "hero"].includes(o.id)).length), 0, "undo removes the whole scene");
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test("Delete and Ctrl+Z inside a studio never touch the hidden 3D scene", async () => {
    const { page, context, errors } = await openPage();
    await openStudio(page, "main-3d");
    await page.evaluate(() => { const api = window.ContinuumCreatorAPI; const o = api.addPrimitive("box", {}); api.selectIds([o.id]); });
    const count = () => page.evaluate(() => window.ContinuumCreatorAPI.scene().length);
    const before = await count();
    await page.click('[data-studio-tab="draw"]');
    await page.waitForTimeout(400);
    await page.keyboard.press("Delete");
    await page.keyboard.press("Control+z");
    assert.equal(await count(), before, "the 3D object survived keys pressed in Drawing");
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test("Sketch: polygon, slot, ellipse by clicking; trim; offset; undo; DXF", async () => {
    const { page, context, errors } = await openPage();
    await openStudio(page, "main-3d");
    await page.evaluate(() => window.ContinuumSketchStudio.instance.open({ center: [0, 0, 0], normal: [0, 1, 0], u: [1, 0, 0], v: [0, 0, 1], label: "Test face" }));
    await page.waitForTimeout(300);
    const click = async (x, y) => {
      const [sx, sy] = await page.evaluate(([wx, wy]) => { const s = window.ContinuumSketchStudio.instance, p = s.worldToScreen([wx, wy]), r = s.canvas.getBoundingClientRect(); return [r.left + p[0], r.top + p[1]]; }, [x, y]);
      await page.mouse.click(sx, sy);
    };
    await page.click('[data-studio-tool="polygon"]'); await click(-40, 0); await click(-40, 20);
    await page.click('[data-studio-tool="slot"]'); await click(10, 10); await click(50, 10); await click(30, 16);
    await page.click('[data-studio-tool="ellipse"]'); await click(20, -30); await click(40, -30); await click(20, -20);
    const solved = await page.evaluate(() => window.ContinuumSketchKernel.solveSketch(window.ContinuumSketchStudio.instance.sketch));
    assert.equal(solved.closed_profiles, 3, "hexagon, slot, and ellipse are closed profiles");

    await page.click('[data-studio-tool="line"]'); await click(-70, -50); await click(70, -50);
    await page.click('[data-studio-tool="line"]'); await click(0, -60); await click(0, -40);
    await page.click('[data-studio-tool="trim"]'); await click(-30, -50);
    const horizontal = await page.evaluate(() => window.ContinuumSketchStudio.instance.sketch.entities.filter(e => e.type === "line" && Math.abs(e.p1[1] + 50) < 1e-6 && Math.abs(e.p2[1] + 50) < 1e-6).map(e => [e.p1[0], e.p2[0]]));
    assert.deepEqual(horizontal, [[0, 70]], "trim removed the left span at the crossing");

    const entities = () => page.evaluate(() => window.ContinuumSketchStudio.instance.sketch.entities.length);
    const n = await entities();
    await page.evaluate(() => { const s = window.ContinuumSketchStudio.instance; s.selected.clear(); s.sketch.entities.filter(e => e.type === "ellipse").forEach(e => s.selected.add(e.id)); });
    await page.click("#studioOffset");
    assert.equal(await entities(), n + 1, "offset added a concentric ellipse");
    await page.keyboard.press("Control+z");
    assert.equal(await entities(), n, "Ctrl+Z undoes the offset");
    await page.keyboard.press("Control+Shift+z");
    assert.equal(await entities(), n + 1, "Ctrl+Shift+Z redoes it");

    const download = page.waitForEvent("download");
    await page.click("#studioExportDxf");
    const text = await require("fs").promises.readFile(await (await download).path(), "utf8");
    assert.match(text, /AC1009/); assert.match(text, /\nARC\n/); assert.match(text, /\nPOLYLINE\n/);
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test("Blueprint: snapped dimensions measure model units; undo; vector PDF export", async () => {
    const { page, context, errors } = await openPage();
    await openStudio(page, "main-3d");
    await page.evaluate(() => { const api = window.ContinuumCreatorAPI; const a = api.addPrimitive("box", { position: [0, 10, 0], dimensions: [60, 20, 40] }); api.selectIds([a.id]); });
    await page.click('[data-studio-tab="blueprint"]');
    await page.selectOption("#blueprintScope", { index: 1 });
    await page.waitForTimeout(300);
    const box = await page.evaluate(() => {
      const lines = [...document.querySelectorAll("#blueprintSheet svg g[stroke='#d9f1ff'] > line")].map(l => ["x1", "y1", "x2", "y2"].map(k => +l.getAttribute(k)));
      const front = lines.filter(l => l[0] > 45 && l[0] < 655 && l[1] > 45 && l[1] < 360);
      const xs = front.flatMap(l => [l[0], l[2]]), ys = front.flatMap(l => [l[1], l[3]]);
      return { minX: Math.min(...xs), maxX: Math.max(...xs), maxY: Math.max(...ys) };
    });
    const click = async (x, y) => {
      const [sx, sy] = await page.evaluate(([px, py]) => { const svg = document.querySelector("#blueprintSheet svg"), p = svg.createSVGPoint(); p.x = px; p.y = py; const q = p.matrixTransform(svg.getScreenCTM()); return [q.x, q.y]; }, [x, y]);
      await page.mouse.click(sx, sy);
    };
    await page.click('[data-blueprint-tool="linear"]');
    // Click slightly off the corners: snapping must land exactly on them.
    await click(box.minX + 1.5, box.maxY - 1.5); await click(box.maxX - 1.5, box.maxY + 1.5); await click((box.minX + box.maxX) / 2, box.maxY + 40);
    const labels = await page.$$eval("#blueprintAnnotations text", nodes => nodes.map(n => n.textContent));
    assert.deepEqual(labels, ["60 model units"], "a 60 mm part measures 60 (scale not yet confirmed)");
    await page.click("#blueprintUndo");
    assert.equal(await page.$$eval("#blueprintAnnotations text", n => n.length), 0);
    await page.click("#blueprintRedo");
    assert.equal(await page.$$eval("#blueprintAnnotations text", n => n.length), 1);
    const download = page.waitForEvent("download");
    await page.click("#blueprintExportPdf");
    const pdf = await require("fs").promises.readFile(await (await download).path(), "latin1");
    assert.ok(pdf.startsWith("%PDF-1.4"));
    assert.match(pdf, /\(60 model units\) Tj/, "the dimension is in the plotted PDF");
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test("Drawing: selections, adjustment/fill/clipped layers composite correctly", async () => {
    const { page, context, errors } = await openPage();
    await openStudio(page, "drawing");
    // 100x60 document: mid-gray background image, a 40x40 white square on its own layer.
    await page.evaluate(() => {
      const s = window.ContinuumDrawingStudio.instance;
      const paint = (w, h, draw) => { const c = document.createElement("canvas"); c.width = w; c.height = h; draw(c.getContext("2d")); return c.toDataURL(); };
      const gray = paint(100, 60, x => { x.fillStyle = "rgb(100,100,100)"; x.fillRect(0, 0, 100, 60); });
      const square = paint(100, 60, x => { x.fillStyle = "#fff"; x.fillRect(10, 10, 40, 40); });
      s.record(); s.document.width = 100; s.document.height = 60;
      const base = s.activeLayer();
      const top = window.ContinuumStudio2D.normalizeLayer({ id: "sq", name: "Square" }, 1);
      s.document.layers = [base, top];
      const img = (id, layerId, href) => ({ id, layerId, type: "image", x1: 0, y1: 0, x2: 100, y2: 60, href, sourceDataUrl: href, opacity: 1, rotation: 0, flipX: false, flipY: false });
      s.document.elements = [img("bg", base.id, gray), img("sq-img", "sq", square)];
      s.document.activeLayerId = "sq"; s.renderAll();
    });
    const sample = () => page.evaluate(async () => {
      const s = window.ContinuumDrawingStudio.instance;
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="60" viewBox="0 0 100 60">${s.documentSvg(false)}</svg>`;
      const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" })), image = await s.loadImageElement(url);
      const c = document.createElement("canvas"); c.width = 100; c.height = 60; const x = c.getContext("2d"); x.drawImage(image, 0, 0);
      const at = (px, py) => [...x.getImageData(px, py, 1, 1).data].slice(0, 3);
      return { inside: at(30, 30), outside: at(80, 30) };
    });
    // Fill layer (red, foreground) clipped to the square: red only inside the square.
    await page.evaluate(() => { document.getElementById("drawingFill").value = "#ff0000"; const s = window.ContinuumDrawingStudio.instance; s.runDrawingCommand("fill-layer"); s.runDrawingCommand("clipping-mask"); });
    let px = await sample();
    assert.deepEqual(px.inside, [255, 0, 0], "clipped fill shows inside its base");
    assert.deepEqual(px.outside, [100, 100, 100], "clipped fill is hidden outside its base");
    // Invert adjustment layer on top inverts everything below.
    await page.evaluate(() => { const s = window.ContinuumDrawingStudio.instance; s.runDrawingCommand("adjustment-layer"); const l = s.activeLayer(); l.adjustments.curves.enabled = false; l.adjustments.invert.enabled = true; s.renderAll(); });
    px = await sample();
    assert.deepEqual(px.inside, [0, 255, 255], "adjustment layer inverts the clipped red");
    assert.deepEqual(px.outside, [155, 155, 155], "adjustment layer inverts the background");
    // Pixel selection + Delete clears through the active layer's mask.
    await page.evaluate(() => { const s = window.ContinuumDrawingStudio.instance; s.document.layers = s.document.layers.filter(l => l.kind === "content"); s.document.activeLayerId = "sq"; s.renderAll(); const S = window.ContinuumStudio2D.Selection; s.setPixelSelection(S.rectSelection(100, 60, 10, 10, 30, 50)); });
    await page.locator("#drawingStudio").click({ position: { x: 5, y: 5 }, trial: true }).catch(() => {});
    await page.evaluate(() => window.ContinuumDrawingStudio.instance.runDrawingCommand("clear-selection-pixels"));
    await page.waitForFunction(() => window.ContinuumDrawingStudio.instance.document.layers.find(l => l.id === "sq").mask.raster);
    const cleared = await page.evaluate(async () => {
      const s = window.ContinuumDrawingStudio.instance;
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="60" viewBox="0 0 100 60">${s.documentSvg(false)}</svg>`;
      const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" })), image = await s.loadImageElement(url);
      const c = document.createElement("canvas"); c.width = 100; c.height = 60; const x = c.getContext("2d"); x.drawImage(image, 0, 0);
      return [[...x.getImageData(20, 30, 1, 1).data].slice(0, 3), [...x.getImageData(40, 30, 1, 1).data].slice(0, 3)];
    });
    assert.deepEqual(cleared[0], [100, 100, 100], "selected part of the square is cleared");
    assert.deepEqual(cleared[1], [255, 255, 255], "unselected part of the square remains");
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test("3D scene: cameras, lights, Outliner, Attribute Editor, combine, sets, shortcuts, Save As", async () => {
    const { page, context, errors } = await openPage();
    await openStudio(page, "main-3d");
    const runMenu = label => page.evaluate(text => {
      const button = [...document.querySelectorAll(".continuumStudioMenuBar.main .csm-item")].find(node => node.firstElementChild?.textContent === text);
      if (!button) throw new Error(`menu item ${text} not found`);
      button.click();
    }, label);
    const api = (fn, arg) => page.evaluate(fn, arg);
    const ids = await api(() => { const a = window.ContinuumCreatorAPI.addPrimitive("box", { position: [-20, 10, 0], dimensions: [20, 20, 20] }); const b = window.ContinuumCreatorAPI.addPrimitive("box", { position: [20, 10, 0], dimensions: [20, 20, 20] }); return [a.id, b.id]; });

    await runMenu("Camera");
    const cam = await api(() => window.ContinuumCreatorAPI.selectedObjects()[0]);
    assert.equal(cam.rig.kind, "camera");
    assert.equal(await page.$eval("#sceneToolsPanel", n => n.getAttribute("aria-hidden")), "false", "Attribute Editor opens for the new camera");
    await runMenu("Spot light");
    await runMenu("Use scene lights");
    assert.equal(await api(() => window.ContinuumCreatorAPI.viewport().sceneLightUniforms().count), 1);

    // Look Through returns to the camera's angle after orbiting away.
    await api(id => { const api = window.ContinuumCreatorAPI; api.viewport().setView("front"); api.selectIds([id]); }, cam.id);
    await runMenu("Look through selected camera");
    const view = await api(() => { const c = window.ContinuumCreatorAPI.viewport().camera; return { target: c.target, d: c.distance, yaw: c.yaw, pitch: c.pitch }; });
    const eye = [view.target[0] + view.d * Math.cos(view.pitch) * Math.sin(view.yaw), view.target[1] + view.d * Math.sin(view.pitch), view.target[2] + view.d * Math.cos(view.pitch) * Math.cos(view.yaw)];
    eye.forEach((v, i) => assert.ok(Math.abs(v - cam.position[i]) < 1e-6, "eye matches the camera"));

    // Outliner: double-click renames; Attribute Editor edits translate.
    await runMenu("Outliner");
    await page.dblclick(`#sceneToolsPanel [data-st-row="${ids[0]}"] .stName`);
    await page.fill("#stRename", "Left Block");
    await page.keyboard.press("Enter");
    assert.equal(await api(id => window.ContinuumCreatorAPI.objectById(id).name, ids[0]), "Left Block");
    await page.click(`#sceneToolsPanel [data-st-row="${ids[0]}"]`);
    await runMenu("Properties");
    const x = page.locator('#sceneToolsPanel [data-st-attr="position"][data-st-index="0"]');
    await x.fill("-35");
    await x.press("Tab");
    assert.equal(await api(id => window.ContinuumCreatorAPI.objectById(id).position[0], ids[0]), -35);

    // Selection set, Select Similar, then Combine in one undoable step.
    await api(ids => window.ContinuumCreatorAPI.selectIds(ids), ids);
    await runMenu("Saved selections…");
    await page.fill("#stSetName", "Blocks");
    await page.click('[data-st-action="save-set"]');
    await api(() => window.ContinuumCreatorAPI.selectIds([]));
    await page.click("#sceneToolsPanel [data-st-set]");
    assert.deepEqual((await api(() => window.ContinuumCreatorAPI.selectedIds())).sort(), ids.slice().sort());
    await api(id => window.ContinuumCreatorAPI.selectIds([id]), ids[0]);
    await runMenu("Select similar shapes");
    assert.ok((await api(() => window.ContinuumCreatorAPI.selectedIds())).length >= 2);
    await api(ids => window.ContinuumCreatorAPI.selectIds(ids), ids);
    const before = await api(() => window.ContinuumCreatorAPI.scene().length);
    await runMenu("Join meshes without cutting");
    assert.equal(await api(() => window.ContinuumCreatorAPI.scene().length), before - 1);
    await page.click("#undoCreator");
    assert.equal(await api(() => window.ContinuumCreatorAPI.scene().length), before, "one Undo restores both originals");

    // Rebind Freeze Transforms and use the new shortcut.
    await api(id => { const api = window.ContinuumCreatorAPI; api.replaceObject(id, { ...api.objectById(id), rotation: [0, 30, 0] }); api.selectIds([id]); }, ids[1]);
    await api(() => window.ContinuumProfessionalStudioMenus.shortcuts.set("main-3d", "Arrange › Freeze transforms", "Ctrl+Alt+F"));
    assert.ok(await page.evaluate(() => [...document.querySelectorAll(".continuumStudioMenuBar.main .csm-shortcut")].some(n => n.textContent === "Ctrl+Alt+F")), "menu shows the new shortcut");
    await page.mouse.click(800, 980);
    await api(id => window.ContinuumCreatorAPI.selectIds([id]), ids[1]);
    await page.keyboard.press("Control+Alt+f");
    assert.deepEqual(await api(id => window.ContinuumCreatorAPI.objectById(id).rotation, ids[1]), [0, 0, 0]);
    await api(() => window.ContinuumProfessionalStudioMenus.shortcuts.reset());

    // Docs open from the Help menu; Save As carries cameras and lights.
    await runMenu("List of every tool…");
    assert.ok(await page.$eval("#sceneToolsDialog", n => n.textContent.includes("Model")));
    await page.keyboard.press("Escape");
    await runMenu("Save project as…");
    await page.fill("#stSaveAsName", "Scene Copy");
    await Promise.all([page.waitForURL(/project=/, { timeout: 20000 }), page.click("#stSaveAsGo")]);
    await page.waitForTimeout(1500);
    const copy = await api(() => ({ name: window.ContinuumCreatorAPI.projectName(), rigs: window.ContinuumCreatorAPI.scene().filter(o => o.primitive === "rig").map(o => o.rig.kind).sort() }));
    assert.equal(copy.name, "Scene Copy");
    assert.deepEqual(copy.rigs, ["camera", "light"]);
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test("Animation: keys, scrub, graph-editor drag with one undo, layers, playblast, animated glTF", async () => {
    const { page, context, errors } = await openPage();
    await openStudio(page, "main-3d");
    await page.selectOption(".continuumStudioMenuBar.main .csm-menuSet", "Animation");
    const runMenu = label => page.evaluate(text => {
      const button = [...document.querySelectorAll(".continuumStudioMenuBar.main .csm-item")].find(node => node.firstElementChild?.textContent === text);
      if (!button) throw new Error(`menu item ${text} not found`);
      button.click();
    }, label);
    const id = await page.evaluate(() => { const api = window.ContinuumCreatorAPI; const o = api.addPrimitive("box", { position: [0, 10, 0], dimensions: [20, 20, 20] }); api.selectIds([o.id]); return o.id; });
    const shownX = () => page.evaluate(id => window.ContinuumCreatorAPI.viewport().creatorScene.find(o => o.id === id).position[0], id);

    await runMenu("Time slider");
    await page.evaluate(() => window.ContinuumAnimation.setTime(1));
    await page.mouse.click(700, 300); // focus the canvas area without selecting
    await page.evaluate(id => window.ContinuumCreatorAPI.selectIds([id]), id);
    await page.keyboard.press("s");
    await page.evaluate(() => window.ContinuumAnimation.setTime(25));
    await page.evaluate(id => { const api = window.ContinuumCreatorAPI; api.replaceObject(id, { ...api.objectById(id), position: [80, 10, 0] }); api.selectIds([id]); }, id);
    await runMenu("Set key");
    await page.evaluate(() => window.ContinuumAnimation.setTime(13));
    const mid = await shownX();
    assert.ok(mid > 20 && mid < 60, `frame 13 is between the keys (x=${mid})`);
    assert.deepEqual(await page.evaluate(id => window.ContinuumCreatorAPI.objectById(id).position, id), [80, 10, 0], "rest pose is not overwritten");

    // Graph Editor: drag the frame-25 Translate X key down by about 40 units; one Undo reverts it.
    await runMenu("Graph editor");
    for (const other of ["ty", "tz", "rx", "ry", "rz", "sx", "sy", "sz"]) await page.evaluate(([id, ch]) => { const box = document.querySelector(`[data-curve="${id}|base|${ch}"]`); if (box?.checked) box.click(); }, [id, other]);
    await page.click('#animWindow [data-anim-cmd="frame"]');
    const pos = await page.evaluate(() => document.getElementById("animCanvas").getBoundingClientRect().toJSON());
    const { x: kx, y: ky } = await page.evaluate(id => window.ContinuumAnimation.graphPoint(id, "base", "tx", 25), id);
    await page.mouse.move(kx, ky);
    await page.mouse.down();
    await page.mouse.move(kx, ky + pos.height * 0.25, { steps: 5 });
    await page.mouse.up();
    const dragged = await page.evaluate(id => window.ContinuumCreatorAPI.objectById(id).anim.layers.base.tx.find(k => k.t === 25)?.v, id);
    assert.ok(dragged < 70 && dragged > 20, `key value dragged down (now ${dragged})`);
    await page.click("#undoCreator");
    assert.equal(await page.evaluate(id => window.ContinuumCreatorAPI.objectById(id).anim.layers.base.tx.find(k => k.t === 25)?.v, id), 80, "one Undo restores the key");

    // Additive layer offsets Y; muting removes it.
    await runMenu("Animation layers");
    await page.click('[data-layer-add="additive"]');
    await page.evaluate(() => window.ContinuumAnimation.setTime(13));
    await page.evaluate(id => window.ContinuumAnimation.keyObjects([id], { channels: ["ty"], silent: true }), id);
    await page.evaluate(id => { const api = window.ContinuumCreatorAPI; const o = api.objectById(id); const layer = Object.keys(o.anim.layers).find(k => k !== "base"); o.anim.layers[layer].ty[0].v = 5; api.replaceObject(id, o); api.selectIds([id]); window.ContinuumAnimation.setTime(13); }, id);
    const y = () => page.evaluate(id => window.ContinuumCreatorAPI.viewport().creatorScene.find(o => o.id === id).position[1], id);
    assert.ok(Math.abs((await y()) - 15) < 1e-6, "additive layer adds 5");
    await page.click("[data-layer-mute]:not([disabled])");
    await page.evaluate(() => window.ContinuumAnimation.setTime(13));
    assert.ok(Math.abs((await y()) - 10) < 1e-6, "muted layer removed");

    // Playback advances frames; Alt+V stops.
    await page.evaluate(() => window.ContinuumAnimation.setTime(1));
    await page.keyboard.press("Alt+v");
    await page.waitForFunction(() => window.ContinuumAnimation.time() > 3, null, { timeout: 10000 });
    await page.keyboard.press("Alt+v");
    assert.equal(await page.evaluate(() => window.ContinuumAnimation.isPlaying()), false, "Alt+V stops playback");

    // Animated glTF from File › Export glTF, and a playblast video.
    const [file] = await Promise.all([page.waitForEvent("download"), runMenu("Export animated glTF")]);
    const bytes = await require("fs").promises.readFile(await file.path());
    const parsed = require("../CONTINUUM SYSTEM/continuum/gltf-export.js").parseGlb(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    assert.equal(parsed.json.animations?.[0]?.channels.length, 3);
    await page.evaluate(() => { const a = window.ContinuumAnimation, s = a.settings(); s.start = 1; s.end = 6; });
    await page.fill("#animEnd", "6");
    await page.press("#animEnd", "Tab");
    const [clip] = await Promise.all([page.waitForEvent("download", { timeout: 30000 }), runMenu("Playblast")]);
    assert.match(clip.suggestedFilename(), /playblast-1-6\.webm$/);
    assert.ok((await require("fs").promises.stat(await clip.path())).size > 1000);
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test("Rigging: joint tool, humanoid + IK, bind skin deforms, paint weights, constraints", async () => {
    const { page, context, errors } = await openPage();
    await openStudio(page, "main-3d");
    await page.selectOption(".continuumStudioMenuBar.main .csm-menuSet", "Rigging");
    const runMenu = label => page.evaluate(text => {
      const button = [...document.querySelectorAll(".continuumStudioMenuBar.main .csm-item")].find(node => node.firstElementChild?.textContent === text);
      if (!button) throw new Error(`menu item ${text} not found`);
      button.click();
    }, label);
    const count = kind => page.evaluate(k => window.ContinuumCreatorAPI.scene().filter(o => o.rig?.kind === k).length, kind);

    // Joint Tool: three clicks make a three-joint chain.
    await page.evaluate(() => window.ContinuumCreatorAPI.selectIds([]));
    await runMenu("Create joints");
    const box = await page.$eval("#designCanvas", n => n.getBoundingClientRect().toJSON());
    for (const dx of [-120, 0, 120]) await page.mouse.click(box.x + box.width / 2 + dx, box.y + box.height / 2);
    await page.keyboard.press("Enter");
    const chain = await page.evaluate(() => window.ContinuumCreatorAPI.scene().filter(o => o.rig?.kind === "joint").map(j => ({ id: j.id, parent: j.rig.parent })));
    assert.equal(chain.length, 3);
    assert.equal(chain[1].parent, chain[0].id);
    assert.equal(chain[2].parent, chain[1].id);

    // Humanoid fitted to a tall mesh, bound with automatic weights.
    const mesh = await page.evaluate(() => { const api = window.ContinuumCreatorAPI; const o = api.addPrimitive("box", { position: [200, 85, 0], dimensions: [50, 170, 24] }); api.selectIds([o.id]); window.ContinuumSceneTools.run("freeze-transforms"); api.selectIds([o.id]); return o.id; });
    await runMenu("Humanoid skeleton (with IK)");
    assert.equal(await count("joint"), 27);
    assert.equal(await count("ik"), 4);
    await page.evaluate(id => { const api = window.ContinuumCreatorAPI; const hips = api.scene().find(o => o.name === "Hips"); api.selectIds([id, hips.id]); }, mesh);
    await runMenu("Bind skin");
    assert.ok(await page.evaluate(id => window.ContinuumCreatorAPI.objectById(id).skin?.joints.length === 24, mesh));
    const shown = () => page.evaluate(id => window.ContinuumCreatorAPI.viewport().creatorScene.find(o => o.id === id).mesh.positions.slice(), mesh);
    const before = await shown();
    await page.evaluate(() => { const api = window.ContinuumCreatorAPI; const ik = api.scene().find(o => o.name === "LeftLeg_IK"); api.replaceObject(ik.id, { ...ik, position: [ik.position[0], ik.position[1] + 40, ik.position[2] + 30] }); });
    const after = await shown();
    assert.ok(after.some((v, i) => Math.abs(v - before[i]) > 0.01), "moving the leg IK deforms the skinned mesh");

    // Paint: a full-strength stroke on one vertex for the Hips influence.
    await page.evaluate(id => window.ContinuumCreatorAPI.selectIds([id]), mesh);
    // Frame the model: a corner behind the camera has no place on screen to paint.
    await page.evaluate(() => window.ContinuumCreatorAPI.viewport().fit());
    await page.waitForTimeout(300);
    await runMenu("Paint skin weights");
    const painted = await page.evaluate(id => {
      const RS = window.ContinuumRigStudio, api = window.ContinuumCreatorAPI, v = api.viewport(), o = api.objectById(id);
      RS.setPaint({ joint: 0, mode: "replace", value: 1, radius: 30 });
      const shownObj = v.creatorScene.find(x => x.id === id), world = window.ContinuumRigKernel.worldVertices(shownObj), m = v.viewProj, r = v.canvas.getBoundingClientRect();
      const p = world[0], x = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], y = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
      const before = window.ContinuumRigKernel.weightOf(o.skin.weights[0], 0);
      RS.stroke(r.left + (x / w * 0.5 + 0.5) * r.width, r.top + (1 - (y / w * 0.5 + 0.5)) * r.height);
      return [before, window.ContinuumRigKernel.weightOf(api.objectById(id).skin.weights[0], 0)];
    }, mesh);
    assert.ok(painted[1] > 0.99 && painted[1] > painted[0], `painted weight ${painted}`);
    await page.keyboard.press("Escape");

    // Point constraint from the menu: target first, driven last.
    const ids = await page.evaluate(() => { const api = window.ContinuumCreatorAPI; const a = api.addPrimitive("sphere", { position: [-80, 20, 0], dimensions: [10, 10, 10] }); const b = api.addPrimitive("box", { position: [-40, 20, 0], dimensions: [6, 6, 6] }); api.selectIds([a.id, b.id]); return [a.id, b.id]; });
    await runMenu("Point constraint");
    await page.evaluate(id => { const api = window.ContinuumCreatorAPI; api.replaceObject(id, { ...api.objectById(id), position: [-80, 60, 0] }); }, ids[0]);
    const followed = await page.evaluate(id => window.ContinuumCreatorAPI.viewport().creatorScene.find(o => o.id === id).position, ids[1]);
    assert.deepEqual(followed.map(v => Math.round(v)), [-40, 60, 0], "constrained box keeps its offset and follows");
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test("Laptop screen (1143×705): readable type, nothing off-screen, menus and canvas fit", async () => {
    const context = await browser.newContext({ viewport: { width: 1143, height: 705 } });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(`${server.baseUrl}/continuum`, { waitUntil: "networkidle" });
    const smallText = () => page.evaluate(() => {
      const out = [];
      for (const n of document.querySelectorAll("body *")) {
        if (![...n.childNodes].some(c => c.nodeType === 3 && c.textContent.trim())) continue;
        const r = n.getBoundingClientRect();
        if (!r.width || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
        let p = n, hidden = false;
        while (p && p !== document.body) { const st = getComputedStyle(p); if (st.display === "none" || st.visibility === "hidden" || +st.opacity === 0) { hidden = true; break; } p = p.parentElement; }
        if (!hidden && parseFloat(getComputedStyle(n).fontSize) < 10) out.push(`${n.tagName}.${n.className}: ${n.textContent.trim().slice(0, 30)}`);
      }
      return out;
    });
    assert.deepEqual(await smallText(), [], "home text under 10 px");
    await page.click('[data-studio-tab="model"]');
    await page.waitForTimeout(700);
    assert.deepEqual(await smallText(), [], "3D text under 10 px");
    const layout = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inspector: document.querySelector(".workspace>.inspector").getBoundingClientRect().right, top: [...document.querySelectorAll(".topbar>.topStatus button")].filter(b => b.offsetParent).map(b => b.getBoundingClientRect().right) }));
    assert.ok(layout.scroll <= 1143 && layout.inspector <= 1143, JSON.stringify(layout));
    assert.ok(layout.top.every(x => x <= 1143), "top bar buttons on screen");
    await page.click('.continuumStudioMenuBar.main .csm-menuLabel:text-is("Help")');
    const panel = await page.$eval(".continuumStudioMenuBar.main .csm-menu.open > .csm-menuPanel", n => n.getBoundingClientRect().toJSON());
    assert.ok(panel.left >= 0 && panel.right <= 1143 && panel.height > 40, `Help menu on screen: ${JSON.stringify(panel)}`);
    await page.keyboard.press("Escape");
    await page.click('[data-studio-tab="draw"]');
    await page.waitForTimeout(800);
    assert.deepEqual(await smallText(), [], "Drawing text under 10 px");
    await page.click("#drawingFit");
    const fit = await page.evaluate(() => { const a = document.querySelector(".drawingArtboard").getBoundingClientRect(), v = document.getElementById("drawingViewport").getBoundingClientRect(); return { dx: (a.left + a.right) / 2 - (v.left + v.right) / 2, dy: (a.top + a.bottom) / 2 - (v.top + v.bottom) / 2, inside: a.left >= v.left - 1 && a.right <= v.right + 1 }; });
    assert.ok(Math.abs(fit.dx) < 2 && Math.abs(fit.dy) < 2 && fit.inside, `artboard centered after Fit: ${JSON.stringify(fit)}`);
    assert.equal(await page.$$eval(".drawingQuickNav", n => n.filter(x => getComputedStyle(x).display !== "none").length), 0, "single zoom bar");
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test("everyday tools: find, save, copy and paste, nudge, right-click, hide, lock and rename", async () => {
    const { page, context, errors } = await openPage();
    await openStudio(page, "main-3d");
    const scene = () => page.evaluate(() => window.ContinuumCreatorAPI.scene());
    const id = await page.evaluate(() => window.ContinuumCreatorAPI.addPrimitive("box", { dimensions: [40, 20, 30] }).id);
    assert.deepEqual((await scene())[0].position, [0, 10, 0], "a first shape stands on the ground in the middle");
    await page.mouse.click(800, 985);

    await page.keyboard.press("Control+c"); await page.keyboard.press("Control+v");
    let rows = await scene();
    assert.equal(rows.length, 2); assert.notEqual(rows[1].id, id); assert.deepEqual(rows[1].position, [10, 10, 10]);
    await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowRight"); await page.keyboard.press("Shift+ArrowUp"); await page.keyboard.press("PageUp");
    assert.deepEqual((await scene())[1].position, [12, 11, 0]);
    await page.keyboard.press("Control+z");
    assert.deepEqual((await scene())[1].position, [10, 10, 10], "a run of nudges is one undo");
    await page.keyboard.press("Control+x");
    assert.equal((await scene()).length, 1);
    await page.keyboard.press("Control+v");
    assert.deepEqual((await scene())[1].position, [10, 10, 10], "cut then paste puts it back where it was");
    await page.keyboard.press("h");
    assert.equal((await scene())[1].visible, false);
    await page.keyboard.press("Shift+H");
    assert.equal((await scene())[1].visible, true);

    // Right-click selects the part under the pointer; a right-drag still pans.
    await page.evaluate(first => { const api = window.ContinuumCreatorAPI; api.selectIds([]); api.viewport().fit(); }, id);
    await page.waitForTimeout(200);
    const view = await page.locator("#designCanvas").boundingBox(), middle = [view.x + view.width / 2, view.y + view.height / 2];
    await page.mouse.click(...middle, { button: "right" });
    await page.waitForSelector("#everydayMenu");
    assert.equal(await page.evaluate(() => window.ContinuumCreatorAPI.selectedIds().length), 1);
    await page.click('#everydayMenu button:has-text("Lock")');
    assert.equal((await scene()).filter(row => row.locked).length, 1);
    await page.mouse.move(...middle); await page.mouse.down({ button: "right" }); await page.mouse.move(middle[0] + 60, middle[1] + 20, { steps: 4 }); await page.mouse.up({ button: "right" });
    await page.waitForTimeout(100);
    assert.equal(await page.$("#everydayMenu"), null);

    // Rename in the parts list.
    await page.evaluate(() => document.querySelector("#toolObjects").click());
    await page.dblclick(`[data-object-row="${id}"] .objectName`);
    await page.fill(".objectRename", "Base plate"); await page.keyboard.press("Enter");
    assert.equal((await scene())[0].name, "Base plate");

    // One press saves; nothing is left to approve.
    await page.keyboard.press("Control+s");
    await page.waitForFunction(() => !window.ContinuumCreatorAPI.hasUnsaved());
    assert.equal((await page.textContent("#guidedNext")).trim(), "Saved");

    // Ctrl+K finds a tool by an everyday word and opens the studio it lives in.
    await page.keyboard.press("Control+k"); await page.keyboard.type("drill a hole");
    assert.match(await page.textContent("#everydayOverlay .etRow.active"), /^Hole/);
    await page.keyboard.press("Escape");
    assert.equal(await page.$("#everydayOverlay"), null);
    await page.keyboard.press("Control+k"); await page.keyboard.type("canvas width");
    assert.match(await page.textContent("#everydayOverlay .etRow.active"), /Draw/);
    await page.keyboard.press("Enter"); await page.waitForTimeout(400);
    assert.equal(await page.evaluate(() => document.body.dataset.activeStudio), "draw");
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test("unsaved work is offered back after the page closes", async () => {
    const { page, context, errors } = await openPage();
    page.on("dialog", dialog => dialog.accept());
    const before = await page.evaluate(() => window.ContinuumCreatorAPI.scene().length);
    assert.equal(await page.$("#recoveryBanner"), null);
    await openStudio(page, "main-3d");
    await page.evaluate(() => { window.ContinuumCreatorAPI.addPrimitive("cone", { name: "Lost cone" }); return window.ContinuumEveryday.keepDraft(); });
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector("#recoveryBanner");
    assert.equal(await page.evaluate(() => window.ContinuumCreatorAPI.scene().length), before);
    await page.click("#recoveryBanner [data-restore]");
    await page.waitForFunction(n => window.ContinuumCreatorAPI.scene().length === n + 1, before);
    assert.ok(await page.evaluate(() => window.ContinuumCreatorAPI.scene().some(row => row.name === "Lost cone") && window.ContinuumCreatorAPI.hasUnsaved()));
    await page.keyboard.press("Control+s");
    await page.waitForFunction(() => !window.ContinuumCreatorAPI.hasUnsaved());
    await page.evaluate(() => window.ContinuumEveryday.keepDraft());
    await page.reload({ waitUntil: "networkidle" }); await page.waitForTimeout(1200);
    assert.equal(await page.$("#recoveryBanner"), null, "saved work is not offered again");
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test("menus show only working tools, screw holes cut to size, and the print check reads the model", async () => {
    const { page, context, errors } = await openPage();
    await openStudio(page, "main-3d");
    assert.equal(await page.$$eval(".csm-item.planned", nodes => nodes.length), 0);
    assert.deepEqual(await page.$$eval(".csm-menu", nodes => nodes.filter(n => !n.querySelector(".csm-item")).map(n => n.textContent)), [], "no empty menus");
    await page.evaluate(() => { localStorage.setItem("continuum.preferences.v1", JSON.stringify({ showPlanned: true })); window.ContinuumProfessionalStudioMenus.refresh(); });
    assert.ok(await page.$$eval(".csm-item.planned", nodes => nodes.length) > 50, "Preferences can show the rest");
    await page.evaluate(() => { const api = window.ContinuumCreatorAPI; const box = api.addPrimitive("box", { dimensions: [40, 20, 30], position: [0, 10, 200] }); api.mutateScene(rows => rows.forEach(row => { if (row.id !== box.id) row.visible = false; }), { selection: [box.id] }); });
    await page.click("#toolHole");
    await page.selectOption("#holeScrew", "m5"); await page.selectOption("#holeHead", "counterbore");
    assert.deepEqual(await page.evaluate(() => ["holeDiameter", "holeHeadDiameter", "holeHeadDepth"].map(id => Number(document.getElementById(id).value))), [5.5, 10, 5.4]);
    await page.click("#holeCut");
    const feature = await page.evaluate(() => window.ContinuumCreatorAPI.selectedObjects()[0].feature);
    assert.equal(feature.head.type, "counterbore"); assert.equal(feature.diameter_mm, 5.5);
    await page.evaluate(() => window.ContinuumEveryday.run("print-check"));
    const report = await page.textContent("#everydayOverlay");
    assert.match(report, /40 × 30 × 20 mm/); assert.match(report, /model is sealed/); assert.match(report, /fits a 220/);
    await page.fill('[data-bed="0"]', "30"); await page.fill('[data-bed="1"]', "30");
    assert.match(await page.textContent("#everydayOverlay"), /too big/);
    await page.keyboard.press("Escape");
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test("a sketch saves to a file, clears, and opens again; a drawing prints", async () => {
    const { page, context, errors } = await openPage();
    await openStudio(page, "main-3d");
    await page.evaluate(() => document.querySelector('[data-scene-command="sketch-ground"]')?.click() ?? null);
    await page.evaluate(() => { const studio = window.ContinuumSketchStudio.instance; if (!studio.isOpen()) studio.open({ open_plane: true, label: "Ground", center: [0, 0, 0], normal: [0, 1, 0] }); studio.addEntity({ type: "circle", c: [0, 0], r: 12 }); });
    const [file] = await Promise.all([page.waitForEvent("download"), page.evaluate(() => window.ContinuumEveryday.run("sketch-save"))]);
    assert.match(file.suggestedFilename(), /\.sketch\.json$/);
    const saved = await file.path();
    await page.evaluate(() => window.ContinuumEveryday.run("sketch-new"));
    assert.equal(await page.evaluate(() => window.ContinuumSketchStudio.instance.sketch.entities.length), 0);
    await page.evaluate(() => window.ContinuumEveryday.run("sketch-open"));
    await page.setInputFiles("#sketchFileInput", saved);
    await page.waitForFunction(() => window.ContinuumSketchStudio.instance.sketch.entities.length === 1);
    assert.equal(await page.evaluate(() => window.ContinuumSketchStudio.instance.sketch.entities[0].r), 12);
    const printed = await page.evaluate(async () => {
      let html = "", printed = 0; window.open = () => ({ document: { write: text => { html += text; }, close() {} }, focus() {}, print() { printed += 1; } });
      window.ContinuumEveryday.run("draw-print"); await new Promise(done => setTimeout(done, 400)); return { html: html.slice(0, 2000), printed };
    });
    assert.equal(printed.printed, 1); assert.match(printed.html, /<svg/);
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test("a PSD opens in Draw with its layers, survives a restart, and loads into Image Forge", async () => {
    const { page, context, errors } = await openPage();
    page.on("dialog", dialog => dialog.accept());
    await openStudio(page, "drawing");
    const file = { name: "sample.psd", mimeType: "", buffer: Buffer.from(require("./psd-sample").samplePsd()) };
    await page.setInputFiles("#drawingImageFile", file);
    await page.waitForFunction(() => /^Opened sample\.psd with 4 layers/.test(document.querySelector("#notice").textContent));
    const read = () => page.evaluate(() => { const d = window.ContinuumDrawingStudio.instance.document; return { size: [d.width, d.height], layers: d.layers.map(l => [l.name, l.kind, l.visible, l.blendMode, Boolean(l.mask.raster), d.layers.find(p => p.id === l.parentId)?.name || null]) }; });
    const opened = await read();
    assert.deepEqual(opened, { size: [8, 6], layers: [["Paper", "content", true, "normal", false, null], ["Parts", "group", true, "normal", false, null], ["Red ✓", "content", true, "multiply", true, "Parts"], ["Blue", "content", false, "normal", false, "Parts"]] });
    // Too big for the quick store: it goes to the database and comes back.
    await page.evaluate(() => { const s = window.ContinuumDrawingStudio.instance; s.document.elements[0].sourceDataUrl = "x".repeat(6e6); s.save(); });
    await page.waitForTimeout(1500);
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForFunction(() => window.ContinuumDrawingStudio.instance.document.layers.length === 4);
    assert.deepEqual(await read(), opened);
    const flat = await page.evaluate(async bytes => { const f = await window.ContinuumPsd.flatten(new File([Uint8Array.from(bytes)], "front.psd")); return [f.name, f.type, f.size > 50]; }, [...file.buffer]);
    assert.deepEqual(flat, ["front.png", "image/png", true]);
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test("the pen draws a custom shape with corners and curves and turns it into a solid", async () => {
    const { page, context, errors } = await openPage();
    await openStudio(page, "main-3d");
    await page.click("#toolAdd"); await page.click("#addCustomShape"); await page.waitForTimeout(700); // the sketch window slides open
    assert.equal(await page.evaluate(() => window.ContinuumSketchStudio.instance.tool), "pen");
    const box = await page.evaluate(() => window.ContinuumSketchStudio.instance.canvas.getBoundingClientRect().toJSON()), at = (x, y) => [box.x + box.width / 2 + x * 5, box.y + box.height / 2 - y * 5];
    const click = p => page.mouse.click(...p);
    await click(at(-20, -10)); await click(at(20, -10));
    await click(at(30, 30)); await page.keyboard.press("Backspace");
    await page.mouse.move(...at(20, 10)); await page.mouse.down(); await page.mouse.move(...at(10, 24), { steps: 5 }); await page.mouse.up();
    await click(at(-20, 10)); await click(at(-20, -10));
    const sketch = await page.evaluate(() => { const s = window.ContinuumSketchStudio.instance; return { types: s.sketch.entities.map(e => e.type), closed: s.lastSolve.closed_profiles, pen: s.pen.length }; });
    assert.deepEqual(sketch, { types: ["line", "spline", "spline", "line"], closed: 1, pen: 0 });
    await page.keyboard.press("Control+z");
    assert.equal(await page.evaluate(() => window.ContinuumSketchStudio.instance.sketch.entities.length), 0, "one Undo takes the whole shape back");
    await page.keyboard.press("Control+y");
    await page.click("#studioCreateFeature");
    await page.waitForFunction(() => window.ContinuumCreatorAPI.scene().length > 0);
    const solid = await page.evaluate(() => { const row = window.ContinuumCreatorAPI.scene().at(-1); return { size: row.dimensions, sealed: window.ContinuumCSG.watertightTriangles(window.ContinuumCSG.sceneGeometry([row])).integrity.watertight }; });
    assert.ok(solid.sealed && solid.size[0] >= 39.9 && Math.max(solid.size[1], solid.size[2]) > 22, JSON.stringify(solid));
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test("reference pictures line up, drag, resize, save, and stay out of exports", async () => {
    const { page, context, errors } = await openPage();
    await openStudio(page, "main-3d");
    const picture = (w, h, x, y, bw, bh) => page.evaluate(([w, h, x, y, bw, bh]) => { const c = document.createElement("canvas"); c.width = w; c.height = h; const g = c.getContext("2d"); g.fillStyle = "#246"; g.fillRect(x, y, bw, bh); return c.toDataURL("image/png").split(",")[1]; }, [w, h, x, y, bw, bh]);
    const files = []; for (const [name, ...size] of [["front.png", 200, 300, 40, 30, 100, 240], ["right.png", 400, 400, 100, 100, 100, 200], ["back.png", 150, 260, 30, 10, 100, 240]]) files.push({ name, mimeType: "image/png", buffer: Buffer.from(await picture(...size), "base64") });
    await page.evaluate(() => document.querySelector("#openReferencePictures").click());
    await page.setInputFiles("#referenceFiles", files);
    await page.waitForFunction(() => window.ContinuumCreatorAPI.scene().filter(o => o.rig?.kind === "reference").length === 3);
    const rows = () => page.evaluate(() => window.ContinuumCreatorAPI.scene().filter(o => o.rig?.kind === "reference").map(o => ({ id: o.id, view: o.rig?.view, position: o.position, dimensions: o.dimensions, tall: o.rig ? o.dimensions[1] * o.rig.subject.h : 0 })));
    const first = await rows(); assert.ok(Math.max(...first.map(row => row.tall)) - Math.min(...first.map(row => row.tall)) < .01, "one shared height");
    const front = first.find(row => row.view === "front");
    assert.deepEqual(first.map(row => row.view), ["front", "right", "back"]);
    await page.evaluate(() => { const box = document.querySelector('[data-rp-set="height"]'); box.value = "200"; box.dispatchEvent(new Event("change", { bubbles: true })); });
    front.position = (await rows()).find(row => row.id === front.id).position;
    // The picture is really drawn, in Front view and not from behind.
    const shows = async view => { await page.click(`.viewControls [data-view="${view}"]`); await page.waitForTimeout(400); return page.evaluate(() => { const v = window.ContinuumCreatorAPI.viewport(); return v.objects.filter(o => o.reference && v.facesCamera(o) && v.pictures.get(o.reference.image)?.texture).map(o => o.reference.view); }); };
    assert.deepEqual(await shows("front"), ["front"]); assert.deepEqual(await shows("back"), ["back"]); assert.deepEqual(await shows("right"), ["right"]);
    // A part in front does not stop the chosen picture from being dragged; it follows the pointer exactly.
    await page.evaluate(() => window.ContinuumCreatorAPI.mutateScene(s => { s.push({ id: "body", name: "Body", primitive: "box", position: [0, 100, 0], rotation: [0, 0, 0], dimensions: [200, 200, 30], visible: true, operation: "add", color: [.4, .6, .9, 1] }); }, {}));
    await page.click(`[data-rp-row="${front.id}"] [data-rp="look"]`);
    const at = await page.evaluate(() => { const v = window.ContinuumCreatorAPI.viewport(), r = v.canvas.getBoundingClientRect(), a = v.project([30, 60, 0]), b = v.project([50, 90, 0]); return [[r.left + a.x, r.top + a.y], [r.left + b.x, r.top + b.y]]; });
    await page.mouse.move(...at[0]); await page.mouse.down(); await page.mouse.move(...at[1], { steps: 5 }); await page.mouse.up();
    const moved = (await rows()).find(row => row.id === front.id), body = await page.evaluate(() => window.ContinuumCreatorAPI.objectById("body"));
    assert.ok(Math.abs(moved.position[0] - front.position[0] - 20) < 1.1 && Math.abs(moved.position[1] - front.position[1] - 30) < 1.1, JSON.stringify([front, moved]));
    assert.deepEqual(body.position, [0, 100, 0]);
    await page.fill(`[data-rp-row="${front.id}"] [data-rp-set="size"]`, "250"); await page.keyboard.press("Tab");
    const sized = (await rows()).find(row => row.id === front.id);
    assert.ok(Math.abs(sized.tall - 250) < .1 && Math.abs(sized.dimensions[0] / sized.dimensions[1] - 200 / 300) < 1e-3);
    await page.click('[data-rp="swap"]'); assert.equal((await rows())[1].view, "left");
    await page.click('[data-rp="align"]');
    const tall = (await rows()).filter(row => row.view).map(row => row.tall); assert.ok(Math.max(...tall) - Math.min(...tall) < .01);
    const solids = await page.evaluate(() => window.ContinuumCSG.sceneGeometry(window.ContinuumCreatorAPI.scene().filter(o => o.rig || o.id === "body")).world_bounds); assert.ok(solids.max[0] <= 100.01 && solids.max[2] <= 15.01, "pictures are not part of the model");
    await page.keyboard.press("Control+s"); await page.waitForFunction(() => !window.ContinuumCreatorAPI.hasUnsaved());
    await page.reload({ waitUntil: "networkidle" });
    assert.equal((await rows()).length, 3);
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test("a line drawing becomes separate parts, one for each area between the lines", async () => {
    const { page, context, errors } = await openPage();
    await openStudio(page, "image-forge");
    const draw = (w, lines) => page.evaluate(([w, lines]) => { const c = document.createElement("canvas"); c.width = w + 40; c.height = 340; const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, 340); g.strokeStyle = "#235"; g.lineWidth = 3; g.strokeRect(20, 20, w, 300); for (const y of lines) { g.beginPath(); g.moveTo(20, y); g.lineTo(20 + w, y); g.stroke(); } return c.toDataURL("image/png").split(",")[1]; }, [w, lines]);
    const files = []; for (const [name, w, lines] of [["front.png", 200, [120, 220]], ["side.png", 100, []]]) files.push({ name, mimeType: "image/png", buffer: Buffer.from(await draw(w, lines), "base64") });
    const before = await page.evaluate(() => window.ContinuumCreatorAPI.scene().length);
    await page.setInputFiles("#imageFrontInput", files);
    await page.waitForFunction(() => /Loaded/.test(document.querySelector("#notice").textContent), null, { timeout: 60000 });
    await page.evaluate(() => document.querySelector("#imageForgeCommit").click());
    await page.waitForFunction(n => window.ContinuumCreatorAPI.scene().length > n, before, { timeout: 60000 });
    const parts = await page.evaluate(n => window.ContinuumCreatorAPI.scene().slice(n).map(o => [o.name, window.ContinuumCSG.watertightTriangles(window.ContinuumCSG.sceneGeometry([o])).integrity.watertight]), before);
    assert.deepEqual(parts, [["Part 1", true], ["Part 2", true], ["Part 3", true]]);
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
