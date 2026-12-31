# Next Move: operating guide (for OpenCode on ai-main)

Next Move is Bosola's job search. Read this before changing anything on ai-main.

## How it fits together

```
JobOps (finds and scores roles) ──► bridge ──► GitHub: next-move-data (private) ◄── website (Vercel) and ChatGPT
          ▲                          │
          └── Ollama (Qwen3) ◄── proxy (inside the bridge)
```

- **JobOps** (github.com/DaKheera47/job-ops, pinned in `deploy/versions.env`):
  - Runs from source as `nextmove-jobops.service` on **127.0.0.1:3105**.
  - Its database is `~/next-move-runtime/jobops-data/jobs.db`.
  - **Never modify JobOps' code.** Upgrade it by changing the pinned version.
- **The bridge** (`backend/`) runs as `nextmove-bridge.service`. Once a minute it:
  - Pulls the data repo and merges ChatGPT's pull requests that pass checks.
  - Applies `preferences.json` and `companies.json` to JobOps.
  - Runs `commands/` and starts searches when they're due.
  - Exports good roles to `jobs/`, tells JobOps about discards, and writes `server/activity.json` and `server/health.json`.
  - Writes the 07:30 report.
  - It also runs the **Ollama proxy** on **127.0.0.1:11435**, which switches Qwen3's thinking off for JobOps.
- **Ollama** is the existing system service on 127.0.0.1:11434. Next Move never changes its configuration. It uses the alias `nextmove-qwen3` (from `deploy/Modelfile`).
- **ChatGPT (Plus)** reads a private briefing page (`/api/brief/<MCP_KEY>`). For changes it gives Bosola action links (`/api/do/<MCP_KEY>?…`); she taps one and confirms, and nothing changes on a plain visit. Plans with Developer mode can use the full connector (`api/mcp/[key].js`) instead.
- **ChatGPT** in general uses routes served by the Vercel site. It reads and writes `next-move-data` exactly as the website does, and never touches ai-main.
- **GitHub `next-move-data`** is the shared record. The bridge owns the machine fields in role files. People own `stage`, dates, `next_step`, `contact` and notes. See that repo's `AGENTS.md`.
- **Nothing listens beyond 127.0.0.1.** `backend/bind-loopback.cjs` keeps JobOps on loopback, and `doctor.sh` checks this.

## Where things live

| Path | What |
|---|---|
| `~/next-move` | This repository (code only, no data) |
| `~/next-move-runtime/.env` | Bridge settings and the GitHub token (mode 600) |
| `~/next-move-runtime/site.env` | Website settings: Vercel token, password hash, ChatGPT connector key, site address (mode 600) |
| `~/next-move-runtime/jobops.env` | JobOps' `JWT_SECRET` and Adzuna key (mode 600) |
| `~/next-move-runtime/jobops/` | JobOps source at the pinned tag |
| `~/next-move-runtime/jobops-data/` | JobOps' SQLite database and its own backups |
| `~/next-move-runtime/data/` | The bridge's clone of next-move-data |
| `~/next-move-runtime/bridge-state.json` | What the bridge remembers (schedules, merged pull requests) |
| `~/next-move-runtime/backups/` | Nightly backups (last 14) |
| `~/.config/systemd/user/nextmove-*` | The services, generated from `deploy/systemd/` |

## Common requests

**"Install Next Move"** (the search engine here plus the website on Vercel):
1. `curl -fsSL https://raw.githubusercontent.com/jasontheodorou/next-move/main/deploy/bootstrap.sh | GITHUB_TOKEN=<token> VERCEL_TOKEN=<token> bash`. It clones into `~/next-move` and runs `deploy/setup.sh`. Add `ADZUNA_APP_ID` and `ADZUNA_APP_KEY` if you have them. Add `SITE_PASSWORD='…'` to choose the password instead of generating one.
2. Fix any ✗ from the top down.
3. Report what it prints at the end: the website, the password and the ChatGPT connector. `deploy/setup.sh --show` prints them again.

**"Add my Adzuna key."** `ADZUNA_APP_ID=… ADZUNA_APP_KEY=… deploy/setup.sh --engine-only`

To redo only one half: `deploy/setup.sh --engine-only` or `--website-only`. Website settings are kept in `~/next-move-runtime/site.env` (mode 600).

The install needs no sudo. If it stops because something system-level is missing (for example `linger`), tell Jay the exact command it printed.

**"Check everything is working."** Run `deploy/doctor.sh`. It's read-only. Its exit code is the number of problems.

**"Update Next Move from GitHub."** Run `deploy/update.sh`. It restarts only what changed, then runs doctor.

**"Roll back the latest update."** Run `deploy/update.sh --rollback`. To follow GitHub again later: `git checkout main && deploy/update.sh`.

**"Restart the backend."** `systemctl --user restart nextmove-jobops nextmove-bridge`

**"Show the logs."**
- `journalctl --user -u nextmove-bridge -n 100 --no-pager`
- The same with `-u nextmove-jobops`.
- Lines containing `WARN` are the problems.

**"Investigate why no jobs were found today."**
1. `deploy/doctor.sh`: are both services up? Is the heartbeat recent? Does the model answer?
2. `node backend/main.mjs status`: look at `lastRun`, `currentRun` and `wideBackoffUntil`. After failures the wider search backs off for 1 to 8 hours.
3. `journalctl --user -u nextmove-jobops --since today | grep -iE "error|blocked|429|captcha"`. LinkedIn or Indeed may be rate-limiting this IP. If so, raise `schedule.wide_minutes` in `preferences.json`.
4. Filters may be too strict. In next-move-data, check `preferences.json`: `min_score`, `permanent_min_salary`, `title_must_include`, `title_exclude`. JobOps finds and scores more than reaches the site. Those scored but filtered out stay in JobOps only.
5. List what JobOps has. Get the JobOps password from `~/next-move-runtime/.env`, then:
   ```
   curl -s -X POST localhost:3105/api/auth/login -H 'Content-Type: application/json' -d '{"username":"nextmove","password":"…"}'
   ```
   and use the token with `GET /api/jobs?status=discovered&view=list`.

**"Change the local model."**
1. Pull the new model: `ollama pull <model>`.
2. Set `BASE_MODEL=<model>` in `deploy/versions.env`, and adjust `deploy/Modelfile` if needed.
3. Commit, push, then run `deploy/update.sh`. That rebuilds `nextmove-qwen3` from the new base.

Keep the alias name `nextmove-qwen3`, so nothing else needs to change.

**"Add a new discovery source."**
- **A company board:** add it to `companies.json` in next-move-data (Greenhouse, Ashby, Workday or BambooHR; at most 50). The bridge applies it within a minute.
- **A JobOps source** (for example Glassdoor): set it to `true` under `sources` in `preferences.json`, and add the name to `dueRuns()` in `backend/sync.mjs` if it's new.
- **Something JobOps doesn't support** (Lever, recruiter sites, email alerts): write a small fetcher in `backend/` that imports roles through JobOps' `POST /api/manual-jobs/import`, so JobOps still removes duplicates and scores them. Don't write roles to GitHub directly.

**"Back up the system."** Run `deploy/backup.sh`. It also runs nightly at 03:30. To restore, follow the comment at the top of `deploy/backup.sh`. Code and data live in GitHub, so a full rebuild is: clone, restore the backup into `~/next-move-runtime`, then run `deploy/install.sh`.

**"Add the Adzuna key later."** `ADZUNA_APP_ID=… ADZUNA_APP_KEY=… deploy/install.sh`, then `systemctl --user restart nextmove-jobops nextmove-bridge`.

**"Upgrade JobOps."**
1. Check its release notes.
2. Change `JOBOPS_VERSION` in `deploy/versions.env`.
3. Commit, push, then run `deploy/update.sh`.

If doctor fails afterwards, run `deploy/update.sh --rollback`.

## Rules

- Never commit secrets, `.env` files, databases or CVs to any repository.
- Never expose ports beyond 127.0.0.1, and never change Ollama's system configuration (that needs Jay).
- Never edit `server/` or `reports/` in next-move-data by hand. The bridge owns them.
- The website (Vercel) reads GitHub only. It never needs access to ai-main.
- Run `npm test` before pushing changes to `backend/` or `lib/`.
