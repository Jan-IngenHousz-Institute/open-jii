#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
export LAB_TEST_PASSWORD="$(openssl rand -hex 32)"
compose=(docker compose -p "labport-5-$$" -f "$PWD/compose.yml")
trap '"${compose[@]}" down --volumes' EXIT
"${compose[@]}" up -d
port=$("${compose[@]}" port postgres 5432 | cut -d: -f2)
[[ "$port" =~ ^[0-9]+$ && "$port" != 5433 ]]
echo "Testing on 127.0.0.1:$port"
for attempt in {1..60}; do
  if pg_isready -h 127.0.0.1 -p "$port" -U postgres >/dev/null; then
    if [[ ${1:-} == contracts ]]; then
      cd ../../../../apps/lab
      TEST_DATABASE_URL="postgres://postgres:${LAB_TEST_PASSWORD}@127.0.0.1:$port/postgres" \
        pnpm exec vitest run privacy-pipeline.test.ts scripts/reconcile-manifests.test.ts scripts/seeds-restore-rehearsal.test.ts
    else
      node provision.test.mjs "$port"
    fi
    exit
  fi
  sleep 1
done
exit 1
