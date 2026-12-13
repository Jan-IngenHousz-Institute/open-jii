#!/usr/bin/env bash
# Exercise the real environment entry points without loading either backend.
set -euo pipefail
cd "$(dirname "$0")/../../.."
fixture=$(mktemp -d)
trap 'rm -rf "$fixture"' EXIT
ln -s "$PWD/modules" "$fixture/modules"
for stage in dev prod; do
  root="$fixture/env/$stage"
  mkdir -p "$root/platform"
  cp "env/$stage/"{lab.tf,seeds-gate.json,.terraform.lock.hcl} "$root/"
  cp modules/lab/tests/fixtures/platform.tf "$root/platform/"
  cp modules/lab/tests/fixtures/root.tf "$root/"
  cp modules/lab/tests/fixtures/defaults.tftest.hcl "$root/"
  if [[ "$stage" == prod ]]; then
    cp env/prod/{lab-dns.tf,lab.auto.tfvars.json} "$root/"
    cp modules/lab/tests/fixtures/delegation.tftest.hcl "$root/"
  fi
  printf 'environment = "%s"\n' "$stage" > "$root/environment.auto.tfvars"
  tofu -chdir="$root" init -backend=false -input=false >/dev/null
  tofu -chdir="$root" test -no-color
done
