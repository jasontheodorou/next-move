#!/usr/bin/env bash
# Installs Next Move on ai-main. Safe to run again: it checks before it acts
# and never deletes data. Needs no sudo and no Docker.
#
#   deploy/install.sh               everything
#   deploy/install.sh --jobops      only (re)build JobOps at the pinned version
#   deploy/install.sh --units       only (re)install the systemd services
#
# Secrets: pass them as environment variables the first time, e.g.
#   GITHUB_TOKEN=github_pat_... ADZUNA_APP_ID=... ADZUNA_APP_KEY=... deploy/install.sh
# or run it in a real terminal and it will ask. They're kept in
# ~/next-move-runtime/.env and jobops.env (mode 600), never in Git.

set -euo pipefail
source "$(dirname "$0")/lib.sh"

ONLY="${1:-all}"

check_basics() {
  say "1. Checking the basics"
  for cmd in git curl tar; do command -v "$cmd" >/dev/null && ok "$cmd" || die "$cmd is missing. Ask Jay to install it (sudo apt install $cmd)."; done
  local free_gb
  free_gb=$(df -Pk "$HOME" | awk 'NR==2 {print int($4/1048576)}')
  [ "$free_gb" -ge 10 ] && ok "$free_gb GB free" || die "Only $free_gb GB free in $HOME; need at least 10."
  if [ "$(loginctl show-user "$USER" -p Linger --value 2>/dev/null)" = "yes" ]; then ok "services will start at boot (linger is on)"
  else bad "linger is off, so services stop when you log out"; note "Ask Jay to run once: sudo loginctl enable-linger $USER"; fi
}

ensure_node() {
  say "2. Node.js 22"
  if NODE_DIR=$(find_node); then ok "node $("$NODE_DIR/node" -v) at $NODE_DIR"; return; fi
  note "Installing Node 22 for this user with fnm (no sudo)…"
  curl -fsSL https://fnm.vercel.app/install | bash -s -- --install-dir "$HOME/.local/share/fnm" --skip-shell
  "$HOME/.local/share/fnm/fnm" install 22
  NODE_DIR=$(find_node) || die "Node 22 didn't install. See the output above."
  ok "node $("$NODE_DIR/node" -v) at $NODE_DIR"
}

ensure_uv() {
  say "3. Python tools (uv)"
  if command -v uv >/dev/null || [ -x "$HOME/.local/bin/uv" ]; then ok "uv is installed"; else
    note "Installing uv for this user (no sudo)…"
    curl -LsSf https://astral.sh/uv/install.sh | env UV_NO_MODIFY_PATH=1 sh
  fi
  UV=$(command -v uv || echo "$HOME/.local/bin/uv")
  [ -x "$UV" ] || die "uv didn't install. See the output above."
}

ensure_model() {
  say "4. Ollama and the model"
  curl -fsS -m 5 http://127.0.0.1:11434/api/tags >/dev/null || die "Ollama isn't answering on 127.0.0.1:11434. Check: systemctl status ollama"
  ok "Ollama is running"
  if grep -qx "$BASE_MODEL" <<< "$(ollama list | awk '{print $1}')"; then ok "$BASE_MODEL is present"; else
    note "Pulling $BASE_MODEL (about 5 GB)…"; ollama pull "$BASE_MODEL"
  fi
  local modelfile
  modelfile=$(mktemp)
  sed "s|^FROM .*|FROM $BASE_MODEL|" "$CODE/deploy/Modelfile" > "$modelfile"
  ollama create "$MODEL" -f "$modelfile" >/dev/null && ok "$MODEL created from $BASE_MODEL (8192 context, temperature 0.1)"
  rm -f "$modelfile"
}

# Asks for a secret if we're in a terminal; otherwise expects it in the environment.
ask_secret() {
  local prompt="$2" value="${!1:-}"
  if [ -z "$value" ] && [ -t 0 ]; then read -r -s -p "  $prompt: " value; echo; fi
  printf '%s' "$value"
}

ensure_env() {
  say "5. Settings and secrets"
  mkdir -p "$RUNTIME"
  chmod 700 "$RUNTIME"
  local env="$RUNTIME/.env" jenv="$RUNTIME/jobops.env"
  if [ ! -f "$env" ]; then
    local token
    token=$(ask_secret GITHUB_TOKEN "GitHub token for next-move-data")
    [ -n "$token" ] || die "No GitHub token. Re-run as: GITHUB_TOKEN=github_pat_... deploy/install.sh"
    umask 077
    cat > "$env" <<EOF
# Next Move bridge settings. Mode 600; never commit this file.
GITHUB_TOKEN=$token
DATA_REPO=${DATA_REPO:-jasontheodorou/next-move-data}
DATA_BRANCH=main
JOBOPS_URL=http://127.0.0.1:$JOBOPS_PORT
JOBOPS_USER=nextmove
JOBOPS_PASSWORD=$(head -c 24 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 28)
OLLAMA_URL=http://127.0.0.1:11434
PROXY_PORT=$PROXY_PORT
MODEL=$MODEL
ADZUNA_APP_ID=${ADZUNA_APP_ID:-}
ADZUNA_APP_KEY=${ADZUNA_APP_KEY:-}
EOF
    ok "wrote $env"
  else ok "$env already exists (kept)"; fi
  # Keys passed in now (e.g. adding Adzuna later) update the existing file.
  local key
  for key in GITHUB_TOKEN ADZUNA_APP_ID ADZUNA_APP_KEY; do
    if [ -n "${!key:-}" ] && [ "$(env_value "$env" "$key")" != "${!key}" ]; then
      grep -vE "^$key=" "$env" > "$env.tmp"; echo "$key=${!key}" >> "$env.tmp"; mv "$env.tmp" "$env"
      ok "updated $key"
    fi
  done
  # JobOps' own file: the login secret is kept; the rest follows .env.
  local jwt
  jwt=$(env_value "$jenv" JWT_SECRET)
  [ -n "$jwt" ] || jwt=$(head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 48)
  umask 077
  cat > "$jenv" <<EOF
# JobOps settings, written by deploy/install.sh from .env. Mode 600; never commit.
JWT_SECRET=$jwt
MODEL=$MODEL
ADZUNA_APP_ID=$(env_value "$env" ADZUNA_APP_ID)
ADZUNA_APP_KEY=$(env_value "$env" ADZUNA_APP_KEY)
EOF
  ok "wrote $jenv"
  chmod 600 "$env" "$jenv"
}

install_jobops() {
  say "6. JobOps $JOBOPS_VERSION (from source)"
  local dir="$RUNTIME/jobops"
  if [ -d "$dir/.git" ]; then
    git -C "$dir" fetch --quiet --depth 1 origin tag "$JOBOPS_VERSION"
    git -C "$dir" checkout --quiet "$JOBOPS_VERSION"
  else
    git clone --quiet --depth 1 --branch "$JOBOPS_VERSION" "$JOBOPS_REPO" "$dir"
  fi
  ok "source at $JOBOPS_VERSION"
  note "Installing packages (a few minutes the first time)…"
  ( cd "$dir" && PATH="$NODE_DIR:$PATH" PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 PUPPETEER_SKIP_DOWNLOAD=1 \
      "$NODE_DIR/npm" install --workspaces --include-workspace-root --include=dev --no-audit --no-fund --loglevel=error )
  ok "packages installed"
  ( cd "$dir/orchestrator" && PATH="$NODE_DIR:$PATH" "$NODE_DIR/npm" run --silent build:client >/dev/null )
  ok "web interface built"
  local venv="$dir/extractors/jobspy/.venv"
  [ -x "$venv/bin/python" ] || "$UV" venv --quiet --python 3.11 "$venv"
  if [ -f "$dir/extractors/jobspy/requirements.txt" ]; then
    "$UV" pip install --quiet --python "$venv/bin/python" -r "$dir/extractors/jobspy/requirements.txt"
  else
    "$UV" pip install --quiet --python "$venv/bin/python" python-jobspy
  fi
  ok "JobSpy ready (Indeed, LinkedIn)"
  mkdir -p "$RUNTIME/jobops-data"
  echo "$JOBOPS_VERSION" > "$RUNTIME/jobops.version"
}

install_units() {
  say "7. Services (systemd, for this user)"
  mkdir -p "$UNITS"
  local unit
  for unit in "$CODE"/deploy/systemd/*; do
    sed -e "s|@CODE@|$CODE|g" -e "s|@RUNTIME@|$RUNTIME|g" -e "s|@NODE_DIR@|$NODE_DIR|g" \
        -e "s|@JOBOPS_PORT@|$JOBOPS_PORT|g" -e "s|@PROXY_PORT@|$PROXY_PORT|g" "$unit" > "$UNITS/$(basename "$unit")"
  done
  systemctl --user daemon-reload
  ok "installed nextmove-jobops, nextmove-bridge and the nightly backup"
}

start_jobops() {
  say "8. Starting JobOps"
  systemctl --user enable --now nextmove-jobops.service >/dev/null 2>&1
  systemctl --user restart nextmove-jobops.service
  for _ in $(seq 1 60); do
    curl -fsS -m 2 "http://127.0.0.1:$JOBOPS_PORT/health" >/dev/null 2>&1 && { ok "JobOps is answering on 127.0.0.1:$JOBOPS_PORT"; return; }
    sleep 3
  done
  bad "JobOps didn't start within 3 minutes. Last log lines:"
  journalctl --user -u nextmove-jobops -n 30 --no-pager || true
  die "Fix the error above, then run deploy/install.sh again."
}

setup_and_start_bridge() {
  say "9. Setting JobOps up and starting the bridge"
  ( cd "$CODE" && NEXT_MOVE_RUNTIME="$RUNTIME" "$NODE_DIR/node" backend/main.mjs setup )
  systemctl --user enable --now nextmove-bridge.service nextmove-backup.timer >/dev/null 2>&1
  systemctl --user restart nextmove-bridge.service
  ok "bridge running; first search starts within a minute"
}

NODE_DIR=""; UV=""
case "$ONLY" in
  --jobops) NODE_DIR=$(find_node) || die "Run the full install first."; ensure_uv; install_jobops; systemctl --user restart nextmove-jobops.service ;;
  --units)  NODE_DIR=$(find_node) || die "Run the full install first."; install_units ;;
  all)
    check_basics; ensure_node; ensure_uv; ensure_model; ensure_env; install_jobops; install_units; start_jobops; setup_and_start_bridge
    say "Done. Checking everything:"
    "$CODE/deploy/doctor.sh" || true ;;
  *) die "Unknown option $ONLY. Use --jobops, --units, or nothing." ;;
esac
