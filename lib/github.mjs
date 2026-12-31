// GitHub access for the Vercel functions. Runs on the server only: the token
// never reaches the browser.
//
// Environment variables (set in Vercel):
//   GITHUB_TOKEN  fine-grained token, Contents read and write on the data repo only
//   DATA_REPO     owner/name of the private data repo, e.g. jasontheodorou/next-move-data
//   DATA_BRANCH   optional, defaults to main

export function repoConfig() {
  const { GITHUB_TOKEN, DATA_REPO, DATA_BRANCH = 'main' } = process.env;
  if (!GITHUB_TOKEN || !DATA_REPO) throw new Error('The site isn’t connected to GitHub yet.');
  const [owner, name] = DATA_REPO.split('/');
  return { token: GITHUB_TOKEN, repo: DATA_REPO, owner, name, branch: DATA_BRANCH };
}

const headers = token => ({ Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'next-move' });

// Everything the dashboard shows, in one GraphQL request: every role file,
// the server's activity and health, and the preferences.
export async function readAll() {
  const { token, owner, name, branch } = repoConfig();
  const query = `query($owner: String!, $name: String!, $jobs: String!, $activity: String!, $health: String!, $prefs: String!, $head: String!) {
    repository(owner: $owner, name: $name) {
      head: object(expression: $head) { oid }
      jobs: object(expression: $jobs) { ... on Tree { entries { name object { ... on Blob { text } } } } }
      activity: object(expression: $activity) { ... on Blob { text } }
      health: object(expression: $health) { ... on Blob { text } }
      prefs: object(expression: $prefs) { ... on Blob { text } }
    }
  }`;
  const variables = {
    owner, name, head: branch,
    jobs: `${branch}:jobs`, activity: `${branch}:server/activity.json`,
    health: `${branch}:server/health.json`, prefs: `${branch}:preferences.json`,
  };
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST', headers: { ...headers(token), 'Content-Type': 'application/json' }, body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`GitHub said ${res.status}.`);
  const body = await res.json();
  if (body.errors?.length) throw new Error(body.errors[0].message);
  return body.data.repository;
}

// One file through the contents API, with the sha needed to update it safely.
export async function getFile(path) {
  const { token, repo, branch } = repoConfig();
  const res = await fetch(`https://api.github.com/repos/${repo}/contents/${path}?ref=${encodeURIComponent(branch)}`, { headers: headers(token) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('GitHub didn’t answer. Try again.');
  const file = await res.json();
  return { sha: file.sha, text: Buffer.from(file.content, 'base64').toString('utf8') };
}

// Creates or updates one file. Passing the sha makes GitHub refuse the write
// if someone changed the file in the meantime (409), so nothing is overwritten.
export async function putFile(path, text, message, sha) {
  const { token, repo, branch } = repoConfig();
  const res = await fetch(`https://api.github.com/repos/${repo}/contents/${path}`, {
    method: 'PUT',
    headers: headers(token),
    body: JSON.stringify({ message, content: Buffer.from(text).toString('base64'), branch, ...(sha ? { sha } : {}) }),
  });
  if (res.status === 409 || res.status === 422) return { conflict: true };
  if (!res.ok) throw new Error('GitHub didn’t save it. Try again.');
  return { ok: true };
}

// Every file in one folder, with its text, in one GraphQL request.
export async function readTree(dir) {
  const { token, owner, name, branch } = repoConfig();
  const query = `query($owner: String!, $name: String!, $dir: String!) {
    repository(owner: $owner, name: $name) {
      object(expression: $dir) { ... on Tree { entries { name object { ... on Blob { text } } } } }
    }
  }`;
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST', headers: { ...headers(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables: { owner, name, dir: `${branch}:${dir}` } }),
  });
  if (!res.ok) throw new Error(`GitHub said ${res.status}.`);
  const body = await res.json();
  if (body.errors?.length) throw new Error(body.errors[0].message);
  return (body.data.repository.object?.entries || []).map(e => ({ name: e.name, text: e.object?.text ?? null }));
}
