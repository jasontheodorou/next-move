// Vercel function: Convert to lead, Discard, or Undo, by committing the change
// to the role's file in the private data repo. The site reads data live, so
// nothing is rebuilt; the bridge on ai-main picks the change up from GitHub.

import { getFile, putFile } from '../lib/github.mjs';
import { setStage, validSlug, londonToday } from '../lib/role-file.mjs';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' });
  const { slug, stage } = req.body || {};
  if (!validSlug(slug)) return res.status(400).json({ error: 'Unknown role.' });

  try {
    const path = `jobs/${slug}.md`;
    const file = await getFile(path);
    if (!file) return res.status(404).json({ error: 'That role isn’t in the repo any more.' });

    let text;
    try { text = setStage(file.text, stage, londonToday()); }
    catch (err) { return res.status(409).json({ error: err.message }); }

    const company = (text.match(/^company:\s*(.+)$/m) || [])[1] || slug;
    const words = { lead: `Convert ${company} to a lead`, passed: `Discard ${company}`, prospect: `Put ${company} back in the pipeline` };
    const saved = await putFile(path, text, `${words[stage]} (from the site)`, file.sha);
    if (saved.conflict) return res.status(409).json({ error: 'Someone changed this role at the same moment. Refresh and try again.' });
    return res.status(200).json({ ok: true });
  } catch (err) {
    return res.status(502).json({ error: err.message });
  }
}
