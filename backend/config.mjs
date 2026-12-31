// Settings for the bridge, read from ~/next-move-runtime/.env (or the file in
// NEXT_MOVE_ENV). Plain KEY=value lines; nothing is ever read from GitHub here.

import { readFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const RUNTIME = process.env.NEXT_MOVE_RUNTIME || join(homedir(), 'next-move-runtime');

function readEnvFile(path) {
  if (!existsSync(path)) return {};
  const out = {};
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

const file = readEnvFile(process.env.NEXT_MOVE_ENV || join(RUNTIME, '.env'));
const get = (key, fallback = '') => process.env[key] ?? file[key] ?? fallback;

export const config = {
  runtime: RUNTIME,
  githubToken: get('GITHUB_TOKEN'),
  dataRepo: get('DATA_REPO', 'jasontheodorou/next-move-data'),
  dataBranch: get('DATA_BRANCH', 'main'),
  dataDir: get('DATA_DIR', join(RUNTIME, 'data')),
  stateFile: join(RUNTIME, 'bridge-state.json'),
  lockFile: join(RUNTIME, 'bridge.lock'),
  jobopsUrl: get('JOBOPS_URL', 'http://127.0.0.1:3105'),
  jobopsUser: get('JOBOPS_USER', 'nextmove'),
  jobopsPassword: get('JOBOPS_PASSWORD'),
  ollamaUrl: get('OLLAMA_URL', 'http://127.0.0.1:11434'),
  proxyPort: Number(get('PROXY_PORT', '11435')),
  model: get('MODEL', 'nextmove-qwen3'),
  adzunaEnabled: Boolean(get('ADZUNA_APP_ID') && get('ADZUNA_APP_KEY')),
  tickSeconds: Number(get('TICK_SECONDS', '60')),
};

export function requireConfig() {
  const missing = [];
  if (!config.githubToken) missing.push('GITHUB_TOKEN');
  if (!config.jobopsPassword) missing.push('JOBOPS_PASSWORD');
  if (missing.length) throw new Error(`Missing in ${join(RUNTIME, '.env')}: ${missing.join(', ')}`);
}
