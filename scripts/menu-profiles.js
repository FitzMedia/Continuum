"use strict";
// Shared helpers for reading and writing the studio menu profiles.
//
// The PROFILES object embedded in studio-menu-system.js is the runtime
// authority. professional-studio-menus.json is a generated, published copy
// (served as the "Studio Menu Capability Map"). Use `npm run sync:menus`
// after editing the embedded profiles.
const fs = require("fs");
const path = require("path");

const CONTINUUM_DIR = path.join(__dirname, "..", "CONTINUUM SYSTEM", "continuum");
const MENU_SYSTEM = path.join(CONTINUUM_DIR, "studio-menu-system.js");
const MENU_JSON = path.join(CONTINUUM_DIR, "professional-studio-menus.json");
const PROFILES_LINE = /^(  const PROFILES = )(\{.*\});$/m;

function readEmbeddedProfiles() {
  const match = fs.readFileSync(MENU_SYSTEM, "utf8").match(PROFILES_LINE);
  if (!match) throw new Error("Could not find the embedded PROFILES line in studio-menu-system.js.");
  return JSON.parse(match[2]);
}

function writeEmbeddedProfiles(profiles) {
  const source = fs.readFileSync(MENU_SYSTEM, "utf8");
  if (!PROFILES_LINE.test(source)) throw new Error("Could not find the embedded PROFILES line in studio-menu-system.js.");
  fs.writeFileSync(MENU_SYSTEM, source.replace(PROFILES_LINE, (_, prefix) => `${prefix}${JSON.stringify(profiles)};`));
}

function readMenuDocument() {
  return JSON.parse(fs.readFileSync(MENU_JSON, "utf8"));
}

function writeMenuDocument(document) {
  fs.writeFileSync(MENU_JSON, `${JSON.stringify(document, null, 2)}\n`);
}

// Flatten every leaf command in a profile: [{ profile, path, item }].
function listCommands(profiles) {
  const out = [];
  const walk = (profile, items, trail) => {
    for (const item of items || []) {
      if (!item || item.separator || item.heading) continue;
      const here = [...trail, item.label];
      if (Array.isArray(item.children)) walk(profile, item.children, here);
      else if (Array.isArray(item.items)) walk(profile, item.items, here);
      else out.push({ profile, path: here.join(" › "), item });
    }
  };
  for (const [name, profile] of Object.entries(profiles)) {
    for (const menu of profile.persistent_menus || []) walk(name, menu.items, [menu.label]);
    for (const menu of profile.menus || []) walk(name, menu.items, [menu.label]);
    for (const [setName, menus] of Object.entries(profile.menu_sets || {})) {
      for (const menu of menus || []) walk(name, menu.items, [setName, menu.label]);
    }
  }
  return out;
}

module.exports = { MENU_SYSTEM, MENU_JSON, readEmbeddedProfiles, writeEmbeddedProfiles, readMenuDocument, writeMenuDocument, listCommands };
