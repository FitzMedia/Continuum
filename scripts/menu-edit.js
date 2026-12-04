"use strict";
// Helpers for editing the embedded studio menus from a script, so each
// capability batch can flip PLANNED items to working ones declaratively.
const { readEmbeddedProfiles, writeEmbeddedProfiles } = require("./menu-profiles");

function menusOf(profile, set) {
  if (set) return profile.menu_sets?.[set] || [];
  return [...(profile.persistent_menus || []), ...(profile.menus || [])];
}

function findMenu(profiles, profileName, menuLabel, set) {
  const menu = menusOf(profiles[profileName], set).find(entry => entry.label === menuLabel);
  if (!menu) throw new Error(`No menu "${menuLabel}" in ${profileName}${set ? `/${set}` : ""}`);
  return menu;
}

// Mark an existing item implemented with the given action (and options).
function implement(profiles, profileName, menuLabel, itemLabel, action, options = {}) {
  const sets = options.set ? [options.set] : [null, ...Object.keys(profiles[profileName].menu_sets || {})];
  let count = 0;
  for (const set of sets) {
    let menu;
    try { menu = findMenu(profiles, profileName, menuLabel, set); } catch (_) { continue; }
    for (const item of menu.items) {
      if (item.label !== itemLabel) continue;
      item.status = "implemented";
      item.action = action;
      delete item.detail;
      if (options.label) item.label = options.label;
      if (options.shortcut) item.shortcut = options.shortcut;
      count += 1;
    }
  }
  if (!count) throw new Error(`No item "${itemLabel}" in ${profileName} › ${menuLabel}`);
  return count;
}

// Add a new implemented item after `after` (or at the end) unless present.
function add(profiles, profileName, menuLabel, itemLabel, action, options = {}) {
  const menu = findMenu(profiles, profileName, menuLabel, options.set);
  if (menu.items.some(item => item.label === itemLabel)) return implement(profiles, profileName, menuLabel, itemLabel, action, options);
  const item = { label: itemLabel, status: "implemented", action };
  if (options.shortcut) item.shortcut = options.shortcut;
  const index = options.after ? menu.items.findIndex(entry => entry.label === options.after) : -1;
  if (index >= 0) menu.items.splice(index + 1, 0, item);
  else menu.items.push(item);
  return 1;
}

function edit(mutator) {
  const profiles = readEmbeddedProfiles();
  mutator({
    implement: (...args) => implement(profiles, ...args),
    add: (...args) => add(profiles, ...args),
    profiles
  });
  writeEmbeddedProfiles(profiles);
}

module.exports = { edit };
