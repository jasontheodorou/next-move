// Finds and checks company job boards that JobOps can watch directly:
// Greenhouse, Ashby, Workday and BambooHR. Used when ChatGPT is asked to add
// companies to the watchlist, so only boards that really exist get added.

export const BOARDS = ['greenhouse', 'ashby', 'workday', 'bamboohr'];

// Reads a careers URL and says which board it is, in the form JobOps expects.
export function detectBoard(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  const host = u.hostname.toLowerCase();
  const first = u.pathname.split('/').filter(Boolean)[0];
  if (/(^|\.)greenhouse\.io$/.test(host) && first) return { board: 'greenhouse', token: first, url: `https://job-boards.greenhouse.io/${first}` };
  if (host === 'jobs.ashbyhq.com' && first) return { board: 'ashby', token: first, url: `https://jobs.ashbyhq.com/${first}` };
  if (/\.myworkdayjobs\.com$/.test(host) && first) {
    const site = u.pathname.split('/').filter(Boolean).find(p => !/^[a-z]{2}-[A-Z]{2}$/.test(p));
    return { board: 'workday', url: `https://${host}/${site}` };
  }
  if (/\.bamboohr\.com$/.test(host)) return { board: 'bamboohr', url: `https://${host}/careers` };
  return null;
}

async function json(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    return res.ok ? await res.json() : null;
  } catch { return null; }
}

// True if the board answers and lists jobs (or is a known-good type we can't probe cheaply).
export async function boardExists(found) {
  if (found.board === 'greenhouse') return Array.isArray((await json(`https://boards-api.greenhouse.io/v1/boards/${found.token}/jobs`))?.jobs);
  if (found.board === 'ashby') return Array.isArray((await json(`https://api.ashbyhq.com/posting-api/job-board/${found.token}`))?.jobs);
  return true;
}

// Given only a company name, tries the obvious board names on Greenhouse and Ashby.
export async function findBoardByName(name) {
  const base = String(name).toLowerCase().normalize('NFKD').replace(/&/g, 'and');
  const slugs = [...new Set([base.replace(/[^a-z0-9]/g, ''), base.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''), base.replace(/\b(ltd|limited|plc|group|uk|inc)\b/g, '').replace(/[^a-z0-9]/g, '')])].filter(Boolean);
  for (const slug of slugs) {
    const gh = await json(`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs`);
    if (gh?.jobs?.length) return { board: 'greenhouse', token: slug, url: `https://job-boards.greenhouse.io/${slug}`, jobs: gh.jobs.length };
    const ash = await json(`https://api.ashbyhq.com/posting-api/job-board/${slug}`);
    if (ash?.jobs?.length) return { board: 'ashby', token: slug, url: `https://jobs.ashbyhq.com/${slug}`, jobs: ash.jobs.length };
  }
  return null;
}
