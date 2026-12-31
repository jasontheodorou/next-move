// Rules that need no model, applied to every scored role before it reaches
// the data repo. Salary rules only bite when the advert states a salary;
// roles with no stated salary pass and are labelled "not stated".

const lower = s => String(s || '').toLowerCase();

// Reads a salary line such as "£70,000 - £85,000", "£75k", "£400 per day"
// or "550-650/day". Returns { min, max, period } in pounds, or null.
export function parseSalary(text) {
  const t = lower(text).replace(/,/g, '');
  if (!t.trim()) return null;
  const nums = [...t.matchAll(/£?\s*(\d+(?:\.\d+)?)\s*(k)?/g)]
    .map(m => Number(m[1]) * (m[2] ? 1000 : 1))
    .filter(n => n >= 50);
  if (!nums.length) return null;
  const period = /day|daily|p\/d|per diem/.test(t) ? 'day'
    : /hour|hourly|p\/h/.test(t) ? 'hour'
    : /year|annum|annual|p\.?a\.?|per annum|salary/.test(t) || Math.max(...nums) >= 15000 ? 'year'
    : nums.every(n => n < 2000) ? 'day' : 'year';
  return { min: Math.min(...nums), max: Math.max(...nums), period };
}

export function employmentType(job) {
  const t = `${lower(job.jobType)} ${lower(job.title)} ${lower(job.salary)}`;
  if (/freelance/.test(t)) return 'freelance';
  if (/contract|interim|fixed.?term|ftc|per day|daily rate/.test(t)) return 'contract';
  if (/part.?time/.test(t)) return 'part-time';
  if (/full.?time|permanent|fulltime/.test(t)) return 'permanent';
  return '';
}

// Returns { keep, reasons }: reasons explain any rejection in plain words.
export function checkRole(job, prefs) {
  const reasons = [];
  const title = lower(job.title);
  const company = lower(job.employer);

  const include = (prefs.title_must_include || []).map(lower);
  if (include.length && !include.some(w => title.includes(w))) reasons.push('title doesn’t mention social');
  const exclude = (prefs.title_exclude || []).map(lower).filter(w => new RegExp(`\\b${w}\\b`).test(title));
  if (exclude.length) reasons.push(`title says ${exclude.join(', ')}`);

  const blocked = (prefs.exclude_companies || []).map(lower).filter(w => w && company.includes(w));
  if (blocked.length) reasons.push(`company excluded (${blocked.join(', ')})`);

  const loc = lower(job.location);
  const allowed = (prefs.locations?.allow || ['london', 'remote', 'united kingdom', 'uk', 'england', 'great britain']).map(lower);
  if (loc && !job.isRemote && !allowed.some(w => new RegExp(`\\b${w}\\b`).test(loc))) reasons.push(`location is ${job.location}`);

  const pay = parseSalary(job.salary);
  if (pay?.period === 'year' && prefs.permanent_min_salary && pay.max < prefs.permanent_min_salary) {
    reasons.push(`salary up to £${pay.max.toLocaleString('en-GB')} is under £${prefs.permanent_min_salary.toLocaleString('en-GB')}`);
  }
  if (pay?.period === 'day' && prefs.day_rate_min && pay.max < prefs.day_rate_min) {
    reasons.push(`day rate up to £${pay.max} is under £${prefs.day_rate_min}`);
  }

  const score = Number(job.suitabilityScore);
  if (!Number.isFinite(score)) reasons.push('not scored yet');
  else if (score < (prefs.min_score ?? 60)) reasons.push(`fit ${Math.round(score)} is under ${prefs.min_score ?? 60}`);

  return { keep: reasons.length === 0, reasons };
}

export function priority(score) {
  return score >= 80 ? 'high' : score >= 65 ? 'medium' : 'low';
}
