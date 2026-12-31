// Checks the ChatGPT connector's tools against an in-memory copy of the data repo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTools, resolveRole, applyRoleUpdate, mergePreferences, TOOLS } from '../../lib/mcp-tools.mjs';
import { detectBoard } from '../../lib/boards.mjs';
import { formatRole, parseRole } from '../../lib/parse-role.mjs';

function memoryStore(files) {
  const shas = {};
  let n = 0;
  return {
    files,
    async getFile(path) { return path in files ? { text: files[path], sha: shas[path] ||= `s${n++}` } : null; },
    async putFile(path, text, message, sha) { if (path in files && sha !== shas[path]) return { conflict: true }; files[path] = text; shas[path] = `s${n++}`; this.last = message; return { ok: true }; },
    async readTree(dir) { return Object.keys(files).filter(p => p.startsWith(`${dir}/`)).map(p => ({ name: p.slice(dir.length + 1), text: files[p] })); },
  };
}

const role = (company, title, stage, score, extra = {}) => formatRole({ id: `${company}-id`, company, role: title, stage, score: String(score), salary: '£80,000', found_on: '2026-12-31', ...extra });

function fixture() {
  return memoryStore({
    'jobs/monzo-head-of-social-aaa111.md': role('Monzo', 'Head of Social', 'prospect', 86),
    'jobs/wise-social-lead-bbb222.md': role('Wise', 'Social Media Lead', 'prospect', 72),
    'jobs/lush-social-manager-ccc333.md': role('Lush', 'Social Media Manager', 'lead', 65),
    'jobs/monzo-social-manager-ddd444.md': role('Monzo', 'Social Media Manager', 'passed', 60),
    'preferences.json': JSON.stringify({ roles: ['Head of Social'], permanent_min_salary: 70000, locations: { cities: ['London'], allow: ['london'] } }),
    'companies.json': JSON.stringify([{ name: 'Monzo', board: 'greenhouse', url: 'https://job-boards.greenhouse.io/monzo' }]),
    'server/health.json': JSON.stringify({ last_seen: new Date().toISOString(), roles_in_pipeline: 2 }),
    'server/activity.json': '[]',
  });
}

test('every tool has a name, description, schema and honest annotations', () => {
  for (const t of TOOLS) {
    assert.ok(t.name && t.description && t.inputSchema?.type === 'object', t.name);
    assert.equal(typeof t.annotations.readOnlyHint, 'boolean');
  }
  const writes = TOOLS.filter(t => !t.annotations.readOnlyHint).map(t => t.name).sort();
  assert.deepEqual(writes, ['search_now', 'update_preferences', 'update_roles', 'update_watchlist']);
});

test('overview: best pipeline roles first, server online', async () => {
  const o = await createTools(fixture()).call('get_overview');
  assert.equal(o.server.online, true);
  assert.deepEqual(o.best_in_pipeline.map(r => r.company), ['Monzo', 'Wise']);
  assert.equal(o.counts.leads, 1);
});

test('roles are found by plain words, preferring live ones', () => {
  const roles = Object.entries(fixture().files).filter(([p]) => p.startsWith('jobs/')).map(([p, t]) => parseRole(t, p.slice(5, -3)));
  assert.equal(resolveRole(roles, 'monzo head').role.company, 'Monzo');
  assert.equal(resolveRole(roles, 'monzo').role.role, 'Head of Social', 'the passed Monzo role is ignored');
  assert.match(resolveRole(roles, 'spotify').error, /No role/);
});

test('discarding and shortlisting in one go, in plain words', async () => {
  const store = fixture();
  const tools = createTools(store);
  const r = await tools.call('update_roles', { roles: ['wise', 'monzo head of social'], stage: 'passed' });
  assert.equal(r.updated.length, 2);
  assert.equal(parseRole(store.files['jobs/wise-social-lead-bbb222.md'], 'x').stage, 'passed');
  assert.ok(parseRole(store.files['jobs/wise-social-lead-bbb222.md'], 'x').decided_on);
  assert.match(store.last, /from ChatGPT/);
});

test('role updates keep notes and set sensible dates', () => {
  const text = role('Monzo', 'Head of Social', 'lead', 86) + 'Met Priya at an event.\n';
  const out = parseRole(applyRoleUpdate(text, 'm', { stage: 'applied', next_step: 'Hear back', add_note: 'Applied with the new CV.' }, '2027-01-04'), 'm');
  assert.equal(out.stage, 'applied');
  assert.equal(out.applied_on, '2027-01-04');
  assert.match(out.notes, /Met Priya[\s\S]*2027-01-04: Applied with the new CV\./);
  assert.equal(out.score, '86', 'machine fields untouched');
});

test('preferences: merge, validate, refuse bad numbers', async () => {
  const store = fixture();
  const tools = createTools(store);
  const ok = await tools.call('update_preferences', { changes: { permanent_min_salary: 80000, locations: { cities: ['London', 'Brighton'] } } });
  assert.equal(ok.saved, true);
  const prefs = JSON.parse(store.files['preferences.json']);
  assert.equal(prefs.permanent_min_salary, 80000);
  assert.deepEqual(prefs.locations.allow, ['london'], 'nested objects merge');
  const bad = await tools.call('update_preferences', { changes: { permanent_min_salary: '£90k' } });
  assert.match(bad.error, /number/);
  assert.deepEqual(mergePreferences({ a: [1, 2] }, { a: [3] }), { a: [3] });
});

test('watchlist: removes by name, reports what it cannot add', async () => {
  const store = fixture();
  const tools = createTools(store);
  const r = await tools.call('update_watchlist', { add: [{ name: 'Spotify', careers_url: 'https://www.lifeatspotify.com/jobs' }], remove: ['Monzo'] });
  assert.equal(JSON.parse(store.files['companies.json']).length, 0);
  assert.match(r.skipped[0], /isn’t a Greenhouse/);
});

test('board addresses are recognised', () => {
  assert.deepEqual(detectBoard('https://boards.greenhouse.io/monzo/jobs/123'), { board: 'greenhouse', token: 'monzo', url: 'https://job-boards.greenhouse.io/monzo' });
  assert.equal(detectBoard('https://jobs.ashbyhq.com/strava/abc').url, 'https://jobs.ashbyhq.com/strava');
  assert.equal(detectBoard('https://nike.wd1.myworkdayjobs.com/en-US/nke/job/x').url, 'https://nike.wd1.myworkdayjobs.com/nke');
  assert.equal(detectBoard('https://example.com/careers'), null);
});

test('search now leaves a command file', async () => {
  const store = fixture();
  await createTools(store).call('search_now');
  assert.ok(Object.keys(store.files).some(p => /^commands\/.+search-now\.json$/.test(p)));
});

import { planActions, briefing, runPlan } from '../../lib/actions.mjs';

test('action links become plain-English steps, and catch typos', () => {
  const store = fixture();
  const roles = Object.entries(store.files).filter(([p]) => p.startsWith('jobs/')).map(([p, t]) => parseRole(t, p.slice(5, -3)));
  const prefs = JSON.parse(store.files['preferences.json']);
  const { steps, problems } = planActions({
    shortlist: 'monzo-head-of-social-aaa111', discard: 'wise,spotify', min_salary: '£80k',
    exclude_company: 'Agency Ltd', watch: 'Notion', search: 'now',
  }, { roles, preferences: prefs });
  assert.deepEqual(steps.map(s => s.tool), ['update_roles', 'update_roles', 'update_preferences', 'update_watchlist', 'search_now']);
  assert.match(steps[0].line, /Shortlist: Monzo, Head of Social/);
  assert.match(steps[2].line, /minimum salary £80,000/);
  assert.equal(steps[2].args.changes.permanent_min_salary, 80000);
  assert.match(problems.join(), /spotify/);
  const move = planActions({ move: 'lush', to: 'applied', next_step: 'Call with Priya', next_date: '2027-01-05', note: 'Sent CV' }, { roles, preferences: prefs });
  assert.match(move.steps[0].line, /Lush, Social Media Manager: move to applied, next step: Call with Priya on 2027-01-05, note/);
  assert.match(planActions({ move: 'lush', to: 'maybe' }, { roles, preferences: prefs }).problems[0], /isn’t a stage/);
});

test('confirming an action link changes the files', async () => {
  const store = fixture();
  const roles = Object.entries(store.files).filter(([p]) => p.startsWith('jobs/')).map(([p, t]) => parseRole(t, p.slice(5, -3)));
  const { steps } = planActions({ discard: 'wise', min_salary: '85000' }, { roles, preferences: JSON.parse(store.files['preferences.json']) });
  const results = await runPlan(store, steps);
  assert.ok(results.every(r => r.ok));
  assert.equal(parseRole(store.files['jobs/wise-social-lead-bbb222.md'], 'x').stage, 'passed');
  assert.equal(JSON.parse(store.files['preferences.json']).permanent_min_salary, 85000);
});

test('the briefing gives ChatGPT data and the link format', async () => {
  const text = await briefing(fixture(), { site: 'https://nm.example', key: 'k1' });
  assert.match(text, /Monzo, Head of Social/);
  assert.match(text, /ref: monzo-head-of-social-aaa111/);
  assert.match(text, /https:\/\/nm\.example\/api\/do\/k1\?/);
  assert.match(text, /Minimum salary £70,000/);
});
