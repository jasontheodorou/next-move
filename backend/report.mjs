// The morning report: a short Markdown summary written to reports/daily/.

const londonDate = d => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(d);
const longDate = d => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'long', day: 'numeric', month: 'long' }).format(d);

export function dailyReport({ now, roles, runs, health }) {
  const today = londonDate(now);
  const yesterday = londonDate(new Date(now - 86400000));
  const recent = r => r.found_on === today || r.found_on === yesterday;
  const fresh = roles.filter(r => r.stage === 'prospect' && recent(r)).sort((a, b) => Number(b.score || 0) - Number(a.score || 0));
  const waiting = roles.filter(r => r.stage === 'prospect');
  const decided = roles.filter(r => r.decided_on === yesterday || r.decided_on === today);
  const leads = roles.filter(r => r.stage === 'lead');
  const live = roles.filter(r => ['applied', 'talking', 'interviewing', 'offer'].includes(r.stage));
  const dayRuns = runs.filter(r => r.startedAt && londonDate(new Date(r.startedAt)) >= yesterday);

  const line = r => `- **${r.company}**, ${r.role}${r.salary ? ` · ${r.salary}` : ''}${r.score ? ` · fit ${r.score}` : ''}${r.fit ? `\n  ${r.fit}` : ''}`;
  return [
    `# ${longDate(now)}`,
    '',
    `## New since yesterday: ${fresh.length}`,
    fresh.length ? fresh.slice(0, 8).map(line).join('\n') : 'Nothing new cleared the bar. The search keeps running.',
    '',
    '## Where things stand',
    `- ${waiting.length} in the pipeline to sort`,
    `- ${leads.length} active leads`,
    `- ${live.length} live applications`,
    `- ${decided.length} decisions made since yesterday`,
    '',
    '## What the server did',
    `- ${dayRuns.length} searches since yesterday, finding ${dayRuns.reduce((n, r) => n + (r.jobsDiscovered || 0), 0)} roles before filtering`,
    health?.problem ? `- Needs attention: ${health.problem}` : '- Everything ran normally',
    '',
  ].join('\n');
}
