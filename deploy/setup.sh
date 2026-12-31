#!/usr/bin/env bash
# Sets up all of Next Move from ai-main, in one go:
#   1. the search engine on this machine (runs deploy/install.sh)
#   2. the website on Vercel: password gate, data access, ChatGPT connector
#   3. prints the website address and Bosola's ChatGPT connector address
#
# The easy way, from anywhere on ai-main:
#   curl -fsSL https://raw.githubusercontent.com/jasontheodorou/next-move/main/deploy/bootstrap.sh | GITHUB_TOKEN=... VERCEL_TOKEN=... bash
#
# Needs two tokens made in a browser on any device (phone or laptop):
#   GITHUB_TOKEN   https://github.com/settings/personal-access-tokens/new
#                  Owner jasontheodorou · Only select repositories: next-move-data
#                  Permissions: Contents and Pull requests, Read and write
#   VERCEL_TOKEN   https://vercel.com/account/tokens  (scope: your account)
# The website password is made up for you and printed at the end (or set
# your own with SITE_PASSWORD='...'). Optional: ADZUNA_APP_ID=... ADZUNA_APP_KEY=...
# In a real terminal it asks for any token that's missing.
#
# Safe to run again. Website settings are kept in ~/next-move-runtime/site.env
# (mode 600). Flags: --website-only, --engine-only

set -euo pipefail
source "$(dirname "$0")/lib.sh"

DATA_REPO="${DATA_REPO:-jasontheodorou/next-move-data}"
SITE_ENV="$RUNTIME/site.env"
ONLY="${1:-all}"

mkdir -p "$RUNTIME"; chmod 700 "$RUNTIME"
touch "$SITE_ENV"; chmod 600 "$SITE_ENV"
saved() { env_value "$SITE_ENV" "$1"; }
save()  { grep -vE "^$1=" "$SITE_ENV" > "$SITE_ENV.tmp" || true; echo "$1=$2" >> "$SITE_ENV.tmp"; mv "$SITE_ENV.tmp" "$SITE_ENV"; chmod 600 "$SITE_ENV"; }

# A value from the environment, then from what was saved, then by asking.
value() {
  local name="$1" prompt="$2" secret="${3:-yes}" v="${!1:-}"
  [ -n "$v" ] || v=$(saved "$name")
  [ -n "$v" ] || v=$(env_value "$RUNTIME/.env" "$name")
  if [ -z "$v" ] && [ -t 0 ]; then
    if [ "$secret" = yes ]; then read -r -s -p "  $prompt: " v; echo; else read -r -p "  $prompt: " v; fi
  fi
  printf '%s' "$v"
}

# Can this token read and write the data repo? (Changes nothing.)
token_works() {
  local perm
  perm=$(curl -fsS -H "Authorization: Bearer $1" "https://api.github.com/repos/$DATA_REPO" 2>/dev/null |
    grep -o '"push": *true' || true)
  [ -n "$perm" ]
}

# An easy-to-type password: three short words and two digits, e.g. "maple-river-stone-42".
make_password() {
  local words=(amber apple arrow aspen birch bloom brook cedar cloud coral daisy delta ember fable fern frost glade grove harbor hazel iris ivy jade lark lemon lily linen maple meadow mint moss north oak ocean olive orchid pearl pine plum quartz rain reed river robin rose sage sand shell silver sky slate snow spruce star stone summer sun swan thistle tide tulip velvet willow wren)
  local n=${#words[@]} out=""
  for _ in 1 2 3; do out="$out${words[$(( $(od -An -N2 -tu2 /dev/urandom | tr -d ' ') % n ))]}-"; done
  printf '%s%02d' "$out" $(( $(od -An -N1 -tu1 /dev/urandom | tr -d ' ') % 100 ))
}

engine() {
  say "The search engine (this machine)"
  local token
  token=$(value GITHUB_TOKEN "GitHub token (next-move-data, Contents and Pull requests: read and write)")
  [ -n "$token" ] || die "Need GITHUB_TOKEN. Make it at https://github.com/settings/personal-access-tokens/new (see the top of deploy/setup.sh)."
  token_works "$token" || die "That GitHub token can't write to $DATA_REPO. Check it's limited to next-move-data with Contents: Read and write."
  ok "GitHub token works"
  GITHUB_TOKEN="$token" ADZUNA_APP_ID="${ADZUNA_APP_ID:-}" ADZUNA_APP_KEY="${ADZUNA_APP_KEY:-}" "$CODE/deploy/install.sh"
}

website() {
  say "The website (Vercel)"
  local node_dir token vtoken vercel site deployed hash mcp
  node_dir=$(find_node) || die "Node 22 isn't installed yet. Run deploy/setup.sh without flags first."
  export PATH="$node_dir:$PATH"
  token=$(value GITHUB_TOKEN "GitHub token")
  token_works "$token" || die "Need a working GITHUB_TOKEN for the website too."
  vtoken=$(value VERCEL_TOKEN "Vercel token (vercel.com/account/tokens)")
  [ -n "$vtoken" ] || die "Need VERCEL_TOKEN. Make one at https://vercel.com/account/tokens, then run again."
  save VERCEL_TOKEN "$vtoken"
  vercel=(npx --yes vercel@latest --token "$vtoken")
  "${vercel[@]}" whoami >/dev/null 2>&1 || die "That Vercel token doesn't work. Make a new one at https://vercel.com/account/tokens."
  ok "Vercel token works ($("${vercel[@]}" whoami 2>/dev/null | tail -1))"

  hash=$(saved GATE_HASH)
  if [ -n "${SITE_PASSWORD:-}" ] || [ -z "$hash" ]; then
    local pw="${SITE_PASSWORD:-}"
    [ -n "$pw" ] || pw=$(make_password)
    [ ${#pw} -ge 8 ] || die "The website password needs at least 8 characters (SITE_PASSWORD)."
    hash=$(cd "$CODE" && node scripts/gate-hash.mjs "$pw")
    save GATE_HASH "$hash"
    save SITE_PASSWORD "$pw"
    ok "website password set"
  else ok "keeping the existing website password"; fi

  mcp=$(saved MCP_KEY)
  [ -n "$mcp" ] || { mcp=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' | head -c 48); save MCP_KEY "$mcp"; }
  ok "ChatGPT connector key ready"

  cd "$CODE"
  if [ ! -f .vercel/project.json ]; then
    "${vercel[@]}" link --yes --project next-move >/dev/null 2>&1 ||
      { "${vercel[@]}" project add next-move >/dev/null 2>&1 || true; "${vercel[@]}" link --yes --project next-move >/dev/null; }
  fi
  ok "Vercel project: next-move"
  local name val
  for name in GATE_HASH GITHUB_TOKEN DATA_REPO DATA_BRANCH MCP_KEY; do
    case "$name" in
      GATE_HASH) val="$hash" ;; GITHUB_TOKEN) val="$token" ;; DATA_REPO) val="$DATA_REPO" ;;
      DATA_BRANCH) val=main ;; MCP_KEY) val="$mcp" ;;
    esac
    "${vercel[@]}" env rm "$name" production --yes >/dev/null 2>&1 || true
    printf '%s' "$val" | "${vercel[@]}" env add "$name" production >/dev/null
  done
  ok "website settings saved in Vercel"

  note "Deploying the website (about a minute)…"
  deployed=$("${vercel[@]}" deploy --prod --yes 2>/dev/null | grep -Eo 'https://[^ ]+' | tail -1)
  [ -n "$deployed" ] || die "The Vercel deploy didn't finish. Run: npx vercel@latest deploy --prod --token \$VERCEL_TOKEN to see why."
  site=$("${vercel[@]}" inspect "$deployed" 2>&1 | grep -Eo 'https://[a-z0-9.-]+\.vercel\.app' | awk '{ print length, $0 }' | sort -n | head -1 | cut -d' ' -f2)
  save SITE "${site:-$deployed}"
  ok "website live at $(saved SITE)"

  local code
  code=$(curl -s -o /dev/null -w '%{http_code}' "$(saved SITE)/api/data")
  [ "$code" = "401" ] && ok "website is password-protected" || bad "website check: /api/data answered $code (expected 401)"
  code=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' \
    -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}' "$(saved SITE)/api/mcp/$mcp")
  [ "$code" = "200" ] && ok "ChatGPT connector answers" || bad "connector check answered $code (expected 200)"
}

summary() {
  say "All set. Give these to Bosola (keep the password and connector private):"
  printf '\n  Website:            %s\n' "$(saved SITE)"
  printf '  Password:           %s\n' "$(saved SITE_PASSWORD || true)"
  printf '  ChatGPT connector:  %s/api/mcp/%s\n\n' "$(saved SITE)" "$(saved MCP_KEY)"
  note "In Bosola's ChatGPT: Settings → Apps → Advanced settings → Developer mode on → Create."
  note "Name: Next Move · URL: the connector address · Authentication: No authentication · tick I trust this application."
  note "Show these again any time with: deploy/setup.sh --show"
}

case "$ONLY" in
  all)            engine; website; summary ;;
  --engine-only)  engine ;;
  --website-only) website; summary ;;
  --show)         summary ;;
  *) die "Unknown option $ONLY. Use --website-only, --engine-only, --show, or nothing." ;;
esac
