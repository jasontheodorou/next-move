// Vercel function: Convert to lead, Discard, or Undo, by committing the
// change to the role's file in the GitHub repo. The commit triggers a rebuild.
//
// Needs these environment variables in Vercel:
//   GITHUB_TOKEN   a fine-grained token with Contents: read and write on the repo
//   GITHUB_REPO    owner/name, for example jasontheodorou/bosola-job-search
//   GITHUB_BRANCH  optional, defaults to main

import { setStage, validSlug, londonToday } from '../lib/role-file.mjs';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' });
  const { slug, stage } = req.body || {};
  if (!validSlug(slug)) return res.status(400).json({ error: 'Unknown role.' });

  const { GITHUB_TOKEN, GITHUB_REPO, GITHUB_BRANCH = 'main' } = process.env;
  if (!GITHUB_TOKEN || !GITHUB_REPO) return res.status(500).json({ error: 'The site isn’t connected to GitHub yet.' });

  const url = `https://api.github.com/repos/${GITHUB_REPO}/contents/jobs/${slug}.md`;
  const headers = { Authorization: `Bearer ${GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'User-Agent': 'bosola' };

  const got = await fetch(`${url}?ref=${encodeURIComponent(GITHUB_BRANCH)}`, { headers });
  if (got.status === 404) return res.status(404).json({ error: 'That role isn’t in the repo any more.' });
  if (!got.ok) return res.status(502).json({ error: 'GitHub didn’t answer. Try again.' });
  const file = await got.json();

  let text;
  try { text = setStage(Buffer.from(file.content, 'base64').toString('utf8'), stage, londonToday()); }
  catch (err) { return res.status(409).json({ error: err.message }); }

  const company = (text.match(/^company:\s*(.+)$/m) || [])[1] || slug;
  const words = { lead: `Convert ${company} to a lead`, passed: `Discard ${company}`, prospect: `Put ${company} back in prospects` };
  const put = await fetch(url, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ message: `${words[stage]} (from the site)`, content: Buffer.from(text).toString('base64'), sha: file.sha, branch: GITHUB_BRANCH }),
  });
  if (put.status === 409) return res.status(409).json({ error: 'Someone changed this role at the same moment. Refresh and try again.' });
  if (!put.ok) return res.status(502).json({ error: 'GitHub didn’t save it. Try again.' });
  return res.status(200).json({ ok: true });
}
