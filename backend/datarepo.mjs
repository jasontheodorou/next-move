// The bridge's copy of next-move-data: a normal git clone on ai-main.
// The token is passed to git per command as a header, so it's never written
// into .git/config. Every change the bridge makes is one commit, pushed at
// once; if someone else pushed first, it rebases and tries again.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, readdirSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseRole } from '../lib/parse-role.mjs';
import { log, warn } from './log.mjs';

export class DataRepo {
  constructor({ dir, repo, branch, token }) {
    Object.assign(this, { dir, repo, branch, token });
    this.auth = `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`;
  }

  git(args, opts = {}) {
    return execFileSync('git', ['-c', `http.extraHeader=${this.auth}`, ...args], {
      cwd: opts.cwd ?? this.dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    }).trim();
  }

  ensureClone() {
    if (existsSync(join(this.dir, '.git'))) return;
    mkdirSync(dirname(this.dir), { recursive: true });
    this.git(['clone', '--branch', this.branch, `https://github.com/${this.repo}.git`, this.dir], { cwd: dirname(this.dir) });
    this.git(['config', 'user.name', 'Next Move bridge']);
    this.git(['config', 'user.email', 'bridge@next-move.invalid']);
    log(`Cloned ${this.repo} to ${this.dir}`);
  }

  // Brings the clone up to date. If a rebase can't apply cleanly, the
  // bridge's unpushed work is dropped: it's all rebuilt from JobOps next tick.
  pull() {
    try { this.git(['pull', '--rebase', '--quiet', 'origin', this.branch]); }
    catch (err) {
      warn('Pull failed, resetting to GitHub:', err.stderr || err.message);
      try { this.git(['rebase', '--abort']); } catch { /* no rebase in progress */ }
      this.git(['fetch', '--quiet', 'origin', this.branch]);
      this.git(['reset', '--hard', `origin/${this.branch}`]);
    }
    return this.git(['rev-parse', 'HEAD']);
  }

  // Commits everything that changed and pushes. Returns true if it pushed.
  commitAndPush(message) {
    this.git(['add', '-A']);
    if (!this.git(['status', '--porcelain'])) return false;
    this.git(['commit', '--quiet', '-m', message]);
    for (let attempt = 1; attempt <= 3; attempt++) {
      try { this.git(['push', '--quiet', 'origin', `HEAD:${this.branch}`]); return true; }
      catch (err) {
        warn(`Push attempt ${attempt} failed:`, (err.stderr || err.message).split('\n')[0]);
        try { this.git(['pull', '--rebase', '--quiet', 'origin', this.branch]); }
        catch { break; }
      }
    }
    warn('Could not push; dropping this change set. It will be rebuilt next tick.');
    try { this.git(['rebase', '--abort']); } catch { /* none */ }
    this.git(['fetch', '--quiet', 'origin', this.branch]);
    this.git(['reset', '--hard', `origin/${this.branch}`]);
    return false;
  }

  path(rel) { return join(this.dir, rel); }
  read(rel) { const p = this.path(rel); return existsSync(p) ? readFileSync(p, 'utf8') : null; }
  readJson(rel, fallback = null) { try { return JSON.parse(this.read(rel)); } catch { return fallback; } }

  // Writes a file only if its content changed. Returns true if it changed.
  write(rel, text) {
    if (this.read(rel) === text) return false;
    mkdirSync(dirname(this.path(rel)), { recursive: true });
    writeFileSync(this.path(rel), text);
    return true;
  }

  writeJson(rel, value) { return this.write(rel, `${JSON.stringify(value, null, 2)}\n`); }
  remove(rel) { rmSync(this.path(rel), { force: true }); }

  list(dir) {
    const p = this.path(dir);
    return existsSync(p) ? readdirSync(p).filter(n => !n.startsWith('.')) : [];
  }

  // Every role file, keyed by JobOps id where the file has one.
  roles() {
    return this.list('jobs').filter(n => n.endsWith('.md')).map(name => {
      const slug = name.replace(/\.md$/, '');
      const text = this.read(`jobs/${name}`);
      return { slug, text, role: parseRole(text, slug) };
    }).filter(r => r.role);
  }
}
