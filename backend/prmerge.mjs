// ChatGPT's way of writing: Codex opens a pull request on next-move-data, and
// the bridge merges it if it only changes what people are allowed to change
// and every file it touches still reads correctly. Otherwise it leaves one
// plain-English comment and the pull request stays open for a person.

import { STAGES, parseRole } from '../lib/parse-role.mjs';

const ALLOWED = [
  { test: p => /^jobs\/[a-z0-9][a-z0-9-]*\.md$/.test(p), kind: 'role' },
  { test: p => p === 'preferences.json', kind: 'preferences' },
  { test: p => p === 'companies.json', kind: 'companies' },
  { test: p => /^commands\/[A-Za-z0-9._-]+\.json$/.test(p), kind: 'command' },
];

export const COMMANDS = ['search_now'];
const BOARDS = ['greenhouse', 'ashby', 'workday', 'bamboohr'];

// Checks one changed file. Returns a problem in plain words, or null.
export function checkFile(path, status, text) {
  const rule = ALLOWED.find(r => r.test(path));
  if (!rule) return `${path} isn’t something ChatGPT may change. Only jobs, preferences.json, companies.json and commands are.`;
  if (status === 'removed') return rule.kind === 'command' ? null : `${path} was deleted. To drop a role, set its stage to passed instead.`;
  if (text == null) return `${path} couldn’t be read.`;
  if (rule.kind === 'role') {
    const role = parseRole(text, path.replace(/^jobs\/|\.md$/g, ''));
    if (!role) return `${path} needs front matter with company and stage.`;
    if (!STAGES.includes(role.stage)) return `${path} has stage "${role.stage}"; use one of ${STAGES.join(', ')}.`;
    return null;
  }
  let json;
  try { json = JSON.parse(text); } catch { return `${path} isn’t valid JSON.`; }
  if (rule.kind === 'preferences') {
    if (typeof json !== 'object' || Array.isArray(json)) return 'preferences.json must be an object.';
    if (!Array.isArray(json.roles) || !json.roles.length) return 'preferences.json needs a "roles" list.';
    for (const k of ['permanent_min_salary', 'day_rate_min', 'min_score']) {
      if (json[k] != null && typeof json[k] !== 'number') return `preferences.json: "${k}" must be a number.`;
    }
  }
  if (rule.kind === 'companies') {
    if (!Array.isArray(json)) return 'companies.json must be a list.';
    if (json.length > 50) return 'companies.json can hold at most 50 companies (JobOps’ limit).';
    const bad = json.find(c => !c?.name || !BOARDS.includes(c.board) || !/^https:\/\//.test(c.url || ''));
    if (bad) return `companies.json: "${bad?.name || 'an entry'}" needs a name, a board (${BOARDS.join(', ')}) and an https url.`;
  }
  if (rule.kind === 'command' && !COMMANDS.includes(json.command)) return `${path}: unknown command "${json.command}".`;
  return null;
}

export class PullRequests {
  constructor({ repo, token }) {
    this.repo = repo;
    this.headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'next-move-bridge' };
  }

  async api(method, path, body) {
    const res = await fetch(`https://api.github.com/repos/${this.repo}${path}`, { method, headers: this.headers, body: body ? JSON.stringify(body) : undefined });
    const json = await res.json().catch(() => null);
    if (!res.ok) throw Object.assign(new Error(`GitHub ${method} ${path}: ${res.status} ${json?.message || ''}`), { status: res.status });
    return json;
  }

  async fileAt(path, ref) {
    const res = await fetch(`https://api.github.com/repos/${this.repo}/contents/${path}?ref=${ref}`, { headers: this.headers });
    if (!res.ok) return null;
    const json = await res.json();
    return Buffer.from(json.content, 'base64').toString('utf8');
  }

  // Merges what passes; comments once on what doesn't. Returns a log of what happened.
  async process(commented) {
    const results = [];
    const open = await this.api('GET', '/pulls?state=open&per_page=20');
    for (const pr of open) {
      const files = await this.api('GET', `/pulls/${pr.number}/files?per_page=100`);
      const problems = [];
      for (const f of files) {
        const text = f.status === 'removed' ? null : await this.fileAt(f.filename, pr.head.sha);
        const problem = checkFile(f.filename, f.status, text);
        if (problem) problems.push(problem);
      }
      const key = `${pr.number}@${pr.head.sha}`;
      if (problems.length) {
        if (!commented.includes(key)) {
          await this.api('POST', `/issues/${pr.number}/comments`, { body: `Next Move didn’t merge this automatically:\n\n${problems.map(p => `- ${p}`).join('\n')}\n\nFix these and push again, or merge it yourself if it’s intended.` });
          commented.push(key);
        }
        results.push({ number: pr.number, title: pr.title, merged: false, problems });
        continue;
      }
      try {
        await this.api('PUT', `/pulls/${pr.number}/merge`, { merge_method: 'squash', commit_title: `${pr.title} (from ChatGPT, #${pr.number})` });
        results.push({ number: pr.number, title: pr.title, merged: true });
      } catch (err) {
        if (!commented.includes(key)) {
          await this.api('POST', `/issues/${pr.number}/comments`, { body: 'Next Move couldn’t merge this because it clashes with a newer change. Ask Codex to start again from the latest version.' }).catch(() => {});
          commented.push(key);
        }
        results.push({ number: pr.number, title: pr.title, merged: false, problems: [err.message] });
      }
    }
    return results;
  }
}
