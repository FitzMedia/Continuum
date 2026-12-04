'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const VERSION = '1.0.0';
const HOST = process.env.SENTRA_CONTINUUM_REPAIR_HOST || '127.0.0.1';
const PORT = Number(process.env.SENTRA_CONTINUUM_REPAIR_PORT || 14191);
const SOURCE_ROOT = path.resolve(process.env.SENTRA_CONTINUUM_REPAIR_SOURCE || 'E:\\CONTINUUM\\CONTINUUM SYSTEM');
const CANDIDATE_ROOT = path.resolve(process.env.SENTRA_CONTINUUM_REPAIR_CANDIDATES || 'E:\\CONTINUUM\\.sentra-repair-candidates');
const SECRET = String(process.env.SENTRA_CONTINUUM_REPAIR_SECRET || '');
const MAX_BODY = 4 * 1024 * 1024;
const MAX_FILE = 1024 * 1024;
const MAX_TREE = 2500;
const NONCE_TTL_MS = 5 * 60 * 1000;

if (HOST !== '127.0.0.1') throw new Error('Repair Bridge must bind to 127.0.0.1 only.');
if (!Number.isInteger(PORT) || PORT < 1024 || PORT > 65535) throw new Error('Invalid repair bridge port.');
if (SECRET.length < 32) throw new Error('SENTRA_CONTINUUM_REPAIR_SECRET must contain at least 32 characters.');

const nonces = new Map();

function sha256(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function safeEqualHex(a, b) {
  try {
    const aa = Buffer.from(String(a || ''), 'hex');
    const bb = Buffer.from(String(b || ''), 'hex');
    return aa.length === bb.length && aa.length > 0 && crypto.timingSafeEqual(aa, bb);
  } catch (_) {
    return false;
  }
}

function cleanNonces(now) {
  for (const [nonce, at] of nonces) {
    if (now - at > NONCE_TTL_MS) nonces.delete(nonce);
  }
}

function verifyAuth(req, pathname, rawBody) {
  const timestamp = String(req.headers['x-sentra-timestamp'] || '');
  const nonce = String(req.headers['x-sentra-nonce'] || '');
  const signature = String(req.headers['x-sentra-signature'] || '');
  const ts = Number(timestamp);
  const now = Date.now();

  if (!Number.isFinite(ts) || Math.abs(now - ts) > NONCE_TTL_MS) throw Object.assign(new Error('Stale or invalid timestamp.'), { statusCode: 401 });
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(nonce)) throw Object.assign(new Error('Invalid nonce.'), { statusCode: 401 });

  cleanNonces(now);
  if (nonces.has(nonce)) throw Object.assign(new Error('Nonce already used.'), { statusCode: 401 });

  const canonical = [req.method, pathname, timestamp, nonce, sha256(rawBody)].join('\n');
  const expected = crypto.createHmac('sha256', SECRET).update(canonical).digest('hex');
  if (!safeEqualHex(signature, expected)) throw Object.assign(new Error('Invalid signature.'), { statusCode: 401 });
  nonces.set(nonce, now);
}

function sendJson(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload, null, 2) + '\n');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(body);
}

async function readBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY) throw Object.assign(new Error('Request body too large.'), { statusCode: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function parseJson(raw) {
  if (!raw.length) return {};
  try { return JSON.parse(raw.toString('utf8')); }
  catch (_) { throw Object.assign(new Error('Invalid JSON body.'), { statusCode: 400 }); }
}

function blockedRelative(rel) {
  const normalized = rel.replace(/\\/g, '/');
  const parts = normalized.toLowerCase().split('/').filter(Boolean);
  if (parts.some(part => ['.git', 'node_modules', '.continuum-data', 'data', 'backups', 'backup'].includes(part))) return true;
  const base = parts[parts.length - 1] || '';
  if (/\.(key|pem|pfx|p12|env|crt)$/i.test(base)) return true;
  if (/(^|[-_.])(secret|token|credential|private[-_.]?key)([-_.]|$)/i.test(base)) return true;
  return false;
}

function resolveUnder(root, relative, { mustExist = false } = {}) {
  if (typeof relative !== 'string' || !relative.trim()) throw Object.assign(new Error('Relative path is required.'), { statusCode: 400 });
  if (relative.includes('\0') || path.isAbsolute(relative) || /^[A-Za-z]:[\\/]/.test(relative)) throw Object.assign(new Error('Absolute paths are not allowed.'), { statusCode: 400 });
  const rel = path.normalize(relative).replace(/^([.][.][\\/])+/, '');
  if (rel === '..' || rel.startsWith('..' + path.sep) || blockedRelative(rel)) throw Object.assign(new Error('Protected or unsafe path.'), { statusCode: 403 });
  const resolved = path.resolve(root, rel);
  const prefix = root.endsWith(path.sep) ? root : root + path.sep;
  if (resolved !== root && !resolved.startsWith(prefix)) throw Object.assign(new Error('Path escaped protected root.'), { statusCode: 403 });
  if (mustExist && !fs.existsSync(resolved)) throw Object.assign(new Error('Path does not exist.'), { statusCode: 404 });
  return { rel, resolved };
}

function statEvidence(root, relative, includeContent) {
  const { rel, resolved } = resolveUnder(root, relative, { mustExist: true });
  const stat = fs.lstatSync(resolved);
  if (stat.isSymbolicLink()) throw Object.assign(new Error('Symbolic links are not allowed.'), { statusCode: 403 });
  const item = { path: rel.replace(/\\/g, '/'), kind: stat.isDirectory() ? 'directory' : stat.isFile() ? 'file' : 'other', bytes: stat.size, mtime_utc: stat.mtime.toISOString() };
  if (stat.isFile()) {
    const data = fs.readFileSync(resolved);
    item.sha256 = sha256(data);
    if (includeContent) {
      if (data.length > MAX_FILE) throw Object.assign(new Error(`File exceeds ${MAX_FILE} byte inspection limit.`), { statusCode: 413 });
      item.content = data.toString('utf8');
    }
  }
  return item;
}

function walkTree(root) {
  const out = [];
  function visit(current, relBase) {
    if (out.length >= MAX_TREE) return;
    const entries = fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (out.length >= MAX_TREE) break;
      const rel = relBase ? path.join(relBase, entry.name) : entry.name;
      if (blockedRelative(rel)) continue;
      const full = path.join(current, entry.name);
      const lst = fs.lstatSync(full);
      if (lst.isSymbolicLink()) continue;
      if (entry.isDirectory()) visit(full, rel);
      else if (entry.isFile()) out.push({ path: rel.replace(/\\/g, '/'), bytes: lst.size, mtime_utc: lst.mtime.toISOString() });
    }
  }
  visit(root, '');
  return out;
}

function safeJobId(value) {
  const id = String(value || '');
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{2,100}$/.test(id)) throw Object.assign(new Error('Invalid job_id.'), { statusCode: 400 });
  return id;
}

function candidateDir(jobId) {
  return resolveUnder(CANDIDATE_ROOT, safeJobId(jobId)).resolved;
}

function ensureCandidateRoot() {
  fs.mkdirSync(CANDIDATE_ROOT, { recursive: true });
  fs.accessSync(CANDIDATE_ROOT, fs.constants.R_OK | fs.constants.W_OK);
}

function createCandidate(input) {
  ensureCandidateRoot();
  const id = safeJobId(input.job_id);
  const dir = candidateDir(id);
  if (fs.existsSync(dir)) throw Object.assign(new Error('Candidate job already exists.'), { statusCode: 409 });
  fs.mkdirSync(dir, { recursive: false });
  const seedPaths = Array.isArray(input.seed_paths) ? input.seed_paths : [];
  const files = Array.isArray(input.files) ? input.files : [];
  if (seedPaths.length + files.length === 0) throw Object.assign(new Error('At least one seed_path or candidate file is required.'), { statusCode: 400 });

  const touched = new Set();
  for (const relative of seedPaths) {
    const src = resolveUnder(SOURCE_ROOT, String(relative), { mustExist: true });
    const srcStat = fs.lstatSync(src.resolved);
    if (!srcStat.isFile() || srcStat.isSymbolicLink()) throw Object.assign(new Error(`Seed path is not a regular file: ${src.rel}`), { statusCode: 400 });
    if (srcStat.size > MAX_FILE) throw Object.assign(new Error(`Seed file too large: ${src.rel}`), { statusCode: 413 });
    const dst = resolveUnder(dir, src.rel).resolved;
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src.resolved, dst);
    touched.add(src.rel.replace(/\\/g, '/'));
  }

  for (const item of files) {
    if (!item || typeof item !== 'object') throw Object.assign(new Error('Invalid candidate file entry.'), { statusCode: 400 });
    const content = String(item.content == null ? '' : item.content);
    const bytes = Buffer.byteLength(content);
    if (!content.trim()) throw Object.assign(new Error('Candidate file content cannot be empty.'), { statusCode: 400 });
    if (bytes > MAX_FILE) throw Object.assign(new Error(`Candidate file exceeds ${MAX_FILE} bytes.`), { statusCode: 413 });
    const dst = resolveUnder(dir, String(item.path || '')).resolved;
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.writeFileSync(dst, content, { encoding: 'utf8', flag: 'wx' });
    touched.add(path.relative(dir, dst).replace(/\\/g, '/'));
  }

  return { job_id: id, candidate_root: dir, files: [...touched].sort() };
}

function candidateFilesRecursive(dir) {
  const files = [];
  function visit(current) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      const stat = fs.lstatSync(full);
      if (stat.isSymbolicLink()) throw new Error('Candidate workspace contains symbolic link.');
      if (entry.isDirectory()) visit(full);
      else if (entry.isFile()) files.push(full);
    }
  }
  visit(dir);
  return files.sort();
}

function validateCandidate(input) {
  const id = safeJobId(input.job_id);
  const dir = candidateDir(id);
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw Object.assign(new Error('Candidate job not found.'), { statusCode: 404 });
  const files = candidateFilesRecursive(dir);
  if (!files.length) throw Object.assign(new Error('Candidate workspace is empty.'), { statusCode: 400 });
  const results = [];
  let ok = true;
  for (const file of files) {
    const rel = path.relative(dir, file).replace(/\\/g, '/');
    const data = fs.readFileSync(file);
    const item = { path: rel, bytes: data.length, sha256: sha256(data), checks: [] };
    if (file.toLowerCase().endsWith('.js')) {
      try {
        execFileSync(process.execPath, ['--check', file], { windowsHide: true, timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'] });
        item.checks.push({ check: 'node-syntax', ok: true });
      } catch (error) {
        ok = false;
        item.checks.push({ check: 'node-syntax', ok: false, error: String(error.stderr || error.message || error).slice(0, 4000) });
      }
    }
    results.push(item);
  }
  return { ok, job_id: id, validation_profile: 'continuum-repair-bridge-v1-static', results };
}

function diffCandidate(input) {
  const id = safeJobId(input.job_id);
  const dir = candidateDir(id);
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw Object.assign(new Error('Candidate job not found.'), { statusCode: 404 });
  const files = candidateFilesRecursive(dir);
  const results = [];
  for (const candidate of files) {
    const rel = path.relative(dir, candidate).replace(/\\/g, '/');
    const source = resolveUnder(SOURCE_ROOT, rel).resolved;
    const candidateData = fs.readFileSync(candidate);
    const sourceExists = fs.existsSync(source) && fs.statSync(source).isFile();
    const sourceData = sourceExists ? fs.readFileSync(source) : Buffer.alloc(0);
    results.push({ path: rel, source_exists: sourceExists, source_sha256: sourceExists ? sha256(sourceData) : null, candidate_sha256: sha256(candidateData), changed: !sourceExists || !sourceData.equals(candidateData) });
  }
  return { job_id: id, files: results };
}

function capabilities() {
  let sourceRead = false;
  let candidateWrite = false;
  try { sourceRead = fs.statSync(SOURCE_ROOT).isDirectory(); fs.accessSync(SOURCE_ROOT, fs.constants.R_OK); } catch (_) {}
  try { ensureCandidateRoot(); candidateWrite = true; } catch (_) {}
  return {
    ok: true,
    bridge: 'continuum-repair-bridge',
    version: VERSION,
    project_id: 'continuum',
    inspection_available: sourceRead,
    source_read_available: sourceRead,
    candidate_write_available: candidateWrite,
    multi_file_candidate_available: candidateWrite,
    validation_available: candidateWrite && !!process.execPath,
    service_control_available: false,
    promotion_available: false,
    rollback_available: false,
    promotion_reason: 'v1 has no live Continuum promotion endpoint; owner-approved promotion is a separate future gate.'
  };
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${HOST}:${PORT}`);
    const pathname = url.pathname;

    if (req.method === 'GET' && pathname === '/healthz') {
      return sendJson(res, 200, { ok: true, bridge: 'continuum-repair-bridge', version: VERSION, host: HOST, port: PORT, live_mutation_available: false });
    }

    const raw = await readBody(req);
    verifyAuth(req, pathname, raw);
    const input = parseJson(raw);

    if (req.method === 'POST' && pathname === '/api/capabilities') return sendJson(res, 200, capabilities());
    if (req.method === 'POST' && pathname === '/api/inspect') {
      if (input.mode === 'tree') return sendJson(res, 200, { ok: true, project_id: 'continuum', root: SOURCE_ROOT, files: walkTree(SOURCE_ROOT), truncated: walkTree(SOURCE_ROOT).length >= MAX_TREE });
      const paths = Array.isArray(input.paths) ? input.paths.slice(0, 50) : [];
      if (!paths.length) throw Object.assign(new Error('inspect.paths is required.'), { statusCode: 400 });
      const includeContent = input.include_content === true;
      return sendJson(res, 200, { ok: true, project_id: 'continuum', items: paths.map(p => statEvidence(SOURCE_ROOT, String(p), includeContent)) });
    }
    if (req.method === 'POST' && pathname === '/api/candidate/create') return sendJson(res, 201, { ok: true, ...createCandidate(input), live_project_changed: false });
    if (req.method === 'POST' && pathname === '/api/candidate/validate') return sendJson(res, 200, validateCandidate(input));
    if (req.method === 'POST' && pathname === '/api/candidate/diff') return sendJson(res, 200, { ok: true, ...diffCandidate(input), live_project_changed: false });

    return sendJson(res, 404, { ok: false, error: 'Route not found.' });
  } catch (error) {
    return sendJson(res, Number(error.statusCode) || 500, { ok: false, error: String(error.message || error).slice(0, 4000) });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Continuum Repair Bridge v${VERSION} listening on http://${HOST}:${PORT}`);
  console.log(`Source: ${SOURCE_ROOT}`);
  console.log(`Candidates: ${CANDIDATE_ROOT}`);
  console.log('Live Continuum mutation: DISABLED');
});
