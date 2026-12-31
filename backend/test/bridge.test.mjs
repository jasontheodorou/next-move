// Checks the parts of the bridge that decide what reaches the data repo.
// Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSalary, checkRole, employmentType, priority } from '../filters.mjs';
import { newRoleFile, refreshRoleFile, bridgeFields } from '../roles.mjs';
import { checkFile } from '../prmerge.mjs';
import { dueRuns } from '../sync.mjs';
import { adjustChatBody } from '../ollama-proxy.mjs';
import { parseRole, formatRole, roleSlug } from '../../lib/parse-role.mjs';
import { jobopsSettings, scoringInstructions } from '../setup.mjs';

const prefs = {
  roles: ['Head of Social'], title_must_include: ['social'], title_exclude: ['junior', 'intern', 'executive'],
  permanent_min_salary: 70000, day_rate_min: 250, min_score: 60, exclude_companies: ['agency ltd'],
  sources: { indeed: true, linkedin: true, adzuna: true }, schedule: { watchlist_minutes: 30, wide_minutes: 120 },
};
const job = {
  id: 'abc123def456', title: 'Head of Social Media', employer: 'Monzo', location: 'London, UK',
  salary: '£80,000 - £95,000', suitabilityScore: 84, suitabilityReason: '"Own our social strategy" fits.',
  source: 'linkedin', jobUrl: 'https://linkedin.com/jobs/1', discoveredAt: '2026-12-31T10:00:00Z', jobType: 'fulltime',
};

test('salary parsing', () => {
  assert.deepEqual(parseSalary('£80,000 - £95,000'), { min: 80000, max: 95000, period: 'year' });
  assert.deepEqual(parseSalary('£75k'), { min: 75000, max: 75000, period: 'year' });
  assert.equal(parseSalary('£400 per day').period, 'day');
  assert.equal(parseSalary('550-650/day').max, 650);
  assert.equal(parseSalary(''), null);
  assert.equal(parseSalary('Competitive'), null);
});

test('filters keep good roles and explain rejections', () => {
  assert.equal(checkRole(job, prefs).keep, true);
  assert.match(checkRole({ ...job, title: 'Junior Social Executive' }, prefs).reasons.join(), /junior/);
  assert.match(checkRole({ ...job, salary: '£45,000' }, prefs).reasons.join(), /under £70,000/);
  assert.match(checkRole({ ...job, salary: '£200 per day' }, prefs).reasons.join(), /day rate/);
  assert.equal(checkRole({ ...job, salary: '' }, prefs).keep, true, 'no salary stated still passes');
  assert.match(checkRole({ ...job, location: 'Manchester' }, prefs).reasons.join(), /Manchester/);
  assert.equal(checkRole({ ...job, location: 'Manchester', isRemote: true }, prefs).keep, true);
  assert.match(checkRole({ ...job, title: 'Brand Manager' }, prefs).reasons.join(), /social/);
  assert.match(checkRole({ ...job, suitabilityScore: 40 }, prefs).reasons.join(), /fit 40/);
});

test('employment type and priority', () => {
  assert.equal(employmentType({ title: 'Social Strategist (Freelance)' }), 'freelance');
  assert.equal(employmentType({ title: 'Head of Social', jobType: 'contract' }), 'contract');
  assert.equal(employmentType(job), 'permanent');
  assert.equal(priority(85), 'high'); assert.equal(priority(70), 'medium'); assert.equal(priority(50), 'low');
});

test('new role files are prospects with the bridge fields', () => {
  const { slug, text } = newRoleFile(job, [{ name: 'Monzo', domain: 'monzo.com' }]);
  assert.equal(slug, 'monzo-head-of-social-media-def456');
  const role = parseRole(text, slug);
  assert.equal(role.stage, 'prospect');
  assert.equal(role.domain, 'monzo.com');
  assert.equal(role.salary_status, 'stated');
  assert.equal(role.score, '84');
  assert.equal(role.found_on, '2026-12-31');
});

test('refreshing never touches what a person owns', () => {
  const { slug, text } = newRoleFile(job, []);
  const edited = text.replace('stage: prospect', 'stage: lead\nnext_step: Call Priya') + 'My notes.\n';
  const refreshed = refreshRoleFile(edited, slug, { ...job, salary: '£85,000', suitabilityScore: 20, suitabilityReason: 'changed' }, []);
  const role = parseRole(refreshed, slug);
  assert.equal(role.stage, 'lead');
  assert.equal(role.next_step, 'Call Priya');
  assert.equal(role.notes, 'My notes.');
  assert.equal(role.salary, '£85,000', 'bridge fields do refresh');
  assert.equal(role.score, '84', 'score is never rewritten once set');
  assert.equal(refreshRoleFile(refreshed, slug, { ...job, salary: '£85,000' }, []), null, 'no change, no write');
});

test('format and parse round-trip, one line per value', () => {
  const text = formatRole({ company: 'A: B', stage: 'prospect', fit: 'line one\nline two' }, 'notes');
  const role = parseRole(text, 'x');
  assert.equal(role.company, 'A: B');
  assert.equal(role.fit, 'line one line two');
  assert.equal(roleSlug('Bloom & Wild', 'CRM Manager', 'zz-99'), 'bloom-wild-crm-manager-zz99');
});

test('pull request checks', () => {
  assert.equal(checkFile('jobs/monzo-x.md', 'modified', '---\ncompany: Monzo\nstage: lead\n---\n'), null);
  assert.match(checkFile('jobs/monzo-x.md', 'modified', '---\ncompany: Monzo\nstage: maybe\n---\n'), /stage/);
  assert.match(checkFile('jobs/monzo-x.md', 'removed', null), /deleted/);
  assert.match(checkFile('server/health.json', 'modified', '{}'), /isn’t something/);
  assert.match(checkFile('AGENTS.md', 'modified', 'x'), /isn’t something/);
  assert.equal(checkFile('preferences.json', 'modified', JSON.stringify({ roles: ['Head of Social'], permanent_min_salary: 80000 })), null);
  assert.match(checkFile('preferences.json', 'modified', JSON.stringify({ roles: ['x'], permanent_min_salary: '80k' })), /number/);
  assert.match(checkFile('companies.json', 'modified', JSON.stringify([{ name: 'X', board: 'lever', url: 'https://x' }])), /board/);
  assert.equal(checkFile('commands/a.json', 'added', '{"command":"search_now"}'), null);
  assert.match(checkFile('commands/a.json', 'added', '{"command":"delete_all"}'), /unknown command/);
});

test('scheduling: boards often with Adzuna, wider search every two hours, never early', () => {
  const now = Date.now();
  assert.deepEqual(dueRuns({ now, state: {}, prefs, adzuna: true }).map(r => r.kind), ['watch', 'wide']);
  assert.deepEqual(dueRuns({ now, state: { lastWatchRun: now - 10 * 60000, lastWideRun: now - 10 * 60000 }, prefs, adzuna: true }), []);
  assert.deepEqual(dueRuns({ now, state: {}, prefs, adzuna: false }).map(r => r.kind), ['wide']);
  assert.deepEqual(dueRuns({ now, state: { wideBackoffUntil: now + 60000 }, prefs, adzuna: false }), []);
});

test('the proxy switches thinking off', () => {
  assert.deepEqual(adjustChatBody({ model: 'm' }), { model: 'm', reasoning_effort: 'none', think: false });
  assert.deepEqual(adjustChatBody({ model: 'm' }, { withEffort: false }), { model: 'm', think: false });
});

test('JobOps settings come from preferences', () => {
  const s = jobopsSettings({ ...prefs, candidate: 'Experienced social lead.' });
  assert.deepEqual(s.searchTerms, ['Head of Social']);
  assert.equal(s.pdfRenderer, 'typst');
  assert.match(scoringInstructions({ ...prefs, candidate: 'Experienced social lead.' }), /£70,000/);
  assert.equal(bridgeFields({ ...job, salary: null }).salary_status, 'not stated');
});
