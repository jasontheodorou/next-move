// Turns a JobOps job into the fields of a role file, and merges those into an
// existing file without touching anything a person owns.

import { BRIDGE_FIELDS, formatRole, parseRole, roleSlug } from '../lib/parse-role.mjs';
import { employmentType, priority } from './filters.mjs';

const londonDate = iso => iso ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date(iso)) : '';

// Hosts that belong to job boards, not to the hiring company.
const BOARD_HOSTS = /(linkedin|indeed|glassdoor|adzuna|greenhouse|ashbyhq|myworkdayjobs|bamboohr|lever|workable|smartrecruiters)\./;

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

// The company's own website, for its logo: from companies.json first, then
// from JobOps' company URL if it isn't a job board.
function companyDomain(job, companies) {
  const match = companies.find(c => c.name && c.name.toLowerCase() === String(job.employer || '').toLowerCase());
  if (match?.domain) return match.domain;
  const host = hostOf(job.companyUrlDirect || job.companyUrl || '');
  return host && !BOARD_HOSTS.test(host) ? host : '';
}

const SOURCE_NAMES = { linkedin: 'LinkedIn', indeed: 'Indeed', glassdoor: 'Glassdoor', adzuna: 'Adzuna', greenhouse: 'Company board (Greenhouse)', ashby: 'Company board (Ashby)', workday: 'Company board (Workday)', bamboohr: 'Company board (BambooHR)', watchlist: 'Company board' };

export function bridgeFields(job, companies = []) {
  const score = Math.round(Number(job.suitabilityScore));
  const salary = String(job.salary || '').trim();
  return {
    id: job.id,
    company: job.employer,
    domain: companyDomain(job, companies),
    role: job.title,
    location: job.location || (job.isRemote ? 'Remote' : ''),
    link: job.applicationLink || job.jobUrlDirect || job.jobUrl,
    source: SOURCE_NAMES[String(job.source || '').toLowerCase()] || job.source || '',
    employment_type: employmentType(job),
    salary,
    salary_status: salary ? 'stated' : 'not stated',
    score: Number.isFinite(score) ? String(score) : '',
    priority: Number.isFinite(score) ? priority(score) : '',
    fit: String(job.suitabilityReason || '').slice(0, 400),
    found_on: londonDate(job.discoveredAt || job.createdAt),
    last_verified: londonDate(job.updatedAt || job.discoveredAt),
  };
}

// A brand-new role file: the bridge's fields, plus stage: prospect.
export function newRoleFile(job, companies) {
  const fields = { ...bridgeFields(job, companies), stage: 'prospect' };
  return { slug: roleSlug(fields.company, fields.role, fields.id), text: formatRole(fields) };
}

// An existing file with the bridge's fields refreshed. Returns null if
// nothing changed, so no commit is made. Human fields and notes are kept as
// they are; `score` and `fit` are never rewritten once set.
export function refreshRoleFile(text, slug, job, companies) {
  const current = parseRole(text, slug);
  if (!current) return null;
  const fresh = bridgeFields(job, companies);
  const merged = { ...current };
  let changed = false;
  for (const key of BRIDGE_FIELDS) {
    if ((key === 'score' || key === 'fit' || key === 'priority' || key === 'found_on') && current[key]) continue;
    if (fresh[key] && fresh[key] !== current[key]) { merged[key] = fresh[key]; changed = true; }
  }
  // Only rewrite when a value really changed, so a person's layout is left alone.
  if (!changed) return null;
  const notes = merged.notes || '';
  delete merged.slug; delete merged.notes;
  const out = formatRole(merged, notes);
  return out === text ? null : out;
}
