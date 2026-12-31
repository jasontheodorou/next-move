# Next move

A calm place to see a job search at a glance. A search server finds roles around the clock, ChatGPT does the day-to-day work through this repository, and this site keeps everything in one tidy view.

It has three pages:

- **Leads**: the roles worth applying for.
- **Applications**: live conversations, from Applied to Offer.
- **Pipeline**: what the server found. Each role has two buttons, Convert to lead or Discard, so the list can be pruned in seconds. Each choice can be undone for a few seconds afterwards.

## Where the information lives

Everything comes from plain text files in this repository. Change a file and the site updates itself about 30 seconds later.

| File | What it holds | Who updates it |
|---|---|---|
| `jobs/<company>-<role>.md` | One role: company, role, salary, where it is, and how far along it is | The search server adds new ones. ChatGPT and the Pipeline buttons update them. |
| `server/activity.json` | What the search server is doing right now | The search server |

### A role file

```
---
company: Monzo
domain: monzo.com
role: Marketing Manager
salary: £55–65k
location: London, hybrid
stage: interviewing
status:
found_on: 2026-12-08
decided_on: 2026-12-10
applied_on: 2026-12-14
last_heard: 2026-12-30
next_step: Second interview
next_date: 2027-01-04
next_time: 10:00
contact: Priya, talent team (email)
link: https://monzo.com/careers
---
Notes go here, in plain sentences.
```

`stage` decides where a role appears:

| Stage | Shows on |
|---|---|
| `prospect` | Pipeline |
| `lead` | Leads. `status` is the small note on the card, for example Preparing, Ready to apply, Waiting on referral |
| `applied`, `talking`, `interviewing`, `offer` | Applications, in that column |
| `passed`, `closed` | Nowhere |

`domain` is the company's website. The site uses it to fetch the logo. Without it, the company's initials show instead.

The roles in `jobs/` today are made-up examples at real companies, there to show how the site looks.

## Running it on your computer

```
npm run dev
```

Then open http://localhost:3017. It rebuilds when anything in `jobs/` or `server/` changes, and the Pipeline buttons edit the files directly.

## Putting it online

Vercel builds it with `node build.mjs` and serves the `public` folder (see `vercel.json`). There is nothing to install.

The Pipeline buttons save through a small function, `api/prospect.js`, which commits the change to GitHub. It needs two settings in Vercel:

- `GITHUB_TOKEN`: a fine-grained token that can read and write contents on this repository only.
- `GITHUB_REPO`: the repository, for example `jasontheodorou/next-move`.

The buttons have no sign-in of their own, so put the site behind Vercel's password protection before sharing the link.
