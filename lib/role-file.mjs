// Changes one role file's stage, keeping everything else exactly as written.
// Shared by dev.mjs (local files) and api/prospect.js (GitHub on Vercel).

// The site may only move a role between these: prune a prospect, or undo that.
export const SITE_STAGES = ['prospect', 'lead', 'passed'];

export const validSlug = slug => typeof slug === 'string' && /^[a-z0-9][a-z0-9-]{0,120}$/.test(slug);

function setField(lines, key, value) {
  const i = lines.findIndex(l => l.startsWith(`${key}:`));
  if (value == null) { if (i >= 0) lines.splice(i, 1); return; }
  if (i >= 0) lines[i] = `${key}: ${value}`;
  else lines.push(`${key}: ${value}`);
}

// Returns the new file text, or throws with a plain-English reason.
export function setStage(text, stage, today) {
  if (!SITE_STAGES.includes(stage)) throw new Error('That change isn’t allowed from the site.');
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---(\r?\n[\s\S]*)?$/);
  if (!match) throw new Error('The role file has no front matter.');
  const lines = match[1].split(/\r?\n/);
  const current = (lines.find(l => l.startsWith('stage:')) || '').slice(6).trim();
  if (!SITE_STAGES.includes(current)) throw new Error('This role has moved on since; refresh the page.');

  setField(lines, 'stage', stage);
  setField(lines, 'decided_on', stage === 'prospect' ? null : today);
  if (stage === 'lead' && !lines.some(l => /^status:\s*\S/.test(l))) setField(lines, 'status', 'Preparing');
  return `---\n${lines.join('\n')}\n---${match[2] ?? '\n'}`;
}

export function londonToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());
}
