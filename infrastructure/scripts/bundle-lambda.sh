#!/bin/sh
# Builds function.zip for the Lambda package in the current directory from the files named,
# its package.json, and a flat node_modules of its production dependencies resolved from the
# workspace lockfile. Lambda needs real directories, hence the hoisted linker.
# Usage (from a Lambda's package.json): sh ../../../../scripts/bundle-lambda.sh index.js lib
set -eu

out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT

pnpm --filter "$npm_package_name" deploy --prod --legacy \
  --config.node-linker=hoisted --config.allow-unused-patches=true "$out" > /dev/null

for file in "$@" package.json; do
  rm -rf "${out:?}/$file"
  cp -R "$file" "$out/$file"
done

# Fixed times, modes and order, so unchanged content zips to the same bytes and tofu sees no
# new source_code_hash. 1980-01-01 is the earliest time a zip entry can hold.
rm -rf "$out/node_modules/.modules.yaml" "$out/node_modules/.pnpm"
chmod -R u=rwX,go=rX "$out"
find "$out" -exec touch -h -d @315532800 {} +
rm -f function.zip
(cd "$out" && find "$@" package.json node_modules -type f | LC_ALL=C sort | zip -X -D -q -@ -) > function.zip
