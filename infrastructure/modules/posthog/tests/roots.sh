#!/usr/bin/env bash
# Exercise dev's actual project configuration against temporary production stage files.
set -euo pipefail
cd "$(dirname "$0")/../../.."
fixture=$(mktemp -d)
trap 'rm -rf "$fixture"' EXIT
ln -s "$PWD/modules" "$fixture/modules"
root="$fixture/env/dev"
mkdir -p "$root" "$fixture/env/prod"
cp env/dev/{posthog.tf,.terraform.lock.hcl} "$root/"
cp modules/posthog/versions.tf "$root/"
cat > "$root/fixture.tf" <<'EOF'
locals {
  slack_webhooks = { posthog = "https://example.invalid" }
}
variable "expect_lab" { type = bool }
EOF
cat > "$root/urls.tftest.hcl" <<'EOF'
mock_provider "posthog" {}
run "production_url" {
  command = plan
  assert {
    condition = contains(module.posthog.app_urls, "https://lab.openjii.org") == tobool(var.expect_lab)
    error_message = "The shared project needs live production and both switches to add Lab."
  }
}
EOF
tofu -chdir="$root" init -backend=false -input=false >/dev/null
for settings in {false,true}:{false,true}:{imported,live}; do
  IFS=: read -r analytics recording stage <<< "$settings"
  printf '{"lab_analytics":%s,"analytics_recording_gate":%s,"lab_stage":"%s"}\n' \
    "$analytics" "$recording" "$stage" > "$fixture/env/prod/lab.auto.tfvars.json"
  expected=false
  if [[ "$settings" == true:true:live ]]; then expected=true; fi
  echo "Testing $settings"
  tofu -chdir="$root" test -no-color -var="expect_lab=$expected"
done
