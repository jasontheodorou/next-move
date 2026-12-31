// Vercel function: an action link from ChatGPT. Opening it (GET) only shows
// what will change, in plain words, with a Confirm button; link previews and
// accidental taps change nothing. Pressing Confirm (POST) makes the changes,
// saved to GitHub like everything else. The key in the address is MCP_KEY.

import { planActions, rolesAndPreferences, runPlan } from '../../lib/actions.mjs';
import { getFile, putFile, readTree } from '../../lib/github.mjs';
import { sameText } from '../../lib/gate.mjs';

const store = { getFile, putFile, readTree };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function page(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)} · Next move</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62..125,100..900&family=Instrument+Sans:wght@400..600&display=swap">
<style>
:root{--bone:#FAF9F7;--hair:#E4E2DD;--ink:#1A1C1E;--soft:#4E5256;--gold:#C9A55A}
*{box-sizing:border-box}html,body{margin:0}body{background:var(--bone);color:var(--ink);font-family:'Instrument Sans',system-ui,sans-serif;font-size:1.0625rem;line-height:1.5;-webkit-font-smoothing:antialiased}
header{display:grid;place-items:center;min-height:48px;background:rgb(26 28 30 / .92);color:#fff;font-family:'Archivo','Arial Black',sans-serif;font-variation-settings:"wdth" 125;font-weight:900;font-size:1.25rem;text-transform:uppercase}
main{max-width:560px;margin:0 auto;padding:40px 18px 64px}h1{margin:0 0 20px;font-size:2rem;font-weight:400;letter-spacing:-.04em;line-height:1.1}
ul{margin:0;padding:0;list-style:none;border-top:1px solid var(--ink)}li{padding:14px 0;border-bottom:1px solid var(--hair)}
.issue{display:block;margin-top:4px;color:var(--soft)}.tag{padding:1px 7px 2px;border-radius:2px;background:var(--gold);color:var(--ink);font-size:.875rem}
button{width:100%;min-height:52px;margin-top:24px;border:1px solid var(--ink);border-radius:2px;background:var(--ink);color:var(--bone);font:inherit;font-weight:500;cursor:pointer}
p{color:var(--soft)}a{color:var(--ink)}
</style></head><body><header>Next move</header><main>${body}</main></body></html>`;
}

export default async function handler(req, res) {
  const key = process.env.MCP_KEY;
  if (!key || !sameText(String(req.query.key || ''), key)) return res.status(404).send('Not found.');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  const query = { ...req.query };
  delete query.key;

  try {
    const { steps, problems } = planActions(query, await rolesAndPreferences(store));
    if (req.method === 'POST') {
      const results = await runPlan(store, steps);
      const items = results.map(r => `<li>${r.ok ? '' : '<span class="tag">Not done</span> '}${esc(r.line)}${r.issues.map(i => `<span class="issue">${esc(i)}</span>`).join('')}</li>`).join('');
      return res.status(200).send(page('Done', `<h1>${results.every(r => r.ok) ? 'Done' : 'Mostly done'}</h1><ul>${items}</ul><p>Saved. The Next Move website shows it within 30 seconds. You can go back to ChatGPT now.</p>`));
    }
    if (!steps.length) {
      return res.status(200).send(page('Nothing to do', `<h1>Nothing to change</h1>${problems.length ? `<ul>${problems.map(p => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}<p>This link didn’t ask for any change Next Move understands. Ask ChatGPT for a new one.</p>`));
    }
    const action = `/api/do/${encodeURIComponent(key)}?${new URLSearchParams(Object.entries(query).flatMap(([k, v]) => (Array.isArray(v) ? v : [v]).map(x => [k, x]))).toString()}`;
    return res.status(200).send(page('Confirm', `<h1>Confirm these changes</h1><ul>${steps.map(s => `<li>${esc(s.line)}</li>`).join('')}${problems.map(p => `<li><span class="tag">Skipped</span> ${esc(p)}</li>`).join('')}</ul>
<form method="post" action="${esc(action)}"><button type="submit">Confirm</button></form><p>Nothing changes until you press Confirm.</p>`));
  } catch (err) {
    return res.status(502).send(page('Problem', `<h1>Something went wrong</h1><p>${esc(err.message)}</p><p>Try the link again in a minute.</p>`));
  }
}
