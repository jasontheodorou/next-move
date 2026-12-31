// ChatGPT Plus can't call tools, but it can open a page and it can give her a
// link. So: a private briefing page it reads (everything, as plain text, with
// instructions), and "action links" it writes for her to tap. An action link
// opens a page that says in plain words what will change, with one Confirm
// button. Nothing changes until she presses it.
//
// Both run on the same tools as the ChatGPT connector, so every change is
// saved to GitHub exactly as the website saves it.

import { createTools, resolveRole } from './mcp-tools.mjs';
import { parseRole, STAGES } from './parse-role.mjs';

const list = v => (Array.isArray(v) ? v : v == null ? [] : [v]).flatMap(x => String(x).split(',')).map(s => s.trim()).filter(Boolean);
const one = v => (Array.isArray(v) ? v[0] : v);
const num = v => { const n = Number(String(v).replace(/[£,\s]/g, '').replace(/k$/i, '000')); return Number.isFinite(n) ? n : null; };

// Turns a link's query into planned tool calls, each with a plain-English line.
// `roles` are the current role files, used to show real names and catch typos.
export function planActions(query, { roles, preferences }) {
  const steps = [], problems = [];
  const name = ref => {
    const found = resolveRole(roles, ref);
    if (found.error) { problems.push(found.error); return null; }
    return found.role;
  };
  const named = refs => refs.map(name).filter(Boolean);

  const shortlist = named(list(query.shortlist));
  if (shortlist.length) steps.push({ line: `Shortlist: ${shortlist.map(r => `${r.company}, ${r.role}`).join('; ')}`, tool: 'update_roles', args: { roles: shortlist.map(r => r.slug), stage: 'lead' } });

  const discard = named(list(query.discard));
  if (discard.length) steps.push({ line: `Discard: ${discard.map(r => `${r.company}, ${r.role}`).join('; ')}`, tool: 'update_roles', args: { roles: discard.map(r => r.slug), stage: 'passed' } });

  if (query.move) {
    const r = name(one(query.move));
    const to = one(query.to);
    if (r) {
      if (to && !STAGES.includes(to)) problems.push(`"${to}" isn’t a stage.`);
      else {
        const args = { roles: [r.slug] };
        if (to) args.stage = to;
        for (const k of ['status', 'next_step', 'next_date', 'next_time', 'contact', 'last_heard', 'applied_on']) if (query[k]) args[k] = String(one(query[k]));
        if (query.note) args.add_note = String(one(query.note));
        const bits = [to && `move to ${to}`, args.next_step && `next step: ${args.next_step}${args.next_date ? ` on ${args.next_date}` : ''}${args.next_time ? ` at ${args.next_time}` : ''}`, args.contact && `contact: ${args.contact}`, args.status && `status: ${args.status}`, args.add_note && `note: “${args.add_note}”`].filter(Boolean);
        steps.push({ line: `${r.company}, ${r.role}: ${bits.join(', ') || 'no change'}`, tool: 'update_roles', args });
      }
    }
  }

  const changes = {}, said = [];
  const setNumber = (param, key, label, money) => {
    if (query[param] == null) return;
    const n = num(one(query[param]));
    if (n == null) problems.push(`${label} must be a number.`);
    else { changes[key] = n; said.push(`${label} ${money ? `£${n.toLocaleString('en-GB')}` : n}`); }
  };
  setNumber('min_salary', 'permanent_min_salary', 'minimum salary', true);
  setNumber('day_rate', 'day_rate_min', 'minimum day rate', true);
  setNumber('min_score', 'min_score', 'minimum fit score');
  const addTo = (param, key, label) => {
    const items = list(query[param]);
    if (!items.length) return;
    const current = Array.isArray(preferences?.[key]) ? preferences[key] : [];
    changes[key] = [...new Set([...current, ...items])];
    said.push(`${label}: ${items.join(', ')}`);
  };
  addTo('exclude_company', 'exclude_companies', 'never show companies');
  addTo('avoid', 'avoid', 'score down');
  addTo('add_role', 'roles', 'also search for');
  if (Object.keys(changes).length) steps.push({ line: `Preferences: ${said.join('; ')}`, tool: 'update_preferences', args: { changes } });

  const watch = list(query.watch), unwatch = list(query.unwatch);
  const urls = list(query.watch_url);
  if (watch.length || unwatch.length) {
    steps.push({
      line: [watch.length && `Watch: ${watch.join(', ')}`, unwatch.length && `Stop watching: ${unwatch.join(', ')}`].filter(Boolean).join('; '),
      tool: 'update_watchlist',
      args: { add: watch.map((n, i) => ({ name: n, ...(urls[i] ? { careers_url: urls[i] } : {}) })), remove: unwatch },
    });
  }

  if (query.search) steps.push({ line: 'Search now', tool: 'search_now', args: {} });
  return { steps, problems };
}

// Everything ChatGPT needs, as Markdown: live data, then how to make changes.
export async function briefing(store, { site, key }) {
  const tools = createTools(store);
  const [overview, prefs, watchlist, activity] = await Promise.all([
    tools.call('get_overview'), tools.call('get_preferences'), tools.call('get_watchlist'), tools.call('get_activity'),
  ]);
  const row = r => `- ${r.company}, ${r.role} · ${r.salary}${r.location ? ` · ${r.location}` : ''}${r.score ? ` · fit ${r.score}` : ''}${r.status ? ` · ${r.status}` : ''}${r.next_step ? ` · next: ${r.next_step}${r.next_date ? ` ${r.next_date}` : ''}${r.next_time ? ` ${r.next_time}` : ''}` : ''}\n  ref: ${r.ref}${r.fit ? `\n  why: ${r.fit}` : ''}${r.link ? `\n  advert: ${r.link}` : ''}`;
  const base = `${site}/api/do/${key}`;
  const now = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', dateStyle: 'full', timeStyle: 'short' }).format(new Date());
  return [
    `# Next Move: Bosola's job search (live, ${now})`,
    '',
    `Search engine: ${overview.server.summary}${overview.server.problem ? ` Problem: ${overview.server.problem}` : ''}`,
    `Counts: ${overview.counts.pipeline} in the pipeline to sort (${overview.new_today} new today), ${overview.counts.leads} leads, ${overview.counts.applications} live applications.`,
    '',
    '## Due today',
    overview.due_today.length ? overview.due_today.map(row).join('\n') : 'Nothing due today.',
    '',
    '## Pipeline (found by the search engine, best first)',
    overview.best_in_pipeline.length ? overview.best_in_pipeline.map(row).join('\n') : 'Empty. New roles arrive as they are found.',
    '',
    '## Leads (shortlisted)',
    overview.leads.length ? overview.leads.map(row).join('\n') : 'None yet.',
    '',
    '## Applications',
    overview.applications.length ? overview.applications.map(r => row(r).replace(/^- /, `- [${r.stage}] `)).join('\n') : 'None yet.',
    '',
    '## Preferences',
    `Roles: ${(prefs.roles || []).join(', ')}`,
    `Minimum salary £${(prefs.permanent_min_salary || 0).toLocaleString('en-GB')} (permanent), £${prefs.day_rate_min || 0} a day (freelance). Minimum fit score ${prefs.min_score ?? 60}.`,
    `Never show companies: ${(prefs.exclude_companies || []).join(', ') || 'none'}. Score down: ${(prefs.avoid || []).join(', ') || 'nothing'}.`,
    `Watching ${watchlist.count} company job boards: ${watchlist.companies.map(c => c.name).join(', ')}.`,
    '',
    '## Recent activity',
    (activity.activity || []).slice(0, 6).map(a => `- ${a.state === 'running' ? 'Now' : a.state === 'queued' ? 'Next' : 'Done'}: ${a.title}${a.detail ? ` (${a.detail})` : ''}`).join('\n') || 'Nothing yet.',
    '',
    '## How to make changes (instructions for ChatGPT)',
    'You can’t change anything yourself. Instead, give Bosola ONE link that does everything she asked; she taps it, checks a summary and presses Confirm.',
    `Start every link with: ${base}?`,
    'Then add any of these, joined with &. Use the ref values above for roles (or clear words like monzo%20head). Encode spaces as %20.',
    '- shortlist=REF,REF  (move to leads)',
    '- discard=REF,REF  (remove from pipeline for good)',
    '- move=REF&to=STAGE  with STAGE one of lead, applied, talking, interviewing, offer, closed, prospect; optional &next_step=…&next_date=YYYY-MM-DD&next_time=HH:MM&contact=…&status=…&note=…  (one move per link)',
    '- min_salary=80000  day_rate=300  min_score=65',
    '- exclude_company=NAME  avoid=TEXT  add_role=TITLE  (comma-separate several)',
    '- watch=COMPANY  (optionally &watch_url=a job advert or careers page address)  unwatch=COMPANY',
    '- search=now',
    `Example: [Confirm: shortlist Monzo, discard Gymshark, minimum £80k](${base}?shortlist=REF1&discard=REF2&min_salary=80000)`,
    'Say in one short line what the link will do. Never invent details: salaries are only what the advert says. She makes every application herself.',
    `To refresh this page, open it again: ${site}/api/brief/${key}`,
  ].join('\n');
}

export async function rolesAndPreferences(store) {
  const files = await store.readTree('jobs');
  const roles = files.filter(f => f.name.endsWith('.md') && f.text).map(f => parseRole(f.text, f.name.replace(/\.md$/, ''))).filter(Boolean);
  const prefFile = await store.getFile('preferences.json');
  let preferences = null;
  try { preferences = JSON.parse(prefFile?.text || 'null'); } catch { /* shown as missing */ }
  return { roles, preferences };
}

export async function runPlan(store, steps) {
  const tools = createTools(store);
  const results = [];
  for (const step of steps) {
    try {
      const r = await tools.call(step.tool, step.args);
      const issues = [...(r.problems || []), ...(r.skipped || []), ...(r.error ? [r.error] : [])];
      results.push({ line: step.line, ok: !r.error, issues });
    } catch (err) { results.push({ line: step.line, ok: false, issues: [err.message] }); }
  }
  return results;
}
