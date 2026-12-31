// The bridge's entry point.
//   node backend/main.mjs          run: the Ollama proxy plus the loop (the service)
//   node backend/main.mjs setup    first-time JobOps setup through its API
//   node backend/main.mjs once     one pass of the loop, then exit (for testing)
//   node backend/main.mjs status   print what the bridge knows, as JSON (for doctor.sh)

import { config, requireConfig } from './config.mjs';
import { JobOps } from './jobops.mjs';
import { DataRepo } from './datarepo.mjs';
import { PullRequests } from './prmerge.mjs';
import { Bridge, loadState, withLock } from './sync.mjs';
import { applyCompanies, applyPreferences } from './setup.mjs';
import { startProxy } from './ollama-proxy.mjs';
import { log, warn } from './log.mjs';

const mode = process.argv[2] || 'run';

function parts() {
  requireConfig();
  const jobops = new JobOps({ url: config.jobopsUrl, user: config.jobopsUser, password: config.jobopsPassword });
  const repo = new DataRepo({ dir: config.dataDir, repo: config.dataRepo, branch: config.dataBranch, token: config.githubToken });
  const prs = new PullRequests({ repo: config.dataRepo, token: config.githubToken });
  return { jobops, repo, prs };
}

async function setup() {
  const { jobops, repo } = parts();
  repo.ensureClone();
  repo.pull();
  const created = await jobops.ensureUser();
  log(created ? 'Created the JobOps user.' : 'JobOps user already exists.');
  await jobops.login();
  const prefs = repo.readJson('preferences.json');
  const companies = repo.readJson('companies.json', []);
  if (!prefs) throw new Error('preferences.json is missing from the data repo.');
  const failed = await applyPreferences(jobops, prefs, { model: config.model, proxyUrl: `http://127.0.0.1:${config.proxyPort}` });
  if (failed.length) warn('JobOps did not accept these settings:', failed.join('; '));
  await applyCompanies(jobops, companies);
  log(`JobOps is set up: ${prefs.roles.length} search terms, ${companies.length} company boards, model ${config.model}.`);
}

async function once(bridge) {
  const result = await withLock(config.lockFile, () => bridge.tick());
  if (result === 'locked') log('Another pass is still running; skipped.');
}

async function run() {
  startProxy({ port: config.proxyPort, target: config.ollamaUrl });
  const { jobops, repo, prs } = parts();
  repo.ensureClone();
  const bridge = new Bridge({ config, jobops, repo, prs });
  log(`Bridge started. Checking every ${config.tickSeconds}s. Adzuna ${config.adzunaEnabled ? 'on' : 'off'}.`);
  // Ticks never overlap: the next one is scheduled only after this one ends.
  const loop = async () => {
    try { await once(bridge); } catch (err) { warn('Tick failed:', err.stack || err.message); }
    setTimeout(loop, config.tickSeconds * 1000);
  };
  setTimeout(loop, 5000);   // give JobOps a moment after boot
}

try {
  if (mode === 'setup') await setup();
  else if (mode === 'once') { const { jobops, repo, prs } = parts(); repo.ensureClone(); await once(new Bridge({ config, jobops, repo, prs })); }
  else if (mode === 'status') console.log(JSON.stringify({ config: { ...config, githubToken: config.githubToken ? 'set' : 'missing', jobopsPassword: config.jobopsPassword ? 'set' : 'missing' }, state: loadState(config.stateFile) }, null, 2));
  else if (mode === 'run') await run();
  else { console.error(`Unknown mode: ${mode}`); process.exit(2); }
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

