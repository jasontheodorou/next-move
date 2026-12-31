// Sets JobOps up from the data repo's preferences.json and companies.json,
// entirely through its API (no browser). Run on install, and again by the
// bridge whenever either file changes.

import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const prompt = readFileSync(new URL('./scoring-prompt.md', import.meta.url), 'utf8').trim();

export const hashOf = value => createHash('sha256').update(JSON.stringify(value ?? null)).digest('hex').slice(0, 16);

// The candidate summary and her preferences, as the scoring prompt's instructions.
export function scoringInstructions(prefs) {
  const lines = [
    prefs.candidate || '',
    `Target roles: ${(prefs.roles || []).join(', ')}.`,
    prefs.permanent_min_salary ? `Permanent roles: £${prefs.permanent_min_salary.toLocaleString('en-GB')} a year or more.` : '',
    prefs.day_rate_min ? `Freelance or contract: £${prefs.day_rate_min} a day or more.` : '',
    `Locations: ${(prefs.locations?.description) || 'London, London hybrid, or remote within the UK'}.`,
    prefs.prefer_b2c ? 'Strongly prefers B2C companies and consumer brands.' : '',
    prefs.avoid?.length ? `Avoid: ${prefs.avoid.join(', ')}.` : '',
    prefs.extra_guidance || '',
  ];
  return lines.filter(Boolean).join('\n').slice(0, 4000);
}

export function jobopsSettings(prefs) {
  return {
    searchTerms: (prefs.roles || []).slice(0, 100),
    jobspyCountryIndeed: 'UK',
    searchCities: (prefs.locations?.cities || ['London']).join('|'),
    locationSearchMode: 'cities',
    locationSearchScope: 'selected_only',
    locationMatchStrictness: 'flexible',
    workplaceTypes: ['remote', 'hybrid', 'onsite'],
    blockedCompanyKeywords: (prefs.exclude_companies || []).slice(0, 200),
    scoringPromptTemplate: prompt,
    scoringInstructions: scoringInstructions(prefs),
    autoSkipScoreThreshold: prefs.auto_skip_below ?? 35,
    jobspyResultsWanted: prefs.limits?.results_per_term ?? 15,
    adzunaMaxJobsPerTerm: prefs.limits?.results_per_term ?? 15,
    penalizeMissingSalary: false,
    pdfRenderer: 'typst',
    backupEnabled: true,
    backupHour: 3,
    backupMaxCount: 14,
    onboardingProfileCompleted: true,
    onboardingLlmCompleted: true,
  };
}

export async function applyPreferences(jobops, prefs, { model, proxyUrl }) {
  await jobops.profile({ country: 'united kingdom', cities: prefs.locations?.cities || ['London'], workplaceTypes: ['remote', 'hybrid', 'onsite'], requiresVisaSponsorship: false })
    .catch(err => { throw new Error(`Profile: ${err.message}`); });
  await jobops.model({ provider: 'ollama', baseUrl: proxyUrl, apiKey: '', model })
    .catch(err => { throw new Error(`Model: ${err.message}`); });
  return jobops.patchSettings(jobopsSettings(prefs));
}

export async function applyCompanies(jobops, companies) {
  const selections = (companies || []).slice(0, 50).map(c => ({ sourceType: c.board, label: c.name, careersUrl: c.url }));
  return jobops.setWatchlist(selections);
}
