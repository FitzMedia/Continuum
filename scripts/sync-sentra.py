#!/usr/bin/env python3
"""Update the Continuum engine inside Sentra (WSL) from this copy of Continuum.

Only her engine folder (continuum-core) changes. Her workbench, prompts, voice,
memory and interface are never touched.

  wsl -d Ubuntu-24.04 -u root -- python3 "/mnt/e/CONTINUUM/scripts/sync-sentra.py"
      --check            show what would change, change nothing
      --rollback DIR     put a backup back

It tests the new engine first, keeps a backup, restarts her, and puts the old
engine back by itself if she does not come back healthy.
"""
import argparse, datetime, hashlib, json, os, re, shutil, subprocess, sys, time, urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent
SERVICE = "sentra-desktop-neural-test.service"
HEALTH = "http://127.0.0.1:4190/api/sentra/abilities/continuum"
SELF_TEST = r"""
const path = require("path"), dir = process.argv[1], need = name => require(path.join(dir, name));
const { applyPlan } = need("sentra-operator.js"), { GUIDES } = need("sentra-guides.js"), CSG = need("csg-engine.js");
const { scene } = applyPlan([], { units: "mm", ops: [{ op: "add", id: "p", primitive: "plate", size: [40, 6, 30], at: [0, 3, 0] }, { op: "hole", id: "h", screw: "m4", head: "countersink", at: [0, 3, 0], target: "p" }] });
const { Worker } = require("worker_threads"), worker = new Worker(path.join(dir, "sentra-operator-geometry-worker.js"), { workerData: { scene } });
worker.on("message", m => { if (!m.ok || !m.facts.integrity.watertight || !m.facts.print) { console.error(JSON.stringify(m)); process.exit(1); } if (GUIDES.length < 38 || !CSG.SCREW_SIZES) process.exit(1); console.log(GUIDES.length); process.exit(0); });
worker.on("error", e => { console.error(e.message); process.exit(1); });
"""

def say(text): print("  " + text, flush=True)
def stop(text): print("STOPPED: " + text + "\nNothing on Sentra's side was changed.", flush=True); sys.exit(1)
def digest(path): return hashlib.sha256(path.read_bytes()).hexdigest()

def engine_files(source, start):
    """Everything her engine uses now, plus whatever those files load."""
    wanted, queue = set(), list(start)
    while queue:
        name = queue.pop()
        if name in wanted: continue
        path = source / name
        if not path.is_file(): stop(f"this copy of Continuum has no {name}. Update it first (git pull origin main).")
        wanted.add(name)
        if name.endswith(".js"):
            text = path.read_text(encoding="utf-8")
            found = re.findall(r"""require\(\s*["']\./([\w.-]+)["']\s*\)""", text) + re.findall(r"""__dirname,\s*["']([\w.-]+\.(?:js|json))["']""", text)
            for item in found:
                for option in (item, item + ".js", item + ".json"):
                    if (source / option).is_file(): queue.append(option); break
    return sorted(wanted)

def health():
    try:
        with urllib.request.urlopen(HEALTH, timeout=5) as reply: data = json.loads(reply.read())
        return bool(data.get("ok")) and bool((data.get("workbench") or {}).get("ok"))
    except Exception: return False

def restart():
    say(f"restarting {SERVICE} ...")
    if subprocess.run(["systemctl", "restart", SERVICE]).returncode: return False
    end = time.time() + 120
    while time.time() < end:
        time.sleep(2)
        if health():
            time.sleep(5)
            return health()
    return False

def node_program():
    pid = subprocess.run(["systemctl", "show", "-p", "MainPID", "--value", SERVICE], capture_output=True, text=True).stdout.strip() if shutil.which("systemctl") else ""
    if pid.isdigit() and int(pid):
        exe = os.path.realpath(f"/proc/{pid}/exe")
        if os.path.basename(exe).startswith("node") and os.path.isfile(exe): return exe
    return shutil.which("node") or stop("could not find Node, which Sentra runs on.")

def swap(core, incoming, aside):
    core.rename(aside)
    try: incoming.rename(core)
    except Exception: aside.rename(core); raise

def main():
    ask = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ask.add_argument("--check", action="store_true"); ask.add_argument("--rollback")
    ask.add_argument("--root", default="/srv/sentra-desktop-r1/neural"); ask.add_argument("--source", default=str(HERE / "CONTINUUM SYSTEM" / "continuum"))
    ask.add_argument("--backups", default="/var/backups/sentra-desktop-repairs"); ask.add_argument("--no-restart", action="store_true", help="for testing on a stand-in folder")
    a = ask.parse_args()
    root, source, backups = Path(a.root), Path(a.source), Path(a.backups)
    core, stamp = root / "continuum-core", datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    record = core / "CORE_VERSION.json"
    if not record.is_file(): stop(f"her Continuum engine was not found at {core}.")
    work, old = root / "continuum-core.incoming", root / "continuum-core.previous"

    if a.rollback:
        saved = Path(a.rollback) / "continuum-core"
        if not (saved / "CORE_VERSION.json").is_file(): stop(f"no engine backup in {a.rollback}.")
        for leftover in (work, old):
            if leftover.exists(): shutil.rmtree(leftover)
        copy_tree(saved, work); swap(core, work, old); shutil.rmtree(old)
        if not a.no_restart and not restart(): print("The backup is back in place, but she did not report healthy. Tell Claude."); sys.exit(1)
        say("the backup engine is back in place."); return

    info = json.loads(record.read_text(encoding="utf-8")); known = info.get("files") or {}
    if not known: stop("her engine has no file list, so it cannot be compared safely.")
    edited = [name for name, value in known.items() if not (core / name).is_file() or digest(core / name) != value]
    if edited: stop("her engine has changes that did not come from Continuum: " + ", ".join(edited) + ". Updating would erase them. Show this to Claude first.")
    wanted = engine_files(source, known); files = {name: digest(source / name) for name in wanted}
    unlisted = [name for name in wanted if name not in known and (core / name).is_file() and digest(core / name) != files[name]]
    if unlisted: stop("her engine has extra files Continuum would overwrite: " + ", ".join(unlisted) + ". Show this to Claude first.")
    new = [name for name in wanted if name not in known]; changed = [name for name in wanted if name in known and known[name] != files[name]]
    say(f"engine: {len(wanted)} files, {len(changed)} updated, {len(new)} new" + (f" ({', '.join(new)})" if new else ""))
    if not new and not changed: say("her engine already matches Continuum; nothing to do."); return
    if a.check: say("check only; nothing was changed."); return
    if not a.no_restart and not health(): stop("Sentra is not running or not healthy right now. Start her, then run this again.")

    for leftover in (work, old):
        if leftover.exists(): shutil.rmtree(leftover)
    copy_tree(core, work); like = core.stat()
    for name in wanted:
        fresh = work / name; mode = (core / name).stat().st_mode & 0o777 if (core / name).is_file() else record.stat().st_mode & 0o777
        fresh.write_bytes((source / name).read_bytes()); os.chmod(fresh, mode)
        if os.geteuid() == 0: os.chown(fresh, like.st_uid, like.st_gid)
    text = (source / "constants.js").read_text(encoding="utf-8")
    version = re.search(r"""(?:PRODUCT_VERSION|CONTINUUM_VERSION)["']?\s*[=:]\s*["']([^"']+)["']""", text)
    info.update({"continuum_version": version.group(1) if version else info.get("continuum_version"), "source": f"Continuum (sync {stamp})", "files": files})
    (work / "CORE_VERSION.json").write_text(json.dumps(info, indent=2), encoding="utf-8")
    try: test = subprocess.run([node_program(), "-e", SELF_TEST, str(work)], capture_output=True, text=True, timeout=180)
    except subprocess.TimeoutExpired: shutil.rmtree(work); stop("the new engine's self-test took too long.")
    if test.returncode: shutil.rmtree(work); stop("the new engine failed its self-test: " + (test.stderr.strip()[-600:] or "no message"))
    guides = test.stdout.strip(); say(f"self-test passed: screw holes, print check and {guides} guides")
    backup = backups / f"continuum-sync-{stamp}"; backup.mkdir(parents=True); copy_tree(core, backup / "continuum-core")
    swap(core, work, old)
    if not a.no_restart and not restart():
        core.rename(work); old.rename(core); shutil.rmtree(work)
        fine = restart()
        print("STOPPED: she did not come back healthy, so her old engine was put back" + (" and she is running again." if fine else ", but she still is not healthy. Tell Claude.")); sys.exit(1)
    shutil.rmtree(old)
    say(f"done. Sentra now has this Continuum and {guides} guides."); say(f"backup: {backup}")

def copy_tree(origin, target):
    shutil.copytree(origin, target, symlinks=True)
    if os.geteuid() == 0:
        for item in [origin, *origin.rglob("*")]:
            facts = item.lstat(); os.chown(target / item.relative_to(origin), facts.st_uid, facts.st_gid, follow_symlinks=False)

if __name__ == "__main__": main()
