// Vercel function: asks the server to do something by leaving a command file
// in the data repo. The bridge on ai-main picks it up within a minute.

import { putFile } from '../lib/github.mjs';

const COMMANDS = ['search_now'];

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' });
  const { command } = req.body || {};
  if (!COMMANDS.includes(command)) return res.status(400).json({ error: 'Unknown command.' });
  const at = new Date().toISOString();
  const path = `commands/${at.replace(/[:.]/g, '-')}-${command.replace(/_/g, '-')}.json`;
  try {
    await putFile(path, `${JSON.stringify({ command, requested_at: at, by: 'dashboard' }, null, 2)}\n`, `Ask the server: ${command.replace(/_/g, ' ')} (from the site)`);
    return res.status(200).json({ ok: true });
  } catch (err) {
    return res.status(502).json({ error: err.message });
  }
}
