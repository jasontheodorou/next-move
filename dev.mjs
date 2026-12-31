// Local preview: serves public/ and answers the same API the Vercel functions
// do, but from a folder on disk instead of GitHub. By default that folder is
// examples/ (made-up roles); point DATA_DIR at a clone of next-move-data to
// preview real data. The password gate is off here.

import { createServer } from 'node:http';
import { readFile, writeFile, readdir, mkdir } from 'node:fs/promises';
import { join, extname, normalize, resolve } from 'node:path';
import { parseRole } from './lib/parse-role.mjs';
import { setStage, validSlug, londonToday } from './lib/role-file.mjs';

const root = new URL('.', import.meta.url).pathname;
const pub = join(root, 'public');
const dataDir = resolve(process.env.DATA_DIR || join(root, 'examples'));
const port = Number(process.env.PORT) || 3017;
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml' };

const readJson = async path => { try { return JSON.parse(await readFile(path, 'utf8')); } catch { return null; } };
const send = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };

async function body(req) {
  let text = '';
  for await (const chunk of req) text += chunk;
  try { return JSON.parse(text || '{}'); } catch { return null; }
}

async function data(res) {
  const dir = join(dataDir, 'jobs');
  const names = (await readdir(dir).catch(() => [])).filter(n => n.endsWith('.md'));
  const jobs = (await Promise.all(names.map(async n => parseRole(await readFile(join(dir, n), 'utf8'), n.replace(/\.md$/, ''))))).filter(Boolean);
  send(res, 200, {
    revision: String(Date.now()),
    jobs,
    activity: (await readJson(join(dataDir, 'server', 'activity.json'))) || [],
    health: await readJson(join(dataDir, 'server', 'health.json')),
    preferences: await readJson(join(dataDir, 'preferences.json')),
  });
}

async function prospect(req, res) {
  const input = await body(req);
  if (!input) return send(res, 400, { error: 'That request didn’t make sense.' });
  if (!validSlug(input.slug)) return send(res, 400, { error: 'Unknown role.' });
  const file = join(dataDir, 'jobs', `${input.slug}.md`);
  try {
    await writeFile(file, setStage(await readFile(file, 'utf8'), input.stage, londonToday()));
    send(res, 200, { ok: true });
  } catch (err) {
    send(res, err.code === 'ENOENT' ? 404 : 409, { error: err.code === 'ENOENT' ? 'That role isn’t in the repo any more.' : err.message });
  }
}

async function command(req, res) {
  const input = await body(req);
  if (input?.command !== 'search_now') return send(res, 400, { error: 'Unknown command.' });
  const at = new Date().toISOString();
  await mkdir(join(dataDir, 'commands'), { recursive: true });
  await writeFile(join(dataDir, 'commands', `${at.replace(/[:.]/g, '-')}-search-now.json`), `${JSON.stringify({ command: 'search_now', requested_at: at, by: 'dashboard' }, null, 2)}\n`);
  send(res, 200, { ok: true });
}

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/data') return data(res);
  if (url.pathname === '/api/prospect' && req.method === 'POST') return prospect(req, res);
  if (url.pathname === '/api/command' && req.method === 'POST') return command(req, res);
  if (url.pathname === '/api/connect') return send(res, 200, { instructions: `You help me run my job search, Next Move. Whenever I ask anything about it, first open and read this page: http://localhost:${port}/api/brief/local-preview-key (local preview)` });
  const path = url.pathname === '/' ? 'index.html' : url.pathname === '/gate' ? 'gate.html' : url.pathname;
  const file = normalize(join(pub, path));
  if (!file.startsWith(pub)) { res.writeHead(403).end(); return; }
  try {
    const content = await readFile(file);
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(content);
  } catch {
    res.writeHead(404).end('Not found');
  }
}).listen(port, () => console.log(`http://localhost:${port}  (data: ${dataDir})`));
