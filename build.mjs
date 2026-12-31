// Turns the repo's plain-text files into the one data.json the site reads.
// Vercel runs this on every push; dev.mjs runs it whenever a file changes.
// No dependencies, so ChatGPT and the server only ever edit text.

import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('.', import.meta.url).pathname;

// A role file: front matter of `key: value` lines between --- fences, then notes.
function parseRole(text, slug) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return null;
  const role = { slug };
  for (const line of match[1].split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i < 1) continue;
    const key = line.slice(0, i).trim();
    const value = line.slice(i + 1).trim().replace(/^(['"])(.*)\1$/, '$2');
    if (value) role[key] = value;
  }
  role.notes = match[2].trim();
  return role.company && role.stage ? role : null;
}

// Messages are the bullet lines in motivation.md.
function parseMotivation(text) {
  return text.split(/\r?\n/).filter(l => /^\s*[-*]\s+/.test(l)).map(l => l.replace(/^\s*[-*]\s+/, '').trim());
}

export function build() {
  const jobsDir = join(root, 'jobs');
  const jobs = existsSync(jobsDir)
    ? readdirSync(jobsDir).filter(f => f.endsWith('.md')).flatMap(f => {
        const role = parseRole(readFileSync(join(jobsDir, f), 'utf8'), f.replace(/\.md$/, ''));
        if (!role) console.warn(`Skipped jobs/${f}: needs front matter with company and stage.`);
        return role ? [role] : [];
      })
    : [];

  let activity = [];
  const activityFile = join(root, 'server', 'activity.json');
  if (existsSync(activityFile)) {
    try { activity = JSON.parse(readFileSync(activityFile, 'utf8')); }
    catch { console.warn('Skipped server/activity.json: not valid JSON.'); }
  }

  const motivationFile = join(root, 'motivation.md');
  const motivation = existsSync(motivationFile) ? parseMotivation(readFileSync(motivationFile, 'utf8')) : [];

  const data = { updated: new Date().toISOString(), motivation, jobs, activity };
  writeFileSync(join(root, 'public', 'data.json'), JSON.stringify(data, null, 2));
  console.log(`Built data.json: ${jobs.length} roles, ${activity.length} server tasks, ${motivation.length} messages.`);
}

if (import.meta.url === `file://${process.argv[1]}`) build();
