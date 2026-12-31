#!/usr/bin/env bash
# Backs up what can't be rebuilt from GitHub: JobOps' database and the two
# settings files. Keeps the last 14 in ~/next-move-runtime/backups (mode 600).
# Never copies anything into Git.
#
# Restore (stop JobOps first):
#   systemctl --user stop nextmove-jobops nextmove-bridge
#   tar -xzf ~/next-move-runtime/backups/next-move-<date>.tar.gz -C ~/next-move-runtime
#   systemctl --user start nextmove-jobops nextmove-bridge

set -euo pipefail
source "$(dirname "$0")/lib.sh"

NODE_DIR=$(find_node) || die "Node 22 not found."
dest="$RUNTIME/backups"
stamp=$(date +%Y%m%d-%H%M)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$dest" "$work/jobops-data"
chmod 700 "$dest"

# A consistent copy of the live database, taken with SQLite's own backup.
"$NODE_DIR/node" -e '
  const Database = require(process.argv[1]);
  new Database(process.argv[2], { readonly: true }).backup(process.argv[3]).then(() => process.exit(0), e => { console.error(e.message); process.exit(1); });
' "$RUNTIME/jobops/node_modules/better-sqlite3" "$RUNTIME/jobops-data/jobs.db" "$work/jobops-data/jobs.db"

cp -p "$RUNTIME/.env" "$RUNTIME/jobops.env" "$work/" 2>/dev/null || true
[ -f "$RUNTIME/jobops-data/jwt-secret" ] && cp -p "$RUNTIME/jobops-data/jwt-secret" "$work/jobops-data/"
[ -f "$RUNTIME/bridge-state.json" ] && cp -p "$RUNTIME/bridge-state.json" "$work/"

umask 077
tar -czf "$dest/next-move-$stamp.tar.gz" -C "$work" .
ls -1t "$dest"/next-move-*.tar.gz | tail -n +15 | xargs -r rm -f
ok "backup saved: $dest/next-move-$stamp.tar.gz ($(du -h "$dest/next-move-$stamp.tar.gz" | cut -f1))"
