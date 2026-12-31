// What ChatGPT can do in Next Move, as tools. Each one reads or changes files
// in the private data repo, exactly as the website and Codex do: GitHub stays
// the one shared record. The transport (api/mcp/[key].js) just calls these.

import { STAGES, parseRole, formatRole } from './parse-role.mjs';
import { checkFile } from '../backend/prmerge.mjs';
import { detectBoard, boardExists, findBoardByName } from './boards.mjs';

export const INSTRUCTIONS = `Next Move is Bosola's job search. A search engine finds and scores social media roles around the clock; she decides what happens next.
- Start with get_overview when she asks how things are going or what to look at.
- Refer to roles by company and title. Use the "ref" values only inside tool calls.
- Never invent details. Salaries are only what the advert says; "not stated" means unknown.
- To discard roles, set stage "passed"; to shortlist, stage "lead". Several roles can be changed in one call.
- Change preferences only as she asks, and say what changed in plain words.
- She makes every application herself. Never claim to have applied for anything.
- If the server is offline, say so and that Jay needs to check it; her changes are still saved.`;

const HUMAN_EDITS = ['status', 'next_step', 'next_date', 'next_time', 'contact', 'last_heard', 'applied_on'];
const LIVE = ['applied', 'talking', 'interviewing', 'offer'];

const ro = title => ({ title, readOnlyHint: true, destructiveHint: false, openWorldHint: false });
const rw = title => ({ title, readOnlyHint: false, destructiveHint: false, openWorldHint: false });

export const TOOLS = [
  { name: 'get_overview', annotations: ro('Job search overview'),
    description: 'The whole job search at a glance: best new roles in the pipeline, leads, live applications with next steps, and whether the search engine is running. Use first for "how are things going?" or "what should I look at today?".',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'find_roles', annotations: ro('Find roles'),
    description: 'Search roles by words (company, title, location), stage and minimum fit score. Returns the best matches first.',
    inputSchema: { type: 'object', additionalProperties: false, properties: {
      query: { type: 'string', description: 'Words to look for, e.g. "Monzo" or "head of social"' },
      stage: { type: 'string', enum: STAGES, description: 'Only roles in this stage' },
      min_score: { type: 'number', description: 'Only roles with at least this fit score (0-100)' },
      limit: { type: 'number', description: 'How many to return (default 15, max 50)' },
    } } },
  { name: 'get_role', annotations: ro('Role details'),
    description: 'Everything about one role: salary, location, fit reason, link to the advert, stage, next step and her notes.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['role'], properties: {
      role: { type: 'string', description: 'The role\'s ref, or company and title words, e.g. "Monzo head of social"' },
    } } },
  { name: 'update_roles', annotations: rw('Update roles'),
    description: 'Change one or more roles: move them to a stage (lead = shortlist, passed = discard, applied, talking, interviewing, offer, closed), set a status note, next step and date, contact, or add a note. Dates are YYYY-MM-DD, times HH:MM (UK).',
    inputSchema: { type: 'object', additionalProperties: false, required: ['roles'], properties: {
      roles: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 25, description: 'Refs (or company and title words) of the roles to change' },
      stage: { type: 'string', enum: STAGES },
      status: { type: 'string', description: 'Short note on the lead card, e.g. "Ready to apply"' },
      next_step: { type: 'string' }, next_date: { type: 'string' }, next_time: { type: 'string' },
      contact: { type: 'string' }, last_heard: { type: 'string' }, applied_on: { type: 'string' },
      add_note: { type: 'string', description: 'A sentence to add to the role\'s notes' },
    } } },
  { name: 'get_preferences', annotations: ro('Search preferences'),
    description: 'What the search looks for: target roles, salary floors, locations, excluded words and companies, minimum score, sources and schedule.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'update_preferences', annotations: rw('Change search preferences'),
    description: 'Change search preferences. Pass only the keys to change; lists replace the old list, so include existing items you want to keep (read get_preferences first). Numbers stay numbers, e.g. {"permanent_min_salary": 80000}. Common keys: roles, permanent_min_salary, day_rate_min, min_score, title_exclude, exclude_companies, avoid, prefer_b2c, sources, schedule, extra_guidance.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['changes'], properties: {
      changes: { type: 'object', description: 'Keys and new values' },
    } } },
  { name: 'get_watchlist', annotations: ro('Company watchlist'),
    description: 'Companies whose own job boards are checked directly (up to 50).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'update_watchlist', annotations: rw('Change company watchlist'),
    description: 'Add or remove companies on the watchlist. For each company to add, give its name and, if known, a careers or job-board URL; without a URL the tool looks for a Greenhouse or Ashby board itself. Only Greenhouse, Ashby, Workday and BambooHR boards can be watched; others are reported back.',
    inputSchema: { type: 'object', additionalProperties: false, properties: {
      add: { type: 'array', maxItems: 20, items: { type: 'object', additionalProperties: false, required: ['name'], properties: {
        name: { type: 'string' }, careers_url: { type: 'string' }, domain: { type: 'string', description: 'Company website, e.g. spotify.com, for its logo' },
      } } },
      remove: { type: 'array', maxItems: 50, items: { type: 'string' }, description: 'Company names to stop watching' },
    } } },
  { name: 'search_now', annotations: rw('Search now'),
    description: 'Ask the search engine to run a search straight away. New roles appear in the pipeline as they are scored, usually within 15 to 60 minutes.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'get_activity', annotations: ro('Search engine activity'),
    description: 'What the search engine is doing and has done: whether it is online, current and upcoming searches, recent results, any problem, and the latest morning report.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
];

// ---------- helpers ----------

const londonToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());
const parseJson = text => { try { return text ? JSON.parse(text) : null; } catch { return null; } };
const minutesSince = iso => iso ? Math.round((Date.now() - Date.parse(iso)) / 60000) : null;

function brief(r) {
  const out = { ref: r.slug, company: r.company, role: r.role, stage: r.stage, salary: r.salary || 'not stated' };
  for (const k of ['location', 'score', 'fit', 'status', 'next_step', 'next_date', 'next_time', 'found_on', 'link']) if (r[k]) out[k] = r[k];
  if (out.score) out.score = Number(out.score);
  return out;
}

const byScore = (a, b) => Number(b.score || 0) - Number(a.score || 0);
const words = s => String(s || '').toLowerCase().split(/[^a-z0-9£]+/).filter(Boolean);

// Finds a role from a ref, an id, or words like "Monzo head of social".
export function resolveRole(roles, ref) {
  const exact = roles.find(r => r.slug === ref || r.id === ref);
  if (exact) return { role: exact };
  const want = words(ref);
  if (!want.length) return { error: 'No role given.' };
  const scored = roles.map(r => {
    const hay = words(`${r.company} ${r.role} ${r.location}`);
    return { r, hits: want.filter(w => hay.some(h => h.startsWith(w))).length };
  }).filter(x => x.hits === want.length);
  if (scored.length === 1) return { role: scored[0].r };
  if (!scored.length) return { error: `No role matches "${ref}".` };
  const active = scored.filter(x => !['passed', 'closed'].includes(x.r.stage));
  if (active.length === 1) return { role: active[0].r };
  return { error: `"${ref}" matches ${scored.length} roles; be more specific.`, candidates: scored.slice(0, 5).map(x => brief(x.r)) };
}

function serverState(health) {
  const mins = minutesSince(health?.last_seen);
  if (mins == null) return { online: false, summary: 'The search engine hasn’t checked in yet.' };
  const online = mins <= 30;
  return {
    online,
    summary: online ? `Online, last checked in ${mins} min ago.` : `Offline: last seen ${Math.round(mins / 60)} h ago. Jay needs to check the server; changes are still saved.`,
    problem: health.problem || null,
    last_search: health.last_run || null,
    in_pipeline: health.roles_in_pipeline ?? null,
  };
}

// Applies one update to a role file's text. Returns the new text.
export function applyRoleUpdate(text, slug, args, today = londonToday()) {
  const role = parseRole(text, slug);
  if (!role) throw new Error(`${slug} isn’t a readable role file.`);
  const fields = { ...role };
  const notes = fields.notes || '';
  delete fields.slug; delete fields.notes;
  if (args.stage) {
    if (!STAGES.includes(args.stage)) throw new Error(`Unknown stage "${args.stage}".`);
    if (fields.stage === 'prospect' && args.stage !== 'prospect' && !fields.decided_on) fields.decided_on = today;
    if (args.stage === 'prospect') delete fields.decided_on;
    if (args.stage === 'applied' && !fields.applied_on && !args.applied_on) fields.applied_on = today;
    if (args.stage === 'lead' && !fields.status && !args.status) fields.status = 'Preparing';
    fields.stage = args.stage;
  }
  for (const k of HUMAN_EDITS) if (typeof args[k] === 'string') fields[k] = args[k].trim() || undefined;
  const added = args.add_note ? `${notes ? `${notes}\n\n` : ''}${today}: ${args.add_note.trim()}` : notes;
  return formatRole(fields, added);
}

// Merges preference changes: objects merge, everything else replaces.
export function mergePreferences(current, changes) {
  const out = { ...current };
  for (const [k, v] of Object.entries(changes || {})) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && current[k] && typeof current[k] === 'object' && !Array.isArray(current[k])
      ? { ...current[k], ...v } : v;
  }
  return out;
}

// ---------- the tools ----------

export function createTools(store) {
  async function roles() {
    const files = await store.readTree('jobs');
    return files.filter(f => f.name.endsWith('.md') && f.text).map(f => parseRole(f.text, f.name.replace(/\.md$/, ''))).filter(Boolean);
  }
  const readJson = async path => parseJson((await store.getFile(path))?.text);

  // Writes a file, re-reading and retrying once if it changed underneath us.
  async function save(path, change, message) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const file = await store.getFile(path);
      const next = change(file?.text ?? null);
      if (next == null || next === file?.text) return false;
      const result = await store.putFile(path, next, message, file?.sha);
      if (!result.conflict) return true;
    }
    throw new Error(`${path} changed at the same moment; try again.`);
  }

  const handlers = {
    async get_overview() {
      const [all, health] = await Promise.all([roles(), readJson('server/health.json')]);
      const today = londonToday();
      const pipeline = all.filter(r => r.stage === 'prospect').sort(byScore);
      const leads = all.filter(r => r.stage === 'lead').sort(byScore);
      const live = all.filter(r => LIVE.includes(r.stage)).sort((a, b) => String(a.next_date || '9').localeCompare(String(b.next_date || '9')));
      return {
        server: serverState(health),
        counts: { pipeline: pipeline.length, leads: leads.length, applications: live.length },
        due_today: live.filter(r => r.next_date === today).map(brief),
        best_in_pipeline: pipeline.slice(0, 10).map(brief),
        new_today: pipeline.filter(r => r.found_on === today).length,
        leads: leads.map(brief),
        applications: live.map(brief),
      };
    },

    async find_roles({ query, stage, min_score, limit = 15 } = {}) {
      const want = words(query);
      const list = (await roles())
        .filter(r => !stage || r.stage === stage)
        .filter(r => min_score == null || Number(r.score || 0) >= min_score)
        .filter(r => !want.length || want.every(w => words(`${r.company} ${r.role} ${r.location} ${r.source}`).some(h => h.startsWith(w))))
        .sort(byScore);
      return { total: list.length, roles: list.slice(0, Math.min(limit, 50)).map(brief) };
    },

    async get_role({ role }) {
      const found = resolveRole(await roles(), role);
      if (found.error) return found;
      const r = found.role;
      return { ...brief(r), ...Object.fromEntries(Object.entries(r).filter(([k]) => !['slug', 'notes'].includes(k))), ref: r.slug, notes: r.notes || '' };
    },

    async update_roles(args) {
      const all = await roles();
      const done = [], problems = [];
      for (const ref of args.roles) {
        const found = resolveRole(all, ref);
        if (found.error) { problems.push(found.error); continue; }
        const r = found.role;
        const verb = args.stage === 'passed' ? 'Discard' : args.stage ? `Move to ${args.stage}:` : 'Update';
        try {
          const changed = await save(`jobs/${r.slug}.md`, text => text && applyRoleUpdate(text, r.slug, args), `${verb} ${r.company}, ${r.role} (from ChatGPT)`);
          done.push(`${r.company}, ${r.role}${changed ? '' : ' (already like that)'}`);
        } catch (err) { problems.push(`${r.company}: ${err.message}`); }
      }
      return { updated: done, problems, note: done.length ? 'Saved. The website shows it within 30 seconds.' : undefined };
    },

    async get_preferences() { return (await readJson('preferences.json')) || { error: 'preferences.json is missing.' }; },

    async update_preferences({ changes }) {
      if (!changes || typeof changes !== 'object' || Array.isArray(changes)) return { error: 'Pass the changes as an object.' };
      let problem = null, next = null;
      const changed = await save('preferences.json', text => {
        next = mergePreferences(parseJson(text) || {}, changes);
        const out = `${JSON.stringify(next, null, 2)}\n`;
        problem = checkFile('preferences.json', 'modified', out);
        return problem ? null : out;
      }, `Change preferences: ${Object.keys(changes).join(', ')} (from ChatGPT)`);
      if (problem) return { error: problem };
      return { saved: changed, now: Object.fromEntries(Object.keys(changes).map(k => [k, next[k]])), note: 'The search uses this from its next run (within a few minutes).' };
    },

    async get_watchlist() {
      const list = (await readJson('companies.json')) || [];
      return { count: list.length, limit: 50, companies: list.map(c => ({ name: c.name, board: c.board })) };
    },

    async update_watchlist({ add = [], remove = [] } = {}) {
      const added = [], skipped = [];
      const toAdd = [];
      for (const item of add) {
        let found = item.careers_url ? detectBoard(item.careers_url) : null;
        if (item.careers_url && !found) { skipped.push(`${item.name}: that page isn’t a Greenhouse, Ashby, Workday or BambooHR board. It will still be found through LinkedIn, Indeed and Adzuna.`); continue; }
        if (found && !(await boardExists(found))) { skipped.push(`${item.name}: that board didn’t answer.`); continue; }
        if (!found) found = await findBoardByName(item.name);
        if (!found) { skipped.push(`${item.name}: couldn’t find a board it can watch. Try giving the address of one of its job adverts. It will still be found through LinkedIn, Indeed and Adzuna.`); continue; }
        toAdd.push({ name: item.name, board: found.board, url: found.url, ...(item.domain ? { domain: item.domain } : {}) });
      }
      const removeSet = new Set(remove.map(n => n.toLowerCase()));
      // Drop duplicates up front, so the commit message only names real changes.
      const current = ((await readJson('companies.json')) || []).filter(c => !removeSet.has(c.name.toLowerCase()));
      for (let i = toAdd.length - 1; i >= 0; i--) {
        const c = toAdd[i];
        if (current.some(x => x.url === c.url || x.name.toLowerCase() === c.name.toLowerCase())) { skipped.push(`${c.name}: already on the watchlist.`); toAdd.splice(i, 1); }
      }
      let problem = null, count = 0;
      await save('companies.json', text => {
        let list = (parseJson(text) || []).filter(c => !removeSet.has(c.name.toLowerCase()));
        for (const c of toAdd) {
          if (list.some(x => x.url === c.url || x.name.toLowerCase() === c.name.toLowerCase())) { skipped.push(`${c.name}: already on the watchlist.`); continue; }
          if (list.length >= 50) { skipped.push(`${c.name}: the watchlist is full (50). Remove one first.`); continue; }
          list.push(c); added.push(`${c.name} (${c.board})`);
        }
        list = list.sort((a, b) => a.name.localeCompare(b.name));
        count = list.length;
        const out = `${JSON.stringify(list, null, 2)}\n`;
        problem = checkFile('companies.json', 'modified', out);
        return problem ? null : out;
      }, `Watchlist: ${[...toAdd.map(c => `add ${c.name}`), ...remove.map(n => `remove ${n}`)].join(', ') || 'no change'} (from ChatGPT)`);
      if (problem) return { error: problem };
      return { added, removed: remove, skipped, watching: count };
    },

    async search_now() {
      const at = new Date().toISOString();
      await store.putFile(`commands/${at.replace(/[:.]/g, '-')}-search-now.json`, `${JSON.stringify({ command: 'search_now', requested_at: at, by: 'chatgpt' }, null, 2)}\n`, 'Ask the server: search now (from ChatGPT)');
      return { requested: true, note: 'The search engine starts within a minute. New roles appear as they’re scored, usually within 15 to 60 minutes.' };
    },

    async get_activity() {
      const [health, activity, reports] = await Promise.all([readJson('server/health.json'), readJson('server/activity.json'), store.readTree('reports/daily').catch(() => [])]);
      const latest = reports.filter(r => r.name.endsWith('.md')).sort((a, b) => b.name.localeCompare(a.name))[0];
      return { server: serverState(health), activity: activity || [], latest_report: latest ? { date: latest.name.replace(/\.md$/, ''), text: latest.text } : null };
    },
  };

  return {
    list: () => TOOLS,
    async call(name, args = {}) {
      const handler = handlers[name];
      if (!handler) throw Object.assign(new Error(`Unknown tool ${name}`), { code: -32602 });
      return handler(args || {});
    },
  };
}
