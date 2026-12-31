// Talks to JobOps' REST API on 127.0.0.1. JobOps needs a signed-in user for
// every /api call, so this logs in and logs in again when the token expires.
// All responses come wrapped as { ok, data, error }.

export class JobOps {
  constructor({ url, user, password }) {
    this.url = url.replace(/\/$/, '');
    this.user = user;
    this.password = password;
    this.token = null;
  }

  async raw(method, path, body, auth = true) {
    const headers = { 'Content-Type': 'application/json' };
    if (auth && this.token) headers.Authorization = `Bearer ${this.token}`;
    const res = await fetch(`${this.url}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* plain text */ }
    return { status: res.status, json, text };
  }

  // A request that signs in first, and once more if the token has expired.
  async call(method, path, body) {
    if (!this.token) await this.login();
    let r = await this.raw(method, path, body);
    if (r.status === 401) { await this.login(); r = await this.raw(method, path, body); }
    return r;
  }

  async data(method, path, body) {
    const r = await this.call(method, path, body);
    if (r.status >= 400 || r.json?.ok === false) {
      const reason = r.json?.error?.message || r.json?.error || r.json?.message || r.text?.slice(0, 200);
      const err = new Error(`JobOps ${method} ${path}: ${r.status} ${typeof reason === 'string' ? reason : JSON.stringify(reason)}`);
      err.status = r.status;
      throw err;
    }
    return r.json?.data ?? r.json;
  }

  async health() {
    try { return (await fetch(`${this.url}/health`)).ok; } catch { return false; }
  }

  // Creates the one admin user on a fresh install; does nothing afterwards.
  async ensureUser() {
    const r = await this.raw('GET', '/api/auth/bootstrap-status', undefined, false);
    const required = r.json?.data?.setupRequired ?? r.json?.setupRequired;
    if (required) {
      const s = await this.raw('POST', '/api/auth/setup', { username: this.user, password: this.password }, false);
      if (s.status >= 400) throw new Error(`JobOps setup failed: ${s.status} ${s.text.slice(0, 200)}`);
      return true;
    }
    return false;
  }

  async login() {
    const r = await this.raw('POST', '/api/auth/login', { username: this.user, password: this.password }, false);
    const token = r.json?.data?.token;
    if (!token) throw new Error(`JobOps login failed (${r.status}). Check JOBOPS_USER and JOBOPS_PASSWORD.`);
    this.token = token;
  }

  // Saves settings; if JobOps rejects the batch, tries each one alone so one
  // bad value can't block the rest. Returns the keys it couldn't save.
  async patchSettings(settings) {
    try { await this.data('PATCH', '/api/settings', settings); return []; }
    catch {
      const failed = [];
      for (const [key, value] of Object.entries(settings)) {
        try { await this.data('PATCH', '/api/settings', { [key]: value }); }
        catch (err) { failed.push(`${key} (${err.message})`); }
      }
      return failed;
    }
  }

  profile(input) { return this.data('POST', '/api/onboarding/actions/profile', input); }
  model(input) { return this.data('POST', '/api/onboarding/actions/model', input); }
  setWatchlist(selections) { return this.data('PUT', '/api/watchlist/sources', { selections }); }

  // Starts a run. Returns 'started', or 'busy' if one is already going.
  async run(config) {
    const r = await this.call('POST', '/api/pipeline/run', config);
    if (r.status === 409) return 'busy';
    if (r.status >= 400) throw new Error(`JobOps run: ${r.status} ${r.text.slice(0, 300)}`);
    return 'started';
  }

  status() { return this.data('GET', '/api/pipeline/status'); }
  runs() { return this.data('GET', '/api/pipeline/runs'); }

  async jobs(statuses) {
    const d = await this.data('GET', `/api/jobs?status=${statuses.join(',')}&view=full`);
    return d?.jobs || [];
  }

  skip(id) { return this.data('PATCH', `/api/jobs/${encodeURIComponent(id)}`, { status: 'skipped' }); }
}
