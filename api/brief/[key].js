// Vercel function: the private briefing page ChatGPT reads. Plain Markdown:
// her live roles, preferences and server status, plus how to propose changes.
// The long key in the address is the password (same MCP_KEY as the connector).

import { briefing } from '../../lib/actions.mjs';
import { getFile, putFile, readTree } from '../../lib/github.mjs';
import { sameText } from '../../lib/gate.mjs';

export default async function handler(req, res) {
  const key = process.env.MCP_KEY;
  if (!key || !sameText(String(req.query.key || ''), key)) return res.status(404).send('Not found.');
  const site = `https://${req.headers['x-forwarded-host'] || req.headers.host}`;
  try {
    const text = await briefing({ getFile, putFile, readTree }, { site, key });
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex');
    return res.status(200).send(text);
  } catch (err) {
    return res.status(502).send(`Next Move couldn’t load the job search right now: ${err.message}`);
  }
}
