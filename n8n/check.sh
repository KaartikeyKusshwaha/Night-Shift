#!/usr/bin/env bash
# Runs the pinned n8n with the memory and processor share of Render's free plan, then sends it messages.
# Gmail is replaced by an empty step, so nothing leaves the test machine.
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d); chmod 755 "$work"
block=$(sed -n '/name: night-shift-n8n/,$p' render.yaml)
image=$(grep -oE 'docker.io/n8nio/n8n:[0-9.]+' <<<"$block")
# The same settings Render will use, plus a local database.
sed -nE 's/^ *- \{ key: ([A-Z0-9_]+), value: "?([^"}]*[^"} ])"? *\}.*/\1=\2/p' <<<"$block" | grep -v '^DB_POSTGRESDB_SSL' > "$work/env"
export N8N_SECRET=only-for-this-check
cat >> "$work/env" <<ENV
DB_POSTGRESDB_HOST=127.0.0.1
DB_POSTGRESDB_USER=n8n
DB_POSTGRESDB_PASSWORD=n8n
N8N_ENCRYPTION_KEY=only-for-this-check
N8N_RUNNERS_AUTH_TOKEN=only-for-this-check
${EXTRA_ENV:-}
N8N_WEBHOOK_URL=http://127.0.0.1:5678/
ENV
jq '.id="checkworkflow1"
  | (.nodes[] | select(.id=="gmail")) |= {id,name,position,type:"n8n-nodes-base.noOp",typeVersion:1,parameters:{}}
  | (.nodes[] | select(.id=="from-night-shift").credentials.httpHeaderAuth.id) = "checksecret1"' n8n/send-email.json > "$work/workflow.json"
jq -n --arg v "$N8N_SECRET" '[{id:"checksecret1",name:"Night Shift secret",type:"httpHeaderAuth",data:{name:"X-Night-Shift",value:$v}}]' > "$work/credentials.json"
chmod 644 "$work"/*
once() { docker run --rm --network host --env-file "$work/env" -v "$work:/check:ro" "$image" "$@" 2>&1 | grep -v ' migration '; }
healthy() { for _ in $(seq 120); do curl -fs -o /dev/null http://127.0.0.1:5678/healthz/readiness && return; sleep 1; done; docker logs setup | tail -20; return 1; }
docker pull -q "$image"
# FIRST_START=1 measures the very first start, on an empty database, and stops there.
if [ -z "${FIRST_START:-}" ]; then
  # One normal start creates the tables and the encryption key. Importing a secret needs both.
  docker run -d --name setup --network host --env-file "$work/env" "$image" >/dev/null
  healthy; docker stop setup >/dev/null; docker rm setup >/dev/null
  once import:credentials --input=/check/credentials.json
  once import:workflow --input=/check/workflow.json
  once publish:workflow --id=checkworkflow1
fi
docker run -d --name n8n --network host --env-file "$work/env" --memory=512m --memory-swap=512m --cpus="${CPUS:-0.1}" "$image" >/dev/null
code=0
node --experimental-strip-types n8n/check.ts || code=$?
docker inspect n8n --format 'running={{.State.Running}} exit={{.State.ExitCode}} out-of-memory={{.State.OOMKilled}}'
docker exec n8n sh -c 'echo "peak MB, with file cache: $(( $(cat /sys/fs/cgroup/memory.peak) / 1048576 ))"; awk "/^anon /{printf \"held by programs now, MB: %d\n\", \$2/1048576}" /sys/fs/cgroup/memory.stat; grep -E "^(max|oom_kill) " /sys/fs/cgroup/memory.events' || true
docker logs --timestamps n8n 2>&1 | grep -v ' migration ' | tail -60
[ "$(docker inspect n8n --format '{{.State.Running}} {{.State.OOMKilled}}')" = "true false" ] || code=1
docker rm -f n8n >/dev/null
exit "$code"
