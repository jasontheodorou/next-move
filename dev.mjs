// Local preview: serves public/, rebuilds data.json when a data file changes,
// and answers the site's Convert / Discard / Undo by editing the role file.

import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { watch } from 'node:fs';
import { join, extname, normalize } from 'node:path';
import { build } from './build.mjs';
import { setStage, validSlug, londonToday } from './lib/role-file.mjs';

const root = new URL('.', import.meta.url).pathname;
const pub = join(root, 'public');
const port = Number(process.env.PORT) || 3017;
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml' };

build();

let timer;
for (const path of ['jobs', 'server', 'motivation.md']) {
  watch(join(root, path), { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(build, 150);
  });
}

// The same job as api/prospect.js on Vercel, but on the files here.
async function prospect(req, res) {
  const json = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  let body = '';
  for await (const chunk of req) body += chunk;
  let slug, stage;
  try { ({ slug, stage } = JSON.parse(body || '{}')); } catch { return json(400, { error: 'That request didn’t make sense.' }); }
  if (!validSlug(slug)) return json(400, { error: 'Unknown role.' });
  const file = join(root, 'jobs', `${slug}.md`);
  try {
    await writeFile(file, setStage(await readFile(file, 'utf8'), stage, londonToday()));
    json(200, { ok: true });
  } catch (err) {
    json(err.code === 'ENOENT' ? 404 : 409, { error: err.code === 'ENOENT' ? 'That role isn’t in the repo any more.' : err.message });
  }
}

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/prospect' && req.method === 'POST') return prospect(req, res);
  const file = normalize(join(pub, url.pathname === '/' ? 'index.html' : url.pathname));
  if (!file.startsWith(pub)) { res.writeHead(403).end(); return; }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
}).listen(port, () => console.log(`http://localhost:${port}`));
