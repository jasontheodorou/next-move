// The bridge's loop, once a minute:
//   1. pull the data repo, merge ChatGPT's pull requests, pull again
//   2. apply changed preferences or companies to JobOps
//   3. run commands (e.g. "search now")
//   4. start searches when they're due (never two at once)
//   5. export newly scored roles, refresh existing ones, send discards to JobOps
//   6. write activity, health and the morning report, then push one commit
// JobOps finds and scores; GitHub holds every human decision.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { checkRole } from './filters.mjs';
import { newRoleFile, refreshRoleFile } from './roles.mjs';
import { applyCompanies, applyPreferences, hashOf } from './setup.mjs';
import { dailyReport } from './report.mjs';
import { COMMANDS } from './prmerge.mjs';
import { log, warn } from './log.mjs';

const MIN = 60 * 1000;
const HEARTBEAT_MS = 15 * MIN;

const londonClock = d => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
const londonDate = d => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(d);

export function loadState(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return {}; }
}
export function saveState(file, state) { writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`); }

// Which searches are due. With an Adzuna key the company boards are checked
// often (they ride along with Adzuna); without one they join the wider search.
export function dueRuns({ now, state, prefs, adzuna }) {
  const sources = prefs.sources || {};
  const wideSources = ['indeed', 'linkedin', 'glassdoor'].filter(s => sources[s]);
  const watchEvery = (prefs.schedule?.watchlist_minutes ?? 30) * MIN;
  const wideEvery = (prefs.schedule?.wide_minutes ?? 120) * MIN;
  const backoff = state.wideBackoffUntil && now < state.wideBackoffUntil;
  const runs = [];
  if (adzuna && sources.adzuna !== false && now - (state.lastWatchRun || 0) >= watchEvery) {
    runs.push({ kind: 'watch', label: 'Checking company boards and Adzuna', sources: ['adzuna'] });
  }
  if (!backoff && wideSources.length && now - (state.lastWideRun || 0) >= wideEvery) {
    const names = { indeed: 'Indeed', linkedin: 'LinkedIn', glassdoor: 'Glassdoor' };
    runs.push({ kind: 'wide', label: `Searching ${wideSources.map(s => names[s]).join(' and ')}${adzuna ? '' : ', plus company boards'}`, sources: wideSources });
  }
  return runs;
}

export class Bridge {
  constructor({ config, jobops, repo, prs }) {
    Object.assign(this, { config, jobops, repo, prs });
    this.state = loadState(config.stateFile);
    this.state.commented ??= [];
    this.notes = [];          // what happened this tick, for the commit message
    this.problem = null;      // a plain-English problem for health.json
  }

  note(text) { this.notes.push(text); log(text); }

  activity(entry) {
    const list = (this.state.activity || []).filter(a => a.state !== 'done' || Date.now() - Date.parse(a.finished || 0) < 6 * 60 * MIN);
    list.unshift({ ...entry, at: new Date().toISOString() });
    this.state.activity = list.slice(0, 20);
  }

  async tick() {
    this.notes = [];
    this.problem = null;
    const now = Date.now();
    this.repo.pull();

    await this.mergePullRequests();
    const prefs = this.repo.readJson('preferences.json', null);
    const companies = this.repo.readJson('companies.json', []);
    if (!prefs) { this.problem = 'preferences.json is missing or not valid JSON.'; return this.finish(now); }

    const jobopsUp = await this.jobops.health();
    if (!jobopsUp) { this.problem = 'JobOps isn’t answering on ai-main.'; return this.finish(now, { jobops: 'down' }); }

    await this.applyChanges(prefs, companies);
    const asked = this.runCommands();
    await this.startRuns({ now, prefs, force: asked });
    await this.watchRun();
    await this.exportRoles(prefs, companies);
    await this.sendDiscards();
    await this.maybeReport(now);
    return this.finish(now, { jobops: 'ok' });
  }

  async mergePullRequests() {
    try {
      const results = await this.prs.process(this.state.commented);
      this.state.commented = this.state.commented.slice(-50);
      const merged = results.filter(r => r.merged);
      for (const r of merged) this.activity({ title: `Merged a change from ChatGPT: ${r.title}`, state: 'done', finished: new Date().toISOString() });
      for (const r of results.filter(x => !x.merged)) this.problem = `A ChatGPT change (#${r.number}) needs a look: ${r.problems[0]}`;
      if (merged.length) { this.note(`Merged ${merged.length} change(s) from ChatGPT`); this.repo.pull(); }
    } catch (err) {
      warn('Pull requests:', err.message);
    }
  }

  async applyChanges(prefs, companies) {
    const proxyUrl = `http://127.0.0.1:${this.config.proxyPort}`;
    if (hashOf(prefs) !== this.state.prefsHash) {
      try {
        const failed = await applyPreferences(this.jobops, prefs, { model: this.config.model, proxyUrl });
        this.state.prefsHash = hashOf(prefs);
        this.activity({ title: 'Updated the search from preferences.json', state: 'done', finished: new Date().toISOString() });
        this.note('Applied preferences to JobOps');
        if (failed.length) this.problem = `JobOps didn’t accept: ${failed.join('; ')}`;
      } catch (err) { this.problem = `Couldn’t apply preferences: ${err.message}`; }
    }
    if (hashOf(companies) !== this.state.companiesHash) {
      try {
        await applyCompanies(this.jobops, companies);
        this.state.companiesHash = hashOf(companies);
        this.activity({ title: `Watching ${companies.length} company boards`, state: 'done', finished: new Date().toISOString() });
        this.note('Applied companies to JobOps');
      } catch (err) { this.problem = `Couldn’t update the company watchlist: ${err.message}`; }
    }
  }

  // Command files are removed once handled, and the commit says so.
  runCommands() {
    let searchNow = false;
    for (const name of this.repo.list('commands').filter(n => n.endsWith('.json'))) {
      const cmd = this.repo.readJson(`commands/${name}`, {});
      if (cmd.command === 'search_now') searchNow = true;
      else if (!COMMANDS.includes(cmd.command)) warn(`Unknown command in ${name}`);
      this.repo.remove(`commands/${name}`);
      this.note(`Handled command: ${cmd.command || name}`);
    }
    return searchNow;
  }

  async startRuns({ now, prefs, force }) {
    let status;
    try { status = await this.jobops.status(); } catch (err) { this.problem = `Couldn’t read JobOps status: ${err.message}`; return; }
    if (status?.isRunning) {
      if (force) this.activity({ title: 'Search requested; one is already running', state: 'done', finished: new Date().toISOString() });
      return;
    }
    let due = dueRuns({ now, state: this.state, prefs, adzuna: this.config.adzunaEnabled });
    if (force && !due.length) {
      const all = dueRuns({ now, state: {}, prefs, adzuna: this.config.adzunaEnabled });
      due = all.slice(-1);   // the widest search available
    }
    const run = due.find(r => r.kind === 'wide') || due[0];
    if (!run) return;
    // topN 1 with minSuitabilityScore 100: JobOps finds and scores, but never
    // starts CV tailoring or PDF generation.
    const config = { sources: run.sources, topN: 1, minSuitabilityScore: 100 };
    try {
      const result = await this.jobops.run(config);
      if (result === 'busy') return;
      this.state.currentRun = { kind: run.kind, label: run.label, started: new Date().toISOString() };
      if (run.kind === 'wide') { this.state.lastWideRun = now; if (!this.config.adzunaEnabled) this.state.lastWatchRun = now; }
      else this.state.lastWatchRun = now;
      this.note(`Started: ${run.label}`);
    } catch (err) {
      this.problem = `Couldn’t start a search: ${err.message}`;
      if (run.kind === 'wide') this.backoff();
    }
  }

  backoff() {
    const step = Math.min((this.state.wideBackoffStep || 0) + 1, 4);
    this.state.wideBackoffStep = step;
    this.state.wideBackoffUntil = Date.now() + 2 ** step * 30 * MIN;   // 1h, 2h, 4h, 8h
  }

  // Notices when the current run has finished, and records how it went.
  async watchRun() {
    const current = this.state.currentRun;
    if (!current) return;
    let status;
    try { status = await this.jobops.status(); } catch { return; }
    if (status?.isRunning) return;
    const last = status?.lastRun || {};
    const failed = last.status === 'failed';
    this.activity({
      title: current.label,
      state: 'done',
      started: current.started,
      finished: new Date().toISOString(),
      detail: failed ? `Failed: ${last.errorMessage || 'see the bridge log'}` : `Found ${last.jobsDiscovered ?? 0} roles`,
    });
    if (failed) { this.problem = `The last search failed: ${last.errorMessage || 'unknown error'}`; if (current.kind === 'wide') this.backoff(); }
    else if (current.kind === 'wide') { this.state.wideBackoffStep = 0; this.state.wideBackoffUntil = 0; }
    this.state.currentRun = null;
    this.state.lastRun = { label: current.label, started: current.started, finished: new Date().toISOString(), status: last.status || 'completed', discovered: last.jobsDiscovered ?? 0 };
    this.note(`Finished: ${current.label}`);
  }

  async exportRoles(prefs, companies) {
    let jobs;
    try { jobs = await this.jobops.jobs(['discovered', 'ready']); }
    catch (err) { this.problem = `Couldn’t read roles from JobOps: ${err.message}`; return; }
    const byId = new Map(this.repo.roles().filter(r => r.role.id).map(r => [r.role.id, r]));
    let added = 0, refreshed = 0;
    for (const job of jobs) {
      if (job.suitabilityScore == null) continue;
      const existing = byId.get(job.id);
      if (existing) {
        if (['passed', 'closed'].includes(existing.role.stage)) continue;
        const text = refreshRoleFile(existing.text, existing.slug, job, companies);
        if (text && this.repo.write(`jobs/${existing.slug}.md`, text)) refreshed++;
        continue;
      }
      if (!checkRole(job, prefs).keep) continue;
      const file = newRoleFile(job, companies);
      if (this.repo.write(`jobs/${file.slug}.md`, file.text)) added++;
    }
    if (added) this.note(`Added ${added} new role${added === 1 ? '' : 's'} to the pipeline`);
    if (refreshed) this.note(`Refreshed ${refreshed} role${refreshed === 1 ? '' : 's'}`);
    this.state.lastSync = new Date().toISOString();
  }

  // Roles she discarded are marked skipped in JobOps, once each.
  async sendDiscards() {
    this.state.skipped ??= [];
    for (const { role } of this.repo.roles()) {
      if (role.stage !== 'passed' || !role.id || this.state.skipped.includes(role.id)) continue;
      try { await this.jobops.skip(role.id); this.state.skipped.push(role.id); }
      catch (err) { if (err.status === 404) this.state.skipped.push(role.id); else warn('Skip:', err.message); }
    }
    this.state.skipped = this.state.skipped.slice(-2000);
  }

  async maybeReport(now) {
    const prefs = this.repo.readJson('preferences.json', {});
    const at = prefs.schedule?.daily_report || '07:30';
    const today = londonDate(new Date(now));
    if (this.state.lastReport === today || londonClock(new Date(now)) < at) return;
    const runs = await this.jobops.runs().catch(() => []);
    const text = dailyReport({ now: new Date(now), roles: this.repo.roles().map(r => r.role), runs: Array.isArray(runs) ? runs : runs?.runs || [], health: { problem: this.problem } });
    this.repo.write(`reports/daily/${today}.md`, text);
    this.state.lastReport = today;
    this.note('Wrote the morning report');
  }

  // Writes activity and health, then pushes one commit if anything changed.
  async finish(now, extra = {}) {
    const current = this.state.currentRun;
    const upcoming = (() => {
      const prefs = this.repo.readJson('preferences.json', {});
      const next = dueRuns({ now: now + 24 * 60 * MIN, state: this.state, prefs, adzuna: this.config.adzunaEnabled })
        .map(r => {
          const every = (r.kind === 'wide' ? prefs.schedule?.wide_minutes ?? 120 : prefs.schedule?.watchlist_minutes ?? 30) * MIN;
          const last = r.kind === 'wide' ? this.state.lastWideRun : this.state.lastWatchRun;
          return { title: r.label, state: 'queued', started: new Date(Math.max((last || now) + every, now)).toISOString() };
        });
      return next.filter(n => !current || n.title !== current.label);
    })();
    const activity = [
      ...(current ? [{ title: current.label, state: 'running', started: current.started }] : []),
      ...upcoming,
      ...(this.state.activity || []).filter(a => a.state === 'done').slice(0, 10),
    ];
    const stable = JSON.stringify(activity.map(a => ({ ...a, at: undefined })));
    const activityChanged = stable !== this.state.lastActivity;
    if (activityChanged) { this.repo.writeJson('server/activity.json', activity); this.state.lastActivity = stable; }

    const health = {
      jobops: extra.jobops || 'unknown',
      model: this.config.model,
      roles_in_pipeline: this.repo.roles().filter(r => r.role.stage === 'prospect').length,
      last_run: this.state.lastRun || null,
      problem: this.problem,
      message: current ? current.label : '',
    };
    const healthKey = JSON.stringify(health);
    const beat = now - (this.state.lastHeartbeat || 0) >= HEARTBEAT_MS;
    if (healthKey !== this.state.lastHealth || beat || this.notes.length) {
      this.repo.writeJson('server/health.json', { last_seen: new Date(now).toISOString(), last_sync: this.state.lastSync || null, ...health });
      this.state.lastHealth = healthKey;
      this.state.lastHeartbeat = now;
    }

    const message = this.notes.length ? this.notes.join('; ') : activityChanged ? 'Update server activity' : 'Heartbeat';
    try { this.repo.commitAndPush(`Bridge: ${message}`); } catch (err) { warn('Commit:', err.message); }
    saveState(this.config.stateFile, this.state);
    if (this.problem) warn(this.problem);
  }
}

export function withLock(lockFile, fn) {
  if (existsSync(lockFile)) {
    const age = Date.now() - Number(readFileSync(lockFile, 'utf8') || 0);
    if (age < 10 * MIN) return Promise.resolve('locked');
  }
  writeFileSync(lockFile, String(Date.now()));
  return Promise.resolve(fn()).finally(() => { try { writeFileSync(lockFile, '0'); } catch { /* ignore */ } });
}
