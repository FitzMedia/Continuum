"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { readEmbeddedProfiles, readMenuDocument, listCommands } = require("../scripts/menu-profiles");
const { SYSTEM_DIR } = require("./helpers");

const profiles = readEmbeddedProfiles();
const commands = listCommands(profiles);

test("published menu capability map matches the runtime menus", () => {
  assert.deepEqual(readMenuDocument().profiles, profiles, "run `npm run sync:menus`");
});

test("every menu command declares a valid status", () => {
  for (const { path: where, item } of commands) {
    assert.ok(["implemented", "planned"].includes(item.status), `${where}: status ${item.status}`);
  }
});

test("every implemented command has an executable action", () => {
  for (const { profile, path: where, item } of commands) {
    if (item.status !== "implemented") continue;
    const action = item.action || {};
    assert.ok(["click", "focus", "open-url"].includes(action.type), `${profile} ${where}: action ${action.type}`);
    if (action.type === "open-url") assert.match(action.url, /^\/api\/sentra\/continuum\//, `${profile} ${where}`);
    else assert.ok(typeof action.selector === "string" && action.selector.length > 1, `${profile} ${where}: selector`);
  }
});

test("every #id menu target exists somewhere in the studio sources", () => {
  const sources = fs.readdirSync(path.join(SYSTEM_DIR, "continuum"))
    .filter(name => name.endsWith(".js"))
    .map(name => fs.readFileSync(path.join(SYSTEM_DIR, "continuum", name), "utf8"))
    .join("\n");
  const missing = new Set();
  for (const { profile, path: where, item } of commands) {
    const selector = item.status === "implemented" && item.action?.selector;
    const id = selector && /^#([A-Za-z][\w-]*)$/.exec(selector)?.[1];
    if (!id) continue;
    const declared = sources.includes(`id="${id}"`) || sources.includes(`id='${id}'`) || sources.includes(`.id="${id}"`) || sources.includes(`id:"${id}"`) || sources.includes(`"${id}"`);
    if (!declared) missing.add(`${profile} ${where} → ${selector}`);
  }
  assert.deepEqual([...missing], []);
});
