#!/usr/bin/env bash
# The one line that sets up Next Move on ai-main:
#
#   curl -fsSL https://raw.githubusercontent.com/jasontheodorou/next-move/main/deploy/bootstrap.sh | GITHUB_TOKEN=... VERCEL_TOKEN=... bash
#
# It fetches (or updates) the code in ~/next-move, then runs deploy/setup.sh.

set -euo pipefail

DIR="$HOME/next-move"
if [ -d "$DIR/.git" ]; then
  git -C "$DIR" pull --quiet --ff-only
else
  git clone --quiet https://github.com/jasontheodorou/next-move "$DIR"
fi
echo "Code ready in $DIR. If anything below fails, read $DIR/AGENTS.md first."
exec "$DIR/deploy/setup.sh" "$@"
