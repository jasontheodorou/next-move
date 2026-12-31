# Next move

A calm place to run a job search. A search engine at home finds and scores roles around the clock. The good ones appear on this website, and every decision is kept in a private GitHub repository. Bosola runs it all by talking to ChatGPT, through a connector this site provides.

The website has three pages:

- **Leads**: roles worth applying for.
- **Applications**: live conversations, from Applied to Offer.
- **Pipeline**: what the search found. Convert to lead, or Discard, with a few seconds to undo.

## How it works

```
ai-main (home server)                     GitHub                         Anyone with the password
JobOps finds and scores  ─► bridge ─►  next-move-data (private)  ◄─  this website (Vercel)
Ollama (Qwen3) scores                                             ◄─  ChatGPT (connector on this site)
```

- **[JobOps](https://github.com/DaKheera47/job-ops)** finds roles on company job boards, Adzuna, Indeed and LinkedIn, removes duplicates, and scores each one with a local model.
- **The bridge** (`backend/`) copies good roles into the data repo. It passes decisions back to JobOps, merges changes made through ChatGPT, and reports health.
- **The data repo** holds one small text file per role, plus preferences and the company watchlist. Everyone reads and writes the same files.
- **This website** reads the data repo live, behind a password. Nothing is redeployed when data changes.

## This repository

| Path | What |
|---|---|
| `public/` | The website (plain HTML, CSS and JavaScript) |
| `api/` | Vercel functions: read data, save a decision, ask for a search, check the password |
| `api/brief/[key].js`, `api/do/[key].js`, `lib/actions.mjs` | ChatGPT Plus access: a private briefing page ChatGPT reads, and tap-to-confirm action links it gives her |
| `api/mcp/[key].js`, `lib/mcp-tools.mjs` | A full ChatGPT connector, for plans with Developer mode (Business and Enterprise) |
| `middleware.js`, `lib/gate.mjs` | The password gate on every page and API route |
| `lib/` | Role file format, shared by the website and the bridge |
| `backend/` | The bridge and Ollama proxy that run on ai-main |
| `deploy/` | Install, update, health check and backup scripts for ai-main |
| `examples/` | Made-up roles for previewing the website locally |
| `AGENTS.md` | How to operate the system on ai-main |

## Running the website on your computer

```
npm run dev
```

Then open http://localhost:3017. It uses the made-up roles in `examples/`. To preview real data, set `DATA_DIR` to a clone of next-move-data. The password gate is off locally.

## Putting the website online (Vercel)

The quick way: `deploy/setup.sh` on ai-main sets up the website as well as the search engine (see "Setting everything up" below). To do the website by hand instead:

1. Import this repository in Vercel. It needs no build step.
2. Add these environment variables:
   - `GATE_HASH`: run `npm run gate-hash -- 'the password'` and paste the result.
   - `GITHUB_TOKEN`: a fine-grained token for **next-move-data only**, with Contents set to read and write.
   - `DATA_REPO`: `jasontheodorou/next-move-data`
   - `DATA_BRANCH`: `main`
   - `MCP_KEY`: a long random string (`openssl rand -hex 24`), for the ChatGPT connector.
3. Deploy, then open the site and enter the password.
4. The ChatGPT connector's address is `https://<your site>/api/mcp/<MCP_KEY>`. In ChatGPT, open Settings → Apps → Advanced, switch on Developer mode, then Create an app with that URL and "No authentication". GUIDE.md in next-move-data walks Bosola through it.

## Setting everything up (from ai-main)

Make two tokens in a browser on any device:

- **GitHub:** [this pre-filled link](https://github.com/settings/personal-access-tokens/new?name=next-move&description=Next%20Move&target_name=jasontheodorou&expires_in=none&contents=write&pull_requests=write). Choose "Only select repositories" → next-move-data, then Generate.
- **Vercel:** https://vercel.com/account/tokens

Then on ai-main, one line:

```
curl -fsSL https://raw.githubusercontent.com/jasontheodorou/next-move/main/deploy/bootstrap.sh | GITHUB_TOKEN=... VERCEL_TOKEN=... bash
```

It fetches the code into `~/next-move`, installs the search engine (no sudo, no Docker), and deploys the website with its password gate and ChatGPT connector. It checks both, then prints the website address and a generated password. That's all Bosola needs: the site's **Connect ChatGPT** link (top right) shows her the ChatGPT steps and her private connector address. `deploy/doctor.sh` checks everything afterwards. `deploy/update.sh` keeps both up to date.

## Tests

```
npm test
```
