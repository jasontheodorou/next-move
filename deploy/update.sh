#!/usr/bin/env bash
# Updates Next Move from GitHub, restarting only what changed, then checks.
#
#   deploy/update.sh              pull the latest and apply it
#   deploy/update.sh --rollback   go back to the version before the last update
#
# Data and secrets live in ~/next-move-runtime and are never touched.

set -euo pipefail
source "$(dirname "$0")/lib.sh"

find_node >/dev/null || die "Node 22 not found. Run deploy/install.sh first."
cd "$CODE"
[ -z "$(git status --porcelain)" ] || die "There are local edits in $CODE. Commit or discard them first (git status)."

before=$(git rev-parse HEAD)

if [ "${1:-}" = "--rollback" ]; then
  target=$(cat "$RUNTIME/previous-commit" 2>/dev/null) || die "No previous version recorded."
  say "Rolling back to $(git log -1 --format='%h %s' "$target")"
  git checkout --quiet --detach "$target"
  note "Now on a fixed version. To follow GitHub again later: git checkout main && deploy/update.sh"
else
  say "Pulling the latest from GitHub"
  git checkout --quiet main
  git pull --quiet --ff-only
fi

after=$(git rev-parse HEAD)
if [ "$before" = "$after" ]; then ok "Already up to date ($(git log -1 --format='%h %s'))"; exit 0; fi
echo "$before" > "$RUNTIME/previous-commit"
changed=$(git diff --name-only "$before" "$after")
ok "$(git log --oneline "$before..$after" 2>/dev/null | wc -l | tr -d ' ') change(s): $(git log -1 --format='%s')"

if grep -q '^deploy/versions.env$' <<< "$changed" && [ "$(cat "$RUNTIME/jobops.version" 2>/dev/null)" != "$JOBOPS_VERSION" ]; then
  say "JobOps version changed to $JOBOPS_VERSION"
  "$CODE/deploy/install.sh" --jobops
fi
if grep -q '^deploy/Modelfile$' <<< "$changed"; then
  say "Model settings changed"
  ollama create "$MODEL" -f <(sed "s|^FROM .*|FROM $BASE_MODEL|" "$CODE/deploy/Modelfile") >/dev/null && ok "$MODEL rebuilt"
fi
if grep -q '^deploy/systemd/' <<< "$changed"; then
  "$CODE/deploy/install.sh" --units
  systemctl --user restart nextmove-jobops.service
fi
if grep -qE '^(backend|lib|deploy/systemd)/' <<< "$changed"; then
  systemctl --user restart nextmove-bridge.service
  ok "bridge restarted"
fi

if grep -qE '^(public|api|lib)/|^(middleware\.js|vercel\.json|package\.json)$' <<< "$changed"; then
  if [ -n "$(env_value "$RUNTIME/site.env" VERCEL_TOKEN)" ]; then
    say "Website changed: redeploying"
    "$CODE/deploy/setup.sh" --website-only >/dev/null && ok "website redeployed"
  else note "Website files changed, but no Vercel token is saved; run deploy/setup.sh --website-only"; fi
fi

sleep 5
"$CODE/deploy/doctor.sh"
