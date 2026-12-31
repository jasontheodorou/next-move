# Next move

A calm place to run a job search. A search engine at home finds and scores roles around the clock. The good ones appear on this website, and every decision is kept in a private GitHub repository that ChatGPT can read and update too.

The website has three pages:

- **Leads**: roles worth applying for.
- **Applications**: live conversations, from Applied to Offer.
- **Pipeline**: what the search found. Convert to lead, or Discard, with a few seconds to undo.

## How it works

```
ai-main (home server)                     GitHub                         Anyone with the password
JobOps finds and scores  ─► bridge ─►  next-move-data (private)  ◄─  this website (Vercel)
Ollama (Qwen3) scores                                             ◄─  ChatGPT (read) and Codex (write)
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

1. Import this repository in Vercel. It needs no build step.
2. Add these environment variables:
   - `GATE_HASH`: run `npm run gate-hash -- 'the password'` and paste the result.
   - `GITHUB_TOKEN`: a fine-grained token for **next-move-data only**, with Contents set to read and write.
   - `DATA_REPO`: `jasontheodorou/next-move-data`
   - `DATA_BRANCH`: `main`
3. Deploy, then open the site and enter the password.

## Installing the search engine (ai-main)

See `AGENTS.md`. In short:

```
git clone https://github.com/jasontheodorou/next-move ~/next-move && cd ~/next-move
GITHUB_TOKEN=... deploy/install.sh
```

It needs no sudo and no Docker. `deploy/doctor.sh` checks everything afterwards.

## Tests

```
npm test
```
