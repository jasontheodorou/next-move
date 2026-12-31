// Vercel function: everything the dashboard shows, read live from the private
// data repo. Nothing is built or deployed when data changes.

import { readAll } from '../lib/github.mjs';
import { parseRole } from '../lib/parse-role.mjs';

const json = text => { try { return text ? JSON.parse(text) : null; } catch { return null; } };

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Use GET.' });
  try {
    const repo = await readAll();
    const jobs = (repo.jobs?.entries || [])
      .filter(e => e.name.endsWith('.md') && e.object?.text)
      .map(e => parseRole(e.object.text, e.name.replace(/\.md$/, '')))
      .filter(Boolean);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({
      revision: repo.head?.oid || null,
      jobs,
      activity: json(repo.activity?.text) || [],
      health: json(repo.health?.text) || null,
      preferences: json(repo.prefs?.text) || null,
    });
  } catch (err) {
    return res.status(502).json({ error: err.message });
  }
}
