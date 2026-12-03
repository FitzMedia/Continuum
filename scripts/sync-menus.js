#!/usr/bin/env node
"use strict";
// Regenerate professional-studio-menus.json from the embedded runtime menu
// profiles in studio-menu-system.js. Run after editing menus:
//   npm run sync:menus
const { readEmbeddedProfiles, readMenuDocument, writeMenuDocument, listCommands } = require("./menu-profiles");

const profiles = readEmbeddedProfiles();
const document = readMenuDocument();
document.profiles = profiles;
writeMenuDocument(document);

const commands = listCommands(profiles);
const implemented = commands.filter(entry => entry.item.status === "implemented").length;
console.log(`Synced ${commands.length} menu commands (${implemented} implemented, ${commands.length - implemented} planned).`);
