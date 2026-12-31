// A small pass-through between JobOps and Ollama, on 127.0.0.1 only.
// JobOps talks to Ollama's OpenAI-style endpoint and can't ask Qwen3 to skip
// its "thinking" step, which makes every score several times slower. This
// adds that switch to each chat request and passes everything else through
// untouched. Ollama's own settings are never changed.

import { createServer, request as httpRequest } from 'node:http';
import { log, warn } from './log.mjs';

// Fields added to every chat completion request. Older Ollama versions may
// not accept reasoning_effort "none"; if one refuses, the request is retried
// with only think: false.
export function adjustChatBody(body, { withEffort = true } = {}) {
  return withEffort ? { ...body, reasoning_effort: 'none', think: false } : { ...body, think: false };
}

let effortSupported = true;

async function forwardChat(target, req, raw, res) {
  let body;
  try { body = JSON.parse(raw.toString('utf8')); } catch { body = null; }
  const send = async payload => fetch(new URL(req.url, target), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: req.headers.authorization || 'Bearer ollama' },
    body: payload ? JSON.stringify(payload) : raw,
  });
  let up = await send(body && adjustChatBody(body, { withEffort: effortSupported }));
  if (up.status === 400 && body && effortSupported) {
    const text = await up.clone().text();
    if (/reasoning/i.test(text)) {
      effortSupported = false;
      warn('Ollama refused reasoning_effort "none"; using think: false only from now on.');
      up = await send(adjustChatBody(body, { withEffort: false }));
    }
  }
  res.writeHead(up.status, { 'Content-Type': up.headers.get('content-type') || 'application/json' });
  if (up.body) for await (const chunk of up.body) res.write(chunk);
  res.end();
}

function forwardAsIs(upstream, req, raw, res) {
  const headers = { ...req.headers, host: upstream.host, 'content-length': raw.length };
  const out = httpRequest({ hostname: upstream.hostname, port: upstream.port, path: req.url, method: req.method, headers }, up => {
    res.writeHead(up.statusCode, up.headers);
    up.pipe(res);
  });
  out.on('error', err => {
    warn('Ollama proxy:', err.message);
    if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Ollama is not answering.' }));
  });
  out.end(raw);
}

export function startProxy({ port, target }) {
  const upstream = new URL(target);
  const server = createServer(async (req, res) => {
    let raw = Buffer.alloc(0);
    for await (const chunk of req) raw = Buffer.concat([raw, chunk]);
    if (req.method === 'POST' && req.url.startsWith('/v1/chat/completions')) {
      try { await forwardChat(target, req, raw, res); }
      catch (err) {
        warn('Ollama proxy:', err.message);
        if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Ollama is not answering.' }));
      }
      return;
    }
    forwardAsIs(upstream, req, raw, res);
  });
  server.listen(port, '127.0.0.1', () => log(`Ollama proxy on 127.0.0.1:${port} → ${target}`));
  return server;
}
