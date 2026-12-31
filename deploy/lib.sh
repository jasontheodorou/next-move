#!/usr/bin/env bash
# Shared by the deploy scripts: paths, versions, and plain-English output.

# These are used by the scripts that source this file.
# shellcheck disable=SC2034
CODE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck disable=SC2034
RUNTIME="${NEXT_MOVE_RUNTIME:-$HOME/next-move-runtime}"
# shellcheck disable=SC2034
UNITS="$HOME/.config/systemd/user"
# shellcheck source=versions.env
source "$CODE/deploy/versions.env"

say()  { printf '\n\033[1m%s\033[0m\n' "$*"; }
ok()   { printf '  ✓ %s\n' "$*"; }
bad()  { printf '  ✗ %s\n' "$*"; }
note() { printf '    %s\n' "$*"; }
die()  { printf '\n✗ %s\n' "$*" >&2; exit 1; }

# Node 22 or newer: the one on PATH, or the one fnm installed for us.
find_node() {
  local candidate
  for candidate in "$(command -v node 2>/dev/null)" "$HOME"/.local/share/fnm/node-versions/v2[2-9]*/installation/bin/node; do
    [ -x "$candidate" ] || continue
    if "$candidate" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' 2>/dev/null; then
      dirname "$candidate"; return 0
    fi
  done
  return 1
}

# Reads one value from an env file without sourcing it.
env_value() { grep -E "^$2=" "$1" 2>/dev/null | head -1 | cut -d= -f2-; }
