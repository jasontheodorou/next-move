#!/usr/bin/env bash
# One-time setup for Next Move, run on your Mac in a normal Terminal window:
#
#   ~/projects/bosola-job-search/scripts/setup.sh
#
# It:
#   1. asks for the website password and turns it into GATE_HASH
#   2. makes the ChatGPT connector key (MCP_KEY)
#   3. opens GitHub's token page, pre-filled, twice: one token for Vercel,
#      one for ai-main. It checks each token works before carrying on.
#   4. links the Vercel project, sets all its variables, and deploys
#   5. optionally invites Bosola's GitHub account to the data repo
#   6. prints her ChatGPT connector address (and copies it), and the exact
#      prompt to give OpenCode on ai-main
#
# Safe to run again: answers are kept in ~/.config/next-move/setup.env
# (readable only by you), and anything already done is reused.
#   --vercel-only   just re-set the Vercel variables and redeploy

set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
OWNER="jasontheodorou"
DATA_REPO="$OWNER/next-move-data"
STATE_DIR="$HOME/.config/next-move"
STATE="$STATE_DIR/setup.env"
VERCEL="npx --yes vercel@latest"

bold() { printf '\n\033[1m%s\033[0m\n' "$*"; }
ok()   { printf '  ✓ %s\n' "$*"; }
note() { printf '    %s\n' "$*"; }
die()  { printf '\n✗ %s\n' "$*" >&2; exit 1; }

[ -t 0 ] || die "Run this in a normal Terminal window (it needs to ask you things)."
command -v node >/dev/null || die "Node.js is needed (brew install node)."
command -v gh >/dev/null || die "GitHub's command-line tool is needed (brew install gh)."

mkdir -p "$STATE_DIR"; chmod 700 "$STATE_DIR"
touch "$STATE"; chmod 600 "$STATE"
get()  { grep -E "^$1=" "$STATE" | head -1 | cut -d= -f2- || true; }
keep() { grep -vE "^$1=" "$STATE" > "$STATE.tmp" || true; echo "$1=$2" >> "$STATE.tmp"; mv "$STATE.tmp" "$STATE"; chmod 600 "$STATE"; }

# Checks a token can read and write files in the data repo, without changing anything.
token_works() {
  local perms
  perms=$(curl -fsS -H "Authorization: Bearer $1" "https://api.github.com/repos/$DATA_REPO" 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const p=JSON.parse(s).permissions||{};console.log(p.push?"write":p.pull?"read":"none")}catch{console.log("none")}})')
  [ "$perms" = "write" ]
}

# Opens GitHub's fine-grained token page with everything but the repo pre-filled.
ask_token() {
  local key="$1" name="$2" perms="$3" why="$4" token
  token=$(get "$key")
  if [ -n "$token" ] && token_works "$token"; then ok "$name token already set and working"; return; fi
  bold "GitHub token: $name"
  note "$why"
  note "A GitHub page will open with the name and permissions filled in. On it:"
  note "  • Repository access → Only select repositories → choose next-move-data"
  note "  • Check the permissions say: $perms"
  note "  • Generate token, then copy it"
  open "https://github.com/settings/personal-access-tokens/new?name=$name&description=Next%20Move&target_name=$OWNER&expires_in=none&${5}" 2>/dev/null || true
  while true; do
    read -r -s -p "  Paste the token here (it won't show): " token; echo
    if token_works "$token"; then keep "$key" "$token"; ok "token works"; break; fi
    note "That token can't write to $DATA_REPO yet. Check it's limited to next-move-data with Contents: Read and write, then paste again."
  done
}

set_vercel_env() {
  local name="$1" value="$2"
  $VERCEL env rm "$name" production --yes >/dev/null 2>&1 || true
  printf '%s' "$value" | $VERCEL env add "$name" production >/dev/null
  ok "Vercel: $name"
}

vercel_setup() {
  bold "Vercel"
  cd "$REPO_DIR"
  $VERCEL whoami >/dev/null 2>&1 || { note "Logging in to Vercel (a browser window opens)…"; $VERCEL login; }
  ok "logged in as $($VERCEL whoami 2>/dev/null | tail -1)"
  [ -f .vercel/project.json ] || $VERCEL link --yes --project next-move >/dev/null
  ok "project linked: next-move"
  $VERCEL git connect --yes >/dev/null 2>&1 && ok "connected to GitHub, so pushes deploy automatically" || note "(GitHub auto-deploy not connected; this script deploys directly instead)"
  set_vercel_env GATE_HASH "$(get GATE_HASH)"
  set_vercel_env GITHUB_TOKEN "$(get VERCEL_GITHUB_TOKEN)"
  set_vercel_env DATA_REPO "$DATA_REPO"
  set_vercel_env DATA_BRANCH main
  set_vercel_env MCP_KEY "$(get MCP_KEY)"
  note "Deploying (about a minute)…"
  local deployed site
  deployed=$($VERCEL deploy --prod --yes 2>/dev/null | grep -Eo 'https://[^ ]+' | tail -1)
  site=$($VERCEL inspect "$deployed" 2>&1 | grep -Eo 'https://[a-z0-9.-]+\.vercel\.app' | awk '{ print length, $0 }' | sort -n | head -1 | cut -d' ' -f2)
  keep SITE "${site:-$deployed}"
  ok "live at $(get SITE)"
}

check_site() {
  local site code
  site=$(get SITE)
  code=$(curl -s -o /dev/null -w '%{http_code}' "$site/api/data")
  [ "$code" = "401" ] && ok "website is protected (data needs the password)" || note "website check: /api/data answered $code (expected 401)"
  code=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}' "$site/api/mcp/$(get MCP_KEY)")
  [ "$code" = "200" ] && ok "ChatGPT connector answers" || note "connector check answered $code (expected 200)"
}

if [ "${1:-}" = "--vercel-only" ]; then vercel_setup; check_site; exit 0; fi

bold "Next Move setup"
note "Takes about 5 minutes. Answers are kept in $STATE so you can run this again."

bold "1. Website password"
if [ -n "$(get GATE_HASH)" ]; then
  read -r -p "  A password is already set. Change it? [y/N] " change
else change=y; fi
if [[ "$change" =~ ^[Yy] ]]; then
  while true; do
    read -r -s -p "  Choose the password Bosola will type: " p1; echo
    read -r -s -p "  Type it again: " p2; echo
    [ "$p1" = "$p2" ] && [ ${#p1} -ge 8 ] && break
    note "They didn't match, or it's under 8 characters. Try again."
  done
  keep GATE_HASH "$(cd "$REPO_DIR" && node scripts/gate-hash.mjs "$p1")"
  ok "password set (only a hash of it is stored)"
else ok "keeping the current password"; fi

bold "2. ChatGPT connector key"
[ -n "$(get MCP_KEY)" ] || keep MCP_KEY "$(openssl rand -hex 24)"
ok "key ready"

ask_token VERCEL_GITHUB_TOKEN next-move-vercel "Contents: Read and write" "Lets the website and ChatGPT read and save the job search." "contents=write"
ask_token AIMAIN_GITHUB_TOKEN next-move-ai-main "Contents and Pull requests: Read and write" "Lets the search engine on ai-main add roles and merge Codex changes." "contents=write&pull_requests=write"

bold "Adzuna (optional, free)"
if [ -z "$(get ADZUNA_APP_ID)" ]; then
  note "An official UK job feed. With it, company boards are checked every 30 minutes instead of every 2 hours."
  note "Sign up at https://developer.adzuna.com, then paste the two values. Press Enter to skip."
  read -r -p "  Adzuna app ID: " aid
  if [ -n "$aid" ]; then read -r -s -p "  Adzuna app key: " akey; echo; keep ADZUNA_APP_ID "$aid"; keep ADZUNA_APP_KEY "$akey"; ok "saved"; else note "skipped (you can run this again later)"; fi
else ok "already saved"; fi

vercel_setup
check_site

bold "Bosola's GitHub account (optional)"
note "Only needed if she ever uses Codex as a backup. Press Enter to skip."
read -r -p "  Her GitHub username: " her
if [ -n "$her" ]; then
  current=$(gh api user --jq .login 2>/dev/null || true)
  gh auth switch -h github.com -u "$OWNER" >/dev/null 2>&1 || true
  gh api -X PUT "repos/$DATA_REPO/collaborators/$her" -f permission=push >/dev/null && ok "invited $her (she accepts by email)" || note "couldn't invite $her; do it at https://github.com/$DATA_REPO/settings/access"
  [ -n "$current" ] && gh auth switch -h github.com -u "$current" >/dev/null 2>&1 || true
fi

connector="$(get SITE)/api/mcp/$(get MCP_KEY)"
printf '%s' "$connector" | pbcopy 2>/dev/null || true

bold "Done. Two things left:"
printf '\n  1. Her ChatGPT connector address (copied to your clipboard; keep it private):\n\n     %s\n\n' "$connector"
note "In her ChatGPT: Settings → Apps → Advanced settings → Developer mode on → Create:"
note "Name: Next Move · URL: the address above · Authentication: No authentication · tick I trust this application."
printf '\n  2. Paste this into OpenCode on ai-main:\n\n'
cat <<EOF
Clone https://github.com/jasontheodorou/next-move to ~/next-move and read AGENTS.md. Then run:
GITHUB_TOKEN=$(get AIMAIN_GITHUB_TOKEN) ADZUNA_APP_ID=$(get ADZUNA_APP_ID) ADZUNA_APP_KEY=$(get ADZUNA_APP_KEY) ~/next-move/deploy/install.sh
It needs no sudo and no Docker. When it finishes, run ~/next-move/deploy/doctor.sh and fix every ✗ from the top down, following AGENTS.md. Never modify JobOps' code, never expose ports beyond 127.0.0.1, and never change Ollama's system configuration. If something needs sudo, stop and tell me the exact command.
EOF
printf '\n  The website: %s\n\n' "$(get SITE)"
