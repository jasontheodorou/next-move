#!/usr/bin/env bash
# Checks every part of Next Move and says, in plain English, what's wrong.
# Read-only: it changes nothing. Exit code is the number of problems found.

set -uo pipefail
source "$(dirname "$0")/lib.sh"

problems=0
fail() { bad "$1"; [ -n "${2:-}" ] && note "→ $2"; problems=$((problems + 1)); }

say "Services"
for svc in nextmove-jobops nextmove-bridge; do
  if systemctl --user is-active --quiet "$svc"; then ok "$svc is running"
  else fail "$svc is not running" "journalctl --user -u $svc -n 50 --no-pager"; fi
done
systemctl --user is-enabled --quiet nextmove-backup.timer 2>/dev/null && ok "nightly backup is scheduled" || fail "nightly backup timer is off" "systemctl --user enable --now nextmove-backup.timer"
[ "$(loginctl show-user "$USER" -p Linger --value 2>/dev/null)" = "yes" ] && ok "starts at boot (linger on)" || fail "won't start at boot: linger is off" "sudo loginctl enable-linger $USER (Jay)"

say "JobOps"
if curl -fsS -m 5 "http://127.0.0.1:$JOBOPS_PORT/health" >/dev/null 2>&1; then ok "answering on 127.0.0.1:$JOBOPS_PORT ($(cat "$RUNTIME/jobops.version" 2>/dev/null || echo 'version unknown'))"
else fail "JobOps isn't answering" "journalctl --user -u nextmove-jobops -n 50 --no-pager"; fi

say "Ollama and the model"
if curl -fsS -m 5 http://127.0.0.1:11434/api/tags >/dev/null; then ok "Ollama is running"; else fail "Ollama isn't answering" "systemctl status ollama"; fi
if grep -q "^$MODEL" <<< "$(ollama list 2>/dev/null | awk '{print $1}')"; then ok "$MODEL exists"; else fail "$MODEL is missing" "deploy/install.sh (step 4) recreates it"; fi
ollama show "$MODEL" --parameters 2>/dev/null | grep -E "num_ctx|temperature" | sed 's/^/    /'
oenv=$(systemctl show ollama -p Environment --value 2>/dev/null)
note "Ollama service settings: ${oenv:-none set}"
if curl -fsS -m 5 "http://127.0.0.1:$PROXY_PORT/v1/models" >/dev/null 2>&1; then
  ok "proxy answering on 127.0.0.1:$PROXY_PORT"
  start=$(date +%s)
  reply=$(curl -fsS -m 120 "http://127.0.0.1:$PROXY_PORT/v1/chat/completions" -H 'Content-Type: application/json' \
    -d "{\"model\":\"$MODEL\",\"messages\":[{\"role\":\"user\",\"content\":\"Reply with the single word ready.\"}]}" 2>/dev/null)
  secs=$(( $(date +%s) - start ))
  if [ -z "$reply" ]; then fail "the model didn't answer through the proxy" "journalctl --user -u nextmove-bridge -n 30"
  elif grep -q '<think>' <<< "$reply"; then fail "the model is still 'thinking' (slow)" "check the proxy warning in the bridge log"
  else ok "the model answers through the proxy in ${secs}s, without thinking"; fi
else fail "proxy isn't answering on $PROXY_PORT" "it runs inside nextmove-bridge"; fi

say "Nothing exposed beyond this machine"
for port in "$JOBOPS_PORT" "$PROXY_PORT" 11434; do
  addrs=$(ss -ltnH "sport = :$port" 2>/dev/null | awk '{print $4}' | sort -u | tr '\n' ' ')
  if [ -z "$addrs" ]; then note "port $port: not listening"
  elif grep -qvE '^(127\.0\.0\.1|\[::1\]):' <<< "$(tr ' ' '\n' <<< "$addrs" | sed '/^$/d')"; then
    fail "port $port is open to the network ($addrs)" "it should listen on 127.0.0.1 only"
  else ok "port $port: $addrs"; fi
done

say "GitHub and the bridge"
status=$(cd "$CODE" && NEXT_MOVE_RUNTIME="$RUNTIME" "$(find_node 2>/dev/null || echo /usr/bin)/node" backend/main.mjs status 2>/dev/null)
if [ -z "$status" ]; then fail "couldn't read the bridge's state" "is $RUNTIME/.env present?"; else
  printf '%s' "$status" | "$(find_node)/node" -e '
    let s=""; process.stdin.on("data",d=>s+=d).on("end",()=>{
      const { config, state } = JSON.parse(s);
      const age = t => t ? Math.round((Date.now() - (typeof t === "number" ? t : Date.parse(t))) / 60000) : null;
      const line = (good, text, fix) => console.log(`${good ? "  ✓" : "  ✗"} ${text}${!good && fix ? `\n    → ${fix}` : ""}`);
      line(config.githubToken === "set", `GitHub token ${config.githubToken}`, "add GITHUB_TOKEN to ~/next-move-runtime/.env");
      const beat = age(state.lastHeartbeat);
      line(beat !== null && beat < 20, beat === null ? "no heartbeat yet" : `last heartbeat ${beat} min ago`, "the bridge pushes to GitHub at least every 15 min; check its log");
      const sync = age(state.lastSync);
      console.log(`    last sync: ${sync === null ? "never" : sync + " min ago"} · Adzuna ${config.adzunaEnabled ? "on" : "off"}`);
      if (state.lastRun) console.log(`    last search: ${state.lastRun.label}, ${state.lastRun.status}, ${state.lastRun.discovered} found, finished ${age(state.lastRun.finished)} min ago`);
      if (state.currentRun) console.log(`    running now: ${state.currentRun.label} (since ${age(state.currentRun.started)} min)`);
      process.exitCode = (config.githubToken === "set" && beat !== null && beat < 20) ? 0 : 1;
    });' || problems=$((problems + 1))
fi
if [ -d "$RUNTIME/data/.git" ]; then
  note "data repo: last commit $(git -C "$RUNTIME/data" log -1 --format='%cr: %s' 2>/dev/null)"
  note "roles in jobs/: $(find "$RUNTIME/data/jobs" -name '*.md' 2>/dev/null | wc -l | tr -d ' ')"
fi
warns=$(journalctl --user -u nextmove-bridge --since "-1h" --no-pager 2>/dev/null | grep -c WARN)
[ "${warns:-0}" -eq 0 ] && ok "no warnings in the last hour" || { bad "$warns warnings in the last hour (latest below)"; journalctl --user -u nextmove-bridge --since "-1h" --no-pager | grep WARN | tail -3 | sed 's/^/    /'; }

say "This machine"
df -h "$HOME" | awk 'NR==2 {print "    disk: " $4 " free of " $2}'
free -h 2>/dev/null | awk '/Mem:/ {print "    memory: " $7 " available of " $2}'

say "$( [ "$problems" -eq 0 ] && echo 'All good.' || echo "$problems problem(s) found. Fix the ✗ lines from the top down." )"
exit "$problems"
