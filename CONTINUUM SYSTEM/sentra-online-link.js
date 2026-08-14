"use strict";
const fs = require("fs");
const path = require("path");
const net = require("net");
const { spawn, spawnSync } = require("child_process");

const VERSION = "1.8.2";
const configPath = path.join(__dirname, "sentra-online-link.json");

function readConfig() {
  try { return JSON.parse(fs.readFileSync(configPath, "utf8")); }
  catch (error) {
    console.warn(`Sentra Online link config could not be read: ${error.message}`);
    return null;
  }
}

function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

function portOpen(host, port, timeout = 500) {
  return new Promise(resolve => {
    const socket = net.createConnection({ host, port });
    let done = false;
    const finish = value => {
      if (done) return;
      done = true;
      try { socket.destroy(); } catch (_) {}
      resolve(value);
    };
    socket.setTimeout(timeout);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
  });
}

function sshAvailable(exe) {
  const locator = process.platform === "win32" ? "where" : "which";
  const result = spawnSync(locator, [exe], { encoding: "utf8", windowsHide: true });
  return result.status === 0;
}

function safeInt(value, fallback) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 && n <= 65535 ? n : fallback;
}

async function main() {
  const c = readConfig();
  if (!c || c.auto_start === false || c.mode !== "ssh_tunnel") return;

  const localHost = String(c.local_host || "127.0.0.1");
  const localPort = safeInt(c.local_port, 14190);
  if (await portOpen(localHost, localPort, 350)) {
    console.log(`Sentra Online secure link is already active on ${localHost}:${localPort}.`);
    return;
  }

  const ssh = String(c.ssh_executable || "ssh");
  if (!sshAvailable(ssh)) {
    console.warn("OpenSSH was not found. Continuum will still start, but Sentra Online cannot be reached until Windows OpenSSH is available.");
    return;
  }

  const sshHost = String(c.ssh_host || "").trim();
  const sshUser = String(c.ssh_user || "root").trim();
  const remoteHost = String(c.remote_host || "127.0.0.1");
  const remotePort = safeInt(c.remote_port, 4190);
  if (!sshHost) {
    console.warn("Sentra Online SSH host is not configured. Continuum will start without the online link.");
    return;
  }

  const target = `${sshUser}@${sshHost}`;
  const forward = `${localHost}:${localPort}:${remoteHost}:${remotePort}`;
  const args = [
    "-o", "ExitOnForwardFailure=yes",
    "-o", `ServerAliveInterval=${Number(c.server_alive_interval || 30)}`,
    "-o", `ServerAliveCountMax=${Number(c.server_alive_count_max || 3)}`,
    "-N", "-L", forward, target
  ];

  console.log("");
  console.log("===== SENTRA ONLINE LINK =====");
  console.log(`Target: ${String(c.server_label || target)}`);
  console.log("This is the online Sentra server connection, not a local Sentra process.");
  console.log("Enter the Sentra VPS SSH password below if Windows asks for it.");
  console.log("");

  // IMPORTANT: do not use Windows START or a nested cmd.exe chain here.
  // OpenSSH is attached directly to this console so password/host-key prompts
  // work normally without the CreateProcess failure seen in v1.8.1.
  const child = spawn(ssh, args, {
    stdio: "inherit",
    windowsHide: false,
    shell: false
  });

  let exited = false;
  let exitCode = null;
  child.once("exit", code => { exited = true; exitCode = code; });
  child.once("error", error => {
    exited = true;
    exitCode = -1;
    console.warn(`Sentra Online SSH process could not start: ${error.message}`);
  });

  // Stay here while OpenSSH obtains credentials. As soon as the forwarded
  // endpoint is actually reachable, release this helper and let Continuum boot.
  while (!exited) {
    if (await portOpen(localHost, localPort, 350)) {
      console.log("");
      console.log(`Sentra Online secure link established on ${localHost}:${localPort}.`);
      console.log("Starting Continuum...");
      console.log("");
      child.unref();
      return;
    }
    await sleep(250);
  }

  console.warn(`Sentra Online SSH link exited before the tunnel became available${exitCode === null ? "." : ` (exit ${exitCode}).`}`);
  console.warn("Continuum will still start and will keep reporting Sentra as unavailable until the secure link exists.");
}

main().catch(error => {
  console.warn(`Sentra Online link warning: ${error.message}`);
});
