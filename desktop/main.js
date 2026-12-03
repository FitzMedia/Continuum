"use strict";
// Continuum desktop app. Runs the Continuum engine inside the app itself and
// shows it in the app's own window: no web browser, no console window, no
// separate start script.
const { app, BrowserWindow, Menu, dialog, shell, nativeImage } = require("electron");
const fs = require("fs");
const path = require("path");

const APP_PORT = 4329; // fixed so window layouts and preferences persist; falls back if busy
let mainWindow = null;
let runtime = null;
let baseUrl = "";

if (!app.requestSingleInstanceLock()) { app.quit(); }
app.on("second-instance", () => { if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); } });

function systemDir() {
  return app.isPackaged ? path.join(process.resourcesPath, "CONTINUUM SYSTEM") : path.join(__dirname, "..", "CONTINUUM SYSTEM");
}

// Projects live in Documents\Continuum (easy to find and back up).
function dataDir() {
  return path.join(app.getPath("documents"), "Continuum", "data");
}

// First run: offer to bring projects over from an existing script-based install.
function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, entry.name), b = path.join(to, entry.name);
    if (entry.isDirectory()) copyDir(a, b); else if (!fs.existsSync(b)) fs.copyFileSync(a, b);
  }
}
async function migrateLegacyProjects(target) {
  if (fs.existsSync(target) && fs.readdirSync(target).length) return;
  const candidates = ["E:\\CONTINUUM\\CONTINUUM SYSTEM\\data", "C:\\CONTINUUM\\CONTINUUM SYSTEM\\data", "D:\\CONTINUUM\\CONTINUUM SYSTEM\\data", path.join(app.getPath("home"), "CONTINUUM", "CONTINUUM SYSTEM", "data")];
  const found = candidates.find(dir => { try { return fs.existsSync(dir) && fs.readdirSync(dir).length > 0; } catch (_) { return false; } });
  if (!found) return;
  const { response } = await dialog.showMessageBox({
    type: "question", buttons: ["Copy my projects", "Start fresh"], defaultId: 0, cancelId: 1,
    title: "Continuum", message: "Bring your existing Continuum projects into the app?",
    detail: `Found projects in:\n${found}\n\nThey will be copied to:\n${target}\n\nThe originals are not changed.`
  });
  if (response === 0) copyDir(found, target);
}

async function startEngine() {
  process.env.SENTRA_CONTINUUM_NO_BROWSER = "1";
  const { createContinuumServer } = require(path.join(systemDir(), "server.js"));
  const options = { dataDir: dataDir(), coreBridgeMode: process.env.SENTRA_CONTINUUM_CORE_BRIDGE_MODE || "sealed" };
  for (const port of [APP_PORT, 0]) {
    try {
      runtime = createContinuumServer(Object.assign({ port }, options));
      const address = await runtime.start();
      const actual = typeof address === "object" && address ? address.port : runtime.server?.address()?.port;
      baseUrl = `http://127.0.0.1:${actual}`;
      return;
    } catch (error) {
      if (error?.code !== "EADDRINUSE" || port === 0) throw error;
    }
  }
}

function createWindow() {
  const icon = nativeImage.createFromPath(path.join(__dirname, "build", process.platform === "win32" ? "icon.ico" : "icon.png"));
  mainWindow = new BrowserWindow({
    width: 1600, height: 1000, minWidth: 1024, minHeight: 640,
    backgroundColor: "#05080a", title: "Continuum", icon, show: false,
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false }
  });
  mainWindow.once("ready-to-show", () => { mainWindow.maximize(); mainWindow.show(); });
  // Windows the app opens itself (2D Studio pop-out, print preview, capability
  // maps) stay inside Continuum; real web links go to the system browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url === "" || url === "about:blank" || url.startsWith(baseUrl)) {
      return { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true, backgroundColor: "#05080a", icon } };
    }
    shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => { if (!url.startsWith(baseUrl)) { event.preventDefault(); shell.openExternal(url); } });
  mainWindow.loadURL(`${baseUrl}/continuum`);
  // CI smoke test of the packaged app: the engine answers and the interface
  // boots with its menus and 3D viewport, then the app exits with the result.
  if (process.env.CONTINUUM_SMOKE_TEST === "1") {
    mainWindow.webContents.once("did-finish-load", () => setTimeout(async () => {
      let ok = false, detail = "";
      try {
        const result = await mainWindow.webContents.executeJavaScript(`(async () => { const h = await fetch('/healthz').then(r => r.json()); return { menus: document.documentElement.dataset.continuumMenus, version: h.version, canvas: !!document.getElementById('designCanvas'), design: !!window.ContinuumDesignSystem, errors: (window.__smokeErrors || []).length }; })()`);
        ok = result.menus === "ready" && result.canvas && result.design && !!result.version;
        detail = JSON.stringify(result);
      } catch (error) { detail = String(error); }
      console.log(`CONTINUUM_SMOKE ${ok ? "PASS" : "FAIL"} ${detail} data=${dataDir()}`);
      app.exit(ok ? 0 : 1);
    }, 6000));
  }
  mainWindow.on("closed", () => { mainWindow = null; });
}

// A small native menu: the studios have their own menus inside the window.
function installMenu() {
  const template = [
    { label: "Continuum", submenu: [
      { label: "Projects Folder", click: () => shell.openPath(path.dirname(dataDir())) },
      { type: "separator" },
      { role: "reload", label: "Reload Interface" },
      { role: "toggleDevTools", label: "Developer Tools" },
      { type: "separator" },
      { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" },
      { role: "togglefullscreen" },
      { type: "separator" },
      { role: "quit" }
    ] },
    { role: "editMenu" }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.whenReady().then(async () => {
  try {
    installMenu();
    await migrateLegacyProjects(dataDir());
    await startEngine();
    createWindow();
  } catch (error) {
    dialog.showErrorBox("Continuum could not start", String(error?.stack || error?.message || error));
    app.quit();
  }
});
app.on("activate", () => { if (!mainWindow && baseUrl) createWindow(); });
app.on("window-all-closed", () => { app.quit(); });
app.on("before-quit", async event => {
  if (!runtime) return;
  event.preventDefault();
  const r = runtime; runtime = null;
  try { await r.stop(); } catch (_) {}
  app.quit();
});
