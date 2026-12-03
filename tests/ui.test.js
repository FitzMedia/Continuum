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

  await t.test("Drawing zoom controls do not overlap", async () => {
    const { page, context } = await openPage();
    await openStudio(page, "drawing");
    const overflowing = await page.$$eval(".drawingZoom button", buttons => buttons.filter(b => b.scrollWidth > b.clientWidth + 1).map(b => b.textContent.trim()));
    assert.deepEqual(overflowing, []);
    await context.close();
  });
});
