#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
image=${1:?Pass a local Lab image ID}

task=$(tofu test -json -verbose | jq -scer '
  if any(.[]; .test_summary.status == "pass") then
    [.[] | select(.test_plan) | .test_plan.resource_changes[]
      | select(.address == "module.runtime.aws_ecs_task_definition.app_task")
      | .change.after.container_definitions | fromjson | .[0]]
    | select(length >= 2 and all(.[]; .healthCheck.command ==
        ["CMD-SHELL", "wget --no-verbose --tries=1 --spider http://127.0.0.1:3000/api/live || exit 1"]))
    | .[] | select(any(.environment[]; .name == "LAB_ENVIRONMENT" and .value == "dev"))
  else error("Lab mock suite failed") end')

env_args=()
while IFS= read -r setting; do
  env_args+=(--env "$setting")
done < <(jq -r '.environment[] | select(.name | test("^(AUTH_PROVIDERS|LAB_ENVIRONMENT|BETTER_AUTH_URL|OPENJII_.*|NOTIFICATIONS_DELIVERY|TELEMETRY_SOURCE|SYNC_INTERVAL_MINUTES)$")) | "\(.name)=\(.value)"' <<< "$task")

docker run --rm --name "labport-5-live-$$" --network none --pull=never \
  "${env_args[@]}" --env DATABASE_URL=postgres://localhost:1/instrument_tracking \
  --env BETTER_AUTH_SECRET="$(openssl rand -hex 32)" \
  "$image" sh -ec '
    node .output/server/index.mjs &
    server=$!
    trap "kill $server 2>/dev/null || true" EXIT
    for attempt in $(seq 1 30); do
      sleep 1
      kill -0 "$server"
      if sh -c "$1"; then exit 0; fi
    done
    exit 1
  ' probe "$(jq -er '.healthCheck.command[1]' <<< "$task")"
