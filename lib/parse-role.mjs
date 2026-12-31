// Reads and writes role files: front matter of `key: value` lines between
// --- fences, then free-text notes. Shared by the website, the local preview
// and the bridge on ai-main, so all three agree on the format.

// Every stage a role can be in. The site and ChatGPT move roles between these.
export const STAGES = ['prospect', 'lead', 'applied', 'talking', 'interviewing', 'offer', 'passed', 'closed'];

// Fields the bridge writes from JobOps. Nothing else may change them.
export const BRIDGE_FIELDS = [
  'id', 'company', 'domain', 'role', 'location', 'link', 'source', 'employment_type',
  'salary', 'salary_status', 'score', 'priority', 'fit', 'found_on', 'last_verified',
];

// Fields people own (dashboard, ChatGPT, GitHub). The bridge never writes these,
// except `stage`, which it sets to `prospect` once when it first creates a file.
export const HUMAN_FIELDS = [
  'stage', 'status', 'decided_on', 'applied_on', 'last_heard', 'next_step', 'next_date', 'next_time', 'contact',
];

// The order fields appear in a file, so files stay easy to read and diff.
const ORDER = [
  'id', 'company', 'domain', 'role', 'salary', 'salary_status', 'location', 'employment_type',
  'stage', 'status', 'score', 'priority', 'fit', 'source', 'link',
  'found_on', 'last_verified', 'decided_on', 'applied_on', 'last_heard',
  'next_step', 'next_date', 'next_time', 'contact',
];

export function parseRole(text, slug) {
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

// One line per value: newlines would break the format, so they become spaces.
const clean = value => String(value).replace(/\s*[\r\n]+\s*/g, ' ').trim();

export function formatRole(fields, notes = '') {
  const keys = [...ORDER.filter(k => k in fields), ...Object.keys(fields).filter(k => !ORDER.includes(k) && k !== 'slug' && k !== 'notes')];
  const lines = keys.filter(k => fields[k] != null && clean(fields[k]) !== '').map(k => `${k}: ${clean(fields[k])}`);
  return `---\n${lines.join('\n')}\n---\n${notes.trim() ? `${notes.trim()}\n` : ''}`;
}

// A file name that reads well and never collides: company-role-<6 chars of id>.
export function roleSlug(company, role, id) {
  const part = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
  const tail = String(id).toLowerCase().replace(/[^a-z0-9]/g, '').slice(-6) || 'x';
  return [part(company), part(role), tail].filter(Boolean).join('-').replace(/-+/g, '-');
}
