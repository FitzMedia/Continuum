#!/usr/bin/env node
"use strict";
// Print implemented vs planned menu commands per studio.
//   npm run capabilities           summary table
//   npm run capabilities -- --planned   also list every planned command
const { readEmbeddedProfiles, listCommands } = require("./menu-profiles");

const showPlanned = process.argv.includes("--planned");
const commands = listCommands(readEmbeddedProfiles());
const studios = new Map();
for (const entry of commands) {
  if (!studios.has(entry.profile)) studios.set(entry.profile, { implemented: 0, planned: [] });
  const row = studios.get(entry.profile);
  if (entry.item.status === "implemented") row.implemented += 1;
  else row.planned.push(entry.path);
}

const pad = (value, width) => String(value).padEnd(width);
console.log(`${pad("Studio", 14)}${pad("Implemented", 13)}${pad("Planned", 9)}Coverage`);
let implemented = 0, planned = 0;
for (const [name, row] of studios) {
  const total = row.implemented + row.planned.length;
  implemented += row.implemented;
  planned += row.planned.length;
  console.log(`${pad(name, 14)}${pad(row.implemented, 13)}${pad(row.planned.length, 9)}${Math.round((row.implemented / total) * 100)}%`);
}
console.log(`${pad("TOTAL", 14)}${pad(implemented, 13)}${pad(planned, 9)}${Math.round((implemented / (implemented + planned)) * 100)}%`);

if (showPlanned) {
  for (const [name, row] of studios) {
    if (!row.planned.length) continue;
    console.log(`\n${name}:`);
    for (const path of row.planned) console.log(`  - ${path}`);
  }
}
